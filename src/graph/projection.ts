import type { BudgetConfig } from "../types/config.js";
import type { DecideProjection, GraphState } from "../types/graph.js";
import type { BudgetSnapshot } from "../types/runtime.js";

/**
 * Build a clean, bounded text projection of the FGS graph for Decide.
 * Contains Goal + Budget + ALL conditioned Facts + Step summaries.
 * Never includes Execute transcripts or raw long bash outputs.
 */
export function projectGraphForDecide(
  state: Readonly<GraphState>,
  budget: BudgetSnapshot,
  budgetConfig: BudgetConfig,
): DecideProjection {
  const lines: string[] = [];

  lines.push("# Goal");
  if (state.goal) {
    lines.push(`- goalId: ${state.goal.goalId}`);
    lines.push(`- taskId: ${state.goal.taskId}`);
    lines.push(`- objective: ${state.goal.objective}`);
    lines.push(`- target: ${state.goal.target.name}`);
    lines.push(`- endpoints: ${state.goal.target.endpoints.join(", ")}`);
    if (state.goal.target.notes) {
      lines.push(`- notes: ${state.goal.target.notes}`);
    }
  } else {
    lines.push("- (not initialized)");
  }

  const remainingRounds = Math.max(0, budgetConfig.maxOuterRounds - budget.outerRounds);
  const elapsedSec = Math.round(budget.elapsedMs / 1000);
  lines.push("");
  lines.push("# Budget");
  lines.push(
    `- outerRounds: ${budget.outerRounds}/${budgetConfig.maxOuterRounds} (remaining: ${remainingRounds})`,
  );
  if (budgetConfig.maxTotalBashCalls && budgetConfig.maxTotalBashCalls > 0) {
    const remainingBash = Math.max(0, budgetConfig.maxTotalBashCalls - budget.totalBashCalls);
    lines.push(
      `- bashCalls: ${budget.totalBashCalls}/${budgetConfig.maxTotalBashCalls} (remaining: ${remainingBash})`,
    );
  } else {
    lines.push(`- bashCalls: ${budget.totalBashCalls}`);
  }
  lines.push(
    `- elapsedSec: ${elapsedSec}${budgetConfig.maxWallTimeSec ? `/${budgetConfig.maxWallTimeSec}` : ""}`,
  );
  if (budgetConfig.maxTotalTokens && budgetConfig.maxTotalTokens > 0) {
    const remainingTokens = Math.max(0, budgetConfig.maxTotalTokens - budget.totalTokens);
    lines.push(
      `- totalTokens: ${budget.totalTokens}/${budgetConfig.maxTotalTokens} (remaining: ${remainingTokens})`,
    );
  } else {
    lines.push(`- totalTokens: ${budget.totalTokens} (no token cap)`);
  }

  lines.push("");
  lines.push(`# Confirmed Facts (${state.factOrder.length})`);
  if (state.factOrder.length === 0) {
    lines.push("- (none yet)");
  } else {
    for (const factId of state.factOrder) {
      const fact = state.facts[factId];
      if (!fact) continue;
      lines.push(`- [${fact.factId}] (step ${fact.stepId}, round ${fact.outerRound}) ${fact.claim}`);
      lines.push(`  - condition: ${fact.condition}`);
      lines.push(`  - rawObservation: ${fact.rawObservation}`);
      lines.push(`  - untestedVariants: ${fact.untestedVariants.join(" | ")}`);
      if (fact.evidenceRefs && fact.evidenceRefs.length > 0) {
        lines.push(`  - evidenceRefs: ${fact.evidenceRefs.join(", ")}`);
      }
    }
  }

  lines.push("");
  lines.push(`# Step History (${state.stepOrder.length})`);
  if (state.stepOrder.length === 0) {
    lines.push("- (none yet)");
  } else {
    for (const stepId of state.stepOrder) {
      const step = state.steps[stepId];
      if (!step) continue;
      const baseFacts = step.basedOnFactIds.length > 0 ? step.basedOnFactIds.join(",") : "none";
      const outFacts = step.factIds.length > 0 ? step.factIds.join(",") : "none";
      lines.push(
        `- [${step.stepId}] round=${step.outerRound} status=${step.status} basedOn=[${baseFacts}] facts=[${outFacts}]`,
      );
      lines.push(`  - objective: ${step.objective}`);
      lines.push(`  - hypothesis: ${step.hypothesis}`);
      if (step.summary) {
        lines.push(`  - summary: ${step.summary}`);
      }
      if (step.attempts.length > 0) {
        lines.push(`  - attempts (${step.attempts.length}):`);
        for (const attempt of step.attempts.slice(-8)) {
          const exitStr = attempt.timedOut
            ? "TIMEOUT"
            : attempt.exitCode === null
              ? "null"
              : String(attempt.exitCode);
          const refStr = attempt.outputRef ? ` ref=${attempt.outputRef}` : "";
          const repStr = attempt.repeat ? " [repeat]" : "";
          lines.push(`    * (exit=${exitStr}${repStr}${refStr}) ${attempt.commandPreview}`);
        }
        if (step.attempts.length > 8) {
          lines.push(`    * (... ${step.attempts.length - 8} earlier attempts omitted)`);
        }
      }
    }
  }

  lines.push("");
  lines.push("# Decision Instructions");
  lines.push(
    "- Inspect all Facts carefully, especially `condition` and `untestedVariants`, before ruling out any attack path.",
  );
  lines.push(
    "- Call EXACTLY ONE tool: `plan_step` to dispatch the next minimal, verifiable Step, OR `stop_task` if the objective is achieved, exhausted, or blocked.",
  );

  const renderedPrompt = lines.join("\n");
  return {
    renderedPrompt,
    factCount: state.factOrder.length,
    stepCount: state.stepOrder.length,
    renderedChars: renderedPrompt.length,
  };
}

