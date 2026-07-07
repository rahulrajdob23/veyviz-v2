import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveAlertsApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveAlertsApiBase();

type ErrorResponse = { error: string };

async function ensureAuthenticated(
  req: NextRequest,
): Promise<string | NextResponse<ErrorResponse>> {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  return auth.accessToken;
}

async function proxyJsonResponse(upstream: Response): Promise<NextResponse<unknown>> {
  const payloadText = await upstream.text();
  return new NextResponse(payloadText, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    },
  });
}

export async function GET(req: NextRequest) {
  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const upstream = await fetch(`${API_BASE}/api/alerts/notification-routing`, {
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Cache-Control': 'no-cache',
    }),
    cache: 'no-store',
  });
  return proxyJsonResponse(upstream);
}

export async function PUT(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const accessToken = await ensureAuthenticated(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const body = await req.text();
  const upstream = await fetch(`${API_BASE}/api/alerts/notification-routing`, {
    method: 'PUT',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    }),
    body,
  });
  return proxyJsonResponse(upstream);
}
