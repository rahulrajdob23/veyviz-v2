import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { isTenantSuspended } from '@/lib/auth/tenant-suspension';
import { buildIceServers } from '@/lib/live/ice-servers';
import { createTurnCredentials, readSecretValue } from '@/lib/live/turn-credentials';
import { readViewerDeliveryPolicy } from '@veyviz/shared/dist/domain/viewer-delivery-policy';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Authenticated endpoint to serve ICE configuration only.
 *
 * Media stream authorization is handled by short-lived stream tokens
 * and the /web-api/live/whep proxy. Static MediaMTX reader credentials
 * are not returned to browser clients.
 */
export async function GET(req: NextRequest) {
  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }

  // Pack 06 WI-1. This route mints TURN credentials HERE rather than proxying to the api-gateway,
  // so the gateway's suspension check is not downstream of it and a suspended customer kept a
  // working media path. Every other web route reaches the gateway and is refused there.
  if (await isTenantSuspended(auth.accessToken)) {
    return NextResponse.json(
      { error: 'This workspace is suspended.', code: 'tenant_suspended' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const turnExternalIp = process.env.TURN_EXTERNAL_IP ?? process.env.APP_HOST;
  let deliveryPolicy;
  try { deliveryPolicy = readViewerDeliveryPolicy(process.env.LIVE_VIEWER_DELIVERY_POLICY); }
  catch { return NextResponse.json({ error: 'Viewer delivery policy unavailable' }, { status: 503 }); }
  const turnStaticAuthSecret = readSecretValue(
    'TURN_STATIC_AUTH_SECRET_FILE',
    'TURN_STATIC_AUTH_SECRET',
  );
  const fallbackTurnUser = process.env.TURN_USER;
  const fallbackTurnPass = process.env.TURN_PASS;

  if ((!turnStaticAuthSecret && (!fallbackTurnUser || !fallbackTurnPass)) || !turnExternalIp) {
    return new NextResponse('Server misconfiguration: TURN credentials not set', { status: 500 });
  }
  const turnCredentials = turnStaticAuthSecret
    ? createTurnCredentials(turnStaticAuthSecret, auth.subject)
    : { username: fallbackTurnUser ?? '', credential: fallbackTurnPass ?? '', expiresAt: null };

  const iceServers = buildIceServers({
    turnExternalIp,
    username: turnCredentials.username,
    credential: turnCredentials.credential,
  });

  return NextResponse.json(
    {
      iceServers,
      deliveryPolicy,
      turnCredentialExpiresAt: turnCredentials.expiresAt,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    },
  );
}
