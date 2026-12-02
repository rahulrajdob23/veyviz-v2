import { isDeepStrictEqual } from 'node:util';
import type { Request } from 'express';
import { decodeJwt } from 'jose';
import {
  CommandTowerReadAuthorityRequestV3Schema, CommandTowerReadResourceV3Schema,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';
import type { RequestUser } from '../../auth/types';

const privateIssuerPath = '/veyviz-command-tower-issuer/core-k8s-v3';
const timeoutMs = 2000;
const maxBrowserTokenLength = 24_576;
const maxWorkloadTokenLength = 8192;
const maxIssuerResponseBytes = 4096;
const compactJwt = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const dnsLabel = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const privateHostname = new RegExp(`^${dnsLabel}\\.${dnsLabel}\\.svc\\.cluster\\.local$`);
const tenantSlug = new RegExp(`^${dnsLabel}$`);

type GuardedRequest = Pick<Request, 'headers'> & { user?: RequestUser };
const MAX_DATE_MILLIS = 8_640_000_000_000_000;

export function parseCommandTowerCoreReadResource(resource: unknown) {
  const parsed = CommandTowerReadResourceV3Schema.safeParse(resource);
  if (!parsed.success) return null;
  if (parsed.data.kind === 'ticket') return parsed.data;
  const { level, siteId, to, cursor } = parsed.data.query;
  return (level === 'tickets' || (level === 'site' && cursor === undefined)) && siteId && to <= MAX_DATE_MILLIS &&
    (cursor === undefined || /^[A-Za-z0-9_-]{1,1024}$/.test(cursor)) ? parsed.data : null;
}

export type CommandTowerIssuerFetch = (
  endpoint: string,
  init: {
    method: 'POST';
    redirect: 'error';
    signal: AbortSignal;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<Pick<Response, 'status' | 'redirected' | 'url' | 'headers'> & {
  body: ReadableStream<Uint8Array> | null;
}>;

export type CommandTowerPrivateIssuerDependencies = {
  enabled?: boolean;
  privateIssuerOrigin?: string;
  tenantIssuer?: string;
  proofSource?: {
    readCoreProjectedProof(audience: string, signal: AbortSignal): Promise<string | null>;
  };
  fetch?: CommandTowerIssuerFetch;
};

function httpsUrl(value: string | undefined) {
  if (!value || value.length > 512 || value.includes('?') || value.includes('#')) return null;
  const url = new URL(value);
  return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? url : null;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

function liveExpiration(exp: unknown): exp is number {
  return typeof exp === 'number' && Number.isSafeInteger(exp) && exp > nowSeconds();
}

async function readCompactAssertion(response: Awaited<ReturnType<CommandTowerIssuerFetch>>, endpoint: string) {
  if (response.status !== 200 || response.redirected || response.url !== endpoint
      || response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/jwt') {
    void response.body?.cancel().catch(() => undefined);
    return null;
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  let complete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        complete = true;
        return Buffer.concat(chunks, size).toString('utf8');
      }
      size += value.byteLength;
      if (size > maxIssuerResponseBytes) return null;
      chunks.push(Buffer.from(value));
    }
  } finally {
    if (!complete) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** The future guarded Core caller supplies its same request after current read-scope checks. */
export async function requestCommandTowerPrivateAssertion(
  request: GuardedRequest,
  resource: unknown,
  dependencies: CommandTowerPrivateIssuerDependencies,
): Promise<string | null> {
  const { enabled, proofSource, tenantIssuer, fetch } = dependencies;
  if (enabled !== true || !proofSource || !fetch) return null;

  try {
    const { user } = request;
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ') || user?.principalType !== 'user'
        || user.authnMethod !== 'bearer' || !user.sub || !user.sid || !tenantSlug.test(user.tenantId)
        || user.raw?.sub !== user.sub || user.raw.sid !== user.sid || user.raw.jti !== user.jti
        || user.raw.azp !== 'hub-web' || user.raw.iss !== tenantIssuer || !liveExpiration(user.raw.exp)) return null;
    const originalAccessToken = header.slice(7).trim();
    if (originalAccessToken.length > maxBrowserTokenLength || !compactJwt.test(originalAccessToken)
        || !isDeepStrictEqual(decodeJwt(originalAccessToken), user.raw)) return null;

    const selection = parseCommandTowerCoreReadResource(resource);
    if (!selection) return null;
    const realm = httpsUrl(tenantIssuer);
    const origin = httpsUrl(dependencies.privateIssuerOrigin);
    if (!realm || realm.href !== tenantIssuer || !realm.pathname.endsWith(`/realms/${user.tenantId}`)
        || !origin || origin.origin !== dependencies.privateIssuerOrigin || !privateHostname.test(origin.hostname)) return null;

    const endpoint = new URL(origin.origin);
    endpoint.pathname = realm.pathname + privateIssuerPath;
    const audience = realm.href + privateIssuerPath;
    const body = JSON.stringify({ version: 3, originalAccessToken, resource: selection });
    if (Buffer.byteLength(body) > 32 * 1024) return null;
    const signal = AbortSignal.timeout(timeoutMs);
    const requestUrl = endpoint.href;
    const tenantId = user.tenantId;
    const expireAt = user.raw.exp;

    const send = async () => {
      const workload = await proofSource.readCoreProjectedProof(audience, signal);
      if (signal.aborted || !liveExpiration(expireAt) || !workload || workload === originalAccessToken
          || workload.length > maxWorkloadTokenLength || !compactJwt.test(workload)) return null;
      const claims = decodeJwt(workload);
      if (!Array.isArray(claims.aud) || claims.aud.length !== 1 || claims.aud[0] !== audience || !liveExpiration(claims.exp)) {
        return null;
      }
      const response = await fetch(requestUrl, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { authorization: `Bearer ${workload}`, accept: 'application/jwt', 'content-type': 'application/json' },
        body,
      });
      const assertion = await readCompactAssertion(response, requestUrl);
      if (signal.aborted || !liveExpiration(expireAt) || !assertion || assertion === originalAccessToken || assertion === workload) {
        return null;
      }
      // The receiving preflight must validate signature, actor/session, purpose and resource digest.
      const wire = CommandTowerReadAuthorityRequestV3Schema.safeParse({ version: 3, tenantId, resource: selection, assertion });
      return wire.success ? wire.data.assertion : null;
    };

    const timedOut = new Promise<null>(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }));
    return await Promise.race([send(), timedOut]);
  } catch {
    return null;
  }
}
