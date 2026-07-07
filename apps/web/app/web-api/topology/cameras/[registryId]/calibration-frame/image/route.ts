import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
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

export async function GET(req: NextRequest, ctx: RouteContext) {
  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') return accessToken;

  const { registryId } = await ctx.params;
  const url = new URL(
    `${API_BASE}/api/topology/cameras/${encodeURIComponent(registryId)}/calibration-frame/image`,
  );
  const frameId = req.nextUrl.searchParams.get('frameId');
  if (frameId) url.searchParams.set('frameId', frameId);

  const upstream = await fetch(url.toString(), {
    method: 'GET',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-cache',
    }),
    cache: 'no-store',
  });

  const headers = new Headers();
  for (const key of ['content-type', 'content-length', 'x-calibration-frame-id']) {
    const value = upstream.headers.get(key);
    if (value) headers.set(key, value);
  }
  headers.set('cache-control', 'no-store');
  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers,
  });
}
