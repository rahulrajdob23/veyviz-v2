import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

/**
 * Keeps the browser on the signed-in web origin while Analytics reads the owner-backed facts.
 * The only caller-controlled input is the selected site. Display timezone is deliberately absent:
 * the saved reporting timezone and day boundary belong to the site configuration owner.
 */
export async function GET(req: NextRequest) {
  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const siteId = req.nextUrl.searchParams.get('siteId')?.trim();
  if (!siteId) {
    return Response.json({ error: 'siteId is required' }, { status: 400 });
  }

  const upstreamUrl = new URL(`${API_BASE}/api/analytics/operator-facts`);
  upstreamUrl.searchParams.set('siteId', siteId);
  const upstream = await fetch(upstreamUrl, {
    method: 'GET',
    cache: 'no-store',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      'Cache-Control': 'no-store',
    }),
  });

  return proxyJsonResponse(upstream);
}
