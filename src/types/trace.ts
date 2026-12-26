import type { StopReason, Usage } from "@earendil-works/pi-ai";
import type { RunArchitecture } from "./config.js";
import type { DeciderOutcome, StopReasonKind } from "./graph.js";

/** Execution phase tag shared across V1 ("decide" | "execute") and bare pi baseline ("baseline"). */
export type TraceMode = "decide" | "execute" | "baseline";

/** Common envelope for every line in `trace.jsonl` (strictly identical schema for V1 and baseline). */
export interface TraceEventBase {
  seq: number;
  ts: string;
  runId: string;
  arch: RunArchitecture;
}

export interface TraceRunStartEvent extends TraceEventBase {
  type: "run_start";
  taskId: string;
  modelProfileId: string;
  provider: string;
  modelId: string;
  budget: {
    maxTotalBashCalls?: number;
    maxOuterRounds?: number;
    stepBashBudget?: number;
    stepWrapUpGrace?: number;
    maxStepTurns?: number;
    maxBaselineTurns?: number;
    maxWallTimeSec?: number;
    maxTotalTokens?: number;
  };
  truncationEnabled: boolean;
  truncationMaxLines: number;
  capabilities?: {
    kb: boolean;
    skills: boolean;
    webFetch: boolean;
    webSearch: boolean;
  };
}

/** Structured LLM call record for cost/context/turn attribution. */
export interface TraceLlmCallEvent extends TraceEventBase {
  type: "llm_call";
  mode: TraceMode;
  /** 1-based outer round in V1; 0 in bare pi baseline. */
  outerRound: number;
  stepId?: string;
  /** 1-based turn index within the current loop invocation. */
  turnIndex: number;
  request: {
    systemPromptChars: number;
    contextMessageCount: number;
    contextChars: number;
    toolNames: string[];
    /** Serialized provider payload byte length captured via `onPayload`, when available. */
    payloadBytes?: number;
  };
  response: {
    stopReason: StopReason;
    responseId?: string;
    responseModel?: string;
    httpStatus?: number;
    textChars: number;
    thinkingChars: number;
    toolCallCount: number;
    toolCallNames: string[];
    errorMessage?: string;
  };
  usage: Usage;
  /** Running sum of `usage.totalTokens` across the entire run after this LLM call. */
  cumulativeTotalTokens: number;
  latencyMs: number;
}

/** Truncation metadata attached to `bash` tool_call trace events. */
export interface TraceTruncationMeta {
  truncated: boolean;
  rawLines: number;
  rawBytes: number;
  keptLines: number;
  /** Container-side pointer path (`/workspace/.tool_outputs/...`) if spilled to disk. */
  outputRef?: string;
}

/** Validation outcome metadata attached to `submit_fact` tool_call trace events. */
export interface TraceFactValidationMeta {
  accepted: boolean;
  rejectReason?: string;
}

/** Structured tool execution record (includes zero-cost `repeat` visibility flag). */
export interface TraceToolCallEvent extends TraceEventBase {
  type: "tool_call";
  mode: TraceMode;
  outerRound: number;
  stepId?: string;
  turnIndex: number;
  toolCallId: string;
  toolName: string;
  /** Compact, single-line summary of key arguments (e.g., bash command preview). */
  argsSummary: string;
  /** Full command or pretty-printed JSON arguments when truncated or multiline relative to argsSummary (capped at 16,384 chars). */
  argsDetail?: string;
  isError: boolean;
  durationMs: number;
  /** Normalized action signature (populated for `bash` actions). */
  actionSignature?: string;
  /**
   * Zero-cost visibility flag: true iff `actionSignature` matches a prior attempt/failure.
   * Never alters agent behavior or blocks execution.
   */
  repeat: boolean;
  /** First stepId (V1) or toolCallId (baseline) where this signature appeared, when repeat === true. */
  repeatOf?: string;
  exitCode?: number | null;
  timedOut?: boolean;
  truncation?: TraceTruncationMeta;
  factValidation?: TraceFactValidationMeta;
}

/** Delivery mechanism recorded for mid-run operator hints. */
export type OperatorHintDelivery =
  | "decide_projection"
  | "execute_steering"
  | "execute_replan"
  | "baseline_steering";

