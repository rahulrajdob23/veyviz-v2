import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveAlertsApiBase } from '@/lib/server/upstream-policy';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveAlertsApiBase();
export async function GET(req: NextRequest) {
  const token = await requireAccessToken(req);
  if (typeof token === 'object') return token;
  return proxyJsonResponse(await fetch(`${API_BASE}/api/alerts/notification-routing/i4-binding`, {
    headers: withLocaleHeaders(req, { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-cache' }), cache: 'no-store',
  }));
}
export async function PUT(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) return blocked;
  const token = await requireAccessToken(req);
  if (typeof token === 'object') return token;
  return proxyJsonResponse(await fetch(`${API_BASE}/api/alerts/notification-routing/i4-binding`, {
    method: 'PUT', headers: withLocaleHeaders(req, { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }),
    body: await req.text(), cache: 'no-store',
  }));
}
