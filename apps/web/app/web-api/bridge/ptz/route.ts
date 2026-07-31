import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveCoreApiBase();

export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const rawBody = await req.text();
  const upstream = await fetch(`${API_BASE}/api/live/ptz`, {
    method: 'POST',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'content-type': 'application/json',
    }),
    body: rawBody,
    cache: 'no-store',
  });

  return proxyJsonResponse(upstream);
}
