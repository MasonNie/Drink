import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Usage } from "@earendil-works/pi-ai";
import { normalizeTaskConfig, resolveModelProfile, validateModelProfile } from "../config/loader.js";
import { DefaultBudgetTracker, RunBudgetController } from "../core/budget.js";
import { formatOperatorHintMessage, RunHintChannel } from "../core/hint.js";
import { RunPauseController } from "../core/pause.js";
import { projectGraphForDecide } from "../graph/projection.js";
import { computeBashSignature, normalizeBashCommand } from "../graph/signature.js";
import { GraphStore, reduceGraph } from "../graph/store.js";
import {
  buildSidecarContextMarkdown,
  buildStructuredMarkdownReport,
  formatCompareReport,
  formatInspectReport,
} from "../inspect/formatter.js";
import { computeRunMetrics } from "../inspect/metrics.js";
import { formatBaselineSummary } from "../modes/baseline.js";
import { truncateAndSpillOutput } from "../sandbox/truncation.js";
import { createDecideTools } from "../tools/decide-tools.js";
import { validateConditionalFact } from "../tools/submit-fact.js";
import { readTraceEvents, TraceCollector } from "../trace/collector.js";
import type { TraceEvent, TraceRunEndEvent } from "../types/trace.js";
import {
  deleteKbDocument,
  listKbDocuments,
  readKbDocument,
  searchKb,
  writeKbDocument,
} from "../capabilities/kb.js";
import {
  deleteSkill,
  listSkills,
  readSkill,
  saveSkillDocument,
} from "../capabilities/skills.js";
import { fetchWebPage, htmlToReadableText, searchWeb } from "../capabilities/web.js";
import {
  hasAnyCapabilityEnabled,
  resolveCapabilitiesConfig,
  validateCapabilitiesConfig,
} from "../config/capabilities.js";

