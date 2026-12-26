import { existsSync } from "node:fs";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { join, posix, resolve, sep } from "node:path";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import {
  listSecretStatuses,
  maskSecret,
  type SecretStatusEntry,
} from "../config/env-store.js";
import {
  loadProjectCapabilities,
  resolveCapabilitiesConfig,
  toCapabilityFlags,
} from "../config/capabilities.js";
import { listKbDocuments } from "../capabilities/kb.js";
import { listSkills } from "../capabilities/skills.js";
import { DEFAULT_TRUNCATION_CONFIG } from "../config/loader.js";
import type { DefaultBudgetTracker, RunBudgetController } from "../core/budget.js";
import type { OperatorHintRequest, RunHintChannel } from "../core/hint.js";
import type { RunPauseController } from "../core/pause.js";
import { reduceGraph } from "../graph/store.js";
import { computeRunMetrics } from "../inspect/metrics.js";
import type {
  BudgetConfig,
  CapabilitiesConfig,
  ModelProfile,
  ResolvedCapabilitiesConfig,
  RunArchitecture,
  TargetSpec,
  TaskConfig,
} from "../types/config.js";
import type { DeciderOutcome, GraphEvent, GraphState, StopReasonKind } from "../types/graph.js";
import type { RunMetrics, TraceEvent, TraceRunEndEvent, TraceRunStartEvent } from "../types/trace.js";

const ACTIVE_CLI_STALE_MS = 10 * 60 * 1000;
const MAX_OUTPUT_READ_BYTES = 262_144;
const SAFE_ID_RE = /^[a-zA-Z0-9._-]+$/;

export type UiRunStatus =
  | "running"
  | "paused"
  | "achieved"
  | "exhausted"
  | "blocked"
  | "budget_exceeded"
  | "error"
  | "aborted"
  | "completed"
  | "incomplete";

export interface ActiveRunInfo {
  runId: string;
  arch: RunArchitecture;
  startedAtMs: number;
  controller: AbortController;
  pauseController?: RunPauseController;
  hintChannel?: RunHintChannel;
  budgetController?: RunBudgetController;
  budgetTracker?: DefaultBudgetTracker;
  taskId: string;
  modelProfileId: string;
  provider: string;
  modelId: string;
  error?: string;
}

export interface UiRunSummary {
  runId: string;
  arch: RunArchitecture | "unknown";
  status: UiRunStatus;
  stopReason?: StopReasonKind;
  outcome?: DeciderOutcome;
  isRunning: boolean;
  isPaused: boolean;
  pauseWaiting: boolean;
  isManagedByUi: boolean;
  taskId: string;
  modelLabel: string;
  livePhase: string;
  startedAtMs: number;
  updatedAtMs: number;
  elapsedSec: number;
  maxWallTimeSec: number | null;
  factsCount: number;
  stepsCount: number;
  bashCalls: number;
  totalTokens: number;
  cacheHitRate: number | null;
  capabilities?: {
    kb: boolean;
    skills: boolean;
    webFetch: boolean;
    webSearch: boolean;
  };
}

export interface UiLiveProgress {
  isRunning: boolean;
  isPaused: boolean;
  pauseWaiting: boolean;
  pausedSec: number;
  isManagedByUi: boolean;
  pendingHints: OperatorHintRequest[];
  operatorHintsCount: number;
  currentPhase: string;
  currentRound: number;
  currentStepId: string | null;
  currentTurn: number;
  currentStepBashCalls: number;
  stepBashBudget: number | null;
  totalBashCalls: number;
  maxTotalBashCalls: number | null;
  elapsedSec: number;
  maxWallTimeSec: number | null;
  lastEventTs: string | null;
}

export interface UiTaskSnapshot {
  runId: string;
  arch: RunArchitecture;
  task: TaskConfig;
  modelProfile: {
    profileId: string;
    provider: string;
    modelId: string;
  };
}

export interface UiSummaryFile {
  runId: string;
  arch: RunArchitecture;
  taskId: string;
  stopReason: StopReasonKind;
  outcome?: DeciderOutcome;
  summary: string;
  metrics: RunMetrics;
}

export interface UiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  ts: string;
  modelLabel?: string;
  latencyMs?: number;
  usage?: { input: number; output: number; totalTokens: number };
}

export interface UiRunDetail {
  runId: string;
  arch: RunArchitecture | "unknown";
  status: UiRunStatus;
  summary: UiSummaryFile | null;
  snapshot: UiTaskSnapshot | null;
  graphState: GraphState | null;
  graphEvents: GraphEvent[];
  traceEvents: TraceEvent[];
  chatMessages: UiChatMessage[];
  metrics: RunMetrics;
  liveProgress: UiLiveProgress;
}

