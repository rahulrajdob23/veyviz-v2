export type AdaptivePollerOptions = {
  /** Gap between runs while the tick keeps finding work. Matches the fixed interval it replaces. */
  activeIntervalMs: number;
  /** Ceiling the idle gap doubles up to. Also the worst-case latency for the first event after idle. */
  maxIdleIntervalMs: number;
  /** Spread across replicas so pods do not claim in lockstep. Defaults to activeIntervalMs. */
  startJitterMs?: number;
  /** Injectable for deterministic tests. */
  random?: () => number;
};

export type AdaptivePoller = { stop(): void };

/**
 * Polls at `activeIntervalMs` while `tick` reports work and doubles the gap towards
 * `maxIdleIntervalMs` while it does not. A setTimeout chain, never setInterval, so a slow
 * tick can never overlap itself.
 */
export function startAdaptivePoller(
  options: AdaptivePollerOptions,
  tick: () => boolean | Promise<boolean>,
): AdaptivePoller {
  const activeIntervalMs = Math.max(1, Math.trunc(options.activeIntervalMs));
  const maxIdleIntervalMs = Math.max(
    activeIntervalMs,
    Math.trunc(options.maxIdleIntervalMs),
  );
  const startJitterMs = Math.max(
    0,
    Math.trunc(options.startJitterMs ?? activeIntervalMs),
  );
  const random = options.random ?? Math.random;

  let delayMs = activeIntervalMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const schedule = (waitMs: number) => {
    if (stopped) return;
    timer = setTimeout(() => void run(), waitMs);
    // Node timers unref; this lib is typed without node types, and browsers have no unref.
    (timer as unknown as { unref?: () => void }).unref?.();
  };

  const run = async () => {
    timer = undefined;
    let didWork = false;
    try {
      didWork = await tick();
    } catch {
      // A throwing tick counts as idle: back off instead of hammering a broken dependency.
    }
    delayMs = didWork
      ? activeIntervalMs
      : Math.min(Math.max(delayMs, activeIntervalMs) * 2, maxIdleIntervalMs);
    schedule(delayMs);
  };

  schedule(Math.trunc(random() * startJitterMs));

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}
