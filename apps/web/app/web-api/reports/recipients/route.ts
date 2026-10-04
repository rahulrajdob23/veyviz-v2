import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';
import {
  recordPwaReplayAudit,
  requireTenantScopedCaller as ensureAuthenticated,
} from '@/app/web-api/pwa-replay-audit';

const API_BASE = resolveCoreApiBase();
const REPORT_FALLBACK = { emails: [] as string[] };

type UpstreamRecipientsPayload = {
  emails?: unknown;
  items?: unknown;
  data?: unknown;
  payload?: unknown;
  delivery?: { email?: { enabled?: unknown; recipientSites?: unknown } };
};

function recordReplayAudit(
  req: NextRequest,
  input: { tenantId: string; actorId: string; emailCount: number },
) {
  return recordPwaReplayAudit(req, {
    tenantId: input.tenantId,
    actorId: input.actorId,
    reason: 'report_recipients_replayed_from_offline_queue',
    context: { emailCount: input.emailCount },
  });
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
  const rows = payload.delivery?.email?.recipientSites;
  const recipientSites = Array.isArray(rows) ? rows.flatMap(row => {
    if (!row || typeof row !== 'object' || !Array.isArray(row.siteIds) ||
      !row.siteIds.every((id: unknown) => typeof id === 'string')) return [];
    const email = normalizeEmails([row.email])[0];
    return email && emails.includes(email) ? [{ email, siteIds: row.siteIds }] : [];
  }) : [];
  return NextResponse.json({ ...REPORT_FALLBACK, emails,
    delivery: { email: { enabled: payload.delivery?.email?.enabled === true, recipientSites } },
  }, { status: upstream.status });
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
