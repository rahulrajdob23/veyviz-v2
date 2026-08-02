/**
 * Runs one background pass over a list of tenants with a ceiling on how many run
 * at once and a ceiling on how long any single one may hold the pass.
 *
 * Both ceilings exist because of the same failure: a watcher that walked its
 * tenants one at a time, awaiting each, with no timeout. One tenant whose alerts
 * RPC hung stalled every tenant behind it — so the tenant that never got
 * evaluated was silent for exactly the reason the watcher exists to catch.
 *
 * There is no concurrency helper in this repo, and this is deliberately not a
 * general one: no results, no cancellation, no retry. A pass is a fire-and-log
 * side effect, and anything more would be a library nobody asked for.
 */
export type BoundedPassOptions = {
  concurrency: number;
  /** Per-item ceiling. Nothing here is worth holding a whole tick for. */
  timeoutMs: number;
};

export async function runBoundedPass<T>(
  items: readonly T[],
  run: (item: T) => Promise<void>,
  options: BoundedPassOptions,
  onError: (item: T, error: unknown) => void,
): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  const workerCount = Math.max(1, Math.min(Math.trunc(options.concurrency) || 1, items.length));
  const worker = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      const item = items[index] as T;
      try {
        await withTimeout(run(item), options.timeoutMs);
      } catch (error) {
        onError(item, error);
      }
    }
  };
  await Promise.all(Array.from({ length: workerCount }, worker));
}

function withTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`background pass item exceeded ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  // ponytail: the slow work is abandoned, not cancelled — the Mongo query or RPC
  // behind it keeps running to completion in the background. Bounding the pass is
  // what stops one tenant holding the tick; thread an AbortSignal through only if a
  // stuck query is ever shown to cost memory. This catch is not swallowing the
  // error, it is stopping the abandoned promise becoming an unhandled rejection
  // that takes the pod down — the caller already saw the timeout.
  void work.catch(() => undefined);
  return Promise.race([work, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
