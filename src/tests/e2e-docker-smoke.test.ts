import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentTools,
} from "@earendil-works/pi-ai";
import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
import { runV1 } from "../core/outer-loop.js";
import { readGraphEvents } from "../graph/store.js";
import { runBaseline } from "../modes/baseline.js";
import { DockerSandboxExecutor } from "../sandbox/docker.js";
import { readTraceEvents } from "../trace/collector.js";
import type { ResolvedModelConfig, TaskConfig } from "../types/config.js";

const execFileAsync = promisify(execFile);
const SMOKE_IMAGE = "drink-smoke-alpine:test";

async function buildSmokeImageFrom(baseImage: string, apkMirror: string): Promise<void> {
  const dockerfile = [
    `FROM ${baseImage}`,
    `RUN sed -i 's|https\\?://dl-cdn.alpinelinux.org/alpine|${apkMirror}|g' /etc/apk/repositories \\`,
    ` && apk add --no-cache bash curl coreutils`,
    `WORKDIR /workspace`,
    "",
  ].join("\n");

  await new Promise<void>((resolve, reject) => {
    const child = spawn("docker", ["build", "-t", SMOKE_IMAGE, "-"], {
      stdio: ["pipe", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Failed to build ${SMOKE_IMAGE} from ${baseImage} (exit ${code}): ${stderr}`));
    });
    child.stdin.write(dockerfile);
    child.stdin.end();
  });
}

async function ensureSmokeImage(): Promise<void> {
  try {
    await execFileAsync("docker", ["image", "inspect", SMOKE_IMAGE]);
    return;
  } catch {
    // Build minimal test image using Mainland China mirrors by default.
  }

  const explicitBase = process.env.DRINK_SMOKE_BASE_IMAGE;
  const baseImage = explicitBase ?? "docker.1ms.run/library/alpine:3.20";
  const apkMirror = process.env.DRINK_ALPINE_APK_MIRROR ?? "https://mirrors.tuna.tsinghua.edu.cn/alpine";

  try {
    await buildSmokeImageFrom(baseImage, apkMirror);
  } catch (err) {
    if (explicitBase) throw err;
    await buildSmokeImageFrom("alpine:3.20", apkMirror);
  }
}

function makeUsage(input: number, output: number): Usage {
  return {
    input,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: input + output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function withUsage(msg: AssistantMessage, input: number, output: number): AssistantMessage {
  return { ...msg, usage: makeUsage(input, output) };
}

function buildFauxResolvedModel() {
  const faux = fauxProvider({
    provider: "faux-smoke",
    models: [{ id: "smoke-model", name: "Smoke Model", contextWindow: 64000, maxTokens: 4096 }],
  });
  const models = createModels();
  models.setProvider(faux.provider);
  const resolved: ResolvedModelConfig = {
    profileId: "faux-smoke",
    models,
    model: faux.getModel(),
    apiKey: "unused-faux-key",
  };
  return { faux, resolved };
}

test("DockerSandboxExecutor enforces per-command timeout and removes container on dispose", async () => {
  await ensureSmokeImage();
  const wsDir = await mkdtemp(join(tmpdir(), "drink-timeout-"));
  const sandbox = await DockerSandboxExecutor.create(`timeout-${Date.now()}`, wsDir, {
    containerMode: "ephemeral",
    image: SMOKE_IMAGE,
    network: "bridge",
    commandTimeoutSec: 5,
    memoryMb: 128,
    cpus: 1,
    pidsLimit: 64,
    keepContainer: false,
  });
  try {
    const res = await sandbox.execBash("sleep 10", 1);
    assert.equal(res.timedOut, true);
  } finally {
    await sandbox.dispose();
    await rm(wsDir, { recursive: true, force: true });
  }
  await assert.rejects(() => execFileAsync("docker", ["inspect", sandbox.containerId]));
});

test("Docker E2E smoke: V1 and bare pi baseline produce aligned trace schema, graph Facts, stop event, and readable inspect/compare", async () => {
  await ensureSmokeImage();
  process.env.DRINK_HOST_ONLY_VAR = "host-only-value-123";
  const tmpRunsDir = await mkdtemp(join(tmpdir(), "drink-e2e-"));

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    if (reqUrl.pathname === "/catalog") {
      const body =
        Array.from({ length: 220 }, (_, i) =>
          i + 1 === 150 ? `ITEM-150: region=west` : `ITEM-${i + 1}: region=default`,
        ).join("\n") + "\n";
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(body);
      return;
    }
    if (reqUrl.pathname === "/report") {
      if (reqUrl.searchParams.get("region") === "west") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ok", region: "west" }));
      } else {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "missing_region" }));
      }
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const { port } = server.address() as AddressInfo;
  const endpoint = `http://host.docker.internal:${port}`;

  try {
    const task: TaskConfig = {
      taskId: "smoke-fixture",
      objective: "Find the region label for ITEM-150 in /catalog and confirm GET /report returns 200.",
      target: { name: "local-fixture", endpoints: [endpoint] },
      sandbox: {
        containerMode: "ephemeral",
        image: "drink-smoke-alpine:test",
        network: "bridge",
        addHostGateway: true,
        commandTimeoutSec: 30,
        memoryMb: 256,
        cpus: 1,
        pidsLimit: 128,
        keepContainer: false,
        truncation: { enabled: true, maxLines: 120, headLines: 50, tailLines: 50, maxBytes: 24576 },
      },
      budget: {
        maxTotalBashCalls: 20,
        maxOuterRounds: 4,
        stepBashBudget: 8,
        stepWrapUpGrace: 2,
        maxDecideTurns: 3,
        maxStepTurns: 12,
        maxBaselineTurns: 20,
        maxWallTimeSec: 120,
      },
    };

    // --- V1 Run ---
    const { faux: v1Faux, resolved: v1Model } = buildFauxResolvedModel();
    let v1SpilledPath = "";
    let v1Step = 0;

    v1Faux.setResponses([
      // Decide round 1
      (ctx) => {
        const tools = getCurrentTools(ctx.messages).map((t) => t.name).sort();
        assert.deepEqual(tools, ["plan_step", "stop_task"]);
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("plan_step", {
              objective: "Inspect /catalog and verify /report",
              hypothesis: "ITEM-150 contains the region parameter value",
            }),
            { stopReason: "toolUse" },
          ),
          120,
          40,
        );
      },
      // Execute turn 1: isolation check + bash /catalog (truncated)
      (ctx) => {
        const tools = getCurrentTools(ctx.messages).map((t) => t.name).sort();
        assert.deepEqual(tools, ["bash", "query_graph", "submit_fact"]);
        assert.ok(JSON.stringify(ctx.messages).includes("Find the region label for ITEM-150"));
        v1Step = 1;
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", {
              command:
                `test ! -e /workspace/graph.jsonl && test ! -e /workspace/trace.jsonl && test -z "$DRINK_HOST_ONLY_VAR" && echo "ISOLATION_OK"`,
            }),
            { stopReason: "toolUse" },
          ),
          180,
          30,
        );
      },
      // Execute turn 2: fetch /catalog (>120 lines -> spilled)
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        assert.equal(last?.role, "toolResult");
        assert.ok(JSON.stringify(last.content).includes("ISOLATION_OK"));
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `curl -s ${endpoint}/catalog` }),
            { stopReason: "toolUse" },
          ),
          210,
          25,
        );
      },
      // Execute turn 3: read spilled pointer with grep
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        const text = JSON.stringify(last?.content ?? "");
        const match = text.match(/\/workspace\/\.tool_outputs\/[a-zA-Z0-9._-]+/);
        assert.ok(match, `expected spilled output pointer in: ${text}`);
        v1SpilledPath = match[0];
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `grep -n "ITEM-150" ${v1SpilledPath}` }),
            { stopReason: "toolUse" },
          ),
          350,
          25,
        );
      },
      // Execute turn 4: repeat exact /catalog command (must run, NOT be blocked, mark repeat: true)
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        assert.ok(JSON.stringify(last?.content ?? "").includes("region=west"));
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `curl -s ${endpoint}/catalog` }),
            { stopReason: "toolUse" },
          ),
          380,
          25,
        );
      },
      // Execute turn 5: submit invalid Fact (missing condition/rawObservation/untestedVariants) -> must reject
      () =>
        withUsage(
          fauxAssistantMessage(
            fauxToolCall("submit_fact", {
              claim: "ITEM-150 is west",
              condition: "none",
              rawObservation: "",
              untestedVariants: [],
            }),
            { stopReason: "toolUse" },
          ),
          420,
          30,
        ),
      // Execute turn 6: verify /report?region=west returns 200 and submit valid conditioned Fact
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        assert.equal(last?.role, "toolResult");
        assert.equal(last.isError, true);
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `curl -i -s "${endpoint}/report?region=west"` }),
            { stopReason: "toolUse" },
          ),
          450,
          30,
        );
      },
      // Execute turn 7: valid conditioned Fact with finishStep=true
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        assert.ok(JSON.stringify(last?.content ?? "").includes("200"));
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("submit_fact", {
              claim: "ITEM-150 specifies region=west and GET /report?region=west returns 200 OK",
              condition: "GET /catalog and GET /report?region=west",
              rawObservation: "ITEM-150: region=west; HTTP/1.1 200 OK {\"status\":\"ok\",\"region\":\"west\"}",
              untestedVariants: ["POST /report", "GET /report with missing region"],
              evidenceRefs: [v1SpilledPath],
              finishStep: true,
            }),
            { stopReason: "toolUse" },
          ),
          490,
          60,
        );
      },
      // Decide round 2: clean context contains f001, NOT raw 220-line catalog
      (ctx) => {
        const serialized = JSON.stringify(ctx.messages);
        assert.ok(serialized.includes("f001"));
        assert.ok(!serialized.includes("ITEM-100: region=default"));
        assert.equal(v1Step, 1);
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("stop_task", {
              outcome: "achieved",
              summary: "Verified region=west from /catalog and confirmed HTTP 200 from /report?region=west.",
              supportingFactIds: ["f001"],
            }),
            { stopReason: "toolUse" },
          ),
          190,
          45,
        );
      },
    ]);

    const v1Res = await runV1(task, v1Model, { runsDir: tmpRunsDir, runId: "smoke-v1" });
    assert.equal(v1Res.stopReason, "decider_stop");
    assert.equal(v1Res.outcome, "achieved");
    assert.ok(v1Res.graphPath);

    const v1Graph = await readGraphEvents(v1Res.graphPath);
    const factEvents = v1Graph.filter((e) => e.type === "fact_recorded");
    assert.equal(factEvents.length, 1);
    assert.ok(v1Graph.some((e) => e.type === "stop" && e.reason === "decider_stop"));

    const v1Trace = await readTraceEvents(v1Res.tracePath);
    assert.equal(v1Res.metrics.factConditionCompleteRate, 1);
    assert.equal(v1Res.metrics.submitFactAttempts, 2);
    assert.equal(v1Res.metrics.submitFactAccepted, 1);
    assert.equal(v1Res.metrics.longOutputCount, 2);
    assert.equal(v1Res.metrics.repeatBashCalls, 1);
    assert.ok(v1Res.metrics.tokensBeforeFirstValidFact !== null);

    // --- Baseline Run ---
    const { faux: baseFaux, resolved: baseModel } = buildFauxResolvedModel();
    baseFaux.setResponses([
      (ctx) => {
        const tools = getCurrentTools(ctx.messages).map((t) => t.name);
        assert.deepEqual(tools, ["bash"]);
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `curl -s ${endpoint}/catalog` }),
            { stopReason: "toolUse" },
          ),
          100,
          20,
        );
      },
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        const match = JSON.stringify(last?.content ?? "").match(/\/workspace\/\.tool_outputs\/[a-zA-Z0-9._-]+/);
        assert.ok(match);
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `grep -n "ITEM-150" ${match[0]}` }),
            { stopReason: "toolUse" },
          ),
          400,
          20,
        );
      },
      () =>
        withUsage(
          fauxAssistantMessage(
            fauxToolCall("bash", { command: `curl -s ${endpoint}/catalog` }),
            { stopReason: "toolUse" },
          ),
          460,
          20,
        ),
      () =>
        withUsage(
          fauxAssistantMessage(
            fauxText(
              `Completed baseline check. ${"Detail note ".repeat(48)}VERIFIED_END_MARKER=west.`,
            ),
          ),
          520,
          30,
        ),
    ]);

    const baseRes = await runBaseline(task, baseModel, { runsDir: tmpRunsDir, runId: "smoke-base" });
    assert.equal(baseRes.stopReason, "decider_stop");
    assert.ok(baseRes.summary.includes("VERIFIED_END_MARKER=west"));
    assert.equal(baseRes.metrics.repeatBashCalls, 1);
    assert.equal(baseRes.metrics.longOutputCount, 2);

    const baseTrace = await readTraceEvents(baseRes.tracePath);

    // Verify identical trace event key schema for comparable event types
    for (const type of ["run_start", "llm_call"] as const) {
      const v1Keys = Object.keys(v1Trace.find((e) => e.type === type) ?? {}).sort();
      const baseKeys = Object.keys(baseTrace.find((e) => e.type === type) ?? {}).sort();
      assert.deepEqual(v1Keys, baseKeys, `trace schema keys mismatch for event type=${type}`);
    }
    const v1End = v1Trace.find((e) => e.type === "run_end");
    const baseEnd = baseTrace.find((e) => e.type === "run_end");
    assert.ok(v1End && baseEnd);
    assert.deepEqual(
      Object.keys(v1End).filter((k) => k !== "outcome").sort(),
      Object.keys(baseEnd).filter((k) => k !== "outcome").sort(),
      "trace schema keys mismatch for event type=run_end",
    );
    assert.deepEqual(
      Object.keys(v1End.metrics).sort(),
      Object.keys(baseEnd.metrics).sort(),
      "trace schema keys mismatch for run_end.metrics",
    );
    const v1IsolationEvent = v1Trace.find(
      (e) => e.type === "tool_call" && e.toolName === "bash" && e.argsSummary.includes("test ! -e /workspace/graph.jsonl"),
    );
    assert.ok(v1IsolationEvent && v1IsolationEvent.type === "tool_call");
    assert.ok(v1IsolationEvent.argsDetail?.includes("ISOLATION_OK"));

    const v1BashKeys = Object.keys(
      v1Trace.find((e) => e.type === "tool_call" && e.toolName === "bash" && !e.truncation?.truncated && !e.repeat) ?? {},
    ).filter((k) => k !== "stepId" && k !== "argsDetail").sort();
    const baseBashKeys = Object.keys(
      baseTrace.find((e) => e.type === "tool_call" && e.toolName === "bash" && !e.truncation?.truncated && !e.repeat) ?? {},
    ).filter((k) => k !== "stepId" && k !== "argsDetail").sort();
    assert.deepEqual(v1BashKeys, baseBashKeys, "trace schema keys mismatch for non-truncated bash tool_call");
    const v1TruncKeys = Object.keys(
      v1Trace.find((e) => e.type === "tool_call" && e.toolName === "bash" && e.truncation?.truncated && !e.repeat) ?? {},
    ).filter((k) => k !== "stepId" && k !== "argsDetail").sort();
    const baseTruncKeys = Object.keys(
      baseTrace.find((e) => e.type === "tool_call" && e.toolName === "bash" && e.truncation?.truncated && !e.repeat) ?? {},
    ).filter((k) => k !== "stepId" && k !== "argsDetail").sort();
    assert.deepEqual(v1TruncKeys, baseTruncKeys, "trace schema keys mismatch for truncated bash tool_call");

    // Verify CLI inspect and compare output
    const inspectOut = await execFileAsync(process.execPath, [
      join(process.cwd(), "dist", "cli.js"),
      "inspect",
      v1Res.runDir,
    ]);
    assert.ok(inspectOut.stdout.includes("Drink Run Inspect"));
    assert.ok(inspectOut.stdout.includes("supportingFactIds: f001"));
    assert.ok(inspectOut.stdout.includes("factConditionCompleteRate (graph): 100.0%"));
    assert.ok(inspectOut.stdout.includes("tokenBreakdown:"));
    assert.ok(inspectOut.stdout.includes("postLongOutput dPromptTokens:"));

    const baseInspectOut = await execFileAsync(process.execPath, [
      join(process.cwd(), "dist", "cli.js"),
      "inspect",
      baseRes.runDir,
    ]);
    assert.ok(baseInspectOut.stdout.includes("Action Timeline"));
    assert.ok(baseInspectOut.stdout.includes("curl -s"));

    const compareOut = await execFileAsync(process.execPath, [
      join(process.cwd(), "dist", "cli.js"),
      "compare",
      v1Res.runDir,
      baseRes.runDir,
    ]);
    assert.ok(compareOut.stdout.includes("Drink A/B Structural Comparison"));
    assert.ok(compareOut.stdout.includes("stopReason (outcome)"));
    assert.ok(compareOut.stdout.includes("decideLlmCalls"));
    assert.ok(compareOut.stdout.includes("executeOrBaseLlmCalls"));
    assert.ok(compareOut.stdout.includes("uncachedTokens"));
    assert.ok(compareOut.stdout.includes("dPromptTokens"));
    assert.ok(compareOut.stdout.includes("bashCallsPerMin"));
    assert.ok(compareOut.stdout.includes("## Final Summaries"));
    assert.ok(compareOut.stdout.includes("Verified region=west from /catalog"));
    assert.ok(compareOut.stdout.includes("VERIFIED_END_MARKER=west"));
    assert.ok(compareOut.stdout.includes("structural difference"));
    assert.ok(compareOut.stdout.includes("wall-clock throughput"));
  } finally {
    delete process.env.DRINK_HOST_ONLY_VAR;
    server.close();
    await rm(tmpRunsDir, { recursive: true, force: true });
  }
});

