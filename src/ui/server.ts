import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve, sep } from "node:path";
import { loadModelProfile, loadTaskConfig, normalizeTaskConfig, resolveModelProfile } from "../config/loader.js";
import { runV1 } from "../core/outer-loop.js";
import { runBaseline } from "../modes/baseline.js";
import type { RunArchitecture, TaskConfig } from "../types/config.js";
import {
  isSafeRunId,
  listConfigs,
  listRuns,
  loadRunDetail,
  readSpilledOutput,
  UiHttpError,
  type ActiveRunInfo,
} from "./data.js";
import { renderUiHtml } from "./page.js";

const MAX_BODY_BYTES = 1_048_576;

export interface UiServerOptions {
  host?: string;
  port?: number;
  runsDir?: string;
  configsDir?: string;
}

export interface UiServerHandle {
  server: Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

interface StartRunRequestBody {
  arch?: unknown;
  taskFile?: unknown;
  modelFile?: unknown;
  runId?: unknown;
  overwrite?: unknown;
  keepContainer?: unknown;
  taskOverrides?: {
    taskId?: unknown;
    objective?: unknown;
    targetName?: unknown;
    endpoints?: unknown;
    notes?: unknown;
    maxWallTimeSec?: unknown;
    stepBashBudget?: unknown;
    sandboxImage?: unknown;
  };
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(payload);
}

function sendError(res: ServerResponse, statusCode: number, message: string): void {
  sendJson(res, statusCode, { error: message });
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolvePromise, rejectPromise) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        rejectPromise(new UiHttpError(413, "Request body exceeds 1MB limit."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) {
        resolvePromise({});
        return;
      }
      try {
        resolvePromise(JSON.parse(text));
      } catch {
        rejectPromise(new UiHttpError(400, "Invalid JSON request body."));
      }
    });
    req.on("error", (err) => rejectPromise(err));
  });
}

function resolveConfigPath(configsDir: string, fileName: string): string {
  const trimmed = fileName.trim();
  if (
    !trimmed ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    !trimmed.endsWith(".json")
  ) {
    throw new UiHttpError(400, `Invalid config file name: ${fileName}`);
  }
  const absRoot = resolve(configsDir);
  const absPath = resolve(absRoot, trimmed);
  if (!absPath.startsWith(absRoot + sep)) {
    throw new UiHttpError(403, "Config path escapes configs directory.");
  }
  if (!existsSync(absPath)) {
    throw new UiHttpError(404, `Config file not found: ${trimmed}`);
  }
  return absPath;
}

function parseEndpoints(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const cleaned = raw.map((v) => String(v).trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (typeof raw === "string") {
    const cleaned = raw
      .split(/[\r\n,]+/)
      .map((v) => v.trim())
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  return undefined;
}

function parsePositiveNumber(raw: unknown, field: string): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) {
    throw new UiHttpError(400, `${field} must be a positive number.`);
  }
  return n;
}

