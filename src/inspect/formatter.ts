import type { GraphEvent } from "../types/graph.js";
import type { RunMetrics, TraceEvent, TraceRunEndEvent, TraceRunStartEvent } from "../types/trace.js";

function pct(ratio: number | null): string {
  if (ratio === null) return "n/a";
  return `${(ratio * 100).toFixed(1)}%`;
}

function numOrNa(v: number | null): string {
  return v === null ? "n/a" : String(v);
}

function avgDelta(values: Array<number | null>): string {
  const valid = values.filter((v): v is number => v !== null);
  if (valid.length === 0) return "n/a";
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  return `${mean >= 0 ? "+" : ""}${mean.toFixed(1)} (n=${valid.length})`;
}

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function formatInspectReport(
  runDir: string,
  traceEvents: readonly TraceEvent[],
  metrics: RunMetrics,
  graphEvents?: readonly GraphEvent[],
): string {
  const runStart = traceEvents.find((e): e is TraceRunStartEvent => e.type === "run_start");
  const runEnd = [...traceEvents].reverse().find((e): e is TraceRunEndEvent => e.type === "run_end");
  const stopEv = graphEvents ? [...graphEvents].reverse().find((g) => g.type === "stop") : undefined;
  const facts = graphEvents ? graphEvents.filter((g) => g.type === "fact_recorded") : [];
  const steps = graphEvents ? graphEvents.filter((g) => g.type === "step_completed") : [];

  const outcome = runEnd?.outcome ?? stopEv?.outcome;
  const supportingFactIds = stopEv?.supportingFactIds ?? [];

  const lines: string[] = [
    `# Drink Run Inspect`,
    `- runDir: ${runDir}`,
    `- runId: ${runStart?.runId ?? "unknown"}`,
    `- arch: ${runStart?.arch ?? "unknown"}`,
    `- taskId: ${runStart?.taskId ?? "unknown"}`,
    `- model: ${runStart ? `${runStart.modelProfileId} (${runStart.provider}/${runStart.modelId})` : "unknown"}`,
    `- stopReason: ${runEnd?.stopReason ?? stopEv?.reason ?? "missing"}`,
    ...(outcome ? [`- outcome: ${outcome}`] : []),
    ...(supportingFactIds.length > 0 ? [`- supportingFactIds: ${supportingFactIds.join(", ")}`] : []),
    `- summary: ${runEnd?.summary ?? stopEv?.summary ?? "(none)"}`,
    "",
    `## Key Structural Metrics`,
    `- totalLlmCalls: ${metrics.totalLlmCalls} (decide=${metrics.decideLlmCalls}, execute=${metrics.executeLlmCalls}, baseline=${metrics.baselineLlmCalls})`,
    `- totalTokens: ${metrics.totalTokens} (decide=${metrics.decideTokens}, execute=${metrics.executeTokens}, baseline=${metrics.baselineTokens})`,
    `- tokenBreakdown: uncached=${metrics.totalUncachedTokens} (input=${metrics.totalInputTokens}, output=${metrics.totalOutputTokens}), cacheRead=${metrics.totalCacheReadTokens}`,
    `- decideTokenRatio: ${pct(metrics.decideTokenRatio)}`,
    `- totalCostUsd: $${metrics.totalCostUsd.toFixed(5)}`,
    `- tokensBeforeFirstValidFact: ${numOrNa(metrics.tokensBeforeFirstValidFact)}`,
    `- submitFactAcceptRate: ${pct(metrics.factSubmitAcceptRate)} (${metrics.submitFactAccepted}/${metrics.submitFactAttempts})`,
    `- factConditionCompleteRate (graph): ${pct(metrics.factConditionCompleteRate)}`,
    `- longOutputTruncations: ${metrics.longOutputCount}`,
    `- postLongOutput dPromptTokens: ${avgDelta(metrics.postLongOutputContextDeltas.map((d) => d.deltaInputTokens))}`,
    `- postLongOutput dContextChars: ${avgDelta(metrics.postLongOutputContextDeltas.map((d) => d.deltaContextChars))}`,
    `- actionRepeatRate (bash): ${pct(metrics.actionRepeatRate)} (${metrics.repeatBashCalls}/${metrics.totalBashCalls})`,
    `- wallTimeMs: ${metrics.wallTimeMs}`,
  ];

  if (graphEvents) {
    lines.push("", `## FGS Graph Summary`);
    lines.push(`- events: ${graphEvents.length}, stepsCompleted: ${steps.length}, factsRecorded: ${facts.length}, hasStopEvent: ${stopEv !== undefined}`);
    for (const f of facts) {
      if (f.type !== "fact_recorded") continue;
      lines.push(`  - [${f.factId}] ${f.claim}`);
      lines.push(`    condition: ${f.condition}`);
      lines.push(`    rawObservation: ${f.rawObservation}`);
      lines.push(`    untestedVariants: ${f.untestedVariants.join(" | ")}`);
    }
  }

  const bashCalls = traceEvents.filter(
    (e): e is Extract<TraceEvent, { type: "tool_call" }> => e.type === "tool_call" && e.toolName === "bash",
  );
  lines.push("", `## Action Timeline (from trace.jsonl)`);
  if (bashCalls.length === 0) {
    lines.push("- (none)");
  } else {
    bashCalls.forEach((e, idx) => {
      const stepTag = e.stepId ? `${e.stepId} ` : "";
      const exitTag = e.isError ? "BLOCKED" : e.timedOut ? "TIMEOUT" : `exit=${e.exitCode ?? "null"}`;
      const truncTag = e.truncation?.truncated ? " | truncated" : "";
      const repTag = e.repeat ? " | repeat" : "";
      lines.push(
        `- #${idx + 1} [${stepTag}t=${e.turnIndex} | ${exitTag} | ${formatDuration(e.durationMs)}${truncTag}${repTag}] ${e.argsSummary}`,
      );
    });
  }

  return lines.join("\n");
}

