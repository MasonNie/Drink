import type { BudgetConfig } from "../types/config.js";
import type { DecideProjection, GraphState, OperatorHintNode } from "../types/graph.js";
import type { BudgetSnapshot } from "../types/runtime.js";

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatHintLine(h: OperatorHintNode): string {
  const meta = [`R${h.outerRound}`];
  if (h.stepId) meta.push(`step=${h.stepId}`);
  if (h.replanNow) meta.push("replan=true");
  return `- Operator Hint [${h.hintId}] (${meta.join(", ")}): ${h.text}`;
}

/**
 * Build a clean, bounded text projection of the FGS graph for Decide.
 * Contains Goal + append-only Graph History (Steps with inline Facts & chronological Operator Hints)
 * + Budget + Instructions.
 * Dynamic Budget is placed at the bottom so the leading prefix stays cache-stable across rounds.
 * Never includes Execute transcripts or raw long bash outputs.
 */
export function projectGraphForDecide(
  state: Readonly<GraphState>,
  budget: BudgetSnapshot,
  budgetConfig: BudgetConfig,
  capabilityLines?: readonly string[],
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

  if (capabilityLines && capabilityLines.length > 0) {
    lines.push("");
    lines.push("# Available Capabilities");
    for (const line of capabilityLines) {
      lines.push(line);
    }
  }

  lines.push("");
  lines.push("# Graph History");
  const renderedFactIds = new Set<string>();
  const hintsByAnchor = new Map<string, OperatorHintNode[]>();
  const unanchoredHints: OperatorHintNode[] = [];
  for (const hintId of state.hintOrder) {
    const hint = state.hints[hintId];
    if (!hint) continue;
    if (hint.afterStepId) {
      const bucket = hintsByAnchor.get(hint.afterStepId);
      if (bucket) bucket.push(hint);
      else hintsByAnchor.set(hint.afterStepId, [hint]);
    } else {
      unanchoredHints.push(hint);
    }
  }
  for (const hint of unanchoredHints) {
    lines.push(formatHintLine(hint));
  }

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
      let totalBashMs = 0;
      let timeouts = 0;
      let repeats = 0;
      for (const attempt of step.attempts) {
        totalBashMs += attempt.durationMs ?? 0;
        if (attempt.timedOut) timeouts += 1;
        if (attempt.repeat) repeats += 1;
      }
      lines.push(
        `  - attempts: ${step.attempts.length} (bashTime=${formatDuration(totalBashMs)}, timeouts=${timeouts}, repeats=${repeats})`,
      );
      for (const attempt of step.attempts) {
        if (!attempt.timedOut && !attempt.repeat && attempt.outputRef === undefined) continue;
        const exitStr = attempt.timedOut
          ? "TIMEOUT"
          : attempt.exitCode === null
            ? "null"
            : String(attempt.exitCode);
        const durStr = attempt.durationMs !== undefined ? `, ${formatDuration(attempt.durationMs)}` : "";
        const refStr = attempt.outputRef ? ` ref=${attempt.outputRef}` : "";
        const repStr = attempt.repeat ? " [repeat]" : "";
        lines.push(`    * (exit=${exitStr}${durStr}${repStr}${refStr}) ${attempt.commandPreview}`);
      }
    }
    for (const factId of step.factIds) {
      const fact = state.facts[factId];
      if (!fact || renderedFactIds.has(factId)) continue;
      renderedFactIds.add(factId);
      lines.push(`  - Fact [${fact.factId}] ${fact.claim}`);
      lines.push(`    - condition: ${fact.condition}`);
      lines.push(`    - rawObservation: ${fact.rawObservation}`);
      lines.push(`    - untestedVariants: ${fact.untestedVariants.join(" | ")}`);
      if (fact.evidenceRefs && fact.evidenceRefs.length > 0) {
        lines.push(`    - evidenceRefs: ${fact.evidenceRefs.join(", ")}`);
      }
    }
    const anchoredHints = hintsByAnchor.get(stepId);
    if (anchoredHints) {
      for (const hint of anchoredHints) {
        lines.push(formatHintLine(hint));
      }
    }
  }

  // Fallback for any Fact not attached to a step's factIds array.
  for (const factId of state.factOrder) {
    if (renderedFactIds.has(factId)) continue;
    const fact = state.facts[factId];
    if (!fact) continue;
    renderedFactIds.add(factId);
    lines.push(`- Fact [${fact.factId}] (step ${fact.stepId}, round ${fact.outerRound}) ${fact.claim}`);
    lines.push(`  - condition: ${fact.condition}`);
    lines.push(`  - rawObservation: ${fact.rawObservation}`);
    lines.push(`  - untestedVariants: ${fact.untestedVariants.join(" | ")}`);
    if (fact.evidenceRefs && fact.evidenceRefs.length > 0) {
      lines.push(`  - evidenceRefs: ${fact.evidenceRefs.join(", ")}`);
    }
  }

  const elapsedSec = Math.round(budget.elapsedMs / 1000);
  lines.push("");
  lines.push("# Budget");
  if (budgetConfig.maxOuterRounds && budgetConfig.maxOuterRounds > 0) {
    const remainingRounds = Math.max(0, budgetConfig.maxOuterRounds - budget.outerRounds);
    lines.push(
      `- outerRounds: ${budget.outerRounds}/${budgetConfig.maxOuterRounds} (remaining: ${remainingRounds})`,
    );
  } else {
    lines.push(`- outerRounds: ${budget.outerRounds}`);
  }
  lines.push(`- stepsCompleted: ${state.stepOrder.length}, factsRecorded: ${state.factOrder.length}`);
  if (budgetConfig.maxTotalBashCalls && budgetConfig.maxTotalBashCalls > 0) {
    const remainingBash = Math.max(0, budgetConfig.maxTotalBashCalls - budget.totalBashCalls);
    lines.push(
      `- bashCalls: ${budget.totalBashCalls}/${budgetConfig.maxTotalBashCalls} (remaining: ${remainingBash})`,
    );
  } else {
    lines.push(`- bashCalls: ${budget.totalBashCalls}`);
  }
  const effWall =
    budget.maxWallTimeSec ??
    (budgetConfig.maxWallTimeSec && budgetConfig.maxWallTimeSec > 0
      ? budgetConfig.maxWallTimeSec
      : undefined);
  lines.push(`- elapsedSec: ${elapsedSec}${effWall !== undefined ? `/${effWall}` : " (unlimited)"}`);
  if (budgetConfig.maxTotalTokens && budgetConfig.maxTotalTokens > 0) {
    const remainingTokens = Math.max(0, budgetConfig.maxTotalTokens - budget.totalTokens);
    lines.push(
      `- totalTokens: ${budget.totalTokens}/${budgetConfig.maxTotalTokens} (remaining: ${remainingTokens})`,
    );
  } else {
    lines.push(`- totalTokens: ${budget.totalTokens} (no token cap)`);
  }

  lines.push("");
  lines.push("# Decision Instructions");
  lines.push(
    "- Judge each Fact by its `condition` and `rawObservation`, not by blanket negative claims; treat `untestedVariants` as local scope qualifiers explaining what was NOT tested (not as a mandatory checklist).",
  );
  lines.push(
    "- Reflect on elapsed budget, attempt durations, and diminishing returns before choosing the next direction.",
  );
  lines.push(
    "- Execute starts with a clean context and automatically receives ONLY the Facts listed in `basedOnFactIds`; include all prerequisite Fact IDs needed for the step.",
  );
  lines.push(
    "- Call EXACTLY ONE tool: `plan_step` to dispatch the next Step, OR `stop_task` if the objective is achieved, exhausted, or blocked. Use `outcome=\"achieved\"` ONLY when existing Fact `rawObservation`(s) directly prove `# Goal`: cite those exact `supportingFactIds`, include the verbatim observed proof in `summary`, and stop immediately.",
  );
  if (state.hintOrder.length > 0) {
    const latestHintId = state.hintOrder[state.hintOrder.length - 1]!;
    lines.push(
      `- Operator hint(s) are present in \`# Graph History\` (latest: \`${latestHintId}\`). Treat them as high-priority steering and align the next \`plan_step\` accordingly unless directly contradicted by a verified \`rawObservation\`.`,
    );
  }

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

  if (kind === "all" && state.hintOrder.length > 0) {
    lines.push(`## Operator Hints (${state.hintOrder.length})`);
    for (const id of state.hintOrder) {
      const h = state.hints[id];
      if (!h) continue;
      lines.push(formatHintLine(h));
    }
  }

  return lines.join("\n");
}
