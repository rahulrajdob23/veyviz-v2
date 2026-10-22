import { NextResponse, type NextRequest } from 'next/server';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  streamTokenSecret,
  verifyStreamToken,
  type StreamTokenClaims,
} from '@/lib/stream-token';
import {
  queryStringFromSearchParams,
  stripSensitiveQueryParams,
} from '@/app/web-api/request-guards';
import { buildTicketedWhepUrl } from '@/app/web-api/live/_whep-read-ticket';

export const STREAM_TOKEN_HEADER = 'x-veyviz-stream-token';

const DEFAULT_DELETE_TOKEN_GRACE_SEC = 24 * 60 * 60;
const CLEANUP_COOKIE = 'veyviz_whep_cleanup';
const SESSION_SECRET = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanupSignature(payload: string): string {
  return createHmac('sha256', streamTokenSecret())
    .update(`veyviz:whep-cleanup:v1:${payload}`).digest('base64url');
}

function cleanupCapability(subject: string, path: string): string {
  const payload = Buffer.from(JSON.stringify({
    subject, path, exp: Math.floor(Date.now() / 1000) + DEFAULT_DELETE_TOKEN_GRACE_SEC,
  })).toString('base64url');
  return `${payload}.${cleanupSignature(payload)}`;
}

function hasCleanupCapability(req: NextRequest, subject: string, path: string): boolean {
  const token = req.cookies.get(CLEANUP_COOKIE)?.value ?? '';
  if (!token || token.length > 4096) return false;
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(cleanupSignature(payload));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return claims.subject === subject && claims.path === path &&
      Number.isSafeInteger(claims.exp) && claims.exp > Math.floor(Date.now() / 1000);
  } catch {
    return false;
  }
}

function canonicalSessionPath(parts: string[]): string | null {
  return parts.length === 8 && parts[0] === 'tenants' && parts[2] === 'agents' &&
    parts[6] === 'whep' && SESSION_SECRET.test(parts[7]) &&
    [parts[1], parts[3], parts[4]].every((part) => /^[A-Za-z0-9_:-][A-Za-z0-9._:-]{0,254}$/.test(part))
    ? `/${parts.join('/')}` : null;
}

/** MediaMTX DELETE accepts its opaque Location secret; it never needs a new read grant. */
export async function forwardBrowserWhepCleanup(options: {
  req: NextRequest; parts: string[]; subject: string; mediaMtxWhepBase: string; proxyBasePath: string;
}): Promise<NextResponse> {
  const { req, parts, subject, mediaMtxWhepBase, proxyBasePath } = options;
  const path = canonicalSessionPath(parts);
  if (!path) return NextResponse.json({ error: 'Invalid WHEP session path' }, { status: 400 });
  if (!hasCleanupCapability(req, subject, path))
    return NextResponse.json({ error: 'Invalid WHEP cleanup capability' }, { status: 403 });
  let upstream: Response;
  try {
    upstream = await fetch(`${mediaMtxWhepBase}${path}`, {
      method: 'DELETE', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000),
    });
  } catch {
    return NextResponse.json({ error: 'WHEP cleanup unavailable' }, { status: 502 });
  }
  // Only absence or a successful secret-scoped deletion proves cleanup. An
  // authentication/control failure must never be presented as success.
  if (!upstream.ok && upstream.status !== 404)
    return NextResponse.json({ error: 'WHEP cleanup failed' }, { status: 502 });
  const response = new NextResponse(null, { status: 204, headers: { 'cache-control': 'no-store' } });
  response.cookies.set(CLEANUP_COOKIE, '', {
    httpOnly: true, secure: true, sameSite: 'strict', path: `${proxyBasePath}${path}`, maxAge: 0,
  });
  return response;
}

/**
 * Query keys that must never reach MediaMTX or be echoed back to the browser in a Location
 * header. Shared by the browser and machine WHEP routes so a key can only ever be added once.
 */
const SENSITIVE_QUERY_KEYS = [
  'st',
  'access_token',
  'id_token',
  'token',
  'ticket',
  'jwt',
  'authorization',
  'assertion',
  'bearer',
];

export type WhepRouteContext = {
  params: Promise<{
    path?: string[];
  }>;
};

export type WhepTarget = { tenantId: string; agentId: string; cameraId: string };

/**
 * A DELETE is a session teardown, so an expired token still has to be honoured — otherwise a
 * client that slept past expiry can never release its upstream WHEP session.
 */
function cleanupTokenGraceSec(): number {
  const configured = Number(process.env.LIVE_STREAM_DELETE_TOKEN_GRACE_SEC);
  if (!Number.isFinite(configured)) {
    return DEFAULT_DELETE_TOKEN_GRACE_SEC;
  }
  return Math.max(0, Math.floor(configured));
}

/** Verifies the caller's stream token, returning the 401 response to send instead on failure. */
export function verifyWhepStreamToken(req: NextRequest): StreamTokenClaims | NextResponse {
  const signedToken = req.headers.get(STREAM_TOKEN_HEADER)?.trim() || '';
  if (!signedToken) {
    return NextResponse.json({ error: 'Missing stream token' }, { status: 401 });
  }

  const claims = verifyStreamToken(
    signedToken,
    streamTokenSecret(),
    req.method === 'DELETE' ? { expirationLeewaySec: cleanupTokenGraceSec() } : undefined,
  );
  if (!claims) {
    return NextResponse.json({ error: 'Invalid stream token' }, { status: 401 });
  }
  return claims;
}