export interface UiConfigTaskEntry {
  file: string;
  readonly: boolean;
  taskId: string;
  objective: string;
  target: TargetSpec;
  budget: BudgetConfig;
  sandboxImage?: string;
  raw: TaskConfig;
}

export interface UiConfigModelEntry {
  file: string;
  readonly: boolean;
  profileId: string;
  mode: ModelProfile["mode"];
  provider: string;
  modelId: string;
  apiKeyEnv?: string;
  apiKeySet: boolean;
  maskedApiKey: string | null;
  raw: ModelProfile;
}

export interface UiTaskTemplate {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  sourceFile?: string;
  task: TaskConfig;
}

export const BUILTIN_TASK_TEMPLATES: readonly UiTaskTemplate[] = [
  {
    id: "builtin:standard",
    name: "标准模板（15分钟 · 15 Bash/步）",
    description: "默认 Kali-slim 沙箱，适合常规单目标评估",
    builtin: true,
    task: {
      taskId: "standard-task",
      objective: "Verify the target service behavior and collect concrete evidence.",
      target: {
        name: "target-service",
        endpoints: ["http://host.docker.internal:8080"],
      },
      sandbox: {
        containerMode: "ephemeral",
        image: "drink-kali-slim:latest",
        network: "bridge",
        addHostGateway: true,
        commandTimeoutSec: 90,
        memoryMb: 2048,
        cpus: 2,
        pidsLimit: 256,
        keepContainer: false,
        truncation: { ...DEFAULT_TRUNCATION_CONFIG },
      },
      budget: {
        maxWallTimeSec: 900,
        stepBashBudget: 15,
      },
    },
  },
  {
    id: "builtin:deep",
    name: "长任务模板（30分钟 · 20 Bash/步）",
    description: "放宽墙钟与单步预算，适合复杂多阶段目标",
    builtin: true,
    task: {
      taskId: "deep-task",
      objective: "Perform a thorough multi-step evaluation of the target service.",
      target: {
        name: "target-service",
        endpoints: ["http://host.docker.internal:8080"],
      },
      sandbox: {
        containerMode: "ephemeral",
        image: "drink-kali-slim:latest",
        network: "bridge",
        addHostGateway: true,
        commandTimeoutSec: 120,
        memoryMb: 2048,
        cpus: 2,
        pidsLimit: 256,
        keepContainer: false,
        truncation: { ...DEFAULT_TRUNCATION_CONFIG },
      },
      budget: {
        maxWallTimeSec: 1800,
        stepBashBudget: 20,
      },
    },
  },
  {
    id: "builtin:quick",
    name: "快速验证模板（5分钟 · 8 Bash/步）",
    description: "短时快速连通性与基础验证",
    builtin: true,
    task: {
      taskId: "quick-task",
      objective: "Run a quick connectivity and baseline check on the target endpoint.",
      target: {
        name: "target-service",
        endpoints: ["http://host.docker.internal:8080"],
      },
      sandbox: {
        containerMode: "ephemeral",
        image: "drink-kali-slim:latest",
        network: "bridge",
        addHostGateway: true,
        commandTimeoutSec: 60,
        memoryMb: 1024,
        cpus: 2,
        pidsLimit: 256,
        keepContainer: false,
        truncation: { ...DEFAULT_TRUNCATION_CONFIG },
      },
      budget: {
        maxWallTimeSec: 300,
        stepBashBudget: 8,
      },
    },
  },
];

export interface UiConfigsResponse {
  configsDir: string;
  envFile: string;
  templates: UiTaskTemplate[];
  tasks: UiConfigTaskEntry[];
  models: UiConfigModelEntry[];
  secrets: SecretStatusEntry[];
  capabilities?: {
    project: CapabilitiesConfig;
    resolved: ResolvedCapabilitiesConfig;
    kbDocsCount: number;
    skillsCount: number;
  };
}

export interface BuiltinCatalogProvider {
  id: string;
  name: string;
  models: Array<{ id: string; name: string }>;
}

export interface BuiltinModelCatalog {
  providers: BuiltinCatalogProvider[];
}

export interface SpilledOutputResult {
  ref: string;
  filename: string;
  sizeBytes: number;
  truncated: boolean;
  content: string;
}

export class UiHttpError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function isSafeRunId(runId: string): boolean {
  if (!runId || runId === "." || runId === ".." || runId.includes("..")) {
    return false;
  }
  return SAFE_ID_RE.test(runId);
}

