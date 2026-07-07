import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { readNextAuthToken } from '@/lib/auth/nextauth-token';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const FORBIDDEN_QUERY_KEYS = new Set([
  'access_token',
  'id_token',
  'token',
  'ticket',
  'jwt',
  'st',
  'authorization',
  'assertion',
  'bearer',
]);

type AuditClaims = {
  sub?: string;
  tenant?: string;
  tenantId?: string;
};

function isMutationMethod(method: string): boolean {
  const normalized = method.toUpperCase();
  return normalized !== 'GET' && normalized !== 'HEAD' && normalized !== 'OPTIONS';
}

function normalizeOrigin(origin: string | null): string | undefined {
  if (!origin) return undefined;
  try {
    const parsed = new URL(origin);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return undefined;
  }
}

function expectedRequestOrigin(req: NextRequest): string | undefined {
  const host =
    req.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    req.headers.get('host')?.split(',')[0]?.trim();
  if (!host || /[\s/\\]/.test(host)) return undefined;

  const forwardedProto =
    req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
    req.nextUrl.protocol.replace(':', '');
  const protocol = forwardedProto.toLowerCase();
  if (protocol !== 'http' && protocol !== 'https') return undefined;

  return `${protocol}://${host}`.toLowerCase();
}

function requestId(req: NextRequest): string {
  const existing = req.headers.get('x-request-id')?.trim();
  return existing || randomUUID();
}

function sourceIp(req: NextRequest): string | undefined {
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) {
    return realIp;
  }

  const forwardedFor = req.headers.get('x-forwarded-for')?.trim();
  if (forwardedFor) {
    const candidate = forwardedFor.split(',')[0]?.trim();
    if (candidate) return candidate;
  }
  return undefined;
}

export function hasForbiddenQueryParams(searchParams: URLSearchParams): boolean {
  let foundForbidden = false;
  searchParams.forEach((_value, key) => {
    if (!foundForbidden && FORBIDDEN_QUERY_KEYS.has(key.toLowerCase())) {
      foundForbidden = true;
    }
  });
  return foundForbidden;
}

export function isCrossSiteMutation(req: NextRequest): boolean {
  if (!isMutationMethod(req.method)) return false;

  const origin = normalizeOrigin(req.headers.get('origin'));
  const expected = expectedRequestOrigin(req);
  if (origin && expected) {
    return origin !== expected;
  }

  const secFetchSite = (req.headers.get('sec-fetch-site') ?? '').toLowerCase();
  if (secFetchSite) {
    return !['same-origin', 'same-site', 'none'].includes(secFetchSite);
  }

  return false;
}

async function recordCrossSiteMutationAudit(req: NextRequest): Promise<void> {
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
  if (!internalToken) return;

  const token = (await readNextAuthToken(req)) as AuditClaims | null;
  const rid = requestId(req);

  try {
    await fetch(`${resolveCoreApiBase()}/api/internal/audit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': internalToken,
        'x-request-id': rid,
      },
      body: JSON.stringify({
        tenantId: token?.tenantId ?? token?.tenant ?? 'unattributed',
        actorId: token?.sub ?? 'anonymous',
        action: 'web.bff.csrf.reject',
        decision: 'deny',
        reason: 'cross_site_mutation_request_blocked',
        requestId: rid,
        sourceIp: sourceIp(req),
        userAgent: req.headers.get('user-agent') ?? undefined,
        writeSource: 'web-bff',
        context: {
          method: req.method,
          path: req.nextUrl.pathname,
          origin: req.headers.get('origin') ?? undefined,
          expectedOrigin: expectedRequestOrigin(req),
          secFetchSite: req.headers.get('sec-fetch-site') ?? undefined,
        },
      }),
      cache: 'no-store',
    });
  } catch {
    // keep CSRF protection fail-closed even if audit transport fails
  }
}

export async function guardMutationRequest(req: NextRequest): Promise<NextResponse | null> {
  if (!isMutationMethod(req.method)) {
    return null;
  }

  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return NextResponse.json({ error: 'query token parameters are not allowed' }, { status: 400 });
  }

  if (isCrossSiteMutation(req)) {
    await recordCrossSiteMutationAudit(req);
    return NextResponse.json({ error: 'cross-site mutation request blocked' }, { status: 403 });
  }

  return null;
}

export function stripSensitiveQueryParams(
  searchParams: URLSearchParams,
  sensitiveKeys: string[] = ['st'],
): URLSearchParams {
  const sanitized = new URLSearchParams(searchParams);
  for (const key of sensitiveKeys) {
    sanitized.delete(key);
  }
  return sanitized;
}

export function queryStringFromSearchParams(searchParams: URLSearchParams): string {
  const query = searchParams.toString();
  return query ? `?${query}` : '';
}
