import { createSdDemandNotifier } from './sd-demand-notifier.js';
import { timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { LiveControlIdentity, LiveLeaseKind } from './live-control-types.js';
import type { LiveControlService } from './live-control-service.js';
import type { MediaReadinessService } from './media-readiness.js';
import type { PublisherControlService } from './publisher-control.js';
import type { LiveProjectionService } from './live-projection.js';

type Handler = (req: Request) => Promise<unknown>;

export function createLiveControlRouter(
  service: LiveControlService,
  internalToken: string,
  mediaReadiness?: MediaReadinessService,
  publisherControl?: PublisherControlService,
  liveProjection?: LiveProjectionService,
): Router {
  const router = Router();
  const notifyDemand = createSdDemandNotifier(internalToken);
  router.use((req, res, next) => {
    const provided = String(req.header('x-internal-token') || '');
    if (!safeEqual(provided, internalToken)) {
      res.status(401).json({
        error: 'internal token required',
        code: 'internal_token_required',
      });
      return;
    }
    next();
  });

  route(router, 'post', '/hd/leases', async (req) => service.createHd(body(req), identity(req)));
  route(router, 'patch', '/hd/leases/:leaseId', async (req) =>
    service.renewHd(req.params.leaseId, body(req), identity(req)),
  );
  route(router, 'delete', '/hd/leases/:leaseId', async (req) =>
    service.releaseHd(req.params.leaseId, body(req), identity(req)),
  );
  route(router, 'post', '/hd/legacy', async (req) => service.legacyHd(body(req), identity(req)));
  route(router, 'post', '/hd/status', async (req) => {
    const input = body(req);
    return service.hdStatus(
      String(input.tenantId || ''),
      String(input.agentId || ''),
      String(input.cameraId || ''),
    );
  });
  route(router, 'post', '/hd/demand', async (req) => {
    const input = body(req);
    return {
      paths: await service.demandSourcePaths(
        'hd',
        Array.isArray(input.entries) ? (input.entries as Array<Record<string, unknown>>) : [],
      ),
    };
  });

  const viewerResponse = (result: Awaited<ReturnType<LiveControlService['createSd']>>) => {
    const { playback: _playback, ...lease } = result;
    return { ...lease, renewAfterMs: 10_000 };
  };
  route(router, 'post', '/sd-viewer/leases', async (req) => {
    const result = await service.createSd(body(req), identity(req), 'sd_viewer');
    await notifyDemand();
    return viewerResponse(result);
  });
  route(router, 'patch', '/sd-viewer/leases/:leaseId', async (req) => {
    const result = await service.renewSd(req.params.leaseId, body(req), identity(req), 'sd_viewer');
    await notifyDemand();
    return viewerResponse(result);
  });
  route(router, 'delete', '/sd-viewer/leases/:leaseId', async (req) => {
    const result = await service.releaseSd(
      req.params.leaseId,
      body(req),
      identity(req),
      'sd_viewer',
    );
    await notifyDemand();
    return viewerResponse(result);
  });

  route(router, 'post', '/sd-h264/leases', async (req) => {
    const lease = await service.createSd(body(req), identity(req));
    await notifyDemand();
    return lease;
  });
  route(router, 'patch', '/sd-h264/leases/:leaseId', async (req) =>
    service.renewSd(req.params.leaseId, body(req), identity(req)),
  );
  route(router, 'delete', '/sd-h264/leases/:leaseId', async (req) => {
    const result = await service.releaseSd(req.params.leaseId, body(req), identity(req));
    await notifyDemand();
    return result;
  });
  route(router, 'post', '/sd-h264/demand', async (req) => {
    const input = body(req);
    return {
      paths: await service.demandSourcePaths(
        'sd_h264',
        Array.isArray(input.entries) ? (input.entries as Array<Record<string, unknown>>) : [],
      ),
    };
  });

  route(router, 'post', '/lease-context', async (req) => {
    const input = body(req);
    const kind: LiveLeaseKind =
      input.kind === 'sd_viewer' ? 'sd_viewer' : input.kind === 'sd_h264' ? 'sd_h264' : 'hd';
    return service.leaseContext(
      kind,
      String(input.tenantId || ''),
      String(input.leaseId || ''),
      String(input.ownerSubject || ''),
    );
  });

  route(router, 'post', '/transcoder/claims', async (req) =>
    service.claimTranscoderTargets(body(req)),
  );
  route(router, 'post', '/transcoder/claims/assert', async (req) =>
    service.assertTranscoderTargetClaim(body(req)),
  );
  route(router, 'post', '/transcoder/claims/release', async (req) =>
    service.releaseTranscoderTargets(body(req)),
  );

  route(router, 'post', '/readiness', async (req) => {
    if (!mediaReadiness) {
      throw new Error('media readiness owner unavailable');
    }
    return mediaReadiness.readiness(body(req).paths);
  });

  route(router, 'post', '/projection', async (req) => {
    if (!liveProjection) throw new Error('live projection owner unavailable');
    const input = body(req);
    const ownerIdentity =
      input.identity && typeof input.identity === 'object' && !Array.isArray(input.identity)
        ? input.identity
        : {};
    return liveProjection.project(ownerIdentity as unknown as LiveControlIdentity, input.inventory);
  });

  route(router, 'post', '/publisher/tickets', async (req) => {
    if (!publisherControl) throw new Error('publisher control owner unavailable');
    return publisherControl.issueTickets(body(req));
  });
  route(router, 'post', '/publisher/kick', async (req) => {
    if (!publisherControl) throw new Error('publisher control owner unavailable');
    return publisherControl.kickPublishers(body(req));
  });

  return router;
}

function route(
  router: Router,
  method: 'post' | 'patch' | 'delete',
  path: string,
  handler: Handler,
) {
  router[method](path, async (req, res) => {
    try {
      res.status(200).json({ data: await handler(req) });
    } catch (error) {
      writeError(res, error);
    }
  });
}

function identity(req: Request): LiveControlIdentity {
  const input = body(req);
  return {
    tenantId: String(input.tenantId || ''),
    ownerSubject: String(input.ownerSubject || ''),
    principalType:
      input.principalType === 'client' || input.principalType === 'device'
        ? input.principalType
        : 'user',
  };
}

function body(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
}

function safeEqual(provided: string, expected: string) {
  if (!provided || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function writeError(res: Response, error: unknown) {
  if (
    error instanceof Error &&
    typeof (error as Error & { status?: unknown }).status === 'number' &&
    typeof (error as Error & { code?: unknown }).code === 'string'
  ) {
    const owned = error as Error & { status: number; code: string };
    res.status(owned.status).json({ error: owned.message, code: owned.code });
    return;
  }
  res.status(503).json({
    error: 'live control unavailable',
    code: 'live_control_unavailable',
  });
}
