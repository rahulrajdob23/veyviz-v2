import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

type Target = 'alerts' | 'sd' | 'dashboard' | 'forensics' | 'lnpr';

export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  let target: Target = 'alerts';
  let agentId: string | undefined;
  let cameraId: string | undefined;
  try {
    const body = (await req.json()) as {
      target?: unknown;
      scope?: unknown;
      agentId?: unknown;
      cameraId?: unknown;
    };
    const t = body?.target ?? body?.scope;
    if (
      t === 'alerts' ||
      t === 'sd' ||
      t === 'dashboard' ||
      t === 'forensics' ||
      t === 'lnpr'
    ) {
      target = t;
    }
    agentId = typeof body.agentId === 'string' ? body.agentId.trim() : undefined;
    cameraId = typeof body.cameraId === 'string' ? body.cameraId.trim() : undefined;
  } catch {
    // ignore invalid JSON; default to alerts
  }

  const upstream = await fetch(`${API_BASE}/api/ws/ticket`, {
    method: 'POST',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${auth.accessToken}`,
      'content-type': 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
    }),
    body: JSON.stringify({
      scope: target,
      ...(target === 'sd' && agentId ? { agentId } : {}),
      ...(target === 'sd' && cameraId ? { cameraId } : {}),
    }),
    cache: 'no-store',
  });

  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}
