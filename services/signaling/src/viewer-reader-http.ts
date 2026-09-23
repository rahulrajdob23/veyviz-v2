import { createSdDemandNotifier } from './sd-demand-notifier.js';
import { timingSafeEqual } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { ViewerReaderAuthority } from './viewer-reader-authority.js';
import type { ViewerSecurityEventConsumer } from './viewer-security-event-stream.js';

export function createViewerReaderRouter(
  authority: ViewerReaderAuthority,
  internalToken: string,
  notifyDemand: () => Promise<void> = createSdDemandNotifier(internalToken),
): Router {
  const router = Router();
  router.use((req, res, next) => {
    const provided = String(req.header('x-internal-token') || '');
    if (!safeEqual(provided, internalToken)) {
      res.status(401).json({ error: 'internal token required', code: 'internal_token_required' });
      return;
    }
    next();
  });

  router.post('/readers/register', async (req, res) => {
    await handle(res, async () => {
      const result = await authority.register(body(req));
      await notifyDemand();
      return result;
    });
  });
  router.post('/viewer-sessions/expiry/drain', async (_req, res) => {
    await handle(res, () => authority.drainExpired());
  });
  router.patch('/readers/:readerId/renew', async (req, res) => {
    await handle(res, () => authority.renew({ ...body(req), readerId: req.params.readerId }));
  });
  router.delete('/readers/:readerId', async (req, res) => {
    await handle(res, async () => {
      const result = await authority.close({ ...body(req), readerId: req.params.readerId });
      await notifyDemand();
      return result;
    });
  });
  router.post('/viewer-sessions/reconcile', async (_req, res) => {
    await handle(res, () => authority.reconcile());
  });
  return router;
}

export function createViewerSecurityDrainRouter(
  eventConsumer: ViewerSecurityEventConsumer,
  internalToken: string,
): Router {
  const router = Router();
  router.use((req, res, next) => {
    const provided = String(req.header('x-internal-service-token') || '');
    if (!safeEqual(provided, internalToken)) {
      res.status(401).json({ error: 'internal token required', code: 'internal_token_required' });
      return;
    }
    next();
  });
  router.post('/security-events/drain', async (_req, res) => {
    await handle(res, () => eventConsumer.drain());
  });
  return router;
}

async function handle(res: Response, handler: () => Promise<unknown>) {
  try {
    res
      .status(200)
      .set('Cache-Control', 'no-store')
      .json({ data: await handler() });
  } catch (error) {
    const owned = error as Error & { status?: unknown; code?: unknown };
    if (typeof owned.status === 'number' && typeof owned.code === 'string') {
      if (owned.status === 429) {
        res.set('Retry-After', '5');
      }
      res
        .status(owned.status)
        .set('Cache-Control', 'no-store')
        .json({
          error: owned.message,
          code: owned.code,
          ...(owned.status === 429 ? { retryAfterSec: 5 } : {}),
        });
      return;
    }
    res.status(503).set('Cache-Control', 'no-store').json({
      error: 'viewer reader authority unavailable',
      code: 'viewer_reader_authority_unavailable',
    });
  }
}

function body(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Record<string, unknown>)
    : {};
}

function safeEqual(provided: string, expected: string) {
  if (!provided || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}
