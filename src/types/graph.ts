import type { TargetSpec } from "./config.js";
import type { OperatorHintDelivery } from "./trace.js";

/**
 * Terminal stop reasons for the outer loop.
 * Normal halt signals are strictly "decider_stop" and "budget_exceeded";
 * "error" and "aborted" exist only to preserve a well-formed terminal stop event on crash/SIGINT.
 */
export type StopReasonKind =
  | "decider_stop"
  | "budget_exceeded"
  | "error"
  | "aborted";

/** Decider's semantic conclusion when explicitly terminating the run. */
export type DeciderOutcome = "achieved" | "exhausted" | "blocked";

/** Execution status of a single Execute step. */
export type StepCompletionStatus =
  | "completed"
  | "budget_stopped"
  | "max_turns"
  | "error";

/**
 * Day 1 Defense #1: Conditioned Fact payload enforced by `submit_fact`.
 * All three semantic fields (`condition`, `rawObservation`, `untestedVariants`)
 * must be non-empty and substantive; missing or placeholder values are rejected inline.
 */
export interface ConditionalFactInput {
  /** Concise factual claim grounded in the observation. */
  claim: string;
  /** Exact triggering condition: identity/auth state, endpoint/path, HTTP method, or parameter variant. */
  condition: string;
  /** Verbatim raw evidence: status code, key response headers/body excerpt, or command output snippet. */
  rawObservation: string;
  /** Explicit list of untested variations (e.g., other roles, methods, headers, parameters). Must have >= 1 item. */
  untestedVariants: string[];
  /** Optional pointers to `/workspace/.tool_outputs/...` or workspace artifacts supporting this fact. */
  evidenceRefs?: string[];
}

/** Persisted Fact node in the FGS graph. */
export interface FactNode extends ConditionalFactInput {
  factId: string;
  stepId: string;
  outerRound: number;
  recordedAt: string;
}

/** Compact summary of an executed bash attempt recorded in `graph.jsonl` for repeat visibility & projection. */
export interface ActionAttemptRecord {
  toolCallId: string;
  /** Normalized action signature (canonicalized command + short hash) used for zero-cost repeat detection. */
  actionSignature: string;
  /** Single-line truncated command preview for Decide projection. */
  commandPreview: string;
  exitCode: number | null;
  timedOut: boolean;
  /** Execution wall-clock duration in milliseconds (optional for backward compatibility). */
  durationMs?: number;
  /** Container-visible pointer if output was truncated and spilled to `/workspace/.tool_outputs/`. */
  outputRef?: string;
  /** True if this signature already existed in prior graph attempts or earlier in the same step. */
  repeat: boolean;
}

/** Common envelope shared by all append-only events in `graph.jsonl`. */
export interface GraphEventBase {
  /** Monotonically increasing 1-based sequence number within the run. */
  seq: number;
  /** ISO-8601 UTC timestamp. */
  ts: string;
  runId: string;
}

export interface GoalInitEvent extends GraphEventBase {
  type: "goal_init";
  goalId: string;
  taskId: string;
  objective: string;
  target: TargetSpec;
}

export interface StepPlannedEvent extends GraphEventBase {
  type: "step_planned";
  stepId: string;
  goalId: string;
  outerRound: number;
  /** Focused, verifiable question or action for this single Execute step. */
  objective: string;
  /** Why this step is selected now given existing facts and untested variants. */
  hypothesis: string;
  /** Existing Fact IDs that motivated this step. */
  basedOnFactIds: string[];
}

export interface FactRecordedEvent extends GraphEventBase {
  type: "fact_recorded";
  factId: string;
  stepId: string;
  outerRound: number;
  claim: string;
  condition: string;
  rawObservation: string;
  untestedVariants: string[];
  evidenceRefs?: string[];
}

export interface StepCompletedEvent extends GraphEventBase {
  type: "step_completed";
  stepId: string;
  outerRound: number;
  status: StepCompletionStatus;
  summary: string;
  factIds: string[];
  attempts: ActionAttemptRecord[];
}

export interface OperatorHintEvent extends GraphEventBase {
  type: "operator_hint";
  hintId: string;
  outerRound: number;
  stepId?: string;
  text: string;
  replanNow: boolean;
  deliveredVia: OperatorHintDelivery;
}

export interface RunResumedEvent extends GraphEventBase {
  type: "run_resumed";
  addedWallTimeSec: number;
  unlimited: boolean;
  note?: string;
}

export interface StopEvent extends GraphEventBase {
  type: "stop";
  reason: StopReasonKind;
  outcome?: DeciderOutcome;
  summary: string;
  supportingFactIds: string[];
  outerRoundsCompleted: number;
  totalTokensUsed: number;
}

/** Append-only FGS graph event union written line-by-line to `graph.jsonl`. */
export type GraphEvent =
  | GoalInitEvent
  | StepPlannedEvent
  | FactRecordedEvent
  | StepCompletedEvent
  | OperatorHintEvent
  | RunResumedEvent
  | StopEvent;

/** Materialized operator hint node anchored chronologically inside the FGS graph. */
export interface OperatorHintNode {
  hintId: string;
  outerRound: number;
  stepId?: string;
  afterStepId?: string;
  text: string;
  replanNow: boolean;
  deliveredVia: OperatorHintDelivery;
  recordedAt: string;
}

/** Materialized Step node derived from replaying `graph.jsonl`. */
export interface StepNode {
  stepId: string;
  goalId: string;
  outerRound: number;
  objective: string;
  hypothesis: string;
  basedOnFactIds: string[];
  status: "planned" | StepCompletionStatus;
  summary?: string;
  factIds: string[];
  attempts: ActionAttemptRecord[];
  plannedAt: string;
  completedAt?: string;
}

/** Materialized in-memory FGS state produced by pure replay `reduceGraph(events)`. */
export interface GraphState {
  runId: string;
  lastSeq: number;
  goal: {
    goalId: string;
    taskId: string;
    objective: string;
    target: TargetSpec;
    createdAt: string;
  } | null;
  steps: Record<string, StepNode>;
  stepOrder: string[];
  facts: Record<string, FactNode>;
  factOrder: string[];
  hints: Record<string, OperatorHintNode>;
  hintOrder: string[];
  /**
   * Index mapping normalized actionSignature -> first stepId where it was attempted/failed.
   * Used exclusively for zero-cost `repeat` tagging in `trace.jsonl` (never blocks execution).
   */
  seenActionSignatures: Record<string, string>;
  stop: StopEvent | null;
}

/** Clean, bounded projection passed into Decide's fresh `AgentContext` (never inherits Execute transcript). */
export interface DecideProjection {
  renderedPrompt: string;
  factCount: number;
  stepCount: number;
  renderedChars: number;
}
