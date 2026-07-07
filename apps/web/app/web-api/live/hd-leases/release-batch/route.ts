import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();
const MAX_BATCH_SIZE = 100;

function requestId(req: NextRequest) {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

function normalizeLeaseIds(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }
  return Array.from(
    new Set(
      value
        .map((leaseId) => (typeof leaseId === 'string' ? leaseId.trim() : ''))
        .filter(Boolean),
    ),
  ).slice(0, MAX_BATCH_SIZE);
}

async function readJson(req: NextRequest) {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  const rid = requestId(req);
  const body = await readJson(req);
  const leaseIds = normalizeLeaseIds(body.leaseIds);
  if (leaseIds.length === 0) {
    return NextResponse.json(
      { error: 'leaseIds are required' },
      { status: 400, headers: { 'cache-control': 'no-store', 'x-request-id': rid } },
    );
  }

  const releaseBody = JSON.stringify({ reason: body.reason || 'page_unload' });
  const results = [];
  for (const leaseId of leaseIds) {
    try {
      const upstream = await fetch(
        `${API_BASE}/api/live/hd-leases/${encodeURIComponent(leaseId)}`,
        {
          method: 'DELETE',
          headers: withLocaleHeaders(req, {
            Authorization: `Bearer ${auth.accessToken}`,
            'content-type': 'application/json',
            'x-request-id': rid,
          }),
          body: releaseBody,
          cache: 'no-store',
        },
      );
      results.push({
        leaseId,
        ok: upstream.ok,
        status: upstream.status >= 500 ? 502 : upstream.status,
      });
    } catch {
      results.push({ leaseId, ok: false, status: 502 });
    }
  }

  const failed = results.filter((result) => result.status >= 500);
  return NextResponse.json(
    {
      released: results.filter((result) => result.ok).length,
      failed: failed.length,
      results,
    },
    {
      status: failed.length > 0 ? 502 : 200,
      headers: { 'cache-control': 'no-store', 'x-request-id': rid },
    },
  );
}