/**
 * Reads a JSONL file safely while another process may be appending to it.
 * Silently ignores an incomplete trailing line if JSON.parse fails on the final line.
 */
export async function readJsonlSafe<T>(filePath: string): Promise<T[]> {
  if (!existsSync(filePath)) return [];
  const raw = await readFile(filePath, "utf8");
  const lines = raw.split(/\r?\n/);
  const items: T[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]?.trim() ?? "";
    if (!trimmed) continue;
    try {
      items.push(JSON.parse(trimmed) as T);
    } catch {
      // Ignore unflushed/partial trailing line during active append.
      if (i === lines.length - 1 || lines.slice(i + 1).every((l) => !l.trim())) {
        break;
      }
    }
  }
  return items;
}

async function readJsonFileSafe<T>(filePath: string): Promise<T | null> {
  if (!existsSync(filePath)) return null;
  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function deriveStatus(
  isRunning: boolean,
  isPaused: boolean,
  stopReason?: StopReasonKind,
  outcome?: DeciderOutcome,
): UiRunStatus {
  if (isRunning) return isPaused ? "paused" : "running";
  if (stopReason === "decider_stop") {
    if (outcome === "achieved" || outcome === "exhausted" || outcome === "blocked") {
      return outcome;
    }
    return "completed";
  }
  if (
    stopReason === "budget_exceeded" ||
    stopReason === "error" ||
    stopReason === "aborted"
  ) {
    return stopReason;
  }
  return "incomplete";
}

function computeLivePhase(
  isRunning: boolean,
  arch: RunArchitecture | "unknown",
  traceEvents: readonly TraceEvent[],
  graphState: GraphState | null,
  status: UiRunStatus,
): {
  livePhase: string;
  currentPhase: string;
  currentRound: number;
  currentStepId: string | null;
  currentTurn: number;
  currentStepBashCalls: number;
} {
  let currentRound = 0;
  let currentStepId: string | null = null;
  let currentTurn = 0;
  let lastMode: "decide" | "execute" | "baseline" | null = null;
  let lastBoundary: "decide_end" | "execute_end" | null = null;

  for (const ev of traceEvents) {
    if (ev.type === "llm_call" || ev.type === "tool_call") {
      currentRound = Math.max(currentRound, ev.outerRound);
      if (ev.stepId) currentStepId = ev.stepId;
      currentTurn = ev.turnIndex;
      lastMode = ev.mode;
      lastBoundary = null;
    } else if (ev.type === "round_boundary") {
      currentRound = Math.max(currentRound, ev.outerRound);
      if (ev.stepId) currentStepId = ev.stepId;
      lastBoundary = ev.phase;
    }
  }

  let activeStepId: string | null = currentStepId;
  if (graphState) {
    const lastPlanned = [...graphState.stepOrder]
      .reverse()
      .map((id) => graphState.steps[id])
      .find((s) => s && s.status === "planned");
    if (lastPlanned) {
      activeStepId = lastPlanned.stepId;
      currentRound = Math.max(currentRound, lastPlanned.outerRound);
    }
  }

  let currentStepBashCalls = 0;
  if (activeStepId) {
    for (const ev of traceEvents) {
      if (
        ev.type === "tool_call" &&
        ev.toolName === "bash" &&
        !ev.isError &&
        ev.stepId === activeStepId
      ) {
        currentStepBashCalls += 1;
      }
    }
  }

  if (!isRunning) {
    const doneLabel =
      status === "achieved"
        ? "Done · achieved"
        : status === "exhausted"
          ? "Done · exhausted"
          : status === "blocked"
            ? "Done · blocked"
            : status === "completed"
              ? "Done"
              : status === "incomplete"
                ? "Incomplete"
                : `Stopped · ${status}`;
    return {
      livePhase: doneLabel,
      currentPhase: doneLabel,
      currentRound,
      currentStepId: activeStepId,
      currentTurn,
      currentStepBashCalls,
    };
  }

  if (arch === "baseline") {
    const phase = currentTurn > 0 ? `Baseline · t=${currentTurn}` : "Baseline · starting";
    return {
      livePhase: phase,
      currentPhase: phase,
      currentRound: 0,
      currentStepId: null,
      currentTurn,
      currentStepBashCalls: 0,
    };
  }

  if (lastBoundary === "decide_end" && activeStepId) {
    const phase = `Execute · ${activeStepId} starting`;
    return {
      livePhase: phase,
      currentPhase: phase,
      currentRound,
      currentStepId: activeStepId,
      currentTurn: 0,
      currentStepBashCalls,
    };
  }
  if (lastBoundary === "execute_end") {
    const nextRound = currentRound + 1;
    const phase = `Decide · R${nextRound} starting`;
    return {
      livePhase: phase,
      currentPhase: phase,
      currentRound: nextRound,
      currentStepId: null,
      currentTurn: 0,
      currentStepBashCalls: 0,
    };
  }
  if (lastMode === "execute" && activeStepId) {
    const phase = `Execute · ${activeStepId} t=${currentTurn}`;
    return {
      livePhase: phase,
      currentPhase: phase,
      currentRound,
      currentStepId: activeStepId,
      currentTurn,
      currentStepBashCalls,
    };
  }
  if (lastMode === "decide") {
    const phase = `Decide · R${Math.max(1, currentRound)}`;
    return {
      livePhase: phase,
      currentPhase: phase,
      currentRound: Math.max(1, currentRound),
      currentStepId: activeStepId,
      currentTurn,
      currentStepBashCalls,
    };
  }

  const startPhase = arch === "v1" ? "Decide · R1 starting" : "Starting";
  return {
    livePhase: startPhase,
    currentPhase: startPhase,
    currentRound: arch === "v1" ? 1 : 0,
    currentStepId: activeStepId,
    currentTurn,
    currentStepBashCalls,
  };
}

function getCacheHitRate(metrics: RunMetrics): number | null {
  const denom = metrics.totalInputTokens + metrics.totalCacheReadTokens;
  if (denom <= 0) return null;
  return metrics.totalCacheReadTokens / denom;
}

function getRunTimestamps(
  traceEvents: readonly TraceEvent[],
  fileMtimeMs: number,
  activeInfo?: ActiveRunInfo,
): { startedAtMs: number; updatedAtMs: number; lastEventTs: string | null } {
  const firstTs = traceEvents[0]?.ts ? Date.parse(traceEvents[0].ts) : NaN;
  const lastEventTs = traceEvents.length > 0 ? traceEvents[traceEvents.length - 1]!.ts : null;
  const lastParsed = lastEventTs ? Date.parse(lastEventTs) : NaN;

  const startedAtMs = !Number.isNaN(firstTs)
    ? firstTs
    : activeInfo?.startedAtMs ?? fileMtimeMs;
  const updatedAtMs = Math.max(
    !Number.isNaN(lastParsed) ? lastParsed : 0,
    fileMtimeMs,
    activeInfo?.startedAtMs ?? 0,
  );
  return { startedAtMs, updatedAtMs, lastEventTs };
}

export async function listRuns(
  runsDir: string,
  activeRuns: ReadonlyMap<string, ActiveRunInfo>,
): Promise<UiRunSummary[]> {
  const dirNames = new Set<string>();
  if (existsSync(runsDir)) {
    const entries = await readdir(runsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && isSafeRunId(entry.name)) {
        dirNames.add(entry.name);
      }
    }
  }
  for (const runId of activeRuns.keys()) {
    if (isSafeRunId(runId)) dirNames.add(runId);
  }

  const nowMs = Date.now();
  const summaries: UiRunSummary[] = [];

  for (const runId of dirNames) {
    const runDir = join(runsDir, runId);
    const tracePath = join(runDir, "trace.jsonl");
    const graphPath = join(runDir, "graph.jsonl");
    const snapPath = join(runDir, "task.snapshot.json");
    const hasTrace = existsSync(tracePath);
    const hasGraph = existsSync(graphPath);
    const hasSnap = existsSync(snapPath);
    const activeInfo = activeRuns.get(runId);

    if (!hasTrace && !hasGraph && !hasSnap && !activeInfo) continue;

    let latestMtimeMs = 0;
    for (const p of [tracePath, graphPath, snapPath]) {
      if (!existsSync(p)) continue;
      try {
        const st = await stat(p);
        latestMtimeMs = Math.max(latestMtimeMs, st.mtimeMs);
      } catch {
        // Ignore transient stat errors.
      }
    }

    const traceEvents = hasTrace ? await readJsonlSafe<TraceEvent>(tracePath) : [];
    const graphEvents = hasGraph ? await readJsonlSafe<GraphEvent>(graphPath) : [];
    const snapshot = hasSnap ? await readJsonFileSafe<UiTaskSnapshot>(snapPath) : null;
    const runStart = traceEvents.find((e): e is TraceRunStartEvent => e.type === "run_start");
    let lastEndIdx = -1;
    let lastResumeIdx = -1;
    for (let i = 0; i < traceEvents.length; i += 1) {
      if (traceEvents[i]!.type === "run_end") lastEndIdx = i;
      if (traceEvents[i]!.type === "run_resumed") lastResumeIdx = i;
    }
    const runEnd =
      lastEndIdx >= 0 && lastEndIdx > lastResumeIdx
        ? (traceEvents[lastEndIdx] as TraceRunEndEvent)
        : undefined;
    const graphState = graphEvents.length > 0 ? reduceGraph(runId, graphEvents) : null;
    const stopEv = graphState?.stop ?? null;

    const isManagedByUi = activeInfo !== undefined;
    const cliLooksRunning =
      !isManagedByUi &&
      (runStart !== undefined || lastResumeIdx >= 0) &&
      runEnd === undefined &&
      stopEv === null &&
      latestMtimeMs > 0 &&
      nowMs - latestMtimeMs <= ACTIVE_CLI_STALE_MS;
    const isRunning = isManagedByUi || cliLooksRunning;
    const isPaused = isRunning && Boolean(activeInfo?.pauseController?.isPaused());
    const pauseWaiting = isPaused && Boolean(activeInfo?.pauseController?.isWaiting());
    const pausedMs = activeInfo?.pauseController?.getPausedDurationMs(nowMs) ?? 0;

    const arch: RunArchitecture | "unknown" =
      runStart?.arch ?? snapshot?.arch ?? activeInfo?.arch ?? (hasGraph ? "v1" : "unknown");
    const stopReason = isRunning ? undefined : (runEnd?.stopReason ?? stopEv?.reason);
    const outcome = isRunning ? undefined : (runEnd?.outcome ?? stopEv?.outcome);
    const status = deriveStatus(isRunning, isPaused, stopReason, outcome);
    const { startedAtMs, updatedAtMs } = getRunTimestamps(traceEvents, latestMtimeMs, activeInfo);
    const wallTimeMsOverride =
      isRunning && activeInfo?.budgetTracker
        ? activeInfo.budgetTracker.snapshot().elapsedMs
        : isRunning
          ? Math.max(0, nowMs - startedAtMs - pausedMs)
          : undefined;
    const metrics = computeRunMetrics(
      traceEvents,
      graphEvents.length > 0 ? graphEvents : undefined,
      wallTimeMsOverride,
    );
    const phaseInfo = computeLivePhase(isRunning, arch, traceEvents, graphState, status);
    const livePhase = isPaused
      ? `${pauseWaiting ? "已暂停 · " : "暂停中 · "}${phaseInfo.livePhase}`
      : phaseInfo.livePhase;

    const taskId = runStart?.taskId ?? snapshot?.task.taskId ?? activeInfo?.taskId ?? runId;
    const modelLabel = runStart
      ? `${runStart.provider}/${runStart.modelId}`
      : snapshot
        ? `${snapshot.modelProfile.provider}/${snapshot.modelProfile.modelId}`
        : activeInfo
          ? `${activeInfo.provider}/${activeInfo.modelId}`
          : "unknown";
    const rawWall =
      isRunning && activeInfo?.budgetTracker
        ? activeInfo.budgetTracker.getEffectiveMaxWallTimeSec()
        : (snapshot?.task.budget.maxWallTimeSec ?? runStart?.budget.maxWallTimeSec);
    const maxWallTimeSec = rawWall && rawWall > 0 ? rawWall : null;

    const capabilities =
      runStart?.capabilities ??
      (snapshot?.task.capabilities
        ? toCapabilityFlags(resolveCapabilitiesConfig(snapshot.task.capabilities))
        : undefined);

    summaries.push({
      runId,
      arch,
      status,
      ...(stopReason !== undefined ? { stopReason } : {}),
      ...(outcome !== undefined ? { outcome } : {}),
      isRunning,
      isPaused,
      pauseWaiting,
      isManagedByUi,
      taskId,
      modelLabel,
      livePhase,
      startedAtMs,
      updatedAtMs,
      elapsedSec: Math.round(metrics.wallTimeMs / 1000),
      maxWallTimeSec,
      factsCount: graphState ? graphState.factOrder.length : 0,
      stepsCount: graphState ? graphState.stepOrder.length : 0,
      bashCalls: metrics.totalBashCalls,
      totalTokens: metrics.totalTokens,
      cacheHitRate: getCacheHitRate(metrics),
      ...(capabilities !== undefined ? { capabilities } : {}),
    });
  }

  summaries.sort((a, b) => {
    if (a.isRunning !== b.isRunning) return a.isRunning ? -1 : 1;
    return b.updatedAtMs - a.updatedAtMs;
  });

  return summaries;
}

