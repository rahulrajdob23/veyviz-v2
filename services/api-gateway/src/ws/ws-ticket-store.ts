import { randomUUID } from 'crypto';
import Redis from 'ioredis';
import { SignJWT, jwtVerify } from 'jose';
import { readFileSync } from 'node:fs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import type { RequestUser } from '../auth/types';

export const WS_TICKET_SCOPES = [
  'alerts',
  'dashboard',
  'analytics',
  'dashboard-stats',
  'forensics',
  'lnpr',
] as const;

export type WsTicketScope = (typeof WS_TICKET_SCOPES)[number];

export type WsTicketRecord = {
  sub: string;
  tenantId: string;
  roles: string[];
  principalIds?: string[];
  sourceIp?: string;
  sid?: string;
  jti?: string;
  scope: WsTicketScope;
  expiresAt: number;
};

export type WsTicketIssue = {
  ticket: string;
  expiresInMs: number;
};

const DEFAULT_TTL_MS_RAW = Number(process.env.WS_TICKET_TTL_MS ?? '60000');
const DEFAULT_TTL_MS = Number.isFinite(DEFAULT_TTL_MS_RAW)
  ? Math.max(5_000, Math.floor(DEFAULT_TTL_MS_RAW))
  : 60_000;
const MAX_TTL_MS = 5 * 60_000;
const WS_TICKET_ISSUER =
  process.env.WS_TICKET_ISSUER?.trim() || 'veyviz-api-gateway';
const WS_TICKET_AUDIENCE =
  process.env.WS_TICKET_AUDIENCE?.trim() || 'veyviz-realtime';
const readSecretFile = (filePath: string) => readFileSync(filePath, 'utf8');
const WS_TICKET_SECRET = resolveSecretEnvValue({
  fileKeys: ['WS_TICKET_SECRET_FILE'],
  valueKeys: ['WS_TICKET_SECRET'],
  readFile: readSecretFile,
});

if (!WS_TICKET_SECRET) {
  throw new Error('WS_TICKET_SECRET is required for websocket ticket signing.');
}

const WS_TICKET_KEY = new TextEncoder().encode(WS_TICKET_SECRET);
const consumedTicketJti = new Map<string, number>();
const WS_TICKET_REDIS_URL = resolveSecretEnvValue({
  fileKeys: ['WS_TICKET_REDIS_URL_FILE', 'REDIS_URL_FILE'],
  valueKeys: ['WS_TICKET_REDIS_URL', 'REDIS_URL'],
  readFile: readSecretFile,
});
let ticketRedisClient: Redis | null = null;

// No init-failure latch. This used to set `ticketRedisInitFailed = true` on the
// first connect error and never try again, so a single Redis blip made every
// websocket ticket in this pod fail replay-guard enforcement - and therefore be
// rejected - for the rest of the process lifetime, with no log line. Failing one
// request closed is correct; failing every future request closed forever, in
// silence, is an outage nobody can see. Each call now retries the connection.
async function getTicketRedisClient(): Promise<Redis | null> {
  if (!WS_TICKET_REDIS_URL) return null;
  if (!ticketRedisClient) {
    ticketRedisClient = new Redis(WS_TICKET_REDIS_URL, { lazyConnect: true });
    // ioredis emits 'error' on every reconnect attempt; an unhandled one would
    // crash the process.
    ticketRedisClient.on('error', () => undefined);
  }
  const status = ticketRedisClient.status;
  if (status !== 'wait' && status !== 'end' && status !== 'close') {
    return ticketRedisClient;
  }
  try {
    await ticketRedisClient.connect();
    return ticketRedisClient;
  } catch (error) {
    console.warn(
      `[ws-ticket] Redis unavailable for single-use ticket enforcement; rejecting this ticket: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return null;
  }
}

async function consumeTicketJtiOnce(
  jti: string,
  expiresAt: number,
): Promise<boolean> {
  const now = Date.now();
  const remainingMs = Math.max(1_000, expiresAt - now);
  const redisConfigured = Boolean(WS_TICKET_REDIS_URL);

  const redis = await getTicketRedisClient();
  if (redis) {
    const key = `ws:ticket:jti:${jti}`;
    try {
      const ok = await redis.set(key, '1', 'PX', remainingMs, 'NX');
      return ok === 'OK';
    } catch (error) {
      // Fail closed, but say so. Without this the throw unwound to the caller's
      // blanket `catch { return null }` and a Redis outage was reported to the
      // operator as an invalid ticket - identical to a forged one.
      console.warn(
        `[ws-ticket] replay guard unavailable; rejecting ticket: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return false;
    }
  }

  if (redisConfigured) {
    return false;
  }

  for (const [localKey, expiry] of consumedTicketJti.entries()) {
    if (expiry <= now) {
      consumedTicketJti.delete(localKey);
    }
  }

  const existingExpiry = consumedTicketJti.get(jti);
  if (existingExpiry && existingExpiry > now) {
    return false;
  }

  consumedTicketJti.set(jti, Math.max(expiresAt, now + 5_000));
  return true;
}

