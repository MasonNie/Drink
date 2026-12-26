import { existsSync } from "node:fs";
import { appendFile, mkdir, rename, rm, unlink, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import type { KnownProvider, Message } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  deleteKbDocument,
  listKbDocuments,
  readKbDocumentRaw,
  searchKb,
  writeKbDocument,
} from "../capabilities/kb.js";
import {
  deleteSkill,
  listSkills,
  readSkillRaw,
  saveSkillDocument,
} from "../capabilities/skills.js";
import {
  loadProjectCapabilities,
  mergeCapabilitiesConfig,
  PROJECT_CAPABILITIES_FILE,
  resolveCapabilitiesConfig,
  saveProjectCapabilities,
  validateCapabilitiesConfig,
} from "../config/capabilities.js";
import {
  isValidEnvVarName,
  loadEnvFileIfUnset,
  loadLocalEnv,
  setLocalEnvSecret,
} from "../config/env-store.js";
import {
  loadModelProfile,
  loadTaskConfig,
  normalizeTaskConfig,
  resolveModelProfile,
  validateModelProfile,
} from "../config/loader.js";
import { RunBudgetController } from "../core/budget.js";
import { RunHintChannel } from "../core/hint.js";
import { runV1 } from "../core/outer-loop.js";
import { RunPauseController } from "../core/pause.js";
import {
  buildSidecarContextMarkdown,
  buildStructuredMarkdownReport,
  type StructuredReportInput,
} from "../inspect/formatter.js";
import { runBaseline } from "../modes/baseline.js";
import type { CapabilitiesConfig, ModelProfile, RunArchitecture, TaskConfig } from "../types/config.js";
import type { SandboxExecutor } from "../types/runtime.js";
import type { TraceRunEndEvent, TraceRunStartEvent } from "../types/trace.js";
import {
  BUILTIN_TASK_TEMPLATES,
  getBuiltinModelCatalog,
  isSafeRunId,
  listConfigs,
  listRuns,
  loadRunDetail,
  readSpilledOutput,
  UiHttpError,
  type ActiveRunInfo,
  type UiChatMessage,
  type UiRunDetail,
} from "./data.js";
import { renderUiHtml } from "./page.js";

const MAX_BODY_BYTES = 1_048_576;
const DEFAULT_MODEL_TEST_TIMEOUT_MS = 120_000;
const MAX_CHAT_MESSAGE_CHARS = 4_000;
const WRITABLE_LOCAL_CONFIG_RE = /^[a-zA-Z0-9._-]+\.local\.json$/;