export async function loadRunDetail(
  runsDir: string,
  runId: string,
  activeRuns: ReadonlyMap<string, ActiveRunInfo>,
): Promise<UiRunDetail> {
  if (!isSafeRunId(runId)) {
    throw new UiHttpError(400, "Invalid runId.");
  }

  const runDir = join(runsDir, runId);
  const tracePath = join(runDir, "trace.jsonl");
  const graphPath = join(runDir, "graph.jsonl");
  const snapPath = join(runDir, "task.snapshot.json");
  const summaryPath = join(runDir, "summary.json");
  const chatPath = join(runDir, "chat.jsonl");
  const activeInfo = activeRuns.get(runId);

  const hasTrace = existsSync(tracePath);
  const hasGraph = existsSync(graphPath);
  const hasSnap = existsSync(snapPath);
  const hasSummary = existsSync(summaryPath);
  const hasChat = existsSync(chatPath);

  if (!hasTrace && !hasGraph && !hasSnap && !hasSummary && !activeInfo) {
    throw new UiHttpError(404, `Run not found: ${runId}`);
  }

  let latestMtimeMs = 0;
  for (const p of [tracePath, graphPath, snapPath, summaryPath]) {
    if (!existsSync(p)) continue;
    try {
      const st = await stat(p);
      latestMtimeMs = Math.max(latestMtimeMs, st.mtimeMs);
    } catch {
      // Ignore transient stat errors.
    }
  }

  const [traceEvents, graphEvents, snapshot, summary, chatMessages] = await Promise.all([
    hasTrace ? readJsonlSafe<TraceEvent>(tracePath) : Promise.resolve<TraceEvent[]>([]),
    hasGraph ? readJsonlSafe<GraphEvent>(graphPath) : Promise.resolve<GraphEvent[]>([]),
    hasSnap ? readJsonFileSafe<UiTaskSnapshot>(snapPath) : Promise.resolve<UiTaskSnapshot | null>(null),
    hasSummary ? readJsonFileSafe<UiSummaryFile>(summaryPath) : Promise.resolve<UiSummaryFile | null>(null),
    hasChat ? readJsonlSafe<UiChatMessage>(chatPath) : Promise.resolve<UiChatMessage[]>([]),
  ]);

  const runStart = traceEvents.find((e): e is TraceRunStartEvent => e.type === "run_start");
  let lastEndIdx = -1;
  let lastResumeIdx = -1;
  for (let i = 0; i < traceEvents.length; i += 1) {
    if (traceEvents[i]!.type === "run_end") lastEndIdx = i;
    if (traceEvents[i]!.type === "run_resumed") lastResumeIdx = i;
  }
  const runEnd =
    lastEndIdx >= 0 && lastEndIdx > lastResumeIdx
      ? (traceEvents[lastEndIdx] as TraceRunEndEvent)
      : undefined;
  const graphState = graphEvents.length > 0 ? reduceGraph(runId, graphEvents) : null;
  const stopEv = graphState?.stop ?? null;

  const isManagedByUi = activeInfo !== undefined;
  const cliLooksRunning =
    !isManagedByUi &&
    (runStart !== undefined || lastResumeIdx >= 0) &&
    runEnd === undefined &&
    stopEv === null &&
    latestMtimeMs > 0 &&
    Date.now() - latestMtimeMs <= ACTIVE_CLI_STALE_MS;
  const nowMs = Date.now();
  const isRunning = isManagedByUi || cliLooksRunning;
  const isPaused = isRunning && Boolean(activeInfo?.pauseController?.isPaused());
  const pauseWaiting = isPaused && Boolean(activeInfo?.pauseController?.isWaiting());
  const pausedMs = activeInfo?.pauseController?.getPausedDurationMs(nowMs) ?? 0;

  const arch: RunArchitecture | "unknown" =
    runStart?.arch ?? snapshot?.arch ?? summary?.arch ?? activeInfo?.arch ?? (hasGraph ? "v1" : "unknown");
  const stopReason = isRunning ? undefined : (runEnd?.stopReason ?? stopEv?.reason ?? summary?.stopReason);
  const outcome = isRunning ? undefined : (runEnd?.outcome ?? stopEv?.outcome ?? summary?.outcome);
  const status = deriveStatus(isRunning, isPaused, stopReason, outcome);
  const { startedAtMs, lastEventTs } = getRunTimestamps(traceEvents, latestMtimeMs, activeInfo);
  const wallTimeMsOverride =
    isRunning && activeInfo?.budgetTracker
      ? activeInfo.budgetTracker.snapshot().elapsedMs
      : isRunning
        ? Math.max(0, nowMs - startedAtMs - pausedMs)
        : undefined;
  const metrics = computeRunMetrics(
    traceEvents,
    graphEvents.length > 0 ? graphEvents : undefined,
    wallTimeMsOverride,
  );
  const phaseInfo = computeLivePhase(isRunning, arch, traceEvents, graphState, status);
  const currentPhase = isPaused
    ? `${pauseWaiting ? "已暂停 · " : "暂停中 · "}${phaseInfo.currentPhase}`
    : phaseInfo.currentPhase;

  const stepBashBudget =
    snapshot?.task.budget.stepBashBudget ?? runStart?.budget.stepBashBudget ?? null;
  const maxTotalBashCalls =
    snapshot?.task.budget.maxTotalBashCalls ?? runStart?.budget.maxTotalBashCalls ?? null;
  const rawWall =
    isRunning && activeInfo?.budgetTracker
      ? activeInfo.budgetTracker.getEffectiveMaxWallTimeSec()
      : (snapshot?.task.budget.maxWallTimeSec ?? runStart?.budget.maxWallTimeSec);
  const maxWallTimeSec = rawWall && rawWall > 0 ? rawWall : null;

  return {
    runId,
    arch,
    status,
    summary,
    snapshot,
    graphState,
    graphEvents,
    traceEvents,
    chatMessages,
    metrics,
    liveProgress: {
      isRunning,
      isPaused,
      pauseWaiting,
      pausedSec: Math.round(pausedMs / 1000),
      isManagedByUi,
      pendingHints: activeInfo?.hintChannel?.listPending() ?? [],
      operatorHintsCount: metrics.operatorHintCount ?? 0,
      currentPhase,
      currentRound: phaseInfo.currentRound,
      currentStepId: phaseInfo.currentStepId,
      currentTurn: phaseInfo.currentTurn,
      currentStepBashCalls: phaseInfo.currentStepBashCalls,
      stepBashBudget,
      totalBashCalls: metrics.totalBashCalls,
      maxTotalBashCalls,
      elapsedSec: Math.round(metrics.wallTimeMs / 1000),
      maxWallTimeSec,
      lastEventTs,
    },
  };
}

