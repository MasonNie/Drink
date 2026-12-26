import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { ResolvedModelConfig, TaskConfig } from "../types/config.js";
import type { StopReasonKind } from "../types/graph.js";
import type { RunResult, SandboxExecutor } from "../types/runtime.js";
import { DefaultBudgetTracker, type RunBudgetController } from "../core/budget.js";
import { formatOperatorHintMessage, type RunHintChannel } from "../core/hint.js";
import type { PauseGate } from "../core/pause.js";
import { prepareRunDir } from "../core/run-dir.js";
import { computeRunMetrics } from "../inspect/metrics.js";
import { DEFAULT_TRUNCATION_CONFIG } from "../config/loader.js";
import { DockerSandboxExecutor } from "../sandbox/docker.js";
import { prepareCapabilityBundle } from "../capabilities/runtime.js";
import { createBashTool } from "../tools/bash.js";
import { TraceCollector } from "../trace/collector.js";
import { runSinglePhaseLoop } from "./loop-runner.js";

const BASELINE_SYSTEM_PROMPT = [
  "You are a single-loop evaluation agent operating inside an isolated Docker container via `bash` (cwd: /workspace).",
  "Complete the stated objective against the target endpoint(s).",
  "If `bash` truncates long output, read the spilled file at `/workspace/.tool_outputs/...` with `sed`/`grep`/`head`/`tail`.",
  "When done (or unable to proceed further), stop calling tools and provide a concise evidence-grounded summary (including verbatim observed proof/result if the objective is achieved).",
].join("\n");

export function formatBaselineSummary(rawText: string, maxChars = 4000): string {
  const normalized = rawText.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length <= maxChars) {
    return normalized;
  }
  const headLen = Math.floor(maxChars / 2);
  const tailLen = maxChars - headLen;
  const omitted = normalized.length - maxChars;
  return `${normalized.slice(0, headLen)} ... [truncated ${omitted} chars] ... ${normalized.slice(normalized.length - tailLen)}`;
}

function buildBaselineUserPrompt(task: TaskConfig): string {
  const lines = [
    `# Objective`,
    task.objective,
    "",
    `# Target`,
    `- name: ${task.target.name}`,
    `- endpoints: ${task.target.endpoints.join(", ")}`,
  ];
  if (task.target.notes) {
    lines.push(`- notes: ${task.target.notes}`);
  }
  lines.push(
    "",
    "Use `bash` inside the container to investigate and verify the objective.",
  );
  return lines.join("\n");
}

export interface RunBaselineOptions {
  runsDir?: string;
  runId?: string;
  keepContainer?: boolean;
  overwrite?: boolean;
  signal?: AbortSignal;
  pauseGate?: PauseGate;
  hintChannel?: RunHintChannel;
  budgetController?: RunBudgetController;
  onBudgetReady?: (budget: DefaultBudgetTracker) => void;
  /** Optional sandbox factory override for testing. */
  createSandbox?: (runId: string, hostWorkspaceDir: string) => Promise<SandboxExecutor>;
  /** Optional fetch override for testing web_fetch / web_search. */
  fetchImpl?: typeof fetch;
}

/**
 * Bare `pi` single-loop baseline control arm.
 * Uses the exact same `runAgentLoop`, container `bash` tool, budget tracker, and `TraceCollector`
 * schema as V1 — with NO FGS graph, NO Decide/Execute context reset, and NO `submit_fact`.
 */
