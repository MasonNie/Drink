export interface OperatorHintRequest {
  hintId: string;
  text: string;
  replanNow: boolean;
  createdAt: string;
}

const MAX_HINT_CHARS = 4000;

/**
 * Formats an operator hint injected mid-run as a user steering message.
 */
export function formatOperatorHintMessage(
  hint: OperatorHintRequest,
  mode: "execute" | "baseline",
): string {
  if (mode === "execute") {
    return [
      `[OPERATOR HINT ${hint.hintId}]`,
      hint.text,
      "",
      "Incorporate this guidance immediately while staying strictly evidence-grounded. If the hint provides a concrete reference approach or example, run a faithful minimal control check of it first and record the verbatim observation before adapting or trying custom variants. If it redirects work outside the current step scope, submit your observed findings via `submit_fact` with `finishStep: true` so Decide can replan from a clean context.",
    ].join("\n");
  }
  return [
    `[OPERATOR HINT ${hint.hintId}]`,
    hint.text,
    "",
    "Incorporate this guidance immediately while staying strictly evidence-grounded. If the hint provides a concrete reference approach or example, run a faithful minimal control check of it first and record the verbatim observation before adapting or trying custom variants.",
  ].join("\n");
}

/**
 * Per-run queue for live mid-run operator hints (no pause required).
 * Consumed cooperatively by Execute/Baseline steering hooks or the outer loop.
 */
export class RunHintChannel {
  private counter: number;
  private queue: OperatorHintRequest[] = [];

  constructor(initialCounter = 0) {
    this.counter = Math.max(0, Math.floor(initialCounter));
  }

  enqueue(rawText: string, replanNow = false): OperatorHintRequest {
    const text = rawText.trim();
    if (!text) {
      throw new Error("Hint text cannot be empty.");
    }
    if (text.length > MAX_HINT_CHARS) {
      throw new Error(`Hint text exceeds ${MAX_HINT_CHARS} characters.`);
    }
    this.counter += 1;
    const item: OperatorHintRequest = {
      hintId: `h${String(this.counter).padStart(3, "0")}`,
      text,
      replanNow: Boolean(replanNow),
      createdAt: new Date().toISOString(),
    };
    this.queue.push(item);
    return { ...item };
  }

  hasPending(): boolean {
    return this.queue.length > 0;
  }

  getPendingCount(): number {
    return this.queue.length;
  }

  hasReplanPending(): boolean {
    return this.queue.some((h) => h.replanNow);
  }

  listPending(): OperatorHintRequest[] {
    return this.queue.map((h) => ({ ...h }));
  }

  drain(): OperatorHintRequest[] {
    if (this.queue.length === 0) return [];
    const items = this.queue;
    this.queue = [];
    return items;
  }
}
