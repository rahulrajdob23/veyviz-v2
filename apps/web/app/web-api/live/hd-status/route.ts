import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

function normalize(value: string | null) {
  return (value ?? '').trim();
}

function requestId(req: NextRequest) {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const agentId = normalize(req.nextUrl.searchParams.get('agentId'));
  const cameraId = normalize(req.nextUrl.searchParams.get('cameraId'));
  if (!agentId || !cameraId) {
    return NextResponse.json({ error: 'agentId and cameraId are required' }, { status: 400 });
  }

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  const rid = requestId(req);
  const upstreamUrl = new URL('/api/live/hd-status', `${API_BASE}/`);
  upstreamUrl.searchParams.set('agentId', agentId);
  upstreamUrl.searchParams.set('cameraId', cameraId);

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${auth.accessToken}`,
        accept: 'application/json',
        'x-request-id': rid,
      }),
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json(
      { error: 'Unable to read HD status' },
      { status: 502, headers: { 'cache-control': 'no-store', 'x-request-id': rid } },
    );
  }

  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status >= 500 ? 502 : upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-request-id': rid,
    },
  });
}
