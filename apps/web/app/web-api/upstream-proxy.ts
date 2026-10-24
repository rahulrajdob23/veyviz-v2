import { NextResponse, type NextRequest } from 'next/server';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest, hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { requestId } from '@/app/web-api/_shared';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';

const HTML_CONTENT_TYPE = 'text/html';

function extractBearerToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization')?.trim() || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/**
 * Machine callers present their own bearer token; browser callers fall back to the session.
 * Callers must return early when this is a `NextResponse` — that branch is the only thing
 * standing between an unauthenticated caller and a backend service.
 */
async function resolveAccessToken(req: NextRequest): Promise<string | NextResponse> {
  const bearerToken = extractBearerToken(req);
  if (bearerToken && !req.headers.has(AUTHENTICATED_SCOPE_HEADER)) return bearerToken;

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) return auth;

  return auth.accessToken;
}

function buildUpstreamUrl(apiBase: string, upstreamPath: string, req: NextRequest) {
  const url = new URL(`/api/${upstreamPath.replace(/^\/+/, '')}`, `${apiBase}/`);
  url.search = req.nextUrl.search;
  return url;
}

function buildHeaders(
  req: NextRequest,
  requestIdValue: string,
  accessToken: string,
  contentType?: string | null,
) {
  const headers = withLocaleHeaders(req, {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    'Cache-Control': 'no-cache',
    'x-request-id': requestIdValue,
  });
  if (contentType) headers.set('Content-Type', contentType);
  return headers;
}

async function readRequestBody(req: NextRequest): Promise<string | undefined> {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') return undefined;

  const body = await req.clone().text();
  return body.trim().length > 0 ? body : undefined;
}

function isHtmlResponse(upstream: Response): boolean {
  const contentType = upstream.headers.get('content-type')?.toLowerCase() ?? '';
  return contentType.includes(HTML_CONTENT_TYPE);
}

function isRedirectResponse(upstream: Response): boolean {
  return upstream.status >= 300 && upstream.status < 400;
}

function buildUpstreamFailureResponse(requestIdValue: string, error: string) {
  return NextResponse.json(
    { error },
    {
      status: 502,
      headers: {
        'cache-control': 'no-store',
        'x-request-id': requestIdValue,
      },
    },
  );
}

async function proxyResponse(
  requestIdValue: string,
  upstream: Response,
  failureError: string,
): Promise<NextResponse> {
  // A redirect or an HTML body means we reached a login page, not the API. Relaying it would
  // hand the browser someone else's sign-in form, so it is reported as an upstream failure.
  if (isRedirectResponse(upstream) || isHtmlResponse(upstream)) {
    return buildUpstreamFailureResponse(requestIdValue, failureError);
  }

  const headers = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  headers.set('cache-control', 'no-store');
  headers.set('x-request-id', requestIdValue);

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers,
  });
}

/**
 * Shared browser-to-service proxy for the admin consoles (service clients, Redis publishers).
 * `failureError` is the only thing that varies per console — keep it that way; anything else
 * that differs between two callers belongs in the caller, not in another parameter here.
 */
export async function proxyUpstreamRequest(
  req: NextRequest,
  options: { apiBase: string; upstreamPath: string; failureError: string },
): Promise<NextResponse> {
  const { apiBase, upstreamPath, failureError } = options;
  const rid = requestId(req);
  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return NextResponse.json(
      { error: 'query token parameters are not allowed' },
      {
        status: 400,
        headers: {
          'x-request-id': rid,
          'cache-control': 'no-store',
        },
      },
    );
  }

  const mutationGuard = await guardMutationRequest(req);
  if (mutationGuard) {
    mutationGuard.headers.set('x-request-id', rid);
    return mutationGuard;
  }

  const accessToken = await resolveAccessToken(req);
  if (accessToken instanceof NextResponse) {
    accessToken.headers.set('x-request-id', rid);
    return accessToken;
  }

  const contentType = req.headers.get('content-type');
  const upstreamUrl = buildUpstreamUrl(apiBase, upstreamPath, req);
  const body = await readRequestBody(req);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers: buildHeaders(req, rid, accessToken, contentType),
      body,
      cache: 'no-store',
      redirect: 'manual',
    });

    return proxyResponse(rid, upstream, failureError);
  } catch {
    return buildUpstreamFailureResponse(rid, failureError);
  }
}