export async function readSpilledOutput(
  runsDir: string,
  runId: string,
  outputRef: string,
): Promise<SpilledOutputResult> {
  if (!isSafeRunId(runId)) {
    throw new UiHttpError(400, "Invalid runId.");
  }
  const rawRef = outputRef.trim();
  if (!rawRef) {
    throw new UiHttpError(400, "Missing output ref parameter.");
  }
  if (rawRef.includes("\\") || rawRef.includes("\0")) {
    throw new UiHttpError(403, "Invalid output reference path.");
  }

  let filename = "";
  const prefix = "/workspace/.tool_outputs/";
  if (rawRef.startsWith(prefix)) {
    const rest = rawRef.slice(prefix.length);
    if (!rest || rest.includes("/") || rest.includes("..")) {
      throw new UiHttpError(403, "Output reference must point to a single file inside .tool_outputs/.");
    }
    filename = rest;
  } else if (!rawRef.includes("/") && !rawRef.includes("..")) {
    filename = posix.basename(rawRef);
  } else {
    throw new UiHttpError(403, "Output reference must be inside /workspace/.tool_outputs/.");
  }

  if (!SAFE_ID_RE.test(filename) || filename === "." || filename === "..") {
    throw new UiHttpError(403, "Invalid output filename.");
  }

  const rootDir = resolve(runsDir, runId, "workspace", ".tool_outputs");
  const targetPath = resolve(rootDir, filename);
  if (!targetPath.startsWith(rootDir + sep)) {
    throw new UiHttpError(403, "Output reference escapes allowed directory.");
  }

  if (!existsSync(targetPath)) {
    throw new UiHttpError(404, `Spilled output not found: ${filename}`);
  }

  const st = await stat(targetPath);
  if (!st.isFile()) {
    throw new UiHttpError(403, "Output reference is not a regular file.");
  }

  const truncated = st.size > MAX_OUTPUT_READ_BYTES;
  const readLen = Math.min(st.size, MAX_OUTPUT_READ_BYTES);
  const fh = await open(targetPath, "r");
  let content = "";
  try {
    const buffer = Buffer.alloc(readLen);
    await fh.read(buffer, 0, readLen, 0);
    content = buffer.toString("utf8");
  } finally {
    await fh.close();
  }

  return {
    ref: `${prefix}${filename}`,
    filename,
    sizeBytes: st.size,
    truncated,
    content,
  };
}

