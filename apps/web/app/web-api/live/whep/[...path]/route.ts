import { NextResponse, type NextRequest } from 'next/server';
import { requireRequestAuth } from '@/lib/auth/request-auth';
import { guardMutationRequest } from '@/app/web-api/request-guards';
import { resolveMediaMtxWhepBase } from '@/lib/server/upstream-policy';
import { extractStreamVariant, issueWhepReadTicket } from '@/app/web-api/live/_whep-read-ticket';
import {
  extractTenantAgentCamera,
  forwardWhepRequest,
  forwardBrowserWhepCleanup,
  verifyWhepStreamToken,
  whepOptionsResponse,
  whepPathParts,
  type WhepRouteContext,
} from '@/app/web-api/live/_whep-proxy';

const MEDIA_MTX_WHEP_BASE = resolveMediaMtxWhepBase();
const PROXY_BASE_PATH = '/web-api/live/whep';

/**
 * Browser WHEP proxy: a signed-in operator streams a camera their session already covers.
 * The machine equivalent, which authorizes service and device principals instead, lives at
 * `live/client/whep` — the stream variants it allows differ, so the two stay separate.
 */
async function proxy(req: NextRequest, ctx: WhepRouteContext): Promise<NextResponse> {
  const blocked = await guardMutationRequest(req);
  if (blocked) {
    return blocked;
  }

  const auth = await requireRequestAuth(req);
  if (auth instanceof NextResponse) {
    return auth;
  }
  if (!auth.subject || !auth.tenant) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const claims = verifyWhepStreamToken(req);
  if (claims instanceof NextResponse) {
    return claims;
  }
  if (claims.sub !== auth.subject || claims.tenant !== auth.tenant) {
    return NextResponse.json({ error: 'Stream token mismatch' }, { status: 403 });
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
  if (target.tenantId !== auth.tenant || target.tenantId !== claims.tenant) {
    return NextResponse.json(
      { error: 'Stream token does not match requested tenant' },
      { status: 403 },
    );
  }
  if (target.agentId !== claims.agentId || target.cameraId !== claims.cameraId) {
    return NextResponse.json(
      { error: 'Stream token does not match requested camera' },
      { status: 403 },
    );
  }

  const variant = extractStreamVariant(parts);
  if (!variant) {
    return NextResponse.json(
      { error: 'Path must include a supported stream variant' },
      { status: 400 },
    );
  }

  if (req.method === 'DELETE') {
    return forwardBrowserWhepCleanup({
      req, parts, subject: auth.subject,
      mediaMtxWhepBase: MEDIA_MTX_WHEP_BASE, proxyBasePath: PROXY_BASE_PATH,
    });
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
    cleanupSubject: auth.subject,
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
