import type { BudgetConfig, ResolvedModelConfig, TargetSpec } from "../types/config.js";
import type {
  ActionAttemptRecord,
  ConditionalFactInput,
  StepCompletionStatus,
  StepNode,
} from "../types/graph.js";
import type {
  BudgetTracker,
  ExecuteOutcome,
  ReadOnlyGraphView,
  SandboxExecutor,
} from "../types/runtime.js";
import { createBashTool } from "../tools/bash.js";
import { createQueryGraphTool } from "../tools/query-graph.js";
import { createSubmitFactTool } from "../tools/submit-fact.js";
import type { TraceCollector } from "../trace/collector.js";
import { runSinglePhaseLoop } from "./loop-runner.js";

const EXECUTE_SYSTEM_PROMPT = [
  "You are the Execute worker in a dual-mode FGS evaluation agent running against an authorized lab environment.",
  "You complete ONE assigned Step inside an isolated Docker container via `bash` (cwd: /workspace).",
  "The FGS graph is READ-ONLY (`query_graph`). Record verified observations via `submit_fact`; the outer loop persists accepted Facts after this step finishes.",
  "Guidelines:",
  "1. Stay focused on the assigned Step objective and hypothesis.",
  "2. If `bash` truncates long output, read the spilled file at `/workspace/.tool_outputs/...` with targeted `sed`/`grep`/`head`/`tail` commands.",
  "3. Every `submit_fact` call MUST include all three semantic fields:",
  "   - `condition`: exact request/auth/method/path/parameter variant tested",
  "   - `rawObservation`: verbatim status code, header/body excerpt, or command output snippet",
  "   - `untestedVariants`: non-empty list of variations not yet tested",
  "4. Set `finishStep: true` on `submit_fact` once the Step question is answered (or finish with a concise summary).",
].join("\n");

export interface RunExecuteOptions {
  step: StepNode;
  target: TargetSpec;
  budgetConfig: BudgetConfig;
  graphView: ReadOnlyGraphView;
  resolvedModel: ResolvedModelConfig;
  sandbox: SandboxExecutor;
  budget: BudgetTracker;
  trace: TraceCollector;
  signal?: AbortSignal;
}

function buildExecuteUserPrompt(
  step: StepNode,
  target: TargetSpec,
  graphView: ReadOnlyGraphView,
): string {
  const state = graphView.getState();
  const lines: string[] = [
    `# Assigned Step: ${step.stepId} (round ${step.outerRound})`,
    `- objective: ${step.objective}`,
    `- hypothesis: ${step.hypothesis}`,
    `- target: ${target.name} (${target.endpoints.join(", ")})`,
  ];
  if (target.notes) {
    lines.push(`- targetNotes: ${target.notes}`);
  }

  if (step.basedOnFactIds.length > 0) {
    lines.push("", "# Relevant Confirmed Facts");
    for (const fid of step.basedOnFactIds) {
      const f = state.facts[fid];
      if (!f) continue;
      lines.push(`- [${f.factId}] ${f.claim}`);
      lines.push(`  - condition: ${f.condition}`);
      lines.push(`  - rawObservation: ${f.rawObservation}`);
      lines.push(`  - untestedVariants: ${f.untestedVariants.join(" | ")}`);
    }
  }

  lines.push(
    "",
    "Run this step using `bash` (and `query_graph` if you need other graph details). When you have verifiable evidence, submit conditioned Fact(s) via `submit_fact`.",
  );
  return lines.join("\n");
}

/**
 * Execute mode: read-only graph view, fresh per-step context.
 * Strictly exposes 3 tools: `bash`, `query_graph`, `submit_fact`.
 */
export async function runExecute(opts: RunExecuteOptions): Promise<ExecuteOutcome> {
  const maxStepTurns = opts.budgetConfig.maxStepTurns ?? 15;
  const stagedFacts: ConditionalFactInput[] = [];
  const attempts: ActionAttemptRecord[] = [];
  const stepSeenSignatures = new Map<string, string>();

  const bashTool = createBashTool({
    sandbox: opts.sandbox,
    checkRepeat: (sig) => opts.graphView.hasSeenSignature(sig) ?? stepSeenSignatures.get(sig),
    onAttempt: (attempt) => {
      attempts.push(attempt);
      if (!stepSeenSignatures.has(attempt.actionSignature)) {
        stepSeenSignatures.set(attempt.actionSignature, opts.step.stepId);
      }
    },
  });

  const queryGraphTool = createQueryGraphTool(opts.graphView);

  const submitFactTool = createSubmitFactTool({
    onAccepted: (fact) => {
      stagedFacts.push(fact);
    },
  });

  const loopRes = await runSinglePhaseLoop({
    mode: "execute",
    outerRound: opts.step.outerRound,
    stepId: opts.step.stepId,
    systemPrompt: EXECUTE_SYSTEM_PROMPT,
    userPrompt: buildExecuteUserPrompt(opts.step, opts.target, opts.graphView),
    tools: [bashTool, queryGraphTool, submitFactTool],
    maxTurns: maxStepTurns,
    resolvedModel: opts.resolvedModel,
    budget: opts.budget,
    trace: opts.trace,
    signal: opts.signal,
  });

  let status: StepCompletionStatus = "completed";
  if (loopRes.aborted || loopRes.errorMessage) {
    status = "error";
  } else if (loopRes.budgetExceeded) {
    status = "budget_stopped";
  } else if (loopRes.hitMaxTurns && stagedFacts.length === 0) {
    status = "max_turns";
  }

  let summary = "";
  if (loopRes.lastAssistantMessage) {
    summary = loopRes.lastAssistantMessage.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
  }
  if (!summary) {
    if (stagedFacts.length > 0) {
      summary = `Staged ${stagedFacts.length} conditioned fact(s) across ${attempts.length} bash call(s).`;
    } else if (loopRes.errorMessage) {
      summary = `Execute error: ${loopRes.errorMessage}`;
    } else if (status === "budget_stopped") {
      summary = `Budget exhausted after ${attempts.length} bash call(s).`;
    } else if (status === "max_turns") {
      summary = `Reached maxStepTurns (${maxStepTurns}) with ${attempts.length} bash call(s) and 0 facts.`;
    } else {
      summary = `Step ended with ${attempts.length} bash call(s) and ${stagedFacts.length} fact(s).`;
    }
  }

  return {
    stepId: opts.step.stepId,
    status,
    summary,
    stagedFacts,
    attempts,
    turnsUsed: loopRes.turnsUsed,
    budgetExceeded: loopRes.budgetExceeded,
  };
}
