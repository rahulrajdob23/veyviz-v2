import type { CameraStreamPolicyRecord, RuntimeConfigAuthorityStore } from './authority-store';
import type { RuntimeConfigController } from './controller';

const DEFAULT_HOLD_DOWN_MS = 600_000;
const SD_DEMAND_ACTOR_ID = 'runtime-config-controller.sd-demand';

/** The four fields a demand read needs. `cameraRecordId` is this service's own
 * key; `agentId`/`cameraId` are what signaling and the media paths use. */
export type SdDemandCamera = Pick<
  CameraStreamPolicyRecord,
  'tenantId' | 'cameraRecordId' | 'cameraId' | 'agentId'
>;

/**
 * Aggregate live-viewer demand per camera, keyed `${tenantId}:${cameraRecordId}`.
 *
 * The shipped implementation is `SignalingSdDemandSource`, which asks signaling
 * (`services/signaling/src/sd-demand.ts`) for the union of three viewer
 * signals: registered WHEP/RTSP viewer sessions, `sd_h264` transcode leases,
 * and the mqtt-bridge `/ws/sd` JPEG preview sessions. No single one of those
 * sees every viewer, and a controller driven by one alone would cut live
 * viewers off.
 *
 * It is a POLL by necessity: viewer leases and `/ws/sd` sessions expire
 * passively in Redis and fire no event when they do.
 */
export interface SdDemandSource {
  /**
   * CONTRACT AN IMPLEMENTER MUST NOT BREAK: throw on any failure, and answer
   * for every camera asked about. Never return an empty map, or a short one, to
   * mean "could not read". `runTick` fails open on a throw and writes nothing,
   * but it cannot tell a successful "nobody is watching anywhere" — which is
   * the normal 4am answer and must still turn SD off — from a request that
   * failed and was rendered as an empty result. A source that swallows an
   * outage into `new Map()` blacks out every `on_demand` camera in the product
   * one hold-down later, with `sd_demand_write_failed` never logged because
   * nothing failed.
   *
   * A camera absent from the returned map is treated as zero demand, which is
   * why a source must never omit one it was asked about.
   */
  readActiveDemand(cameras: readonly SdDemandCamera[]): Promise<Map<string, number>>;
}

export interface SdDemandControllerOptions {
  holdDownMs?: number;
  now?: () => number;
  /**
   * Empty or omitted means every tenant. A non-empty list restricts demand
   * control to those tenants; every other tenant keeps today's always-on SD
   * because it is never listed, never read and never written.
   */
  tenantIds?: readonly string[];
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
  private readonly tenantIds: ReadonlySet<string> | null;
  private inFlight: Promise<void> | null = null;

  constructor(
    private readonly authority: Pick<RuntimeConfigAuthorityStore, 'listSdOnDemandStreamPolicies'>,
    private readonly controller: Pick<RuntimeConfigController, 'setCameraSdEnabled'>,
    private readonly source: SdDemandSource,
    options: SdDemandControllerOptions = {},
  ) {
    this.holdDownMs = options.holdDownMs ?? DEFAULT_HOLD_DOWN_MS;
    this.now = options.now ?? Date.now;
    this.tenantIds = options.tenantIds?.length ? new Set(options.tenantIds) : null;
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
    const records = (await this.authority.listSdOnDemandStreamPolicies()).filter(
      (record) => !this.tenantIds || this.tenantIds.has(record.tenantId),
    );

    let demand: Map<string, number>;
    try {
      // Ask only about the cameras this controller may act on. That keeps the
      // read bounded by the on_demand fleet and stops signaling ever being
      // asked to enumerate a tenant across the whole platform.
      demand = await this.source.readActiveDemand(records);
    } catch (error) {
      // FAIL SAFE, and this is the rule the whole feature rests on: any
      // uncertainty resolves to KEEP STREAMING. A camera turned off wrongly is
      // a customer with a dark tile on the phone; a camera left on wrongly
      // costs pennies. Unknown demand is not zero demand — reading a signaling
      // outage as "no viewers anywhere" would kill SD fleet-wide one hold-down
      // into the incident. Drop every armed hold-down so recovery serves a
      // fresh window, and write nothing.
      this.idleSince.clear();
      logWarning('sd_demand_source_unavailable', error);
      return;
    }

    const observed = new Set<string>();
    for (const record of records) {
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
