import type { CameraStreamPolicyRecord, RuntimeConfigAuthorityStore } from './authority-store';
import type { RuntimeConfigController } from './controller';

const DEFAULT_HOLD_DOWN_MS = 600_000;
const SD_DEMAND_ACTOR_ID = 'runtime-config-controller.sd-demand';

/**
 * Aggregate live-viewer demand per camera, keyed `${tenantId}:${cameraRecordId}`.
 * A camera absent from the map has zero demand.
 *
 * TODO(sd-demand-port): no implementation exists yet, and that is deliberate —
 * this module is NOT wired into `startup.ts`. The only demand signal available
 * today is the signaling `sd_h264` lease, and a controller driven by it alone
 * would black-hole cold tiles and cut live viewers:
 *   - web plays raw SD WHEP by default and leases only on the `sd_h264`
 *     fallback (`apps/web/components/live/sd-playback-surface.tsx`);
 *   - mobile leases only when `variant === 'sd_h264'`
 *     (`services/api-gateway/src/api/mobile/mobile-live.service.ts`);
 *   - mqtt-bridge `/ws/sd` JPEG viewers register nothing in signaling at all.
 * A correct aggregate is signaling viewer-sessions (`viewer-session-store.ts`,
 * fed by the gateway WHEP proxy's reader registration) + `sd_h264` leases + a
 * to-be-built `/ws/sd` viewer signal. Any enumeration endpoint must live on
 * signaling's internal-token-only router (`services/signaling/src/
 * live-control-http.ts:19-29`), keyed by the `(tenantId, agentId, cameraId)` it
 * already stores — never a gateway route group, never a cross-tenant join.
 * It must be a POLL: SD leases expire passively (`expiresAt` checks,
 * prune-on-next-create) and no event fires on expiry.
 */
export interface SdDemandSource {
  /**
   * CONTRACT AN IMPLEMENTER MUST NOT BREAK: throw on any failure. Never return
   * an empty map to mean "could not read". `runTick` fails open on a throw and
   * writes nothing, but it cannot tell a successful "nobody is watching
   * anywhere" — which is the normal 4am answer and must still turn SD off —
   * from a request that failed and was rendered as an empty result. A source
   * that swallows an outage into `new Map()` blacks out every `on_demand`
   * camera in the product one hold-down later, with `sd_demand_write_failed`
   * never logged because nothing failed.
   */
  readActiveDemand(): Promise<Map<string, number>>;
}

export interface SdDemandControllerOptions {
  holdDownMs?: number;
  now?: () => number;
}

/**
 * Decides when an `on_demand` camera's SD stream turns on and off. Every write
 * goes through the controller's `setCameraSdEnabled`, i.e. through the authority
 * store's single version-assignment site, so demand never races operator
 * `aiHdEnabled` toggles.
 */
export class SdDemandController {
  // ponytail: hold-down marks live in memory, so a restart re-arms the full
  // window for every idle camera — required, not incidental: the alternative
  // blanks recently-watched cameras on every controller deploy. Persist idle
  // marks only if this workload ever scales past its single replica
  // (guardrail workload-inventory row 23, runtime-config-controller).
  private readonly idleSince = new Map<string, number>();
  private readonly holdDownMs: number;
  private readonly now: () => number;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly authority: Pick<RuntimeConfigAuthorityStore, 'listSdOnDemandStreamPolicies'>,
    private readonly controller: Pick<RuntimeConfigController, 'setCameraSdEnabled'>,
    private readonly source: SdDemandSource,
    options: SdDemandControllerOptions = {},
  ) {
    this.holdDownMs = options.holdDownMs ?? DEFAULT_HOLD_DOWN_MS;
    this.now = options.now ?? Date.now;
  }

  /**
   * Serialized: a tick that starts while another is running joins the running
   * one instead of opening a second pass. Two concurrent passes share
   * `idleSince` and the authority, so a slow pass can finish a write derived
   * from a demand snapshot that a newer pass has already superseded — a camera
   * with a live viewer gets `sdEnabled: false` written on top of the fresher
   * read, blacking out the tile until the next poll.
   */
  async tick(): Promise<void> {
    // ponytail: coalesce, do not queue. This is a poll, so a dropped tick costs
    // one interval of latency, whereas queuing lets a backlog grow without
    // bound when a pass runs longer than the interval.
    if (this.inFlight) return this.inFlight;
    const run = this.runTick().finally(() => {
      this.inFlight = null;
    });
    this.inFlight = run;
    return run;
  }

  private async runTick(): Promise<void> {
    let demand: Map<string, number>;
    try {
      demand = await this.source.readActiveDemand();
    } catch (error) {
      // Fail open. Unknown demand is not zero demand: reading a signaling
      // outage as "no viewers anywhere" would kill SD fleet-wide ten minutes
      // into the incident. Drop every armed hold-down so recovery serves a
      // fresh window, and write nothing.
      this.idleSince.clear();
      logWarning('sd_demand_source_unavailable', error);
      return;
    }

    const observed = new Set<string>();
    for (const record of await this.authority.listSdOnDemandStreamPolicies()) {
      const key = `${record.tenantId}:${record.cameraRecordId}`;
      observed.add(key);
      await this.evaluate(record, key, demand.get(key) ?? 0);
    }

    // A camera that left `on_demand` (or the fleet) must not keep a stale idle
    // mark that would blank it the instant it comes back.
    for (const key of [...this.idleSince.keys()]) {
      if (!observed.has(key)) this.idleSince.delete(key);
    }
  }

  private async evaluate(
    record: CameraStreamPolicyRecord,
    key: string,
    demand: number,
  ): Promise<void> {
    if (demand > 0) {
      this.idleSince.delete(key);
      if (record.sdEnabled === false) await this.publish(record, true);
      return;
    }
    if (record.sdEnabled !== true) {
      this.idleSince.delete(key);
      return;
    }
    const armedAt = this.idleSince.get(key);
    if (armedAt === undefined) {
      this.idleSince.set(key, this.now());
      return;
    }
    if (this.now() - armedAt < this.holdDownMs) return;
    // Keep the mark armed if the write fails: the hold-down has already
    // elapsed, so the next tick retries immediately.
    if (await this.publish(record, false)) this.idleSince.delete(key);
  }

  private async publish(record: CameraStreamPolicyRecord, sdEnabled: boolean): Promise<boolean> {
    try {
      // The store no-ops (no version bump, no outbox row) when the camera is not
      // `on_demand` or already holds this value, so a losing race costs nothing.
      await this.controller.setCameraSdEnabled({
        tenantId: record.tenantId,
        cameraId: record.cameraRecordId,
        sdEnabled,
        actorId: SD_DEMAND_ACTOR_ID,
      });
      return true;
    } catch (error) {
      // One camera racing a delete or a mode change must not abort the fleet.
      logWarning('sd_demand_write_failed', error, {
        tenantId: record.tenantId,
        cameraRecordId: record.cameraRecordId,
        sdEnabled,
      });
      return false;
    }
  }
}

function logWarning(event: string, error: unknown, context: Record<string, unknown> = {}): void {
  console.warn(
    JSON.stringify({
      event,
      ...context,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
}