test("Docker E2E Conclude phase & duplicate runId guard", async () => {
  await ensureSmokeImage();
  const tmpRunsDir = await mkdtemp(join(tmpdir(), "drink-conclude-"));
  try {
    const task: TaskConfig = {
      taskId: "conclude-smoke",
      objective: "Run two checks and persist verified findings.",
      target: { name: "local", endpoints: ["http://127.0.0.1:9"] },
      sandbox: {
        containerMode: "ephemeral",
        image: SMOKE_IMAGE,
        network: "bridge",
        commandTimeoutSec: 15,
        memoryMb: 128,
        cpus: 1,
        pidsLimit: 64,
        keepContainer: false,
      },
      budget: {
        maxTotalBashCalls: 10,
        maxOuterRounds: 3,
        stepBashBudget: 2,
        stepWrapUpGrace: 3,
        maxDecideTurns: 2,
        maxStepTurns: 10,
        maxWallTimeSec: 60,
      },
    };

    const { faux, resolved } = buildFauxResolvedModel();
    let sawConcludeToolsPreserved = false;
    faux.setResponses([
      // Decide round 1
      () =>
        withUsage(
          fauxAssistantMessage(
            fauxToolCall("plan_step", {
              objective: "Gather two observations via bash",
              hypothesis: "Step hits stepBashBudget=2 without submitting a fact",
            }),
            { stopReason: "toolUse" },
          ),
          80,
          20,
        ),
      // Execute turn 1: bash 1
      () =>
        withUsage(
          fauxAssistantMessage(fauxToolCall("bash", { command: "echo CHECK_ONE=ok" }), {
            stopReason: "toolUse",
          }),
          100,
          15,
        ),
      // Execute turn 2: bash 2 -> reaches stepBashBudget=2, must trigger Conclude phase!
      () =>
        withUsage(
          fauxAssistantMessage(fauxToolCall("bash", { command: "echo CHECK_TWO=42" }), {
            stopReason: "toolUse",
          }),
          120,
          15,
        ),
      // Conclude grace turn 1: tool list MUST stay unchanged to preserve KV cache; attempt bash to verify beforeToolCall blocks it
      (ctx) => {
        const tools = getCurrentTools(ctx.messages).map((t) => t.name).sort();
        assert.deepEqual(tools, ["bash", "query_graph", "submit_fact"]);
        assert.ok(JSON.stringify(ctx.messages).includes("[CONCLUDE PHASE]"));
        sawConcludeToolsPreserved = true;
        return withUsage(
          fauxAssistantMessage(fauxToolCall("bash", { command: "echo SHOULD_NOT_RUN" }), {
            stopReason: "toolUse",
          }),
          130,
          15,
        );
      },
      // Conclude grace turn 2: previous bash call MUST be blocked; submit invalid Fact to test grace retry
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        assert.equal(last?.role, "toolResult");
        assert.equal(last.isError, true);
        assert.ok(JSON.stringify(last.content).includes("CONCLUDE phase active"));
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("submit_fact", {
              claim: "incomplete fact",
              condition: "none",
              rawObservation: "",
              untestedVariants: [],
            }),
            { stopReason: "toolUse" },
          ),
          140,
          20,
        );
      },
      // Conclude grace turn 3: valid 3-field Fact -> accepted and terminates Execute immediately
      (ctx) => {
        const last = ctx.messages[ctx.messages.length - 1];
        assert.equal(last?.role, "toolResult");
        assert.equal(last.isError, true);
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("submit_fact", {
              claim: "Both shell checks succeeded with CHECK_ONE=ok and CHECK_TWO=42",
              condition: "local container bash commands echo CHECK_ONE and CHECK_TWO",
              rawObservation: "CHECK_ONE=ok; CHECK_TWO=42 (exit=0)",
              untestedVariants: ["external network endpoint check"],
              finishStep: true,
            }),
            { stopReason: "toolUse" },
          ),
          160,
          30,
        );
      },
      // Decide round 2: must see f001 persisted from Conclude phase, then stop
      (ctx) => {
        assert.ok(JSON.stringify(ctx.messages).includes("CHECK_TWO=42"));
        return withUsage(
          fauxAssistantMessage(
            fauxToolCall("stop_task", {
              outcome: "achieved",
              summary: "Conclude phase persisted f001 without losing step results.",
              supportingFactIds: ["f001"],
            }),
            { stopReason: "toolUse" },
          ),
          110,
          20,
        );
      },
    ]);

    const res = await runV1(task, resolved, { runsDir: tmpRunsDir, runId: "conclude-run" });
    assert.equal(sawConcludeToolsPreserved, true);
    assert.equal(res.stopReason, "decider_stop");
    assert.equal(res.metrics.totalBashCalls, 2);
    assert.equal(res.metrics.submitFactAttempts, 2);
    assert.equal(res.metrics.submitFactAccepted, 1);
    assert.equal(res.metrics.factConditionCompleteRate, 1);
    const graphEvents = await readGraphEvents(res.graphPath!);
    assert.equal(graphEvents.filter((e) => e.type === "fact_recorded").length, 1);

    // Duplicate runId without overwrite must throw and leave original trace intact.
    await assert.rejects(
      () => runV1(task, resolved, { runsDir: tmpRunsDir, runId: "conclude-run" }),
      /already contains logs/,
    );

    // Re-running with overwrite: true replaces the directory cleanly.
    faux.setResponses([
      () =>
        withUsage(
          fauxAssistantMessage(
            fauxToolCall("stop_task", {
              outcome: "blocked",
              summary: "Clean overwrite succeeded.",
            }),
            { stopReason: "toolUse" },
          ),
          50,
          10,
        ),
    ]);
    const overwritten = await runV1(task, resolved, {
      runsDir: tmpRunsDir,
      runId: "conclude-run",
      overwrite: true,
    });
    assert.equal(overwritten.metrics.totalLlmCalls, 1);
  } finally {
    await rm(tmpRunsDir, { recursive: true, force: true });
  }
});
