import type { GraphEvent, GraphState } from "../types/graph.js";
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
    `- operatorHints: ${metrics.operatorHintCount ?? 0}`,
    `- wallTimeMs: ${metrics.wallTimeMs}`,
  ];

  const hintEvents = traceEvents.filter(
    (e): e is Extract<TraceEvent, { type: "operator_hint" }> => e.type === "operator_hint",
  );
  if (hintEvents.length > 0) {
    lines.push("", `## Operator Hints`);
    for (const h of hintEvents) {
      lines.push(
        `- [${h.hintId}] (${h.mode}/${h.deliveredVia}${h.replanNow ? "/replan" : ""}) ${h.text}`,
      );
    }
  }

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
    row(
      "operatorHints",
      String(v1Metrics.operatorHintCount ?? 0),
      String(baseMetrics.operatorHintCount ?? 0),
    ),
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

  const totalHints = (v1Metrics.operatorHintCount ?? 0) + (baseMetrics.operatorHintCount ?? 0);
  lines.push(
    "",
    "Note on actionRepeatRate: V1 compares against all persisted prior attempts across reset Execute Steps in graph.jsonl; bare pi baseline compares only against its single continuous session memory. Treat this as a structural difference between the two architectures, not a bug.",
    "Note on wall-clock throughput: When stopping on maxWallTimeSec alone, V1's Decide/Conclude transitions and cache behavior can yield a different bashCalls total than baseline in the same window. Read stopReason together with bashCalls (repeat/total) and bashCallsPerMin; set optional maxTotalBashCalls in task.json to hold interaction count constant.",
    ...(totalHints > 0
      ? [
          "Note on operatorHints: One or more mid-run operator hints were injected; do not treat this comparison as a purely autonomous architecture benchmark.",
        ]
      : []),
  );

  return lines.join("\n");
}

export interface StructuredReportInput {
  runId: string;
  arch: string;
  status: string;
  objective?: string;
  target?: { name: string; endpoints: string[]; notes?: string };
  sandboxImage?: string;
  modelLabel?: string;
  summary?: string;
  stopReason?: string;
  outcome?: string;
  supportingFactIds?: string[];
  metrics: RunMetrics;
  graphState?: GraphState | null;
  traceEvents: readonly TraceEvent[];
  liveProgress?: {
    isRunning: boolean;
    isPaused: boolean;
    currentPhase: string;
    elapsedSec: number;
    maxWallTimeSec: number | null;
    currentStepId: string | null;
    currentStepBashCalls: number;
    stepBashBudget: number | null;
    pendingHints?: Array<{ hintId: string; text: string; replanNow: boolean }>;
  };
}

/**
 * Deterministic 0-token Markdown report derived strictly from run artifacts.
 */
