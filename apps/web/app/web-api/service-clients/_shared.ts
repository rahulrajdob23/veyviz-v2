import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest, hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();
const HTML_CONTENT_TYPE = 'text/html';

function requestId(req: NextRequest): string {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

function extractBearerToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization')?.trim() || '';
  if (!header.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token || null;
}

async function resolveAccessToken(req: NextRequest): Promise<string | NextResponse> {
  const bearerToken = extractBearerToken(req);
  if (bearerToken) {
    return bearerToken;
  }

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  return auth.accessToken;
}

function buildUpstreamUrl(upstreamPath: string, req: NextRequest) {
  const url = new URL(`/api/${upstreamPath.replace(/^\/+/, '')}`, `${CORE_API_BASE}/`);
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
  if (contentType) {
    headers.set('Content-Type', contentType);
  }
  return headers;
}

async function readRequestBody(req: NextRequest): Promise<string | undefined> {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return undefined;
  }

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

function buildUpstreamFailureResponse(
  requestIdValue: string,
  error = 'Upstream service-client request failed',
) {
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
): Promise<NextResponse> {
  if (isRedirectResponse(upstream) || isHtmlResponse(upstream)) {
    return buildUpstreamFailureResponse(requestIdValue);
  }

  const headers = new Headers();
  const contentType = upstream.headers.get('content-type');
  if (contentType) {
    headers.set('content-type', contentType);
  }
  headers.set('cache-control', 'no-store');
  headers.set('x-request-id', requestIdValue);

  return new NextResponse(upstream.body, {
    status: upstream.status,
    headers,
  });
}

export async function proxyServiceClientsRequest(
  req: NextRequest,
  upstreamPath: string,
): Promise<NextResponse> {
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
  const upstreamUrl = buildUpstreamUrl(upstreamPath, req);
  const body = await readRequestBody(req);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers: buildHeaders(req, rid, accessToken, contentType),
      body,
      cache: 'no-store',
      redirect: 'manual',
    });

    return proxyResponse(rid, upstream);
  } catch {
    return buildUpstreamFailureResponse(rid);
  }
}

export function proxyServiceClientsGet(req: NextRequest, upstreamPath: string) {
  return proxyServiceClientsRequest(req, upstreamPath);
}
