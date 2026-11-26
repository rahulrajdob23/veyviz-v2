import { NextResponse, type NextRequest } from 'next/server';
import { proxyJsonResponse, requestId } from '@/app/web-api/_shared';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';

const siteParams = new Set(['siteId', 'from', 'to', 'state', 'severity', 'cursor', 'limit']);
const ticketParams = new Set(['siteId', 'registryId', 'incidentId', 'eventId', 'cycleId']);

function reject(status: number) {
  return new NextResponse(null, { status, headers: { 'cache-control': 'no-store' } });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ operation: string }> }) {
  const { operation } = await params;
  const allowed = operation === 'site-tickets' ? siteParams : operation === 'ticket' ? ticketParams : null;
  if (process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED !== 'true' || !allowed) return reject(404);
  if (!req.headers.get(AUTHENTICATED_SCOPE_HEADER)?.trim()) return reject(401);

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    auth.headers.set('cache-control', 'no-store');
    return auth;
  }
  if (!auth.tenant || !auth.subject || auth.authMode === 'local-e2e') return reject(403);

  const upstreamUrl = new URL(`${resolveCoreApiBase()}/api/ticketing/command-tower/v3/${operation}`);
  for (const [name, value] of req.nextUrl.searchParams) {
    if (!allowed.has(name) || upstreamUrl.searchParams.has(name)) return reject(400);
    upstreamUrl.searchParams.set(name, value);
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(8000)]),
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${auth.accessToken}`,
        Accept: 'application/json',
        'x-request-id': requestId(req),
      }),
    });
    if (!upstream.ok) return reject(upstream.status);
    return await proxyJsonResponse(upstream);
  } catch {
    return reject(503);
  }
}