import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import { requireAccessToken } from '@/app/web-api/_shared';

const API_BASE = resolveCoreApiBase();

async function proxyTemplateData(req: NextRequest, method: 'GET' | 'POST') {
  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') {
    return accessToken;
  }

  const upstream = await fetch(
    `${API_BASE}/api/reports/template-data${method === 'GET' ? req.nextUrl.search : ''}`,
    {
      method,
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      }),
      ...(method === 'POST' ? { body: await req.text() } : {}),
    },
  );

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

export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }
  return proxyTemplateData(req, 'POST');
}

export async function GET(req: NextRequest) {
  return proxyTemplateData(req, 'GET');
}
