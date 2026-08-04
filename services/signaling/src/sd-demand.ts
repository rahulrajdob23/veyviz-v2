import { timingSafeEqual } from 'node:crypto';
import { Router, type Response } from 'express';
import type { LiveControlStore } from './live-control-types.js';
import type { ViewerSessionStore } from './viewer-session-types.js';

/**
 * "Is anyone watching this camera?", answered as a poll.
 *
 * The runtime-config-controller turns an `on_demand` camera's SD stream off
 * when nobody is watching it. It asks here. THE ONLY DANGEROUS ANSWER IS A
 * WRONG ZERO: a camera wrongly turned off is a customer ringing you about a
 * dark tile, while a camera wrongly left on costs pennies. So every read below
 * either produces a complete count or throws — never a partial one, and never
 * a zero it cannot stand behind.
 *
 * Three independent signals, because no one of them sees every viewer:
 *
 *  1. `viewer-session-store` — WHEP/RTSP readers registered by the gateway.
 *     This is the web Live wall's raw SD player and every mobile viewer.
 *  2. `live-control-store` sd_h264 leases — the compatibility transcode. Web
 *     takes one only on the `sd_h264` fallback, mobile only when it asks for
 *     that variant, so this covers a minority of viewers and covers nothing on
 *     its own.
 *  3. mqtt-bridge `/ws/sd` fallback-demand sessions — the JPEG preview canvas
 *     (`apps/web/components/SDPreviewCanvas.tsx`). These register nothing in
 *     signaling; they are written to the SHARED Redis by mqtt-bridge's
 *     `RedisFallbackDemandStore` (`services/mqtt-bridge/src/topic-routing.ts`),
 *     which is the same Redis this service already holds a client for. Reading
 *     it here needs no new egress and no NetworkPolicy change.
 *
 * Counting all three and summing is deliberate. A viewer that appears in two
 * signals is double counted; that only ever inflates demand, which is the safe
 * direction. Under-counting is what puts a camera dark.
 */

export interface SdDemandEntry {
  tenantId: string;
  agentId: string;
  cameraId: string;
}

export interface SdDemandCount extends SdDemandEntry {
  /** viewers + sdH264Leases + fallbackClients. Zero means every signal agreed. */
  demand: number;
  viewers: number;
  sdH264Leases: number;
  fallbackClients: number;
}

/** The one Redis command this needs. Narrow so tests do not carry ioredis. */
export interface SdDemandRedisClient {
  scard(key: string): Promise<number>;
}

export interface SdDemandAggregatorOptions {
  /**
   * mqtt-bridge's `MQTT_BRIDGE_FALLBACK_DEMAND_KEY_PREFIX`. Same env var name
   * on purpose: a customised prefix on one side and not the other would make
   * every `/ws/sd` viewer invisible, which is exactly the wrong-zero this file
   * exists to prevent.
   */
  fallbackDemandKeyPrefix?: string;
  viewerSessionPageSize?: number;
  viewerSessionMaxPages?: number;
  now?: () => number;
}

const DEFAULT_FALLBACK_DEMAND_KEY_PREFIX = 'mqtt-bridge:sd-fallback-demand';
const DEFAULT_VIEWER_SESSION_PAGE_SIZE = 500;
const DEFAULT_VIEWER_SESSION_MAX_PAGES = 200;

class SdDemandError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class SdDemandAggregator {
  private readonly sessions: Required<Pick<ViewerSessionStore, 'listPage'>>;
  private readonly leases: Pick<LiveControlStore, 'listCameraLeaseIds'>;
  private readonly redis: SdDemandRedisClient;
  private readonly fallbackDemandKeyPrefix: string;
  private readonly viewerSessionPageSize: number;
  private readonly viewerSessionMaxPages: number;
  private readonly now: () => number;

  constructor(
    sessions: Required<Pick<ViewerSessionStore, 'listPage'>>,
    leases: Pick<LiveControlStore, 'listCameraLeaseIds'>,
    redis: SdDemandRedisClient,
    options: SdDemandAggregatorOptions = {},
  ) {
    this.sessions = sessions;
    this.leases = leases;
    this.redis = redis;
    this.fallbackDemandKeyPrefix =
      options.fallbackDemandKeyPrefix?.trim() || DEFAULT_FALLBACK_DEMAND_KEY_PREFIX;
    this.viewerSessionPageSize = options.viewerSessionPageSize ?? DEFAULT_VIEWER_SESSION_PAGE_SIZE;
    this.viewerSessionMaxPages = options.viewerSessionMaxPages ?? DEFAULT_VIEWER_SESSION_MAX_PAGES;
    this.now = options.now ?? Date.now;
  }

