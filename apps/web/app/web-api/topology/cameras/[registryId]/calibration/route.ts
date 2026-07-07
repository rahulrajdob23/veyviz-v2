import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { resolveTopologyApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveTopologyApiBase();

type RouteContext = {
  params: Promise<{
    registryId: string;
  }>;
};

async function ensureAuthenticated(req: NextRequest) {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  return auth.accessToken;
}

async function proxyJsonResponse(upstream: Response) {
  const payloadText = await upstream.text();
  return new NextResponse(payloadText, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    },
  });
}

async function target(ctx: RouteContext) {
  const { registryId } = await ctx.params;
  return `${API_BASE}/api/topology/cameras/${encodeURIComponent(registryId)}/calibration`;
}

export async function GET(req: NextRequest, ctx: RouteContext) {
  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') return accessToken;

  const upstream = await fetch(await target(ctx), {
    method: 'GET',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-cache',
    }),
    cache: 'no-store',
  });
  return proxyJsonResponse(upstream);
}

export async function PUT(req: NextRequest, ctx: RouteContext) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') return accessToken;

  const body = await req.text();
  const upstream = await fetch(await target(ctx), {
    method: 'PUT',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': req.headers.get('content-type') ?? 'application/json',
      'Cache-Control': 'no-store',
    }),
    body,
    cache: 'no-store',
  });
  return proxyJsonResponse(upstream);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') return accessToken;

  const upstream = await fetch(await target(ctx), {
    method: 'DELETE',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-store',
    }),
    cache: 'no-store',
  });
  return proxyJsonResponse(upstream);
}
