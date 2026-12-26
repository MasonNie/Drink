import type { AgentTool } from "@earendil-works/pi-agent-core";
import { int, obj, opt, str } from "@earendil-works/pi-schema";
import type { ActionAttemptRecord } from "../types/graph.js";
import type { BashToolDetails, SandboxExecutor } from "../types/runtime.js";
import { commandPreview, computeBashSignature } from "../graph/signature.js";
import { truncateAndSpillOutput } from "../sandbox/truncation.js";

const BashParamsSchema = obj({
  command: str({ description: "Shell command to execute inside the isolated container at /workspace." }),
  timeoutSec: opt(
    int({
      description: "Optional per-command timeout in seconds (overrides default).",
      minimum: 1,
      maximum: 600,
    }),
  ),
});

export interface CreateBashToolOptions {
  sandbox: SandboxExecutor;
  /**
   * Read-only lookup for zero-cost `repeat` tagging.
   * Returns the first stepId (V1) or toolCallId (baseline) if already seen.
   * MUST NEVER block execution.
   */
  checkRepeat: (signature: string) => string | undefined;
  /** Records the executed attempt (and updates in-memory seen signatures). */
  onAttempt?: (attempt: ActionAttemptRecord) => void;
}

export function createBashTool(opts: CreateBashToolOptions): AgentTool<typeof BashParamsSchema, BashToolDetails> {
  let seq = 0;

  return {
    name: "bash",
    label: "Bash",
    description:
      "Execute a bash command inside the isolated Kali Docker container (cwd: /workspace). Long outputs are truncated with head+tail and spilled to /workspace/.tool_outputs/<file> so you can inspect slices with sed/grep/head/tail.",
    parameters: BashParamsSchema,
    executionMode: "sequential",
    execute: async (toolCallId, params, signal) => {
      seq += 1;
      const command = params.command;
      const actionSignature = computeBashSignature(command);
      const repeatOf = opts.checkRepeat(actionSignature);
      const repeat = repeatOf !== undefined;

      const execRes = await opts.sandbox.execBash(command, params.timeoutSec, signal);
      const truncated = await truncateAndSpillOutput(execRes.combinedOutput, {
        config: opts.sandbox.config.truncation,
        hostWorkspaceDir: opts.sandbox.hostWorkspaceDir,
        containerWorkspaceDir: opts.sandbox.containerWorkspaceDir,
        fileBasename: `${String(seq).padStart(4, "0")}_${toolCallId}.log`,
      });

      const attempt: ActionAttemptRecord = {
        toolCallId,
        actionSignature,
        commandPreview: commandPreview(command, 120),
        exitCode: execRes.exitCode,
        timedOut: execRes.timedOut,
        durationMs: execRes.durationMs,
        ...(truncated.meta.outputRef ? { outputRef: truncated.meta.outputRef } : {}),
        repeat,
      };
      opts.onAttempt?.(attempt);

      const exitLabel = execRes.timedOut
        ? `TIMEOUT (exit=${execRes.exitCode})`
        : `exit=${execRes.exitCode}`;
      const body = truncated.displayText.length > 0 ? truncated.displayText : "(no output)";
      const text = `[${exitLabel} | ${execRes.durationMs}ms]\n${body}`;

      const details: BashToolDetails = {
        command,
        actionSignature,
        exitCode: execRes.exitCode,
        timedOut: execRes.timedOut,
        durationMs: execRes.durationMs,
        repeat,
        ...(repeatOf !== undefined ? { repeatOf } : {}),
        truncation: truncated.meta,
      };

      return {
        content: [{ type: "text", text }],
        details,
        isError: false,
      };
    },
  };
}
