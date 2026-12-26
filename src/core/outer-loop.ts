import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BudgetConfig, ResolvedModelConfig, TaskConfig } from "../types/config.js";
import type { DeciderOutcome, StepNode, StopReasonKind } from "../types/graph.js";
import type { RunResult, SandboxExecutor } from "../types/runtime.js";
import { prepareCapabilityBundle } from "../capabilities/runtime.js";
import { DEFAULT_TRUNCATION_CONFIG } from "../config/loader.js";
import { GraphStore, readGraphEvents } from "../graph/store.js";
import { computeRunMetrics } from "../inspect/metrics.js";
import { runDecide } from "../modes/decide.js";
import { runExecute } from "../modes/execute.js";
import { DockerSandboxExecutor } from "../sandbox/docker.js";
import { readTraceEvents, TraceCollector } from "../trace/collector.js";
import { DefaultBudgetTracker, type RunBudgetController } from "./budget.js";
import type { OperatorHintRequest, RunHintChannel } from "./hint.js";
import type { PauseGate } from "./pause.js";
import { prepareRunDir } from "./run-dir.js";
import type { OperatorHintDelivery, TraceMode, TraceRunEndEvent } from "../types/trace.js";

export interface RunV1Options {
  runsDir?: string;
  runId?: string;
  keepContainer?: boolean;
  overwrite?: boolean;
  signal?: AbortSignal;
  pauseGate?: PauseGate;
  hintChannel?: RunHintChannel;
  budgetController?: RunBudgetController;
  resume?: boolean;
  resumeAddWallTimeSec?: number;
  resumeUnlimited?: boolean;
  onBudgetReady?: (budget: DefaultBudgetTracker) => void;
  /** Optional sandbox factory override for testing. */
  createSandbox?: (runId: string, hostWorkspaceDir: string) => Promise<SandboxExecutor>;
  /** Optional fetch override for testing web_fetch / web_search. */
  fetchImpl?: typeof fetch;
}

/**
 * Minimal Cairn_Y-style V1 outer loop: `Decide -> Execute -> append events`.
 * Normal stop signals are strictly: `decider_stop` and `budget_exceeded`.
 * Supports seamless in-place resume from persisted `graph.jsonl` + `workspace/`.
 * Always appends a terminal `stop` event to `graph.jsonl` and `run_end` to `trace.jsonl`.
 */
