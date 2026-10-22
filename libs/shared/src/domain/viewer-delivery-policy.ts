/** Product configuration. Connectors execute signed route requests, never this fallback order. */
export type ViewerVariant = 'sd' | 'hd_source';
export type ViewerRoute = 'p2p' | 'turn' | 'cloud' | 'jpeg';
export type ViewerDeliveryPolicy = {
  revision: number;
  peerAttemptMs: number;
  fallbackDelayMs: number;
  startupDeadlineMs: number;
  variants: Record<ViewerVariant, ViewerRoute[]>;
};

const DEFAULT_POLICY: ViewerDeliveryPolicy = {
  revision: 1, peerAttemptMs: 3000, fallbackDelayMs: 0, startupDeadlineMs: 15000,
  variants: { sd: ['p2p', 'turn', 'cloud', 'jpeg'], hd_source: ['p2p', 'turn', 'cloud'] },
};

export function parseViewerDeliveryPolicy(value: unknown): ViewerDeliveryPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('viewer_policy_invalid');
  const p = value as Record<string, unknown>;
  const bounded = (key: string, min: number, max: number) => {
    const n = p[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < min || n > max) throw new Error('viewer_policy_invalid');
    return n;
  };
  const revision = bounded('revision', 1, Number.MAX_SAFE_INTEGER);
  const peerAttemptMs = bounded('peerAttemptMs', 100, 10000);
  const fallbackDelayMs = bounded('fallbackDelayMs', 0, 5000);
  const startupDeadlineMs = bounded('startupDeadlineMs', 1000, 15000);
  if (peerAttemptMs > startupDeadlineMs || fallbackDelayMs > startupDeadlineMs) throw new Error('viewer_policy_invalid');
  if (!p.variants || typeof p.variants !== 'object' || Array.isArray(p.variants)) throw new Error('viewer_policy_invalid');
  const variants = {} as Record<ViewerVariant, ViewerRoute[]>;
  for (const variant of ['sd', 'hd_source'] as const) {
    const routes = (p.variants as Record<string, unknown>)[variant];
    if (!Array.isArray(routes) || routes.length === 0 || routes.length > 4 || new Set(routes).size !== routes.length ||
        routes.some(r => !['p2p', 'turn', 'cloud', ...(variant === 'sd' ? ['jpeg'] : [])].includes(r))) throw new Error('viewer_policy_invalid');
    variants[variant] = [...routes] as ViewerRoute[];
  }
  return { revision, peerAttemptMs, fallbackDelayMs, startupDeadlineMs, variants };
}

/** One documented server default; browser callers must parse the authenticated response. */
export function readViewerDeliveryPolicy(raw: string | undefined): ViewerDeliveryPolicy {
  return parseViewerDeliveryPolicy(raw === undefined ? DEFAULT_POLICY : JSON.parse(raw));
}
