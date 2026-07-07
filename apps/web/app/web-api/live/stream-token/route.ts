import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { issueStreamToken } from '@/lib/stream-token';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();

const DEFAULT_TTL_SEC = Number(process.env.LIVE_STREAM_TOKEN_TTL_SEC ?? 60);

type LiveCameraRow = {
  id?: string;
  cameraId?: string;
  agentId?: string;
};

function streamTokenSecret(): string {
  const secret =
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    '';
  if (!secret) {
    throw new Error(
      'LIVE_STREAM_TOKEN_SECRET or NEXTAUTH_SECRET is required',
    );
  }
  return secret;
}

function normalize(value: string | null): string {
  return (value ?? '').trim();
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  if (!auth.subject || !auth.tenant) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const agentId = normalize(req.nextUrl.searchParams.get('agentId'));
  const cameraId = normalize(req.nextUrl.searchParams.get('cameraId'));
  if (!agentId || !cameraId) {
    return NextResponse.json(
      { error: 'agentId and cameraId are required' },
      { status: 400 },
    );
  }

  const camerasUpstream = await fetch(`${CORE_API_BASE}/api/live/cameras`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${auth.accessToken}`,
      accept: 'application/json',
    },
    cache: 'no-store',
  });
  if (!camerasUpstream.ok) {
    return NextResponse.json(
      { error: 'Unable to verify camera access' },
      { status: 502 },
    );
  }

  const camerasPayload = (await camerasUpstream.json()) as {
    data?: LiveCameraRow[];
  };
  const rows = Array.isArray(camerasPayload?.data) ? camerasPayload.data : [];
  const allowed = rows.some(
    (row) =>
      normalize(row.agentId ?? null) === agentId &&
      (normalize(row.cameraId ?? null) === cameraId ||
        normalize(row.id ?? null) === `${agentId}-${cameraId}`),
  );
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const ttlSec = Number.isFinite(DEFAULT_TTL_SEC)
    ? Math.max(5, Math.min(300, Math.floor(DEFAULT_TTL_SEC)))
    : 60;
  const issued = issueStreamToken({
    sub: auth.subject,
    tenant: auth.tenant,
    agentId,
    cameraId,
    ttlSec,
    secret: streamTokenSecret(),
  });

  return NextResponse.json(
    {
      token: issued.token,
      expiresAt: issued.exp,
      expiresInSec: Math.max(0, issued.exp - Math.floor(Date.now() / 1000)),
      agentId,
      cameraId,
    },
    {
      headers: {
        'cache-control': 'no-store',
      },
    },
  );
}
