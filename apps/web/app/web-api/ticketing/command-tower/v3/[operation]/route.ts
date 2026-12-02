import { NextResponse, type NextRequest } from 'next/server';
import { COMMAND_TOWER_ESCALATION_REASONS_HEADER, TicketTaskActionV3BodySchema,
  TicketTransitionV3Schema } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { proxyJsonResponse, requestId } from '@/app/web-api/_shared';
import { withLocaleHeaders } from '@/app/web-api/locale';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { resolveCoreApiBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';

const siteScopeParams = ['siteId', 'from', 'to', 'state', 'severity', 'limit'];
const siteSummaryParams = new Set([...siteScopeParams, 'includeFilterChoices']);
const siteParams = new Set([...siteScopeParams, 'cursor', 'areaId', 'staffGroupId']);
const ticketSelectors = ['siteId', 'registryId', 'incidentId', 'eventId', 'cycleId'] as const;
const ticketParams = new Set<string>(ticketSelectors);

function reject(status: number) {
  return new NextResponse(null, { status, headers: { 'cache-control': 'no-store' } });
}

type RouteContext = { params: Promise<{ operation: string }> };

async function commandTowerAuth(req: NextRequest) {
  if (!req.headers.get(AUTHENTICATED_SCOPE_HEADER)?.trim()) return reject(401);
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    auth.headers.set('cache-control', 'no-store');
    return auth;
  }
  if (!auth.tenant || !auth.subject || auth.authMode === 'local-e2e') return reject(403);
  return auth;
}

function ownerUrl(req: NextRequest, operation: string, allowed: ReadonlySet<string>) {
  const upstreamUrl = new URL(`${resolveCoreApiBase()}/api/ticketing/command-tower/v3/${operation}`);
  for (const [name, value] of req.nextUrl.searchParams) {
    if (!allowed.has(name) || upstreamUrl.searchParams.has(name)) return null;
    upstreamUrl.searchParams.set(name, value);
  }
  return upstreamUrl;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  const { operation } = await params;
  const allowed = operation === 'site-tickets' ? siteParams : operation === 'site-summary' ? siteSummaryParams :
    operation === 'ticket' ? ticketParams : null;
  if (process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED !== 'true' || !allowed) return reject(404);
  const auth = await commandTowerAuth(req);
  if (auth instanceof NextResponse) return auth;
  const upstreamUrl = ownerUrl(req, operation, allowed);
  if (!upstreamUrl) return reject(400);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(8000)]),
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${auth.accessToken}`,
        Accept: 'application/json',
        'x-request-id': requestId(req),
        ...(operation === 'ticket' && req.headers.get(COMMAND_TOWER_ESCALATION_REASONS_HEADER) === '1' &&
          { [COMMAND_TOWER_ESCALATION_REASONS_HEADER]: '1' }),
      }),
    });
    if (!upstream.ok) return reject(upstream.status);
    return await proxyJsonResponse(upstream);
  } catch {
    return reject(503);
  }
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const { operation } = await params;
  if (process.env.VEYVIZ_COMMAND_TOWER_WEB_ENABLED !== 'true' ||
      process.env.VEYVIZ_COMMAND_TOWER_ACTIONS_ENABLED !== 'true' || operation !== 'ticket-actions') return reject(404);

  const blocked = await guardMutationRequest(req);
  if (blocked) return reject(blocked.status);
  if (!req.headers.get('origin')) return reject(403);
  const auth = await commandTowerAuth(req);
  if (auth instanceof NextResponse) return auth;

  const upstreamUrl = ownerUrl(req, operation, ticketParams);
  if (!upstreamUrl || ticketSelectors.some(key => !ref.safeParse(upstreamUrl.searchParams.get(key)).success)) return reject(400);
  const command = TicketTaskActionV3BodySchema.safeParse(await req.json().catch(() => null));
  if (!command.success ||
      command.data.eventId !== upstreamUrl.searchParams.get('eventId') ||
      command.data.cycleId !== upstreamUrl.searchParams.get('cycleId')) return reject(400);
  const body = command.data;
  const states = { claim: 'accepted', release: 'unclaimed', attend: 'attended', resolve: 'resolved', verify: 'verified' } as const;
  const action = body.action;
  if (action !== 'claim' && action !== 'release' && action !== 'attend' && action !== 'resolve' && action !== 'verify') return reject(400);
  if ((action === 'claim' || action === 'release') && (body.reasonCode || body.evidenceRefs)) return reject(400);
  if (action !== 'resolve' && body.reasonCode) return reject(400);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: 'POST',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(8000)]),
      headers: withLocaleHeaders(req, {
        Authorization: `Bearer ${auth.accessToken}`, Accept: 'application/json',
        'Content-Type': 'application/json', 'x-request-id': requestId(req),
      }),
      body: JSON.stringify(body),
    });
    if (!upstream.ok) return reject(upstream.status);
    if (upstream.status !== 200) return reject(502);

    const receipt = TicketTransitionV3Schema.safeParse(await upstream.json().catch(() => null));
    if (!receipt.success) return reject(502);
    const value = receipt.data;
    if (value.tenantId !== auth.tenant || value.actorId !== auth.subject ||
        ticketSelectors.some(key => value[key] !== upstreamUrl.searchParams.get(key)) ||
        value.action !== action || value.commandId !== body.commandId || value.eventVersion !== body.expectedVersion + 1 ||
        value.state !== states[action] || (action === 'release' ? value.assigneeId !== null : action === 'verify'
          ? !value.assigneeId || value.assigneeId === auth.subject : value.assigneeId !== auth.subject)) return reject(502);
    return NextResponse.json(value, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return reject(503);
  }
}
