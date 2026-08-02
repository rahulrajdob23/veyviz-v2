import { NextResponse, type NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { requestId } from '@/app/web-api/_shared';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

export type TenantScopedCaller = {
  accessToken: string;
  tenantId: string;
  actorId: string;
};

/**
 * Authenticates the caller and refuses anyone without a tenant. Callers must return early when
 * this is a `NextResponse`; an untenanted write is what tenant isolation is guarding against.
 */
export async function requireTenantScopedCaller(
  req: NextRequest,
): Promise<TenantScopedCaller | NextResponse<{ error: string }>> {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  if (!auth.tenant) {
    return NextResponse.json({ error: 'tenantId is required' }, { status: 403 });
  }
  return {
    accessToken: auth.accessToken,
    tenantId: auth.tenant,
    actorId: auth.subject || 'anonymous',
  };
}

function sourceIp(req: NextRequest): string | undefined {
  const forwardedFor = req.headers.get('x-forwarded-for')?.trim();
  if (forwardedFor) {
    const candidate = forwardedFor.split(',')[0]?.trim();
    if (candidate) return candidate;
  }
  return req.headers.get('x-real-ip')?.trim() || undefined;
}

/**
 * Records that an offline PWA queue entry was replayed. Best effort by design: the write the
 * user asked for has already succeeded, so a failed audit call must not fail the request.
 * No-ops unless the request is actually a replay and an internal token is configured.
 */
export async function recordPwaReplayAudit(
  req: NextRequest,
  input: {
    tenantId: string;
    actorId: string;
    reason: string;
    context: Record<string, unknown>;
  },
) {
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!internalToken || req.headers.get('x-pwa-replay') !== '1') return;

  const rid = requestId(req);

  try {
    await fetch(`${API_BASE}/api/internal/audit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': internalToken,
        'x-request-id': rid,
      },
      body: JSON.stringify({
        tenantId: input.tenantId,
        actorId: input.actorId,
        action: 'web.pwa.queue.replay',
        decision: 'allow',
        reason: input.reason,
        requestId: rid,
        sourceIp: sourceIp(req),
        userAgent: req.headers.get('user-agent') ?? undefined,
        writeSource: 'web-pwa',
        context: {
          ...input.context,
          path: req.nextUrl.pathname,
        },
      }),
      cache: 'no-store',
    });
  } catch {
    // keep replay best-effort
  }
}