export function buildStructuredMarkdownReport(input: StructuredReportInput): string {
  const m = input.metrics;
  const cacheDenom = m.totalInputTokens + m.totalCacheReadTokens;
  const cacheRate = cacheDenom > 0 ? m.totalCacheReadTokens / cacheDenom : null;
  const factsCount = input.graphState ? input.graphState.factOrder.length : 0;
  const stepsCount = input.graphState ? input.graphState.stepOrder.length : 0;
  const hintEvents = input.traceEvents.filter(
    (e): e is Extract<TraceEvent, { type: "operator_hint" }> => e.type === "operator_hint",
  );
  const bashEvents = input.traceEvents.filter(
    (e): e is Extract<TraceEvent, { type: "tool_call" }> =>
      e.type === "tool_call" && e.toolName === "bash",
  );

  const lines: string[] = [
    `# Drink 运行报告：${input.runId}`,
    "",
    `- 架构：\`${input.arch}\``,
    `- 状态：\`${input.status}\`${input.outcome ? `（outcome: \`${input.outcome}\`）` : ""}`,
    `- 模型：\`${input.modelLabel ?? "unknown"}\``,
    `- 耗时：${formatDuration(m.wallTimeMs)}`,
    `- LLM Calls：${m.totalLlmCalls}（decide=${m.decideLlmCalls}, execute=${m.executeLlmCalls}, baseline=${m.baselineLlmCalls}）`,
    `- Tokens：${m.totalTokens}（uncached=${m.totalUncachedTokens}, cacheRead=${m.totalCacheReadTokens}, cacheHit=${pct(cacheRate)}）`,
    `- Bash 调用：${m.totalBashCalls}（repeat=${m.repeatBashCalls}, repeatRate=${pct(m.actionRepeatRate)}）`,
    `- Facts / Steps：${factsCount} / ${stepsCount}`,
    `- 人工提示（Operator Hints）：${m.operatorHintCount ?? hintEvents.length}`,
    "",
    "## 1. 任务目标与环境",
    `- 目标：${input.objective ?? input.graphState?.goal?.objective ?? "(未记录)"}`,
  ];

  const target = input.target ?? input.graphState?.goal?.target;
  if (target) {
    lines.push(`- 靶标名称：${target.name}`);
    lines.push(`- 端点：${target.endpoints.join(", ") || "(无)"}`);
    if (target.notes) {
      lines.push(`- 备注：${target.notes}`);
    }
  }
  if (input.sandboxImage) {
    lines.push(`- 沙箱镜像：\`${input.sandboxImage}\``);
  }

  lines.push("", "## 2. 最终结论与支撑证据");
  if (input.stopReason) {
    lines.push(
      `- 终止原因：\`${input.stopReason}\`${input.outcome ? ` / outcome=\`${input.outcome}\`` : ""}`,
    );
  } else if (input.liveProgress?.isRunning) {
    lines.push(`- 当前仍在运行：${input.liveProgress.currentPhase}`);
  }
  lines.push(`- 摘要：${input.summary || "(暂无摘要)"}`);

  const supIds = input.supportingFactIds ?? input.graphState?.stop?.supportingFactIds ?? [];
  if (supIds.length > 0) {
    lines.push(`- 支撑事实 ID：${supIds.map((id) => `\`${id}\``).join(", ")}`);
    if (input.graphState) {
      for (const fid of supIds) {
        const f = input.graphState.facts[fid];
        if (!f) continue;
        lines.push(`  - **[${f.factId}]** ${f.claim}`);
        lines.push(`    - condition: ${f.condition}`);
        lines.push(`    - rawObservation: ${f.rawObservation}`);
      }
    }
  }

  lines.push("", "## 3. 已验证事实清单（FGS Facts）");
  if (!input.graphState || input.graphState.factOrder.length === 0) {
    lines.push("- (无持久化 Fact 记录)");
  } else {
    for (const fid of input.graphState.factOrder) {
      const f = input.graphState.facts[fid];
      if (!f) continue;
      lines.push(`### [${f.factId}] ${f.claim}`);
      lines.push(`- 来源：\`${f.stepId}\`（R${f.outerRound}）`);
      lines.push(`- condition：${f.condition}`);
      lines.push(`- rawObservation：${f.rawObservation}`);
      lines.push(`- untestedVariants：${f.untestedVariants.join(" | ")}`);
      if (f.evidenceRefs && f.evidenceRefs.length > 0) {
        lines.push(`- evidenceRefs：${f.evidenceRefs.map((r) => `\`${r}\``).join(", ")}`);
      }
      lines.push("");
    }
  }

  lines.push("", "## 4. 探索步骤回顾（Steps）");
  if (!input.graphState || input.graphState.stepOrder.length === 0) {
    lines.push("- (无 Step 记录)");
  } else {
    for (const sid of input.graphState.stepOrder) {
      const s = input.graphState.steps[sid];
      if (!s) continue;
      let bashMs = 0;
      let timeouts = 0;
      let repeats = 0;
      for (const a of s.attempts) {
        bashMs += a.durationMs ?? 0;
        if (a.timedOut) timeouts += 1;
        if (a.repeat) repeats += 1;
      }
      lines.push(`### [${s.stepId}] R${s.outerRound} · \`${s.status}\``);
      lines.push(`- objective：${s.objective}`);
      lines.push(`- hypothesis：${s.hypothesis}`);
      lines.push(
        `- basedOnFactIds：${s.basedOnFactIds.length > 0 ? s.basedOnFactIds.join(", ") : "none"}`,
      );
      if (s.factIds.length > 0) {
        lines.push(`- 产出 Facts：${s.factIds.join(", ")}`);
      }
      lines.push(
        `- attempts：${s.attempts.length}（耗时=${formatDuration(bashMs)}, timeout=${timeouts}, repeat=${repeats}）`,
      );
      if (s.summary) {
        lines.push(`- summary：${s.summary}`);
      }
      lines.push("");
    }
  }

  lines.push("", "## 5. 关键执行时间线（Bash Actions）");
  if (bashEvents.length === 0) {
    lines.push("- (无 bash 调用记录)");
  } else {
    bashEvents.forEach((e, idx) => {
      const stepTag = e.stepId ? `${e.stepId} ` : "";
      const exitTag = e.isError
        ? "BLOCKED"
        : e.timedOut
          ? "TIMEOUT"
          : `exit=${e.exitCode ?? "null"}`;
      const truncTag = e.truncation?.truncated
        ? ` | truncated${e.truncation.outputRef ? ` (${e.truncation.outputRef})` : ""}`
        : "";
      const repTag = e.repeat ? " | repeat" : "";
      lines.push(
        `- #${idx + 1} [${stepTag}t=${e.turnIndex} | ${exitTag} | ${formatDuration(e.durationMs)}${truncTag}${repTag}] \`${e.argsSummary}\``,
      );
    });
  }

  if (hintEvents.length > 0) {
    lines.push("", "## 6. 人工介入记录（Operator Hints）");
    for (const h of hintEvents) {
      const stepTag = h.stepId ? `, step=${h.stepId}` : "";
      const replanTag = h.replanNow ? ", replan=true" : "";
      lines.push(
        `- [${h.hintId}] (mode=${h.mode}, via=${h.deliveredVia}${stepTag}${replanTag}) ${h.text}`,
      );
    }
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/**
 * Compact read-only Markdown context fed to the sidecar Q&A assistant.
 * Preserves live progress header, Goal/Facts (head), and most recent actions (tail).
 */
export function buildSidecarContextMarkdown(
  input: StructuredReportInput,
  maxChars = 24_000,
): string {
  const headerLines: string[] = [];
  if (input.liveProgress?.isRunning) {
    const lp = input.liveProgress;
    headerLines.push(
      "## 实时运行状态",
      `- 阶段：${lp.currentPhase}${lp.isPaused ? "（已暂停）" : ""}`,
      `- 墙钟进度：${lp.elapsedSec}s${lp.maxWallTimeSec ? ` / ${lp.maxWallTimeSec}s` : ""}`,
    );
    if (lp.currentStepId) {
      headerLines.push(
        `- 当前步骤：\`${lp.currentStepId}\`（bash ${lp.currentStepBashCalls}${lp.stepBashBudget ? `/${lp.stepBashBudget}` : ""}）`,
      );
    }
    if (lp.pendingHints && lp.pendingHints.length > 0) {
      headerLines.push(
        `- 待投递 Hints：${lp.pendingHints.map((h) => `[${h.hintId}${h.replanNow ? "/replan" : ""}] ${h.text}`).join(" | ")}`,
      );
    }
    headerLines.push("");
  }

  const full = `${headerLines.join("\n")}${buildStructuredMarkdownReport(input)}`;
  if (full.length <= maxChars) return full;
  const headLen = Math.floor(maxChars * 0.65);
  const tailLen = Math.floor(maxChars * 0.3);
  return `${full.slice(0, headLen)}\n... [context truncated for brevity] ...\n${full.slice(full.length - tailLen)}`;
}
