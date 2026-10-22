import type { ViewerDeliveryPolicy, ViewerRoute, ViewerVariant } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

/** Product policy is the only route order; a failed attempt never invents another route. */
export async function runConfiguredViewerRoutes(
  policy: ViewerDeliveryPolicy,
  variant: ViewerVariant,
  attempt: (route: ViewerRoute, signal: AbortSignal) => Promise<void>,
  signal: AbortSignal,
  startedAt = Date.now(),
): Promise<ViewerRoute> {
  const deadline = startedAt + policy.startupDeadlineMs;
  let lastError: unknown = new Error('No configured playback route');
  const routes = policy.variants[variant];
  for (const [index, route] of routes.entries()) {
    if (signal.aborted) throw new DOMException('Playback cancelled', 'AbortError');
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    const laterRoutes = routes.length - index - 1;
    const reserve = route === 'cloud' && laterRoutes > 0
      ? Math.min(policy.peerAttemptMs * laterRoutes, remaining * laterRoutes / (laterRoutes + 1))
      : 0;
    const timeout = setTimeout(abort, route === 'p2p' || route === 'turn'
      ? Math.min(policy.peerAttemptMs, remaining) : remaining - reserve);
    let accepted = false;
    let rejectAbort: (() => void) | undefined;
    try {
      await Promise.race([
        new Promise<never>((_, reject) => {
          rejectAbort = () => reject(new DOMException('Playback attempt expired', 'AbortError'));
          controller.signal.addEventListener('abort', rejectAbort, { once: true });
        }),
        Promise.resolve().then(() => {
          if (controller.signal.aborted) throw new DOMException('Playback cancelled', 'AbortError');
          return attempt(route, controller.signal);
        }),
      ]);
      if (controller.signal.aborted) throw new DOMException('Playback cancelled', 'AbortError');
      accepted = true;
      return route;
    } catch (error) {
      lastError = controller.signal.aborted && !signal.aborted ? new Error('timeout') : error;
      if ((error as { status?: number })?.status === 409) throw error;
    } finally {
      clearTimeout(timeout);
      if (rejectAbort) controller.signal.removeEventListener('abort', rejectAbort);
      if (!accepted) {
        signal.removeEventListener('abort', abort);
        controller.abort();
      }
    }
    if (signal.aborted) throw new DOMException('Playback cancelled', 'AbortError');
    if (policy.fallbackDelayMs > 0 && Date.now() < deadline) {
      await new Promise<void>((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(new DOMException('Playback cancelled', 'AbortError'));
        };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort);
          resolve();
        }, Math.min(policy.fallbackDelayMs, deadline - Date.now()));
        signal.addEventListener('abort', abort, { once: true });
      });
    }
  }
  throw lastError;
}
