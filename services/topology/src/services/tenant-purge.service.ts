import { SupervisionConfigurationHead, SupervisionConfigurationRevision } from '../models/supervision-configuration.model';
import { POLICY_LOCATION_HEAD, POLICY_LOCATION_REVISION } from '../models/policy-location.model';
import { CameraCalibrationAssignmentReadinessEntity } from '../models/camera-calibration-readiness.model';
import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { TaxonomyFenceEntity } from '../models/taxonomy-fence.model';
import { TENANT_PURGE_DELEGATED_MARKER, type TenantPurgeResult } from '@veyviz/contracts';
import type { Model } from 'mongoose';
import { AgentEntity } from '../models/agent.model';
import { AiSyncReportEntity } from '../models/ai-sync-report.model';
import { AiRuleCriteriaEntity } from '../models/ai-rule-criteria.model';
import { CameraEntity } from '../models/camera.model';
import { CameraCalibrationEntity } from '../models/camera-calibration.model';
import { CameraCalibrationFrameEntity } from '../models/camera-calibration-frame.model';
import {
  DrawingGeometryRevisionEntity,
  DrawingRuleRevisionEntity,
  MeasurementBindingRevisionEntity,
  MeasurementConfigProjectionOutboxEntity,
} from '../models/drawing-revisions.model';
import { SiteEntity } from '../models/site.model';
import { SiteOperatorFactConfigurationEntity } from '../models/site-operator-fact-configuration.model';
import { SyncCounterEntity } from '../models/sync-counter.model';
import { TopologySyncEventEntity } from '../models/topology-sync-event.model';
import { ZoneEntity } from '../models/zone.model';
import { measurementConfigCounterId } from './drawing-revisions.service';
import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';
import { GenericCameraScopeHeadEntity, GenericCameraScopeCommandEntity } from '../models/generic-camera-scope.model';
import { GenericCameraScopeCommandService } from './generic-camera-scope-command.service';
import { GenericCameraAuthorityClient } from './generic-camera-authority.client';
import { GenericCameraAuthorityPurgeStateV1Schema } from '@veyviz/contracts/dist/generic-camera-authority-v1';

/**
 * `topology.tenant.purge` — a tenant's whole site graph, its sync journal, and the runtime-config
 * store this service is the delegate for.
 *
 * THE TENANT-SCOPED LOCAL COLLECTIONS CARRY A PLAIN `tenantId` FIELD, verified against each model:
 * no realm, no slug variant, no primary-key encoding. They use `deleteMany({tenantId})`, sequential
 * and each independently idempotent — no transaction is needed for correctness. A re-drive after a
 * partial run finds nothing left in the collections already cleared and clears the rest, which is the
 * resume property `iam.tenant.purge` relies on and the contract's own header calls legitimate
 * (all-zero counts on a resume are evidence the handler looked, not proof it deleted).
 *
 * `sync_counters` IS THE EXCEPTION AND IT IS THE ONE THAT LOOKS FINE WHEN IT IS WRONG. The model has
 * no `tenantId` field at all — `sync-counter.model.ts` is `{_id, nextSeq, updatedAt}` — because the
 * tenant is encoded in the primary key, `tenant:<tenantId>:topology`
 * (`topology-sync-outbox.service.ts`). A `deleteMany({tenantId})` there matches nothing and reports a
 * truthful-looking `0`, which is exactly the shape a count can never expose: zero is a legitimate
 * answer on a re-drive. So it is filtered on `_id`, and the spec pins that a seeded counter is really
 * gone rather than merely reported.
 *
 * THE LAST THREE COLLECTIONS ARE NOT THIS SERVICE'S. `runtime-config` declares
 * `tenantPurgeDelegatedTo: 'topology'` in `libs/data-authority/src/database-authority.ts`, because
 * `services/runtime-config-controller` is a plain Kubernetes controller with no internal-RPC listener
 * and cannot be sent a purge command — the walk used to park at it forever, so no tenant deletion
 * could reach `DELETED`. Topology is the delegate because it already holds
 * `RUNTIME_CONFIG_INTERNAL_TOKEN`, is already admitted on the controller's port, already calls that
 * door, and is where every byte in those collections came from. The counts come back from the owner
 * and are relayed unedited; they are not restated here.
 *
 * A FAILURE ON THE DELEGATED HALF FAILS THE WHOLE STEP, deliberately. Reporting `ok` for the eight
 * local collections while the runtime-config store still holds the tenant would advance the purge
 * toward `DELETED` with a customer's camera and device identifiers still rendered into the live MQTT
 * ACL. Partial is not success.
 */
