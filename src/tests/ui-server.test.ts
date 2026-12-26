import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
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
        argsDetail: "curl -i -sS --max-time 10 \\\n  http://127.0.0.1:8080/health | head -n 50",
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
      assert.ok(html.includes("一屏适配"));
      assert.ok(html.includes("删除记录"));
      assert.ok(html.includes("data-delete-run"));
      assert.ok(html.includes("继续运行"));
      assert.ok(html.includes("btnPauseRun"));
      assert.ok(html.includes("取消测试"));
      assert.ok(html.includes("cfgTemplate"));
      assert.ok(html.includes("cfgTaskId"));
      assert.ok(html.includes("cfgSaveTask"));
      assert.ok(html.includes("复用配置"));
      assert.ok(html.includes("hintDock"));
      assert.ok(html.includes("hintInput"));
      assert.ok(html.includes("hintReplanNow"));
      assert.ok(html.includes("btnSendHint"));
      assert.ok(html.includes("reportModal"));
      assert.ok(html.includes("btnExportReport"));
      assert.ok(html.includes("btnDockModeAsk"));
      assert.ok(html.includes("btnDockModeHint"));
      assert.ok(html.includes("btnExtendRun"));
      assert.ok(html.includes("btnContinueRun"));
      assert.ok(html.includes("btnContinueUnlimited"));
      assert.ok(html.includes("data-toggle-stream-key"));
      assert.ok(html.includes("data-modal-stream-key"));
      assert.ok(html.includes("resolveStreamToolFullText"));
      assert.ok(html.includes("expandedStreamKeys"));
      assert.ok(html.includes("cfgCapKb"));
      assert.ok(html.includes("cfgCapSkills"));
      assert.ok(html.includes("cfgCapWebFetch"));
      assert.ok(html.includes("cfgCapWebSearch"));
      assert.ok(html.includes("能力与知识库"));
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
        traceEvents: Array<{ type: string; argsDetail?: string }>;
      };
      assert.equal(doneV1.status, "achieved");
      assert.deepEqual(doneV1.graphState.stop.supportingFactIds, ["f001"]);
      const doneToolEv = doneV1.traceEvents.find((e) => e.type === "tool_call");
      assert.equal(
        doneToolEv?.argsDetail,
        "curl -i -sS --max-time 10 \\\n  http://127.0.0.1:8080/health | head -n 50",
      );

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
        templates: Array<{ id: string; builtin: boolean }>;
        tasks: Array<{ file: string }>;
        models: Array<{ file: string; apiKeyEnv: string; apiKeySet: boolean }>;
      };
      assert.ok(cfgJson.templates.length >= 3);
      assert.ok(cfgJson.templates.some((t) => t.id === "builtin:standard" && t.builtin === true));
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

      // Test DELETE /api/runs/:runId validation and deletion
      const badDel1 = await fetch(handle.url + "/api/runs/" + encodeURIComponent("../configs"), {
        method: "DELETE",
      });
      assert.equal(badDel1.status, 400);

      const badDel2 = await fetch(handle.url + "/api/runs/" + encodeURIComponent("bad id"), {
        method: "DELETE",
      });
      assert.equal(badDel2.status, 400);

      const missDel = await fetch(handle.url + "/api/runs/no-such-run", { method: "DELETE" });
      assert.equal(missDel.status, 404);

      // Actively running CLI run rejected with 409 without force=1
      const activeDel = await fetch(handle.url + "/api/runs/live-v1", { method: "DELETE" });
      assert.equal(activeDel.status, 409);
      assert.equal(existsSync(liveDir), true);

      // Completed run deleted cleanly and removed from GET /api/runs
      const doneDel = await fetch(handle.url + "/api/runs/done-base", { method: "DELETE" });
      assert.equal(doneDel.status, 200);
      const doneDelJson = (await doneDel.json()) as { runId: string; deleted: boolean };
      assert.equal(doneDelJson.runId, "done-base");
      assert.equal(doneDelJson.deleted, true);
      assert.equal(existsSync(doneBaseDir), false);

      // External running run can be force-deleted with ?force=1
      const forceDel = await fetch(handle.url + "/api/runs/live-v1?force=1", { method: "DELETE" });
      assert.equal(forceDel.status, 200);
      assert.equal(existsSync(liveDir), false);

      const afterRunsRes = await fetch(handle.url + "/api/runs");
      const afterRunsJson = (await afterRunsRes.json()) as { runs: Array<{ runId: string }> };
      assert.equal(afterRunsJson.runs.length, 1);
      assert.equal(afterRunsJson.runs[0]?.runId, "done-v1");
    } finally {
      await handle.close();
    }
  } finally {
    delete process.env.DRINK_UI_TEST_KEY;
    await rm(root, { recursive: true, force: true });
  }
});