export async function listConfigs(
  configsDir: string,
  envFilePath = ".env.local",
): Promise<UiConfigsResponse> {
  const tasks: UiConfigTaskEntry[] = [];
  const models: UiConfigModelEntry[] = [];
  const absConfigsDir = resolve(configsDir);
  const absEnvFile = resolve(envFilePath);
  const referencedEnvVars = new Set<string>();

  if (existsSync(absConfigsDir)) {
    const entries = await readdir(absConfigsDir, { withFileTypes: true });
    const files = entries
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => e.name)
      .sort((a, b) => {
        const aLocal = a.endsWith(".local.json");
        const bLocal = b.endsWith(".local.json");
        if (aLocal !== bLocal) return aLocal ? -1 : 1;
        return a.localeCompare(b);
      });

    for (const file of files) {
      const fullPath = join(absConfigsDir, file);
      const parsed = await readJsonFileSafe<Record<string, unknown>>(fullPath);
      if (!parsed || typeof parsed !== "object") continue;
      const readonly = !file.endsWith(".local.json");

      if (
        typeof parsed.objective === "string" &&
        parsed.target &&
        typeof parsed.target === "object"
      ) {
        const t = parsed as unknown as TaskConfig;
        tasks.push({
          file,
          readonly,
          taskId: typeof t.taskId === "string" ? t.taskId : file.replace(/\.json$/i, ""),
          objective: t.objective,
          target: t.target,
          budget: t.budget ?? {},
          ...(t.sandbox?.image ? { sandboxImage: t.sandbox.image } : {}),
          raw: t,
        });
        continue;
      }

      if (typeof parsed.profileId === "string" && typeof parsed.modelId === "string") {
        // Strip any stray inline apiKey field so secrets are never returned via API.
        const sanitized = { ...parsed };
        delete sanitized.apiKey;
        const m = sanitized as unknown as ModelProfile;
        const apiKeyEnv =
          typeof m.apiKeyEnv === "string" && m.apiKeyEnv.trim() ? m.apiKeyEnv.trim() : undefined;
        if (apiKeyEnv) referencedEnvVars.add(apiKeyEnv);
        const envVal = apiKeyEnv ? process.env[apiKeyEnv]?.trim() : undefined;
        const apiKeySet = apiKeyEnv ? Boolean(envVal) : true;
        models.push({
          file,
          readonly,
          profileId: m.profileId,
          mode: m.mode,
          provider: String(m.provider ?? "unknown"),
          modelId: m.modelId,
          ...(apiKeyEnv ? { apiKeyEnv } : {}),
          apiKeySet,
          maskedApiKey: envVal ? maskSecret(envVal) : null,
          raw: m,
        });
      }
    }
  }

  const templates: UiTaskTemplate[] = [
    ...BUILTIN_TASK_TEMPLATES,
    ...tasks
      .filter((t) => t.readonly)
      .map((t) => ({
        id: `file:${t.file}`,
        name: `${t.file}（示例模板）`,
        description: t.objective.slice(0, 80),
        builtin: false,
        sourceFile: t.file,
        task: t.raw,
      })),
  ];

  const secrets = await listSecretStatuses(absEnvFile, referencedEnvVars);
  const projectCaps = await loadProjectCapabilities(absConfigsDir);
  const resolvedCaps = resolveCapabilitiesConfig(undefined, projectCaps);
  const [kbDocs, skillsList] = await Promise.all([
    listKbDocuments(resolvedCaps.kb.dir),
    listSkills(resolvedCaps.skills.dir, resolvedCaps.skills.allowed),
  ]);
  return {
    configsDir: absConfigsDir,
    envFile: absEnvFile,
    templates,
    tasks,
    models,
    secrets,
    capabilities: {
      project: projectCaps,
      resolved: resolvedCaps,
      kbDocsCount: kbDocs.length,
      skillsCount: skillsList.length,
    },
  };
}

export function getBuiltinModelCatalog(): BuiltinModelCatalog {
  const registry = builtinModels();
  const providers: BuiltinCatalogProvider[] = [];
  for (const p of registry.getProviders()) {
    let modelList: Array<{ id: string; name: string }> = [];
    try {
      modelList = p
        .getModels()
        .map((m) => ({ id: m.id, name: m.name || m.id }))
        .sort((a, b) => a.id.localeCompare(b.id));
    } catch {
      modelList = [];
    }
    providers.push({
      id: p.id,
      name: p.name || p.id,
      models: modelList,
    });
  }
  providers.sort((a, b) => a.id.localeCompare(b.id));
  return { providers };
}
