import { readFileSync } from 'node:fs';
import type { SdDemandCamera, SdDemandSource, SdDemandCount } from './sd-demand-controller';

/**
 * The real implementation of `SdDemandSource`: one POST to signaling's
 * internal-token router per tick, asking "who is watching each of these
 * cameras". Signaling combines three viewer signals and answers per camera —
 * see `services/signaling/src/sd-demand.ts` for what those are and why one of
 * them alone is not enough.
 *
 * A poll, not a subscription: viewer leases and `/ws/sd` sessions expire
 * passively in Redis and fire no event when they do.
 *
 * EVERY failure path here throws, per the `SdDemandSource` contract. An empty
 * map means "asked, answered, nobody is watching anywhere" — the normal 4am
 * answer, which must still turn SD off. Anything else at all — a timeout, a
 * 503, a body we cannot parse, a camera missing from the answer — is "we do not
 * know", and the controller keeps every stream running on a throw.
 */

export interface SignalingSdDemandSourceOptions {
  baseUrl?: string;
  allowedBaseUrls?: readonly string[];
  internalToken: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_SIGNALING_BASE = 'http://signaling:5000';

export class SignalingSdDemandSource implements SdDemandSource {
  private readonly baseUrl: string;
  private readonly internalToken: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: SignalingSdDemandSourceOptions) {
    // Same env shape and same allowlist discipline the API Gateway already uses
    // for this service (`api-gateway/src/api/live/live-control.client.ts`), so
    // one deployment value configures both callers.
    this.baseUrl = normalizeSignalingBase(options.baseUrl, options.allowedBaseUrls);
    this.internalToken = options.internalToken.trim();
    if (!this.internalToken) throw new Error('signaling_internal_token_required');
    this.fetchFn = options.fetch ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  static createFromEnv(env: NodeJS.ProcessEnv = process.env): SignalingSdDemandSource {
    return new SignalingSdDemandSource({
      baseUrl: env.SIGNALING_INTERNAL_BASE_URL,
      allowedBaseUrls: env.SIGNALING_INTERNAL_ALLOWED_BASE_URLS?.split(',')
        .map((value) => value.trim())
        .filter(Boolean),
      internalToken: resolveSecretFromEnv(
        env,
        'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN',
        'SIGNALING_LIVE_CONTROL_INTERNAL_SERVICE_TOKEN_FILE',
      ),
      timeoutMs: Number(env.RUNTIME_CONFIG_SD_DEMAND_TIMEOUT_MS) || undefined,
    });
  }

  async readActiveDemand(cameras: readonly SdDemandCamera[]): Promise<Map<string, SdDemandCount>> {
    const demand = new Map<string, SdDemandCount>();
    if (!cameras.length) return demand;

    const response = await this.fetchFn(`${this.baseUrl}/internal/live-control/sd/demand`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-token': this.internalToken,
      },
      body: JSON.stringify({
        entries: cameras.map((camera) => ({
          tenantId: camera.tenantId,
          agentId: camera.agentId,
          cameraId: camera.cameraId,
        })),
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`sd_demand_read_rejected_${response.status}`);
    }
    const body = (await response.json()) as {
      data?: { entries?: Array<Record<string, unknown>> };
    };
    const entries = body?.data?.entries;
    if (!Array.isArray(entries)) throw new Error('sd_demand_read_malformed');

    const requested = new Set(
      cameras.map((camera) => answerKey(camera.tenantId, camera.agentId, camera.cameraId)),
    );
    const answered = new Map<string, SdDemandCount>();
    for (const entry of entries) {
      // `Number()` was the hole here: it turns null, false, '' and [] into 0, so
      // a schema change or a corrupted row arrived as a confident "nobody is
      // watching" and stopped the camera. Only a real, non-negative, whole
      // number is a count; anything else fails the tick and every stream stays
      // up.
      if (
        typeof entry.demand !== 'number' ||
        !Number.isSafeInteger(entry.demand) ||
        entry.demand < 0
      ) {
        throw new Error('sd_demand_read_malformed');
      }
      const key = answerKey(
        exactId(entry.tenantId),
        exactId(entry.agentId),
        exactId(entry.cameraId),
      );
      // An answer about a camera we did not ask about means the two sides
      // disagree about what was asked, so nothing in this body can be trusted.
      if (!requested.has(key)) throw new Error('sd_demand_read_unexpected_camera');
      if (answered.has(key)) throw new Error('sd_demand_read_duplicate_camera');
      if (
        entry.cloudDemand !== undefined &&
        (typeof entry.cloudDemand !== 'number' ||
          !Number.isSafeInteger(entry.cloudDemand) ||
          entry.cloudDemand < 0 ||
          entry.cloudDemand > entry.demand)
      )
        throw new Error('sd_demand_read_malformed');
      answered.set(
        key,
        typeof entry.cloudDemand === 'number'
          ? { demand: entry.demand, cloudDemand: entry.cloudDemand }
          : entry.demand,
      );
    }

    for (const camera of cameras) {
      const count = answered.get(answerKey(camera.tenantId, camera.agentId, camera.cameraId));
      // A camera we asked about and did not get back is NOT zero demand. Reading
      // a short answer as "nobody is watching" is the one mistake that takes a
      // customer's camera dark, so a short answer fails the whole tick instead.
      // Together with the duplicate check above this is what proves exactly one
      // answer per requested camera.
      if (count === undefined) throw new Error('sd_demand_read_incomplete');
      demand.set(`${camera.tenantId}:${camera.cameraRecordId}`, count);
    }
    return demand;
  }
}

/**
 * NUL separator so no combination of ids can collide into one key. Written as an
 * escape rather than a literal control character: a literal one makes git treat
 * this whole file as binary, and every review of it becomes a diff nobody can
 * read.
 */
function answerKey(tenantId: string, agentId: string, cameraId: string): string {
  return `${tenantId}\u0000${agentId}\u0000${cameraId}`;
}

/**
 * Identity fields are compared, never coerced. `String(undefined)` is the string
 * 'undefined', so two entries with no ids at all would have matched each other
 * and one of them would have answered for a camera it knows nothing about.
 */
function exactId(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Error('sd_demand_read_malformed');
  return value;
}

function normalizeSignalingBase(value: string | undefined, allowed: readonly string[] | undefined) {
  const normalized = (value?.trim() || DEFAULT_SIGNALING_BASE).replace(/\/+$/, '');
  const allowlist = allowed?.length ? allowed : [DEFAULT_SIGNALING_BASE];
  if (!allowlist.map((entry) => entry.replace(/\/+$/, '')).includes(normalized)) {
    throw new Error('signaling_internal_base_not_allowlisted');
  }
  return normalized;
}

export function resolveSecretFromEnv(env: NodeJS.ProcessEnv, valueKey: string, fileKey: string) {
  const direct = env[valueKey]?.trim();
  if (direct) return direct;
  const path = env[fileKey]?.trim();
  return path ? readFileSync(path, 'utf8').trim() : '';
}
