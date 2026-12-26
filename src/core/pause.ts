/**
 * Minimal cooperative pause gate shared across the outer loop, Decide, Execute,
 * baseline single-loop, and budget tracker.
 */
export interface PauseGate {
  isPaused(): boolean;
  isWaiting(): boolean;
  getPausedDurationMs(nowMs?: number): number;
  waitIfPaused(signal?: AbortSignal): Promise<void>;
}

export class RunPauseController implements PauseGate {
  private paused = false;
  private waitingCount = 0;
  private waitingStartedAtMs: number | null = null;
  private totalPausedMs = 0;
  private readonly waiters = new Set<() => void>();

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
    if (this.waiters.size === 0) return;
    const pending = [...this.waiters];
    this.waiters.clear();
    for (const resolve of pending) {
      resolve();
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  isWaiting(): boolean {
    return this.paused && this.waitingCount > 0;
  }

  getPausedDurationMs(nowMs = Date.now()): number {
    const activeWaitMs =
      this.waitingStartedAtMs !== null ? Math.max(0, nowMs - this.waitingStartedAtMs) : 0;
    return this.totalPausedMs + activeWaitMs;
  }

  async waitIfPaused(signal?: AbortSignal): Promise<void> {
    while (this.paused && !signal?.aborted) {
      if (this.waitingCount === 0) {
        this.waitingStartedAtMs = Date.now();
      }
      this.waitingCount += 1;
      try {
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            this.waiters.delete(finish);
            if (signal) {
              signal.removeEventListener("abort", finish);
            }
            resolve();
          };
          this.waiters.add(finish);
          if (signal) {
            if (signal.aborted) {
              finish();
              return;
            }
            signal.addEventListener("abort", finish, { once: true });
          }
        });
      } finally {
        this.waitingCount -= 1;
        if (this.waitingCount === 0 && this.waitingStartedAtMs !== null) {
          this.totalPausedMs += Math.max(0, Date.now() - this.waitingStartedAtMs);
          this.waitingStartedAtMs = null;
        }
      }
    }
  }
}
