import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveTopologyApiBase } from '@/lib/server/upstream-policy';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveTopologyApiBase();

type RouteContext = {
  params: Promise<{
    registryId: string;
  }>;
};

export async function POST(req: NextRequest, ctx: RouteContext) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') return accessToken;

  const { registryId } = await ctx.params;
  const body = await req.text();
  const upstream = await fetch(
    `${API_BASE}/api/topology/cameras/${encodeURIComponent(registryId)}/calibration/publish`,
    {
      method: 'POST',
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': req.headers.get('content-type') ?? 'application/json',
        'Cache-Control': 'no-store',
      }),
      body: body.trim().length > 0 ? body : undefined,
      cache: 'no-store',
    },
  );
  return proxyJsonResponse(upstream);
}
