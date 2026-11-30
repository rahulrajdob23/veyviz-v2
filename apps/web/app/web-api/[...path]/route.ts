import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireRequestAuth, type RequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest, hasForbiddenQueryParams } from '@/app/web-api/request-guards';
import { withLocaleHeaders } from '@/app/web-api/locale';
import {
  resolveAlertsApiBase,
  resolveCoreApiBase,
  resolveTopologyApiBase,
} from '@/lib/server/upstream-policy';
import { requestId } from '@/app/web-api/_shared';
import {
  ADMIN_DRAWING_TOOL_ACCESS,
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  DEVICES_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  IAM_BINDINGS_REVOKE_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_ANALYTICS_DATA_ACCESS,
  INVENTORY_NAV_ACCESS,
  LEGAL_ACCEPTANCE_AUDIT_ACCESS,
  LIVE_NAV_ACCESS,
  LIVE_PTZ_ACCESS,
  LNPR_NAV_ACCESS,
  LNPR_SETTINGS_ACCESS,
  OPERATIONS_CAMERA_CAPABILITY_WRITE_ACCESS,
  OPERATIONS_CONTEXT_WRITE_ACCESS,
  OPERATIONS_EVENT_REVIEW_ACCESS,
  OPERATIONS_LEDGER_NAV_ACCESS,
  OPERATIONS_REPORT_RUN_ACCESS,
  RECORDING_DELETE_ACCESS,
  RECORDING_EXPORT_ACCESS,
  RECORDINGS_NAV_ACCESS,
  REDIS_PUBLISHER_MANAGE_ACCESS,
  REPORT_EXECUTE_ACCESS,
  REPORT_SUMMARY_ACCESS,
  REPORT_TEMPLATE_ACCESS,
  REPORTS_NAV_ACCESS,
  SERVICE_CLIENT_MANAGE_ACCESS,
  SETTINGS_NAV_ACCESS,
  WATCHLIST_ALERTING_ACCESS,
  WATCHLIST_MANAGEMENT_ACCESS,
  WATCHLIST_NAV_ACCESS,
  WATCHLIST_READ_ACCESS,
  type EffectiveAccessSummary,
  type PermissionMatcher,
} from '@/lib/access-control';

const CORE_API_BASE = resolveCoreApiBase();
const ALERTS_API_BASE = resolveAlertsApiBase();
const TOPOLOGY_API_BASE = resolveTopologyApiBase();
const DEFAULT_WEB_BFF_TRACE_SLOW_MS = 250;

type RouteContext = {
  params: Promise<{
    path?: string[];
  }>;
};

type LogLevel = 'info' | 'error';

function log(level: LogLevel, event: string, details: Record<string, unknown>) {
  const payload = {
    ts: new Date().toISOString(),
    service: 'web-bff',
    level,
    event,
    ...details,
  };
  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else {
    console.log(line);
  }
}

function elapsedDurationMs(startedAt: bigint) {
  const elapsedNs = Number(process.hrtime.bigint() - startedAt);
  return Number((elapsedNs / 1_000_000).toFixed(3));
}

function readWebBffTraceSlowMs() {
  const parsed = Number(process.env.WEB_BFF_TRACE_SLOW_MS?.trim() ?? '');
  if (Number.isFinite(parsed) && parsed >= 0) {
    return parsed;
  }
  return DEFAULT_WEB_BFF_TRACE_SLOW_MS;
}

function shouldTrace(durationMs: number) {
  return process.env.WEB_BFF_TRACE_VERBOSE === 'true' || durationMs >= readWebBffTraceSlowMs();
}

function matcherPermissions(...matchers: PermissionMatcher[]): string[] {
  const permissions = new Set<string>();
  for (const matcher of matchers) {
    for (const permission of matcher.any ?? []) permissions.add(permission);
    for (const permission of matcher.all ?? []) permissions.add(permission);
  }
  return Array.from(permissions).sort();
}

const LOCAL_E2E_ADMIN_PERMISSIONS = matcherPermissions(
  ADMIN_DRAWING_TOOL_ACCESS,
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  DEVICES_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  IAM_BINDINGS_REVOKE_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_ANALYTICS_DATA_ACCESS,
  INVENTORY_NAV_ACCESS,
  LEGAL_ACCEPTANCE_AUDIT_ACCESS,
  LIVE_NAV_ACCESS,
  LIVE_PTZ_ACCESS,
  LNPR_NAV_ACCESS,
  LNPR_SETTINGS_ACCESS,
  OPERATIONS_CAMERA_CAPABILITY_WRITE_ACCESS,
  OPERATIONS_CONTEXT_WRITE_ACCESS,
  OPERATIONS_EVENT_REVIEW_ACCESS,
  OPERATIONS_LEDGER_NAV_ACCESS,
  OPERATIONS_REPORT_RUN_ACCESS,
  RECORDING_DELETE_ACCESS,
  RECORDING_EXPORT_ACCESS,
  RECORDINGS_NAV_ACCESS,
  REDIS_PUBLISHER_MANAGE_ACCESS,
  REPORT_EXECUTE_ACCESS,
  REPORT_SUMMARY_ACCESS,
  REPORT_TEMPLATE_ACCESS,
  REPORTS_NAV_ACCESS,
  SERVICE_CLIENT_MANAGE_ACCESS,
  SETTINGS_NAV_ACCESS,
  WATCHLIST_ALERTING_ACCESS,
  WATCHLIST_MANAGEMENT_ACCESS,
  WATCHLIST_NAV_ACCESS,
  WATCHLIST_READ_ACCESS,
);

