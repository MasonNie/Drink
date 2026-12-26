import { appendFile, readFile } from "node:fs/promises";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { AssistantMessage, Message, TranscriptContext, Usage } from "@earendil-works/pi-ai";
import { getCurrentTools, getSystemMessageText } from "@earendil-works/pi-ai";
import type { RunArchitecture } from "../types/config.js";
import type {
  BashToolDetails,
  SubmitFactToolDetails,
  TraceSink,
} from "../types/runtime.js";
import type { TraceEvent, TraceEventInput, TraceMode } from "../types/trace.js";
import { commandPreview } from "../graph/signature.js";

export type { TraceEventInput };

interface PendingLlmCallStats {
  startedAtMs: number;
  systemPromptChars: number;
  contextMessageCount: number;
  contextChars: number;
  toolNames: string[];
  payloadBytes?: number;
  httpStatus?: number;
}

export interface TraceCallContext {
  mode: TraceMode;
  outerRound: number;
  stepId?: string;
  turnIndex: number;
}

function measureMessageChars(msg: Message): number {
  if (msg.role === "system") {
    return getSystemMessageText(msg).length;
  }
  if (msg.role === "user") {
    if (typeof msg.content === "string") return msg.content.length;
    let total = 0;
    for (const block of msg.content) {
      if (block.type === "text") total += block.text.length;
    }
    return total;
  }
  if (msg.role === "assistant") {
    let total = 0;
    for (const block of msg.content) {
      if (block.type === "text") total += block.text.length;
      else if (block.type === "thinking") total += block.thinking.length;
      else if (block.type === "toolCall") total += JSON.stringify(block.arguments ?? {}).length + block.name.length;
    }
    return total;
  }
  if (msg.role === "toolResult") {
    let total = 0;
    for (const block of msg.content) {
      if (block.type === "text") total += block.text.length;
    }
    return total;
  }
  return 0;
}

const MAX_ARGS_DETAIL_CHARS = 16_384;

function capDetailText(text: string): string {
  if (text.length <= MAX_ARGS_DETAIL_CHARS) return text;
  return `${text.slice(0, MAX_ARGS_DETAIL_CHARS)}\n... [truncated ${text.length - MAX_ARGS_DETAIL_CHARS} chars]`;
}

function summarizeArgs(toolName: string, args: unknown): string {
  if (toolName === "bash" && args && typeof args === "object" && "command" in args) {
    return commandPreview(String((args as { command: unknown }).command), 120);
  }
  try {
    return commandPreview(JSON.stringify(args ?? {}), 120);
  } catch {
    return "[unserializable args]";
  }
}

function formatArgsDetail(toolName: string, args: unknown, argsSummary: string): string | undefined {
  if (toolName === "bash" && args && typeof args === "object" && "command" in args) {
    const raw = String((args as { command: unknown }).command);
    if (raw === argsSummary) return undefined;
    return capDetailText(raw);
  }
  try {
    const compact = JSON.stringify(args ?? {});
    if (compact === argsSummary && compact.length <= 120) return undefined;
    return capDetailText(JSON.stringify(args ?? {}, null, 2));
  } catch {
    return undefined;
  }
}

function effectiveTokens(usage: Usage): number {
  if (usage.totalTokens > 0) return usage.totalTokens;
  return usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
}

export async function readTraceEvents(filePath: string): Promise<TraceEvent[]> {
  const raw = await readFile(filePath, "utf8");
  const events: TraceEvent[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    events.push(JSON.parse(trimmed) as TraceEvent);
  }
  return events;
}

/**
 * Append-only `trace.jsonl` collector shared identically between V1 and bare pi baseline.
 * Guarantees 100% isomorphic trace schema for apples-to-apples metric comparison.
 */
export class TraceCollector implements TraceSink {
  private readonly filePath: string;
  private readonly runId: string;
  private readonly arch: RunArchitecture;
  private readonly events: TraceEvent[] = [];
  private seq = 0;
  private cumulativeTotalTokens = 0;
  private writeQueue: Promise<void> = Promise.resolve();
  private lastRequestStats: PendingLlmCallStats | null = null;

