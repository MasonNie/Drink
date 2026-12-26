import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  formatOperatorHintMessage,
  type OperatorHintRequest,
  type RunHintChannel,
} from "../core/hint.js";
import type { PauseGate } from "../core/pause.js";
import type { BudgetConfig, ResolvedModelConfig, TargetSpec } from "../types/config.js";
import type {
  ActionAttemptRecord,
  ConditionalFactInput,
  StepCompletionStatus,
  StepNode,
} from "../types/graph.js";
import type {
  BudgetTracker,
  ExecuteOutcome,
  ReadOnlyGraphView,
  SandboxExecutor,
  SubmitFactToolDetails,
} from "../types/runtime.js";
import type { OperatorHintDelivery, TraceMode } from "../types/trace.js";
import { createBashTool } from "../tools/bash.js";
import { createQueryGraphTool } from "../tools/query-graph.js";
import { createSubmitFactTool } from "../tools/submit-fact.js";
import type { TraceCollector } from "../trace/collector.js";
import { runSinglePhaseLoop } from "./loop-runner.js";

function buildExecuteSystemPrompt(stepBashBudget: number, stepWrapUpGrace: number): string {
  return [
    "You are the Execute worker in a dual-mode FGS evaluation agent running against an authorized lab environment.",
    "You complete ONE assigned Step inside an isolated Docker container via `bash` (cwd: /workspace).",
    "The FGS graph is READ-ONLY (`query_graph`). Record verified observations via `submit_fact`; the outer loop persists accepted Facts after this step finishes.",
    "Guidelines:",
    "1. Keep each Step bounded: as soon as you directly satisfy the Overall Goal (include verbatim proof in `rawObservation`), obtain a confirmed incremental finding, OR hit a confirmed blocker, call `submit_fact` with `finishStep: true` immediately; do not idle-wait inside `bash`. Leave follow-up branches to Decide.",
    `2. Step exploration budget: ${stepBashBudget} \`bash\` calls. When this budget is reached, the loop enters a read-only CONCLUDE phase (${stepWrapUpGrace} grace turn(s)) where \`bash\` and \`query_graph\` are blocked and only \`submit_fact\` is accepted so your findings are never lost.`,
    "3. If `bash` truncates long output, read the spilled file at `/workspace/.tool_outputs/...` with targeted `sed`/`grep`/`head`/`tail` commands.",
    "4. Keep `claim` and `rawObservation` concise, incremental, and strictly scoped to `condition` — record only new observations from this step, reference `/workspace` files instead of repeating earlier facts or large blobs, and never generalize one untested/negative variant into a blanket claim that an entire category is negative or exhausted.",
    "5. Every `submit_fact` call MUST include all three semantic fields:",
    "   - `condition`: exact request/auth/method/path/parameter variant tested",
    "   - `rawObservation`: verbatim status code, header/body excerpt, or command output snippet",
    "   - `untestedVariants`: 1–3 concise local scope boundaries for this Fact's exact `condition` (even when the Overall Goal is already satisfied, list concrete untested paths/methods/auth states — never pass `[]` or placeholders like `\"none\"` / `\"无\"`; do NOT copy open hypotheses or plans from earlier steps)",
    "6. If you receive a `[CONCLUDE PHASE]` instruction, stop exploring immediately and call `submit_fact` with `finishStep: true`.",
  ].join("\n");
}

function buildConcludePrompt(
  stepBashCalls: number,
  stepWrapUpGrace: number,
  reason: "budget" | "operator_replan" | "wall_timeout" = "budget",
): string {
  const lead =
    reason === "operator_replan"
      ? `An operator hint requested immediate replanning in Decide after ${stepBashCalls} bash call(s). Stop exploring this step now.`
      : reason === "wall_timeout"
        ? `Global budget or wall-clock limit reached after ${stepBashCalls} bash call(s). Stop exploring immediately and save your observed findings before stopping.`
        : `Exploration ended after ${stepBashCalls} bash call(s) with unrecorded findings in this step.`;
  return [
    `[CONCLUDE PHASE]`,
    lead,
    `\`bash\` and \`query_graph\` are now BLOCKED (only \`submit_fact\` is accepted, ${stepWrapUpGrace} grace turn(s)).`,
    "Do NOT speculate or invent results. Immediately call `submit_fact` with `finishStep: true` to persist concise incremental findings actually observed in this step:",
    "- `claim`: concise factual summary strictly scoped to `condition` (never generalize a local negative into a blanket negative or exhausted claim; reference `/workspace` files for saved artifacts)",
    "- `condition`: exact request/auth/method/path/command variant tested",
    "- `rawObservation`: verbatim status code, header/body excerpt, or command output snippet",
    "- `untestedVariants`: 1–3 concise local scope boundaries for this exact condition (even if the goal is satisfied, never pass `[]` or placeholders like `\"none\"`/`\"无\"`; do not copy old step plans)",
  ].join("\n");
}

