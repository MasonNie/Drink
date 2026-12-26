import type {
  AgentContext,
  AgentEvent,
  AgentLoopConfig,
  AgentMessage,
  AgentTool,
} from "@earendil-works/pi-agent-core";
import { runAgentLoop } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Message, SystemMessage, UserMessage } from "@earendil-works/pi-ai";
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
  beforeToolCall?: AgentLoopConfig["beforeToolCall"];
  afterToolCall?: AgentLoopConfig["afterToolCall"];
  prepareNextTurn?: AgentLoopConfig["prepareNextTurn"];
  onTurnComplete?: (info: {
    turnsUsed: number;
    turnToolCalls: number;
    lastAssistantMessage?: AssistantMessage;
  }) => "continue" | "end" | undefined;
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
  const tracedStreamFn = trace.createTracedStreamFn(baseStreamFn);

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
    ...(opts.beforeToolCall ? { beforeToolCall: opts.beforeToolCall } : {}),
    ...(opts.afterToolCall ? { afterToolCall: opts.afterToolCall } : {}),
    ...(opts.prepareNextTurn ? { prepareNextTurn: opts.prepareNextTurn } : {}),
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
        const decision = opts.onTurnComplete({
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
