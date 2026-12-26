import type { GraphEvent } from "../types/graph.js";
import type {
  RunMetrics,
  TraceEvent,
  TraceLlmCallEvent,
  TraceToolCallEvent,
} from "../types/trace.js";

function getCallTokens(ev: TraceLlmCallEvent): number {
  if (ev.usage.totalTokens > 0) return ev.usage.totalTokens;
  return ev.usage.input + ev.usage.output + ev.usage.cacheRead + ev.usage.cacheWrite;
}

function hasText(v: unknown): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

function findAdjacentLlm(
  events: readonly TraceEvent[],
  startIdx: number,
  direction: -1 | 1,
  mode: "decide" | "baseline",
): TraceLlmCallEvent | undefined {
  for (let i = startIdx + direction; i >= 0 && i < events.length; i += direction) {
    const item = events[i]!;
    if (item.type === "llm_call" && item.mode === mode) {
      return item;
    }
  }
  return undefined;
}

export function computeRunMetrics(
  traceEvents: readonly TraceEvent[],
  graphEvents?: readonly GraphEvent[],
  wallTimeMsOverride?: number,
): RunMetrics {
  const llmEvents = traceEvents.filter((e): e is TraceLlmCallEvent => e.type === "llm_call");
  const toolEvents = traceEvents.filter((e): e is TraceToolCallEvent => e.type === "tool_call");

  let decideLlmCalls = 0;
  let executeLlmCalls = 0;
  let baselineLlmCalls = 0;
  let decideTokens = 0;
  let executeTokens = 0;
  let baselineTokens = 0;
  let totalInputTokens = 0;
  let totalCacheReadTokens = 0;
  let totalOutputTokens = 0;
  let totalCacheWriteTokens = 0;
  let totalCostUsd = 0;

  for (const e of llmEvents) {
    const tokens = getCallTokens(e);
    totalInputTokens += Math.max(0, e.usage.input ?? 0);
    totalCacheReadTokens += Math.max(0, e.usage.cacheRead ?? 0);
    totalOutputTokens += Math.max(0, e.usage.output ?? 0);
    totalCacheWriteTokens += Math.max(0, e.usage.cacheWrite ?? 0);
    totalCostUsd += e.usage.cost?.total ?? 0;
    if (e.mode === "decide") {
      decideLlmCalls += 1;
      decideTokens += tokens;
    } else if (e.mode === "execute") {
      executeLlmCalls += 1;
      executeTokens += tokens;
    } else {
      baselineLlmCalls += 1;
      baselineTokens += tokens;
    }
  }

  const totalTokens = decideTokens + executeTokens + baselineTokens;
  const totalUncachedTokens = totalInputTokens + totalOutputTokens + totalCacheWriteTokens;
  const decideTokenRatio = totalTokens > 0 ? decideTokens / totalTokens : 0;

  let tokensBeforeFirstValidFact: number | null = null;
  let submitFactAttempts = 0;
  let submitFactAccepted = 0;
  let runningTokens = 0;

  for (const ev of traceEvents) {
    if (ev.type === "llm_call") {
      runningTokens = ev.cumulativeTotalTokens;
    } else if (ev.type === "tool_call" && ev.toolName === "submit_fact") {
      submitFactAttempts += 1;
      if (ev.factValidation?.accepted) {
        submitFactAccepted += 1;
        if (tokensBeforeFirstValidFact === null) {
          tokensBeforeFirstValidFact = runningTokens;
        }
      }
    }
  }

  const factSubmitAcceptRate =
    submitFactAttempts > 0 ? submitFactAccepted / submitFactAttempts : null;

  let factConditionCompleteRate: number | null = null;
  if (graphEvents) {
    const factEvents = graphEvents.filter((g) => g.type === "fact_recorded");
    if (factEvents.length > 0) {
      const complete = factEvents.filter(
        (f) =>
          hasText(f.condition) &&
          hasText(f.rawObservation) &&
          Array.isArray(f.untestedVariants) &&
          f.untestedVariants.length > 0 &&
          f.untestedVariants.every((v) => hasText(v)),
      ).length;
      factConditionCompleteRate = complete / factEvents.length;
    }
  }

  let longOutputCount = 0;
  const postLongOutputContextDeltas: RunMetrics["postLongOutputContextDeltas"] = [];

  const getPromptTokens = (ev: TraceLlmCallEvent): number =>
    Math.max(0, ev.usage.input ?? 0) +
    Math.max(0, ev.usage.cacheRead ?? 0) +
    Math.max(0, ev.usage.cacheWrite ?? 0);

  for (let i = 0; i < traceEvents.length; i += 1) {
    const ev = traceEvents[i]!;
    if (ev.type !== "tool_call" || ev.toolName !== "bash" || !ev.truncation?.truncated) {
      continue;
    }
    longOutputCount += 1;
    const targetMode = ev.mode === "execute" ? "decide" : "baseline";
    const prev = findAdjacentLlm(traceEvents, i, -1, targetMode);
    const next = findAdjacentLlm(traceEvents, i, 1, targetMode);
    postLongOutputContextDeltas.push({
      toolCallId: ev.toolCallId,
      rawLines: ev.truncation.rawLines,
      deltaInputTokens: prev && next ? getPromptTokens(next) - getPromptTokens(prev) : null,
      deltaContextChars:
        prev && next ? next.request.contextChars - prev.request.contextChars : null,
    });
  }

  const bashEvents = toolEvents.filter((t) => t.toolName === "bash" && !t.isError);
  const totalBashCalls = bashEvents.length;
  const repeatBashCalls = bashEvents.filter((t) => t.repeat).length;
  const actionRepeatRate = totalBashCalls > 0 ? repeatBashCalls / totalBashCalls : null;
  const operatorHintCount = traceEvents.filter((e) => e.type === "operator_hint").length;

  let wallTimeMs = wallTimeMsOverride ?? 0;
  if (wallTimeMsOverride === undefined && traceEvents.length >= 2) {
    let segStartMs: number | null = null;
    let totalActiveMs = 0;
    for (const ev of traceEvents) {
      const ts = Date.parse(ev.ts);
      if (Number.isNaN(ts)) continue;
      if (ev.type === "run_start" || ev.type === "run_resumed") {
        if (segStartMs === null) segStartMs = ts;
      } else if (ev.type === "run_end") {
        if (segStartMs !== null) {
          totalActiveMs += Math.max(0, ts - segStartMs);
          segStartMs = null;
        }
      } else if (segStartMs === null) {
        segStartMs = ts;
      }
    }
    if (segStartMs !== null) {
      const lastTs = Date.parse(traceEvents[traceEvents.length - 1]!.ts);
      if (!Number.isNaN(lastTs)) {
        totalActiveMs += Math.max(0, lastTs - segStartMs);
      }
    }
    wallTimeMs = totalActiveMs;
  }

  return {
    totalLlmCalls: llmEvents.length,
    decideLlmCalls,
    executeLlmCalls,
    baselineLlmCalls,
    totalTokens,
    totalInputTokens,
    totalCacheReadTokens,
    totalOutputTokens,
    totalUncachedTokens,
    decideTokens,
    executeTokens,
    baselineTokens,
    decideTokenRatio,
    totalCostUsd,
    tokensBeforeFirstValidFact,
    submitFactAttempts,
    submitFactAccepted,
    factSubmitAcceptRate,
    factConditionCompleteRate,
    longOutputCount,
    postLongOutputContextDeltas,
    totalBashCalls,
    repeatBashCalls,
    actionRepeatRate,
    operatorHintCount,
    wallTimeMs,
  };
}
