import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveCoreApiBase();

export async function GET(req: NextRequest) {
  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const upstream = await fetch(`${API_BASE}/api/reports/template-html${req.nextUrl.search}`, {
    method: 'GET',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    }),
  });

  return proxyJsonResponse(upstream);
}
