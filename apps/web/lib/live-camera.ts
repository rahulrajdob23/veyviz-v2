import type { Camera } from '@veyviz/shared';

/**
 * A camera row as `/web-api/live/cameras` actually delivers it.
 *
 * `Camera` in `@veyviz/shared` does not declare `floorLabel` or `zoneLabel`, but the gateway
 * does send them — see `services/api-gateway/src/api/live/live-camera-row.ts` — and the Live
 * wall shows them to the operator in place of a raw agent/zone id. Before this type existed,
 * every screen that wanted them wrote its own inline `camera as { floorLabel?: string }` cast,
 * so the same wire field was described three different ways in three files.
 *
 * Both fields stay optional: they are labels the owner service may not have set, so a screen
 * must still fall back to the id. This type describes the public row without requiring stream credentials; it does not validate it.
 */
export type LiveCamera = Omit<Camera, 'rtspUrl'> & {
  floorLabel?: string;
  zoneLabel?: string;
  activeIncidentCountToday?: number | null;
  readinessStatus?: 'unavailable';
};

export async function fetchLiveCameraPage<T>(
  base: string,
  fetchPage: (url: string) => Promise<unknown>,
  cursor?: string,
  includeIncidentCounts = false,
  signal?: AbortSignal,
): Promise<{ data: T[]; nextCursor?: string }> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (cursor !== undefined && (!cursor || cursor.length > 4096)) throw new Error('Invalid camera page cursor');
  const params = new URLSearchParams({ limit: '1000', includeIncidentCounts: String(includeIncidentCounts) });
  if (cursor) params.set('cursor', cursor);
  const pending = fetchPage(`${base}${base.includes('?') ? '&' : '?'}${params}`);
  let removeAbort = () => {};
  const aborted = signal ? new Promise<never>((_, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    removeAbort = () => signal.removeEventListener('abort', onAbort);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  }) : null;
  let payload: unknown;
  try { payload = await (aborted ? Promise.race([pending, aborted]) : pending); }
  finally { removeAbort(); }
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (Array.isArray(payload)) throw new Error('Camera pagination unavailable');
  const result = payload as { data?: unknown; nextCursor?: unknown } | null;
  if (!result || !Array.isArray(result.data) || result.data.length > 1000 ||
      result.data.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid camera page');
  if (result.nextCursor !== undefined &&
      (typeof result.nextCursor !== 'string' || !result.nextCursor || result.nextCursor.length > 4096 || result.nextCursor === cursor))
    throw new Error('Invalid camera page cursor');
  return { data: result.data as T[], ...(result.nextCursor === undefined ? {} : { nextCursor: result.nextCursor as string }) };
}


export async function fetchLiveCameraPages<T>(
  base: string,
  fetchPage: (url: string) => Promise<unknown>,
  includeIncidentCounts = false,
  signal?: AbortSignal,
): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page += 1) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const separator = base.includes('?') ? '&' : '?';
    const params = new URLSearchParams({ limit: '1000', includeIncidentCounts: String(includeIncidentCounts) });
    if (cursor) params.set('cursor', cursor);
    const payload = await fetchPage(`${base}${separator}${params}`);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const result: { data?: unknown; nextCursor?: unknown } | null = Array.isArray(payload)
      ? { data: payload } : payload as { data?: unknown; nextCursor?: unknown } | null;
    if (!result || !Array.isArray(result.data) || result.data.length > 1000) throw new Error('Invalid camera page');
    items.push(...result.data as T[]);
    if (result.nextCursor === undefined) return items;
    if (typeof result.nextCursor !== 'string' || !result.nextCursor || result.nextCursor.length > 4096 || seen.has(result.nextCursor)) {
      throw new Error('Invalid camera page cursor');
    }
    cursor = result.nextCursor;
    seen.add(cursor);
  }
  throw new Error('Camera page limit exceeded');
}
