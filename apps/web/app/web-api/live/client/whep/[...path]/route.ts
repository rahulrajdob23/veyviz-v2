import { NextResponse, type NextRequest } from 'next/server';
import { authorizeLiveClientRequest } from '@/lib/auth/live-client-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveMediaMtxWhepBase } from '@/lib/server/upstream-policy';
import {
  extractStreamVariant,
  issueWhepReadTicket,
  MACHINE_WHEP_STREAM_VARIANTS,
} from '@/app/web-api/live/_whep-read-ticket';
import {
  extractTenantAgentCamera,
  forwardWhepRequest,
  verifyWhepStreamToken,
  whepOptionsResponse,
  whepPathParts,
  type WhepRouteContext,
} from '@/app/web-api/live/_whep-proxy';

const MEDIA_MTX_WHEP_BASE = resolveMediaMtxWhepBase();
const PROXY_BASE_PATH = '/web-api/live/client/whep';

/**
 * Machine WHEP proxy for registered service and device clients. Unlike the browser route it
 * resolves the camera from the path before authorizing, because `authorizeLiveClientRequest`
 * checks the client's grant against that specific camera.
 */
async function proxy(req: NextRequest, ctx: WhepRouteContext): Promise<NextResponse> {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const claims = verifyWhepStreamToken(req);
  if (claims instanceof NextResponse) {
    return claims;
  }

  const parts = await whepPathParts(ctx);
  if (!parts.length) {
    return NextResponse.json({ error: 'Missing stream path' }, { status: 404 });
  }
  const target = extractTenantAgentCamera(parts);
  if (!target) {
    return NextResponse.json(
      { error: 'Path must include tenants/{tenantId}/agents/{agentId}/{cameraId}' },
      { status: 400 },
    );
  }
  if (target.agentId !== claims.agentId || target.cameraId !== claims.cameraId) {
    return NextResponse.json(
      { error: 'Stream token does not match requested camera' },
      { status: 403 },
    );
  }

  const auth = await authorizeLiveClientRequest(req, target);
  if (auth instanceof NextResponse) {
    return auth;
  }
  if (target.tenantId !== auth.tenant || target.tenantId !== claims.tenant) {
    return NextResponse.json(
      { error: 'Stream token does not match requested tenant' },
      { status: 403 },
    );
  }
  if (claims.sub !== auth.subject || claims.tenant !== auth.tenant) {
    return NextResponse.json({ error: 'Stream token mismatch' }, { status: 403 });
  }

  const variant = extractStreamVariant(parts, MACHINE_WHEP_STREAM_VARIANTS);
  if (!variant) {
    return NextResponse.json(
      { error: 'Path must include a supported stream variant' },
      { status: 400 },
    );
  }
  if (variant === 'hd_ai' && auth.principalType === 'user') {
    return NextResponse.json(
      { error: 'Machine HD stream requires a service or device principal' },
      { status: 403 },
    );
  }

  const ticket = await issueWhepReadTicket(req, auth.accessToken, target, variant);
  if (ticket instanceof NextResponse) {
    return ticket;
  }

  return forwardWhepRequest({
    req,
    parts,
    mediaMtxWhepBase: MEDIA_MTX_WHEP_BASE,
    ticketToken: ticket.token,
    proxyBasePath: PROXY_BASE_PATH,
  });
}

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, ctx: WhepRouteContext) {
  return proxy(req, ctx);
}

export async function PATCH(req: NextRequest, ctx: WhepRouteContext) {
  return proxy(req, ctx);
}

export async function DELETE(req: NextRequest, ctx: WhepRouteContext) {
  return proxy(req, ctx);
}

export async function OPTIONS() {
  return whepOptionsResponse();
}
