import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { randomUUID } from 'crypto';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

async function ensureAuthenticated(req: NextRequest) {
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
  input: { tenantId: string; actorId: string; cameraId: string; roiCount: number },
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
        reason: 'polygons_replayed_from_offline_queue',
        requestId: rid,
        sourceIp: sourceIp(req),
        userAgent: req.headers.get('user-agent') ?? undefined,
        writeSource: 'web-pwa',
        context: {
          cameraId: input.cameraId,
          path: req.nextUrl.pathname,
          roiCount: input.roiCount,
        },
      }),
      cache: 'no-store',
    });
  } catch {
    // keep replay best-effort
  }
}

// GET - load all ROIs for a camera
export async function GET(req: NextRequest) {
  const auth = await ensureAuthenticated(req);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(req.url);
  const cameraId = searchParams.get('cameraId');
  if (!cameraId) {
    return NextResponse.json({ error: 'cameraId is required' }, { status: 400 });
  }

  const upstream = await fetch(
    `${API_BASE}/api/polygons?cameraId=${encodeURIComponent(cameraId)}`,
    {
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${auth.accessToken}`,
        'Cache-Control': 'no-cache',
      }),
      cache: 'no-store',
    },
  );
  const payload = await upstream.json();
  if (!upstream.ok) {
    return NextResponse.json(payload, { status: upstream.status });
  }
  return NextResponse.json(payload);
}

// PUT - bulk-replace all ROIs for a camera
export async function PUT(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await ensureAuthenticated(req);
  if (auth instanceof NextResponse) return auth;

  const bodyText = await req.text();
  const replayed = req.headers.get('x-pwa-replay') === '1';
  if (replayed) {
    try {
      const parsed = JSON.parse(bodyText) as { cameraId?: unknown; rois?: unknown[] };
      await recordReplayAudit(req, {
        tenantId: auth.tenantId,
        actorId: auth.actorId,
        cameraId: typeof parsed.cameraId === 'string' ? parsed.cameraId : 'unknown',
        roiCount: Array.isArray(parsed.rois) ? parsed.rois.length : 0,
      });
    } catch {
      await recordReplayAudit(req, {
        tenantId: auth.tenantId,
        actorId: auth.actorId,
        cameraId: 'unknown',
        roiCount: 0,
      });
    }
  }

  const upstream = await fetch(`${API_BASE}/api/polygons`, {
    method: 'PUT',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...(replayed ? { 'x-pwa-replay': '1' } : {}),
    }),
    body: bodyText,
  });
  const payload = await upstream.json();
  if (!upstream.ok) {
    return NextResponse.json(payload, { status: upstream.status });
  }
  return NextResponse.json(payload);
}

// POST - save/update a single ROI
export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await ensureAuthenticated(req);
  if (auth instanceof NextResponse) return auth;

  const body = await req.json();
  const upstream = await fetch(`${API_BASE}/api/polygons`, {
    method: 'POST',
    headers: withLocaleHeaders(req, {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
    }),
    body: JSON.stringify(body),
  });
  const payload = await upstream.json();
  if (!upstream.ok) {
    return NextResponse.json(payload, { status: upstream.status });
  }
  return NextResponse.json(payload);
}

// DELETE - remove single ROI or all ROIs for a camera
export async function DELETE(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await ensureAuthenticated(req);
  if (auth instanceof NextResponse) return auth;

  const { searchParams } = new URL(req.url);
  const cameraId = searchParams.get('cameraId');
  const id = searchParams.get('id');
  if (!cameraId) {
    return NextResponse.json({ error: 'cameraId is required' }, { status: 400 });
  }

  const upstream = await fetch(
    `${API_BASE}/api/polygons?cameraId=${encodeURIComponent(cameraId)}${id ? `&id=${encodeURIComponent(id)}` : ''}`,
    {
      method: 'DELETE',
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${auth.accessToken}`,
      }),
    },
  );
  const payload = await upstream.json();
  if (!upstream.ok) {
    return NextResponse.json(payload, { status: upstream.status });
  }
  return NextResponse.json(payload);
}
