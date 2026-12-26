import type {
  AgentContext,
  AgentEvent,
  AgentLoopConfig,
  AgentMessage,
  AgentTool,
  StreamFn,
} from "@earendil-works/pi-agent-core";
import { runAgentLoop } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { AssistantMessage, Message, SystemMessage, UserMessage } from "@earendil-works/pi-ai";
import type { PauseGate } from "../core/pause.js";
import type { ResolvedModelConfig } from "../types/config.js";
import type { BudgetTracker } from "../types/runtime.js";
import type { TraceMode } from "../types/trace.js";
import type { TraceCollector } from "../trace/collector.js";

export interface RunSinglePhaseLoopOptions {
  mode: TraceMode;
  outerRound: number;
  stepId?: string;
  systemPrompt: string;
  userPrompt: string;
  tools: AgentTool<any, any>[];
  maxTurns: number;
  resolvedModel: ResolvedModelConfig;
  budget: BudgetTracker;
  trace: TraceCollector;
  signal?: AbortSignal;
  pauseGate?: PauseGate;
  beforeToolCall?: AgentLoopConfig["beforeToolCall"];
  afterToolCall?: AgentLoopConfig["afterToolCall"];
  prepareNextTurn?: AgentLoopConfig["prepareNextTurn"];
  getSteeringMessages?: AgentLoopConfig["getSteeringMessages"];
  onTurnComplete?: (info: {
    turnsUsed: number;
    turnToolCalls: number;
    lastAssistantMessage?: AssistantMessage;
  }) => "continue" | "end" | undefined | Promise<"continue" | "end" | undefined>;
}

export interface RunSinglePhaseLoopResult {
  turnsUsed: number;
  hitMaxTurns: boolean;
  budgetExceeded: boolean;
  lastAssistantMessage?: AssistantMessage;
  aborted: boolean;
  errorMessage?: string;
}

/**
 * Shared `runAgentLoop` wrapper used by Decide, Execute, and bare `pi` baseline.
 * Always starts from a completely fresh `AgentContext { messages: [], tools }` with
 * `[SystemMessage, UserMessage]` prompts (never calls `agentLoopContinue`).
 */
