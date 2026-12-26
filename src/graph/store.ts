import { appendFile, readFile } from "node:fs/promises";
import type {
  FactNode,
  GraphEvent,
  GraphState,
  OperatorHintNode,
  StepNode,
} from "../types/graph.js";
import type { ReadOnlyGraphView } from "../types/runtime.js";

/** Distributive Omit helper preserving discriminated union members. */
export type GraphEventInput =
  | Omit<Extract<GraphEvent, { type: "goal_init" }>, "seq" | "ts" | "runId">
  | Omit<Extract<GraphEvent, { type: "step_planned" }>, "seq" | "ts" | "runId">
  | Omit<Extract<GraphEvent, { type: "fact_recorded" }>, "seq" | "ts" | "runId">
  | Omit<Extract<GraphEvent, { type: "step_completed" }>, "seq" | "ts" | "runId">
  | Omit<Extract<GraphEvent, { type: "operator_hint" }>, "seq" | "ts" | "runId">
  | Omit<Extract<GraphEvent, { type: "run_resumed" }>, "seq" | "ts" | "runId">
  | Omit<Extract<GraphEvent, { type: "stop" }>, "seq" | "ts" | "runId">;

export function createEmptyGraphState(runId: string): GraphState {
  return {
    runId,
    lastSeq: 0,
    goal: null,
    steps: {},
    stepOrder: [],
    facts: {},
    factOrder: [],
    hints: {},
    hintOrder: [],
    seenActionSignatures: {},
    stop: null,
  };
}

/** Pure reducer applying a single append-only GraphEvent onto GraphState. */
export function applyGraphEvent(state: GraphState, event: GraphEvent): GraphState {
  state.lastSeq = Math.max(state.lastSeq, event.seq);

  switch (event.type) {
    case "goal_init": {
      state.goal = {
        goalId: event.goalId,
        taskId: event.taskId,
        objective: event.objective,
        target: event.target,
        createdAt: event.ts,
      };
      break;
    }
    case "step_planned": {
      const node: StepNode = {
        stepId: event.stepId,
        goalId: event.goalId,
        outerRound: event.outerRound,
        objective: event.objective,
        hypothesis: event.hypothesis,
        basedOnFactIds: [...event.basedOnFactIds],
        status: "planned",
        factIds: [],
        attempts: [],
        plannedAt: event.ts,
      };
      state.steps[event.stepId] = node;
      if (!state.stepOrder.includes(event.stepId)) {
        state.stepOrder.push(event.stepId);
      }
      break;
    }
    case "fact_recorded": {
      const node: FactNode = {
        factId: event.factId,
        stepId: event.stepId,
        outerRound: event.outerRound,
        claim: event.claim,
        condition: event.condition,
        rawObservation: event.rawObservation,
        untestedVariants: [...event.untestedVariants],
        ...(event.evidenceRefs ? { evidenceRefs: [...event.evidenceRefs] } : {}),
        recordedAt: event.ts,
      };
      state.facts[event.factId] = node;
      if (!state.factOrder.includes(event.factId)) {
        state.factOrder.push(event.factId);
      }
      const step = state.steps[event.stepId];
      if (step && !step.factIds.includes(event.factId)) {
        step.factIds.push(event.factId);
      }
      break;
    }
    case "step_completed": {
      const step = state.steps[event.stepId];
      if (step) {
        step.status = event.status;
        step.summary = event.summary;
        step.attempts = event.attempts.map((a) => ({ ...a }));
        for (const fid of event.factIds) {
          if (!step.factIds.includes(fid)) step.factIds.push(fid);
        }
        step.completedAt = event.ts;
      }
      for (const attempt of event.attempts) {
        if (!state.seenActionSignatures[attempt.actionSignature]) {
          state.seenActionSignatures[attempt.actionSignature] = event.stepId;
        }
      }
      break;
    }
    case "operator_hint": {
      const anchorStepId =
        event.stepId && state.steps[event.stepId]
          ? event.stepId
          : state.stepOrder[state.stepOrder.length - 1];
      const node: OperatorHintNode = {
        hintId: event.hintId,
        outerRound: event.outerRound,
        ...(event.stepId ? { stepId: event.stepId } : {}),
        ...(anchorStepId ? { afterStepId: anchorStepId } : {}),
        text: event.text,
        replanNow: event.replanNow,
        deliveredVia: event.deliveredVia,
        recordedAt: event.ts,
      };
      state.hints[event.hintId] = node;
      if (!state.hintOrder.includes(event.hintId)) {
        state.hintOrder.push(event.hintId);
      }
      break;
    }
    case "run_resumed": {
      state.stop = null;
      break;
    }
    case "stop": {
      state.stop = { ...event };
      break;
    }
  }

  return state;
}

export function reduceGraph(runId: string, events: readonly GraphEvent[]): GraphState {
  const state = createEmptyGraphState(runId);
  for (const event of events) {
    applyGraphEvent(state, event);
  }
  return state;
}

export async function readGraphEvents(filePath: string): Promise<GraphEvent[]> {
  const raw = await readFile(filePath, "utf8");
  const events: GraphEvent[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    events.push(JSON.parse(trimmed) as GraphEvent);
  }
  return events;
}

/** Append-only `graph.jsonl` store owned exclusively by the outer loop. */
export class GraphStore {
  private readonly filePath: string;
  private readonly runId: string;
  private readonly events: GraphEvent[] = [];
  private state: GraphState;
  private writeQueue: Promise<void> = Promise.resolve();
  private factCounter = 0;
  private stepCounter = 0;

  constructor(filePath: string, runId: string, initialEvents: GraphEvent[] = []) {
    this.filePath = filePath;
    this.runId = runId;
    this.state = createEmptyGraphState(runId);
    for (const ev of initialEvents) {
      this.events.push(ev);
      applyGraphEvent(this.state, ev);
      if (ev.type === "fact_recorded") this.factCounter += 1;
      if (ev.type === "step_planned") this.stepCounter += 1;
    }
  }

  static async loadFromFile(filePath: string): Promise<GraphStore> {
    const events = await readGraphEvents(filePath);
    const runId = events[0]?.runId ?? "unknown";
    return new GraphStore(filePath, runId, events);
  }

  nextStepId(): string {
    this.stepCounter += 1;
    return `s${String(this.stepCounter).padStart(3, "0")}`;
  }

  nextFactId(): string {
    this.factCounter += 1;
    return `f${String(this.factCounter).padStart(3, "0")}`;
  }

  async append(eventBody: GraphEventInput): Promise<GraphEvent> {
    const event = {
      ...eventBody,
      seq: this.state.lastSeq + 1,
      ts: new Date().toISOString(),
      runId: this.runId,
    } as GraphEvent;

    this.events.push(event);
    applyGraphEvent(this.state, event);

    const line = `${JSON.stringify(event)}\n`;
    const nextWrite = this.writeQueue.then(() => appendFile(this.filePath, line, "utf8"));
    this.writeQueue = nextWrite.catch(() => {});
    await nextWrite;
    return event;
  }

  getState(): Readonly<GraphState> {
    return this.state;
  }

  getEvents(): readonly GraphEvent[] {
    return this.events;
  }

  /** Returns a read-only facade suitable for Execute tools (never exposes append). */
  asReadOnlyView(): ReadOnlyGraphView {
    return {
      getState: () => this.state,
      getStep: (stepId: string) => this.state.steps[stepId],
      hasSeenSignature: (signature: string) => this.state.seenActionSignatures[signature],
    };
  }
}
