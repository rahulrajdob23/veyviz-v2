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

function recordReplayAudit(
  req: NextRequest,
  input: { tenantId: string; actorId: string; cameraId: string; roiCount: number },
) {
  return recordPwaReplayAudit(req, {
    tenantId: input.tenantId,
    actorId: input.actorId,
    reason: 'polygons_replayed_from_offline_queue',
    context: { cameraId: input.cameraId, roiCount: input.roiCount },
  });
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