test("UI Config Center manages local task/model configs, isolates .env.local secrets, protects examples, and tests model connectivity", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-cfg-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  const envVarName = "DRINK_TEST_WEB_SECRET_KEY";
  const secretVal = "sk-test-web-secret-value-123456";
  delete process.env[envVarName];

  // Seed readonly example templates
  await writeFile(
    join(configsDir, "task.example.json"),
    JSON.stringify({
      taskId: "example-task",
      objective: "Example objective",
      target: { name: "example", endpoints: ["http://127.0.0.1:8080"] },
      sandbox: { image: "drink-kali-slim:latest" },
      budget: { maxWallTimeSec: 900, stepBashBudget: 15 },
    }),
    "utf8",
  );
  await writeFile(
    join(configsDir, "model_profile.example.json"),
    JSON.stringify({
      profileId: "example-model",
      mode: "builtin",
      provider: "deepseek",
      modelId: "deepseek-chat",
      apiKeyEnv: "DEEPSEEK_API_KEY",
    }),
    "utf8",
  );

  // Tiny mock OpenAI Chat Completions SSE server for connectivity testing
  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      const chunk1 = {
        id: "chatcmpl-mock-1",
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "mock-model",
        choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }],
      };
      const chunk2 = {
        id: "chatcmpl-mock-1",
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "mock-model",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
      };
      res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
      res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
  });

  try {
    // 1. Builtin model catalog endpoint
    const catRes = await fetch(handle.url + "/api/configs/builtin-catalog");
    assert.equal(catRes.status, 200);
    const catJson = (await catRes.json()) as {
      providers: Array<{ id: string; models: Array<{ id: string }> }>;
    };
    assert.ok(catJson.providers.length > 0);
    assert.ok(catJson.providers.some((p) => p.models.length > 0));

    // 2. Readonly example templates must reject PUT/DELETE with 403
    const forbidTaskPut = await fetch(handle.url + "/api/configs/tasks/task.example.json", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: { taskId: "x" } }),
    });
    assert.equal(forbidTaskPut.status, 403);

    const forbidModelDel = await fetch(
      handle.url + "/api/configs/models/model_profile.example.json",
      { method: "DELETE" },
    );
    assert.equal(forbidModelDel.status, 403);

    // 3. Task config validation & CRUD
    const badTaskRes = await fetch(handle.url + "/api/configs/tasks/web-test.local.json", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ task: { taskId: "bad" } }),
    });
    assert.equal(badTaskRes.status, 400);

    const putTaskRes = await fetch(handle.url + "/api/configs/tasks/web-test.local.json", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        task: {
          taskId: "web-task-1",
          objective: "Check endpoint from Web UI",
          target: { name: "mock-target", endpoints: ["http://127.0.0.1:8080"] },
          sandbox: { image: "drink-smoke-alpine:test" },
          budget: { maxWallTimeSec: 300, stepBashBudget: 12 },
        },
      }),
    });
    assert.equal(putTaskRes.status, 200);

    // 4. Model config CRUD + secret isolation into .env.local & live process.env
    const putModelRes = await fetch(handle.url + "/api/configs/models/web-model.local.json", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profile: {
          profileId: "web-custom-model",
          mode: "custom",
          provider: "mock-gw",
          modelId: "mock-model",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${mockPort}/v1`,
          apiKeyEnv: envVarName,
          apiKey: "should-be-stripped-from-json",
          contextWindow: 32000,
          maxTokens: 1024,
        },
        apiKeyValue: secretVal,
      }),
    });
    assert.equal(putModelRes.status, 200);
    const putModelJson = (await putModelRes.json()) as { apiKeyUpdated: boolean };
    assert.equal(putModelJson.apiKeyUpdated, true);

    // JSON file on disk MUST NOT contain secret or apiKey field
    const savedModelText = await readFile(join(configsDir, "web-model.local.json"), "utf8");
    assert.ok(!savedModelText.includes(secretVal));
    assert.ok(!savedModelText.includes("should-be-stripped-from-json"));
    assert.ok(!savedModelText.includes('"apiKey"'));

    // .env.local & live process.env MUST contain the secret immediately
    const envFileText = await readFile(envFile, "utf8");
    assert.ok(envFileText.includes(`${envVarName}=${secretVal}`));
    assert.equal(process.env[envVarName], secretVal);

    // GET /api/configs MUST reflect changes and mask the secret
    const cfgRes = await fetch(handle.url + "/api/configs");
    const cfgText = await cfgRes.text();
    assert.ok(!cfgText.includes(secretVal));
    const cfgJson = JSON.parse(cfgText) as {
      tasks: Array<{ file: string; readonly: boolean }>;
      models: Array<{ file: string; readonly: boolean; apiKeySet: boolean; maskedApiKey: string | null }>;
      secrets: Array<{ envVar: string; isSet: boolean; maskedPreview: string | null }>;
    };
    assert.ok(cfgJson.tasks.some((t) => t.file === "web-test.local.json" && t.readonly === false));
    assert.ok(cfgJson.tasks.some((t) => t.file === "task.example.json" && t.readonly === true));
    const savedModelEntry = cfgJson.models.find((m) => m.file === "web-model.local.json");
    assert.ok(savedModelEntry);
    assert.equal(savedModelEntry.apiKeySet, true);
    assert.equal(savedModelEntry.maskedApiKey, "sk-***3456");

    // 5. Model connectivity test (success & unreachable)
    const testOkRes = await fetch(handle.url + "/api/configs/models/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profile: {
          profileId: "web-custom-model",
          mode: "custom",
          provider: "mock-gw",
          modelId: "mock-model",
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${mockPort}/v1`,
          apiKeyEnv: envVarName,
          contextWindow: 32000,
          maxTokens: 1024,
        },
      }),
    });
    assert.equal(testOkRes.status, 200);
    const testOkJson = (await testOkRes.json()) as { ok: boolean; preview?: string; latencyMs: number };
    assert.equal(testOkJson.ok, true);
    assert.ok((testOkJson.preview ?? "").includes("OK"));

    const testFailRes = await fetch(handle.url + "/api/configs/models/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        profile: {
          profileId: "bad-gw",
          mode: "custom",
          provider: "mock-gw",
          modelId: "mock-model",
          api: "openai-completions",
          baseUrl: "http://127.0.0.1:9/v1",
          contextWindow: 32000,
          maxTokens: 1024,
        },
      }),
    });
    assert.equal(testFailRes.status, 200);
    const testFailJson = (await testFailRes.json()) as { ok: boolean; error?: string };
    assert.equal(testFailJson.ok, false);
    assert.ok(testFailJson.error && testFailJson.error.length > 0);

    // 6. PUT /api/secrets clear & DELETE local configs
    const clearRes = await fetch(handle.url + "/api/secrets", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ envVar: envVarName, value: null }),
    });
    assert.equal(clearRes.status, 200);
    assert.equal(process.env[envVarName], undefined);

    const delTaskRes = await fetch(handle.url + "/api/configs/tasks/web-test.local.json", {
      method: "DELETE",
    });
    assert.equal(delTaskRes.status, 200);
    const delModelRes = await fetch(handle.url + "/api/configs/models/web-model.local.json", {
      method: "DELETE",
    });
    assert.equal(delModelRes.status, 200);
  } finally {
    delete process.env[envVarName];
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI model connectivity test honors timeoutMs (default 120s instead of 20s)", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-timeout-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/slow/chat/completions" && req.method === "POST") {
      const timer = setTimeout(() => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
        const chunk1 = {
          id: "chatcmpl-slow-1",
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "slow-model",
          choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }],
        };
        const chunk2 = {
          id: "chatcmpl-slow-1",
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "slow-model",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
        };
        res.write(`data: ${JSON.stringify(chunk1)}\n\n`);
        res.write(`data: ${JSON.stringify(chunk2)}\n\n`);
        res.end("data: [DONE]\n\n");
      }, 300);
      res.once("close", () => clearTimeout(timer));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  const handle = await startUiServer({ host: "127.0.0.1", port: 0, runsDir, configsDir, envFile });
  try {
    const baseProfile = {
      profileId: "slow-profile",
      mode: "custom",
      provider: "mock-slow",
      modelId: "slow-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1/slow`,
      contextWindow: 32000,
      maxTokens: 1024,
    };

    // Short explicit timeoutMs triggers timeout cleanly
    const failRes = await fetch(handle.url + "/api/configs/models/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile: { ...baseProfile, timeoutMs: 80 } }),
    });
    assert.equal(failRes.status, 200);
    const failJson = (await failRes.json()) as { ok: boolean; timeoutMs: number; error?: string };
    assert.equal(failJson.ok, false);
    assert.equal(failJson.timeoutMs, 80);
    assert.ok((failJson.error ?? "").includes("80ms"), `unexpected error: ${failJson.error}`);

    // Higher explicit timeoutMs succeeds
    const okRes = await fetch(handle.url + "/api/configs/models/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile: { ...baseProfile, timeoutMs: 5000 } }),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { ok: boolean; timeoutMs: number; preview?: string };
    assert.equal(okJson.ok, true);
    assert.equal(okJson.timeoutMs, 5000);
    assert.ok((okJson.preview ?? "").includes("OK"));

    // Omitting timeoutMs defaults to 120000ms (not 20000ms)
    const defRes = await fetch(handle.url + "/api/configs/models/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile: baseProfile }),
    });
    assert.equal(defRes.status, 200);
    const defJson = (await defRes.json()) as { ok: boolean; timeoutMs: number };
    assert.equal(defJson.ok, true);
    assert.equal(defJson.timeoutMs, 120_000);
  } finally {
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI pause/resume/abort-while-paused works cleanly on active runs", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-pause-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  let callCount = 0;
  let toolStarted = false;
  let releaseTool!: () => void;
  let toolGate = new Promise<void>((r) => {
    releaseTool = r;
  });

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      callCount += 1;
      const idx = callCount;
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      if (idx % 2 === 1) {
        // Odd request: trigger a bash tool call
        const chunks = [
          {
            id: `chatcmpl-p-${idx}`,
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: "pause-model",
            choices: [
              {
                index: 0,
                delta: {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: `call_pause_${idx}`,
                      type: "function",
                      function: { name: "bash", arguments: '{"command":"echo hi"}' },
                    },
                  ],
                },
                finish_reason: null,
              },
            ],
          },
          {
            id: `chatcmpl-p-${idx}`,
            object: "chat.completion.chunk",
            created: Math.floor(Date.now() / 1000),
            model: "pause-model",
            choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          },
        ];
        for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
        res.end("data: [DONE]\n\n");
        return;
      }
      // Even request: finish cleanly
      const chunks = [
        {
          id: `chatcmpl-p-${idx}`,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "pause-model",
          choices: [{ index: 0, delta: { role: "assistant", content: "DONE" }, finish_reason: null }],
        },
        {
          id: `chatcmpl-p-${idx}`,
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "pause-model",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        },
      ];
      for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  await writeFile(
    join(configsDir, "pause-task.local.json"),
    JSON.stringify({
      taskId: "pause-task",
      objective: "Verify pause and resume",
      target: { name: "local", endpoints: ["http://127.0.0.1:8080"] },
      sandbox: { image: "fake" },
      budget: { maxWallTimeSec: 60 },
    }),
    "utf8",
  );
  await writeFile(
    join(configsDir, "pause-model.local.json"),
    JSON.stringify({
      profileId: "pause-profile",
      mode: "custom",
      provider: "mock-pause",
      modelId: "pause-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
    createSandbox: async (_runId, hostWorkspaceDir) => ({
      containerId: "fake-container",
      hostWorkspaceDir,
      containerWorkspaceDir: "/workspace",
      config: { image: "fake" },
      execBash: async (command) => {
        toolStarted = true;
        await toolGate;
        return {
          command,
          stdout: "hi\n",
          stderr: "",
          combinedOutput: "hi\n",
          exitCode: 0,
          timedOut: false,
          durationMs: 5,
        };
      },
      dispose: async () => {},
    }),
  });

  async function waitForDetail(
    runId: string,
    pred: (d: { status: string; liveProgress: { isPaused: boolean; pauseWaiting: boolean } }) => boolean,
  ) {
    for (let i = 0; i < 60; i += 1) {
      const r = await fetch(handle.url + "/api/runs/" + encodeURIComponent(runId));
      if (r.status === 200) {
        const j = (await r.json()) as {
          status: string;
          liveProgress: { isPaused: boolean; pauseWaiting: boolean };
        };
        if (pred(j)) return j;
      }
      await new Promise((res) => setTimeout(res, 25));
    }
    throw new Error(`Timed out waiting for expected state on ${runId}`);
  }

  try {
    // 1. Start run #1, pause during tool call, verify paused state + 409 delete guard, then resume to completion
    const start1 = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        taskFile: "pause-task.local.json",
        modelFile: "pause-model.local.json",
        runId: "pause-run-1",
      }),
    });
    assert.equal(start1.status, 202);

    for (let i = 0; i < 60 && !toolStarted; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(toolStarted, true);

    const pRes1 = await fetch(handle.url + "/api/runs/pause-run-1/pause", { method: "POST" });
    assert.equal(pRes1.status, 200);
    releaseTool();

    const pausedDetail = await waitForDetail(
      "pause-run-1",
      (d) => d.status === "paused" && d.liveProgress.isPaused && d.liveProgress.pauseWaiting,
    );
    assert.equal(pausedDetail.status, "paused");

    const delWhilePaused = await fetch(handle.url + "/api/runs/pause-run-1", { method: "DELETE" });
    assert.equal(delWhilePaused.status, 409);

    const res1 = await fetch(handle.url + "/api/runs/pause-run-1/resume", { method: "POST" });
    assert.equal(res1.status, 200);

    const doneDetail = await waitForDetail("pause-run-1", (d) => d.status === "completed");
    assert.equal(doneDetail.status, "completed");

    // 2. Start run #2, pause until parked, then abort cleanly
    toolStarted = false;
    toolGate = new Promise<void>((r) => {
      releaseTool = r;
    });
    const start2 = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        taskFile: "pause-task.local.json",
        modelFile: "pause-model.local.json",
        runId: "pause-run-2",
      }),
    });
    assert.equal(start2.status, 202);

    for (let i = 0; i < 60 && !toolStarted; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(toolStarted, true);

    await fetch(handle.url + "/api/runs/pause-run-2/pause", { method: "POST" });
    releaseTool();

    await waitForDetail(
      "pause-run-2",
      (d) => d.status === "paused" && d.liveProgress.pauseWaiting,
    );

    const abortRes = await fetch(handle.url + "/api/runs/pause-run-2/abort", { method: "POST" });
    assert.equal(abortRes.status, 200);

    const abortedDetail = await waitForDetail("pause-run-2", (d) => d.status === "aborted");
    assert.equal(abortedDetail.status, "aborted");
  } finally {
    releaseTool();
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI launches tasks directly from built-in templates and saves independent per-task configs", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-tpl-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  // Only model config exists — zero task files in configsDir!
  await writeFile(
    join(configsDir, "model.local.json"),
    JSON.stringify({
      profileId: "tpl-model",
      mode: "custom",
      provider: "mock-tpl",
      modelId: "tpl-model",
      api: "openai-completions",
      baseUrl: "http://127.0.0.1:9/v1",
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-tpl-1",
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "tpl-model",
          choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: null }],
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          id: "chatcmpl-tpl-1",
          object: "chat.completion.chunk",
          created: Math.floor(Date.now() / 1000),
          model: "tpl-model",
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 },
        })}\n\n`,
      );
      res.end("data: [DONE]\n\n");
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;
  await writeFile(
    join(configsDir, "model.local.json"),
    JSON.stringify({
      profileId: "tpl-model",
      mode: "custom",
      provider: "mock-tpl",
      modelId: "tpl-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
    createSandbox: async (_runId, hostWorkspaceDir) => ({
      containerId: "fake-tpl-container",
      hostWorkspaceDir,
      containerWorkspaceDir: "/workspace",
      config: { image: "fake" },
      execBash: async (command) => ({
        command,
        stdout: "",
        stderr: "",
        combinedOutput: "",
        exitCode: 0,
        timedOut: false,
        durationMs: 1,
      }),
      dispose: async () => {},
    }),
  });

  try {
    // Reject unknown templateId with 400
    const badTpl = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        templateId: "builtin:nope",
        modelFile: "model.local.json",
      }),
    });
    assert.equal(badTpl.status, 400);

    // Reject saveTaskAs targeting readonly template with 403 before starting any run
    const badSave = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        templateId: "builtin:quick",
        modelFile: "model.local.json",
        saveTaskAs: "task.example.json",
      }),
    });
    assert.equal(badSave.status, 403);

    // Launch directly from builtin:quick and persist independent web-target-a.local.json
    const startRes = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        templateId: "builtin:quick",
        modelFile: "model.local.json",
        runId: "tpl-run-a",
        taskOverrides: {
          taskId: "web-target-a",
          endpoints: ["http://127.0.0.1:9001"],
          objective: "Verify target A",
          commandTimeoutSec: 45,
        },
        saveTaskAs: "web-target-a.local.json",
      }),
    });
    assert.equal(startRes.status, 202);
    const startJson = (await startRes.json()) as { runId: string; savedTaskFile?: string };
    assert.equal(startJson.savedTaskFile, "web-target-a.local.json");

    const savedPath = join(configsDir, "web-target-a.local.json");
    assert.equal(existsSync(savedPath), true);
    const saved = JSON.parse(await readFile(savedPath, "utf8")) as {
      taskId: string;
      target: { name: string; endpoints: string[] };
      sandbox: { commandTimeoutSec: number };
      budget: { maxWallTimeSec: number; stepBashBudget: number };
    };
    assert.equal(saved.taskId, "web-target-a");
    assert.equal(saved.target.name, "web-target-a");
    assert.deepEqual(saved.target.endpoints, ["http://127.0.0.1:9001"]);
    assert.equal(saved.sandbox.commandTimeoutSec, 45);
    assert.equal(saved.budget.maxWallTimeSec, 300);
    assert.equal(saved.budget.stepBashBudget, 8);

    // Wait briefly for the baseline run to complete cleanly before teardown
    for (let i = 0; i < 60; i += 1) {
      const r = await fetch(handle.url + "/api/runs/tpl-run-a");
      if (r.status === 200) {
        const j = (await r.json()) as { status: string };
        if (j.status === "completed") break;
      }
      await new Promise((res) => setTimeout(res, 25));
    }
  } finally {
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI injects live operator hints without pausing (Baseline steering and V1 replanNow)", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-hint-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  const capturedBodies: string[] = [];
  let mode: "baseline" | "v1" = "baseline";
  let reqIdx = 0;
  let bashCallCount = 0;
  let toolStarted = false;
  let releaseTool: () => void = () => {};
  let toolGate = new Promise<void>((r) => {
    releaseTool = r;
  });

  function sendSseToolCall(
    res: import("node:http").ServerResponse,
    id: string,
    callId: string,
    name: string,
    args: Record<string, unknown>,
  ) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "hint-model",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [{ index: 0, id: callId, type: "function", function: { name, arguments: "" } }],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "hint-model",
        choices: [
          {
            index: 0,
            delta: {
              tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "hint-model",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  function sendSseText(res: import("node:http").ServerResponse, id: string, text: string) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "hint-model",
        choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "hint-model",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 15, completion_tokens: 4, total_tokens: 19 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const bodyStr = Buffer.concat(chunks).toString("utf8");
        capturedBodies.push(bodyStr);
        reqIdx += 1;
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });

        if (mode === "baseline") {
          if (reqIdx === 1) {
            sendSseToolCall(res, "b-1", "call-b1", "bash", { command: "echo baseline-step-1" });
            return;
          }
          sendSseText(res, `b-${reqIdx}`, "BASELINE_DONE");
          return;
        }

        // V1 mode:
        // 1: Decide R1 -> plan_step s001
        // 2: Execute s001 -> bash #1 (held while replanNow hint is sent)
        // 3: Execute s001 CONCLUDE -> submit_fact(finishStep: true)
        // 4: Decide R2 -> stop_task(achieved) citing f001
        if (reqIdx === 1) {
          sendSseToolCall(res, "v-1", "call-v1", "plan_step", {
            objective: "Check /v1",
            hypothesis: "Start initial check",
            basedOnFactIds: [],
          });
          return;
        }
        if (reqIdx === 2) {
          sendSseToolCall(res, "v-2", "call-v2", "bash", { command: "echo initial-check" });
          return;
        }
        if (reqIdx === 3) {
          sendSseToolCall(res, "v-3", "call-v3", "submit_fact", {
            claim: "Initial check ran before replan",
            condition: "GET /v1 unauthenticated",
            rawObservation: "echo initial-check returned ok",
            untestedVariants: ["GET /v2 endpoint"],
            finishStep: true,
          });
          return;
        }
        sendSseToolCall(res, `v-${reqIdx}`, `call-v${reqIdx}`, "stop_task", {
          outcome: "achieved",
          summary: "Received replan hint and wrapped up cleanly with f001",
          supportingFactIds: ["f001"],
        });
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  await writeFile(
    join(configsDir, "hint-task.local.json"),
    JSON.stringify({
      taskId: "hint-task",
      objective: "Verify live hints",
      target: { name: "local", endpoints: ["http://127.0.0.1:8080"] },
      sandbox: { image: "fake" },
      budget: { maxWallTimeSec: 60, stepBashBudget: 10 },
    }),
    "utf8",
  );
  await writeFile(
    join(configsDir, "hint-model.local.json"),
    JSON.stringify({
      profileId: "hint-profile",
      mode: "custom",
      provider: "mock-hint",
      modelId: "hint-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
    createSandbox: async (_runId, hostWorkspaceDir) => ({
      containerId: "fake-hint-container",
      hostWorkspaceDir,
      containerWorkspaceDir: "/workspace",
      config: { image: "fake" },
      execBash: async (command) => {
        bashCallCount += 1;
        toolStarted = true;
        await toolGate;
        return {
          command,
          stdout: "ok\n",
          stderr: "",
          combinedOutput: "ok\n",
          exitCode: 0,
          timedOut: false,
          durationMs: 5,
        };
      },
      dispose: async () => {},
    }),
  });

  async function waitForStatus(runId: string, targets: string[]) {
    for (let i = 0; i < 80; i += 1) {
      const r = await fetch(handle.url + "/api/runs/" + encodeURIComponent(runId));
      if (r.status === 200) {
        const j = (await r.json()) as {
          status: string;
          metrics: { operatorHintCount?: number };
          traceEvents: Array<{ type: string; deliveredVia?: string; replanNow?: boolean; text?: string }>;
          graphEvents: Array<{ type: string; deliveredVia?: string; replanNow?: boolean; text?: string }>;
        };
        if (targets.includes(j.status)) return j;
      }
      await new Promise((res) => setTimeout(res, 25));
    }
    throw new Error(`Timed out waiting for ${runId} status in ${targets.join(",")}`);
  }

  try {
    // 404 on unknown run
    const missingRes = await fetch(handle.url + "/api/runs/no-such-run/hint", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "hello" }),
    });
    assert.equal(missingRes.status, 404);

    // 1. Baseline arm: inject steering hint while bash #1 is running (no pause)
    mode = "baseline";
    reqIdx = 0;
    bashCallCount = 0;
    capturedBodies.length = 0;
    toolStarted = false;
    toolGate = new Promise<void>((r) => {
      releaseTool = r;
    });

    const startBase = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        taskFile: "hint-task.local.json",
        modelFile: "hint-model.local.json",
        runId: "hint-base-1",
      }),
    });
    assert.equal(startBase.status, 202);

    for (let i = 0; i < 80 && !toolStarted; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(toolStarted, true);

    const emptyHint = await fetch(handle.url + "/api/runs/hint-base-1/hint", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "   " }),
    });
    assert.equal(emptyHint.status, 400);

    const baseHintRes = await fetch(handle.url + "/api/runs/hint-base-1/hint", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Check /healthz directly" }),
    });
    assert.equal(baseHintRes.status, 200);
    releaseTool();

    const baseDone = await waitForStatus("hint-base-1", ["completed"]);
    assert.equal(baseDone.metrics.operatorHintCount, 1);
    assert.ok(capturedBodies.length >= 2);
    assert.ok(capturedBodies[1]!.includes("[OPERATOR HINT h001]"));
    assert.ok(capturedBodies[1]!.includes("Check /healthz directly"));
    assert.ok(
      baseDone.traceEvents.some(
        (e) => e.type === "operator_hint" && e.deliveredVia === "baseline_steering",
      ),
    );

    // 2. V1 arm: inject replanNow hint while Execute s001 bash #1 is running
    mode = "v1";
    reqIdx = 0;
    bashCallCount = 0;
    capturedBodies.length = 0;
    toolStarted = false;
    toolGate = new Promise<void>((r) => {
      releaseTool = r;
    });

    const startV1 = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "v1",
        taskFile: "hint-task.local.json",
        modelFile: "hint-model.local.json",
        runId: "hint-v1-1",
      }),
    });
    assert.equal(startV1.status, 202);

    for (let i = 0; i < 80 && !toolStarted; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(toolStarted, true);

    const v1HintRes = await fetch(handle.url + "/api/runs/hint-v1-1/hint", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Pivot to /v2 endpoint", replanNow: true }),
    });
    assert.equal(v1HintRes.status, 200);
    releaseTool();

    const v1Done = await waitForStatus("hint-v1-1", ["achieved"]);
    assert.equal(bashCallCount, 1, "replanNow should stop exploration after the current bash call");
    assert.equal(v1Done.metrics.operatorHintCount, 1);
    assert.ok(capturedBodies.length >= 4, `expected >= 4 LLM requests, got ${capturedBodies.length}`);
    assert.ok(capturedBodies[2]!.includes("[CONCLUDE PHASE]"));
    assert.ok(capturedBodies[2]!.includes("immediate replanning"));
    assert.ok(capturedBodies[3]!.includes("Operator Hint [h001]"));
    assert.ok(capturedBodies[3]!.includes("Pivot to /v2 endpoint"));
    assert.ok(
      v1Done.graphEvents.some(
        (e) => e.type === "operator_hint" && e.deliveredVia === "execute_replan" && e.replanNow === true,
      ),
    );
    assert.ok(
      v1Done.traceEvents.some(
        (e) => e.type === "operator_hint" && e.deliveredVia === "execute_replan" && e.replanNow === true,
      ),
    );
  } finally {
    releaseTool();
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI exports structured Markdown report and serves isolated sidecar Q&A chat (running and finished)", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-chat-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  const capturedChatBodies: string[] = [];
  let runReqIdx = 0;
  let toolStarted = false;
  let releaseTool: () => void = () => {};
  const toolGate = new Promise<void>((r) => {
    releaseTool = r;
  });

  function sendSseText(res: import("node:http").ServerResponse, id: string, text: string) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "chat-model",
        choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "chat-model",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  function sendSseToolCall(
    res: import("node:http").ServerResponse,
    id: string,
    callId: string,
    name: string,
    args: Record<string, unknown>,
  ) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "chat-model",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [{ index: 0, id: callId, type: "function", function: { name, arguments: "" } }],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "chat-model",
        choices: [
          {
            index: 0,
            delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "chat-model",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 15, completion_tokens: 5, total_tokens: 20 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const bodyStr = Buffer.concat(chunks).toString("utf8");
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
        if (bodyStr.includes("read-only sidecar assistant")) {
          capturedChatBodies.push(bodyStr);
          sendSseText(res, `sidecar-${capturedChatBodies.length}`, `SIDECAR_REPLY_${capturedChatBodies.length}`);
          return;
        }
        runReqIdx += 1;
        if (runReqIdx === 1) {
          sendSseToolCall(res, "r-1", "call-r1", "bash", { command: "echo running-probe" });
          return;
        }
        sendSseText(res, `r-${runReqIdx}`, "RUN_FINISHED");
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  await writeFile(
    join(configsDir, "chat-task.local.json"),
    JSON.stringify({
      taskId: "chat-task",
      objective: "Verify report and sidecar chat",
      target: { name: "local", endpoints: ["http://127.0.0.1:8080"] },
      sandbox: { image: "fake" },
      budget: { maxWallTimeSec: 60 },
    }),
    "utf8",
  );
  await writeFile(
    join(configsDir, "chat-model.local.json"),
    JSON.stringify({
      profileId: "chat-profile",
      mode: "custom",
      provider: "mock-chat",
      modelId: "chat-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  // Seed a completed V1 run for report & post-run Q&A testing
  const doneDir = join(runsDir, "chat-done-v1");
  await mkdir(doneDir, { recursive: true });
  await writeJsonl(join(doneDir, "graph.jsonl"), [
    {
      seq: 1,
      ts: "2026-12-26T00:00:00.000Z",
      runId: "chat-done-v1",
      type: "goal_init",
      goalId: "g001",
      taskId: "chat-task",
      objective: "Verify /status endpoint health",
      target: { name: "svc", endpoints: ["http://127.0.0.1:8080"] },
    },
    {
      seq: 2,
      ts: "2026-12-26T00:00:01.000Z",
      runId: "chat-done-v1",
      type: "step_planned",
      stepId: "s001",
      goalId: "g001",
      outerRound: 1,
      objective: "Probe /status",
      hypothesis: "Confirm endpoint responds",
      basedOnFactIds: [],
    },
    {
      seq: 3,
      ts: "2026-12-26T00:00:02.000Z",
      runId: "chat-done-v1",
      type: "fact_recorded",
      factId: "f001",
      stepId: "s001",
      outerRound: 1,
      claim: "GET /status returned 200 OK",
      condition: "GET /status unauthenticated",
      rawObservation: "HTTP/1.1 200 OK {\"ok\":true}",
      untestedVariants: ["POST /status"],
    },
    {
      seq: 4,
      ts: "2026-12-26T00:00:03.000Z",
      runId: "chat-done-v1",
      type: "step_completed",
      stepId: "s001",
      outerRound: 1,
      status: "completed",
      summary: "Confirmed /status",
      factIds: ["f001"],
      attempts: [],
    },
    {
      seq: 5,
      ts: "2026-12-26T00:00:04.000Z",
      runId: "chat-done-v1",
      type: "stop",
      reason: "decider_stop",
      outcome: "achieved",
      summary: "Endpoint healthy",
      supportingFactIds: ["f001"],
      outerRoundsCompleted: 1,
      totalTokensUsed: 100,
    },
  ]);
  await writeJsonl(join(doneDir, "trace.jsonl"), [
    {
      seq: 1,
      ts: "2026-12-26T00:00:00.000Z",
      runId: "chat-done-v1",
      arch: "v1",
      type: "run_start",
      taskId: "chat-task",
      modelProfileId: "chat-profile",
      provider: "mock-chat",
      modelId: "chat-model",
      budget: { maxWallTimeSec: 60 },
      truncationEnabled: true,
      truncationMaxLines: 120,
    },
    {
      seq: 2,
      ts: "2026-12-26T00:00:01.000Z",
      runId: "chat-done-v1",
      arch: "v1",
      type: "llm_call",
      mode: "decide",
      outerRound: 1,
      turnIndex: 1,
      request: { systemPromptChars: 100, contextMessageCount: 2, contextChars: 200, toolNames: ["plan_step"] },
      response: { stopReason: "toolUse", textChars: 0, thinkingChars: 0, toolCallCount: 1, toolCallNames: ["plan_step"] },
      usage: { input: 60, output: 40, cacheRead: 0, cacheWrite: 0, totalTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      cumulativeTotalTokens: 100,
      latencyMs: 50,
    },
    {
      seq: 3,
      ts: "2026-12-26T00:00:04.000Z",
      runId: "chat-done-v1",
      arch: "v1",
      type: "run_end",
      stopReason: "decider_stop",
      outcome: "achieved",
      summary: "Endpoint healthy",
      metrics: {
        totalLlmCalls: 1,
        decideLlmCalls: 1,
        executeLlmCalls: 0,
        baselineLlmCalls: 0,
        totalTokens: 100,
        totalInputTokens: 60,
        totalCacheReadTokens: 0,
        totalOutputTokens: 40,
        totalUncachedTokens: 100,
        decideTokens: 100,
        executeTokens: 0,
        baselineTokens: 0,
        decideTokenRatio: 1,
        totalCostUsd: 0,
        tokensBeforeFirstValidFact: null,
        submitFactAttempts: 0,
        submitFactAccepted: 0,
        factSubmitAcceptRate: null,
        factConditionCompleteRate: 1,
        longOutputCount: 0,
        postLongOutputContextDeltas: [],
        totalBashCalls: 0,
        repeatBashCalls: 0,
        actionRepeatRate: null,
        operatorHintCount: 0,
        wallTimeMs: 4000,
      },
    },
  ]);

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
    createSandbox: async (_runId, hostWorkspaceDir) => ({
      containerId: "fake-chat-container",
      hostWorkspaceDir,
      containerWorkspaceDir: "/workspace",
      config: { image: "fake" },
      execBash: async (command) => {
        toolStarted = true;
        await toolGate;
        return {
          command,
          stdout: "probe-ok\n",
          stderr: "",
          combinedOutput: "probe-ok\n",
          exitCode: 0,
          timedOut: false,
          durationMs: 5,
        };
      },
      dispose: async () => {},
    }),
  });

  try {
    // 1. Report JSON & download attachment
    const repJsonRes = await fetch(handle.url + "/api/runs/chat-done-v1/report");
    assert.equal(repJsonRes.status, 200);
    const repJson = (await repJsonRes.json()) as { filename: string; markdown: string };
    assert.equal(repJson.filename, "chat-done-v1-report.md");
    assert.ok(repJson.markdown.includes("GET /status returned 200 OK"));
    assert.ok(repJson.markdown.includes("f001"));

    const repDlRes = await fetch(handle.url + "/api/runs/chat-done-v1/report?download=1");
    assert.equal(repDlRes.status, 200);
    assert.ok((repDlRes.headers.get("content-type") ?? "").includes("text/markdown"));
    assert.ok((repDlRes.headers.get("content-disposition") ?? "").includes("chat-done-v1-report.md"));

    // 2. Chat error guards
    const badChat = await fetch(handle.url + "/api/runs/chat-done-v1/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "   " }),
    });
    assert.equal(badChat.status, 400);

    const missingChat = await fetch(handle.url + "/api/runs/no-such-run/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    assert.equal(missingChat.status, 404);

    // 3. Finished run sidecar chat (2 turns), verify isolation of trace/graph/metrics
    const origTrace = await readFile(join(doneDir, "trace.jsonl"), "utf8");
    const origGraph = await readFile(join(doneDir, "graph.jsonl"), "utf8");

    const c1 = await fetch(handle.url + "/api/runs/chat-done-v1/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Summarize findings please" }),
    });
    assert.equal(c1.status, 200);
    const c1Json = (await c1.json()) as {
      assistantMessage: { content: string };
      messages: Array<{ role: string; content: string }>;
    };
    assert.equal(c1Json.assistantMessage.content, "SIDECAR_REPLY_1");
    assert.equal(c1Json.messages.length, 2);
    assert.ok(capturedChatBodies[0]!.includes("GET /status returned 200 OK"));

    const c2 = await fetch(handle.url + "/api/runs/chat-done-v1/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "Turn that into bullet points" }),
    });
    assert.equal(c2.status, 200);
    const c2Json = (await c2.json()) as { messages: Array<{ role: string; content: string }> };
    assert.equal(c2Json.messages.length, 4);
    assert.ok(capturedChatBodies[1]!.includes("SIDECAR_REPLY_1"));
    assert.equal(existsSync(join(doneDir, "chat.jsonl")), true);

    assert.equal(await readFile(join(doneDir, "trace.jsonl"), "utf8"), origTrace);
    assert.equal(await readFile(join(doneDir, "graph.jsonl"), "utf8"), origGraph);
    const detailAfter = (await (await fetch(handle.url + "/api/runs/chat-done-v1")).json()) as {
      metrics: { totalTokens: number; operatorHintCount?: number };
      chatMessages: Array<unknown>;
    };
    assert.equal(detailAfter.metrics.totalTokens, 100);
    assert.equal(detailAfter.metrics.operatorHintCount, 0);
    assert.equal(detailAfter.chatMessages.length, 4);

    // 4. DELETE chat clears only chat.jsonl
    const delRes = await fetch(handle.url + "/api/runs/chat-done-v1/chat", { method: "DELETE" });
    assert.equal(delRes.status, 200);
    assert.equal(existsSync(join(doneDir, "chat.jsonl")), false);
    assert.equal(await readFile(join(doneDir, "trace.jsonl"), "utf8"), origTrace);

    // 5. Running task sidecar chat works without blocking or pausing
    const startLive = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        taskFile: "chat-task.local.json",
        modelFile: "chat-model.local.json",
        runId: "chat-live-1",
      }),
    });
    assert.equal(startLive.status, 202);
    for (let i = 0; i < 80 && !toolStarted; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(toolStarted, true);

    const liveAsk = await fetch(handle.url + "/api/runs/chat-live-1/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "What is happening right now?" }),
    });
    assert.equal(liveAsk.status, 200);
    assert.ok(capturedChatBodies[2]!.includes("实时运行状态"));
    releaseTool();

    for (let i = 0; i < 80; i += 1) {
      const r = await fetch(handle.url + "/api/runs/chat-live-1");
      if (r.status === 200) {
        const j = (await r.json()) as { status: string; metrics: { operatorHintCount?: number } };
        if (j.status === "completed") {
          assert.equal(j.metrics.operatorHintCount, 0);
          break;
        }
      }
      await new Promise((res) => setTimeout(res, 25));
    }
  } finally {
    releaseTool();
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI supports unlimited wall time, live +10m extension, timeout CONCLUDE save, and in-place V1 resume from graph + workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-resume-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });

  const capturedBodies: string[] = [];
  let reqIdx = 0;
  let bashDelayMs = 1150;
  let toolStarted = false;
  let releaseTool: () => void = () => {};
  let toolGate: Promise<void> | null = null;
  let scenario: "timeout_resume" | "extend_live" = "timeout_resume";

  function sendSseToolCall(
    res: import("node:http").ServerResponse,
    id: string,
    callId: string,
    name: string,
    args: Record<string, unknown>,
  ) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "resume-model",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [{ index: 0, id: callId, type: "function", function: { name, arguments: "" } }],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "resume-model",
        choices: [
          {
            index: 0,
            delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "resume-model",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 15, completion_tokens: 6, total_tokens: 21 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  function sendSseText(res: import("node:http").ServerResponse, id: string, text: string) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "resume-model",
        choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "resume-model",
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const bodyStr = Buffer.concat(chunks).toString("utf8");
        capturedBodies.push(bodyStr);
        reqIdx += 1;
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });

        if (scenario === "extend_live") {
          if (reqIdx === 1) {
            sendSseToolCall(res, "e-1", "call-e1", "bash", { command: "echo hold" });
            return;
          }
          sendSseText(res, `e-${reqIdx}`, "EXTEND_DONE");
          return;
        }

        // timeout_resume scenario (V1):
        // 1: Decide R1 -> plan_step s001
        // 2: Execute s001 -> bash #1 (takes 1150ms > maxWallTimeSec=1, writes marker.txt)
        // 3: Execute s001 CONCLUDE (preserved on wall timeout!) -> submit_fact(f001)
        // --- stopped budget_exceeded ---
        // --- resumed via POST /continue ---
        // 4: Decide R2 -> sees f001 + Operator Hint [h001] -> plan_step s002
        // 5: Execute s002 -> bash #2 (reads marker.txt)
        // 6: Execute s002 -> submit_fact(f002, finishStep: true)
        // 7: Decide R3 -> stop_task(achieved) citing f002
        if (reqIdx === 1) {
          sendSseToolCall(res, "t-1", "call-t1", "plan_step", {
            objective: "Probe /step1",
            hypothesis: "Start initial check",
            basedOnFactIds: [],
          });
          return;
        }
        if (reqIdx === 2) {
          sendSseToolCall(res, "t-2", "call-t2", "bash", { command: "echo saved-before-timeout" });
          return;
        }
        if (reqIdx === 3) {
          sendSseToolCall(res, "t-3", "call-t3", "submit_fact", {
            claim: "Partial finding saved during wall-timeout conclude",
            condition: "GET /step1 unauthenticated",
            rawObservation: "echo saved-before-timeout returned OK",
            untestedVariants: ["GET /step2 endpoint"],
            finishStep: true,
          });
          return;
        }
        if (reqIdx === 4) {
          sendSseToolCall(res, "t-4", "call-t4", "plan_step", {
            objective: "Verify persisted workspace marker",
            hypothesis: "Resume from f001 and operator hint",
            basedOnFactIds: ["f001"],
          });
          return;
        }
        if (reqIdx === 5) {
          sendSseToolCall(res, "t-5", "call-t5", "bash", { command: "cat /workspace/marker.txt" });
          return;
        }
        if (reqIdx === 6) {
          sendSseToolCall(res, "t-6", "call-t6", "submit_fact", {
            claim: "Resumed step read marker.txt from existing workspace",
            condition: "cat /workspace/marker.txt after resume",
            rawObservation: "MARKER=KEPT",
            untestedVariants: ["other workspace files"],
            finishStep: true,
          });
          return;
        }
        sendSseToolCall(res, `t-${reqIdx}`, `call-t${reqIdx}`, "stop_task", {
          outcome: "achieved",
          summary: "Resumed cleanly and confirmed MARKER=KEPT",
          supportingFactIds: ["f002"],
        });
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  await writeFile(
    join(configsDir, "resume-task.local.json"),
    JSON.stringify({
      taskId: "resume-task",
      objective: "Verify timeout conclude and in-place resume",
      target: { name: "local", endpoints: ["http://127.0.0.1:8080"] },
      sandbox: { image: "fake" },
      budget: { maxWallTimeSec: 1, stepBashBudget: 10 },
    }),
    "utf8",
  );
  await writeFile(
    join(configsDir, "resume-model.local.json"),
    JSON.stringify({
      profileId: "resume-profile",
      mode: "custom",
      provider: "mock-resume",
      modelId: "resume-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
    createSandbox: async (_runId, hostWorkspaceDir) => ({
      containerId: "fake-resume-container",
      hostWorkspaceDir,
      containerWorkspaceDir: "/workspace",
      config: { image: "fake" },
      execBash: async (command) => {
        toolStarted = true;
        if (toolGate) {
          await toolGate;
        } else if (bashDelayMs > 0) {
          await new Promise((r) => setTimeout(r, bashDelayMs));
        }
        const markerPath = join(hostWorkspaceDir, "marker.txt");
        if (command.includes("saved-before-timeout")) {
          await writeFile(markerPath, "MARKER=KEPT\n", "utf8");
        }
        const out = command.includes("marker.txt")
          ? await readFile(markerPath, "utf8")
          : "OK\n";
        return {
          command,
          stdout: out,
          stderr: "",
          combinedOutput: out,
          exitCode: 0,
          timedOut: false,
          durationMs: 10,
        };
      },
      dispose: async () => {},
    }),
  });

  async function waitForStatus(runId: string, targets: string[]) {
    for (let i = 0; i < 120; i += 1) {
      const r = await fetch(handle.url + "/api/runs/" + encodeURIComponent(runId));
      if (r.status === 200) {
        const j = (await r.json()) as {
          status: string;
          liveProgress: { maxWallTimeSec: number | null; isRunning: boolean };
          graphEvents: Array<{ type: string; factId?: string; stepId?: string }>;
          traceEvents: Array<{ type: string }>;
        };
        if (targets.includes(j.status)) return j;
      }
      await new Promise((res) => setTimeout(res, 25));
    }
    throw new Error(`Timed out waiting for ${runId} in ${targets.join(",")}`);
  }

  try {
    // 1. Timeout CONCLUDE save -> in-place V1 resume
    scenario = "timeout_resume";
    reqIdx = 0;
    capturedBodies.length = 0;
    bashDelayMs = 1150;
    toolGate = null;

    const startRes = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "v1",
        taskFile: "resume-task.local.json",
        modelFile: "resume-model.local.json",
        runId: "resume-v1-1",
      }),
    });
    assert.equal(startRes.status, 202);

    const timedOut = await waitForStatus("resume-v1-1", ["budget_exceeded"]);
    assert.ok(capturedBodies[2]!.includes("[CONCLUDE PHASE]"));
    assert.ok(capturedBodies[2]!.includes("wall-clock limit reached"));
    assert.ok(
      timedOut.graphEvents.some((e) => e.type === "fact_recorded" && e.factId === "f001"),
      "f001 must be persisted via timeout CONCLUDE before stopping",
    );
    assert.equal(existsSync(join(runsDir, "resume-v1-1", "workspace", "marker.txt")), true);

    // Resume in place with +60s and a hint
    bashDelayMs = 0;
    const contRes = await fetch(handle.url + "/api/runs/resume-v1-1/continue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ addWallTimeSec: 60, hint: "Continue from f001" }),
    });
    assert.equal(contRes.status, 202);

    const achieved = await waitForStatus("resume-v1-1", ["achieved"]);
    assert.ok(capturedBodies[3]!.includes("f001"));
    assert.ok(capturedBodies[3]!.includes("Operator Hint [h001]"));
    assert.ok(capturedBodies[3]!.includes("Continue from f001"));
    assert.ok(achieved.graphEvents.some((e) => e.type === "run_resumed"));
    assert.ok(achieved.graphEvents.some((e) => e.type === "step_planned" && e.stepId === "s002"));
    assert.ok(achieved.graphEvents.some((e) => e.type === "fact_recorded" && e.factId === "f002"));
    assert.ok(achieved.traceEvents.some((e) => e.type === "run_resumed"));

    // 2. Live +10m and cancel limit (/extend)
    scenario = "extend_live";
    reqIdx = 0;
    toolStarted = false;
    toolGate = new Promise<void>((r) => {
      releaseTool = r;
    });

    const startExt = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "baseline",
        taskFile: "resume-task.local.json",
        modelFile: "resume-model.local.json",
        runId: "extend-run-1",
        taskOverrides: { maxWallTimeSec: 120 },
      }),
    });
    assert.equal(startExt.status, 202);
    for (let i = 0; i < 80 && !toolStarted; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(toolStarted, true);

    const ext1 = await fetch(handle.url + "/api/runs/extend-run-1/extend", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ addSec: 600 }),
    });
    assert.equal(ext1.status, 200);
    const ext1Json = (await ext1.json()) as { maxWallTimeSec: number | null; unlimited: boolean };
    assert.equal(ext1Json.maxWallTimeSec, 720);
    assert.equal(ext1Json.unlimited, false);

    const ext2 = await fetch(handle.url + "/api/runs/extend-run-1/extend", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ unlimited: true }),
    });
    assert.equal(ext2.status, 200);
    const ext2Json = (await ext2.json()) as { maxWallTimeSec: number | null; unlimited: boolean };
    assert.equal(ext2Json.maxWallTimeSec, null);
    assert.equal(ext2Json.unlimited, true);

    const extDetail = (await (await fetch(handle.url + "/api/runs/extend-run-1")).json()) as {
      liveProgress: { maxWallTimeSec: number | null };
    };
    assert.equal(extDetail.liveProgress.maxWallTimeSec, null);

    releaseTool();
    await waitForStatus("extend-run-1", ["completed"]);
  } finally {
    releaseTool();
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("UI manages project capabilities, KB/Skills CRUD, and toggles Execute tools per run", async () => {
  const root = await mkdtemp(join(tmpdir(), "drink-ui-caps-"));
  const runsDir = join(root, "runs");
  const configsDir = join(root, "configs");
  const kbDir = join(root, "knowledge");
  const skillsDir = join(root, "skills");
  const envFile = join(root, ".env.local");
  await mkdir(runsDir, { recursive: true });
  await mkdir(configsDir, { recursive: true });
  await mkdir(kbDir, { recursive: true });
  await mkdir(skillsDir, { recursive: true });

  const capturedPayloads: Array<{ tools: string[]; text: string }> = [];
  let reqIdx = 0;
  let scenario: "cap_on" | "cap_off" = "cap_on";

  function sendSseToolCall(
    res: import("node:http").ServerResponse,
    id: string,
    callId: string,
    name: string,
    args: Record<string, unknown>,
  ) {
    const chunks = [
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "cap-model",
        choices: [
          {
            index: 0,
            delta: {
              role: "assistant",
              tool_calls: [{ index: 0, id: callId, type: "function", function: { name, arguments: "" } }],
            },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "cap-model",
        choices: [
          {
            index: 0,
            delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] },
            finish_reason: null,
          },
        ],
      },
      {
        id,
        object: "chat.completion.chunk",
        created: Math.floor(Date.now() / 1000),
        model: "cap-model",
        choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 15, completion_tokens: 6, total_tokens: 21 },
      },
    ];
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end("data: [DONE]\n\n");
  }

  const mockLlm = createServer((req, res) => {
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed = JSON.parse(raw) as { tools?: Array<{ function?: { name?: string } }> };
        const toolNames = (parsed.tools ?? []).map((t) => t.function?.name ?? "").filter(Boolean).sort();
        capturedPayloads.push({ tools: toolNames, text: raw });
        reqIdx += 1;
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });

        if (scenario === "cap_off") {
          if (reqIdx === 1) {
            sendSseToolCall(res, "off-1", "c-off-1", "plan_step", {
              objective: "Basic check without caps",
              hypothesis: "Only default tools should be exposed",
              basedOnFactIds: [],
            });
            return;
          }
          if (reqIdx === 2) {
            sendSseToolCall(res, "off-2", "c-off-2", "submit_fact", {
              claim: "Completed check with default tools only",
              condition: "No extension capabilities enabled",
              rawObservation: "tools=bash,query_graph,submit_fact",
              untestedVariants: ["other endpoints"],
              finishStep: true,
            });
            return;
          }
          sendSseToolCall(res, "off-3", "c-off-3", "stop_task", {
            outcome: "achieved",
            summary: "Verified default tools only (f001).",
            supportingFactIds: ["f001"],
          });
          return;
        }

        // cap_on scenario:
        // 1: Decide R1 -> plan_step
        // 2: Execute -> kb_search
        // 3: Execute -> read_skill
        // 4: Execute -> web_search
        // 5: Execute -> web_fetch
        // 6: Execute -> submit_fact(f001, finishStep: true)
        // 7: Decide R2 -> stop_task(achieved)
        if (reqIdx === 1) {
          sendSseToolCall(res, "on-1", "c-on-1", "plan_step", {
            objective: "Consult KB, skill, search, and fetch reference",
            hypothesis: "Enabled capabilities return grounded data",
            basedOnFactIds: [],
          });
          return;
        }
        if (reqIdx === 2) {
          sendSseToolCall(res, "on-2", "c-on-2", "kb_search", { query: "status header marker" });
          return;
        }
        if (reqIdx === 3) {
          sendSseToolCall(res, "on-3", "c-on-3", "read_skill", { name: "demo-skill" });
          return;
        }
        if (reqIdx === 4) {
          sendSseToolCall(res, "on-4", "c-on-4", "web_search", { query: "service-ref" });
          return;
        }
        if (reqIdx === 5) {
          sendSseToolCall(res, "on-5", "c-on-5", "web_fetch", { url: "https://docs.example.test/ref" });
          return;
        }
        if (reqIdx === 6) {
          sendSseToolCall(res, "on-6", "c-on-6", "submit_fact", {
            claim: "Collected KB, skill, search, and fetch reference markers",
            condition: "All four extension capabilities enabled",
            rawObservation: "KB_HIT_OK SKILL_OK SEARCH_OK FETCH_OK",
            untestedVariants: ["POST /ref"],
            finishStep: true,
          });
          return;
        }
        sendSseToolCall(res, "on-7", "c-on-7", "stop_task", {
          outcome: "achieved",
          summary: "Confirmed KB, skill, web_search, and web_fetch (f001).",
          supportingFactIds: ["f001"],
        });
      });
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  await new Promise<void>((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
  const mockPort = (mockLlm.address() as AddressInfo).port;

  await writeFile(
    join(configsDir, "cap-task.local.json"),
    JSON.stringify({
      taskId: "cap-task",
      objective: "Verify capability toggles",
      target: { name: "local", endpoints: ["http://127.0.0.1:8080"] },
      sandbox: { image: "fake" },
      budget: { maxWallTimeSec: 60, stepBashBudget: 10 },
    }),
    "utf8",
  );
  await writeFile(
    join(configsDir, "cap-model.local.json"),
    JSON.stringify({
      profileId: "cap-profile",
      mode: "custom",
      provider: "mock-cap",
      modelId: "cap-model",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${mockPort}/v1`,
      contextWindow: 32000,
      maxTokens: 1024,
    }),
    "utf8",
  );

  const mockFetchImpl: typeof fetch = async (input) => {
    const urlStr = String(input);
    if (urlStr.startsWith("https://search.example.test/api")) {
      return new Response(
        JSON.stringify({
          results: [{ title: "SEARCH_OK Ref", url: "https://docs.example.test/ref", snippet: "Mock search hit" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (urlStr === "https://docs.example.test/ref") {
      return new Response("<h1>FETCH_OK</h1><p>Reference document body.</p>", {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return new Response("not found", { status: 404 });
  };

  const handle = await startUiServer({
    host: "127.0.0.1",
    port: 0,
    runsDir,
    configsDir,
    envFile,
    fetchImpl: mockFetchImpl,
    createSandbox: async (_runId, hostWorkspaceDir) => ({
      containerId: "fake-cap-container",
      hostWorkspaceDir,
      containerWorkspaceDir: "/workspace",
      config: { image: "fake" },
      execBash: async (command) => ({
        command,
        stdout: "OK\n",
        stderr: "",
        combinedOutput: "OK\n",
        exitCode: 0,
        timedOut: false,
        durationMs: 5,
      }),
      dispose: async () => {},
    }),
  });

  async function waitForStatus(runId: string, targets: string[]) {
    for (let i = 0; i < 120; i += 1) {
      const r = await fetch(handle.url + "/api/runs/" + encodeURIComponent(runId));
      if (r.status === 200) {
        const j = (await r.json()) as {
          status: string;
          traceEvents: Array<{
            type: string;
            toolName?: string;
            capabilities?: { kb: boolean; skills: boolean; webFetch: boolean; webSearch: boolean };
          }>;
        };
        if (targets.includes(j.status)) return j;
      }
      await new Promise((res) => setTimeout(res, 25));
    }
    throw new Error(`Timed out waiting for ${runId} in ${targets.join(",")}`);
  }

  try {
    // 1. Default capabilities are all OFF
    const initCapRes = await fetch(handle.url + "/api/capabilities");
    assert.equal(initCapRes.status, 200);
    const initCap = (await initCapRes.json()) as {
      resolved: {
        kb: { enabled: boolean };
        skills: { enabled: boolean };
        webFetch: { enabled: boolean };
        webSearch: { enabled: boolean };
      };
    };
    assert.equal(initCap.resolved.kb.enabled, false);
    assert.equal(initCap.resolved.skills.enabled, false);
    assert.equal(initCap.resolved.webFetch.enabled, false);
    assert.equal(initCap.resolved.webSearch.enabled, false);

    // Save project defaults with all 4 enabled
    const putCapRes = await fetch(handle.url + "/api/capabilities", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kb: { enabled: true, dir: kbDir, maxResults: 5 },
        skills: { enabled: true, dir: skillsDir, allowed: [] },
        webFetch: { enabled: true, timeoutSec: 15, maxBytes: 65536, allowPrivateHosts: true },
        webSearch: {
          enabled: true,
          provider: "custom_json",
          customEndpoint: "https://search.example.test/api?q={query}",
          maxResults: 5,
          timeoutSec: 15,
        },
      }),
    });
    assert.equal(putCapRes.status, 200);
    assert.equal(existsSync(join(configsDir, "capabilities.local.json")), true);

    // 2. KB CRUD + search + traversal rejection
    const putKb = await fetch(handle.url + "/api/kb/docs", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "guides/service.md",
        content: "# Service Guide\n\n## Headers\nCheck status header marker KB_HIT_OK.\n",
      }),
    });
    assert.equal(putKb.status, 200);
    const readKbRes = await fetch(handle.url + "/api/kb/docs?path=" + encodeURIComponent("guides/service.md"));
    assert.equal(readKbRes.status, 200);
    const readKbJson = (await readKbRes.json()) as { content: string };
    assert.ok(readKbJson.content.includes("KB_HIT_OK"));

    const searchKbRes = await fetch(handle.url + "/api/kb/search?q=" + encodeURIComponent("status header marker"));
    assert.equal(searchKbRes.status, 200);
    const searchKbJson = (await searchKbRes.json()) as { hits: Array<{ relPath: string }> };
    assert.ok(searchKbJson.hits.some((h) => h.relPath === "guides/service.md"));

    const badKb = await fetch(handle.url + "/api/kb/docs?path=" + encodeURIComponent("../escape.md"));
    assert.equal(badKb.status, 400);

    await fetch(handle.url + "/api/kb/docs", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "temp.md", content: "# Temp" }),
    });
    const delKb = await fetch(handle.url + "/api/kb/docs?path=temp.md", { method: "DELETE" });
    assert.equal(delKb.status, 200);

    // 3. Skills CRUD
    const putSkill = await fetch(handle.url + "/api/skills/demo-skill", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content: "---\nname: demo-skill\ndescription: Demo skill description\n---\n\n# Demo Skill\nSKILL_OK\n",
      }),
    });
    assert.equal(putSkill.status, 200);
    const listSkillsRes = await fetch(handle.url + "/api/skills");
    assert.equal(listSkillsRes.status, 200);
    const listSkillsJson = (await listSkillsRes.json()) as { skills: Array<{ name: string }> };
    assert.ok(listSkillsJson.skills.some((s) => s.name === "demo-skill"));

    const readSkillRes = await fetch(handle.url + "/api/skills?name=demo-skill");
    assert.equal(readSkillRes.status, 200);
    assert.ok(((await readSkillRes.json()) as { content: string }).content.includes("SKILL_OK"));

    await fetch(handle.url + "/api/skills/temp-skill", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "# Temp" }),
    });
    const delSkill = await fetch(handle.url + "/api/skills/temp-skill", { method: "DELETE" });
    assert.equal(delSkill.status, 200);

    // 4. Launch V1 run inheriting all 4 capabilities ON
    scenario = "cap_on";
    reqIdx = 0;
    capturedPayloads.length = 0;
    const startOn = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "v1",
        taskFile: "cap-task.local.json",
        modelFile: "cap-model.local.json",
        runId: "cap-on-v1",
      }),
    });
    assert.equal(startOn.status, 202);
    const onDetail = await waitForStatus("cap-on-v1", ["achieved"]);

    // Decide keeps strictly 2 tools and sees # Available Capabilities + demo-skill
    assert.deepEqual(capturedPayloads[0]?.tools, ["plan_step", "stop_task"]);
    assert.ok(capturedPayloads[0]?.text.includes("# Available Capabilities"));
    assert.ok(capturedPayloads[0]?.text.includes("demo-skill"));

    // Execute sees all 8 tools
    assert.deepEqual(capturedPayloads[1]?.tools, [
      "bash",
      "kb_read",
      "kb_search",
      "query_graph",
      "read_skill",
      "submit_fact",
      "web_fetch",
      "web_search",
    ]);
    assert.ok(capturedPayloads[2]?.text.includes("KB_HIT_OK"));
    assert.ok(capturedPayloads[3]?.text.includes("SKILL_OK"));
    assert.ok(capturedPayloads[4]?.text.includes("SEARCH_OK Ref"));
    assert.ok(capturedPayloads[5]?.text.includes("FETCH_OK"));

    const onStartEv = onDetail.traceEvents.find((e) => e.type === "run_start");
    assert.deepEqual(onStartEv?.capabilities, {
      kb: true,
      skills: true,
      webFetch: true,
      webSearch: true,
    });

    // 5. Launch V1 run overriding all 4 capabilities OFF
    scenario = "cap_off";
    reqIdx = 0;
    capturedPayloads.length = 0;
    const startOff = await fetch(handle.url + "/api/runs/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        arch: "v1",
        taskFile: "cap-task.local.json",
        modelFile: "cap-model.local.json",
        runId: "cap-off-v1",
        taskOverrides: {
          capabilities: { kb: false, skills: false, webFetch: false, webSearch: false },
        },
      }),
    });
    assert.equal(startOff.status, 202);
    const offDetail = await waitForStatus("cap-off-v1", ["achieved"]);

    assert.deepEqual(capturedPayloads[0]?.tools, ["plan_step", "stop_task"]);
    assert.ok(!capturedPayloads[0]?.text.includes("# Available Capabilities"));
    assert.deepEqual(capturedPayloads[1]?.tools, ["bash", "query_graph", "submit_fact"]);
    const offStartEv = offDetail.traceEvents.find((e) => e.type === "run_start");
    assert.deepEqual(offStartEv?.capabilities, {
      kb: false,
      skills: false,
      webFetch: false,
      webSearch: false,
    });
  } finally {
    await handle.close();
    mockLlm.close();
    await rm(root, { recursive: true, force: true });
  }
});