const LOCAL_E2E_OPERATOR_PERMISSIONS = matcherPermissions(
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  RECORDINGS_NAV_ACCESS,
);

function localE2EEffectiveAccessResponse(
  method: string,
  path: string[],
  auth: RequestAuth,
  requestId: string,
): NextResponse | null {
  if (
    method.toUpperCase() !== 'GET' ||
    auth.authMode !== 'local-e2e' ||
    path.length !== 2 ||
    path[0] !== 'iam' ||
    path[1] !== 'me'
  ) {
    return null;
  }

  const roles = auth.roles ?? [];
  const permissions = roles.includes('admin')
    ? LOCAL_E2E_ADMIN_PERMISSIONS
    : LOCAL_E2E_OPERATOR_PERMISSIONS;
  const body: EffectiveAccessSummary = {
    principalType: 'user',
    principalIds: auth.subject ? [auth.subject] : [],
    roles,
    permissions,
    scopedPermissions: [],
  };

  return NextResponse.json(body, {
    status: 200,
    headers: { 'cache-control': 'no-store', 'x-request-id': requestId },
  });
}

function localE2ELegalAcceptanceResponse(
  method: string,
  path: string[],
  auth: RequestAuth,
  requestId: string,
): NextResponse | null {
  if (
    method.toUpperCase() !== 'GET' ||
    auth.authMode !== 'local-e2e' ||
    path.length !== 2 ||
    path[0] !== 'legal' ||
    path[1] !== 'me'
  ) {
    return null;
  }

  const acceptedAt = '2026-01-01T00:00:00.000Z';
  return NextResponse.json(
    {
      productAccessAllowed: true,
      acceptedDocuments: [
        {
          documentType: 'terms_and_conditions',
          documentVersion: 'local-e2e',
          documentHash: 'local-e2e-terms',
          acceptedAt,
        },
        {
          documentType: 'privacy_policy',
          documentVersion: 'local-e2e',
          documentHash: 'local-e2e-privacy',
          acceptedAt,
        },
        {
          documentType: 'ai_acceptable_use_policy',
          documentVersion: 'local-e2e',
          documentHash: 'local-e2e-ai-use',
          acceptedAt,
        },
      ],
      missingDocuments: [],
      currentRequiredDocuments: [],
    },
    { status: 200, headers: { 'cache-control': 'no-store', 'x-request-id': requestId } },
  );
}

function legacyRecordingSignedReadUrlResponse(
  method: string,
  path: string[],
  requestId: string,
): NextResponse | null {
  if (
    method.toUpperCase() !== 'GET' ||
    path.length !== 3 ||
    path[0] !== 'recordings' ||
    path[2] !== 'signed-url'
  ) {
    return null;
  }

  return NextResponse.json(
    {
      error: 'RECORDING_SIGNED_READ_URL_DISABLED',
      mediaProxyPath: `/web-api/media/recordings/${encodeURIComponent(path[1])}/clip`,
    },
    {
      status: 410,
      headers: {
        'cache-control': 'private, no-store',
        'x-request-id': requestId,
      },
    },
  );
}

function resolveUpstreamBase(path: string[]) {
  if (path[0] === 'alerts') {
    return ALERTS_API_BASE;
  }

  if (path[0] === 'media' && path[1] === 'alerts') {
    return ALERTS_API_BASE;
  }

  if (
    path[0] === 'cameras' ||
    path[0] === 'topology' ||
    path[0] === 'sites' ||
    path[0] === 'agents'
  ) {
    return TOPOLOGY_API_BASE;
  }

  return CORE_API_BASE;
}

