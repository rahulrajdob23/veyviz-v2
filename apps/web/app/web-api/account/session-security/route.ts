import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import {
  isRecentReauthentication,
  resolveSessionSecurityContext,
} from '@/lib/auth/session-security';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

const CORE_API_BASE = resolveCoreApiBase();
const REAUTH_MAX_AGE_SECONDS = Number(process.env.SESSION_SECURITY_REAUTH_MAX_AGE_SECONDS ?? 300);

function buildUpstreamHeaders(req: NextRequest, accessToken: string): Headers {
  return withLocaleHeaders(req, {
    Authorization: `Bearer ${accessToken}`,
    'Cache-Control': 'no-store',
    Pragma: 'no-cache',
  });
}

async function requireRecentReauthentication(req: NextRequest) {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  const securityContext = resolveSessionSecurityContext({
    accessToken: auth.accessToken,
    idToken: auth.idToken,
  });
  if (!isRecentReauthentication(securityContext.authTime, REAUTH_MAX_AGE_SECONDS)) {
    return NextResponse.json(
      {
        error: 'reauthentication required',
        reauthMaxAgeSeconds: REAUTH_MAX_AGE_SECONDS,
      },
      { status: 428 },
    );
  }

  return {
    auth,
    securityContext,
  };
}

async function resolveSessionSecurityReadAccess(req: NextRequest) {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  const securityContext = resolveSessionSecurityContext({
    accessToken: auth.accessToken,
    idToken: auth.idToken,
  });

  if (!isRecentReauthentication(securityContext.authTime, REAUTH_MAX_AGE_SECONDS)) {
    return {
      auth,
      securityContext,
      reauthRequired: true as const,
    };
  }

  return {
    auth,
    securityContext,
    reauthRequired: false as const,
  };
}

export async function GET(req: NextRequest) {
  const authenticated = await resolveSessionSecurityReadAccess(req);
  if (authenticated instanceof NextResponse) {
    return authenticated;
  }

  if (authenticated.reauthRequired) {
    return NextResponse.json({
      data: [],
      currentSessionId: authenticated.securityContext.sessionId,
      reauthRequired: true,
      reauthMaxAgeSeconds: REAUTH_MAX_AGE_SECONDS,
    });
  }

  const [upstream, historyUpstream] = await Promise.all([
    fetch(`${CORE_API_BASE}/api/iam/account/sessions`, {
      method: 'GET',
      headers: buildUpstreamHeaders(req, authenticated.auth.accessToken),
      cache: 'no-store',
    }),
    fetch(`${CORE_API_BASE}/api/iam/account/session-history?limit=100`, {
      method: 'GET',
      headers: buildUpstreamHeaders(req, authenticated.auth.accessToken),
      cache: 'no-store',
    }),
  ]);

  const payload = await upstream.json();
  const historyPayload = historyUpstream.ok
    ? ((await historyUpstream.json()) as { data?: unknown[] })
    : { data: [] };
  return NextResponse.json(
    {
      ...payload,
      history: Array.isArray(historyPayload.data) ? historyPayload.data : [],
      currentSessionId: authenticated.securityContext.sessionId,
    },
    { status: upstream.status },
  );
}

export async function POST(req: NextRequest) {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const authenticated = await requireRecentReauthentication(req);
  if (authenticated instanceof NextResponse) {
    return authenticated;
  }

  const body = (await req.json()) as {
    mode?: 'session' | 'others' | 'all';
    sessionId?: string;
  };
  const requestBody =
    body.mode === 'others'
      ? {
          mode: 'others',
          sessionId: authenticated.securityContext.sessionId,
        }
      : {
          mode: body.mode,
          sessionId: body.sessionId,
        };

  const upstream = await fetch(`${CORE_API_BASE}/api/iam/account/sessions/logout`, {
    method: 'POST',
    headers: (() => {
      const headers = buildUpstreamHeaders(req, authenticated.auth.accessToken);
      headers.set('Content-Type', 'application/json');
      return headers;
    })(),
    body: JSON.stringify(requestBody),
    cache: 'no-store',
  });

  const payload = await upstream.json();
  const endsCurrentSession =
    requestBody.mode === 'all' ||
    (requestBody.mode === 'session' &&
      requestBody.sessionId === authenticated.securityContext.sessionId);

  return NextResponse.json(
    {
      ...payload,
      endsCurrentSession,
      currentSessionId: authenticated.securityContext.sessionId,
    },
    { status: upstream.status },
  );
}
