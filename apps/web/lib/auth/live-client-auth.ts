import { randomUUID } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();

type LiveStreamAccessPayload = {
  data?: {
    subject?: unknown;
    tenantId?: unknown;
    principalType?: unknown;
    principalIds?: unknown;
    agentId?: unknown;
    cameraId?: unknown;
  };
  error?: unknown;
};

type LivePrincipalType = 'user' | 'client' | 'device';

export type AuthorizedLiveClient = {
  accessToken: string;
  subject: string;
  tenant: string;
  principalType: LivePrincipalType;
  principalIds: string[];
  agentId?: string;
  cameraId?: string;
};

type StreamAccessTarget = {
  agentId: string;
  cameraId: string;
};

function normalizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizePrincipalType(value: unknown): LivePrincipalType | null {
  if (value === 'user' || value === 'client' || value === 'device') {
    return value;
  }
  return null;
}

function normalizePrincipalIds(value: unknown, subject: string): string[] {
  if (!Array.isArray(value)) {
    return [subject];
  }
  const ids = Array.from(
    new Set(
      value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean),
    ),
  );
  return ids.length > 0 ? ids : [subject];
}

function requestId(req: NextRequest): string {
  return req.headers.get('x-request-id')?.trim() || randomUUID();
}

function extractBearerToken(req: NextRequest): string | null {
  const header = req.headers.get('authorization')?.trim() || '';
  if (!header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice(7).trim();
  return token || null;
}

function jsonError(status: number, error: string, includeWwwAuthenticate = false) {
  const headers = new Headers({
    'cache-control': 'no-store',
  });
  if (includeWwwAuthenticate) {
    headers.set('www-authenticate', 'Bearer');
  }
  return NextResponse.json({ error }, { status, headers });
}

function buildHeaders(req: NextRequest, accessToken: string) {
  const headers = new Headers({
    authorization: `Bearer ${accessToken}`,
    accept: 'application/json',
    'x-request-id': requestId(req),
  });
  const forwardedFor = req.headers.get('x-forwarded-for')?.trim();
  const realIp = req.headers.get('x-real-ip')?.trim();
  const userAgent = req.headers.get('user-agent')?.trim();
  if (forwardedFor) {
    headers.set('x-forwarded-for', forwardedFor);
  }
  if (realIp) {
    headers.set('x-real-ip', realIp);
  }
  if (userAgent) {
    headers.set('user-agent', userAgent);
  }
  return headers;
}

function streamAccessUrl(target?: StreamAccessTarget) {
  const url = new URL('/api/live/stream-access', `${CORE_API_BASE}/`);
  if (target) {
    url.searchParams.set('agentId', target.agentId);
    url.searchParams.set('cameraId', target.cameraId);
  }
  return url.toString();
}

export async function authorizeLiveClientRequest(
  req: NextRequest,
  target?: StreamAccessTarget,
): Promise<AuthorizedLiveClient | NextResponse> {
  const accessToken = extractBearerToken(req);
  if (!accessToken) {
    return jsonError(401, 'Missing bearer token', true);
  }

  let upstream: Response;
  try {
    upstream = await fetch(streamAccessUrl(target), {
      method: 'GET',
      headers: buildHeaders(req, accessToken),
      cache: 'no-store',
    });
  } catch {
    return jsonError(502, 'Unable to authorize stream access');
  }

  let payload: LiveStreamAccessPayload = {};
  try {
    payload = (await upstream.json()) as LiveStreamAccessPayload;
  } catch {
    payload = {};
  }

  if (!upstream.ok) {
    const error =
      typeof payload.error === 'string'
        ? payload.error
        : upstream.status === 401
          ? 'Unauthorized'
          : upstream.status === 403
            ? 'Forbidden'
            : 'Unable to authorize stream access';
    return jsonError(
      upstream.status >= 500 ? 502 : upstream.status,
      error,
      upstream.status === 401,
    );
  }

  const subject = normalizeString(payload.data?.subject);
  const tenant = normalizeString(payload.data?.tenantId);
  const principalType = normalizePrincipalType(payload.data?.principalType);
  if (!subject || !tenant || !principalType) {
    return jsonError(502, 'Invalid stream authorization response');
  }

  const principalIds = normalizePrincipalIds(payload.data?.principalIds, subject);
  const agentId = normalizeString(payload.data?.agentId) || undefined;
  const cameraId = normalizeString(payload.data?.cameraId) || undefined;

  if (target && (agentId !== target.agentId || cameraId !== target.cameraId)) {
    return jsonError(403, 'Stream authorization mismatch');
  }

  return {
    accessToken,
    subject,
    tenant,
    principalType,
    principalIds,
    agentId,
    cameraId,
  };
}
