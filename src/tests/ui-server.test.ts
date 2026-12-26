import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startUiServer } from "../ui/server.js";

async function writeJsonl(path: string, lines: Array<Record<string, unknown> | string>): Promise<void> {
  const text =
    lines.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n") + "\n";
  await writeFile(path, text, "utf8");
}

test("UI server serves offline HTML with valid JS, lists/inspects live & done runs, guards spilled outputs, and hides secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-test-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  const secretKeyValue = "SUPER_SECRET_SHOULD_NEVER_LEAK_999";
  process.env.DRINK_UI_TEST_KEY = secretKeyValue;

  try {
    // 1. Seed configs
    await writeFile(
      join(configsDir, "task.local.json"),
      JSON.stringify({
        taskId: "demo-task",
        objective: "Verify endpoint status",
        target: { name: "local-demo", endpoints: ["http://127.0.0.1:8080"] },
        sandbox: { image: "drink-smoke-alpine:test" },
        budget: { maxWallTimeSec: 600, stepBashBudget: 10 },
      }),
      "utf8",
    );
    await writeFile(
      join(configsDir, "model.local.json"),
      JSON.stringify({
        profileId: "test-profile",
        mode: "custom",
        provider: "local-gw",
        modelId: "demo-model",
        api: "openai-completions",
        baseUrl: "http://127.0.0.1:9000/v1",
        apiKeyEnv: "DRINK_UI_TEST_KEY",
        contextWindow: 64000,
        maxTokens: 2048,
      }),
      "utf8",
    );

    // 2. Completed V1 run with spilled output
    const doneV1Dir = join(runsDir, "done-v1");
    await mkdir(join(doneV1Dir, "workspace", ".tool_outputs"), { recursive: true });
    await writeFile(
      join(doneV1Dir, "workspace", ".tool_outputs", "0001_tc1.log"),
      "LINE1=alpha\nLINE2=beta\n",
      "utf8",
    );
    await writeJsonl(join(doneV1Dir, "graph.jsonl"), [
      {
        seq: 1,
        ts: "2026-12-26T00:00:00.000Z",
        runId: "done-v1",
        type: "goal_init",
        goalId: "g001",
        taskId: "demo-task",
        objective: "Verify endpoint status",
        target: { name: "local-demo", endpoints: ["http://127.0.0.1:8080"] },
      },
      {
        seq: 2,
        ts: "2026-12-26T00:00:01.000Z",
        runId: "done-v1",
        type: "step_planned",
        stepId: "s001",
        goalId: "g001",
        outerRound: 1,
        objective: "Check /health",
        hypothesis: "Confirm service response",
        basedOnFactIds: [],
      },
      {
        seq: 3,
        ts: "2026-12-26T00:00:02.000Z",
        runId: "done-v1",
        type: "fact_recorded",
        factId: "f001",
        stepId: "s001",
        outerRound: 1,
        claim: "GET /health returned 200 OK",
        condition: "GET /health without auth",
        rawObservation: "HTTP/1.1 200 OK {\"status\":\"ok\"}",
        untestedVariants: ["POST /health", "GET /health with header"],
        evidenceRefs: ["/workspace/.tool_outputs/0001_tc1.log"],
      },
      {
        seq: 4,
        ts: "2026-12-26T00:00:02.500Z",
        runId: "done-v1",
        type: "step_completed",
        stepId: "s001",
        outerRound: 1,
        status: "completed",
        summary: "Checked /health",
        factIds: ["f001"],
        attempts: [
          {
            toolCallId: "tc1",
            actionSignature: "bash:1234",
            commandPreview: "curl -i http://127.0.0.1:8080/health",
            exitCode: 0,
            timedOut: false,
            durationMs: 120,
            outputRef: "/workspace/.tool_outputs/0001_tc1.log",
            repeat: false,
          },
        ],
      },
      {
        seq: 5,
        ts: "2026-12-26T00:00:03.000Z",
        runId: "done-v1",
        type: "stop",
        reason: "decider_stop",
        outcome: "achieved",
        summary: "Confirmed status ok",
        supportingFactIds: ["f001"],
        outerRoundsCompleted: 1,
        totalTokensUsed: 300,
      },
    ]);
    await writeJsonl(join(doneV1Dir, "trace.jsonl"), [
      {
        seq: 1,
        ts: "2026-12-26T00:00:00.000Z",
        runId: "done-v1",
        arch: "v1",
        type: "run_start",
        taskId: "demo-task",
        modelProfileId: "test-profile",
        provider: "local-gw",
        modelId: "demo-model",
        budget: { maxWallTimeSec: 600, stepBashBudget: 10 },
        truncationEnabled: true,
        truncationMaxLines: 120,
      },
      {
        seq: 2,
        ts: "2026-12-26T00:00:02.000Z",
        runId: "done-v1",
        arch: "v1",
        type: "tool_call",
        mode: "execute",
        outerRound: 1,
        stepId: "s001",
        turnIndex: 1,
        toolCallId: "tc1",
        toolName: "bash",
        argsSummary: "curl -i http://127.0.0.1:8080/health",
        isError: false,
        durationMs: 120,
        repeat: false,
        exitCode: 0,
        truncation: {
          truncated: true,
          rawLines: 200,
          rawBytes: 4000,
          keptLines: 100,
          outputRef: "/workspace/.tool_outputs/0001_tc1.log",
        },
      },
      {
        seq: 3,
        ts: "2026-12-26T00:00:03.000Z",
        runId: "done-v1",
        arch: "v1",
        type: "run_end",
        stopReason: "decider_stop",
        outcome: "achieved",
        summary: "Confirmed status ok",
        metrics: {
          totalLlmCalls: 2,
          decideLlmCalls: 1,
          executeLlmCalls: 1,
          baselineLlmCalls: 0,
          totalTokens: 300,
          totalInputTokens: 200,
          totalCacheReadTokens: 0,
          totalOutputTokens: 100,
          totalUncachedTokens: 300,
          decideTokens: 100,
          executeTokens: 200,
          baselineTokens: 0,
          decideTokenRatio: 0.33,
          totalCostUsd: 0,
          tokensBeforeFirstValidFact: 200,
          submitFactAttempts: 1,
          submitFactAccepted: 1,
          factSubmitAcceptRate: 1,
          factConditionCompleteRate: 1,
          longOutputCount: 1,
          postLongOutputContextDeltas: [],
          totalBashCalls: 1,
          repeatBashCalls: 0,
          actionRepeatRate: 0,
          wallTimeMs: 3000,
        },
      },
    ]);

    // 3. Completed Baseline run
    const doneBaseDir = join(runsDir, "done-base");
    await mkdir(doneBaseDir, { recursive: true });
    await writeJsonl(join(doneBaseDir, "trace.jsonl"), [
      {
        seq: 1,
        ts: "2026-12-26T00:01:00.000Z",
        runId: "done-base",
        arch: "baseline",
        type: "run_start",
        taskId: "demo-task",
        modelProfileId: "test-profile",
        provider: "local-gw",
        modelId: "demo-model",
        budget: { maxWallTimeSec: 600 },
        truncationEnabled: true,
        truncationMaxLines: 120,
      },
      {
        seq: 2,
        ts: "2026-12-26T00:01:05.000Z",
        runId: "done-base",
        arch: "baseline",
        type: "run_end",
        stopReason: "decider_stop",
        summary: "Baseline finished.",
        metrics: {
          totalLlmCalls: 1,
          decideLlmCalls: 0,
          executeLlmCalls: 0,
          baselineLlmCalls: 1,
          totalTokens: 120,
          totalInputTokens: 100,
          totalCacheReadTokens: 0,
          totalOutputTokens: 20,
          totalUncachedTokens: 120,
          decideTokens: 0,
          executeTokens: 0,
          baselineTokens: 120,
          decideTokenRatio: 0,
          totalCostUsd: 0,
          tokensBeforeFirstValidFact: null,
          submitFactAttempts: 0,
          submitFactAccepted: 0,
          factSubmitAcceptRate: null,
          factConditionCompleteRate: null,
          longOutputCount: 0,
          postLongOutputContextDeltas: [],
          totalBashCalls: 0,
          repeatBashCalls: 0,
          actionRepeatRate: null,
          wallTimeMs: 5000,
        },
      },
    ]);

    // 4. Actively running CLI V1 run with a truncated trailing JSON line
    const liveDir = join(runsDir, "live-v1");
    await mkdir(liveDir, { recursive: true });
    const nowIso = new Date().toISOString();
    await writeJsonl(join(liveDir, "graph.jsonl"), [
      {
        seq: 1,
        ts: nowIso,
        runId: "live-v1",
        type: "goal_init",
        goalId: "g001",
        taskId: "demo-task",
        objective: "Check live target",
        target: { name: "local-demo", endpoints: ["http://127.0.0.1:8080"] },
      },
      {
        seq: 2,
        ts: nowIso,
        runId: "live-v1",
        type: "step_planned",
        stepId: "s001",
        goalId: "g001",
        outerRound: 1,
        objective: "Probe status",
        hypothesis: "Initial check",
        basedOnFactIds: [],
      },
    ]);
    await writeJsonl(join(liveDir, "trace.jsonl"), [
      {
        seq: 1,
        ts: nowIso,
        runId: "live-v1",
        arch: "v1",
        type: "run_start",
        taskId: "demo-task",
        modelProfileId: "test-profile",
        provider: "local-gw",
        modelId: "demo-model",
        budget: { maxWallTimeSec: 900, stepBashBudget: 15 },
        truncationEnabled: true,
        truncationMaxLines: 120,
      },
      {
        seq: 2,
        ts: nowIso,
        runId: "live-v1",
        arch: "v1",
        type: "tool_call",
        mode: "execute",
        outerRound: 1,
        stepId: "s001",
        turnIndex: 2,
        toolCallId: "tc-live-1",
        toolName: "bash",
        argsSummary: "echo ok",
        isError: false,
        durationMs: 20,
        repeat: false,
        exitCode: 0,
      },
      '{"seq":3,"ts":"2026-12-26T00:00:00Z","broken_trailing_line',
    ]);

    const handle = await startUiServer({ host: "127.0.0.1", port: 0, runsDir, configsDir });
    try {
      // Test GET / HTML offline-readiness & inline JS syntax validity
      const htmlRes = await fetch(handle.url + "/");
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes("Drink Console"));
      assert.ok(!html.includes("fonts.googleapis"));
      assert.ok(!html.includes("cdn.jsdelivr"));
      assert.ok(!html.includes("unpkg.com"));
      const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
      assert.ok(scriptMatch && scriptMatch[1], "expected inline <script> block");
      // Compile-check browser JS syntax (throws SyntaxError if broken)
      new Function(scriptMatch[1]);

      // Test GET /api/runs
      const runsRes = await fetch(handle.url + "/api/runs");
      assert.equal(runsRes.status, 200);
      const runsJson = (await runsRes.json()) as { runs: Array<Record<string, unknown>> };
      assert.equal(runsJson.runs.length, 3);
      assert.equal(runsJson.runs[0]?.runId, "live-v1");
      assert.equal(runsJson.runs[0]?.status, "running");
      assert.equal(runsJson.runs[0]?.isRunning, true);

      // Test live run detail
      const liveDetailRes = await fetch(handle.url + "/api/runs/live-v1");
      assert.equal(liveDetailRes.status, 200);
      const liveDetail = (await liveDetailRes.json()) as {
        status: string;
        traceEvents: unknown[];
        liveProgress: {
          isRunning: boolean;
          isManagedByUi: boolean;
          currentPhase: string;
          currentStepId: string;
          currentStepBashCalls: number;
          stepBashBudget: number;
        };
      };
      assert.equal(liveDetail.status, "running");
      assert.equal(liveDetail.traceEvents.length, 2); // partial trailing line ignored cleanly
      assert.equal(liveDetail.liveProgress.isRunning, true);
      assert.equal(liveDetail.liveProgress.isManagedByUi, false);
      assert.equal(liveDetail.liveProgress.currentStepId, "s001");
      assert.equal(liveDetail.liveProgress.currentStepBashCalls, 1);
      assert.equal(liveDetail.liveProgress.stepBashBudget, 15);
      assert.ok(liveDetail.liveProgress.currentPhase.includes("Execute"));

      // Test completed V1 detail
      const doneV1Res = await fetch(handle.url + "/api/runs/done-v1");
      assert.equal(doneV1Res.status, 200);
      const doneV1 = (await doneV1Res.json()) as {
        status: string;
        graphState: { stop: { supportingFactIds: string[] } };
      };
      assert.equal(doneV1.status, "achieved");
      assert.deepEqual(doneV1.graphState.stop.supportingFactIds, ["f001"]);

      // Test completed Baseline detail
      const doneBaseRes = await fetch(handle.url + "/api/runs/done-base");
      assert.equal(doneBaseRes.status, 200);
      const doneBase = (await doneBaseRes.json()) as { status: string; arch: string };
      assert.equal(doneBase.arch, "baseline");
      assert.equal(doneBase.status, "completed");

      // Test spilled output read & traversal rejection
      const outRes = await fetch(
        handle.url + "/api/runs/done-v1/output?ref=" + encodeURIComponent("/workspace/.tool_outputs/0001_tc1.log"),
      );
      assert.equal(outRes.status, 200);
      const outJson = (await outRes.json()) as { content: string; truncated: boolean };
      assert.equal(outJson.truncated, false);
      assert.ok(outJson.content.includes("LINE2=beta"));

      const trav1 = await fetch(
        handle.url + "/api/runs/done-v1/output?ref=" + encodeURIComponent("../task.snapshot.json"),
      );
      assert.ok(trav1.status === 400 || trav1.status === 403);

      const trav2 = await fetch(
        handle.url + "/api/runs/done-v1/output?ref=" + encodeURIComponent("/etc/passwd"),
      );
      assert.ok(trav2.status === 400 || trav2.status === 403);

      // Test /api/configs hides raw API key values
      const cfgRes = await fetch(handle.url + "/api/configs");
      assert.equal(cfgRes.status, 200);
      const cfgText = await cfgRes.text();
      assert.ok(!cfgText.includes(secretKeyValue));
      const cfgJson = JSON.parse(cfgText) as {
        tasks: Array<{ file: string }>;
        models: Array<{ file: string; apiKeyEnv: string; apiKeySet: boolean }>;
      };
      assert.equal(cfgJson.tasks[0]?.file, "task.local.json");
      assert.equal(cfgJson.models[0]?.apiKeyEnv, "DRINK_UI_TEST_KEY");
      assert.equal(cfgJson.models[0]?.apiKeySet, true);

      // Test POST /api/runs/start validation
      const badStart = await fetch(handle.url + "/api/runs/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ arch: "invalid" }),
      });
      assert.equal(badStart.status, 400);

      const missingStart = await fetch(handle.url + "/api/runs/start", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ arch: "v1", taskFile: "task.local.json" }),
      });
      assert.equal(missingStart.status, 400);

      // Test POST /api/runs/:runId/abort on unknown run
      const badAbort = await fetch(handle.url + "/api/runs/no-such-run/abort", { method: "POST" });
      assert.equal(badAbort.status, 404);
    } finally {
      await handle.close();
    }
  } finally {
    delete process.env.DRINK_UI_TEST_KEY;
    await rm(root, { recursive: true, force: true });
  }
});
