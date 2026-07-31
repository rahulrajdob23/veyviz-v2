import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { requireAccessToken } from '@/app/web-api/_shared';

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
