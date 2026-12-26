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