export interface RunExecuteOptions {
  step: StepNode;
  target: TargetSpec;
  budgetConfig: BudgetConfig;
  graphView: ReadOnlyGraphView;
  resolvedModel: ResolvedModelConfig;
  sandbox: SandboxExecutor;
  budget: BudgetTracker;
  trace: TraceCollector;
  signal?: AbortSignal;
  pauseGate?: PauseGate;
  hintChannel?: RunHintChannel;
  extraTools?: Array<AgentTool<any, any>>;
  capabilityPromptSection?: string;
  onHintsDelivered?: (
    hints: readonly OperatorHintRequest[],
    ctx: {
      mode: TraceMode;
      outerRound: number;
      stepId?: string;
      deliveredVia: OperatorHintDelivery;
    },
  ) => Promise<void>;
}

function buildExecuteUserPrompt(
  step: StepNode,
  target: TargetSpec,
  graphView: ReadOnlyGraphView,
): string {
  const state = graphView.getState();
  const lines: string[] = [];
  if (state.goal) {
    lines.push("# Overall Goal", `- objective: ${state.goal.objective}`, "");
  }
  lines.push(
    `# Assigned Step: ${step.stepId} (round ${step.outerRound})`,
    `- objective: ${step.objective}`,
    `- hypothesis: ${step.hypothesis}`,
    `- target: ${target.name} (${target.endpoints.join(", ")})`,
  );
  if (target.notes) {
    lines.push(`- targetNotes: ${target.notes}`);
  }
  if (state.factOrder.length > 0) {
    const range =
      state.factOrder.length === 1
        ? state.factOrder[0]
        : `${state.factOrder[0]}..${state.factOrder[state.factOrder.length - 1]}`;
    lines.push(
      `- graphSummary: ${state.factOrder.length} confirmed fact(s) recorded (${range}); only \`basedOnFactIds\` are expanded below — call \`query_graph\` if you need earlier facts or artifacts.`,
    );
  }

  if (step.basedOnFactIds.length > 0) {
    lines.push("", "# Relevant Confirmed Facts");
    for (const fid of step.basedOnFactIds) {
      const f = state.facts[fid];
      if (!f) continue;
      lines.push(`- [${f.factId}] ${f.claim}`);
      lines.push(`  - condition: ${f.condition}`);
      lines.push(`  - rawObservation: ${f.rawObservation}`);
      lines.push(`  - untestedVariants: ${f.untestedVariants.join(" | ")}`);
    }
  }

  lines.push(
    "",
    "Run this step using `bash` (and `query_graph` if you need other graph details). When you have verifiable evidence or hit a confirmed blocker, submit conditioned Fact(s) via `submit_fact` with `finishStep: true`.",
  );
  return lines.join("\n");
}

/**
 * Execute mode: read-only graph view, fresh per-step context.
 * Strictly exposes 3 tools: `bash`, `query_graph`, `submit_fact`.
 * Inspired by Ncode's tool-call budget + Cairn-Y's read-only conclude phase, when exploration
 * stops with unrecorded bash findings, the loop enters a CONCLUDE phase for up to
 * `stepWrapUpGrace` turns. Tool declarations stay unchanged to preserve KV-cache prefix hits,
 * while `beforeToolCall` hard-blocks non-`submit_fact` calls so confirmed evidence is committed
 * back to `graph.jsonl`.
 */