export interface UiServerOptions {
  host?: string;
  port?: number;
  runsDir?: string;
  configsDir?: string;
  envFile?: string;
  /** Optional sandbox factory override for testing. */
  createSandbox?: (runId: string, hostWorkspaceDir: string) => Promise<SandboxExecutor>;
  /** Optional fetch override for testing web_fetch / web_search. */
  fetchImpl?: typeof fetch;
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
  templateId?: unknown;
  task?: unknown;
  saveTaskAs?: unknown;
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
    commandTimeoutSec?: unknown;
    sandboxImage?: unknown;
    capabilities?: unknown;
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

function resolveWritableLocalConfigPath(configsDir: string, fileName: string): { file: string; path: string } {
  const trimmed = fileName.trim();
  if (
    !trimmed ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("..") ||
    trimmed.includes("\0")
  ) {
    throw new UiHttpError(400, `Invalid config file name: ${fileName}`);
  }
  if (!trimmed.endsWith(".local.json")) {
    throw new UiHttpError(
      403,
      "Only *.local.json files can be modified or deleted; save example templates as a new *.local.json file.",
    );
  }
  if (!WRITABLE_LOCAL_CONFIG_RE.test(trimmed)) {
    throw new UiHttpError(
      400,
      "Config filename must contain only letters, digits, '.', '_', '-' and end with '.local.json'.",
    );
  }
  const absRoot = resolve(configsDir);
  const absPath = resolve(absRoot, trimmed);
  if (!absPath.startsWith(absRoot + sep)) {
    throw new UiHttpError(403, "Config path escapes configs directory.");
  }
  return { file: trimmed, path: absPath };
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const absPath = resolve(filePath);
  await mkdir(dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(tmpPath, absPath);
}

function sanitizeModelProfile(raw: unknown): ModelProfile {
  if (!raw || typeof raw !== "object") {
    throw new UiHttpError(400, "Invalid model profile: expected JSON object.");
  }
  const copy = { ...(raw as Record<string, unknown>) };
  // Never persist raw API keys into config JSON files.
  delete copy.apiKey;
  if (typeof copy.profileId === "string") copy.profileId = copy.profileId.trim();
  if (typeof copy.provider === "string") copy.provider = copy.provider.trim();
  if (typeof copy.modelId === "string") copy.modelId = copy.modelId.trim();
  if (typeof copy.baseUrl === "string") copy.baseUrl = copy.baseUrl.trim();
  if (typeof copy.name === "string") {
    const trimmed = copy.name.trim();
    if (trimmed) copy.name = trimmed;
    else delete copy.name;
  }
  if (typeof copy.apiKeyEnv === "string") {
    const trimmed = copy.apiKeyEnv.trim();
    if (trimmed) copy.apiKeyEnv = trimmed;
    else delete copy.apiKeyEnv;
  }
  if (copy.thinkingLevel === "" || copy.thinkingLevel === null) {
    delete copy.thinkingLevel;
  }
  return copy as unknown as ModelProfile;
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

function parseNonNegativeNumber(raw: unknown, field: string): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new UiHttpError(400, `${field} must be a non-negative number (0 = unlimited).`);
  }
  return n;
}

function generateRunId(taskId: string, arch: RunArchitecture): string {
  const safeTask = taskId.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "run";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `${safeTask}-${arch}-${stamp}`;
}

function buildReportInputFromDetail(detail: UiRunDetail): StructuredReportInput {
  const runStart = detail.traceEvents.find(
    (e): e is TraceRunStartEvent => e.type === "run_start",
  );
  const runEnd = [...detail.traceEvents]
    .reverse()
    .find((e): e is TraceRunEndEvent => e.type === "run_end");
  const stopEv = detail.graphState?.stop ?? null;
  const modelLabel = runStart
    ? `${runStart.provider}/${runStart.modelId}`
    : detail.snapshot
      ? `${detail.snapshot.modelProfile.provider}/${detail.snapshot.modelProfile.modelId}`
      : "unknown";
  const stopReason = runEnd?.stopReason ?? stopEv?.reason ?? detail.summary?.stopReason;
  const outcome = runEnd?.outcome ?? stopEv?.outcome ?? detail.summary?.outcome;
  const summary = runEnd?.summary ?? stopEv?.summary ?? detail.summary?.summary;
  const target = detail.graphState?.goal?.target ?? detail.snapshot?.task.target;
  const objective = detail.graphState?.goal?.objective ?? detail.snapshot?.task.objective;
  const sandboxImage = detail.snapshot?.task.sandbox.image;
  const supportingFactIds = stopEv?.supportingFactIds ?? [];
  return {
    runId: detail.runId,
    arch: detail.arch,
    status: detail.status,
    ...(objective !== undefined ? { objective } : {}),
    ...(target !== undefined ? { target } : {}),
    ...(sandboxImage !== undefined ? { sandboxImage } : {}),
    modelLabel,
    ...(summary !== undefined ? { summary } : {}),
    ...(stopReason !== undefined ? { stopReason } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
    supportingFactIds,
    metrics: detail.metrics,
    graphState: detail.graphState,
    traceEvents: detail.traceEvents,
    liveProgress: {
      isRunning: detail.liveProgress.isRunning,
      isPaused: detail.liveProgress.isPaused,
      currentPhase: detail.liveProgress.currentPhase,
      elapsedSec: detail.liveProgress.elapsedSec,
      maxWallTimeSec: detail.liveProgress.maxWallTimeSec,
      currentStepId: detail.liveProgress.currentStepId,
      currentStepBashCalls: detail.liveProgress.currentStepBashCalls,
      stepBashBudget: detail.liveProgress.stepBashBudget,
      pendingHints: detail.liveProgress.pendingHints.map((h) => ({
        hintId: h.hintId,
        text: h.text,
        replanNow: h.replanNow,
      })),
    },
  };
}

async function resolveSidecarModel(
  configsDir: string,
  envFile: string,
  detail: UiRunDetail,
  requestedModelFile?: string,
): Promise<{ profile: ModelProfile; resolved: ReturnType<typeof resolveModelProfile> }> {
  if (requestedModelFile && requestedModelFile.trim()) {
    const modelPath = resolveConfigPath(configsDir, requestedModelFile.trim());
    try {
      const profile = await loadModelProfile(modelPath);
      return { profile, resolved: resolveModelProfile(profile) };
    } catch (err) {
      throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
    }
  }

  const runStart = detail.traceEvents.find(
    (e): e is TraceRunStartEvent => e.type === "run_start",
  );
  const targetProfileId = detail.snapshot?.modelProfile.profileId ?? runStart?.modelProfileId;
  const targetProvider = detail.snapshot?.modelProfile.provider ?? runStart?.provider;
  const targetModelId = detail.snapshot?.modelProfile.modelId ?? runStart?.modelId;

  const configs = await listConfigs(configsDir, envFile);
  const models = configs.models;
  const exact = models.find(
    (m) =>
      m.profileId === targetProfileId &&
      m.provider === targetProvider &&
      m.modelId === targetModelId,
  );
  const byProfileId = targetProfileId
    ? models.find((m) => m.profileId === targetProfileId)
    : undefined;
  const byProviderModel =
    targetProvider && targetModelId
      ? models.find((m) => m.provider === targetProvider && m.modelId === targetModelId)
      : undefined;

  const chosen = exact ?? byProfileId ?? byProviderModel;
  if (chosen) {
    try {
      return { profile: chosen.raw, resolved: resolveModelProfile(chosen.raw) };
    } catch (err) {
      throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
    }
  }

  if (targetProvider && targetModelId && builtinModels().getModel(targetProvider, targetModelId)) {
    const builtinProfile: ModelProfile = {
      profileId: targetProfileId || targetModelId,
      mode: "builtin",
      provider: targetProvider as KnownProvider,
      modelId: targetModelId,
    };
    try {
      return { profile: builtinProfile, resolved: resolveModelProfile(builtinProfile) };
    } catch (err) {
      throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
    }
  }

  const fallback = models.find((m) => !m.readonly) ?? models[0];
  if (!fallback) {
    throw new UiHttpError(
      400,
      "No model profile found for sidecar Q&A. Configure a model in 配置中心 first.",
    );
  }
  try {
    return { profile: fallback.raw, resolved: resolveModelProfile(fallback.raw) };
  } catch (err) {
    throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
  }
}

export async function startUiServer(opts?: UiServerOptions): Promise<UiServerHandle> {
  const host = opts?.host ?? "127.0.0.1";
  const port = opts?.port ?? 3000;
  const runsDir = resolve(opts?.runsDir ?? "runs");
  const configsDir = resolve(opts?.configsDir ?? "configs");
  const envFile = resolve(opts?.envFile ?? ".env.local");
  if (opts?.envFile) {
    await loadEnvFileIfUnset(envFile);
  } else {
    await loadLocalEnv();
  }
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
        const configs = await listConfigs(configsDir, envFile);
        sendJson(res, 200, configs);
        return;
      }

      if (method === "GET" && pathname === "/api/configs/builtin-catalog") {
        sendJson(res, 200, getBuiltinModelCatalog());
        return;
      }

      if (pathname === "/api/capabilities" && (method === "GET" || method === "PUT")) {
        if (method === "GET") {
          const project = await loadProjectCapabilities(configsDir);
          const resolved = resolveCapabilitiesConfig(undefined, project);
          const [kbDocs, skills] = await Promise.all([
            listKbDocuments(resolved.kb.dir),
            listSkills(resolved.skills.dir),
          ]);
          sendJson(res, 200, {
            file: PROJECT_CAPABILITIES_FILE,
            project,
            resolved,
            kbDocs,
            skills,
          });
          return;
        }
        const rawBody = await readJsonBody(req);
        const bodyObj =
          rawBody && typeof rawBody === "object" && "capabilities" in (rawBody as Record<string, unknown>)
            ? (rawBody as Record<string, unknown>).capabilities
            : rawBody;
        let saved: CapabilitiesConfig;
        try {
          saved = await saveProjectCapabilities(
            configsDir,
            validateCapabilitiesConfig(bodyObj),
          );
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }
        const resolved = resolveCapabilitiesConfig(undefined, saved);
        const [kbDocs, skills] = await Promise.all([
          listKbDocuments(resolved.kb.dir),
          listSkills(resolved.skills.dir),
        ]);
        sendJson(res, 200, {
          saved: true,
          file: PROJECT_CAPABILITIES_FILE,
          project: saved,
          resolved,
          kbDocs,
          skills,
        });
        return;
      }

      if (pathname === "/api/kb/search" && method === "GET") {
        const q = (parsedUrl.searchParams.get("q") ?? "").trim();
        const rawLimit = parsedUrl.searchParams.get("limit");
        const project = await loadProjectCapabilities(configsDir);
        const resolved = resolveCapabilitiesConfig(undefined, project);
        const limit = rawLimit ? Math.max(1, Math.min(20, Math.floor(Number(rawLimit) || resolved.kb.maxResults))) : resolved.kb.maxResults;
        const hits = q ? await searchKb(resolved.kb.dir, q, limit) : [];
        sendJson(res, 200, { dir: resolved.kb.dir, query: q, hits });
        return;
      }

      if (pathname === "/api/kb/docs" && (method === "GET" || method === "PUT" || method === "DELETE")) {
        const project = await loadProjectCapabilities(configsDir);
        const resolved = resolveCapabilitiesConfig(undefined, project);
        if (method === "GET") {
          const docPath = parsedUrl.searchParams.get("path");
          if (docPath !== null && docPath.trim()) {
            try {
              const doc = await readKbDocumentRaw(resolved.kb.dir, docPath);
              sendJson(res, 200, doc);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              throw new UiHttpError(msg.includes("not found") ? 404 : 400, msg);
            }
            return;
          }
          const docs = await listKbDocuments(resolved.kb.dir);
          sendJson(res, 200, { dir: resolved.kb.dir, docs });
          return;
        }
        if (method === "PUT") {
          const body = (await readJsonBody(req)) as { path?: unknown; content?: unknown };
          if (typeof body.path !== "string" || typeof body.content !== "string") {
            throw new UiHttpError(400, "path and content strings are required.");
          }
          try {
            const doc = await writeKbDocument(resolved.kb.dir, body.path, body.content);
            sendJson(res, 200, { saved: true, doc });
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
          return;
        }
        const delPath = parsedUrl.searchParams.get("path") ?? "";
        if (!delPath.trim()) {
          throw new UiHttpError(400, "path query parameter is required.");
        }
        try {
          await deleteKbDocument(resolved.kb.dir, delPath);
          sendJson(res, 200, { deleted: true, path: delPath });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new UiHttpError(msg.includes("not found") ? 404 : 400, msg);
        }
        return;
      }

      if (pathname === "/api/skills" && method === "GET") {
        const project = await loadProjectCapabilities(configsDir);
        const resolved = resolveCapabilitiesConfig(undefined, project);
        const skillName = parsedUrl.searchParams.get("name");
        if (skillName !== null && skillName.trim()) {
          try {
            const skill = await readSkillRaw(resolved.skills.dir, skillName);
            sendJson(res, 200, skill);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            throw new UiHttpError(msg.includes("not found") ? 404 : 400, msg);
          }
          return;
        }
        const skills = await listSkills(resolved.skills.dir);
        sendJson(res, 200, { dir: resolved.skills.dir, allowed: resolved.skills.allowed, skills });
        return;
      }

      const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
      if (skillMatch && (method === "PUT" || method === "DELETE")) {
        const name = decodeURIComponent(skillMatch[1]!);
        const project = await loadProjectCapabilities(configsDir);
        const resolved = resolveCapabilitiesConfig(undefined, project);
        if (method === "PUT") {
          const body = (await readJsonBody(req)) as { content?: unknown };
          if (typeof body.content !== "string") {
            throw new UiHttpError(400, "content string is required.");
          }
          try {
            const skill = await saveSkillDocument(resolved.skills.dir, name, body.content);
            sendJson(res, 200, { saved: true, skill });
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
          return;
        }
        try {
          await deleteSkill(resolved.skills.dir, name);
          sendJson(res, 200, { deleted: true, name });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw new UiHttpError(msg.includes("not found") ? 404 : 400, msg);
        }
        return;
      }

      const taskCfgMatch = pathname.match(/^\/api\/configs\/tasks\/([^/]+)$/);
      if (taskCfgMatch && (method === "PUT" || method === "DELETE")) {
        const rawFile = decodeURIComponent(taskCfgMatch[1]!);
        const { file, path: targetPath } = resolveWritableLocalConfigPath(configsDir, rawFile);
        if (method === "DELETE") {
          if (!existsSync(targetPath)) {
            throw new UiHttpError(404, `Task config not found: ${file}`);
          }
          await unlink(targetPath);
          sendJson(res, 200, { file, deleted: true });
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const rawTask = (body && typeof body === "object" && "task" in body ? body.task : body) as TaskConfig;
        let normalized: TaskConfig;
        try {
          normalized = normalizeTaskConfig(rawTask);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }
        await writeJsonAtomic(targetPath, normalized);
        sendJson(res, 200, { file, saved: true, task: normalized });
        return;
      }

      if (method === "POST" && pathname === "/api/configs/models/test") {
        const body = (await readJsonBody(req)) as { profile?: unknown; inlineApiKey?: unknown };
        const profile = sanitizeModelProfile(body.profile);
        try {
          validateModelProfile(profile);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }
        const effectiveTimeoutMs =
          typeof profile.timeoutMs === "number" &&
          Number.isFinite(profile.timeoutMs) &&
          profile.timeoutMs > 0
            ? Math.floor(profile.timeoutMs)
            : DEFAULT_MODEL_TEST_TIMEOUT_MS;
        const inlineKey =
          typeof body.inlineApiKey === "string" && body.inlineApiKey.trim()
            ? body.inlineApiKey.trim()
            : undefined;
        const tempEnvVar = inlineKey && profile.apiKeyEnv ? profile.apiKeyEnv : undefined;
        const prevEnvVal = tempEnvVar ? process.env[tempEnvVar] : undefined;

        const clientAbort = new AbortController();
        const onResClose = () => {
          if (!res.writableEnded) clientAbort.abort();
        };
        res.once("close", onResClose);
        const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
        const combinedSignal = AbortSignal.any([clientAbort.signal, timeoutSignal]);

        const startedAt = Date.now();
        try {
          if (tempEnvVar && inlineKey) {
            process.env[tempEnvVar] = inlineKey;
          }
          let resolved;
          try {
            resolved = resolveModelProfile(profile);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            sendJson(res, 200, {
              ok: false,
              latencyMs: Date.now() - startedAt,
              timeoutMs: effectiveTimeoutMs,
              error: msg,
            });
            return;
          }
          const effectiveApiKey = inlineKey ?? resolved.apiKey;
          const resp = await resolved.models.completeSimple(
            resolved.model,
            {
              messages: [{ role: "user", content: "Reply OK", timestamp: Date.now() }],
            },
            {
              ...(effectiveApiKey !== undefined ? { apiKey: effectiveApiKey } : {}),
              maxTokens: 16,
              timeoutMs: effectiveTimeoutMs,
              signal: combinedSignal,
            },
          );
          const latencyMs = Date.now() - startedAt;
          if (resp.stopReason === "error" || resp.stopReason === "aborted") {
            const errText = timeoutSignal.aborted
              ? `Request timed out after ${effectiveTimeoutMs}ms (可调大该模型配置中的 timeoutMs 后重试).`
              : (resp.errorMessage ?? `Model returned stopReason=${resp.stopReason}`);
            sendJson(res, 200, {
              ok: false,
              latencyMs,
              timeoutMs: effectiveTimeoutMs,
              stopReason: resp.stopReason,
              error: errText,
            });
            return;
          }
          const preview = resp.content
            .filter((c) => c.type === "text")
            .map((c) => c.text)
            .join(" ")
            .trim()
            .slice(0, 120);
          sendJson(res, 200, {
            ok: true,
            latencyMs,
            timeoutMs: effectiveTimeoutMs,
            responseModel: resp.model,
            stopReason: resp.stopReason,
            preview: preview || "(empty text reply)",
          });
        } catch (err) {
          const errText = timeoutSignal.aborted
            ? `Request timed out after ${effectiveTimeoutMs}ms (可调大该模型配置中的 timeoutMs 后重试).`
            : err instanceof Error
              ? err.message
              : String(err);
          sendJson(res, 200, {
            ok: false,
            latencyMs: Date.now() - startedAt,
            timeoutMs: effectiveTimeoutMs,
            error: errText,
          });
        } finally {
          res.off("close", onResClose);
          if (tempEnvVar) {
            if (prevEnvVal === undefined) delete process.env[tempEnvVar];
            else process.env[tempEnvVar] = prevEnvVal;
          }
        }
        return;
      }

      const modelCfgMatch = pathname.match(/^\/api\/configs\/models\/([^/]+)$/);
      if (modelCfgMatch && (method === "PUT" || method === "DELETE")) {
        const rawFile = decodeURIComponent(modelCfgMatch[1]!);
        const { file, path: targetPath } = resolveWritableLocalConfigPath(configsDir, rawFile);
        if (method === "DELETE") {
          if (!existsSync(targetPath)) {
            throw new UiHttpError(404, `Model profile not found: ${file}`);
          }
          await unlink(targetPath);
          sendJson(res, 200, { file, deleted: true });
          return;
        }
        const body = (await readJsonBody(req)) as Record<string, unknown>;
        const rawProfile =
          body && typeof body === "object" && "profile" in body ? body.profile : body;
        const apiKeyValue =
          body && typeof body === "object" && typeof body.apiKeyValue === "string"
            ? body.apiKeyValue.trim()
            : "";
        const profile = sanitizeModelProfile(rawProfile);
        try {
          validateModelProfile(profile);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }
        if (profile.mode === "builtin") {
          const found = builtinModels().getModel(profile.provider, profile.modelId);
          if (!found) {
            throw new UiHttpError(
              400,
              `Built-in model not found: provider="${profile.provider}", modelId="${profile.modelId}"`,
            );
          }
        }
        if (apiKeyValue) {
          if (!profile.apiKeyEnv || !isValidEnvVarName(profile.apiKeyEnv)) {
            throw new UiHttpError(
              400,
              "To save an API Key, specify a valid apiKeyEnv name (e.g. DEEPSEEK_API_KEY).",
            );
          }
          try {
            await setLocalEnvSecret(envFile, profile.apiKeyEnv, apiKeyValue);
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
        }
        await writeJsonAtomic(targetPath, profile);
        sendJson(res, 200, {
          file,
          saved: true,
          profile,
          apiKeyUpdated: Boolean(apiKeyValue),
        });
        return;
      }

      if (method === "PUT" && pathname === "/api/secrets") {
        const body = (await readJsonBody(req)) as { envVar?: unknown; value?: unknown };
        if (typeof body.envVar !== "string" || !body.envVar.trim()) {
          throw new UiHttpError(400, "envVar is required.");
        }
        const value =
          body.value === null || body.value === undefined
            ? null
            : typeof body.value === "string"
              ? body.value
              : String(body.value);
        try {
          await setLocalEnvSecret(envFile, body.envVar, value);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }
        const refreshed = await listConfigs(configsDir, envFile);
        sendJson(res, 200, { ok: true, secrets: refreshed.secrets });
        return;
      }

      if (method === "POST" && pathname === "/api/runs/start") {
        const rawBody = (await readJsonBody(req)) as StartRunRequestBody;
        if (rawBody.arch !== "v1" && rawBody.arch !== "baseline") {
          throw new UiHttpError(400, "arch must be 'v1' or 'baseline'.");
        }
        const arch: RunArchitecture = rawBody.arch;

        if (typeof rawBody.modelFile !== "string" || !rawBody.modelFile.trim()) {
          throw new UiHttpError(400, "modelFile is required.");
        }

        const modelPath = resolveConfigPath(configsDir, rawBody.modelFile);

        let task: TaskConfig;
        if (rawBody.task && typeof rawBody.task === "object") {
          try {
            task = normalizeTaskConfig(rawBody.task as TaskConfig);
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
        } else if (typeof rawBody.taskFile === "string" && rawBody.taskFile.trim()) {
          const taskPath = resolveConfigPath(configsDir, rawBody.taskFile);
          try {
            task = await loadTaskConfig(taskPath);
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
        } else if (typeof rawBody.templateId === "string" && rawBody.templateId.trim()) {
          const templateId = rawBody.templateId.trim();
          if (templateId.startsWith("file:")) {
            const tplPath = resolveConfigPath(configsDir, templateId.slice(5));
            try {
              task = await loadTaskConfig(tplPath);
            } catch (err) {
              throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
            }
          } else {
            const found = BUILTIN_TASK_TEMPLATES.find((t) => t.id === templateId);
            if (!found) {
              throw new UiHttpError(400, `Unknown task template: ${templateId}`);
            }
            const cloned = structuredClone(found.task);
            try {
              task = normalizeTaskConfig(cloned);
            } catch (err) {
              throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
            }
          }
        } else {
          throw new UiHttpError(400, "templateId, taskFile, or task is required.");
        }

        const ov = rawBody.taskOverrides;
        if (ov && typeof ov === "object") {
          const overrideEndpoints = parseEndpoints(ov.endpoints);
          const maxWallTimeSec = parseNonNegativeNumber(ov.maxWallTimeSec, "maxWallTimeSec");
          const stepBashBudget = parsePositiveNumber(ov.stepBashBudget, "stepBashBudget");
          const commandTimeoutSec = parsePositiveNumber(ov.commandTimeoutSec, "commandTimeoutSec");
          const overrideTaskId =
            typeof ov.taskId === "string" && ov.taskId.trim() ? ov.taskId.trim() : undefined;
          const overrideTargetName =
            typeof ov.targetName === "string" && ov.targetName.trim()
              ? ov.targetName.trim()
              : undefined;
          const notes =
            typeof ov.notes === "string"
              ? ov.notes.trim() || undefined
              : task.target.notes;
          const nextTargetName =
            overrideTargetName ??
            (overrideTaskId && task.target.name === "target-service"
              ? overrideTaskId
              : task.target.name);
          const merged: TaskConfig = {
            ...task,
            taskId: overrideTaskId ?? task.taskId,
            objective:
              typeof ov.objective === "string" && ov.objective.trim()
                ? ov.objective.trim()
                : task.objective,
            target: {
              ...task.target,
              name: nextTargetName,
              endpoints: overrideEndpoints ?? task.target.endpoints,
              ...(notes !== undefined ? { notes } : {}),
            },
            sandbox: {
              ...task.sandbox,
              ...(typeof ov.sandboxImage === "string" && ov.sandboxImage.trim()
                ? { image: ov.sandboxImage.trim() }
                : {}),
              ...(commandTimeoutSec !== undefined ? { commandTimeoutSec } : {}),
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

        // Merge project default capabilities -> task capabilities -> per-run launch overrides
        let launchCapOverride: CapabilitiesConfig | undefined;
        if (ov && typeof ov === "object" && ov.capabilities && typeof ov.capabilities === "object") {
          const rawCapOv = ov.capabilities as Record<string, unknown>;
          const normalizedOv: CapabilitiesConfig = {};
          if (typeof rawCapOv.kb === "boolean") normalizedOv.kb = { enabled: rawCapOv.kb };
          else if (rawCapOv.kb && typeof rawCapOv.kb === "object") normalizedOv.kb = rawCapOv.kb as CapabilitiesConfig["kb"];
          if (typeof rawCapOv.skills === "boolean") normalizedOv.skills = { enabled: rawCapOv.skills };
          else if (rawCapOv.skills && typeof rawCapOv.skills === "object") normalizedOv.skills = rawCapOv.skills as CapabilitiesConfig["skills"];
          if (typeof rawCapOv.webFetch === "boolean") normalizedOv.webFetch = { enabled: rawCapOv.webFetch };
          else if (rawCapOv.webFetch && typeof rawCapOv.webFetch === "object") normalizedOv.webFetch = rawCapOv.webFetch as CapabilitiesConfig["webFetch"];
          if (typeof rawCapOv.webSearch === "boolean") normalizedOv.webSearch = { enabled: rawCapOv.webSearch };
          else if (rawCapOv.webSearch && typeof rawCapOv.webSearch === "object") normalizedOv.webSearch = rawCapOv.webSearch as CapabilitiesConfig["webSearch"];
          try {
            launchCapOverride = validateCapabilitiesConfig(normalizedOv);
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
        }
        const projectCaps = await loadProjectCapabilities(configsDir);
        const taskForSave = task;
        const resolvedCaps = resolveCapabilitiesConfig(
          mergeCapabilitiesConfig(task.capabilities, launchCapOverride),
          projectCaps,
        );
        task = { ...task, capabilities: resolvedCaps };

        let resolvedModel;
        try {
          const profile = await loadModelProfile(modelPath);
          resolvedModel = resolveModelProfile(profile);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }

        let saveTarget: { file: string; path: string } | undefined;
        if (typeof rawBody.saveTaskAs === "string" && rawBody.saveTaskAs.trim()) {
          saveTarget = resolveWritableLocalConfigPath(configsDir, rawBody.saveTaskAs);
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

        let savedTaskFile: string | undefined;
        if (saveTarget) {
          await writeJsonAtomic(saveTarget.path, taskForSave);
          savedTaskFile = saveTarget.file;
        }

        const controller = new AbortController();
        const pauseController = new RunPauseController();
        const hintChannel = new RunHintChannel();
        const budgetController = new RunBudgetController(task.budget.maxWallTimeSec === 0);
        const info: ActiveRunInfo = {
          runId: requestedRunId,
          arch,
          startedAtMs: Date.now(),
          controller,
          pauseController,
          hintChannel,
          budgetController,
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
          pauseGate: pauseController,
          hintChannel,
          budgetController,
          onBudgetReady: (tracker: NonNullable<ActiveRunInfo["budgetTracker"]>) => {
            info.budgetTracker = tracker;
          },
          ...(opts?.createSandbox ? { createSandbox: opts.createSandbox } : {}),
          ...(opts?.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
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

        sendJson(res, 202, {
          runId: requestedRunId,
          arch,
          status: "started",
          ...(savedTaskFile ? { savedTaskFile } : {}),
        });
        return;
      }

      const reportMatch = pathname.match(/^\/api\/runs\/([^/]+)\/report$/);
      if (method === "GET" && reportMatch) {
        const runId = decodeURIComponent(reportMatch[1]!);
        const detail = await loadRunDetail(runsDir, runId, activeRuns);
        const markdown = buildStructuredMarkdownReport(buildReportInputFromDetail(detail));
        const filename = `${runId}-report.md`;
        if (parsedUrl.searchParams.get("download") === "1") {
          res.writeHead(200, {
            "content-type": "text/markdown; charset=utf-8",
            "content-disposition": `attachment; filename="${filename}"`,
            "cache-control": "no-store",
          });
          res.end(markdown);
          return;
        }
        sendJson(res, 200, {
          runId,
          filename,
          markdown,
          generatedAt: new Date().toISOString(),
        });
        return;
      }

      const chatMatch = pathname.match(/^\/api\/runs\/([^/]+)\/chat$/);
      if (chatMatch && (method === "GET" || method === "POST" || method === "DELETE")) {
        const runId = decodeURIComponent(chatMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        const chatPath = join(resolve(runsDir), runId, "chat.jsonl");
        if (method === "GET") {
          const detail = await loadRunDetail(runsDir, runId, activeRuns);
          sendJson(res, 200, { runId, messages: detail.chatMessages });
          return;
        }
        if (method === "DELETE") {
          const runDir = join(resolve(runsDir), runId);
          if (!existsSync(runDir) && !activeRuns.has(runId)) {
            throw new UiHttpError(404, `Run not found: ${runId}`);
          }
          await rm(chatPath, { force: true });
          sendJson(res, 200, { runId, cleared: true });
          return;
        }

        const detail = await loadRunDetail(runsDir, runId, activeRuns);
        const body = (await readJsonBody(req)) as { message?: unknown; modelFile?: unknown };
        if (typeof body.message !== "string") {
          throw new UiHttpError(400, "message must be a string.");
        }
        const trimmedMessage = body.message.trim();
        if (!trimmedMessage) {
          throw new UiHttpError(400, "message cannot be empty.");
        }
        if (trimmedMessage.length > MAX_CHAT_MESSAGE_CHARS) {
          throw new UiHttpError(
            400,
            `message exceeds ${MAX_CHAT_MESSAGE_CHARS} characters.`,
          );
        }
        const requestedModelFile =
          typeof body.modelFile === "string" && body.modelFile.trim()
            ? body.modelFile.trim()
            : undefined;
        const { profile, resolved } = await resolveSidecarModel(
          configsDir,
          envFile,
          detail,
          requestedModelFile,
        );
        const effectiveTimeoutMs =
          typeof profile.timeoutMs === "number" &&
          Number.isFinite(profile.timeoutMs) &&
          profile.timeoutMs > 0
            ? Math.floor(profile.timeoutMs)
            : DEFAULT_MODEL_TEST_TIMEOUT_MS;

        const clientAbort = new AbortController();
        const onResClose = () => {
          if (!res.writableEnded) clientAbort.abort();
        };
        res.once("close", onResClose);
        const timeoutSignal = AbortSignal.timeout(effectiveTimeoutMs);
        const combinedSignal = AbortSignal.any([clientAbort.signal, timeoutSignal]);

        const sidecarSystem = [
          "You are a read-only sidecar assistant for the Drink evaluation console.",
          "You answer operator questions about progress, bottlenecks, verified evidence, excluded paths, and structured summary reports using ONLY the provided run snapshot below.",
          "Rules:",
          "1. You do NOT have bash access and cannot modify the running execution. Never claim you ran commands or changed the run state.",
          "2. Ground every factual statement strictly in the provided Facts (`condition` / `rawObservation`), Steps, Action Timeline, and Operator Hints. State clearly if something has not been tested or recorded yet.",
          "3. If the operator wants to steer a running task, give concise actionable suggestions they can copy into Hint mode.",
          "4. Reply in the same language as the operator's latest question (default to clear, structured Chinese if asked in Chinese).",
          "",
          buildSidecarContextMarkdown(buildReportInputFromDetail(detail)),
        ].join("\n");

        const history = detail.chatMessages.slice(-12);
        const messages: Message[] = [
          { role: "system", content: sidecarSystem, timestamp: Date.now() },
        ];
        for (const m of history) {
          const ts = Date.parse(m.ts) || Date.now();
          if (m.role === "user") {
            messages.push({ role: "user", content: m.content, timestamp: ts });
          } else {
            messages.push({
              role: "assistant",
              content: [{ type: "text", text: m.content }],
              api: resolved.model.api,
              provider: resolved.model.provider,
              model: resolved.model.id,
              usage: {
                input: 0,
                output: 0,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 0,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
              },
              stopReason: "stop",
              timestamp: ts,
            });
          }
        }
        const userTs = new Date().toISOString();
        messages.push({ role: "user", content: trimmedMessage, timestamp: Date.now() });

        const startedAt = Date.now();
        try {
          const resp = await resolved.models.completeSimple(
            resolved.model,
            { messages },
            {
              ...(resolved.apiKey !== undefined ? { apiKey: resolved.apiKey } : {}),
              maxTokens: Math.min(resolved.maxTokens ?? 2048, 4096),
              timeoutMs: effectiveTimeoutMs,
              signal: combinedSignal,
            },
          );
          const latencyMs = Date.now() - startedAt;
          if (resp.stopReason === "error" || resp.stopReason === "aborted") {
            const errText = timeoutSignal.aborted
              ? `Sidecar request timed out after ${effectiveTimeoutMs}ms.`
              : (resp.errorMessage ?? `Model returned stopReason=${resp.stopReason}`);
            throw new UiHttpError(timeoutSignal.aborted ? 504 : 502, errText);
          }
          const replyText =
            resp.content
              .filter((c) => c.type === "text")
              .map((c) => c.text)
              .join("\n")
              .trim() || "(empty reply)";

          const baseIdx = detail.chatMessages.length;
          const userMsg: UiChatMessage = {
            id: `c${String(baseIdx + 1).padStart(3, "0")}`,
            role: "user",
            content: trimmedMessage,
            ts: userTs,
          };
          const assistantMsg: UiChatMessage = {
            id: `c${String(baseIdx + 2).padStart(3, "0")}`,
            role: "assistant",
            content: replyText,
            ts: new Date().toISOString(),
            modelLabel: `${resolved.model.provider}/${resp.model || resolved.model.id}`,
            latencyMs,
            usage: {
              input: resp.usage.input ?? 0,
              output: resp.usage.output ?? 0,
              totalTokens:
                resp.usage.totalTokens > 0
                  ? resp.usage.totalTokens
                  : (resp.usage.input ?? 0) + (resp.usage.output ?? 0),
            },
          };

          await mkdir(join(resolve(runsDir), runId), { recursive: true });
          await appendFile(
            chatPath,
            `${JSON.stringify(userMsg)}\n${JSON.stringify(assistantMsg)}\n`,
            "utf8",
          );
          sendJson(res, 200, {
            runId,
            userMessage: userMsg,
            assistantMessage: assistantMsg,
            messages: [...detail.chatMessages, userMsg, assistantMsg],
          });
        } finally {
          res.off("close", onResClose);
        }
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

      const extendMatch = pathname.match(/^\/api\/runs\/([^/]+)\/extend$/);
      if (method === "POST" && extendMatch) {
        const runId = decodeURIComponent(extendMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        const active = activeRuns.get(runId);
        if (!active || !active.budgetController) {
          throw new UiHttpError(404, `No active UI-managed run found for ${runId}.`);
        }
        const body = (await readJsonBody(req)) as { addSec?: unknown; unlimited?: unknown };
        if (body.unlimited === true) {
          active.budgetController.setUnlimitedWallTime();
          sendJson(res, 200, { runId, maxWallTimeSec: null, unlimited: true });
          return;
        }
        const addSec = body.addSec === undefined ? 600 : Number(body.addSec);
        if (!Number.isFinite(addSec) || addSec <= 0 || addSec > 86_400) {
          throw new UiHttpError(400, "addSec must be a positive number <= 86400.");
        }
        active.budgetController.extendWallTime(addSec);
        const effMax = active.budgetTracker?.getEffectiveMaxWallTimeSec();
        sendJson(res, 200, {
          runId,
          addedSec: Math.floor(addSec),
          maxWallTimeSec: effMax ?? null,
          unlimited: false,
        });
        return;
      }

      const continueMatch = pathname.match(/^\/api\/runs\/([^/]+)\/continue$/);
      if (method === "POST" && continueMatch) {
        const runId = decodeURIComponent(continueMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        if (activeRuns.has(runId)) {
          throw new UiHttpError(409, `Run is already running: ${runId}`);
        }
        const detail = await loadRunDetail(runsDir, runId, activeRuns);
        const graphPath = join(resolve(runsDir), runId, "graph.jsonl");
        if (detail.arch !== "v1" || !existsSync(graphPath)) {
          throw new UiHttpError(
            400,
            "Only V1 runs with persisted graph.jsonl can be resumed in place.",
          );
        }
        const body = (await readJsonBody(req)) as {
          addWallTimeSec?: unknown;
          unlimited?: unknown;
          modelFile?: unknown;
          hint?: unknown;
        };
        const unlimited = Boolean(body.unlimited) || body.addWallTimeSec === 0;
        let addWallTimeSec = 900;
        if (!unlimited && body.addWallTimeSec !== undefined) {
          const parsed = Number(body.addWallTimeSec);
          if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 86_400) {
            throw new UiHttpError(400, "addWallTimeSec must be a positive number <= 86400 (or 0 for unlimited).");
          }
          addWallTimeSec = Math.floor(parsed);
        }
        const requestedModelFile =
          typeof body.modelFile === "string" && body.modelFile.trim()
            ? body.modelFile.trim()
            : undefined;
        const { resolved: resolvedModel } = await resolveSidecarModel(
          configsDir,
          envFile,
          detail,
          requestedModelFile,
        );

        let task: TaskConfig;
        if (detail.snapshot?.task) {
          task = normalizeTaskConfig(structuredClone(detail.snapshot.task));
        } else if (detail.graphState?.goal) {
          task = normalizeTaskConfig({
            taskId: detail.graphState.goal.taskId,
            objective: detail.graphState.goal.objective,
            target: detail.graphState.goal.target,
            sandbox: {},
            budget: {},
          });
        } else {
          throw new UiHttpError(400, "Cannot reconstruct task config for resume.");
        }

        const controller = new AbortController();
        const pauseController = new RunPauseController();
        const hintChannel = new RunHintChannel(detail.graphState?.hintOrder.length ?? 0);
        if (typeof body.hint === "string" && body.hint.trim()) {
          try {
            hintChannel.enqueue(body.hint, false);
          } catch (err) {
            throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
          }
        }
        const budgetController = new RunBudgetController(unlimited);
        const info: ActiveRunInfo = {
          runId,
          arch: "v1",
          startedAtMs: Date.now(),
          controller,
          pauseController,
          hintChannel,
          budgetController,
          taskId: task.taskId,
          modelProfileId: resolvedModel.profileId,
          provider: resolvedModel.model.provider,
          modelId: resolvedModel.model.id,
        };
        activeRuns.set(runId, info);

        runV1(task, resolvedModel, {
          runsDir,
          runId,
          resume: true,
          resumeAddWallTimeSec: unlimited ? 0 : addWallTimeSec,
          resumeUnlimited: unlimited,
          signal: controller.signal,
          pauseGate: pauseController,
          hintChannel,
          budgetController,
          onBudgetReady: (tracker) => {
            info.budgetTracker = tracker;
          },
          ...(opts?.createSandbox ? { createSandbox: opts.createSandbox } : {}),
          ...(opts?.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
        })
          .catch((err) => {
            info.error = err instanceof Error ? err.message : String(err);
          })
          .finally(() => {
            activeRuns.delete(runId);
          });

        sendJson(res, 202, {
          runId,
          status: "resumed",
          unlimited,
          addWallTimeSec: unlimited ? 0 : addWallTimeSec,
        });
        return;
      }

      const pauseMatch = pathname.match(/^\/api\/runs\/([^/]+)\/pause$/);
      if (method === "POST" && pauseMatch) {
        const runId = decodeURIComponent(pauseMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        const active = activeRuns.get(runId);
        if (!active) {
          throw new UiHttpError(404, `No active UI-managed run found for ${runId}.`);
        }
        active.pauseController?.pause();
        sendJson(res, 200, {
          runId,
          paused: true,
          waiting: Boolean(active.pauseController?.isWaiting()),
        });
        return;
      }

      const resumeMatch = pathname.match(/^\/api\/runs\/([^/]+)\/resume$/);
      if (method === "POST" && resumeMatch) {
        const runId = decodeURIComponent(resumeMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        const active = activeRuns.get(runId);
        if (!active) {
          throw new UiHttpError(404, `No active UI-managed run found for ${runId}.`);
        }
        active.pauseController?.resume();
        sendJson(res, 200, { runId, paused: false });
        return;
      }

      const hintMatch = pathname.match(/^\/api\/runs\/([^/]+)\/hint$/);
      if (method === "POST" && hintMatch) {
        const runId = decodeURIComponent(hintMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        const active = activeRuns.get(runId);
        if (!active || !active.hintChannel) {
          throw new UiHttpError(404, `No active UI-managed run found for ${runId}.`);
        }
        const body = (await readJsonBody(req)) as { text?: unknown; replanNow?: unknown };
        if (typeof body.text !== "string") {
          throw new UiHttpError(400, "Hint text must be a string.");
        }
        const replanNow = active.arch === "v1" && Boolean(body.replanNow);
        let hint;
        try {
          hint = active.hintChannel.enqueue(body.text, replanNow);
        } catch (err) {
          throw new UiHttpError(400, err instanceof Error ? err.message : String(err));
        }
        sendJson(res, 200, {
          runId,
          hint,
          pendingCount: active.hintChannel.getPendingCount(),
        });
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
        active.pauseController?.resume();
        sendJson(res, 200, { runId, aborted: true });
        return;
      }

      const detailMatch = pathname.match(/^\/api\/runs\/([^/]+)$/);
      if (detailMatch && method === "GET") {
        const runId = decodeURIComponent(detailMatch[1]!);
        const detail = await loadRunDetail(runsDir, runId, activeRuns);
        sendJson(res, 200, detail);
        return;
      }

      if (detailMatch && method === "DELETE") {
        const runId = decodeURIComponent(detailMatch[1]!);
        if (!isSafeRunId(runId)) {
          throw new UiHttpError(400, "Invalid runId.");
        }
        if (activeRuns.has(runId)) {
          throw new UiHttpError(
            409,
            `Run is currently running in UI: ${runId}. Abort it before deleting.`,
          );
        }
        const absRoot = resolve(runsDir);
        const targetDir = resolve(absRoot, runId);
        if (!targetDir.startsWith(absRoot + sep)) {
          throw new UiHttpError(403, "Run path escapes runs directory.");
        }
        if (!existsSync(targetDir)) {
          throw new UiHttpError(404, `Run not found: ${runId}`);
        }
        const force = parsedUrl.searchParams.get("force") === "1";
        if (!force) {
          try {
            const detail = await loadRunDetail(runsDir, runId, activeRuns);
            if (detail.liveProgress.isRunning) {
              throw new UiHttpError(
                409,
                `Run appears to be actively running externally: ${runId}. Stop it first or delete with force=1.`,
              );
            }
          } catch (err) {
            if (err instanceof UiHttpError && err.statusCode === 409) throw err;
            // Allow deleting incomplete/corrupt directories that lack trace/graph/snapshot files.
          }
        }
        await rm(targetDir, { recursive: true, force: true });
        sendJson(res, 200, { runId, deleted: true });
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
  server.requestTimeout = 0;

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
        info.pauseController?.resume();
      }
      await new Promise<void>((resolvePromise) => {
        server.close(() => resolvePromise());
      });
    },
  };
}