const PURGED_COLLECTIONS = [
  'agents',
  'cameras',
  'sites',
  'site_operator_fact_configurations',
  'zones',
  'cameraCalibrations',
  'aiRuleCriteria',
  'aiSyncReports',
  'topologySyncEvents',
  // pack-14 Phase B. All four carry a plain `tenantId`, so they take the same `deleteMany` as the
  // seven above. They are registered under `topology.tenant.purge` in the same change that creates
  // them (R4), and the contract-set gate refuses a reply that omits any of them.
  'drawingGeometryRevisions',
  'measurementBindingRevisions',
  'drawingRuleRevisions',
  'measurementConfigProjectionOutbox',
  'taxonomyFences',
  'cameraCalibrationAssignmentReadiness',
  'supervisionConfigurationHeads',
  'supervisionConfigurationRevisions',
  'cameraCalibrationFrames',
  'policyLocationHeads',
  'policyLocationRevisions',
  'generic_camera_scope_heads',
  'generic_camera_scope_commands',
] as const;

/** Filtered on `_id`, not on `tenantId` — see the header. */
const SYNC_COUNTER_COLLECTION = 'syncCounters';

/**
 * TWO counter rows, not one. pack-14 Phase B gives the measurement-config projection its own
 * sequence so Analytics can detect a gap without every camera rename consuming a number — and a
 * counter left behind here outlives the customer it belonged to, which is the whole reason the
 * `sync_counters` exception in the header exists.
 */
function syncCounterIds(tenantId: string) {
  return [`tenant:${tenantId}:topology`, measurementConfigCounterId(tenantId), `tenant:${tenantId}:generic-camera-confirm`];
}

@Injectable()
export class TenantPurgeService {
  private readonly logger = new Logger(TenantPurgeService.name);

  constructor(
    @InjectModel(AgentEntity.name) private readonly agents: Model<AgentEntity>,
    @InjectModel(CameraEntity.name) private readonly cameras: Model<CameraEntity>,
    @InjectModel(SiteEntity.name) private readonly sites: Model<SiteEntity>,
    @InjectModel(SiteOperatorFactConfigurationEntity.name)
    private readonly siteOperatorFactConfigurations: Model<SiteOperatorFactConfigurationEntity>,
    @InjectModel(ZoneEntity.name) private readonly zones: Model<ZoneEntity>,
    @InjectModel(CameraCalibrationEntity.name)
    private readonly cameraCalibrations: Model<CameraCalibrationEntity>,
    @InjectModel(AiRuleCriteriaEntity.name)
    private readonly aiRuleCriteria: Model<AiRuleCriteriaEntity>,
    @InjectModel(AiSyncReportEntity.name)
    private readonly aiSyncReports: Model<AiSyncReportEntity>,
    @InjectModel(TopologySyncEventEntity.name)
    private readonly topologySyncEvents: Model<TopologySyncEventEntity>,
    @InjectModel(DrawingGeometryRevisionEntity.name)
    private readonly drawingGeometryRevisions: Model<DrawingGeometryRevisionEntity>,
    @InjectModel(MeasurementBindingRevisionEntity.name)
    private readonly measurementBindingRevisions: Model<MeasurementBindingRevisionEntity>,
    @InjectModel(DrawingRuleRevisionEntity.name)
    private readonly drawingRuleRevisions: Model<DrawingRuleRevisionEntity>,
    @InjectModel(MeasurementConfigProjectionOutboxEntity.name)
    private readonly measurementConfigProjectionOutbox: Model<MeasurementConfigProjectionOutboxEntity>,
    @InjectModel(SyncCounterEntity.name)
    private readonly syncCounters: Model<SyncCounterEntity>,
    private readonly runtimeConfig: RuntimeConfigRefreshService,
    @InjectModel(TaxonomyFenceEntity.name) private readonly taxonomyFences: Model<TaxonomyFenceEntity> = undefined!,
    @InjectModel(CameraCalibrationAssignmentReadinessEntity.name) private readonly assignmentReadiness: Model<CameraCalibrationAssignmentReadinessEntity> = undefined!,
    @InjectModel(SupervisionConfigurationHead.name) private readonly supervisionHeads: Model<SupervisionConfigurationHead> = undefined!,
    @InjectModel(SupervisionConfigurationRevision.name) private readonly supervisionRevisions: Model<SupervisionConfigurationRevision> = undefined!,
    @InjectModel(CameraCalibrationFrameEntity.name) private readonly calibrationFrames: Model<CameraCalibrationFrameEntity> = undefined!,
    @InjectModel(POLICY_LOCATION_HEAD) private readonly policyLocationHeads: Model<any> = undefined!,
    @InjectModel(POLICY_LOCATION_REVISION) private readonly policyLocationRevisions: Model<any> = undefined!,
    @InjectModel(GenericCameraScopeHeadEntity.name) private readonly genericCameraScopeHeads: Model<GenericCameraScopeHeadEntity> = undefined!,
    @InjectModel(GenericCameraScopeCommandEntity.name) private readonly genericCameraScopeCommands: Model<GenericCameraScopeCommandEntity> = undefined!,
    private readonly genericCameraAuthority: GenericCameraAuthorityClient = undefined!,
    private readonly genericCameraCommands: GenericCameraScopeCommandService = undefined!,
  ) {}

