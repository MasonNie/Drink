import type { Usage } from "@earendil-works/pi-ai";
import type { BudgetConfig } from "../types/config.js";
import type { BudgetSnapshot, BudgetTracker } from "../types/runtime.js";
import type { PauseGate } from "./pause.js";

/**
 * Live mutable controller for extending or disabling a running task's wall-clock cap.
 */
export class RunBudgetController {
  private extraWallTimeSec = 0;
  private unlimitedWallTime: boolean;

  constructor(unlimitedWallTime = false) {
    this.unlimitedWallTime = Boolean(unlimitedWallTime);
  }

  extendWallTime(addSec: number): void {
    if (typeof addSec !== "number" || !Number.isFinite(addSec) || addSec <= 0) {
      throw new Error("addSec must be a finite positive number.");
    }
    this.extraWallTimeSec += Math.floor(addSec);
  }

  setUnlimitedWallTime(): void {
    this.unlimitedWallTime = true;
  }

  getExtraWallTimeSec(): number {
    return this.extraWallTimeSec;
  }

  isUnlimitedWallTime(): boolean {
    return this.unlimitedWallTime;
  }
}

export interface BudgetTrackerInit {
  startedAtMs?: number;
  pauseGate?: PauseGate;
  controller?: RunBudgetController;
  priorActiveElapsedMs?: number;
  priorOuterRounds?: number;
  priorTotalBashCalls?: number;
  priorTotalTokens?: number;
}

/**
 * Shared runtime budget tracker for V1 outer loop, Decide, Execute, and bare pi baseline.
 * Default global cutoff is `maxWallTimeSec` (0 / undefined = unlimited);
 * `maxTotalBashCalls`, `maxOuterRounds`, and `maxTotalTokens` are optional explicit caps.
 */
export class DefaultBudgetTracker implements BudgetTracker {
  private readonly config: BudgetConfig;
  private readonly startedAtMs: number;
  private readonly pauseGate?: PauseGate;
  private readonly controller?: RunBudgetController;
  private readonly priorActiveElapsedMs: number;
  private outerRounds: number;
  private totalBashCalls: number;
  private totalTokens: number;

  constructor(
    config: BudgetConfig,
    startedAtMsOrInit: number | BudgetTrackerInit = Date.now(),
    pauseGate?: PauseGate,
  ) {
    this.config = config;
    if (typeof startedAtMsOrInit === "object" && startedAtMsOrInit !== null) {
      this.startedAtMs = startedAtMsOrInit.startedAtMs ?? Date.now();
      if (startedAtMsOrInit.pauseGate) this.pauseGate = startedAtMsOrInit.pauseGate;
      if (startedAtMsOrInit.controller) this.controller = startedAtMsOrInit.controller;
      this.priorActiveElapsedMs = Math.max(0, startedAtMsOrInit.priorActiveElapsedMs ?? 0);
      this.outerRounds = Math.max(0, startedAtMsOrInit.priorOuterRounds ?? 0);
      this.totalBashCalls = Math.max(0, startedAtMsOrInit.priorTotalBashCalls ?? 0);
      this.totalTokens = Math.max(0, startedAtMsOrInit.priorTotalTokens ?? 0);
    } else {
      this.startedAtMs = startedAtMsOrInit;
      if (pauseGate) this.pauseGate = pauseGate;
      this.priorActiveElapsedMs = 0;
      this.outerRounds = 0;
      this.totalBashCalls = 0;
      this.totalTokens = 0;
    }
  }

  private activeElapsedMs(nowMs = Date.now()): number {
    const pausedMs = this.pauseGate?.getPausedDurationMs(nowMs) ?? 0;
    return this.priorActiveElapsedMs + Math.max(0, nowMs - this.startedAtMs - pausedMs);
  }

  getEffectiveMaxWallTimeSec(): number | undefined {
    if (this.controller?.isUnlimitedWallTime()) return undefined;
    if (!this.config.maxWallTimeSec || this.config.maxWallTimeSec <= 0) return undefined;
    return this.config.maxWallTimeSec + (this.controller?.getExtraWallTimeSec() ?? 0);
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

  isTokenCapExceeded(): boolean {
    return (
      typeof this.config.maxTotalTokens === "number" &&
      this.config.maxTotalTokens > 0 &&
      this.totalTokens >= this.config.maxTotalTokens
    );
  }

  isWallTimeExceeded(nowMs = Date.now()): boolean {
    const cap = this.getEffectiveMaxWallTimeSec();
    return cap !== undefined && this.activeElapsedMs(nowMs) / 1000 >= cap;
  }

  isHardSafetyExceeded(): boolean {
    return this.isTokenCapExceeded() || this.isWallTimeExceeded();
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
    const nowMs = Date.now();
    const elapsedMs = this.activeElapsedMs(nowMs);
    const effectiveMaxWall = this.getEffectiveMaxWallTimeSec();
    let exceededReason: string | undefined;

    if (this.isBashBudgetExceeded()) {
      exceededReason = `maxTotalBashCalls reached (${this.totalBashCalls} >= ${this.config.maxTotalBashCalls})`;
    } else if (this.isTokenCapExceeded()) {
      exceededReason = `maxTotalTokens reached (${this.totalTokens} >= ${this.config.maxTotalTokens})`;
    } else if (effectiveMaxWall !== undefined && elapsedMs / 1000 >= effectiveMaxWall) {
      exceededReason = `maxWallTimeSec reached (${Math.round(elapsedMs / 1000)}s >= ${effectiveMaxWall}s)`;
    } else if (this.isOuterRoundLimitReached()) {
      exceededReason = `maxOuterRounds reached (${this.outerRounds} >= ${this.config.maxOuterRounds})`;
    }

    return {
      startedAtMs: this.startedAtMs,
      elapsedMs,
      ...(effectiveMaxWall !== undefined ? { maxWallTimeSec: effectiveMaxWall } : {}),
      outerRounds: this.outerRounds,
      totalBashCalls: this.totalBashCalls,
      totalTokens: this.totalTokens,
      exceeded: exceededReason !== undefined,
      ...(exceededReason !== undefined ? { exceededReason } : {}),
    };
  }
}
