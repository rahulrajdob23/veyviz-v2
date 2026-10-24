import { NextResponse, type NextRequest } from 'next/server';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';
import { resolveAllowlistedUpstreamBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ operation: string }> }) {
  const startedAt = performance.now();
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
    )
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
  if (
    operation === 'offer' &&
    body.offerTimeoutMs !== undefined &&
    (typeof body.offerTimeoutMs !== 'number' ||
      !Number.isInteger(body.offerTimeoutMs) ||
      body.offerTimeoutMs <= 0)
  ) {
    return NextResponse.json({ error: 'Invalid offer timeout' }, { status: 400 });
  }
  const offerTimeoutMs = Math.min(10000, (body.offerTimeoutMs as number | undefined) ?? 10000);
  const elapsedMs = Math.ceil(performance.now() - startedAt);
  if (operation === 'offer' && elapsedMs >= offerTimeoutMs)
    return NextResponse.json(
      { error: 'Connector signaling timed out', classification: 'offer_timeout' },
      { status: 504 },
    );
  const upstream = resolveAllowlistedUpstreamBase({
    label: 'connector signaling',
    envValues: [process.env.SIGNALING_INTERNAL_BASE_URL],
    defaultBase: 'http://signaling:5000',
    allowedHosts: ['signaling'],
    allowedPorts: [5000],
    allowedProtocols: ['http:', 'https:'],
    allowedPathPrefixes: [''],
  });
  const upstreamSignal = AbortSignal.any([
    req.signal,
    AbortSignal.timeout(operation === 'offer' ? Math.min(10750, offerTimeoutMs + 750 - elapsedMs) : 3000),
  ]);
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
          ...(operation === 'offer'
            ? { sdp: body.sdp, meta: body.meta }
            : { action: body.action }),
        }),
        cache: 'no-store',
        redirect: 'error',
        signal: upstreamSignal,
      },
    );
    return proxyJsonResponse(response);
  } catch {
    if (req.signal.aborted)
      return NextResponse.json(
        { error: 'Connector signaling cancelled', classification: 'cancelled' },
        { status: 499 },
      );
    if (upstreamSignal.aborted)
      return NextResponse.json(
        { error: 'Connector signaling timed out', classification: 'offer_timeout' },
        { status: 504 },
      );
    return NextResponse.json(
      { error: 'Connector signaling unavailable', classification: 'signaling_unavailable' },
      { status: 502 },
    );
  }
}
