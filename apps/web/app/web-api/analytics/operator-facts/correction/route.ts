import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { OccupancyCorrectionInputSchema } from '@veyviz/contracts/dist/operator-facts';

export async function GET(req: NextRequest) {
  const token = await requireAccessToken(req);
  if (typeof token === 'object') return token;
  const url = new URL(`${resolveCoreApiBase()}/api/analytics/operator-facts/correction`);
  for (const key of ['siteId', 'boundarySetId']) {
    const value = req.nextUrl.searchParams.get(key)?.trim();
    if (!value) return Response.json({ error: `${key} is required` }, { status: 400 });
    url.searchParams.set(key, value);
  }
  return proxyJsonResponse(
    await fetch(url, {
      cache: 'no-store',
      headers: withLocaleHeaders(req, { Authorization: `Bearer ${token}` }),
    }),
  );
}

export async function POST(req: NextRequest) {
  const rejected = await guardMutationRequest(req);
  if (rejected) return rejected;
  const token = await requireAccessToken(req);
  if (typeof token === 'object') return token;
  const input = OccupancyCorrectionInputSchema.safeParse(await req.json().catch(() => null));
  if (!input.success)
    return Response.json({ error: 'Invalid occupancy correction' }, { status: 400 });
  return proxyJsonResponse(
    await fetch(`${resolveCoreApiBase()}/api/analytics/operator-facts/correction`, {
      method: 'POST',
      cache: 'no-store',
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      }),
      body: JSON.stringify(input.data),
    }),
  );
}