  constructor(
    filePath: string,
    runId: string,
    arch: RunArchitecture,
    initialEvents: readonly TraceEvent[] = [],
  ) {
    this.filePath = filePath;
    this.runId = runId;
    this.arch = arch;
    let sumTokens = 0;
    let lastCum: number | undefined;
    for (const ev of initialEvents) {
      this.events.push(ev);
      if (ev.seq > this.seq) this.seq = ev.seq;
      if (ev.type === "llm_call") {
        sumTokens += effectiveTokens(ev.usage);
        if (typeof ev.cumulativeTotalTokens === "number") {
          lastCum = ev.cumulativeTotalTokens;
        }
      } else if (ev.type === "round_boundary" && typeof ev.cumulativeTotalTokens === "number") {
        lastCum = ev.cumulativeTotalTokens;
      }
    }
    this.cumulativeTotalTokens = lastCum !== undefined ? Math.max(lastCum, sumTokens) : sumTokens;
  }

  getCumulativeTokens(): number {
    return this.cumulativeTotalTokens;
  }

  getAllEvents(): readonly TraceEvent[] {
    return this.events;
  }

  async emit(eventBody: TraceEventInput): Promise<void> {
    this.seq += 1;
    const event = {
      ...eventBody,
      seq: this.seq,
      ts: new Date().toISOString(),
      runId: this.runId,
      arch: this.arch,
    } as TraceEvent;

    this.events.push(event);
    const line = `${JSON.stringify(event)}\n`;
    const nextWrite = this.writeQueue.then(() => appendFile(this.filePath, line, "utf8"));
    this.writeQueue = nextWrite.catch(() => {});
    await nextWrite;
  }

  /**
   * Wraps `models.streamSimple.bind(models)` to capture request context size,
   * tool declarations, serialized payload size (`onPayload`), and HTTP status (`onResponse`).
   */
  createTracedStreamFn(baseStreamFn: StreamFn): StreamFn {
    return (model, context: TranscriptContext, options) => {
      let systemPromptChars = 0;
      let contextChars = 0;
      for (const msg of context.messages) {
        const len = measureMessageChars(msg);
        if (msg.role === "system") {
          systemPromptChars += len;
        } else {
          contextChars += len;
        }
      }
      const toolNames = getCurrentTools(context.messages).map((t) => t.name);

      const pending: PendingLlmCallStats = {
        startedAtMs: Date.now(),
        systemPromptChars,
        contextMessageCount: context.messages.length,
        contextChars,
        toolNames,
      };
      this.lastRequestStats = pending;

      const userOnPayload = options?.onPayload;
      const userOnResponse = options?.onResponse;

      return baseStreamFn(model, context, {
        ...options,
        onPayload: async (payload, m) => {
          try {
            pending.payloadBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
          } catch {
            // ignore unserializable payload
          }
          return userOnPayload ? userOnPayload(payload, m) : undefined;
        },
        onResponse: async (response, m) => {
          pending.httpStatus = response.status;
          if (userOnResponse) await userOnResponse(response, m);
        },
      });
    };
  }

