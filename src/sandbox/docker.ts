import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { SandboxConfig } from "../types/config.js";
import type { BashExecResult, SandboxExecutor } from "../types/runtime.js";
import { DEFAULT_SANDBOX_CONFIG } from "../config/loader.js";

const MAX_CAPTURE_BYTES = 10 * 1024 * 1024; // 10 MB host-side safety cap

interface CmdResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

function runProcess(
  bin: string,
  args: string[],
  opts?: { stdinText?: string; timeoutMs?: number; signal?: AbortSignal },
): Promise<CmdResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"] });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutCapped = false;
    let stderrCapped = false;
    let timedOut = false;
    let settled = false;

    const killChild = () => {
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    };

    const timer =
      opts?.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            killChild();
          }, opts.timeoutMs)
        : undefined;

    const onAbort = () => {
      timedOut = true;
      killChild();
    };
    if (opts?.signal) {
      if (opts.signal.aborted) {
        onAbort();
      } else {
        opts.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (opts?.signal) opts.signal.removeEventListener("abort", onAbort);
    };

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdoutBytes >= MAX_CAPTURE_BYTES) {
        stdoutCapped = true;
        return;
      }
      const remaining = MAX_CAPTURE_BYTES - stdoutBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stdoutChunks.push(slice);
      stdoutBytes += slice.length;
      if (slice.length < chunk.length) stdoutCapped = true;
    });

    child.stderr.on("data", (chunk: Buffer) => {
      if (stderrBytes >= MAX_CAPTURE_BYTES) {
        stderrCapped = true;
        return;
      }
      const remaining = MAX_CAPTURE_BYTES - stderrBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrChunks.push(slice);
      stderrBytes += slice.length;
      if (slice.length < chunk.length) stderrCapped = true;
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      let stdout = Buffer.concat(stdoutChunks).toString("utf8");
      let stderr = Buffer.concat(stderrChunks).toString("utf8");
      if (stdoutCapped) stdout += "\n[host capture capped at 10MB]";
      if (stderrCapped) stderr += "\n[host stderr capture capped at 10MB]";
      resolvePromise({ stdout, stderr, exitCode: code, timedOut });
    });

    if (opts?.stdinText !== undefined) {
      child.stdin.write(opts.stdinText, "utf8");
    }
    child.stdin.end();
  });
}

function sanitizeContainerName(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_.-]/g, "-").slice(0, 63);
}

/**
 * Host-controlled Docker sandbox executor.
 * Only `hostWorkspaceDir` is bind-mounted into `/workspace`.
 * `graph.jsonl`, `trace.jsonl`, and LLM API keys never enter the container.
 */
export class DockerSandboxExecutor implements SandboxExecutor {
  readonly containerId: string;
  readonly hostWorkspaceDir: string;
  readonly containerWorkspaceDir = "/workspace";
  readonly config: SandboxConfig;
  private readonly owned: boolean;
  private disposed = false;

  private constructor(
    containerId: string,
    hostWorkspaceDir: string,
    config: SandboxConfig,
    owned: boolean,
  ) {
    this.containerId = containerId;
    this.hostWorkspaceDir = hostWorkspaceDir;
    this.config = config;
    this.owned = owned;
  }

