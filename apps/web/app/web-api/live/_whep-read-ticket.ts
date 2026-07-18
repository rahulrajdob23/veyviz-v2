import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();

export const BROWSER_WHEP_STREAM_VARIANTS = new Set(['sd', 'sd_h264', 'hd_hevc']);
export const MACHINE_WHEP_STREAM_VARIANTS = new Set([...BROWSER_WHEP_STREAM_VARIANTS, 'hd_ai']);

type ReadTicketPayload = {
  data?: {
    password?: unknown;
    path?: unknown;
    expiresAt?: unknown;
  };
  error?: unknown;
};

export type WhepReadTarget = {
  agentId: string;
  cameraId: string;
};

export type WhepReadTicket = { token: string; path: string; expiresAt?: string } | NextResponse;

function requestId(req: NextRequest): string {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

function normalize(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function extractStreamVariant(
  parts: string[],
  allowedVariants: ReadonlySet<string> = BROWSER_WHEP_STREAM_VARIANTS,
): string | null {
  const idx = parts.indexOf('agents');
  const candidate = idx >= 0 ? normalize(parts[idx + 3]) : '';
  return allowedVariants.has(candidate) ? candidate : null;
}

export function buildTicketedWhepUrl(
  mediaMtxWhepBase: string,
  parts: string[],
  req: NextRequest,
  token: string,
  buildSearch: (req: NextRequest) => string,
): string {
  const upstreamUrl = new URL(`${mediaMtxWhepBase}/${parts.join('/')}${buildSearch(req)}`);
  upstreamUrl.searchParams.set('jwt', token);
  return upstreamUrl.toString();
}

export async function issueWhepReadTicket(
  req: NextRequest,
  accessToken: string,
  target: WhepReadTarget,
  variant: string,
): Promise<WhepReadTicket> {
  const upstreamUrl = new URL('/api/live/rtsp-access', `${CORE_API_BASE}/`);
  upstreamUrl.searchParams.set('agentId', target.agentId);
  upstreamUrl.searchParams.set('cameraId', target.cameraId);
  upstreamUrl.searchParams.set('variant', variant);
  upstreamUrl.searchParams.set('protocol', 'webrtc');

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        'x-request-id': requestId(req),
      },
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json({ error: 'Unable to issue MediaMTX read ticket' }, { status: 502 });
  }

  let payload: ReadTicketPayload = {};
  try {
    payload = (await upstream.json()) as ReadTicketPayload;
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
            : 'Unable to issue MediaMTX read ticket';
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

  const token = normalize(payload.data?.password);
  const path = normalize(payload.data?.path);
  if (!token || !path) {
    return NextResponse.json({ error: 'Invalid MediaMTX read ticket response' }, { status: 502 });
  }

  return {
    token,
    path,
    expiresAt: normalize(payload.data?.expiresAt) || undefined,
  };
}