/** Read-only query helper used by Execute's `query_graph` tool. */
export function formatGraphForQuery(
  state: Readonly<GraphState>,
  filter?: { kind?: "all" | "facts" | "steps" | "goal"; factId?: string; stepId?: string },
): string {
  const kind = filter?.kind ?? "all";
  const lines: string[] = [];

  if (filter?.factId) {
    const fact = state.facts[filter.factId];
    if (!fact) return `Fact "${filter.factId}" not found.`;
    return [
      `[${fact.factId}] (step ${fact.stepId}, round ${fact.outerRound}) ${fact.claim}`,
      `condition: ${fact.condition}`,
      `rawObservation: ${fact.rawObservation}`,
      `untestedVariants: ${fact.untestedVariants.join(" | ")}`,
      ...(fact.evidenceRefs?.length ? [`evidenceRefs: ${fact.evidenceRefs.join(", ")}`] : []),
    ].join("\n");
  }

  if (filter?.stepId) {
    const step = state.steps[filter.stepId];
    if (!step) return `Step "${filter.stepId}" not found.`;
    return [
      `[${step.stepId}] round=${step.outerRound} status=${step.status}`,
      `objective: ${step.objective}`,
      `hypothesis: ${step.hypothesis}`,
      `basedOnFactIds: ${step.basedOnFactIds.join(", ") || "none"}`,
      `factIds: ${step.factIds.join(", ") || "none"}`,
      ...(step.summary ? [`summary: ${step.summary}`] : []),
      ...step.attempts.map(
        (a) =>
          `- (exit=${a.timedOut ? "TIMEOUT" : a.exitCode}${a.outputRef ? ` ref=${a.outputRef}` : ""}) ${a.commandPreview}`,
      ),
    ].join("\n");
  }

  if (kind === "all" || kind === "goal") {
    lines.push("## Goal");
    if (state.goal) {
      lines.push(`${state.goal.objective} | target=${state.goal.target.name} (${state.goal.target.endpoints.join(", ")})`);
    } else {
      lines.push("(none)");
    }
  }

  if (kind === "all" || kind === "facts") {
    lines.push(`## Facts (${state.factOrder.length})`);
    if (state.factOrder.length === 0) {
      lines.push("(none)");
    } else {
      for (const id of state.factOrder) {
        const f = state.facts[id];
        if (!f) continue;
        lines.push(`- [${f.factId}] ${f.claim}`);
        lines.push(`  condition: ${f.condition}`);
        lines.push(`  rawObservation: ${f.rawObservation}`);
        lines.push(`  untestedVariants: ${f.untestedVariants.join(" | ")}`);
      }
    }
  }

  if (kind === "all" || kind === "steps") {
    lines.push(`## Steps (${state.stepOrder.length})`);
    if (state.stepOrder.length === 0) {
      lines.push("(none)");
    } else {
      for (const id of state.stepOrder) {
        const s = state.steps[id];
        if (!s) continue;
        lines.push(`- [${s.stepId}] status=${s.status} objective=${s.objective} facts=[${s.factIds.join(",")}]`);
      }
    }
  }

  return lines.join("\n");
}
