import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

async function ensureAuthenticated(req: NextRequest) {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  return auth.accessToken;
}

export async function GET(req: NextRequest) {
  const accessToken = await ensureAuthenticated(req);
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

  const contentType = upstream.headers.get('content-type') ?? 'application/json';
  const data = await upstream.text();
  return new NextResponse(data, {
    status: upstream.status,
    headers: {
      'content-type': contentType,
      'cache-control': 'no-store',
    },
  });
}