function makeUsage(input: number, output: number, totalTokens?: number, cacheRead = 0): Usage {
  return {
    input,
    output,
    cacheRead,
    cacheWrite: 0,
    totalTokens: totalTokens ?? input + output + cacheRead,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

test("validateConditionalFact accepts substantive 3-field Fact and rejects missing or placeholders", () => {
  const good = validateConditionalFact({
    claim: "GET /status returns 403 without header",
    condition: "GET /status without X-Demo-Key header",
    rawObservation: "HTTP/1.1 403 Forbidden; body='missing key'",
    untestedVariants: ["GET /status with X-Demo-Key", "POST /status"],
    evidenceRefs: ["/workspace/.tool_outputs/0001_c1.log"],
  });
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.value.untestedVariants.length, 2);

  assert.equal(validateConditionalFact({ claim: "403 on status" }).ok, false);
  assert.equal(
    validateConditionalFact({
      claim: "GET /status returns 403",
      condition: "none",
      rawObservation: "403 Forbidden",
      untestedVariants: ["with header"],
    }).ok,
    false,
  );
  assert.equal(
    validateConditionalFact({
      claim: "GET /status returns 403",
      condition: "GET /status default",
      rawObservation: "HTTP/1.1 403 Forbidden",
      untestedVariants: [],
    }).ok,
    false,
  );
  assert.equal(
    validateConditionalFact({
      claim: "GET /status returns 403",
      condition: "GET /status default",
      rawObservation: "HTTP/1.1 403 Forbidden",
      untestedVariants: ["n/a", "无"],
    }).ok,
    false,
  );
});

test("truncateAndSpillOutput leaves short output untouched and spills long or huge single-line output", async () => {
  const dir = await mkdtemp(join(tmpdir(), "drink-trunc-"));
  try {
    const shortRes = await truncateAndSpillOutput("line1\nline2\n", {
      hostWorkspaceDir: dir,
      containerWorkspaceDir: "/workspace",
      fileBasename: "short.log",
    });
    assert.equal(shortRes.meta.truncated, false);
    assert.equal(shortRes.displayText, "line1\nline2\n");

    const manyLines = Array.from({ length: 200 }, (_, i) => `row-${i + 1}: item`).join("\n") + "\n";
    const manyRes = await truncateAndSpillOutput(manyLines, {
      hostWorkspaceDir: dir,
      containerWorkspaceDir: "/workspace",
      fileBasename: "many.log",
    });
    assert.equal(manyRes.meta.truncated, true);
    assert.equal(manyRes.meta.rawLines, 200);
    assert.equal(manyRes.meta.outputRef, "/workspace/.tool_outputs/many.log");
    assert.ok(manyRes.displayText.includes("row-1: item"));
    assert.ok(manyRes.displayText.includes("row-200: item"));
    assert.ok(manyRes.displayText.includes("100 lines omitted"));
    assert.equal(await readFile(join(dir, ".tool_outputs", "many.log"), "utf8"), manyLines);

    const hugeLine = "A".repeat(40_000);
    const byteRes = await truncateAndSpillOutput(hugeLine, {
      config: { maxBytes: 4096, maxLines: 120, headLines: 50, tailLines: 50, enabled: true },
      hostWorkspaceDir: dir,
      containerWorkspaceDir: "/workspace",
      fileBasename: "huge.log",
    });
    assert.equal(byteRes.meta.truncated, true);
    assert.ok(Buffer.byteLength(byteRes.displayText, "utf8") <= 4096);
    assert.ok(byteRes.displayText.includes("/workspace/.tool_outputs/huge.log"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("computeBashSignature normalizes whitespace and comments while preserving shebang", () => {
  const a = computeBashSignature("  # check status\n  curl   -s  http://example/status \n");
  const b = computeBashSignature("curl -s http://example/status");
  assert.equal(a, b);
  assert.ok(a.startsWith("bash:"));
  assert.ok(normalizeBashCommand("#!/bin/sh\necho hi").startsWith("#!/bin/sh"));
});

test("GraphStore appends, replays via reduceGraph, tracks repeat signatures, and projects for Decide", async () => {
  const dir = await mkdtemp(join(tmpdir(), "drink-graph-"));
  try {
    const store = new GraphStore(join(dir, "graph.jsonl"), "run-1");
    await store.append({
      type: "goal_init",
      goalId: "g001",
      taskId: "t1",
      objective: "Inspect demo endpoint",
      target: { name: "demo", endpoints: ["http://localhost:8080"] },
    });
    await store.append({
      type: "step_planned",
      stepId: "s001",
      goalId: "g001",
      outerRound: 1,
      objective: "Check /status",
      hypothesis: "Observe response code",
      basedOnFactIds: [],
    });
    await store.append({
      type: "fact_recorded",
      factId: "f001",
      stepId: "s001",
      outerRound: 1,
      claim: "GET /status returns 403",
      condition: "GET /status without header",
      rawObservation: "HTTP/1.1 403 Forbidden",
      untestedVariants: ["GET /status with X-Demo-Key"],
    });
    await store.append({
      type: "step_completed",
      stepId: "s001",
      outerRound: 1,
      status: "completed",
      summary: "Confirmed 403",
      factIds: ["f001"],
      attempts: [
        {
          toolCallId: "tc1",
          actionSignature: "bash:deadbeef00000000",
          commandPreview: "curl -i http://localhost:8080/status",
          exitCode: 0,
          timedOut: false,
          durationMs: 1250,
          repeat: false,
        },
      ],
    });

    const replayed = reduceGraph("run-1", store.getEvents());
    assert.equal(replayed.factOrder.length, 1);
    assert.equal(replayed.seenActionSignatures["bash:deadbeef00000000"], "s001");
    assert.equal(store.asReadOnlyView().hasSeenSignature("bash:deadbeef00000000"), "s001");

    const proj = projectGraphForDecide(
      replayed,
      { startedAtMs: 0, elapsedMs: 1200, outerRounds: 1, totalBashCalls: 2, totalTokens: 500, exceeded: false },
      { maxTotalBashCalls: 20, maxOuterRounds: 5 },
    );
    assert.ok(proj.renderedPrompt.includes("untestedVariants: GET /status with X-Demo-Key"));
    assert.ok(proj.renderedPrompt.includes("rawObservation: HTTP/1.1 403 Forbidden"));
    assert.ok(proj.renderedPrompt.includes("attempts: 1 (bashTime=1.3s, timeouts=0, repeats=0)"));
    assert.ok(!proj.renderedPrompt.includes("curl -i http://localhost:8080/status"));
    assert.ok(proj.renderedPrompt.includes("bashCalls: 2/20 (remaining: 18)"));
    assert.ok(proj.renderedPrompt.includes("plan_step"));
    assert.ok(!proj.renderedPrompt.includes("read_graph_detail"));
    assert.ok(proj.renderedPrompt.indexOf("# Graph History") < proj.renderedPrompt.indexOf("# Budget"));

    // Prefix stability check across rounds: appending s002/f002 (with notable attempt) keeps leading prefix identical.
    await store.append({
      type: "step_planned",
      stepId: "s002",
      goalId: "g001",
      outerRound: 2,
      objective: "Retry /status with header",
      hypothesis: "Header may grant access",
      basedOnFactIds: ["f001"],
    });
    await store.append({
      type: "fact_recorded",
      factId: "f002",
      stepId: "s002",
      outerRound: 2,
      claim: "GET /status returns 200 with header",
      condition: "GET /status with X-Demo-Key: demo",
      rawObservation: "HTTP/1.1 200 OK",
      untestedVariants: ["POST /status with X-Demo-Key"],
    });
    await store.append({
      type: "step_completed",
      stepId: "s002",
      outerRound: 2,
      status: "completed",
      summary: "Confirmed 200",
      factIds: ["f002"],
      attempts: [
        {
          toolCallId: "tc2",
          actionSignature: "bash:cafebabe00000000",
          commandPreview: "curl -s http://localhost:8080/big",
          exitCode: 0,
          timedOut: false,
          durationMs: 2400,
          outputRef: "/workspace/.tool_outputs/s2.log",
          repeat: false,
        },
      ],
    });

    const replayed2 = reduceGraph("run-1", store.getEvents());
    const proj2 = projectGraphForDecide(
      replayed2,
      { startedAtMs: 0, elapsedMs: 9500, outerRounds: 2, totalBashCalls: 5, totalTokens: 1800, exceeded: false },
      { maxTotalBashCalls: 20, maxOuterRounds: 5 },
    );
    const stablePrefix = proj.renderedPrompt.slice(0, proj.renderedPrompt.indexOf("\n# Budget"));
    assert.ok(stablePrefix.length > 0);
    assert.ok(proj2.renderedPrompt.startsWith(stablePrefix));
    assert.ok(proj2.renderedPrompt.includes("ref=/workspace/.tool_outputs/s2.log"));
    assert.ok(proj2.renderedPrompt.includes("stepsCompleted: 2, factsRecorded: 2"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("createDecideTools validates supportingFactIds for stop_task(achieved)", async () => {
  const decisions: unknown[] = [];
  const tools = createDecideTools((d) => decisions.push(d), new Set(["f001"]));
  const stopTool = tools.find((t) => t.name === "stop_task");
  assert.ok(stopTool);

  const emptyRes = await stopTool.execute("c1", { outcome: "achieved", summary: "done" });
  assert.equal(emptyRes.isError, true);
  assert.equal(decisions.length, 0);

  const missingRes = await stopTool.execute("c2", {
    outcome: "achieved",
    summary: "done",
    supportingFactIds: ["f999"],
  });
  assert.equal(missingRes.isError, true);
  assert.equal(decisions.length, 0);

  const blockedRes = await stopTool.execute("c3", { outcome: "blocked", summary: "unreachable" });
  assert.equal(blockedRes.isError, undefined);
  assert.equal(decisions.length, 1);

  const exhaustedBadRef = await stopTool.execute("c4", {
    outcome: "exhausted",
    summary: "checked all paths",
    supportingFactIds: ["f999"],
  });
  assert.equal(exhaustedBadRef.isError, true);
  assert.equal(decisions.length, 1);

  const exhaustedEmptyRef = await stopTool.execute("c5", {
    outcome: "exhausted",
    summary: "checked all paths",
    supportingFactIds: [],
  });
  assert.equal(exhaustedEmptyRef.isError, undefined);
  assert.equal(decisions.length, 2);

  const okRes = await stopTool.execute("c6", {
    outcome: "achieved",
    summary: "verified",
    supportingFactIds: ["f001"],
  });
  assert.equal(okRes.isError, undefined);
  assert.equal(decisions.length, 3);
});

test("DefaultBudgetTracker enforces deterministic bash-call budget and optional caps", () => {
  // Without maxTotalTokens, maxTotalBashCalls, or maxOuterRounds, large usage/rounds do not trigger stop.
  const wallOnly = new DefaultBudgetTracker({ maxWallTimeSec: 900 });
  wallOnly.recordUsage(makeUsage(500_000, 500_000));
  for (let i = 0; i < 50; i += 1) wallOnly.recordOuterRound();
  assert.equal(wallOnly.isOuterRoundLimitReached(), false);
  assert.equal(wallOnly.isBashBudgetExceeded(), false);
  assert.equal(wallOnly.isHardSafetyExceeded(), false);
  assert.equal(wallOnly.isExceeded(), false);

  const bashOnly = new DefaultBudgetTracker({ maxTotalBashCalls: 2, maxOuterRounds: 5 });
  bashOnly.recordUsage(makeUsage(500_000, 500_000));
  assert.equal(bashOnly.isHardSafetyExceeded(), false);
  assert.equal(bashOnly.isRunBudgetExceeded(), false);

  bashOnly.recordBashCall();
  assert.equal(bashOnly.isBashBudgetExceeded(), false);
  bashOnly.recordBashCall();
  assert.equal(bashOnly.isBashBudgetExceeded(), true);
  assert.equal(bashOnly.isRunBudgetExceeded(), true);
  assert.ok(bashOnly.snapshot().exceededReason?.includes("maxTotalBashCalls"));

  // With maxOuterRounds and optional maxTotalTokens, separation still holds.
  const withCap = new DefaultBudgetTracker({ maxTotalTokens: 1000, maxOuterRounds: 2 });
  withCap.recordOuterRound();
  withCap.recordOuterRound();
  assert.equal(withCap.isOuterRoundLimitReached(), true);
  assert.equal(withCap.isHardSafetyExceeded(), false);
  assert.equal(withCap.isExceeded(), true);
  withCap.recordUsage(makeUsage(600, 450));
  assert.equal(withCap.isHardSafetyExceeded(), true);
});

test("normalizeTaskConfig accepts minimal config without maxOuterRounds or maxTotalBashCalls", () => {
  const normalized = normalizeTaskConfig({
    taskId: "min-task",
    objective: "Check endpoint",
    target: { name: "demo", endpoints: ["http://127.0.0.1:8080"] },
    sandbox: { image: "drink-kali-slim:latest" },
    budget: {},
  });
  assert.equal(normalized.budget.maxWallTimeSec, 900);
  assert.equal(normalized.budget.stepBashBudget, 15);
  assert.equal(normalized.budget.maxTotalBashCalls, undefined);
  assert.equal(normalized.budget.maxOuterRounds, undefined);
  assert.equal(normalized.budget.maxTotalTokens, undefined);
  assert.equal(normalized.budget.maxBaselineTurns, 500);
  assert.equal(normalized.budget.maxStepTurns, 25);
});

test("resolveModelProfile resolves builtin, keyless custom, and fails fast on missing apiKeyEnv", () => {
  delete process.env.MISSING_TEST_KEY;
  assert.throws(
    () =>
      resolveModelProfile({
        profileId: "missing-key",
        mode: "custom",
        provider: "my-relay",
        modelId: "custom-model-1",
        api: "openai-completions",
        baseUrl: "https://relay.example.com/v1",
        apiKeyEnv: "MISSING_TEST_KEY",
        contextWindow: 64000,
        maxTokens: 2048,
      }),
    /MISSING_TEST_KEY/,
  );

  const keyless = resolveModelProfile({
    profileId: "local-keyless",
    mode: "custom",
    provider: "local-vllm",
    modelId: "qwen-local",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1:8000/v1",
    contextWindow: 64000,
    maxTokens: 2048,
  });
  assert.equal(keyless.apiKey, "local-no-key");

  process.env.TEST_CUSTOM_KEY = "dummy-test-key";
  try {
    const builtin = resolveModelProfile({
      profileId: "ds-builtin",
      mode: "builtin",
      provider: "deepseek",
      modelId: "deepseek-flash",
      apiKeyEnv: "TEST_CUSTOM_KEY",
    });
    assert.equal(builtin.model.provider, "deepseek");
    assert.equal(builtin.apiKey, "dummy-test-key");

    const custom = resolveModelProfile({
      profileId: "custom-oai",
      mode: "custom",
      provider: "my-relay",
      modelId: "custom-model-1",
      api: "openai-completions",
      baseUrl: "https://relay.example.com/v1",
      apiKeyEnv: "TEST_CUSTOM_KEY",
      contextWindow: 64000,
      maxTokens: 2048,
    });
    assert.equal(custom.model.provider, "my-relay");
    assert.equal(custom.models.getModel("my-relay", "custom-model-1")?.baseUrl, "https://relay.example.com/v1");
  } finally {
    delete process.env.TEST_CUSTOM_KEY;
  }
});

test("computeRunMetrics computes all 5 structural comparison signals accurately", () => {
  const events: TraceEvent[] = [
    {
      seq: 1,
      ts: "2026-12-25T10:00:00.000Z",
      runId: "r1",
      arch: "v1",
      type: "llm_call",
      mode: "decide",
      outerRound: 1,
      turnIndex: 1,
      request: { systemPromptChars: 100, contextMessageCount: 2, contextChars: 200, toolNames: ["plan_step", "stop_task"] },
      response: { stopReason: "toolUse", textChars: 0, thinkingChars: 0, toolCallCount: 1, toolCallNames: ["plan_step"] },
      usage: makeUsage(100, 50),
      cumulativeTotalTokens: 150,
      latencyMs: 10,
    },
    {
      seq: 2,
      ts: "2026-12-25T10:00:01.000Z",
      runId: "r1",
      arch: "v1",
      type: "llm_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 1,
      request: { systemPromptChars: 100, contextMessageCount: 2, contextChars: 300, toolNames: ["bash", "query_graph", "submit_fact"] },
      response: { stopReason: "toolUse", textChars: 0, thinkingChars: 0, toolCallCount: 1, toolCallNames: ["bash"] },
      usage: makeUsage(200, 50),
      cumulativeTotalTokens: 400,
      latencyMs: 10,
    },
    {
      seq: 3,
      ts: "2026-12-25T10:00:02.000Z",
      runId: "r1",
      arch: "v1",
      type: "tool_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 1,
      toolCallId: "b1",
      toolName: "bash",
      argsSummary: "curl /list",
      isError: false,
      durationMs: 25,
      actionSignature: "bash:aaa",
      repeat: false,
      exitCode: 0,
      truncation: { truncated: true, rawLines: 200, rawBytes: 8000, keptLines: 100, outputRef: "/workspace/.tool_outputs/0001_b1.log" },
    },
    {
      seq: 4,
      ts: "2026-12-25T10:00:03.000Z",
      runId: "r1",
      arch: "v1",
      type: "tool_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 1,
      toolCallId: "b2",
      toolName: "bash",
      argsSummary: "curl /list",
      isError: false,
      durationMs: 20,
      actionSignature: "bash:aaa",
      repeat: true,
      repeatOf: "s001",
      exitCode: 0,
    },
    {
      seq: 5,
      ts: "2026-12-25T10:00:03.500Z",
      runId: "r1",
      arch: "v1",
      type: "tool_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 1,
      toolCallId: "b_blocked",
      toolName: "bash",
      argsSummary: "echo SHOULD_NOT_COUNT",
      isError: true,
      durationMs: 0,
      repeat: false,
    },
    {
      seq: 6,
      ts: "2026-12-25T10:00:04.000Z",
      runId: "r1",
      arch: "v1",
      type: "tool_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 2,
      toolCallId: "sf1",
      toolName: "submit_fact",
      argsSummary: "{}",
      isError: true,
      durationMs: 1,
      repeat: false,
      factValidation: { accepted: false, rejectReason: "missing condition" },
    },
    {
      seq: 7,
      ts: "2026-12-25T10:00:05.000Z",
      runId: "r1",
      arch: "v1",
      type: "tool_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 3,
      toolCallId: "sf2",
      toolName: "submit_fact",
      argsSummary: "{}",
      isError: false,
      durationMs: 1,
      repeat: false,
      factValidation: { accepted: true },
    },
    {
      seq: 8,
      ts: "2026-12-25T10:00:06.000Z",
      runId: "r1",
      arch: "v1",
      type: "llm_call",
      mode: "decide",
      outerRound: 2,
      turnIndex: 1,
      request: { systemPromptChars: 100, contextMessageCount: 2, contextChars: 350, toolNames: ["plan_step", "stop_task"] },
      response: { stopReason: "toolUse", textChars: 0, thinkingChars: 0, toolCallCount: 1, toolCallNames: ["stop_task"] },
      usage: makeUsage(40, 60, undefined, 100),
      cumulativeTotalTokens: 600,
      latencyMs: 10,
    },
  ];

  const metrics = computeRunMetrics(events, [
    {
      seq: 1,
      ts: "2026-12-25T10:00:05.000Z",
      runId: "r1",
      type: "fact_recorded",
      factId: "f001",
      stepId: "s001",
      outerRound: 1,
      claim: "Header value found",
      condition: "GET /list",
      rawObservation: "line 150: X-Demo-Key=ok-123",
      untestedVariants: ["GET /status with header"],
    },
  ]);

  assert.equal(metrics.totalTokens, 600);
  assert.equal(metrics.totalInputTokens, 340);
  assert.equal(metrics.totalOutputTokens, 160);
  assert.equal(metrics.totalCacheReadTokens, 100);
  assert.equal(metrics.totalUncachedTokens, 500);
  assert.equal(metrics.decideTokens, 350);
  assert.equal(metrics.tokensBeforeFirstValidFact, 400);
  assert.equal(metrics.factSubmitAcceptRate, 0.5);
  assert.equal(metrics.factConditionCompleteRate, 1);
  assert.equal(metrics.longOutputCount, 1);
  // Prompt tokens: (40 + 100) - (100 + 0) = 40 (would be -60 if cacheRead were ignored).
  assert.equal(metrics.postLongOutputContextDeltas[0]?.deltaInputTokens, 40);
  assert.equal(metrics.postLongOutputContextDeltas[0]?.deltaContextChars, 150);
  assert.equal(metrics.totalBashCalls, 2);
  assert.equal(metrics.actionRepeatRate, 0.5);
});

test("formatBaselineSummary preserves full text up to 4000 chars and head+tail beyond", () => {
  const medium = `${"Analysis ".repeat(70)}END_PROOF=ok`;
  assert.ok(medium.length > 500 && medium.length < 4000);
  const mediumOut = formatBaselineSummary(medium);
  assert.ok(mediumOut.includes("END_PROOF=ok"));
  assert.equal(mediumOut, medium.replace(/\s+/g, " ").trim());

  const huge = `START_MARKER ${"x".repeat(4500)} TAIL_MARKER`;
  const hugeOut = formatBaselineSummary(huge, 4000);
  assert.ok(hugeOut.startsWith("START_MARKER"));
  assert.ok(hugeOut.includes("truncated"));
  assert.ok(hugeOut.endsWith("TAIL_MARKER"));
});

test("formatInspectReport renders supportingFactIds and BLOCKED tag, formatCompareReport renders Final Summaries", () => {
  const trace: TraceEvent[] = [
    {
      seq: 1,
      ts: "2026-12-25T10:00:00.000Z",
      runId: "r1",
      arch: "v1",
      type: "tool_call",
      mode: "execute",
      outerRound: 1,
      stepId: "s001",
      turnIndex: 3,
      toolCallId: "b_blk",
      toolName: "bash",
      argsSummary: "echo NOPE",
      isError: true,
      durationMs: 0,
      repeat: false,
    },
  ];
  const metrics = computeRunMetrics(trace);
  const graph = [
    {
      seq: 1,
      ts: "2026-12-25T10:00:01.000Z",
      runId: "r1",
      type: "stop" as const,
      reason: "decider_stop" as const,
      outcome: "achieved" as const,
      summary: "V1 proof=ok",
      supportingFactIds: ["f001", "f002"],
      outerRoundsCompleted: 1,
      totalTokensUsed: 0,
    },
  ];
  const inspectText = formatInspectReport("/runs/r1", trace, metrics, graph);
  assert.ok(inspectText.includes("- outcome: achieved"));
  assert.ok(inspectText.includes("- supportingFactIds: f001, f002"));
  assert.ok(inspectText.includes("BLOCKED"));

  const v1End: TraceRunEndEvent = {
    seq: 2,
    ts: "2026-12-25T10:00:02.000Z",
    runId: "r1",
    arch: "v1",
    type: "run_end",
    stopReason: "decider_stop",
    outcome: "achieved",
    summary: "V1 proof=ok",
    metrics,
  };
  const baseEnd: TraceRunEndEvent = {
    seq: 2,
    ts: "2026-12-25T10:00:02.000Z",
    runId: "r2",
    arch: "baseline",
    type: "run_end",
    stopReason: "decider_stop",
    summary: "Base proof=ok",
    metrics,
  };
  const compareText = formatCompareReport("/runs/r1", metrics, "/runs/r2", metrics, v1End, baseEnd);
  assert.ok(compareText.includes("## Final Summaries"));
  assert.ok(compareText.includes("- V1 [decider_stop (achieved)]: V1 proof=ok"));
  assert.ok(compareText.includes("- Baseline [decider_stop]: Base proof=ok"));
});

test("RunPauseController pauses cooperatively, excludes paused time from budget, and wakes on abort", async () => {
  const pause = new RunPauseController();
  const startedAtMs = Date.now();
  const budget = new DefaultBudgetTracker({ maxWallTimeSec: 10 }, startedAtMs, pause);

  pause.pause();
  assert.equal(pause.isPaused(), true);
  assert.equal(pause.isWaiting(), false);

  let resumed = false;
  const waiter = pause.waitIfPaused().then(() => {
    resumed = true;
  });

  await new Promise((r) => setTimeout(r, 30));
  assert.equal(pause.isWaiting(), true);
  assert.equal(resumed, false);

  await new Promise((r) => setTimeout(r, 60));
  const elapsedWhilePaused = budget.snapshot().elapsedMs;
  const pausedDuration = pause.getPausedDurationMs();
  assert.ok(pausedDuration >= 60, `expected pausedDuration >= 60ms, got ${pausedDuration}`);
  assert.ok(
    elapsedWhilePaused < 50,
    `expected active elapsed time to exclude pause, got ${elapsedWhilePaused}ms`,
  );

  pause.resume();
  await waiter;
  assert.equal(resumed, true);
  assert.equal(pause.isPaused(), false);
  assert.equal(pause.isWaiting(), false);

  // Abort wakes a parked waiter immediately
  pause.pause();
  const ac = new AbortController();
  let abortReleased = false;
  const abortWaiter = pause.waitIfPaused(ac.signal).then(() => {
    abortReleased = true;
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(pause.isWaiting(), true);
  assert.equal(abortReleased, false);
  ac.abort();
  await abortWaiter;
  assert.equal(abortReleased, true);

  // Invalid timeoutMs is rejected
  assert.throws(
    () =>
      validateModelProfile({
        profileId: "bad-timeout",
        mode: "builtin",
        provider: "deepseek",
        modelId: "deepseek-chat",
        timeoutMs: 0,
      }),
    /timeoutMs/,
  );
  assert.throws(
    () =>
      validateModelProfile({
        profileId: "neg-timeout",
        mode: "builtin",
        provider: "deepseek",
        modelId: "deepseek-chat",
        timeoutMs: -500,
      }),
    /timeoutMs/,
  );
});

test("RunHintChannel, graph hint projection prefix stability, and metrics/reports track operator hints", async () => {
  const ch = new RunHintChannel();
  assert.throws(() => ch.enqueue("   "), /empty/);
  assert.throws(() => ch.enqueue("x".repeat(4001)), /4000/);

  const h1 = ch.enqueue("  Focus on /v2/status  ", false);
  const h2 = ch.enqueue("Switch direction now", true);
  assert.equal(h1.hintId, "h001");
  assert.equal(h1.text, "Focus on /v2/status");
  assert.equal(h2.hintId, "h002");
  assert.equal(ch.getPendingCount(), 2);
  assert.equal(ch.hasReplanPending(), true);
  const drained = ch.drain();
  assert.equal(drained.length, 2);
  assert.equal(ch.hasPending(), false);

  const dir = await mkdtemp(join(tmpdir(), "drink-hint-unit-"));
  try {
    const store = new GraphStore(join(dir, "graph.jsonl"), "hint-run");
    await store.append({
      type: "goal_init",
      goalId: "g001",
      taskId: "t1",
      objective: "Verify service",
      target: { name: "svc", endpoints: ["http://127.0.0.1:8080"] },
    });
    await store.append({
      type: "step_planned",
      stepId: "s001",
      goalId: "g001",
      outerRound: 1,
      objective: "Check /v1",
      hypothesis: "Test baseline",
      basedOnFactIds: [],
    });
    await store.append({
      type: "step_completed",
      stepId: "s001",
      outerRound: 1,
      status: "completed",
      summary: "Checked /v1",
      factIds: [],
      attempts: [],
    });
    await store.append({
      type: "operator_hint",
      hintId: "h001",
      outerRound: 1,
      stepId: "s001",
      text: "Check /v2/status next",
      replanNow: true,
      deliveredVia: "execute_replan",
    });

    const p1 = projectGraphForDecide(
      store.getState(),
      { startedAtMs: 0, elapsedMs: 1000, outerRounds: 1, totalBashCalls: 1, totalTokens: 100, exceeded: false },
      { maxWallTimeSec: 60 },
    );
    assert.ok(p1.renderedPrompt.includes("Operator Hint [h001]"));
    assert.ok(p1.renderedPrompt.includes("Check /v2/status next"));
    assert.ok(p1.renderedPrompt.includes("latest: `h001`"));

    const prefix1 = p1.renderedPrompt.slice(0, p1.renderedPrompt.indexOf("\n# Budget"));

    // Add step s002 and verify the earlier # Graph History prefix up through h001 is byte-identical
    await store.append({
      type: "step_planned",
      stepId: "s002",
      goalId: "g001",
      outerRound: 2,
      objective: "Check /v2/status",
      hypothesis: "Follow hint",
      basedOnFactIds: [],
    });
    await store.append({
      type: "step_completed",
      stepId: "s002",
      outerRound: 2,
      status: "completed",
      summary: "Checked /v2/status",
      factIds: [],
      attempts: [],
    });
    const replayed = reduceGraph("hint-run", store.getEvents());
    assert.equal(replayed.hintOrder.length, 1);
    assert.equal(replayed.hints.h001?.afterStepId, "s001");

    const p2 = projectGraphForDecide(
      replayed,
      { startedAtMs: 0, elapsedMs: 2000, outerRounds: 2, totalBashCalls: 2, totalTokens: 200, exceeded: false },
      { maxWallTimeSec: 60 },
    );
    assert.ok(p2.renderedPrompt.startsWith(prefix1));

    const trace: TraceEvent[] = [
      {
        seq: 1,
        ts: "2026-12-26T00:00:00.000Z",
        runId: "hint-run",
        arch: "v1",
        type: "run_start",
        taskId: "t1",
        modelProfileId: "m1",
        provider: "p1",
        modelId: "mod1",
        budget: { maxWallTimeSec: 60 },
        truncationEnabled: true,
        truncationMaxLines: 120,
      },
      {
        seq: 2,
        ts: "2026-12-26T00:00:01.000Z",
        runId: "hint-run",
        arch: "v1",
        type: "operator_hint",
        hintId: "h001",
        mode: "execute",
        outerRound: 1,
        stepId: "s001",
        text: "Check /v2/status next",
        replanNow: true,
        deliveredVia: "execute_replan",
      },
    ];
    const v1Metrics = computeRunMetrics(trace, store.getEvents(), 1000);
    const baseMetrics = computeRunMetrics([trace[0]!], undefined, 1000);
    assert.equal(v1Metrics.operatorHintCount, 1);
    assert.equal(baseMetrics.operatorHintCount, 0);

    const inspectText = formatInspectReport(dir, trace, v1Metrics, store.getEvents());
    assert.ok(inspectText.includes("- operatorHints: 1"));
    assert.ok(inspectText.includes("## Operator Hints"));
    assert.ok(inspectText.includes("Check /v2/status next"));

    const compareText = formatCompareReport("v1", v1Metrics, "base", baseMetrics);
    assert.ok(compareText.includes("operatorHints"));
    assert.ok(compareText.includes("Note on operatorHints:"));

    await store.append({
      type: "fact_recorded",
      factId: "f001",
      stepId: "s002",
      outerRound: 2,
      claim: "Endpoint /v2/status responded 200 OK",
      condition: "GET /v2/status without auth",
      rawObservation: "HTTP/1.1 200 OK ok",
      untestedVariants: ["POST /v2/status"],
      evidenceRefs: ["/workspace/.tool_outputs/0001_a.log"],
    });
    await store.append({
      type: "stop",
      reason: "decider_stop",
      outcome: "achieved",
      summary: "Verified /v2/status successfully",
      supportingFactIds: ["f001"],
      outerRoundsCompleted: 2,
      totalTokensUsed: 500,
    });
    const fullState = reduceGraph("hint-run", store.getEvents());
    const reportMd = buildStructuredMarkdownReport({
      runId: "hint-run",
      arch: "v1",
      status: "achieved",
      objective: "Verify service",
      target: { name: "svc", endpoints: ["http://127.0.0.1:8080"], notes: "demo note" },
      sandboxImage: "drink-kali-slim:latest",
      modelLabel: "p1/mod1",
      summary: "Verified /v2/status successfully",
      stopReason: "decider_stop",
      outcome: "achieved",
      supportingFactIds: ["f001"],
      metrics: v1Metrics,
      graphState: fullState,
      traceEvents: trace,
    });
    assert.ok(reportMd.includes("# Drink 运行报告：hint-run"));
    assert.ok(reportMd.includes("## 1. 任务目标与环境"));
    assert.ok(reportMd.includes("## 2. 最终结论与支撑证据"));
    assert.ok(reportMd.includes("## 3. 已验证事实清单（FGS Facts）"));
    assert.ok(reportMd.includes("[f001] Endpoint /v2/status responded 200 OK"));
    assert.ok(reportMd.includes("## 4. 探索步骤回顾（Steps）"));
    assert.ok(reportMd.includes("## 5. 关键执行时间线（Bash Actions）"));
    assert.ok(reportMd.includes("## 6. 人工介入记录（Operator Hints）"));
    assert.ok(reportMd.includes("Check /v2/status next"));

    const liveSidecar = buildSidecarContextMarkdown(
      {
        runId: "hint-run",
        arch: "v1",
        status: "running",
        metrics: v1Metrics,
        graphState: fullState,
        traceEvents: trace,
        liveProgress: {
          isRunning: true,
          isPaused: false,
          currentPhase: "Execute · s002 t=2",
          elapsedSec: 12,
          maxWallTimeSec: 60,
          currentStepId: "s002",
          currentStepBashCalls: 2,
          stepBashBudget: 15,
          pendingHints: [{ hintId: "h002", text: "Wait check header", replanNow: false }],
        },
      },
      300,
    );
    assert.ok(liveSidecar.includes("## 实时运行状态"));
    assert.ok(liveSidecar.includes("[context truncated for brevity]"));
    assert.ok(liveSidecar.length <= 360);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("maxWallTimeSec=0 unlimited, RunBudgetController extension, and segmented resumed wallTimeMs", () => {
  // normalizeTaskConfig accepts 0 and rejects negative maxWallTimeSec
  const unlimitedTask = normalizeTaskConfig({
    taskId: "unlim",
    objective: "Run without wall cap",
    target: { name: "svc", endpoints: ["http://127.0.0.1:8080"] },
    sandbox: { image: "fake" },
    budget: { maxWallTimeSec: 0 },
  });
  assert.equal(unlimitedTask.budget.maxWallTimeSec, 0);
  assert.throws(
    () =>
      normalizeTaskConfig({
        taskId: "neg",
        objective: "Bad wall cap",
        target: { name: "svc", endpoints: ["http://127.0.0.1:8080"] },
        sandbox: { image: "fake" },
        budget: { maxWallTimeSec: -5 },
      }),
    /maxWallTimeSec/,
  );

  const ctrl = new RunBudgetController(false);
  const now = Date.now();
  const tracker = new DefaultBudgetTracker(
    { maxWallTimeSec: 10 },
    { startedAtMs: now - 12_000, controller: ctrl, priorActiveElapsedMs: 5_000 },
  );
  assert.equal(tracker.isWallTimeExceeded(now), true);
  assert.equal(tracker.getEffectiveMaxWallTimeSec(), 10);

  ctrl.extendWallTime(20);
  assert.equal(tracker.getEffectiveMaxWallTimeSec(), 30);
  assert.equal(tracker.isWallTimeExceeded(now), false);

  ctrl.setUnlimitedWallTime();
  assert.equal(tracker.getEffectiveMaxWallTimeSec(), undefined);
  assert.equal(tracker.isWallTimeExceeded(now), false);

  // Segmented wallTimeMs excludes idle downtime between run_end and run_resumed
  const segTrace: TraceEvent[] = [
    {
      seq: 1,
      ts: "2026-12-26T00:00:00.000Z",
      runId: "seg-1",
      arch: "v1",
      type: "run_start",
      taskId: "t1",
      modelProfileId: "m1",
      provider: "p1",
      modelId: "mod1",
      budget: { maxWallTimeSec: 5 },
      truncationEnabled: true,
      truncationMaxLines: 120,
    },
    {
      seq: 2,
      ts: "2026-12-26T00:00:05.000Z",
      runId: "seg-1",
      arch: "v1",
      type: "run_end",
      stopReason: "budget_exceeded",
      summary: "timeout",
      metrics: computeRunMetrics([]),
    },
    // 10-minute idle gap
    {
      seq: 3,
      ts: "2026-12-26T00:10:05.000Z",
      runId: "seg-1",
      arch: "v1",
      type: "run_resumed",
      addedWallTimeSec: 60,
      unlimited: false,
    },
    {
      seq: 4,
      ts: "2026-12-26T00:10:12.000Z",
      runId: "seg-1",
      arch: "v1",
      type: "run_end",
      stopReason: "decider_stop",
      outcome: "achieved",
      summary: "done",
      metrics: computeRunMetrics([]),
    },
  ];
  const m = computeRunMetrics(segTrace);
  assert.equal(m.wallTimeMs, 12_000);
});

test("TraceCollector.recordToolExecutionEnd stores optional argsDetail only when truncated or multiline", async () => {
  const dir = await mkdtemp(join(tmpdir(), "drink-trace-detail-"));
  try {
    const tracePath = join(dir, "trace.jsonl");
    const collector = new TraceCollector(tracePath, "detail-run", "v1");
    const ctx = { mode: "execute" as const, outerRound: 1, stepId: "s001", turnIndex: 1 };

    // 1. Short single-line bash command -> argsDetail omitted
    await collector.recordToolExecutionEnd(
      ctx,
      { toolCallId: "tc1", toolName: "bash", result: {}, isError: false, durationMs: 5 },
      { command: "echo hello" },
    );

    // 2. Long multiline bash command -> argsSummary capped at 120, argsDetail preserves full text & newlines
    const longCmd = "echo line1\n" + "echo " + "a".repeat(160) + "\necho line3";
    await collector.recordToolExecutionEnd(
      ctx,
      { toolCallId: "tc2", toolName: "bash", result: {}, isError: false, durationMs: 10 },
      { command: longCmd },
    );

    // 3. Long structured tool call (plan_step) -> argsDetail is pretty-printed JSON
    const planArgs = {
      objective: "Inspect target service behavior in detail " + "x".repeat(100),
      hypothesis: "Endpoint exposes status metadata",
      basedOnFactIds: ["f001"],
    };
    await collector.recordToolExecutionEnd(
      { mode: "decide", outerRound: 2, turnIndex: 1 },
      { toolCallId: "tc3", toolName: "plan_step", result: {}, isError: false, durationMs: 2 },
      planArgs,
    );

    // 4. Huge bash command (> 16,384 chars) -> argsDetail capped cleanly with truncation suffix
    const hugeCmd = "echo " + "z".repeat(17_000);
    await collector.recordToolExecutionEnd(
      ctx,
      { toolCallId: "tc4", toolName: "bash", result: {}, isError: false, durationMs: 3 },
      { command: hugeCmd },
    );

    const events = await readTraceEvents(tracePath);
    assert.equal(events.length, 4);

    const e1 = events[0]!;
    assert.equal(e1.type, "tool_call");
    assert.equal(e1.argsSummary, "echo hello");
    assert.equal("argsDetail" in e1, false);

    const e2 = events[1]!;
    assert.equal(e2.type, "tool_call");
    assert.ok(e2.argsSummary.length <= 120);
    assert.ok(e2.argsSummary.endsWith("..."));
    assert.equal(e2.argsDetail, longCmd);
    assert.ok(e2.argsDetail.includes("\n"));

    const e3 = events[2]!;
    assert.equal(e3.type, "tool_call");
    assert.ok(e3.argsSummary.length <= 120);
    assert.ok(e3.argsSummary.endsWith("..."));
    assert.equal(e3.argsDetail, JSON.stringify(planArgs, null, 2));

    const e4 = events[3]!;
    assert.equal(e4.type, "tool_call");
    assert.ok(e4.argsDetail);
    assert.ok(e4.argsDetail.includes("... [truncated "));
    assert.ok(e4.argsDetail.length < hugeCmd.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveCapabilitiesConfig merges DEFAULT -> project -> task and validates fields", () => {
  const defaults = resolveCapabilitiesConfig();
  assert.equal(hasAnyCapabilityEnabled(defaults), false);
  assert.equal(defaults.kb.dir, "knowledge");
  assert.equal(defaults.skills.dir, "skills");
  assert.equal(defaults.webFetch.allowPrivateHosts, false);
  assert.equal(defaults.webSearch.provider, "bing_rss");

  const merged = resolveCapabilitiesConfig(
    { kb: { enabled: false }, webSearch: { enabled: true, maxResults: 3 } },
    {
      kb: { enabled: true, dir: "custom-kb", maxResults: 8 },
      skills: { enabled: true, allowed: ["alpha"] },
      webSearch: { provider: "github_code", maxResults: 10 },
    },
  );
  assert.equal(hasAnyCapabilityEnabled(merged), true);
  assert.equal(merged.kb.enabled, false);
  assert.equal(merged.kb.dir, "custom-kb");
  assert.equal(merged.kb.maxResults, 8);
  assert.equal(merged.skills.enabled, true);
  assert.deepEqual(merged.skills.allowed, ["alpha"]);
  assert.equal(merged.webSearch.enabled, true);
  assert.equal(merged.webSearch.provider, "github_code");
  assert.equal(merged.webSearch.maxResults, 3);

  assert.throws(
    () => validateCapabilitiesConfig({ webSearch: { provider: "unknown_engine" } }),
    /provider/,
  );
  assert.throws(
    () => validateCapabilitiesConfig({ webFetch: { timeoutSec: 0 } }),
    /timeoutSec/,
  );
});

test("Local KB supports bilingual BM25 search, bounded reads, CRUD, and path traversal guards", async () => {
  const kbDir = await mkdtemp(join(tmpdir(), "drink-kb-unit-"));
  try {
    await writeKbDocument(
      kbDir,
      "guides/http-notes.md",
      [
        "# HTTP Notes",
        "",
        "## Status Codes",
        "Unauthenticated requests to /api/config return 403.",
        "",
        "## 中文接口诊断",
        "排查服务接口超时与长输出时，先落盘再按行号切片读取。",
      ].join("\n"),
    );
    await writeKbDocument(
      kbDir,
      "guides/other.txt",
      "General notes about container resource limits and memory.",
    );

    const docs = await listKbDocuments(kbDir);
    assert.equal(docs.length, 2);
    assert.equal(docs[0]?.relPath, "guides/http-notes.md");

    const enHits = await searchKb(kbDir, "/api/config 403", 5);
    assert.ok(enHits.length >= 1);
    assert.equal(enHits[0]?.relPath, "guides/http-notes.md");
    assert.equal(enHits[0]?.heading, "Status Codes");

    const zhHits = await searchKb(kbDir, "接口超时 切片读取", 5);
    assert.ok(zhHits.length >= 1);
    assert.equal(zhHits[0]?.relPath, "guides/http-notes.md");
    assert.equal(zhHits[0]?.heading, "中文接口诊断");

    const slice = await readKbDocument(kbDir, "guides/http-notes.md", 3, 4);
    assert.equal(slice.startLine, 3);
    assert.equal(slice.endLine, 4);
    assert.ok(slice.content.includes("Status Codes"));
    assert.ok(slice.content.includes("403"));

    await assert.rejects(() => readKbDocument(kbDir, "../escape.md"), /Invalid|relative|escapes/i);
    await assert.rejects(() => writeKbDocument(kbDir, "bad.exe", "nope"), /Unsupported/);

    await deleteKbDocument(kbDir, "guides/other.txt");
    assert.equal((await listKbDocuments(kbDir)).length, 1);
  } finally {
    await rm(kbDir, { recursive: true, force: true });
  }
});

test("Local Skills supports frontmatter discovery, allowlist filtering, bundled files, and traversal guards", async () => {
  const skillsDir = await mkdtemp(join(tmpdir(), "drink-skills-unit-"));
  try {
    await saveSkillDocument(
      skillsDir,
      "triage-flow",
      [
        "---",
        "name: triage-flow",
        "description: Systematic hypothesis-driven triage guide",
        "---",
        "",
        "# Triage Flow",
        "1. Record baseline headers.",
      ].join("\n"),
    );
    await saveSkillDocument(
      skillsDir,
      "extra-skill",
      "---\nname: extra-skill\ndescription: Secondary workflow\n---\n\n# Extra\n",
    );
    const refDir = join(skillsDir, "triage-flow", "references");
    const { mkdir: fsMkdir, writeFile: fsWriteFile } = await import("node:fs/promises");
    await fsMkdir(refDir, { recursive: true });
    await fsWriteFile(join(refDir, "checklist.md"), "# Checklist\n- Verify status code\n", "utf8");

    const allSkills = await listSkills(skillsDir);
    assert.equal(allSkills.length, 2);
    const triage = allSkills.find((s) => s.name === "triage-flow");
    assert.ok(triage);
    assert.equal(triage.description, "Systematic hypothesis-driven triage guide");
    assert.deepEqual(triage.resourceFiles, ["references/checklist.md"]);

    const filtered = await listSkills(skillsDir, ["triage-flow"]);
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]?.name, "triage-flow");

    const mainRead = await readSkill(skillsDir, "triage-flow", { allowed: ["triage-flow"] });
    assert.ok(mainRead.content.includes("Record baseline headers."));

    const refRead = await readSkill(skillsDir, "triage-flow", { file: "references/checklist.md" });
    assert.ok(refRead.content.includes("Verify status code"));

    await assert.rejects(
      () => readSkill(skillsDir, "extra-skill", { allowed: ["triage-flow"] }),
      /allowlist/,
    );
    await assert.rejects(
      () => readSkill(skillsDir, "triage-flow", { file: "../extra-skill/SKILL.md" }),
      /Invalid/,
    );

    await deleteSkill(skillsDir, "extra-skill");
    assert.equal((await listSkills(skillsDir)).length, 1);
  } finally {
    await rm(skillsDir, { recursive: true, force: true });
  }
});

test("WebFetch SSRF guards, htmlToReadableText, and WebSearch provider parsers work offline via mocks", async () => {
  const cleaned = htmlToReadableText(
    "<html><head><style>body{color:red}</style><script>alert(1)</script></head><body><h1>Docs</h1><p>Hello &amp; welcome</p><li>Item 1</li></body></html>",
  );
  assert.ok(cleaned.includes("# Docs"));
  assert.ok(cleaned.includes("Hello & welcome"));
  assert.ok(cleaned.includes("- Item 1"));
  assert.ok(!cleaned.includes("alert(1)"));
  assert.ok(!cleaned.includes("color:red"));

  const baseFetchCfg = resolveCapabilitiesConfig({ webFetch: { enabled: true } }).webFetch;
  const publicDns = async () => ["93.184.216.34"];
  const privateDns = async () => ["127.0.0.1"];

  await assert.rejects(
    () => fetchWebPage("http://localhost:8080/secret", baseFetchCfg, { dnsLookup: publicDns }),
    /Private\/loopback/,
  );
  await assert.rejects(
    () => fetchWebPage("http://10.0.0.1/internal", baseFetchCfg, { dnsLookup: publicDns }),
    /Private\/loopback/,
  );
  await assert.rejects(
    () => fetchWebPage("https://evil.example/a", baseFetchCfg, { dnsLookup: privateDns }),
    /SSRF guard/,
  );

  // Redirect to 127.0.0.1 must be blocked on hop 2
  const redirectFetch: typeof fetch = async () =>
    new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } });
  await assert.rejects(
    () =>
      fetchWebPage("https://docs.example.com/start", baseFetchCfg, {
        dnsLookup: publicDns,
        fetchImpl: redirectFetch,
      }),
    /Private\/loopback/,
  );

  // allowDomains / denyDomains checks
  const domainCfg = { ...baseFetchCfg, allowDomains: ["example.com"], denyDomains: ["blocked.example.com"] };
  await assert.rejects(
    () => fetchWebPage("https://other.org/", domainCfg, { dnsLookup: publicDns }),
    /allowDomains/,
  );
  await assert.rejects(
    () => fetchWebPage("https://blocked.example.com/", domainCfg, { dnsLookup: publicDns }),
    /denyDomains/,
  );

  const okFetch: typeof fetch = async () =>
    new Response("<h1>Reference</h1><p>Useful content.</p>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const page = await fetchWebPage("https://docs.example.com/guide", domainCfg, {
    dnsLookup: publicDns,
    fetchImpl: okFetch,
  });
  assert.equal(page.status, 200);
  assert.ok(page.text.includes("# Reference"));
  assert.ok(page.text.includes("Useful content."));

  // Search provider parsers
  const wsBase = resolveCapabilitiesConfig({ webSearch: { enabled: true } }).webSearch;
  const bingRes = await searchWeb("test", { ...wsBase, provider: "bing_rss" }, {
    fetchImpl: async () =>
      new Response(
        `<rss><channel><item><title>Bing Hit</title><link>https://example.com/1</link><description>First &amp; best</description></item></channel></rss>`,
        { status: 200, headers: { "content-type": "application/rss+xml" } },
      ),
  });
  assert.equal(bingRes.hits.length, 1);
  assert.equal(bingRes.hits[0]?.title, "Bing Hit");
  assert.equal(bingRes.hits[0]?.snippet, "First & best");

  const ghRes = await searchWeb("drink", { ...wsBase, provider: "github_code" }, {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          items: [{ full_name: "org/repo", html_url: "https://github.com/org/repo", description: "Repo desc", stargazers_count: 42 }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(ghRes.hits.length, 1);
  assert.ok(ghRes.hits[0]?.title.includes("org/repo"));
  assert.equal(ghRes.hits[0]?.url, "https://github.com/org/repo");

  const customRes = await searchWeb(
    "query text",
    { ...wsBase, provider: "custom_json", customEndpoint: "https://search.example/api?q={query}" },
    {
      fetchImpl: async (url) => {
        assert.ok(String(url).includes("query%20text"));
        return new Response(
          JSON.stringify({ results: [{ title: "Custom Hit", url: "https://example.com/c", snippet: "Custom desc" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      },
    },
  );
  assert.equal(customRes.hits.length, 1);
  assert.equal(customRes.hits[0]?.title, "Custom Hit");
});

test("projectGraphForDecide omits capabilities when empty and keeps static prefix stability when populated", async () => {
  const dir = await mkdtemp(join(tmpdir(), "drink-proj-cap-"));
  try {
    const store = new GraphStore(join(dir, "graph.jsonl"), "proj-cap-run");
    await store.append({
      type: "goal_init",
      goalId: "g001",
      taskId: "t1",
      objective: "Evaluate service",
      target: { name: "svc", endpoints: ["http://127.0.0.1:8080"] },
    });
    const budget = { startedAtMs: 0, elapsedMs: 1000, outerRounds: 1, totalBashCalls: 0, totalTokens: 0, exceeded: false };

    const plain = projectGraphForDecide(store.getState(), budget, { maxWallTimeSec: 60 });
    assert.ok(!plain.renderedPrompt.includes("# Available Capabilities"));

    const capLines = [
      "- executeTools: kb_search, kb_read, read_skill",
      "- skillsCatalog:",
      "  - triage-flow: Systematic triage guide",
    ];
    const p1 = projectGraphForDecide(store.getState(), budget, { maxWallTimeSec: 60 }, capLines);
    assert.ok(p1.renderedPrompt.includes("# Available Capabilities"));
    assert.ok(
      p1.renderedPrompt.indexOf("# Available Capabilities") < p1.renderedPrompt.indexOf("# Graph History"),
    );
    const prefix1 = p1.renderedPrompt.slice(0, p1.renderedPrompt.indexOf("\n# Budget"));

    await store.append({
      type: "step_planned",
      stepId: "s001",
      goalId: "g001",
      outerRound: 1,
      objective: "Step 1",
      hypothesis: "Hyp 1",
      basedOnFactIds: [],
    });
    const p2 = projectGraphForDecide(
      store.getState(),
      { ...budget, elapsedMs: 5000, outerRounds: 2 },
      { maxWallTimeSec: 60 },
      capLines,
    );
    assert.ok(p2.renderedPrompt.startsWith(prefix1));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildSidecarContextMarkdown preserves all Facts and Hints while trimming Bash timeline, and hint formatter requests faithful minimal control check", async () => {
  const dir = await mkdtemp(join(tmpdir(), "drink-sidecar-prio-"));
  try {
    const store = new GraphStore(join(dir, "graph.jsonl"), "prio-run");
    await store.append({
      type: "goal_init",
      goalId: "g001",
      taskId: "t-prio",
      objective: "Evaluate service thoroughly",
      target: { name: "svc", endpoints: ["http://127.0.0.1:8080"] },
    });

    for (let i = 1; i <= 8; i += 1) {
      const sid = `s00${i}`;
      const fid = `f00${i}`;
      await store.append({
        type: "step_planned",
        stepId: sid,
        goalId: "g001",
        outerRound: i,
        objective: `Inspect surface ${i} and collect evidence`,
        hypothesis: `Hypothesis ${i}`,
        basedOnFactIds: i > 1 ? [`f00${i - 1}`] : [],
      });
      await store.append({
        type: "fact_recorded",
        factId: fid,
        stepId: sid,
        outerRound: i,
        claim: `Confirmed observation ${i} for endpoint /v${i}`,
        condition: `GET /v${i} unauthenticated`,
        rawObservation: `HTTP/1.1 200 OK MARKER_${i}`,
        untestedVariants: [`POST /v${i}`],
      });
      await store.append({
        type: "step_completed",
        stepId: sid,
        outerRound: i,
        status: "completed",
        summary: `Step ${i} finished cleanly`,
        factIds: [fid],
        attempts: [],
      });
    }

    const trace: TraceEvent[] = [];
    for (let i = 1; i <= 120; i += 1) {
      trace.push({
        seq: i,
        ts: "2026-12-26T00:00:00.000Z",
        runId: "prio-run",
        arch: "v1",
        type: "tool_call",
        mode: "execute",
        outerRound: Math.min(8, Math.ceil(i / 15)),
        stepId: `s00${Math.min(8, Math.ceil(i / 15))}`,
        turnIndex: ((i - 1) % 15) + 1,
        toolCallId: `tc-${i}`,
        toolName: "bash",
        argsSummary: `curl -sS http://127.0.0.1:8080/probe/${i}?pad=${"x".repeat(40)}`,
        isError: false,
        durationMs: 25,
        repeat: false,
        exitCode: 0,
      });
    }
    trace.push(
      {
        seq: 121,
        ts: "2026-12-26T00:01:00.000Z",
        runId: "prio-run",
        arch: "v1",
        type: "operator_hint",
        hintId: "h001",
        mode: "execute",
        outerRound: 3,
        stepId: "s003",
        text: "HINT_ALPHA_EXACT_TEXT",
        replanNow: false,
        deliveredVia: "execute_steering",
      },
      {
        seq: 122,
        ts: "2026-12-26T00:02:00.000Z",
        runId: "prio-run",
        arch: "v1",
        type: "operator_hint",
        hintId: "h002",
        mode: "execute",
        outerRound: 7,
        stepId: "s007",
        text: "HINT_BETA_EXACT_TEXT",
        replanNow: true,
        deliveredVia: "execute_replan",
      },
    );

    const ctx = buildSidecarContextMarkdown(
      {
        runId: "prio-run",
        arch: "v1",
        status: "achieved",
        stopReason: "decider_stop",
        outcome: "achieved",
        summary: "Done",
        graphState: reduceGraph("prio-run", store.getEvents()),
        traceEvents: trace,
        metrics: computeRunMetrics(trace, store.getEvents(), 120_000),
      },
      6000,
    );

    assert.ok(ctx.length <= 6000, `expected <= 6000 chars, got ${ctx.length}`);
    for (let i = 1; i <= 8; i += 1) {
      assert.ok(ctx.includes(`[f00${i}]`), `missing Fact f00${i}`);
      assert.ok(ctx.includes(`MARKER_${i}`), `missing MARKER_${i}`);
    }
    assert.ok(ctx.includes("HINT_ALPHA_EXACT_TEXT"));
    assert.ok(ctx.includes("HINT_BETA_EXACT_TEXT"));
    assert.ok(ctx.includes("已省略中间"), "expected middle bash timeline trimming marker");

    const sampleHint = {
      hintId: "h001",
      text: "Try reference check first",
      replanNow: false,
      createdAt: "2026-12-26T00:00:00.000Z",
    };
    const execMsg = formatOperatorHintMessage(sampleHint, "execute");
    const baseMsg = formatOperatorHintMessage(sampleHint, "baseline");
    assert.ok(execMsg.includes("faithful minimal control check"));
    assert.ok(baseMsg.includes("faithful minimal control check"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});




