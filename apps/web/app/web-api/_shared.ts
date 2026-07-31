import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';

/**
 * Resolves the caller's upstream access token, or the 401/403 response to return instead.
 * Callers must return early when the value is not a string before using it as a token — that
 * branch is the only thing standing between an unauthenticated browser and a backend service.
 * The routes here spell that check `typeof accessToken === 'object'`, which is sound only
 * because this returns exactly `string | NextResponse`; keep it that way, never widen the
 * return type to admit `null` or `undefined`.
 */
export async function requireAccessToken(req: NextRequest): Promise<string | NextResponse> {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  return auth.accessToken;
}

/**
 * Relays an upstream JSON response verbatim. The body is passed through untouched so upstream
 * error envelopes reach the browser intact, and `no-store` keeps tenant-scoped payloads out of
 * any shared cache.
 */
export async function proxyJsonResponse(upstream: Response): Promise<NextResponse> {
  const payloadText = await upstream.text();
  return new NextResponse(payloadText, {
    status: upstream.status,
    headers: {
      'content-type': upstream.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    },
  });
}

/** Reuses the inbound correlation id so one browser action stays traceable across services. */
export function requestId(req: NextRequest): string {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}