export async function runSinglePhaseLoop(
  opts: RunSinglePhaseLoopOptions,
): Promise<RunSinglePhaseLoopResult> {
  const { resolvedModel, budget, trace } = opts;
  const now = Date.now();

  const systemMessage: SystemMessage = {
    role: "system",
    content: opts.systemPrompt,
    timestamp: now,
  };
  const userMessage: UserMessage = {
    role: "user",
    content: opts.userPrompt,
    timestamp: now,
  };

  const context: AgentContext = {
    messages: [],
    tools: opts.tools,
  };

  let turnsUsed = 0;
  let hitMaxTurns = false;
  let budgetExceeded = false;
  let lastAssistantMessage: AssistantMessage | undefined;
  let aborted = false;
  let errorMessage: string | undefined;
  const pendingArgs = new Map<string, unknown>();

  const baseStreamFn = resolvedModel.models.streamSimple.bind(resolvedModel.models);
  const rawTracedStreamFn = trace.createTracedStreamFn(baseStreamFn);
  const tracedStreamFn: StreamFn = (model, transcriptContext, streamOpts) => {
    if (streamOpts?.signal?.aborted || opts.signal?.aborted) {
      const s = createAssistantMessageEventStream();
      const abortedMsg: AssistantMessage = {
        role: "assistant",
        content: [],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "aborted",
        errorMessage: "Request aborted while paused.",
        timestamp: Date.now(),
      };
      queueMicrotask(() => {
        s.push({ type: "error", reason: "aborted", error: abortedMsg });
        s.end();
      });
      return s;
    }
    return rawTracedStreamFn(model, transcriptContext, streamOpts);
  };

  const reasoning =
    resolvedModel.thinkingLevel && resolvedModel.thinkingLevel !== "off"
      ? resolvedModel.thinkingLevel
      : undefined;

  const config: AgentLoopConfig = {
    model: resolvedModel.model,
    toolExecution: "sequential",
    ...(resolvedModel.apiKey !== undefined ? { apiKey: resolvedModel.apiKey } : {}),
    ...(reasoning !== undefined ? { reasoning } : {}),
    ...(resolvedModel.temperature !== undefined ? { temperature: resolvedModel.temperature } : {}),
    ...(resolvedModel.maxTokens !== undefined ? { maxTokens: resolvedModel.maxTokens } : {}),
    ...(resolvedModel.timeoutMs !== undefined ? { timeoutMs: resolvedModel.timeoutMs } : {}),
    ...(opts.pauseGate
      ? {
          prepareRequest: async (_req, signal) => {
            await opts.pauseGate!.waitIfPaused(signal ?? opts.signal);
            return undefined;
          },
        }
      : {}),
    ...(opts.pauseGate || opts.beforeToolCall
      ? {
          beforeToolCall: async (ctx, signal) => {
            const effSignal = signal ?? opts.signal;
            if (opts.pauseGate) {
              await opts.pauseGate.waitIfPaused(effSignal);
              if (effSignal?.aborted) {
                return { block: true, reason: "Run aborted while paused.", terminate: true };
              }
            }
            return opts.beforeToolCall ? opts.beforeToolCall(ctx, signal) : undefined;
          },
        }
      : {}),
    ...(opts.afterToolCall ? { afterToolCall: opts.afterToolCall } : {}),
    ...(opts.prepareNextTurn ? { prepareNextTurn: opts.prepareNextTurn } : {}),
    ...(opts.getSteeringMessages ? { getSteeringMessages: opts.getSteeringMessages } : {}),
    convertToLlm: (messages: AgentMessage[]): Message[] =>
      messages.filter(
        (m): m is Message =>
          m.role === "system" ||
          m.role === "user" ||
          m.role === "assistant" ||
          m.role === "toolResult",
      ),
    finishTurn: async (turn) => {
      turnsUsed += 1;
      const turnToolCalls = turn.toolResults.length;
      if (opts.onTurnComplete) {
        const decision = await opts.onTurnComplete({
          turnsUsed,
          turnToolCalls,
          ...(lastAssistantMessage !== undefined ? { lastAssistantMessage } : {}),
        });
        if (decision === "end") {
          if (budget.isRunBudgetExceeded()) budgetExceeded = true;
          else if (turnsUsed >= opts.maxTurns) hitMaxTurns = true;
          return { action: "end" };
        }
        if (decision === "continue") {
          return { action: "continue" };
        }
        return undefined;
      }
      if (budget.isRunBudgetExceeded()) {
        budgetExceeded = true;
        return { action: "end" };
      }
      if (turnsUsed >= opts.maxTurns) {
        hitMaxTurns = true;
        return { action: "end" };
      }
      return undefined;
    },
  };

  const emit = async (event: AgentEvent): Promise<void> => {
    const turnIndex = turnsUsed + 1;

    if (event.type === "tool_execution_start") {
      pendingArgs.set(event.toolCallId, event.args);
      return;
    }

    if (event.type === "tool_execution_end") {
      if (event.toolName === "bash" && !event.isError) {
        budget.recordBashCall();
      }
      const rawArgs = pendingArgs.get(event.toolCallId);
      pendingArgs.delete(event.toolCallId);
      await trace.recordToolExecutionEnd(
        {
          mode: opts.mode,
          outerRound: opts.outerRound,
          ...(opts.stepId !== undefined ? { stepId: opts.stepId } : {}),
          turnIndex,
        },
        {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          result: event.result,
          isError: event.isError,
          ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
        },
        rawArgs,
      );
      return;
    }

    if (event.type === "message_end" && event.message.role === "assistant") {
      const assistantMsg = event.message as AssistantMessage;
      lastAssistantMessage = assistantMsg;
      budget.recordUsage(assistantMsg.usage);
      await trace.recordAssistantMessage(
        {
          mode: opts.mode,
          outerRound: opts.outerRound,
          ...(opts.stepId !== undefined ? { stepId: opts.stepId } : {}),
          turnIndex,
        },
        assistantMsg,
      );
      if (assistantMsg.stopReason === "aborted") {
        aborted = true;
      } else if (assistantMsg.stopReason === "error") {
        errorMessage = assistantMsg.errorMessage ?? "LLM returned stopReason=error";
      }
    }
  };

  await runAgentLoop(
    [systemMessage, userMessage],
    context,
    config,
    emit,
    opts.signal,
    tracedStreamFn,
  );

  if (budget.isRunBudgetExceeded()) {
    budgetExceeded = true;
  }

  return {
    turnsUsed,
    hitMaxTurns,
    budgetExceeded,
    ...(lastAssistantMessage !== undefined ? { lastAssistantMessage } : {}),
    aborted,
    ...(errorMessage !== undefined ? { errorMessage } : {}),
  };
}