/** Structured record of a live operator hint injected during a run. */
export interface TraceOperatorHintEvent extends TraceEventBase {
  type: "operator_hint";
  hintId: string;
  mode: TraceMode;
  outerRound: number;
  stepId?: string;
  text: string;
  replanNow: boolean;
  deliveredVia: OperatorHintDelivery;
}

/** Optional V1 outer-loop phase boundary marker to align graph events with trace timeline. */
export interface TraceRoundBoundaryEvent extends TraceEventBase {
  type: "round_boundary";
  outerRound: number;
  phase: "decide_end" | "execute_end";
  stepId?: string;
  recordedFactIds?: string[];
  cumulativeTotalTokens: number;
}

/** Computed structural comparison metrics matching the 5 signals in docs/requirements.md. */
export interface RunMetrics {
  totalLlmCalls: number;
  decideLlmCalls: number;
  executeLlmCalls: number;
  baselineLlmCalls: number;
  totalTokens: number;
  totalInputTokens: number;
  totalCacheReadTokens: number;
  totalOutputTokens: number;
  /** Newly processed tokens excluding KV-cache reads (input + output + cacheWrite). */
  totalUncachedTokens: number;
  decideTokens: number;
  executeTokens: number;
  baselineTokens: number;
  /** Fraction of totalTokens spent in Decide (0..1; 0 for baseline). */
  decideTokenRatio: number;
  totalCostUsd: number;
  /** Cumulative tokens spent before the first accepted conditional Fact (null if none / baseline). */
  tokensBeforeFirstValidFact: number | null;
  /** Total submit_fact attempts vs accepted attempts. */
  submitFactAttempts: number;
  submitFactAccepted: number;
  /** Ratio of accepted submit_fact calls (null if 0 attempts). */
  factSubmitAcceptRate: number | null;
  /** Ratio of persisted graph.jsonl Facts having all 3 semantic fields non-empty (null for baseline). */
  factConditionCompleteRate: number | null;
  /** Number of bash calls that triggered long-output truncation. */
  longOutputCount: number;
  /**
   * Context size deltas measured right after each truncated bash output.
   * Note: `deltaInputTokens` measures full prompt token delta (`input + cacheRead + cacheWrite`),
   * keeping the JSON key name for backward compatibility.
   * - V1: next Decide turn's prompt tokens / contextChars minus previous Decide turn's values.
   * - Baseline: next baseline turn's prompt tokens / contextChars minus the turn that ran bash.
   */
  postLongOutputContextDeltas: Array<{
    toolCallId: string;
    rawLines: number;
    deltaInputTokens: number | null;
    deltaContextChars: number | null;
  }>;
  totalBashCalls: number;
  repeatBashCalls: number;
  /** Fraction of bash calls flagged `repeat: true` (0..1; null if 0 bash calls). */
  actionRepeatRate: number | null;
  /** Number of mid-run operator hints injected (optional for backward compatibility). */
  operatorHintCount?: number;
  wallTimeMs: number;
}

export interface TraceRunResumedEvent extends TraceEventBase {
  type: "run_resumed";
  addedWallTimeSec: number;
  unlimited: boolean;
  note?: string;
}

export interface TraceRunEndEvent extends TraceEventBase {
  type: "run_end";
  stopReason: StopReasonKind;
  outcome?: DeciderOutcome;
  summary: string;
  metrics: RunMetrics;
}

/** Unified trace event stream union written to `trace.jsonl` by both V1 and bare pi baseline. */
export type TraceEvent =
  | TraceRunStartEvent
  | TraceLlmCallEvent
  | TraceToolCallEvent
  | TraceOperatorHintEvent
  | TraceRoundBoundaryEvent
  | TraceRunResumedEvent
  | TraceRunEndEvent;

/** Distributive input shape accepted by TraceSink.emit() (server-assigned envelope fields omitted). */
export type TraceEventInput =
  | Omit<TraceRunStartEvent, "seq" | "ts" | "runId" | "arch">
  | Omit<TraceLlmCallEvent, "seq" | "ts" | "runId" | "arch">
  | Omit<TraceToolCallEvent, "seq" | "ts" | "runId" | "arch">
  | Omit<TraceOperatorHintEvent, "seq" | "ts" | "runId" | "arch">
  | Omit<TraceRoundBoundaryEvent, "seq" | "ts" | "runId" | "arch">
  | Omit<TraceRunResumedEvent, "seq" | "ts" | "runId" | "arch">
  | Omit<TraceRunEndEvent, "seq" | "ts" | "runId" | "arch">;