function clampTtlMs(ttlMs: number): number {
  if (!Number.isFinite(ttlMs)) return 60_000;
  return Math.max(5_000, Math.min(ttlMs, MAX_TTL_MS));
}

export async function issueWsTicket(
  user: RequestUser,
  scope: WsTicketScope,
  ttlMs = DEFAULT_TTL_MS,
  sourceIp?: string,
): Promise<WsTicketIssue> {
  const now = Date.now();
  const effectiveTtl = clampTtlMs(ttlMs);
  const nowSec = Math.floor(now / 1000);
  const expSec = Math.floor((now + effectiveTtl) / 1000);
  const ticket = await new SignJWT({
    tenantId: user.tenantId,
    roles: user.roles,
    ...(['alerts', 'dashboard', 'analytics', 'lnpr', 'dashboard-stats', 'forensics'].includes(scope)
      ? {
          principalIds: user.principalIds,
          sourceIp: sourceIp?.trim() || undefined,
        }
      : {}),
    sid: user.sid,
    sessionJti: user.jti,
    scope,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.sub)
    .setIssuer(WS_TICKET_ISSUER)
    .setAudience(WS_TICKET_AUDIENCE)
    .setIssuedAt(nowSec)
    .setExpirationTime(expSec)
    .setJti(randomUUID())
    .sign(WS_TICKET_KEY);

  return { ticket, expiresInMs: effectiveTtl };
}

export async function consumeWsTicket(
  ticket: string,
  scope: WsTicketScope,
): Promise<WsTicketRecord | null> {
  return consumeWsTicketForScopes(ticket, [scope]);
}

export async function consumeWsTicketForScopes(
  ticket: string,
  scopes: readonly WsTicketScope[],
): Promise<WsTicketRecord | null> {
  try {
    const { payload } = await jwtVerify(ticket, WS_TICKET_KEY, {
      issuer: WS_TICKET_ISSUER,
      audience: WS_TICKET_AUDIENCE,
      algorithms: ['HS256'],
    });

    const payloadScope = typeof payload.scope === 'string' ? payload.scope : '';
    if (!isWsTicketScope(payloadScope) || !scopes.includes(payloadScope)) {
      return null;
    }

    const tenantId =
      typeof payload.tenantId === 'string' ? payload.tenantId.trim() : '';
    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const roles = Array.isArray(payload.roles)
      ? payload.roles.filter((role): role is string => typeof role === 'string')
      : [];
    const principalIds = Array.isArray(payload.principalIds)
      ? Array.from(
          new Set(
            payload.principalIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter((id) => id.length > 0 && id.length <= 128),
          ),
        )
      : [];
    const sourceIp =
      typeof payload.sourceIp === 'string' && payload.sourceIp.length <= 128
        ? payload.sourceIp.trim() || undefined
        : undefined;
    const sid =
      typeof payload.sid === 'string' ? payload.sid.trim() : undefined;
    const sessionJti =
      typeof payload.sessionJti === 'string'
        ? payload.sessionJti.trim()
        : undefined;
    const jti = typeof payload.jti === 'string' ? payload.jti.trim() : '';

    if (!tenantId || !sub || !jti) {
      return null;
    }

    const expiresAt =
      typeof payload.exp === 'number'
        ? Math.floor(payload.exp * 1000)
        : Date.now();
    if (!(await consumeTicketJtiOnce(jti, expiresAt))) {
      return null;
    }

    return {
      sub,
      tenantId,
      roles,
      principalIds,
      sourceIp,
      sid,
      jti: sessionJti,
      scope: payloadScope,
      expiresAt,
    };
  } catch {
    return null;
  }
}

function isWsTicketScope(value: string): value is WsTicketScope {
  return (WS_TICKET_SCOPES as readonly string[]).includes(value);
}
