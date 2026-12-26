import type { PauseGate } from "../core/pause.js";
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
  "You are the Decide planner in a minimal Cairn_Y-style dual-mode exploration agent.",
  "You operate ONLY on the structured FGS graph projection provided to you. You do NOT have bash access and never see raw execution transcripts.",
  "Rules:",
  "1. Read each Fact's `condition`, `rawObservation`, and `untestedVariants` — treat `condition` and `rawObservation` as ground truth rather than blanket negative labels in `claim`, so partial observations never lock out untested input surfaces. Treat `untestedVariants` as local scope qualifiers, NOT as a mandatory checklist.",
  "2. Reflect on overall progress, remaining budget, and step durations. If the goal is not yet achieved and a line of inquiry shows diminishing returns or recurring blockers, consider whether the search has drifted and choose the highest-value next direction.",
  "3. Execute starts with a clean session and automatically sees ONLY the Facts you list in `basedOnFactIds`. Include every prerequisite Fact ID needed for the step (not just the latest one).",
  "4. Call EXACTLY ONE tool per Decide phase: `plan_step` (dispatch next Step) or `stop_task` (only when achieved, genuinely exhausted, or blocked). Declare `outcome: \"achieved\"` ONLY when existing Fact `rawObservation`(s) in `# Graph History` directly prove `# Goal`: cite those exact `supportingFactIds`, include the verbatim observed proof in `summary`, and stop immediately without planning extra steps.",
  "5. If `# Graph History` contains `Operator Hint` entries, treat them as high-priority operator guidance and align your next `plan_step` with the latest hint unless it is directly contradicted by a verified `rawObservation`.",
].join("\n");

export interface RunDecideOptions {
  outerRound: number;
  graphState: Readonly<GraphState>;
  budgetConfig: BudgetConfig;
  resolvedModel: ResolvedModelConfig;
  budget: BudgetTracker;
  trace: TraceCollector;
  signal?: AbortSignal;
  pauseGate?: PauseGate;
  capabilityLines?: readonly string[];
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
    opts.capabilityLines,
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
    if (opts.budget.isRunBudgetExceeded()) {
      budgetExceeded = true;
      break;
    }

    const tools = createDecideTools(
      (d) => {
        capturedDecision = d;
      },
      new Set(opts.graphState.factOrder),
    );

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
      ...(opts.pauseGate ? { pauseGate: opts.pauseGate } : {}),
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
