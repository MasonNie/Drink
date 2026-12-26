import type {
  AnthropicMessagesCompat,
  Api,
  BedrockCompat,
  GoogleCompat,
  KnownProvider,
  MistralConversationsCompat,
  Model,
  ModelCost,
  ModelThinkingLevel,
  MutableModels,
  OpenAICompletionsCompat,
  OpenAIResponsesCompat,
  ProviderHeaders,
} from "@earendil-works/pi-ai";

/** Execution architecture under test. */
export type RunArchitecture = "v1" | "baseline";

/** Container lifecycle mode for the Kali execution sandbox. */
export type SandboxContainerMode = "ephemeral" | "attach";

/**
 * Long-output truncation settings applied to the `bash` tool (Day 1 defense #2).
 * Defaults: enabled=true, maxLines=120, headLines=50, tailLines=50, maxBytes=24576.
 */
export interface OutputTruncationConfig {
  enabled?: boolean;
  maxLines?: number;
  headLines?: number;
  tailLines?: number;
  maxBytes?: number;
}

/**
 * Kali Docker container sandbox configuration.
 * The host runs Drink + pi-agent-core; only `workspace/` is bind-mounted into `/workspace`.
 */
export interface SandboxConfig {
  /** "ephemeral" creates a clean per-run container (default); "attach" execs into an existing container. */
  containerMode?: SandboxContainerMode;
  /** Docker image used in ephemeral mode (e.g., user's Kali image or repo's Dockerfile.kali build). */
  image?: string;
  /** Existing container name or ID, required when containerMode === "attach". */
  attachContainer?: string;
  /** Docker network mode or existing external target network name (default: "bridge"). */
  network?: string;
  /** Add `host.docker.internal:host-gateway` in bridge/custom networks (default: true). */
  addHostGateway?: boolean;
  /** Per-command timeout in seconds inside the container (default: 90). */
  commandTimeoutSec?: number;
  /** Container resource limits to prevent runaway scans/fork bombs. */
  memoryMb?: number;
  cpus?: number;
  pidsLimit?: number;
  /** Keep container after run exits for post-mortem inspection (default: false). */
  keepContainer?: boolean;
  /** Optional extra Linux capabilities (e.g., ["NET_RAW"] if nmap SYN scan is needed). */
  capAdd?: string[];
  /** Long-output truncation parameters for `bash`. */
  truncation?: OutputTruncationConfig;
}

/** Hard stop budgets for both V1 outer loop and bare pi baseline. */
export interface BudgetConfig {
  /**
   * Primary deterministic work budget shared by V1 and bare pi baseline (default: 80).
   * Unlike raw token counts, bash call counts do not drift with thinking level or KV-cache reuse.
   */
  maxTotalBashCalls?: number;
  /** Maximum V1 outer Decide->Execute rounds (default: 12). */
  maxOuterRounds: number;
  /** V1 per-step bash call exploration budget before entering Conclude phase (default: 8). */
  stepBashBudget?: number;
  /** V1 Conclude phase grace turns with only `submit_fact` enabled (default: 2). */
  stepWrapUpGrace?: number;
  /** Maximum LLM turns inside a single V1 Decide call (default: 3). */
  maxDecideTurns?: number;
  /** Maximum exploration LLM turns inside a single V1 Execute step (default: 15). */
  maxStepTurns?: number;
  /** Maximum LLM turns for a bare pi baseline single-loop run (default: max(40, maxTotalBashCalls + 20)). */
  maxBaselineTurns?: number;
  /** Maximum wall-clock duration in seconds for the entire run (default: 900). */
  maxWallTimeSec?: number;
  /** Optional gross safety cap on cumulative LLM tokens (omitted = no token-based hard stop). */
  maxTotalTokens?: number;
}

