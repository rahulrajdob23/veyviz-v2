import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest, hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { resolveAlertsApiBase } from '@/lib/server/upstream-policy';
import { requireAccessToken } from '@/app/web-api/_shared';

const ALERTS_API_BASE = resolveAlertsApiBase();

type RouteContext = {
  params: Promise<{
    path?: string[];
  }>;
};

async function forward(req: NextRequest, ctx: RouteContext) {
  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return NextResponse.json({ error: 'query token parameters are not allowed' }, { status: 400 });
  }

  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') return accessToken;

  const resolvedParams = await ctx.params;
  const path = resolvedParams.path ?? [];
  if (!path.length) {
    return NextResponse.json({ error: 'Missing path' }, { status: 404 });
  }

  const upstreamUrl = `${ALERTS_API_BASE}/api/alert-types/${path.join('/')}${req.nextUrl.search}`;
  const method = req.method;
  const contentType = req.headers.get('content-type');
  const accept = req.headers.get('accept');

  const upstreamHeaders = new Headers(
    withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    }),
  );
  if (contentType) upstreamHeaders.set('Content-Type', contentType);
  if (accept) upstreamHeaders.set('Accept', accept);

  let body: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await req.arrayBuffer();
    body = raw.byteLength > 0 ? raw : undefined;
  }

  const upstream = await fetch(upstreamUrl, {
    method,
    headers: upstreamHeaders,
    body,
    cache: 'no-store',
    redirect: 'manual',
  });

  const responseHeaders = new Headers();
  const upstreamContentType = upstream.headers.get('content-type');
  if (upstreamContentType) {
    responseHeaders.set('content-type', upstreamContentType);
  }
  const upstreamLocation = upstream.headers.get('location');
  if (upstreamLocation) {
    responseHeaders.set('location', upstreamLocation);
  }
  responseHeaders.set('cache-control', 'no-store');

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export async function GET(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function PUT(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}
