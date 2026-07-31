import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveAlertsApiBase } from '@/lib/server/upstream-policy';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveAlertsApiBase();

function buildTarget(id: string) {
  const normalized = encodeURIComponent(id);
  return `${API_BASE}/api/alert-types/${normalized}`;
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }
  const body = await req.text();
  const { id } = await context.params;
  const upstream = await fetch(buildTarget(id), {
    method: 'PATCH',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    }),
    body,
  });
  return proxyJsonResponse(upstream);
}

export async function DELETE(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const blocked = await guardMutationRequest(_req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await requireAccessToken(_req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const { id } = await context.params;
  const upstream = await fetch(buildTarget(id), {
    method: 'DELETE',
    headers: withLocaleHeaders(_req, {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-store',
    }),
  });
  return proxyJsonResponse(upstream);
}
