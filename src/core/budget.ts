import type { Usage } from "@earendil-works/pi-ai";
import type { BudgetConfig } from "../types/config.js";
import type { BudgetSnapshot, BudgetTracker } from "../types/runtime.js";

/**
 * Shared runtime budget tracker for V1 outer loop, Decide, Execute, and bare pi baseline.
 * Default global cutoff is `maxWallTimeSec`; `maxTotalBashCalls`, `maxOuterRounds`, and
 * `maxTotalTokens` are optional explicit caps.
 */
export class DefaultBudgetTracker implements BudgetTracker {
  private readonly config: BudgetConfig;
  private readonly startedAtMs: number;
  private outerRounds = 0;
  private totalBashCalls = 0;
  private totalTokens = 0;

  constructor(config: BudgetConfig, startedAtMs = Date.now()) {
    this.config = config;
    this.startedAtMs = startedAtMs;
  }

  recordUsage(usage: Usage): void {
    const accounted =
      usage.totalTokens > 0
        ? usage.totalTokens
        : usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
    this.totalTokens += Math.max(0, accounted);
  }

  recordBashCall(): void {
    this.totalBashCalls += 1;
  }

  recordOuterRound(): void {
    this.outerRounds += 1;
  }

  isBashBudgetExceeded(): boolean {
    return (
      typeof this.config.maxTotalBashCalls === "number" &&
      this.config.maxTotalBashCalls > 0 &&
      this.totalBashCalls >= this.config.maxTotalBashCalls
    );
  }

  isHardSafetyExceeded(): boolean {
    if (
      typeof this.config.maxTotalTokens === "number" &&
      this.config.maxTotalTokens > 0 &&
      this.totalTokens >= this.config.maxTotalTokens
    ) {
      return true;
    }
    if (this.config.maxWallTimeSec && this.config.maxWallTimeSec > 0) {
      if ((Date.now() - this.startedAtMs) / 1000 >= this.config.maxWallTimeSec) {
        return true;
      }
    }
    return false;
  }

  isRunBudgetExceeded(): boolean {
    return this.isBashBudgetExceeded() || this.isHardSafetyExceeded();
  }

  isOuterRoundLimitReached(): boolean {
    return (
      typeof this.config.maxOuterRounds === "number" &&
      this.config.maxOuterRounds > 0 &&
      this.outerRounds >= this.config.maxOuterRounds
    );
  }

  isExceeded(): boolean {
    return this.isRunBudgetExceeded() || this.isOuterRoundLimitReached();
  }

  snapshot(): BudgetSnapshot {
    const elapsedMs = Date.now() - this.startedAtMs;
    let exceededReason: string | undefined;

    if (this.isBashBudgetExceeded()) {
      exceededReason = `maxTotalBashCalls reached (${this.totalBashCalls} >= ${this.config.maxTotalBashCalls})`;
    } else if (
      typeof this.config.maxTotalTokens === "number" &&
      this.config.maxTotalTokens > 0 &&
      this.totalTokens >= this.config.maxTotalTokens
    ) {
      exceededReason = `maxTotalTokens reached (${this.totalTokens} >= ${this.config.maxTotalTokens})`;
    } else if (
      this.config.maxWallTimeSec &&
      this.config.maxWallTimeSec > 0 &&
      elapsedMs / 1000 >= this.config.maxWallTimeSec
    ) {
      exceededReason = `maxWallTimeSec reached (${Math.round(elapsedMs / 1000)}s >= ${this.config.maxWallTimeSec}s)`;
    } else if (this.isOuterRoundLimitReached()) {
      exceededReason = `maxOuterRounds reached (${this.outerRounds} >= ${this.config.maxOuterRounds})`;
    }

    return {
      startedAtMs: this.startedAtMs,
      elapsedMs,
      outerRounds: this.outerRounds,
      totalBashCalls: this.totalBashCalls,
      totalTokens: this.totalTokens,
      exceeded: exceededReason !== undefined,
      ...(exceededReason !== undefined ? { exceededReason } : {}),
    };
  }
}