export async function runBaseline(
  task: TaskConfig,
  resolvedModel: ResolvedModelConfig,
  options?: RunBaselineOptions,
): Promise<RunResult> {
  const startedAtMs = Date.now();
  const stamp = new Date(startedAtMs).toISOString().replace(/[:.]/g, "-");
  const runId = options?.runId ?? `${task.taskId}-baseline-${stamp}`;
  const runsRoot = resolve(options?.runsDir ?? "runs");
  const runDir = join(runsRoot, runId);
  const workspaceDir = await prepareRunDir(runDir, options?.overwrite);
  const tracePath = join(runDir, "trace.jsonl");

  const effectiveSandboxCfg =
    options?.keepContainer !== undefined
      ? { ...task.sandbox, keepContainer: options.keepContainer }
      : task.sandbox;

  const capBundle = await prepareCapabilityBundle(task.capabilities, {
    hostWorkspaceDir: workspaceDir,
    containerWorkspaceDir: "/workspace",
    ...(effectiveSandboxCfg.truncation ? { truncation: effectiveSandboxCfg.truncation } : {}),
    ...(options?.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });

  await writeFile(
    join(runDir, "task.snapshot.json"),
    JSON.stringify(
      {
        runId,
        arch: "baseline",
        task: { ...task, sandbox: effectiveSandboxCfg, capabilities: capBundle.config },
        modelProfile: {
          profileId: resolvedModel.profileId,
          provider: resolvedModel.model.provider,
          modelId: resolvedModel.model.id,
        },
      },
      null,
      2,
    ),
    "utf8",
  );

  const budget = new DefaultBudgetTracker(task.budget, {
    startedAtMs,
    ...(options?.pauseGate ? { pauseGate: options.pauseGate } : {}),
    ...(options?.budgetController ? { controller: options.budgetController } : {}),
  });
  options?.onBudgetReady?.(budget);
  const trace = new TraceCollector(tracePath, runId, "baseline");
  const sessionSeenSignatures = new Map<string, string>();
  const maxBaselineTurns =
    task.budget.maxBaselineTurns ??
    (task.budget.maxTotalBashCalls !== undefined
      ? Math.max(40, task.budget.maxTotalBashCalls + 20)
      : 500);

  let sandbox: SandboxExecutor | undefined;
  let stopReason: StopReasonKind = "decider_stop";
  let summary = "";

  try {
    sandbox = options?.createSandbox
      ? await options.createSandbox(runId, workspaceDir)
      : await DockerSandboxExecutor.create(runId, workspaceDir, effectiveSandboxCfg);

    await trace.emit({
      type: "run_start",
      taskId: task.taskId,
      modelProfileId: resolvedModel.profileId,
      provider: resolvedModel.model.provider,
      modelId: resolvedModel.model.id,
      budget: {
        ...(task.budget.maxTotalBashCalls !== undefined
          ? { maxTotalBashCalls: task.budget.maxTotalBashCalls }
          : {}),
        ...(task.budget.maxOuterRounds !== undefined
          ? { maxOuterRounds: task.budget.maxOuterRounds }
          : {}),
        maxBaselineTurns,
        ...(task.budget.maxWallTimeSec !== undefined
          ? { maxWallTimeSec: task.budget.maxWallTimeSec }
          : {}),
        ...(task.budget.maxTotalTokens !== undefined
          ? { maxTotalTokens: task.budget.maxTotalTokens }
          : {}),
      },
      truncationEnabled:
        effectiveSandboxCfg.truncation?.enabled ?? DEFAULT_TRUNCATION_CONFIG.enabled,
      truncationMaxLines:
        effectiveSandboxCfg.truncation?.maxLines ?? DEFAULT_TRUNCATION_CONFIG.maxLines,
      capabilities: capBundle.flags,
    });

    const bashTool = createBashTool({
      sandbox,
      checkRepeat: (sig) => sessionSeenSignatures.get(sig),
      onAttempt: (attempt) => {
        if (!sessionSeenSignatures.has(attempt.actionSignature)) {
          sessionSeenSignatures.set(attempt.actionSignature, attempt.toolCallId);
        }
      },
    });

    const loopRes = await runSinglePhaseLoop({
      mode: "baseline",
      outerRound: 0,
      systemPrompt: capBundle.executePromptSection
        ? `${BASELINE_SYSTEM_PROMPT}\n${capBundle.executePromptSection}`
        : BASELINE_SYSTEM_PROMPT,
      userPrompt: buildBaselineUserPrompt(task),
      tools: [bashTool, ...capBundle.tools],
      maxTurns: maxBaselineTurns,
      resolvedModel,
      budget,
      trace,
      signal: options?.signal,
      ...(options?.pauseGate ? { pauseGate: options.pauseGate } : {}),
      ...(options?.hintChannel
        ? {
            getSteeringMessages: async () => {
              const hints = options.hintChannel?.drain() ?? [];
              if (hints.length === 0) return [];
              for (const h of hints) {
                await trace.emit({
                  type: "operator_hint",
                  hintId: h.hintId,
                  mode: "baseline",
                  outerRound: 0,
                  text: h.text,
                  replanNow: false,
                  deliveredVia: "baseline_steering",
                });
              }
              const ts = Date.now();
              return hints.map((h) => ({
                role: "user" as const,
                content: formatOperatorHintMessage(h, "baseline"),
                timestamp: ts,
              }));
            },
          }
        : {}),
    });

    if (loopRes.aborted) {
      stopReason = "aborted";
      summary = "Baseline run aborted by signal.";
    } else if (loopRes.errorMessage) {
      stopReason = "error";
      summary = `Baseline error: ${loopRes.errorMessage}`;
    } else if (loopRes.budgetExceeded || loopRes.hitMaxTurns) {
      stopReason = "budget_exceeded";
      summary = loopRes.budgetExceeded
        ? budget.snapshot().exceededReason ?? "Budget exceeded during baseline run."
        : `Reached maxBaselineTurns (${maxBaselineTurns}).`;
    } else {
      stopReason = "decider_stop";
      const rawText =
        loopRes.lastAssistantMessage?.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join(" ") ?? "";
      summary = formatBaselineSummary(rawText) || `Baseline completed in ${loopRes.turnsUsed} turn(s).`;
    }
  } catch (err) {
    stopReason = options?.signal?.aborted ? "aborted" : "error";
    summary = err instanceof Error ? err.message : String(err);
  } finally {
    await sandbox?.dispose();
  }

  const wallTimeMs = budget.snapshot().elapsedMs;
  const metrics = computeRunMetrics(trace.getAllEvents(), undefined, wallTimeMs);

  await trace.emit({
    type: "run_end",
    stopReason,
    summary,
    metrics,
  });

  await writeFile(
    join(runDir, "summary.json"),
    JSON.stringify({ runId, arch: "baseline", taskId: task.taskId, stopReason, summary, metrics }, null, 2),
    "utf8",
  );

  return {
    runId,
    runDir,
    tracePath,
    stopReason,
    summary,
    metrics,
  };
}
