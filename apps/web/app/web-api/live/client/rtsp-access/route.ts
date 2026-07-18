import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();

const ALLOWED_VARIANTS = new Set(['sd', 'sd_h264', 'hd_hevc', 'hd_ai']);

function normalize(value: string | null): string {
  return (value ?? '').trim();
}

function requestId(req: NextRequest): string {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const agentId = normalize(req.nextUrl.searchParams.get('agentId'));
  const cameraId = normalize(req.nextUrl.searchParams.get('cameraId'));
  const variant = normalize(req.nextUrl.searchParams.get('variant')) || 'hd_ai';
  if (!agentId || !cameraId) {
    return NextResponse.json({ error: 'agentId and cameraId are required' }, { status: 400 });
  }
  if (!ALLOWED_VARIANTS.has(variant)) {
    return NextResponse.json(
      { error: 'variant must be one of sd|sd_h264|hd_hevc|hd_ai' },
      { status: 400 },
    );
  }

  const auth = await authorizeLiveClientRequest(req, { agentId, cameraId });
  if (auth instanceof NextResponse) {
    return auth;
  }

  const upstreamUrl = new URL('/api/live/rtsp-access', `${CORE_API_BASE}/`);
  upstreamUrl.searchParams.set('agentId', agentId);
  upstreamUrl.searchParams.set('cameraId', cameraId);
  upstreamUrl.searchParams.set('variant', variant);
  upstreamUrl.searchParams.set('protocol', 'rtsp');

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${auth.accessToken}`,
        accept: 'application/json',
        'x-request-id': requestId(req),
      },
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json({ error: 'Unable to issue RTSP access ticket' }, { status: 502 });
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = (await upstream.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!upstream.ok) {
    const error =
      typeof payload.error === 'string'
        ? payload.error
        : upstream.status === 401
          ? 'Unauthorized'
          : upstream.status === 403
            ? 'Forbidden'
            : 'Unable to issue RTSP access ticket';
    return NextResponse.json(
      { error },
      {
        status: upstream.status >= 500 ? 502 : upstream.status,
        headers: {
          'cache-control': 'no-store',
        },
      },
    );
  }

  return NextResponse.json(payload, {
    headers: {
      'cache-control': 'no-store',
    },
  });
}
