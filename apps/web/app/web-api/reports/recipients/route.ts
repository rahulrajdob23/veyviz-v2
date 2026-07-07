import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();
const REPORT_FALLBACK = { emails: [] as string[] };

type ErrorResponse = { error: string };
type AuthenticatedRequest = {
  accessToken: string;
  tenantId: string;
  actorId: string;
};
type UpstreamRecipientsPayload = {
  emails?: unknown;
  items?: unknown;
  data?: unknown;
  payload?: unknown;
};

async function ensureAuthenticated(
  req: NextRequest,
): Promise<AuthenticatedRequest | NextResponse<ErrorResponse>> {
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

function requestId(req: NextRequest): string {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

function sourceIp(req: NextRequest): string | undefined {
  const forwardedFor = req.headers.get('x-forwarded-for')?.trim();
  if (forwardedFor) {
    const candidate = forwardedFor.split(',')[0]?.trim();
    if (candidate) return candidate;
  }
  return req.headers.get('x-real-ip')?.trim() || undefined;
}

async function recordReplayAudit(
  req: NextRequest,
  input: { tenantId: string; actorId: string; emailCount: number },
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
        reason: 'report_recipients_replayed_from_offline_queue',
        requestId: rid,
        sourceIp: sourceIp(req),
        userAgent: req.headers.get('user-agent') ?? undefined,
        writeSource: 'web-pwa',
        context: {
          emailCount: input.emailCount,
          path: req.nextUrl.pathname,
        },
      }),
      cache: 'no-store',
    });
  } catch {
    // keep replay best-effort
  }
}

function normalizeEmails(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((email) => (typeof email === 'string' ? email.trim() : ''))
      .map((email) => email.toLowerCase())
      .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
  }

  if (value && typeof value === 'object') {
    const obj = value as { emails?: unknown; items?: unknown; data?: unknown; payload?: unknown };
    if (Array.isArray(obj.emails)) return normalizeEmails(obj.emails);
    if (Array.isArray(obj.data)) return normalizeEmails(obj.data);
    if (Array.isArray(obj.items)) return normalizeEmails(obj.items);
    if (Array.isArray(obj.payload)) return normalizeEmails(obj.payload);
  }

  return [];
}

async function readUpstreamJson(upstream: Response): Promise<unknown> {
  const contentType = upstream.headers.get('content-type') ?? '';
  const payloadText = await upstream.text();
  if (!contentType.includes('application/json') || !payloadText) {
    return payloadText;
  }
  try {
    return JSON.parse(payloadText);
  } catch {
    return payloadText;
  }
}

async function proxyRecipientsResponse(upstream: Response): Promise<NextResponse<unknown>> {
  if (!upstream.ok) {
    const payload = await readUpstreamJson(upstream);
    const status = upstream.status;
    return NextResponse.json(payload as unknown, { status });
  }

  const payload = (await readUpstreamJson(upstream)) as UpstreamRecipientsPayload;
  const emails = normalizeEmails(payload);
  return NextResponse.json({ ...REPORT_FALLBACK, emails }, { status: upstream.status });
}

export async function GET(req: NextRequest) {
  const auth = await ensureAuthenticated(req);
  if (auth instanceof NextResponse) return auth;

  const upstream = await fetch(`${API_BASE}/api/reports/recipients`, {
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${auth.accessToken}`,
      'Cache-Control': 'no-cache',
    }),
    cache: 'no-store',
  });

  return proxyRecipientsResponse(upstream);
}

export async function PUT(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await ensureAuthenticated(req);
  if (auth instanceof NextResponse) return auth;

  const body = await req.text();
  const replayed = req.headers.get('x-pwa-replay') === '1';
  let emailCount = 0;
  if (replayed) {
    try {
      emailCount = normalizeEmails(JSON.parse(body) as unknown).length;
    } catch {
      emailCount = 0;
    }
    await recordReplayAudit(req, {
      tenantId: auth.tenantId,
      actorId: auth.actorId,
      emailCount,
    });
  }
  const upstream = await fetch(`${API_BASE}/api/reports/recipients`, {
    method: 'PUT',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(replayed ? { 'x-pwa-replay': '1' } : {}),
    }),
    body,
  });

  return proxyRecipientsResponse(upstream);
}