  /**
   * A store failure mid-walk is a terminal refusal, not a partial success reported as `ok`. Either
   * this service cannot reach Mongo at all — in which case every other topology command is failing
   * too and an operator needs to see that — or the filter is malformed, which no retry fixes.
   *
   * The delegated half is the opposite: an unreachable controller IS retryable, because it is a
   * neighbouring pod rather than this one's own database, and the next re-drive is likely to find it.
   */
  async purgeTenant(tenantId: string): Promise<TenantPurgeResult> {
    const trimmed = tenantId.trim();
    if (!trimmed) {
      return { ok: false, reason: 'topology_purge_tenant_id_required' };
    }

    // Alerts owns the permanent tenant tombstone. A direct or out-of-order caller
    // cannot start any topology deletion merely by supplying a tenant id.
    let state: unknown;
    try {
      state = await this.genericCameraAuthority.purgeState(trimmed);
    } catch {
      return { ok: false, reason: 'topology_purge_alerts_state_unavailable', retryable: true };
    }
    const proof = GenericCameraAuthorityPurgeStateV1Schema.safeParse(state);
    if (!proof.success || proof.data.tenantId !== trimmed) {
      return { ok: false, reason: 'topology_purge_alerts_state_unavailable', retryable: true };
    }
    if (proof.data.purgedAt === null) {
      return { ok: false, reason: 'topology_purge_alerts_tombstone_missing', retryable: true };
    }
    try {
      await this.genericCameraCommands.markTenantPurged(trimmed);
    } catch {
      return { ok: false, reason: 'topology_purge_scope_fence_unavailable', retryable: true };
    }

    const deleted: Record<string, number> = {};
    try {
      for (const [collection, model] of this.tenantScopedModels()) {
        const result = await model.deleteMany({ tenantId: trimmed }).exec();
        deleted[collection] = result?.deletedCount ?? 0;
      }
      const counters = await this.syncCounters
        .deleteMany({ _id: { $in: syncCounterIds(trimmed) } })
        .exec();
      deleted[SYNC_COUNTER_COLLECTION] = counters?.deletedCount ?? 0;
      // The guard is the permanent local denial fence; retaining it deletes zero rows.
      deleted.generic_camera_scope_tenant_guards = 0;
    } catch (error) {
      this.logger.error(
        `topology.tenant.purge could not clear collections for tenant ${trimmed}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'topology_purge_store_unavailable' };
    }

    let runtimeConfig: TenantPurgeResult;
    try {
      runtimeConfig = await this.runtimeConfig.purgeTenant(trimmed);
    } catch (error) {
      this.logger.error(
        `topology.tenant.purge could not reach the runtime-config owner for tenant ${trimmed}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return {
        ok: false,
        reason: `${TENANT_PURGE_DELEGATED_MARKER}: runtime_config_unreachable`,
        retryable: true,
      };
    }
    if (!runtimeConfig.ok) {
      // Relayed rather than restated: the reason belongs to the owner that refused, and rewriting it
      // here would make an operator debug a message no service ever produced. The delegate's own
      // marker travels with it — an unconfigured store is still unconfigured after a relay hop, which
      // is why the engine matches these with `includes` rather than `startsWith`.
      return {
        ok: false,
        reason: `${TENANT_PURGE_DELEGATED_MARKER}: ${runtimeConfig.reason}`,
        ...(runtimeConfig.retryable ? { retryable: true } : {}),
      };
    }

    return { ok: true, deleted: { ...deleted, ...runtimeConfig.deleted } };
  }

  /**
   * PAIRED WITH `PURGED_COLLECTIONS` — the length check is the cheapest thing that makes the pair one
   * fact rather than two lists somebody has to remember to keep in sync. `tenant-purge.service.spec.ts`
   * pins the names too, against `TENANT_PURGE_OWNED_COLLECTIONS['topology.tenant.purge']`.
   *
   * `syncCounters` is deliberately NOT in here: this list is the collections filtered by `tenantId`,
   * and the counter is filtered by `_id`. Putting it in would hand it the wrong filter.
   */
  private tenantScopedModels(): ReadonlyArray<readonly [string, Model<unknown>]> {
    const models = [
      this.agents,
      this.cameras,
      this.sites,
      this.siteOperatorFactConfigurations,
      this.zones,
      this.cameraCalibrations,
      this.aiRuleCriteria,
      this.aiSyncReports,
      this.topologySyncEvents,
      this.drawingGeometryRevisions,
      this.measurementBindingRevisions,
      this.drawingRuleRevisions,
      this.measurementConfigProjectionOutbox,
      this.taxonomyFences,
      this.assignmentReadiness,
      this.supervisionHeads,
      this.supervisionRevisions,
      this.calibrationFrames,
      this.policyLocationHeads,
      this.policyLocationRevisions,
      this.genericCameraScopeHeads,
      this.genericCameraScopeCommands,
    ] as unknown as Model<unknown>[];
    if (models.length !== PURGED_COLLECTIONS.length) {
      throw new Error('topology purge collection list and model list disagree');
    }
    return PURGED_COLLECTIONS.map((collection, index) => [collection, models[index]] as const);
  }
}
