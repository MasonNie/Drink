import type { BudgetConfig, ResolvedModelConfig } from "../types/config.js";
import type { GraphState } from "../types/graph.js";
import type {
  BudgetTracker,
  DecideDecision,
  DecideOutcome,
} from "../types/runtime.js";
import { projectGraphForDecide } from "../graph/projection.js";
import { createDecideTools } from "../tools/decide-tools.js";
import type { TraceCollector } from "../trace/collector.js";
import { runSinglePhaseLoop } from "./loop-runner.js";

const DECIDE_SYSTEM_PROMPT = [
  "You are the Decide planner in a minimal Cairn_Y-style dual-mode security exploration agent.",
  "You operate ONLY on the structured FGS graph projection provided to you. You do NOT have bash access and never see raw execution transcripts.",
  "Rules:",
  "1. Read every Fact's `condition`, `rawObservation`, and `untestedVariants` carefully. Do NOT close off an attack vector based on a partial condition (e.g., an anonymous 403 does NOT rule out authenticated, alternate method, or header/path variants).",
  "2. Prefer small, verifiable, single-hypothesis steps. Avoid repeating commands that already failed under the exact same condition.",
  "3. Call EXACTLY ONE tool per Decide phase: `plan_step` (dispatch next Step) or `stop_task` (only when achieved, genuinely exhausted, or blocked).",
].join("\n");

export interface RunDecideOptions {
  outerRound: number;
  graphState: Readonly<GraphState>;
  budgetConfig: BudgetConfig;
  resolvedModel: ResolvedModelConfig;
  budget: BudgetTracker;
  trace: TraceCollector;
  signal?: AbortSignal;
}

/**
 * Serial Decide mode: fresh clean context rebuilt strictly from `projectGraphForDecide`.
 * Strictly exposes only 2 tools: `plan_step` and `stop_task`.
 */
export async function runDecide(opts: RunDecideOptions): Promise<DecideOutcome> {
  const maxDecideTurns = opts.budgetConfig.maxDecideTurns ?? 3;
  const projection = projectGraphForDecide(
    opts.graphState,
    opts.budget.snapshot(),
    opts.budgetConfig,
  );

  let capturedDecision: DecideDecision | null = null;
  let totalTurns = 0;
  let budgetExceeded = false;
  let lastError: string | undefined;

  const attemptPrompts = [
    projection.renderedPrompt,
    `${projection.renderedPrompt}\n\n[CORRECTIVE NOTICE]\nYour previous Decide turn ended without calling \`plan_step\` or \`stop_task\`. You MUST call exactly one of those two tools now.`,
  ];

  for (let attempt = 0; attempt < attemptPrompts.length; attempt += 1) {
    if (opts.budget.isTokenOrTimeExceeded()) {
      budgetExceeded = true;
      break;
    }

    const tools = createDecideTools((d) => {
      capturedDecision = d;
    });

    const loopRes = await runSinglePhaseLoop({
      mode: "decide",
      outerRound: opts.outerRound,
      systemPrompt: DECIDE_SYSTEM_PROMPT,
      userPrompt: attemptPrompts[attempt]!,
      tools,
      maxTurns: maxDecideTurns,
      resolvedModel: opts.resolvedModel,
      budget: opts.budget,
      trace: opts.trace,
      signal: opts.signal,
    });

    totalTurns += loopRes.turnsUsed;
    if (loopRes.budgetExceeded) budgetExceeded = true;
    if (loopRes.errorMessage) lastError = loopRes.errorMessage;
    if (capturedDecision) {
      return {
        decision: capturedDecision,
        turnsUsed: totalTurns,
        budgetExceeded,
      };
    }
    if (loopRes.aborted || budgetExceeded || loopRes.errorMessage) {
      break;
    }
  }

  return {
    decision: null,
    turnsUsed: totalTurns,
    budgetExceeded,
    errorMessage:
      lastError ??
      (budgetExceeded
        ? "Budget exceeded during Decide"
        : "Decide did not call plan_step or stop_task"),
  };
}
