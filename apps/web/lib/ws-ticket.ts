import { authenticatedFetch } from '@/lib/authenticated-fetch';

export type WsTicketTarget = 'alerts' | 'sd' | 'dashboard' | 'analytics' | 'forensics' | 'lnpr';
export type WsTicketOptions = {
  agentId?: string;
  cameraId?: string;
};

const RATE_LIMIT_COOLDOWN_MS = 15_000;
const retryAfterUntilByTarget = new Map<WsTicketTarget, number>();

function retryAfterMs(res: Response) {
  const retryAfter = res.headers.get('retry-after');
  if (!retryAfter) return RATE_LIMIT_COOLDOWN_MS;

  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(1_000, seconds * 1000);
  }

  const retryAt = Date.parse(retryAfter);
  if (Number.isFinite(retryAt)) {
    return Math.max(1_000, retryAt - Date.now());
  }

  return RATE_LIMIT_COOLDOWN_MS;
}

export async function fetchWsTicket(
  target: WsTicketTarget = 'alerts',
  options?: WsTicketOptions,
  expectedScope?: string | null,
): Promise<string | undefined> {
  try {
    const retryAfterUntil = retryAfterUntilByTarget.get(target) ?? 0;
    if (retryAfterUntil > Date.now()) {
      return undefined;
    }

    const request: typeof fetch = expectedScope === undefined ? fetch :
      (input, init) => authenticatedFetch(expectedScope, input, init);
    const res = await request('/web-api/ws-ticket', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        scope: target,
        ...(options?.agentId ? { agentId: options.agentId } : {}),
        ...(options?.cameraId ? { cameraId: options.cameraId } : {}),
      }),
      cache: 'no-store',
    });
    if (!res.ok) {
      if (res.status === 429) {
        retryAfterUntilByTarget.set(target, Date.now() + retryAfterMs(res));
      }
      return undefined;
    }
    const data = (await res.json()) as { ticket?: unknown };
    return typeof data.ticket === 'string' ? data.ticket : undefined;
  } catch {
    return undefined;
  }
}