  async read(input: unknown): Promise<{ entries: SdDemandCount[] }> {
    const entries = parseEntries(input);
    // Per tenant, not fleet-wide: the viewer index is tenant-keyed, so this
    // never joins across tenants and never enumerates a tenant the caller did
    // not ask about.
    const viewersByTenant = new Map<string, Map<string, number>>();
    for (const tenantId of new Set(entries.map((entry) => entry.tenantId))) {
      viewersByTenant.set(tenantId, await this.readTenantViewers(tenantId));
    }

    const counts: SdDemandCount[] = [];
    for (const entry of entries) {
      const cameraKey = viewerKey(entry.tenantId, entry.agentId, entry.cameraId);
      const viewers = viewersByTenant.get(entry.tenantId)?.get(cameraKey) ?? 0;
      const sdH264Leases = (
        await this.leases.listCameraLeaseIds(
          'sd_h264',
          entry.tenantId,
          entry.agentId,
          entry.cameraId,
          this.now(),
        )
      ).length;
      const fallbackClients = await this.redis.scard(this.fallbackDemandGroupKey(entry));
      counts.push({
        ...entry,
        viewers,
        sdH264Leases,
        fallbackClients,
        demand: viewers + sdH264Leases + fallbackClients,
      });
    }
    return { entries: counts };
  }

  /**
   * SSCAN to exhaustion, not `list()`. `list()` truncates at its limit and the
   * caller cannot tell a short answer from a complete one, so a busy tenant
   * would report cameras at zero that have viewers. Running out of pages
   * throws rather than returning what was collected, for the same reason.
   *
   * SSCAN may return a member twice across pages. That inflates a count, which
   * keeps a stream on; it can never produce a false zero.
   */
  private async readTenantViewers(tenantId: string): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    let cursor: string | undefined;
    for (let page = 0; page < this.viewerSessionMaxPages; page += 1) {
      const result = await this.sessions.listPage(
        { kind: 'tenant', tenantId },
        cursor,
        this.viewerSessionPageSize,
      );
      for (const record of result.records) {
        // Every variant counts, not just SD. Somebody watching this camera at
        // all is somebody watching this camera; deciding that an HD viewer does
        // not need SD is a judgement this poll has no business making, and
        // getting it wrong blanks a live tile.
        const key = viewerKey(record.tenantId, record.agentId, record.cameraId);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      cursor = result.cursor;
      if (!cursor) return counts;
    }
    throw new SdDemandError(
      503,
      'viewer session scan did not complete',
      'sd_demand_viewer_scan_incomplete',
    );
  }

  /**
   * Mirrors `RedisFallbackDemandStore.groupKey`/`groupId` in
   * `services/mqtt-bridge/src/topic-routing.ts`. Duplicated rather than
   * imported because a service may not import another service's source; if
   * that key shape ever changes, this must change with it.
   *
   * SCARD, not a member-by-member liveness check. A member left behind by an
   * unclean disconnect over-counts, which keeps the stream on. Once the last
   * client goes the whole group key expires (mqtt-bridge sets a TTL of twice
   * the session TTL, refreshed by a renew timer while anyone is connected), so
   * an over-count cannot outlive the viewers by more than that TTL.
   */
  private fallbackDemandGroupKey(entry: SdDemandEntry): string {
    const groupId = [entry.tenantId, entry.agentId, entry.cameraId]
      .map((value) => encodeURIComponent(value))
      .join(':');
    return `${this.fallbackDemandKeyPrefix}:group:${groupId}`;
  }
}

export function createSdDemandRouter(
  aggregator: SdDemandAggregator,
  internalToken: string,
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

  router.post('/sd/demand', async (req, res) => {
    try {
      const body =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};
      res
        .status(200)
        .set('Cache-Control', 'no-store')
        .json({ data: await aggregator.read(body.entries) });
    } catch (error) {
      writeError(res, error);
    }
  });

  return router;
}

function parseEntries(input: unknown): SdDemandEntry[] {
  if (!Array.isArray(input)) {
    throw new SdDemandError(400, 'entries must be an array', 'sd_demand_entries_required');
  }
  return input.map((raw) => {
    const entry = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    return {
      tenantId: keyPart(entry.tenantId, 'tenantId'),
      agentId: keyPart(entry.agentId, 'agentId'),
      cameraId: keyPart(entry.cameraId, 'cameraId'),
    };
  });
}

function keyPart(value: unknown, field: string): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    throw new SdDemandError(400, `${field} is required`, `sd_demand_${field}_required`);
  }
  return normalized;
}

function viewerKey(tenantId: string, agentId: string, cameraId: string): string {
  return `${tenantId} ${agentId} ${cameraId}`;
}

function safeEqual(provided: string, expected: string) {
  if (!provided || !expected) return false;
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function writeError(res: Response, error: unknown) {
  const owned = error as Error & { status?: unknown; code?: unknown };
  if (typeof owned.status === 'number' && typeof owned.code === 'string') {
    res
      .status(owned.status)
      .set('Cache-Control', 'no-store')
      .json({ error: owned.message, code: owned.code });
    return;
  }
  // Never 200 with a partial answer. The caller reads any non-200 as "demand
  // unknown" and keeps every camera streaming.
  res
    .status(503)
    .set('Cache-Control', 'no-store')
    .json({ error: 'sd demand unavailable', code: 'sd_demand_unavailable' });
}