export async function runExecute(opts: RunExecuteOptions): Promise<ExecuteOutcome> {
  const stepBashBudget = opts.budgetConfig.stepBashBudget ?? 15;
  const maxStepTurns = opts.budgetConfig.maxStepTurns ?? Math.max(stepBashBudget + 10, 25);
  const stepWrapUpGrace = opts.budgetConfig.stepWrapUpGrace ?? 2;

  const stagedFacts: ConditionalFactInput[] = [];
  const attempts: ActionAttemptRecord[] = [];
  const stepSeenSignatures = new Map<string, string>();

  let stepBashCalls = 0;
  let bashCallsSinceLastFact = 0;
  let inConcludePhase = false;
  let concludeNoticeSent = false;
  let concludeTurnsUsed = 0;
  let stepFinishedExplicitly = false;
  let replanTriggered = false;
  let concludeReason: "budget" | "operator_replan" | "wall_timeout" = "budget";
  let concludeGraceLimit = stepWrapUpGrace;

  const consumeReplanHintsIfPending = async (): Promise<boolean> => {
    if (replanTriggered) return true;
    if (!opts.hintChannel?.hasReplanPending()) return false;
    replanTriggered = true;
    concludeReason = "operator_replan";
    const hints = opts.hintChannel.drain();
    if (hints.length > 0) {
      await opts.onHintsDelivered?.(hints, {
        mode: "execute",
        outerRound: opts.step.outerRound,
        stepId: opts.step.stepId,
        deliveredVia: "execute_replan",
      });
    }
    return true;
  };

  const bashTool = createBashTool({
    sandbox: opts.sandbox,
    checkRepeat: (sig) => opts.graphView.hasSeenSignature(sig) ?? stepSeenSignatures.get(sig),
    onAttempt: (attempt) => {
      attempts.push(attempt);
      stepBashCalls += 1;
      bashCallsSinceLastFact += 1;
      if (!stepSeenSignatures.has(attempt.actionSignature)) {
        stepSeenSignatures.set(attempt.actionSignature, opts.step.stepId);
      }
    },
  });

  const queryGraphTool = createQueryGraphTool(opts.graphView);

  const submitFactTool = createSubmitFactTool({
    onAccepted: (fact) => {
      stagedFacts.push(fact);
      bashCallsSinceLastFact = 0;
    },
  });

  const loopRes = await runSinglePhaseLoop({
    mode: "execute",
    outerRound: opts.step.outerRound,
    stepId: opts.step.stepId,
    systemPrompt: opts.capabilityPromptSection
      ? `${buildExecuteSystemPrompt(stepBashBudget, stepWrapUpGrace)}\n${opts.capabilityPromptSection}`
      : buildExecuteSystemPrompt(stepBashBudget, stepWrapUpGrace),
    userPrompt: buildExecuteUserPrompt(opts.step, opts.target, opts.graphView),
    tools: [bashTool, queryGraphTool, submitFactTool, ...(opts.extraTools ?? [])],
    maxTurns: maxStepTurns + stepWrapUpGrace,
    resolvedModel: opts.resolvedModel,
    budget: opts.budget,
    trace: opts.trace,
    signal: opts.signal,
    ...(opts.pauseGate ? { pauseGate: opts.pauseGate } : {}),
    beforeToolCall: async ({ toolCall }) => {
      await consumeReplanHintsIfPending();
      if ((inConcludePhase || replanTriggered) && toolCall.name !== "submit_fact") {
        return {
          block: true,
          reason: replanTriggered
            ? "Operator requested immediate replanning in Decide: stop exploring and call submit_fact with finishStep=true now."
            : "CONCLUDE phase active: exploration tools are disabled. Call submit_fact with finishStep=true now.",
        };
      }
      return undefined;
    },
    afterToolCall: async ({ toolCall, isError, result }) => {
      if (toolCall.name === "submit_fact" && !isError) {
        const details = result.details as SubmitFactToolDetails | undefined;
        if (details?.finishStep) {
          stepFinishedExplicitly = true;
        }
        if (inConcludePhase) {
          return { terminate: true };
        }
      }
      return undefined;
    },
    ...(opts.hintChannel
      ? {
          getSteeringMessages: async () => {
            if (
              inConcludePhase ||
              replanTriggered ||
              stepFinishedExplicitly ||
              !opts.hintChannel ||
              opts.hintChannel.hasReplanPending()
            ) {
              return [];
            }
            const hints = opts.hintChannel.drain();
            if (hints.length === 0) return [];
            await opts.onHintsDelivered?.(hints, {
              mode: "execute",
              outerRound: opts.step.outerRound,
              stepId: opts.step.stepId,
              deliveredVia: "execute_steering",
            });
            const ts = Date.now();
            return hints.map((h) => ({
              role: "user" as const,
              content: formatOperatorHintMessage(h, "execute"),
              timestamp: ts,
            }));
          },
        }
      : {}),
    onTurnComplete: async ({ turnsUsed, turnToolCalls, lastAssistantMessage }) => {
      if (
        stepFinishedExplicitly ||
        (opts.budget.isTokenCapExceeded?.() ?? false) ||
        lastAssistantMessage?.stopReason === "error" ||
        lastAssistantMessage?.stopReason === "aborted"
      ) {
        return "end";
      }

      if (inConcludePhase) {
        concludeTurnsUsed += 1;
        if (bashCallsSinceLastFact === 0 || concludeTurnsUsed >= concludeGraceLimit) {
          return "end";
        }
        return "continue";
      }

      if (await consumeReplanHintsIfPending()) {
        if (bashCallsSinceLastFact > 0 && stepWrapUpGrace > 0) {
          inConcludePhase = true;
          return "continue";
        }
        return "end";
      }

      const runBudgetHit = opts.budget.isRunBudgetExceeded();
      const shouldStopExploring =
        runBudgetHit ||
        stepBashCalls >= stepBashBudget ||
        turnsUsed >= maxStepTurns ||
        turnToolCalls === 0;

      if (shouldStopExploring) {
        if (bashCallsSinceLastFact > 0 && stepWrapUpGrace > 0) {
          inConcludePhase = true;
          if (runBudgetHit) {
            concludeReason = "wall_timeout";
            concludeGraceLimit = 1;
          }
          return "continue";
        }
        return "end";
      }

      return undefined;
    },
    prepareNextTurn: async () => {
      if (inConcludePhase && !concludeNoticeSent) {
        concludeNoticeSent = true;
        return {
          messages: [
            {
              role: "user",
              content: buildConcludePrompt(stepBashCalls, stepWrapUpGrace, concludeReason),
              timestamp: Date.now(),
            },
          ],
        };
      }
      return undefined;
    },
  });

  const budgetExceeded = opts.budget.isRunBudgetExceeded();

  let status: StepCompletionStatus = "completed";
  if (loopRes.aborted || loopRes.errorMessage) {
    status = "error";
  } else if (budgetExceeded) {
    status = "budget_stopped";
  } else if ((stepBashCalls >= stepBashBudget || loopRes.turnsUsed >= maxStepTurns) && stagedFacts.length === 0) {
    status = "max_turns";
  }

  let summary = "";
  if (loopRes.lastAssistantMessage) {
    summary = loopRes.lastAssistantMessage.content
      .filter((c) => c.type === "text")
      .map((c) => c.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300);
  }
  if (!summary) {
    if (stagedFacts.length > 0) {
      summary = `Staged ${stagedFacts.length} conditioned fact(s) across ${attempts.length} bash call(s)${replanTriggered ? " (replan requested by operator hint)" : inConcludePhase ? " (via conclude phase)" : ""}.`;
    } else if (loopRes.errorMessage) {
      summary = `Execute error: ${loopRes.errorMessage}`;
    } else if (status === "budget_stopped") {
      summary = `Budget exhausted after ${attempts.length} bash call(s).`;
    } else if (replanTriggered) {
      summary = `Paused step after ${attempts.length} bash call(s) (replan requested by operator hint).`;
    } else if (status === "max_turns") {
      summary = `Reached step budget (${stepBashBudget} bash / ${maxStepTurns} turns) with ${attempts.length} bash call(s) and 0 facts.`;
    } else {
      summary = `Step ended with ${attempts.length} bash call(s) and ${stagedFacts.length} fact(s).`;
    }
  }

  return {
    stepId: opts.step.stepId,
    status,
    summary,
    stagedFacts,
    attempts,
    turnsUsed: loopRes.turnsUsed,
    budgetExceeded,
  };
}
