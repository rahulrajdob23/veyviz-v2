import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const API_BASE = resolveCoreApiBase();

type RouteContext = {
  params: Promise<{
    leaseId: string;
  }>;
};

function requestId(req: NextRequest) {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

async function forward(req: NextRequest, ctx: RouteContext, method: 'PATCH' | 'DELETE') {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  const { leaseId } = await ctx.params;
  const rid = requestId(req);
  const rawBody = await req.text();
  let upstream: Response;
  try {
    upstream = await fetch(
      `${API_BASE}/api/live/hd-leases/${encodeURIComponent(leaseId)}`,
      {
        method,
        headers: withLocaleHeaders(req, {
          Authorization: `Bearer ${auth.accessToken}`,
          'content-type': 'application/json',
          'x-request-id': rid,
        }),
        body: rawBody,
        cache: 'no-store',
      },
    );
  } catch {
    return NextResponse.json(
      { error: 'HD is unavailable while the backend prepares the stream.' },
      { status: 502, headers: { 'cache-control': 'no-store', 'x-request-id': rid } },
    );
  }

  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status >= 500 ? 502 : upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-request-id': rid,
    },
  });
}

export const dynamic = 'force-dynamic';

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx, 'PATCH');
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx, 'DELETE');
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx, 'DELETE');
}
