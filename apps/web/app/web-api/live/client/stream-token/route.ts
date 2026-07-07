import { NextResponse, type NextRequest } from 'next/server';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';
import { issueStreamToken } from '@/lib/stream-token';

const DEFAULT_TTL_SEC = Number(process.env.LIVE_STREAM_TOKEN_TTL_SEC ?? 60);

function streamTokenSecret(): string {
  const secret =
    process.env.LIVE_STREAM_TOKEN_SECRET?.trim() || process.env.NEXTAUTH_SECRET?.trim() || '';
  if (!secret) {
    throw new Error('LIVE_STREAM_TOKEN_SECRET or NEXTAUTH_SECRET is required');
  }
  return secret;
}

function normalize(value: string | null): string {
  return (value ?? '').trim();
}

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const agentId = normalize(req.nextUrl.searchParams.get('agentId'));
  const cameraId = normalize(req.nextUrl.searchParams.get('cameraId'));
  if (!agentId || !cameraId) {
    return NextResponse.json({ error: 'agentId and cameraId are required' }, { status: 400 });
  }

  const auth = await authorizeLiveClientRequest(req, { agentId, cameraId });
  if (auth instanceof NextResponse) {
    return auth;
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
      principalType: auth.principalType,
    },
    {
      headers: {
        'cache-control': 'no-store',
      },
    },
  );
}