export async function whepPathParts(ctx: WhepRouteContext): Promise<string[]> {
  const resolvedParams = await ctx.params;
  const parts = (resolvedParams.path ?? [])
    .map((value) => decodeURIComponent(value).trim())
    .filter(Boolean);
  if (parts[0] === 'whep') {
    return parts.slice(1);
  }
  return parts;
}

export function extractTenantAgentCamera(parts: string[]): WhepTarget | null {
  const tenantIdx = parts.indexOf('tenants');
  const tenantId = tenantIdx >= 0 ? parts[tenantIdx + 1]?.trim() || '' : '';
  const idx = parts.indexOf('agents');
  if (idx < 0) return null;
  const agentId = parts[idx + 1]?.trim() || '';
  const cameraId = parts[idx + 2]?.trim() || '';
  if (!tenantId || !agentId || !cameraId) return null;
  return { tenantId, agentId, cameraId };
}

function requestOrigin(req: NextRequest): string {
  const forwardedProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || req.headers.get('host')?.trim();
  if (forwardedProto && host) {
    return `${forwardedProto}://${host}`;
  }
  return req.nextUrl.origin;
}

/** Rewrites MediaMTX's session Location back through this BFF so the upstream host stays hidden. */
function toProxyLocation(
  req: NextRequest,
  upstreamLocation: string,
  mediaMtxWhepBase: string,
  proxyBasePath: string,
): string | null {
  try {
    const resolved = new URL(`${mediaMtxWhepBase}/`);
    const loc = new URL(upstreamLocation, resolved);
    const sanitized = stripSensitiveQueryParams(loc.searchParams, SENSITIVE_QUERY_KEYS);
    return `${requestOrigin(req)}${proxyBasePath}${loc.pathname}${queryStringFromSearchParams(sanitized)}`;
  } catch {
    return null;
  }
}

function resolveContentType(
  req: NextRequest,
  upstream: Response,
  payloadSize: number,
): string | null {
  const upstreamType = upstream.headers.get('content-type');
  if (upstreamType) {
    return upstreamType;
  }
  if (payloadSize === 0) {
    return null;
  }
  if (req.method === 'POST' || req.method === 'PATCH') {
    return 'application/sdp; charset=utf-8';
  }
  return 'application/octet-stream';
}

/**
 * Forwards an authorized WHEP request to MediaMTX and relays the response. Callers own
 * authentication and authorization; by the time this runs the caller is already proven entitled
 * to `parts` and holds a MediaMTX read ticket.
 */
export async function forwardWhepRequest(options: {
  req: NextRequest;
  parts: string[];
  mediaMtxWhepBase: string;
  ticketToken: string;
  proxyBasePath: string;
  cleanupSubject?: string;
}): Promise<NextResponse> {
  const { req, parts, mediaMtxWhepBase, ticketToken, proxyBasePath, cleanupSubject } = options;

  const upstreamUrl = buildTicketedWhepUrl(mediaMtxWhepBase, parts, req, ticketToken, (request) =>
    queryStringFromSearchParams(
      stripSensitiveQueryParams(request.nextUrl.searchParams, SENSITIVE_QUERY_KEYS),
    ),
  );

  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'if-match']) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }

  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();

  const upstream = await fetch(upstreamUrl, {
    method: req.method,
    headers,
    body,
    cache: 'no-store',
    redirect: 'manual',
  });

  const payload = await upstream.arrayBuffer();
  const responseHeaders = new Headers();
  const contentType = resolveContentType(req, upstream, payload.byteLength);
  if (contentType) {
    responseHeaders.set('content-type', contentType);
  }
  responseHeaders.set('cache-control', 'no-store');

  const upstreamLocation = upstream.headers.get('location');
  let cleanupPath: string | null = null;
  if (cleanupSubject && req.method === 'POST' && upstream.status === 201) {
    try {
      const location = new URL(upstreamLocation ?? '', `${mediaMtxWhepBase}/`);
      const locationParts = location.pathname.slice(1).split('/').map(decodeURIComponent);
      cleanupPath = canonicalSessionPath(locationParts);
      if (location.origin !== new URL(mediaMtxWhepBase).origin || !cleanupPath ||
          locationParts.slice(0, -1).join('/') !== parts.join('/')) cleanupPath = null;
    } catch { cleanupPath = null; }
    if (!cleanupPath)
      return NextResponse.json({ error: 'Invalid upstream WHEP session location' }, { status: 502 });
  }
  if (upstreamLocation) {
    const proxied = toProxyLocation(req, upstreamLocation, mediaMtxWhepBase, proxyBasePath);
    if (proxied) {
      responseHeaders.set('location', proxied);
    }
  }

  // The session is gone either way, so a teardown of an already-closed session is a success.
  if (req.method === 'DELETE' && (upstream.status === 401 || upstream.status === 404)) {
    return new NextResponse(null, { status: 204, headers: responseHeaders });
  }

  const response = new NextResponse(payload, {
    status: upstream.status,
    headers: responseHeaders,
  });
  if (cleanupSubject && cleanupPath) response.cookies.set(CLEANUP_COOKIE, cleanupCapability(cleanupSubject, cleanupPath), {
    httpOnly: true, secure: true, sameSite: 'strict', path: `${proxyBasePath}${cleanupPath}`,
    maxAge: DEFAULT_DELETE_TOKEN_GRACE_SEC,
  });
  return response;
}

export function whepOptionsResponse(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: {
      allow: 'OPTIONS, POST, PATCH, DELETE',
      'cache-control': 'no-store',
    },
  });
}
