export type WatchlistRefreshEnvironment<TTimer> = {
  isVisible: () => boolean;
  isOnline: () => boolean;
  schedule: (callback: () => void, delayMs: number) => TTimer;
  cancel: (timer: TTimer) => void;
  subscribeVisibility: (callback: () => void) => () => void;
  subscribeOnline: (callback: () => void) => () => void;
};

export function startWatchlistVisibleRefresh<TTimer>(options: {
  refresh: () => void | Promise<unknown>;
  environment: WatchlistRefreshEnvironment<TTimer>;
  intervalMs?: number;
}) {
  const { refresh, environment } = options;
  const intervalMs = options.intervalMs ?? 8_000;
  let stopped = false;
  let running = false;
  let timer: TTimer | undefined;

  const schedule = () => {
    if (stopped) return;
    if (timer !== undefined) environment.cancel(timer);
    timer = environment.schedule(() => void run(), intervalMs);
  };
  const run = async () => {
    if (stopped || running || !environment.isVisible() || !environment.isOnline()) {
      schedule();
      return;
    }
    running = true;
    try {
      await refresh();
    } catch {
      // The data loader owns user-visible error state. Keep the bounded retry alive.
    } finally {
      running = false;
      schedule();
    }
  };
  const resume = () => {
    if (environment.isVisible() && environment.isOnline()) void run();
  };
  const unsubscribeVisibility = environment.subscribeVisibility(resume);
  const unsubscribeOnline = environment.subscribeOnline(resume);
  schedule();

  return () => {
    stopped = true;
    if (timer !== undefined) environment.cancel(timer);
    unsubscribeVisibility();
    unsubscribeOnline();
  };
}