async function forward(req: NextRequest, ctx: RouteContext) {
  const rid = requestId(req);
  const startedAt = process.hrtime.bigint();
  if (hasForbiddenQueryParams(req.nextUrl.searchParams)) {
    return NextResponse.json(
      { error: 'query token parameters are not allowed' },
      { status: 400, headers: { 'x-request-id': rid } },
    );
  }

  const blocked = await guardMutationRequest(req);
  if (blocked) {
    blocked.headers.set('x-request-id', rid);
    return blocked;
  }

  const authStartedAt = process.hrtime.bigint();
  const auth = await requireRequestAuth(req);
  const authDurationMs = elapsedDurationMs(authStartedAt);
  if (auth instanceof NextResponse) {
    auth.headers.set('x-request-id', rid);
    return auth;
  }

  const resolvedParams = await ctx.params;
  const path = resolvedParams.path ?? [];
  if (!path.length) {
    return NextResponse.json(
      { error: 'Missing path' },
      { status: 404, headers: { 'x-request-id': rid } },
    );
  }

  const method = req.method;
  const localE2EAccess = localE2EEffectiveAccessResponse(method, path, auth, rid);
  if (localE2EAccess) {
    return localE2EAccess;
  }

  const localE2ELegal = localE2ELegalAcceptanceResponse(method, path, auth, rid);
  if (localE2ELegal) {
    return localE2ELegal;
  }

  const legacyRecordingSignedRead = legacyRecordingSignedReadUrlResponse(method, path, rid);
  if (legacyRecordingSignedRead) {
    return legacyRecordingSignedRead;
  }

  const upstreamBase = resolveUpstreamBase(path);
  const upstreamUrl = `${upstreamBase}/api/${path.join('/')}${req.nextUrl.search}`;
  const contentType = req.headers.get('content-type');
  const accept = req.headers.get('accept');
  const range = req.headers.get('range');

  const upstreamHeaders = withLocaleHeaders(req, {
    Authorization: `Bearer ${auth.accessToken}`,
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    'x-request-id': rid,
  });
  copyForwardedHeader(req, upstreamHeaders, 'x-forwarded-for');
  copyForwardedHeader(req, upstreamHeaders, 'x-forwarded-host');
  copyForwardedHeader(req, upstreamHeaders, 'x-forwarded-proto');
  copyForwardedHeader(req, upstreamHeaders, 'idempotency-key');
  if (contentType) upstreamHeaders.set('Content-Type', contentType);
  if (accept) upstreamHeaders.set('Accept', accept);
  if (range) upstreamHeaders.set('Range', range);

  let body: ArrayBuffer | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const raw = await req.arrayBuffer();
    body = raw.byteLength > 0 ? raw : undefined;
  }

  try {
    const upstreamStartedAt = process.hrtime.bigint();
    const upstream = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      body,
      signal: path[0] === 'live' && path[1] === 'sd-demand-leases' ? req.signal : undefined,
      cache: 'no-store',
      redirect: 'manual',
    });
    const upstreamDurationMs = elapsedDurationMs(upstreamStartedAt);

    const responseHeaders = new Headers();
    copyResponseHeader(upstream.headers, responseHeaders, 'content-type');
    copyResponseHeader(upstream.headers, responseHeaders, 'content-length');
    copyResponseHeader(upstream.headers, responseHeaders, 'content-range');
    copyResponseHeader(upstream.headers, responseHeaders, 'accept-ranges');
    copyResponseHeader(upstream.headers, responseHeaders, 'content-disposition');
    copyResponseHeader(upstream.headers, responseHeaders, 'referrer-policy');
    copyResponseHeader(upstream.headers, responseHeaders, 'x-content-type-options');
    copyResponseHeader(upstream.headers, responseHeaders, 'location');
    responseHeaders.set('cache-control', path[0] === 'media' ? 'private, no-store' : 'no-store');
    responseHeaders.set('x-request-id', rid);

    const durationMs = elapsedDurationMs(startedAt);
    if (shouldTrace(durationMs)) {
      log('info', 'web_bff_proxy_complete', {
        requestId: rid,
        method,
        routePath: req.nextUrl.pathname,
        upstreamPath: `/api/${path.join('/')}`,
        upstreamGroup:
          upstreamBase === ALERTS_API_BASE
            ? 'alerts'
            : upstreamBase === TOPOLOGY_API_BASE
              ? 'topology'
              : 'core',
        statusCode: upstream.status,
        durationMs,
        ...(path[0] === 'live' ? { authDurationMs, upstreamDurationMs } : {}),
      });
    }

    return new NextResponse(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  } catch (error) {
    const durationMs = elapsedDurationMs(startedAt);
    log('error', 'web_bff_proxy_error', {
      requestId: rid,
      method,
      routePath: req.nextUrl.pathname,
      upstreamPath: `/api/${path.join('/')}`,
      upstreamGroup:
        upstreamBase === ALERTS_API_BASE
          ? 'alerts'
          : upstreamBase === TOPOLOGY_API_BASE
            ? 'topology'
            : 'core',
      durationMs,
      error:
        error instanceof Error
          ? { name: error.name, message: error.message }
          : { message: 'Unknown web-bff proxy error' },
    });
    return NextResponse.json(
      { error: 'Upstream request failed' },
      { status: 502, headers: { 'x-request-id': rid } },
    );
  }
}

export async function GET(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function PUT(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: RouteContext) {
  return forward(req, ctx);
}

function copyForwardedHeader(req: NextRequest, headers: Headers, name: string) {
  const value = req.headers.get(name)?.trim();
  if (value) {
    headers.set(name, value);
  }
}

function copyResponseHeader(source: Headers, target: Headers, name: string) {
  const value = source.get(name);
  if (value) {
    target.set(name, value);
  }
}
