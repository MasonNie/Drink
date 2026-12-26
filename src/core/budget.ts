import type { Usage } from "@earendil-works/pi-ai";
import type { BudgetConfig } from "../types/config.js";
import type { BudgetSnapshot, BudgetTracker } from "../types/runtime.js";

/**
 * Shared runtime budget tracker for V1 outer loop, Decide, Execute, and bare pi baseline.
 * Separates token/wall-time exhaustion from outer-round exhaustion so the final allowed
 * outer round can complete normally instead of being killed mid-Execute.
 */
export class DefaultBudgetTracker implements BudgetTracker {
  private readonly config: BudgetConfig;
  private readonly startedAtMs: number;
  private outerRounds = 0;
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

  recordOuterRound(): void {
    this.outerRounds += 1;
  }

  isTokenOrTimeExceeded(): boolean {
    if (this.totalTokens >= this.config.maxTotalTokens) return true;
    if (this.config.maxWallTimeSec && this.config.maxWallTimeSec > 0) {
      if ((Date.now() - this.startedAtMs) / 1000 >= this.config.maxWallTimeSec) {
        return true;
      }
    }
    return false;
  }

  isOuterRoundLimitReached(): boolean {
    return this.outerRounds >= this.config.maxOuterRounds;
  }

  isExceeded(): boolean {
    return this.isTokenOrTimeExceeded() || this.isOuterRoundLimitReached();
  }

  snapshot(): BudgetSnapshot {
    const elapsedMs = Date.now() - this.startedAtMs;
    let exceededReason: string | undefined;

    if (this.totalTokens >= this.config.maxTotalTokens) {
      exceededReason = `maxTotalTokens reached (${this.totalTokens} >= ${this.config.maxTotalTokens})`;
    } else if (
      this.config.maxWallTimeSec &&
      this.config.maxWallTimeSec > 0 &&
      elapsedMs / 1000 >= this.config.maxWallTimeSec
    ) {
      exceededReason = `maxWallTimeSec reached (${Math.round(elapsedMs / 1000)}s >= ${this.config.maxWallTimeSec}s)`;
    } else if (this.outerRounds >= this.config.maxOuterRounds) {
      exceededReason = `maxOuterRounds reached (${this.outerRounds} >= ${this.config.maxOuterRounds})`;
    }

    return {
      startedAtMs: this.startedAtMs,
      elapsedMs,
      outerRounds: this.outerRounds,
      totalTokens: this.totalTokens,
      exceeded: exceededReason !== undefined,
      ...(exceededReason !== undefined ? { exceededReason } : {}),
    };
  }
}
