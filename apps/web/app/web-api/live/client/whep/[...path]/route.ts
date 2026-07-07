import { NextResponse, type NextRequest } from 'next/server';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';
import { verifyStreamToken } from '@/lib/stream-token';
import {
  guardMutationRequest,
  queryStringFromSearchParams,
  stripSensitiveQueryParams,
} from '@/app/web-api/request-guards';
import { resolveMediaMtxWhepBase } from '@/lib/server/upstream-policy';
import {
  buildTicketedWhepUrl,
  extractStreamVariant,
  issueWhepReadTicket,
  MACHINE_WHEP_STREAM_VARIANTS,
} from '@/app/web-api/live/_whep-read-ticket';

const MEDIA_MTX_WHEP_BASE = resolveMediaMtxWhepBase();

const STREAM_TOKEN_HEADER = 'x-veyviz-stream-token';
const DELETE_TOKEN_GRACE_SEC = 24 * 60 * 60;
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

type RouteContext = {
  params: Promise<{
    path?: string[];
  }>;
};

function streamTokenSecret(): string {
  const secret =
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim() || '';
  if (!secret) {
    throw new Error('LIVE_STREAM_TOKEN_SECRET or NEXTAUTH_SECRET is required');
  }
  return secret;
}

function cleanupTokenGraceSec(): number {
  const configured = Number(process.env.LIVE_STREAM_DELETE_TOKEN_GRACE_SEC);
  if (!Number.isFinite(configured)) {
    return DELETE_TOKEN_GRACE_SEC;
  }
  return Math.max(0, Math.floor(configured));
}

async function normalizedPathParts(ctx: RouteContext): Promise<string[]> {
  const resolvedParams = await ctx.params;
  const parts = (resolvedParams.path ?? [])
    .map((value) => decodeURIComponent(value).trim())
    .filter(Boolean);
  if (parts[0] === 'whep') {
    return parts.slice(1);
  }
  return parts;
}

function extractTenantAgentCamera(
  parts: string[],
): { tenantId: string; agentId: string; cameraId: string } | null {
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

function toProxyLocation(req: NextRequest, upstreamLocation: string): string | null {
  try {
    const resolved = new URL(`${MEDIA_MTX_WHEP_BASE}/`);
    const loc = new URL(upstreamLocation, resolved);
    const sanitized = stripSensitiveQueryParams(loc.searchParams, SENSITIVE_QUERY_KEYS);
    return `${requestOrigin(req)}/web-api/live/client/whep${loc.pathname}${queryStringFromSearchParams(sanitized)}`;
  } catch {
    return null;
  }
}

function buildUpstreamSearch(req: NextRequest): string {
  return queryStringFromSearchParams(
    stripSensitiveQueryParams(req.nextUrl.searchParams, SENSITIVE_QUERY_KEYS),
  );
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

async function proxy(req: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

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

  const parts = await normalizedPathParts(ctx);
  if (!parts.length) {
    return NextResponse.json({ error: 'Missing stream path' }, { status: 404 });
  }
  const target = extractTenantAgentCamera(parts);
  if (!target) {
    return NextResponse.json(
      { error: 'Path must include tenants/{tenantId}/agents/{agentId}/{cameraId}' },
      { status: 400 },
    );
  }

  if (target.agentId !== claims.agentId || target.cameraId !== claims.cameraId) {
    return NextResponse.json(
      { error: 'Stream token does not match requested camera' },
      { status: 403 },
    );
  }

  const auth = await authorizeLiveClientRequest(req, target);
  if (auth instanceof NextResponse) {
    return auth;
  }
  if (target.tenantId !== auth.tenant || target.tenantId !== claims.tenant) {
    return NextResponse.json(
      { error: 'Stream token does not match requested tenant' },
      { status: 403 },
    );
  }
  if (claims.sub !== auth.subject || claims.tenant !== auth.tenant) {
    return NextResponse.json({ error: 'Stream token mismatch' }, { status: 403 });
  }

  const variant = extractStreamVariant(parts, MACHINE_WHEP_STREAM_VARIANTS);
  if (!variant) {
    return NextResponse.json(
      { error: 'Path must include a supported stream variant' },
      { status: 400 },
    );
  }
  if (variant === 'hd_ai' && auth.principalType === 'user') {
    return NextResponse.json(
      { error: 'Machine HD stream requires a service or device principal' },
      { status: 403 },
    );
  }

  const ticket = await issueWhepReadTicket(req, auth.accessToken, target, variant);
  if (ticket instanceof NextResponse) {
    return ticket;
  }

  const upstreamUrl = buildTicketedWhepUrl(
    MEDIA_MTX_WHEP_BASE,
    parts,
    req,
    ticket.token,
    buildUpstreamSearch,
  );
  const headers = new Headers();
  const accept = req.headers.get('accept');
  const contentType = req.headers.get('content-type');
  const ifMatch = req.headers.get('if-match');
  if (accept) headers.set('accept', accept);
  if (contentType) headers.set('content-type', contentType);
  if (ifMatch) headers.set('if-match', ifMatch);

  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();

  const upstream = await fetch(upstreamUrl, {
    method: req.method,
    headers,
    body,
    cache: 'no-store',
    redirect: 'manual',
  });

  const responseHeaders = new Headers();
  const payload = await upstream.arrayBuffer();
  const upstreamType = resolveContentType(req, upstream, payload.byteLength);
  if (upstreamType) {
    responseHeaders.set('content-type', upstreamType);
  }
  responseHeaders.set('cache-control', 'no-store');
  const upstreamLocation = upstream.headers.get('location');
  if (upstreamLocation) {
    const proxied = toProxyLocation(req, upstreamLocation);
    if (proxied) {
      responseHeaders.set('location', proxied);
    }
  }

  if (req.method === 'DELETE' && (upstream.status === 401 || upstream.status === 404)) {
    return new NextResponse(null, {
      status: 204,
      headers: responseHeaders,
    });
  }

  return new NextResponse(payload, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: RouteContext) {
  return proxy(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  return proxy(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  return proxy(req, ctx);
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      allow: 'OPTIONS, POST, PATCH, DELETE',
      'cache-control': 'no-store',
    },
  });
}