  async recordAssistantMessage(ctx: TraceCallContext, message: AssistantMessage): Promise<void> {
    const req = this.lastRequestStats ?? {
      startedAtMs: message.timestamp ?? Date.now(),
      systemPromptChars: 0,
      contextMessageCount: 0,
      contextChars: 0,
      toolNames: [],
    };
    this.lastRequestStats = null;

    let textChars = 0;
    let thinkingChars = 0;
    const toolCallNames: string[] = [];
    for (const block of message.content) {
      if (block.type === "text") textChars += block.text.length;
      else if (block.type === "thinking") thinkingChars += block.thinking.length;
      else if (block.type === "toolCall") toolCallNames.push(block.name);
    }

    this.cumulativeTotalTokens += effectiveTokens(message.usage);
    const latencyMs = message.durationMs ?? Math.max(0, Date.now() - req.startedAtMs);

    const eventBody: TraceEventInput = {
      type: "llm_call",
      mode: ctx.mode,
      outerRound: ctx.outerRound,
      ...(ctx.stepId !== undefined ? { stepId: ctx.stepId } : {}),
      turnIndex: ctx.turnIndex,
      request: {
        systemPromptChars: req.systemPromptChars,
        contextMessageCount: req.contextMessageCount,
        contextChars: req.contextChars,
        toolNames: req.toolNames,
        ...(req.payloadBytes !== undefined ? { payloadBytes: req.payloadBytes } : {}),
      },
      response: {
        stopReason: message.stopReason,
        ...(message.responseId !== undefined ? { responseId: message.responseId } : {}),
        ...(message.responseModel !== undefined ? { responseModel: message.responseModel } : {}),
        ...(req.httpStatus !== undefined ? { httpStatus: req.httpStatus } : {}),
        textChars,
        thinkingChars,
        toolCallCount: toolCallNames.length,
        toolCallNames,
        ...(message.errorMessage !== undefined ? { errorMessage: message.errorMessage } : {}),
      },
      usage: message.usage,
      cumulativeTotalTokens: this.cumulativeTotalTokens,
      latencyMs,
    };

    await this.emit(eventBody);
  }

  async recordToolExecutionEnd(
    ctx: TraceCallContext,
    event: {
      toolCallId: string;
      toolName: string;
      result: unknown;
      isError: boolean;
      durationMs?: number;
    },
    rawArgs: unknown,
  ): Promise<void> {
    const details =
      event.result && typeof event.result === "object" && "details" in event.result
        ? (event.result as { details?: unknown }).details
        : undefined;

    let actionSignature: string | undefined;
    let repeat = false;
    let repeatOf: string | undefined;
    let exitCode: number | null | undefined;
    let timedOut: boolean | undefined;
    let truncation: BashToolDetails["truncation"] | undefined;
    let factValidation: { accepted: boolean; rejectReason?: string } | undefined;

    if (event.toolName === "bash" && details && typeof details === "object") {
      const b = details as Partial<BashToolDetails>;
      if (typeof b.actionSignature === "string") actionSignature = b.actionSignature;
      if (typeof b.repeat === "boolean") repeat = b.repeat;
      if (typeof b.repeatOf === "string") repeatOf = b.repeatOf;
      if (b.exitCode !== undefined) exitCode = b.exitCode;
      if (typeof b.timedOut === "boolean") timedOut = b.timedOut;
      if (b.truncation) truncation = b.truncation;
    }

    if (event.toolName === "submit_fact" && details && typeof details === "object") {
      const f = details as Partial<SubmitFactToolDetails>;
      if (typeof f.accepted === "boolean") {
        factValidation = {
          accepted: f.accepted,
          ...(f.rejectReason !== undefined ? { rejectReason: f.rejectReason } : {}),
        };
      }
    }

    const argsSummary = summarizeArgs(event.toolName, rawArgs);
    const argsDetail = formatArgsDetail(event.toolName, rawArgs, argsSummary);

    const eventBody: TraceEventInput = {
      type: "tool_call",
      mode: ctx.mode,
      outerRound: ctx.outerRound,
      ...(ctx.stepId !== undefined ? { stepId: ctx.stepId } : {}),
      turnIndex: ctx.turnIndex,
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      argsSummary,
      ...(argsDetail !== undefined ? { argsDetail } : {}),
      isError: event.isError,
      durationMs: event.durationMs ?? 0,
      ...(actionSignature !== undefined ? { actionSignature } : {}),
      repeat,
      ...(repeatOf !== undefined ? { repeatOf } : {}),
      ...(exitCode !== undefined ? { exitCode } : {}),
      ...(timedOut !== undefined ? { timedOut } : {}),
      ...(truncation !== undefined ? { truncation } : {}),
      ...(factValidation !== undefined ? { factValidation } : {}),
    };

    await this.emit(eventBody);
  }
}