function formatStopStatus(end?: TraceRunEndEvent): string {
  if (!end) return "unknown";
  return end.outcome ? `${end.stopReason} (${end.outcome})` : end.stopReason;
}

function formatCallsPerMin(bashCalls: number, wallTimeMs: number): string {
  if (wallTimeMs <= 0 || bashCalls <= 0) return "n/a";
  return `${(bashCalls / (wallTimeMs / 60_000)).toFixed(1)}/min`;
}

export function formatCompareReport(
  v1Label: string,
  v1Metrics: RunMetrics,
  baseLabel: string,
  baseMetrics: RunMetrics,
  v1End?: TraceRunEndEvent,
  baseEnd?: TraceRunEndEvent,
): string {
  const row = (name: string, a: string, b: string) =>
    `| ${name.padEnd(34)} | ${a.padEnd(20)} | ${b.padEnd(20)} |`;

  const lines: string[] = [
    `# Drink A/B Structural Comparison`,
    `- V1: ${v1Label}`,
    `- Baseline: ${baseLabel}`,
    "",
    row("Metric", "V1 (FGS Dual-Mode)", "Bare pi Baseline"),
    `| ${"-".repeat(34)} | ${"-".repeat(20)} | ${"-".repeat(20)} |`,
    row("stopReason (outcome)", formatStopStatus(v1End), formatStopStatus(baseEnd)),
    row("totalLlmCalls", String(v1Metrics.totalLlmCalls), String(baseMetrics.totalLlmCalls)),
    row("decideLlmCalls", String(v1Metrics.decideLlmCalls), String(baseMetrics.decideLlmCalls)),
    row("executeOrBaseLlmCalls", String(v1Metrics.executeLlmCalls), String(baseMetrics.baselineLlmCalls)),
    row("totalTokens", String(v1Metrics.totalTokens), String(baseMetrics.totalTokens)),
    row("uncachedTokens (in+out)", String(v1Metrics.totalUncachedTokens), String(baseMetrics.totalUncachedTokens)),
    row("cacheReadTokens", String(v1Metrics.totalCacheReadTokens), String(baseMetrics.totalCacheReadTokens)),
    row("decideTokenRatio", pct(v1Metrics.decideTokenRatio), pct(baseMetrics.decideTokenRatio)),
    row("tokensBeforeFirstValidFact", numOrNa(v1Metrics.tokensBeforeFirstValidFact), numOrNa(baseMetrics.tokensBeforeFirstValidFact)),
    row("factSubmitAcceptRate", pct(v1Metrics.factSubmitAcceptRate), pct(baseMetrics.factSubmitAcceptRate)),
    row("factConditionCompleteRate", pct(v1Metrics.factConditionCompleteRate), pct(baseMetrics.factConditionCompleteRate)),
    row("longOutputTruncations", String(v1Metrics.longOutputCount), String(baseMetrics.longOutputCount)),
    row(
      "postLongOut avg dPromptTokens",
      avgDelta(v1Metrics.postLongOutputContextDeltas.map((d) => d.deltaInputTokens)),
      avgDelta(baseMetrics.postLongOutputContextDeltas.map((d) => d.deltaInputTokens)),
    ),
    row(
      "postLongOut avg dContextChars",
      avgDelta(v1Metrics.postLongOutputContextDeltas.map((d) => d.deltaContextChars)),
      avgDelta(baseMetrics.postLongOutputContextDeltas.map((d) => d.deltaContextChars)),
    ),
    row("bashCalls (repeat/total)", `${v1Metrics.repeatBashCalls}/${v1Metrics.totalBashCalls}`, `${baseMetrics.repeatBashCalls}/${baseMetrics.totalBashCalls}`),
    row(
      "bashCallsPerMin",
      formatCallsPerMin(v1Metrics.totalBashCalls, v1Metrics.wallTimeMs),
      formatCallsPerMin(baseMetrics.totalBashCalls, baseMetrics.wallTimeMs),
    ),
    row("actionRepeatRate", pct(v1Metrics.actionRepeatRate), pct(baseMetrics.actionRepeatRate)),
    row("wallTimeMs", String(v1Metrics.wallTimeMs), String(baseMetrics.wallTimeMs)),
  ];

  if (v1End || baseEnd) {
    lines.push(
      "",
      "## Final Summaries",
      `- V1 [${formatStopStatus(v1End)}]: ${v1End?.summary ?? "(none)"}`,
      `- Baseline [${formatStopStatus(baseEnd)}]: ${baseEnd?.summary ?? "(none)"}`,
    );
  }

  lines.push(
    "",
    "Note on actionRepeatRate: V1 compares against all persisted prior attempts across reset Execute Steps in graph.jsonl; bare pi baseline compares only against its single continuous session memory. Treat this as a structural difference between the two architectures, not a bug.",
    "Note on wall-clock throughput: When stopping on maxWallTimeSec alone, V1's Decide/Conclude transitions and cache behavior can yield a different bashCalls total than baseline in the same window. Read stopReason together with bashCalls (repeat/total) and bashCallsPerMin; set optional maxTotalBashCalls in task.json to hold interaction count constant.",
  );

  return lines.join("\n");
}
