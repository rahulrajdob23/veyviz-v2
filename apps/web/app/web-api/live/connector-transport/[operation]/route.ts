import { NextResponse, type NextRequest } from 'next/server';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';
import { resolveAllowlistedUpstreamBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ operation: string }> }) {
  const blocked = await guardMutationRequest(req);
  if (blocked) return blocked;
  const accessToken = await requireAccessToken(req);
  if (typeof accessToken === 'object') return accessToken;
  const { operation } = await context.params;
  if (operation !== 'offer' && operation !== 'session')
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const raw = await req.text();
  if (raw.length > 65536) return NextResponse.json({ error: 'Request too large' }, { status: 413 });
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  if (
    !body ||
    typeof body !== 'object' ||
    ['agentId', 'cameraId', 'resourceId', 'sessionId', 'ticket'].some(
      (key) => typeof body[key] !== 'string' || !body[key],
    ) || typeof body.variant !== 'string' || !['sd', 'hd_source'].includes(body.variant) ||
    typeof body.route !== 'string' || !['p2p', 'turn'].includes(body.route) || !Number.isSafeInteger(body.policyRevision) || Number(body.policyRevision) < 1
  ) {
    return NextResponse.json({ error: 'Invalid target' }, { status: 400 });
  }
  if (
    operation === 'offer'
      ? typeof body.sdp !== 'string'
      : body.action !== 'renew' && body.action !== 'close'
  ) {
    return NextResponse.json({ error: 'Invalid operation' }, { status: 400 });
  }
  const upstream = resolveAllowlistedUpstreamBase({
    label: 'connector signaling',
    envValues: [process.env.SIGNALING_INTERNAL_BASE_URL],
    defaultBase: 'http://signaling:5000',
    allowedHosts: ['signaling'],
    allowedPorts: [5000],
    allowedProtocols: ['http:', 'https:'],
    allowedPathPrefixes: [''],
  });
  try {
    const response = await fetch(
      `${upstream}/signaling/${operation === 'offer' ? 'offer' : 'peer-session'}`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          agentId: body.agentId,
          cameraId: body.cameraId,
          resourceId: body.resourceId,
          sessionId: body.sessionId,
          ticket: body.ticket,
          variant: body.variant,
          route: body.route,
          policyRevision: body.policyRevision,
          ...(operation === 'offer' ? { sdp: body.sdp, meta: body.meta } : { action: body.action }),
        }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(operation === 'offer' ? 7500 : 3000),
      },
    );
    return proxyJsonResponse(response);
  } catch {
    return NextResponse.json({ error: 'Connector signaling unavailable' }, { status: 502 });
  }
}