/** External target description injected via task.json (never hardcoded in Drink). */
export interface TargetSpec {
  /** Human-readable target label (e.g., "cve-2024-xxxx-web"). */
  name: string;
  /** Primary entry URL(s) or host:port endpoints reachable from the sandbox container. */
  endpoints: string[];
  /** Optional supplementary notes (e.g., flag format, credentials if multi-role test, authorized scope note). */
  notes?: string;
}

/** Top-level task configuration (`task.json`). */
export interface TaskConfig {
  taskId: string;
  /** Authorized objective given to the agent (e.g., identify and verify vulnerability / retrieve CTF flag). */
  objective: string;
  target: TargetSpec;
  sandbox: SandboxConfig;
  budget: BudgetConfig;
  /** Optional tags for grouping A/B comparison runs (e.g., "long-output", "multi-role", "easy"). */
  tags?: string[];
}

/** Union of provider compatibility override shapes supported by `@earendil-works/pi-ai@1.11.0`. */
export type AnyModelCompat =
  | OpenAICompletionsCompat
  | OpenAIResponsesCompat
  | AnthropicMessagesCompat
  | BedrockCompat
  | MistralConversationsCompat
  | GoogleCompat;

/** Built-in provider/model lookup backed by `@earendil-works/pi-ai`'s `builtinModels()`. */
export interface BuiltinModelProfile {
  profileId: string;
  mode: "builtin";
  provider: KnownProvider;
  modelId: string;
  /** Optional environment variable name overriding the provider's default API key env var. */
  apiKeyEnv?: string;
  /** Optional endpoint / header / compat overrides on top of the built-in catalog entry. */
  baseUrl?: string;
  headers?: ProviderHeaders;
  compat?: AnyModelCompat;
  thinkingLevel?: ModelThinkingLevel;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

/** Custom or OpenAI/Anthropic-compatible cloud endpoint profile (zero code change to swap providers). */
export interface CustomModelProfile {
  profileId: string;
  mode: "custom";
  provider: string;
  modelId: string;
  name?: string;
  api: Api;
  baseUrl: string;
  /** Optional environment variable name storing the API key (omit for keyless local endpoints). */
  apiKeyEnv?: string;
  contextWindow: number;
  maxTokens: number;
  reasoning?: boolean;
  thinkingLevel?: ModelThinkingLevel;
  temperature?: number;
  timeoutMs?: number;
  headers?: ProviderHeaders;
  cost?: ModelCost;
  compat?: AnyModelCompat;
}

/** Switchable cloud model profile (`model_profile.json`). */
export type ModelProfile = BuiltinModelProfile | CustomModelProfile;

/** Resolved runtime model bundle backed by a configured `pi-ai` `MutableModels` registry. */
export interface ResolvedModelConfig {
  profileId: string;
  models: MutableModels;
  model: Model<Api>;
  apiKey?: string;
  thinkingLevel?: ModelThinkingLevel;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

/** CLI / programmatic run options. */
export interface RunOptions {
  arch: RunArchitecture;
  taskPath: string;
  modelProfilePath: string;
  /** Parent directory where `runs/<run_id>/` will be created (default: "./runs"). */
  runsDir?: string;
  /** Optional explicit runId; auto-generated if omitted. */
  runId?: string;
  /** Override sandbox keepContainer flag for debugging. */
  keepContainer?: boolean;
  /** Allow replacing an existing run directory that already contains trace/graph logs. */
  overwrite?: boolean;
}

/**
 * Phase 3 placeholder interface for external benchmark suites (e.g., TSecBench).
 * Maps a benchmark-specific task source to Drink's standard `TaskConfig`.
 */
export interface BenchmarkEvaluation {
  taskId: string;
  runId: string;
  passed: boolean | null;
  detail?: string;
}

export interface BenchmarkAdapter {
  readonly name: string;
  loadTask(sourcePath: string, overrides?: Partial<TaskConfig>): Promise<TaskConfig>;
  evaluateRun?(runDir: string, task: TaskConfig): Promise<BenchmarkEvaluation>;
}
