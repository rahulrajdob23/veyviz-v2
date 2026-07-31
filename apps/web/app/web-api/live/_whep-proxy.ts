import { NextResponse, type NextRequest } from 'next/server';
import { verifyStreamToken, type StreamTokenClaims } from '@/lib/stream-token';
import {
  queryStringFromSearchParams,
  stripSensitiveQueryParams,
} from '@/app/web-api/request-guards';
import { buildTicketedWhepUrl } from '@/app/web-api/live/_whep-read-ticket';

export const STREAM_TOKEN_HEADER = 'x-veyviz-stream-token';

const DEFAULT_DELETE_TOKEN_GRACE_SEC = 24 * 60 * 60;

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

function streamTokenSecret(): string {
  const secret =
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim() || '';
  if (!secret) {
    throw new Error('LIVE_STREAM_TOKEN_SECRET or NEXTAUTH_SECRET is required');
  }
  return secret;
}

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
}): Promise<NextResponse> {
  const { req, parts, mediaMtxWhepBase, ticketToken, proxyBasePath } = options;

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

  return new NextResponse(payload, {
    status: upstream.status,
    headers: responseHeaders,
  });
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
