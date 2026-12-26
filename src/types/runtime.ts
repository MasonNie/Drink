import type {
  AgentContext,
  AgentEvent,
  AgentLoopConfig,
  AgentMessage,
  AgentTool,
  AgentToolResult,
  FinishTurn,
  StreamFn,
  ToolExecutionMode,
} from "@earendil-works/pi-agent-core";
import type { Api, Model, SystemMessage, Usage } from "@earendil-works/pi-ai";
import type { ResolvedModelConfig, SandboxConfig } from "./config.js";
import type {
  ActionAttemptRecord,
  ConditionalFactInput,
  DeciderOutcome,
  GraphState,
  StepCompletionStatus,
  StepNode,
  StopReasonKind,
} from "./graph.js";
import type { RunMetrics, TraceEvent, TraceEventInput, TraceTruncationMeta } from "./trace.js";

/** Raw result returned by executing a single command inside the Kali Docker sandbox. */
export interface BashExecResult {
  command: string;
  stdout: string;
  stderr: string;
  combinedOutput: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
}

/** Output truncation transformation result applied by the host-side `bash` tool wrapper. */
export interface TruncatedBashOutput {
  /** Text returned to the LLM (head + truncation notice with container pointer + tail, or full text). */
  displayText: string;
  meta: TraceTruncationMeta;
  /** Host-side path where raw output was spilled, if truncated. */
  hostOutputPath?: string;
}

/** Structured `details` payload attached to `bash` tool's `AgentToolResult` (JSON-compatible). */
export interface BashToolDetails {
  command: string;
  actionSignature: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  repeat: boolean;
  repeatOf?: string;
  truncation: TraceTruncationMeta;
}

/** Structured `details` payload attached to `submit_fact` tool's `AgentToolResult` (preserved even when isError=true). */
export interface SubmitFactToolDetails {
  accepted: boolean;
  factInput?: ConditionalFactInput;
  finishStep?: boolean;
  rejectReason?: string;
}

/** Lifecycle abstraction for the host-managed Kali Docker sandbox. */
export interface SandboxExecutor {
  readonly containerId: string;
  readonly hostWorkspaceDir: string;
  readonly containerWorkspaceDir: string;
  readonly config: SandboxConfig;
  execBash(command: string, timeoutSec?: number, signal?: AbortSignal): Promise<BashExecResult>;
  dispose(): Promise<void>;
}

/** Runtime budget tracker shared across V1 outer loop, Decide, Execute, and bare pi baseline. */
export interface BudgetSnapshot {
  startedAtMs: number;
  elapsedMs: number;
  outerRounds: number;
  totalBashCalls: number;
  totalTokens: number;
  exceeded: boolean;
  exceededReason?: string;
}

export interface BudgetTracker {
  recordUsage(usage: Usage): void;
  recordBashCall(): void;
  recordOuterRound(): void;
  snapshot(): BudgetSnapshot;
  isBashBudgetExceeded(): boolean;
  isHardSafetyExceeded(): boolean;
  isRunBudgetExceeded(): boolean;
  isOuterRoundLimitReached(): boolean;
  isExceeded(): boolean;
}

/** Decision produced by a single serial Decide invocation (clean context from graph projection). */
export type DecideDecision =
  | {
      kind: "plan_step";
      objective: string;
      hypothesis: string;
      basedOnFactIds: string[];
    }
  | {
      kind: "stop_task";
      outcome: DeciderOutcome;
      summary: string;
      supportingFactIds: string[];
    };

export interface DecideOutcome {
  decision: DecideDecision | null;
  turnsUsed: number;
  budgetExceeded: boolean;
  errorMessage?: string;
}

/** Result returned by a single Execute invocation; outer loop commits stagedFacts + attempts to graph.jsonl. */
export interface ExecuteOutcome {
  stepId: string;
  status: StepCompletionStatus;
  summary: string;
  stagedFacts: ConditionalFactInput[];
  attempts: ActionAttemptRecord[];
  turnsUsed: number;
  budgetExceeded: boolean;
}

/** Final summary returned by running either V1 or bare pi baseline. */
export interface RunResult {
  runId: string;
  runDir: string;
  graphPath?: string;
  tracePath: string;
  stopReason: StopReasonKind;
  outcome?: DeciderOutcome;
  summary: string;
  metrics: RunMetrics;
}

/**
 * Compile-time contract bindings to `@earendil-works/pi-agent-core@1.11.0` & `@earendil-works/pi-ai@1.11.0`.
 * Note 1.11.0 changes:
 * - `AgentContext` holds `{ messages, tools }`; system instructions live in leading `SystemMessage`.
 * - `finishTurn` replaces `shouldStopAfterTurn` and returns `{ action: "end" | "continue" } | void`.
 * - `AgentToolResult` natively supports `isError?: boolean` while keeping `details`.
 * - `streamFn` is explicit (`models.streamSimple.bind(models)` wrapped with trace collector).
 */
export interface PiLoopBindings {
  model: Model<Api>;
  leadingSystemMessage: SystemMessage;
  context: AgentContext;
  config: AgentLoopConfig;
  finishTurn: FinishTurn;
  toolExecution: ToolExecutionMode;
  streamFn: StreamFn;
  onEvent: (event: AgentEvent) => Promise<void> | void;
  tools: AgentTool<any, any>[];
  sampleBashResult?: AgentToolResult<BashToolDetails>;
  sampleFactResult?: AgentToolResult<SubmitFactToolDetails>;
  sampleMessage?: AgentMessage;
}

/** Read-only facade passed to Execute tools (`query_graph`) and repeat checker. */
export interface ReadOnlyGraphView {
  getState(): Readonly<GraphState>;
  getStep(stepId: string): Readonly<StepNode> | undefined;
  hasSeenSignature(signature: string): string | undefined;
}

/** Append-only trace writer interface shared by V1 and baseline. */
export interface TraceSink {
  emit(event: TraceEventInput): Promise<void>;
  getAllEvents(): readonly TraceEvent[];
}

/** Runtime context bundle for creating Decide / Execute / Baseline loops. */
export interface ModeRuntimeDeps {
  runId: string;
  resolvedModel: ResolvedModelConfig;
  sandbox: SandboxExecutor;
  budget: BudgetTracker;
  trace: TraceSink;
}