  static async create(
    runId: string,
    hostWorkspaceDir: string,
    rawConfig: SandboxConfig,
  ): Promise<DockerSandboxExecutor> {
    const absWorkspace = resolve(hostWorkspaceDir);
    await mkdir(join(absWorkspace, ".tool_outputs"), { recursive: true });

    const mode = rawConfig.containerMode ?? DEFAULT_SANDBOX_CONFIG.containerMode;
    if (mode === "attach") {
      const target = rawConfig.attachContainer?.trim();
      if (!target) {
        throw new Error('Sandbox containerMode="attach" requires attachContainer');
      }
      const inspect = await runProcess("docker", [
        "inspect",
        "-f",
        "{{.State.Running}}",
        target,
      ]);
      if (inspect.exitCode !== 0 || inspect.stdout.trim() !== "true") {
        throw new Error(
          `Attached container "${target}" is not running: ${inspect.stderr.trim() || inspect.stdout.trim()}`,
        );
      }
      return new DockerSandboxExecutor(target, absWorkspace, rawConfig, false);
    }

    const image = rawConfig.image ?? DEFAULT_SANDBOX_CONFIG.image;
    const network = rawConfig.network ?? DEFAULT_SANDBOX_CONFIG.network;
    const addHostGateway = rawConfig.addHostGateway ?? DEFAULT_SANDBOX_CONFIG.addHostGateway;
    const memoryMb = rawConfig.memoryMb ?? DEFAULT_SANDBOX_CONFIG.memoryMb;
    const cpus = rawConfig.cpus ?? DEFAULT_SANDBOX_CONFIG.cpus;
    const pidsLimit = rawConfig.pidsLimit ?? DEFAULT_SANDBOX_CONFIG.pidsLimit;
    const containerName = sanitizeContainerName(`drink-${runId}`);

    const args = [
      "run",
      "-d",
      "--init",
      "--name",
      containerName,
      "-w",
      "/workspace",
      "-v",
      `${absWorkspace}:/workspace`,
      "--memory",
      `${memoryMb}m`,
      "--cpus",
      String(cpus),
      "--pids-limit",
      String(pidsLimit),
      "--network",
      network,
    ];

    if (addHostGateway && network !== "host") {
      args.push("--add-host=host.docker.internal:host-gateway");
    }

    if (rawConfig.capAdd) {
      for (const cap of rawConfig.capAdd) {
        args.push("--cap-add", cap);
      }
    }

    args.push(image, "sleep", "infinity");

    const started = await runProcess("docker", args, { timeoutMs: 30_000 });
    if (started.exitCode !== 0) {
      throw new Error(
        `Failed to start sandbox container from image "${image}": ${started.stderr.trim() || started.stdout.trim()}`,
      );
    }

    const containerId = started.stdout.trim().slice(0, 64) || containerName;
    return new DockerSandboxExecutor(containerId, absWorkspace, rawConfig, true);
  }

  async execBash(
    command: string,
    timeoutSec?: number,
    signal?: AbortSignal,
  ): Promise<BashExecResult> {
    const effectiveTimeoutSec = Math.max(
      1,
      Math.floor(timeoutSec ?? this.config.commandTimeoutSec ?? DEFAULT_SANDBOX_CONFIG.commandTimeoutSec),
    );
    const startMs = Date.now();

    // Feed command over stdin to avoid escaping issues.
    // GNU `timeout` (without --foreground) puts bash in a child process group and kills the group on timeout.
    const args = [
      "exec",
      "-i",
      "-w",
      this.containerWorkspaceDir,
      this.containerId,
      "timeout",
      "-k",
      "5",
      String(effectiveTimeoutSec),
      "bash",
      "-s",
    ];

    const res = await runProcess("docker", args, {
      stdinText: `${command}\n`,
      timeoutMs: (effectiveTimeoutSec + 8) * 1000,
      signal,
    });

    const durationMs = Date.now() - startMs;
    // GNU timeout exits 124 when the command times out, or 137 if killed by -k after timeout.
    const timedOut = res.timedOut || res.exitCode === 124;

    const parts: string[] = [];
    if (res.stdout) parts.push(res.stdout);
    if (res.stderr) {
      if (parts.length > 0 && !res.stdout.endsWith("\n")) parts.push("\n");
      parts.push(res.stderr);
    }
    if (timedOut) {
      parts.push(`\n[command timed out after ${effectiveTimeoutSec}s]`);
    }
    const combinedOutput = parts.join("");

    return {
      command,
      stdout: res.stdout,
      stderr: res.stderr,
      combinedOutput,
      exitCode: res.exitCode,
      timedOut,
      durationMs,
    };
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.owned) return;
    if (this.config.keepContainer) return;
    await runProcess("docker", ["rm", "-f", this.containerId], { timeoutMs: 15_000 }).catch(
      () => {},
    );
  }
}
