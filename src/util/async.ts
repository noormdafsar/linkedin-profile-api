export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Serialises async work behind a minimum gap between starts.
 *
 * LinkedIn scores bursts of Voyager calls from one session as automation, so
 * every outbound request funnels through a single queue that guarantees at
 * least `minIntervalMs` between two requests, regardless of concurrency.
 */
export class ThrottleQueue {
  private chain: Promise<unknown> = Promise.resolve();
  private lastStart = 0;

  constructor(private readonly minIntervalMs: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const scheduled = this.chain.then(async () => {
      const wait = this.lastStart + this.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait);
      this.lastStart = Date.now();
      return task();
    });

    // Keep the chain alive even when a task rejects.
    this.chain = scheduled.then(
      () => undefined,
      () => undefined
    );

    return scheduled;
  }
}

/** Full jitter exponential backoff. */
export function backoffDelay(attempt: number, baseMs = 500, capMs = 8000): number {
  const exp = Math.min(capMs, baseMs * 2 ** attempt);
  return Math.round(Math.random() * exp);
}
