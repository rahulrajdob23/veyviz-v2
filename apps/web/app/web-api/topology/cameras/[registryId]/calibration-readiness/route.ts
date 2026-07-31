import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { resolveTopologyApiBase } from '@/lib/server/upstream-policy';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveTopologyApiBase();

type RouteContext = {
  params: Promise<{
    registryId: string;
  }>;
};

async function target(ctx: RouteContext) {
  const { registryId } = await ctx.params;
  return `${API_BASE}/api/topology/cameras/${encodeURIComponent(registryId)}/calibration-readiness`;
}

export async function GET(req: NextRequest, ctx: RouteContext) {
  const accessToken = await requireAccessToken(req);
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
