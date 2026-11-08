import { NextResponse, type NextRequest } from 'next/server';
import { HistoricalControlGrantSchema } from '@veyviz/contracts/dist/recording-historical-session';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { proxyJsonResponse, requireAccessToken } from '@/app/web-api/_shared';
import { resolveAllowlistedUpstreamBase } from '@/lib/server/upstream-policy';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, context: { params: Promise<{ operation: string }> }) {
  const blocked = await guardMutationRequest(req);
  if (blocked) return blocked;
  const token = await requireAccessToken(req);
  if (typeof token === 'object') return token;
  const { operation } = await context.params;
  if (!['offer', 'session', 'ice'].includes(operation)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (new URL(req.url).search) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const raw = await req.text();
  if (Buffer.byteLength(raw) > 131072) return NextResponse.json({ error: 'Request too large' }, { status: 413 });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); }
  catch { return NextResponse.json({ error: 'Invalid request' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['command', 'access', 'route', 'sdp'].includes(key)))
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  const parsed = HistoricalControlGrantSchema.safeParse(body.command);
  const access = body.access as Record<string, unknown> | undefined;
  if (!parsed.success || !access || typeof access !== 'object' || Array.isArray(access) ||
      Object.keys(access).some(key => !['ticket', 'expiresAt'].includes(key)) ||
      typeof access.ticket !== 'string' || !access.ticket || access.ticket.length > 16384 ||
      !Number.isSafeInteger(access.expiresAt) || access.expiresAt !== parsed.data.expiresAt ||
      !['direct', 'turn'].includes(String(body.route)) ||
      (operation === 'offer' ? !['open', 'renew'].includes(parsed.data.action) || typeof body.sdp !== 'string' || !body.sdp.startsWith('v=') || Buffer.byteLength(body.sdp) > 65536 : body.sdp !== undefined) ||
      operation === 'ice' && parsed.data.action === 'close' || operation === 'session' && parsed.data.action === 'open') return NextResponse.json({ error: 'Invalid historical operation' }, { status: 400 });
  const remaining = parsed.data.expiresAt - Date.now();
  if (remaining <= 0) return NextResponse.json({ error: 'Historical grant expired' }, { status: 403 });
  const upstream = resolveAllowlistedUpstreamBase({
    label: 'historical connector signaling', envValues: [process.env.SIGNALING_INTERNAL_BASE_URL],
    defaultBase: 'http://signaling:5000', allowedHosts: ['signaling'], allowedPorts: [5000],
    allowedProtocols: ['http:', 'https:'], allowedPathPrefixes: [''],
  });
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(Math.min(remaining, operation === 'offer' ? 15_000 : operation === 'ice' ? 8000 : 12_000))]);
  try {
    return proxyJsonResponse(await fetch(`${upstream}/signaling/historical/${operation}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ command: body.command, access: body.access, route: body.route, ...(operation === 'offer' ? { sdp: body.sdp } : {}) }),
      cache: 'no-store', redirect: 'error', signal,
    }));
  } catch {
    const classification = req.signal.aborted ? 'cancelled' : signal.aborted ? 'historical_offer_timeout' : 'historical_transport_unavailable';
    return NextResponse.json({ error: 'Historical transport unavailable', classification }, { status: req.signal.aborted ? 499 : signal.aborted ? 504 : 502 });
  }
}