export async function runV1(
  task: TaskConfig,
  resolvedModel: ResolvedModelConfig,
  options?: RunV1Options,
): Promise<RunResult> {
  const startedAtMs = Date.now();
  const stamp = new Date(startedAtMs).toISOString().replace(/[:.]/g, "-");
  const runId = options?.runId ?? `${task.taskId}-v1-${stamp}`;
  const runsRoot = resolve(options?.runsDir ?? "runs");
  const runDir = join(runsRoot, runId);
  const graphPath = join(runDir, "graph.jsonl");
  const tracePath = join(runDir, "trace.jsonl");
  const isResume = Boolean(options?.resume);

  let workspaceDir: string;
  let existingGraphEvents: Awaited<ReturnType<typeof readGraphEvents>> = [];
  let existingTraceEvents: Awaited<ReturnType<typeof readTraceEvents>> = [];
  if (isResume) {
    if (!existsSync(graphPath)) {
      throw new Error(`Cannot resume run "${runId}": missing graph.jsonl at ${graphPath}`);
    }
    workspaceDir = join(runDir, "workspace");
    await mkdir(workspaceDir, { recursive: true });
    existingGraphEvents = await readGraphEvents(graphPath);
    existingTraceEvents = existsSync(tracePath) ? await readTraceEvents(tracePath) : [];
  } else {
    workspaceDir = await prepareRunDir(runDir, options?.overwrite);
  }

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

  const graph = new GraphStore(graphPath, runId, existingGraphEvents);
  const trace = new TraceCollector(tracePath, runId, "v1", existingTraceEvents);
  const goalId = graph.getState().goal?.goalId ?? "g001";

  let effectiveBudget: BudgetConfig = { ...task.budget };
  let priorActiveElapsedMs = 0;
  let priorOuterRounds = 0;
  let priorTotalBashCalls = 0;
  let priorTotalTokens = 0;
  let resumedAddedWallTimeSec = 0;
  let resumedUnlimited = false;

  if (isResume) {
    const lastRunEnd = [...existingTraceEvents]
      .reverse()
      .find((e): e is TraceRunEndEvent => e.type === "run_end");
    const priorMetrics = computeRunMetrics(existingTraceEvents, existingGraphEvents);
    priorActiveElapsedMs = lastRunEnd?.metrics.wallTimeMs ?? priorMetrics.wallTimeMs;
    priorTotalBashCalls = priorMetrics.totalBashCalls;
    priorTotalTokens = trace.getCumulativeTokens();
    const gState = graph.getState();
    for (const sid of gState.stepOrder) {
      priorOuterRounds = Math.max(priorOuterRounds, gState.steps[sid]?.outerRound ?? 0);
    }
    for (const ev of existingTraceEvents) {
      if (ev.type === "llm_call" || ev.type === "round_boundary") {
        priorOuterRounds = Math.max(priorOuterRounds, ev.outerRound);
      }
    }
    priorOuterRounds = Math.max(priorOuterRounds, gState.stop?.outerRoundsCompleted ?? 0);

    if (options?.resumeUnlimited || options?.resumeAddWallTimeSec === 0) {
      effectiveBudget.maxWallTimeSec = 0;
      resumedUnlimited = true;
      options?.budgetController?.setUnlimitedWallTime();
    } else {
      const addSec =
        options?.resumeAddWallTimeSec && options.resumeAddWallTimeSec > 0
          ? Math.floor(options.resumeAddWallTimeSec)
          : 900;
      resumedAddedWallTimeSec = addSec;
      effectiveBudget.maxWallTimeSec = Math.ceil(priorActiveElapsedMs / 1000) + addSec;
    }
    if (
      effectiveBudget.maxOuterRounds !== undefined &&
      priorOuterRounds >= effectiveBudget.maxOuterRounds
    ) {
      delete effectiveBudget.maxOuterRounds;
    }
    if (
      effectiveBudget.maxTotalBashCalls !== undefined &&
      priorTotalBashCalls >= effectiveBudget.maxTotalBashCalls
    ) {
      delete effectiveBudget.maxTotalBashCalls;
    }
    if (
      effectiveBudget.maxTotalTokens !== undefined &&
      priorTotalTokens >= effectiveBudget.maxTotalTokens
    ) {
      delete effectiveBudget.maxTotalTokens;
    }
  }

  await writeFile(
    join(runDir, "task.snapshot.json"),
    JSON.stringify(
      {
        runId,
        arch: "v1",
        task: {
          ...task,
          sandbox: effectiveSandboxCfg,
          budget: effectiveBudget,
          capabilities: capBundle.config,
        },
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

  const budget = new DefaultBudgetTracker(effectiveBudget, {
    startedAtMs,
    ...(options?.pauseGate ? { pauseGate: options.pauseGate } : {}),
    ...(options?.budgetController ? { controller: options.budgetController } : {}),
    priorActiveElapsedMs,
    priorOuterRounds,
    priorTotalBashCalls,
    priorTotalTokens,
  });
  options?.onBudgetReady?.(budget);

  let sandbox: SandboxExecutor | undefined;
  let stopReason: StopReasonKind = "budget_exceeded";
  let outcome: DeciderOutcome | undefined;
  let summary = "";
  let supportingFactIds: string[] = [];

  try {
    sandbox = options?.createSandbox
      ? await options.createSandbox(runId, workspaceDir)
      : await DockerSandboxExecutor.create(runId, workspaceDir, effectiveSandboxCfg);

    if (isResume) {
      await graph.append({
        type: "run_resumed",
        addedWallTimeSec: resumedAddedWallTimeSec,
        unlimited: resumedUnlimited,
      });
      await trace.emit({
        type: "run_resumed",
        addedWallTimeSec: resumedAddedWallTimeSec,
        unlimited: resumedUnlimited,
      });
    } else {
      await graph.append({
        type: "goal_init",
        goalId,
        taskId: task.taskId,
        objective: task.objective,
        target: task.target,
      });

      await trace.emit({
        type: "run_start",
        taskId: task.taskId,
        modelProfileId: resolvedModel.profileId,
        provider: resolvedModel.model.provider,
        modelId: resolvedModel.model.id,
        budget: {
          ...(effectiveBudget.maxTotalBashCalls !== undefined
            ? { maxTotalBashCalls: effectiveBudget.maxTotalBashCalls }
            : {}),
          ...(effectiveBudget.maxOuterRounds !== undefined
            ? { maxOuterRounds: effectiveBudget.maxOuterRounds }
            : {}),
          ...(effectiveBudget.stepBashBudget !== undefined
            ? { stepBashBudget: effectiveBudget.stepBashBudget }
            : {}),
          ...(effectiveBudget.stepWrapUpGrace !== undefined
            ? { stepWrapUpGrace: effectiveBudget.stepWrapUpGrace }
            : {}),
          ...(effectiveBudget.maxStepTurns !== undefined
            ? { maxStepTurns: effectiveBudget.maxStepTurns }
            : {}),
          ...(effectiveBudget.maxWallTimeSec !== undefined
            ? { maxWallTimeSec: effectiveBudget.maxWallTimeSec }
            : {}),
          ...(effectiveBudget.maxTotalTokens !== undefined
            ? { maxTotalTokens: effectiveBudget.maxTotalTokens }
            : {}),
        },
        truncationEnabled:
          effectiveSandboxCfg.truncation?.enabled ?? DEFAULT_TRUNCATION_CONFIG.enabled,
        truncationMaxLines:
          effectiveSandboxCfg.truncation?.maxLines ?? DEFAULT_TRUNCATION_CONFIG.maxLines,
        capabilities: capBundle.flags,
      });
    }

    const persistHints = async (
      hints: readonly OperatorHintRequest[],
      ctx: {
        mode: TraceMode;
        outerRound: number;
        stepId?: string;
        deliveredVia: OperatorHintDelivery;
      },
    ): Promise<void> => {
      for (const h of hints) {
        await graph.append({
          type: "operator_hint",
          hintId: h.hintId,
          outerRound: ctx.outerRound,
          ...(ctx.stepId ? { stepId: ctx.stepId } : {}),
          text: h.text,
          replanNow: h.replanNow,
          deliveredVia: ctx.deliveredVia,
        });
        await trace.emit({
          type: "operator_hint",
          hintId: h.hintId,
          mode: ctx.mode,
          outerRound: ctx.outerRound,
          ...(ctx.stepId ? { stepId: ctx.stepId } : {}),
          text: h.text,
          replanNow: h.replanNow,
          deliveredVia: ctx.deliveredVia,
        });
      }
    };

    while (true) {
      await options?.pauseGate?.waitIfPaused(options?.signal);

      if (options?.signal?.aborted) {
        stopReason = "aborted";
        summary = "Run aborted by signal.";
        break;
      }

      if (budget.isExceeded()) {
        stopReason = "budget_exceeded";
        summary = budget.snapshot().exceededReason ?? "Budget exceeded before Decide.";
        break;
      }

      budget.recordOuterRound();
      const outerRound = budget.snapshot().outerRounds;

      if (options?.hintChannel?.hasPending()) {
        const pendingHints = options.hintChannel.drain();
        await persistHints(pendingHints, {
          mode: "decide",
          outerRound,
          deliveredVia: "decide_projection",
        });
      }

      // Phase 1: Serial Decide from clean graph projection.
      const decideRes = await runDecide({
        outerRound,
        graphState: graph.getState(),
        budgetConfig: task.budget,
        resolvedModel,
        budget,
        trace,
        signal: options?.signal,
        ...(options?.pauseGate ? { pauseGate: options.pauseGate } : {}),
        ...(capBundle.decideSummaryLines.length > 0
          ? { capabilityLines: capBundle.decideSummaryLines }
          : {}),
      });

      await trace.emit({
        type: "round_boundary",
        outerRound,
        phase: "decide_end",
        cumulativeTotalTokens: trace.getCumulativeTokens(),
      });

      if (options?.signal?.aborted) {
        stopReason = "aborted";
        summary = "Run aborted during Decide.";
        break;
      }

      if (!decideRes.decision) {
        if (decideRes.budgetExceeded || budget.isRunBudgetExceeded()) {
          stopReason = "budget_exceeded";
          summary = budget.snapshot().exceededReason ?? "Budget exceeded during Decide.";
        } else {
          stopReason = "error";
          summary = decideRes.errorMessage ?? "Decide failed to produce a valid decision.";
        }
        break;
      }

      if (!budget.isRunBudgetExceeded() && options?.hintChannel?.hasPending()) {
        const shouldReplanNow =
          options.hintChannel.hasReplanPending() ||
          (decideRes.decision.kind === "stop_task" &&
            decideRes.decision.outcome !== "achieved");
        if (shouldReplanNow) {
          continue;
        }
      }

      if (decideRes.decision.kind === "stop_task") {
        stopReason = "decider_stop";
        outcome = decideRes.decision.outcome;
        summary = decideRes.decision.summary;
        supportingFactIds = decideRes.decision.supportingFactIds;
        break;
      }

      // Outer loop appends step_planned before dispatching Execute.
      const stepId = graph.nextStepId();
      await graph.append({
        type: "step_planned",
        stepId,
        goalId,
        outerRound,
        objective: decideRes.decision.objective,
        hypothesis: decideRes.decision.hypothesis,
        basedOnFactIds: decideRes.decision.basedOnFactIds,
      });

      const stepNode = graph.getState().steps[stepId] as StepNode;

      await options?.pauseGate?.waitIfPaused(options?.signal);
      if (options?.signal?.aborted) {
        stopReason = "aborted";
        summary = "Run aborted before Execute.";
        break;
      }

      // Phase 2: Execute with read-only graph view.
      const execRes = await runExecute({
        step: stepNode,
        target: task.target,
        budgetConfig: task.budget,
        graphView: graph.asReadOnlyView(),
        resolvedModel,
        sandbox,
        budget,
        trace,
        signal: options?.signal,
        ...(options?.pauseGate ? { pauseGate: options.pauseGate } : {}),
        ...(options?.hintChannel
          ? { hintChannel: options.hintChannel, onHintsDelivered: persistHints }
          : {}),
        ...(capBundle.tools.length > 0 ? { extraTools: capBundle.tools } : {}),
        ...(capBundle.executePromptSection
          ? { capabilityPromptSection: capBundle.executePromptSection }
          : {}),
      });

      // Phase 3: Outer loop atomically persists validated Facts and step completion.
      const recordedFactIds: string[] = [];
      for (const factInput of execRes.stagedFacts) {
        const factId = graph.nextFactId();
        await graph.append({
          type: "fact_recorded",
          factId,
          stepId,
          outerRound,
          claim: factInput.claim,
          condition: factInput.condition,
          rawObservation: factInput.rawObservation,
          untestedVariants: factInput.untestedVariants,
          ...(factInput.evidenceRefs ? { evidenceRefs: factInput.evidenceRefs } : {}),
        });
        recordedFactIds.push(factId);
      }

      await graph.append({
        type: "step_completed",
        stepId,
        outerRound,
        status: execRes.status,
        summary: execRes.summary,
        factIds: recordedFactIds,
        attempts: execRes.attempts,
      });

      await trace.emit({
        type: "round_boundary",
        outerRound,
        phase: "execute_end",
        stepId,
        recordedFactIds,
        cumulativeTotalTokens: trace.getCumulativeTokens(),
      });

      if (options?.signal?.aborted) {
        stopReason = "aborted";
        summary = "Run aborted during Execute.";
        break;
      }

      if (execRes.budgetExceeded || budget.isRunBudgetExceeded()) {
        stopReason = "budget_exceeded";
        summary = budget.snapshot().exceededReason ?? "Budget exceeded during Execute.";
        break;
      }
    }
  } catch (err) {
    stopReason = options?.signal?.aborted ? "aborted" : "error";
    summary = err instanceof Error ? err.message : String(err);
  } finally {
    await sandbox?.dispose();
  }

  const finalBudget = budget.snapshot();
  await graph.append({
    type: "stop",
    reason: stopReason,
    ...(outcome !== undefined ? { outcome } : {}),
    summary,
    supportingFactIds,
    outerRoundsCompleted: finalBudget.outerRounds,
    totalTokensUsed: trace.getCumulativeTokens(),
  });

  const wallTimeMs = finalBudget.elapsedMs;
  const metrics = computeRunMetrics(trace.getAllEvents(), graph.getEvents(), wallTimeMs);

  await trace.emit({
    type: "run_end",
    stopReason,
    ...(outcome !== undefined ? { outcome } : {}),
    summary,
    metrics,
  });

  await writeFile(
    join(runDir, "summary.json"),
    JSON.stringify(
      { runId, arch: "v1", taskId: task.taskId, stopReason, outcome, summary, metrics },
      null,
      2,
    ),
    "utf8",
  );

  return {
    runId,
    runDir,
    graphPath,
    tracePath,
    stopReason,
    ...(outcome !== undefined ? { outcome } : {}),
    summary,
    metrics,
  };
}