function generateRunId(taskId: string, arch: RunArchitecture): string {
  const safeTask = taskId.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "run";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${safeTask}-${arch}-${stamp}`;
}

export async function startUiServer(opts?: UiServerOptions): Promise<UiServerHandle> {
  const host = opts?.host ?? "127.0.0.1";
  const port = opts?.port ?? 3000;
  const runsDir = resolve(opts?.runsDir ?? "runs");
  const configsDir = resolve(opts?.configsDir ?? "configs");
  const activeRuns = new Map<string, ActiveRunInfo>();
  const html = renderUiHtml();

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const parsedUrl = new URL(req.url ?? "/", `http://${host}:${port}`);
      const pathname = parsedUrl.pathname;

      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
        });
        res.end(html);
        return;
      }

      if (method === "GET" && pathname === "/api/runs") {
        const runs = await listRuns(runsDir, activeRuns);
        sendJson(res, 200, { runsDir, runs, now: Date.now() });
        return;
      }

      if (method === "GET" && pathname === "/api/configs") {
        const configs = await listConfigs(configsDir);
        sendJson(res, 200, configs);
        return;
      }

      if (method === "POST" && pathname === "/api/runs/start") {
        const rawBody = (await readJsonBody(req)) as StartRunRequestBody;
        if (rawBody.arch !== "v1" && rawBody.arch !== "baseline") {
          throw new UiHttpError(400, "arch must be 'v1' or 'baseline'.");
        }
        const arch: RunArchitecture = rawBody.arch;

        if (typeof rawBody.taskFile !== "string" || !rawBody.taskFile.trim()) {
          throw new UiHttpError(400, "taskFile is required.");
        }
        if (typeof rawBody.modelFile !== "string" || !rawBody.modelFile.trim()) {
          throw new UiHttpError(400, "modelFile is required.");
        }

        const taskPath = resolveConfigPath(configsDir, rawBody.taskFile);
        const modelPath = resolveConfigPath(configsDir, rawBody.modelFile);

        let task: TaskConfig;
        try {
          task = await loadTaskConfig(taskPath);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }

        const ov = rawBody.taskOverrides;
        if (ov && typeof ov === "object") {
          const overrideEndpoints = parseEndpoints(ov.endpoints);
          const maxWallTimeSec = parsePositiveNumber(ov.maxWallTimeSec, "maxWallTimeSec");
          const stepBashBudget = parsePositiveNumber(ov.stepBashBudget, "stepBashBudget");
          const notes =
            typeof ov.notes === "string"
              ? ov.notes.trim() || undefined
              : task.target.notes;
          const merged: TaskConfig = {
            ...task,
            taskId:
              typeof ov.taskId === "string" && ov.taskId.trim()
                ? ov.taskId.trim()
                : task.taskId,
            objective:
              typeof ov.objective === "string" && ov.objective.trim()
                ? ov.objective.trim()
                : task.objective,
            target: {
              ...task.target,
              name:
                typeof ov.targetName === "string" && ov.targetName.trim()
                  ? ov.targetName.trim()
                  : task.target.name,
              endpoints: overrideEndpoints ?? task.target.endpoints,
              ...(notes !== undefined ? { notes } : {}),
            },
            sandbox: {
              ...task.sandbox,
              ...(typeof ov.sandboxImage === "string" && ov.sandboxImage.trim()
                ? { image: ov.sandboxImage.trim() }
                : {}),
            },
            budget: {
              ...task.budget,
              ...(maxWallTimeSec !== undefined ? { maxWallTimeSec } : {}),
              ...(stepBashBudget !== undefined ? { stepBashBudget } : {}),
            },
          };
          if (notes === undefined) {
            delete merged.target.notes;
          }
          try {
            task = normalizeTaskConfig(merged);
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
        }

        let resolvedModel;
        try {
          const profile = await loadModelProfile(modelPath);
          resolvedModel = resolveModelProfile(profile);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }

        const requestedRunId =
          typeof rawBody.runId === "string" && rawBody.runId.trim()
            ? rawBody.runId.trim()
            : generateRunId(task.taskId, arch);
        if (!isSafeRunId(requestedRunId)) {
          throw new UiHttpError(
            400,
            "Invalid runId (allowed characters: letters, digits, '.', '_', '-').",
          );
        }
        if (activeRuns.has(requestedRunId)) {
          throw new UiHttpError(409, `Run is already running: ${requestedRunId}`);
        }

        const overwrite = Boolean(rawBody.overwrite);
        const keepContainer = Boolean(rawBody.keepContainer);
        const runDir = join(runsDir, requestedRunId);
        const hasLogs =
          existsSync(join(runDir, "trace.jsonl")) || existsSync(join(runDir, "graph.jsonl"));
        if (hasLogs && !overwrite) {
          throw new UiHttpError(
            409,
            `Run directory already contains logs: ${requestedRunId}. Choose a new runId or enable overwrite.`,
          );
        }

        const controller = new AbortController();
        const info: ActiveRunInfo = {
          runId: requestedRunId,
          arch,
          startedAtMs: Date.now(),
          controller,
          taskId: task.taskId,
          modelProfileId: resolvedModel.profileId,
          provider: resolvedModel.model.provider,
          modelId: resolvedModel.model.id,
        };
        activeRuns.set(requestedRunId, info);

        const runOpts = {
          runsDir,
          runId: requestedRunId,
          overwrite,
          ...(keepContainer ? { keepContainer: true } : {}),
          signal: controller.signal,
        };

        const taskPromise =
          arch === "v1"
            ? runV1(task, resolvedModel, runOpts)
            : runBaseline(task, resolvedModel, runOpts);

        taskPromise
          .catch((err) => {
            info.error = err instanceof Error ? err.message : String(err);
          })
          .finally(() => {
            activeRuns.delete(requestedRunId);
          });

        sendJson(res, 202, { runId: requestedRunId, arch, status: "started" });
        return;
      }

      const outputMatch = pathname.match(/^\/api\/runs\/([^/]+)\/output$/);
      if (method === "GET" && outputMatch) {
        const runId = decodeURIComponent(outputMatch[1]!);
        const ref = parsedUrl.searchParams.get("ref") ?? "";
        const result = await readSpilledOutput(runsDir, runId, ref);
        sendJson(res, 200, result);
        return;
      }

      const abortMatch = pathname.match(/^\/api\/runs\/([^/]+)\/abort$/);
      if (method === "POST" && abortMatch) {
        const runId = decodeURIComponent(abortMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        const active = activeRuns.get(runId);
        if (!active) {
          throw new UiHttpError(404, `No active UI-managed run found for ${runId}.`);
        }
        active.controller.abort();
        sendJson(res, 200, { runId, aborted: true });
        return;
      }

      const detailMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (method === "GET" && detailMatch) {
        const runId = decodeURIComponent(detailMatch[1]!);
        const detail = await loadRunDetail(runsDir, runId, activeRuns);
        sendJson(res, 200, detail);
        return;
      }

      sendError(res, 404, `Not found: ${method} ${pathname}`);
    } catch (err) {
      if (err instanceof UiHttpError) {
        sendError(res, err.statusCode, err.message);
        return;
      }
      sendError(res, 500, err instanceof Error ? err.message : String(err));
    }
  });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, host, () => {
      server.removeListener("error", rejectPromise);
      resolvePromise();
    });
  });

  const addr = server.address() as AddressInfo;
  const url = `http://${host}:${addr.port}`;

  return {
    server,
    host,
    port: addr.port,
    url,
    close: async () => {
      for (const info of activeRuns.values()) {
        info.controller.abort();
      }
      await new Promise<void>((resolvePromise) => {
        server.close(() => resolvePromise());
      });
    },
  };
}
