import { createHash } from 'node:crypto';
import { AiWakeRuntimeSnapshotSchema } from '@veyviz/contracts';
import { normalizeTargets } from './constants';
import type { Db, Document } from 'mongodb';
import type {
  RuntimeConfigMode,
  RuntimeConfigRequest,
  RuntimeConfigStatus,
  RuntimeConfigTarget,
  RuntimeConfigTopologySnapshot,
} from '@veyviz/runtime-config';

const GLOBAL_STATE_ID = 'global';
const SNAPSHOT_COLLECTION = 'runtime_config_topology_snapshots';
const STATE_COLLECTION = 'runtime_config_refresh_states';
const STREAM_POLICY_COLLECTION = 'runtime_config_camera_stream_policies';
const STREAM_POLICY_OUTBOX_COLLECTION = 'runtime_config_stream_policy_outbox';
const MAX_REQUEST_IDS = 100;

export interface RuntimeConfigSnapshotEnvelope {
  tenantId: string;
  version: number;
  sourceEventId: string;
  observedAt?: string;
  snapshot: RuntimeConfigTopologySnapshot;
}

export interface RuntimeConfigSnapshotWriteResult {
  tenantId: string;
  version: number;
  sourceEventId: string;
  contentHash: string;
  idempotent: boolean;
}

export interface RuntimeConfigAuthorityStore {
  initialize(): Promise<void>;
  requestRefresh(input: {
    targets: RuntimeConfigTarget[];
    action: string;
    mode: RuntimeConfigMode;
    requestId: string;
    requestedAt?: string;
  }): Promise<RuntimeConfigRequest>;
  getRequest(): Promise<RuntimeConfigRequest | null>;
  recordStatus(status: RuntimeConfigStatus): Promise<void>;
  getStatus(): Promise<RuntimeConfigStatus | null>;
  publishSnapshot(input: RuntimeConfigSnapshotEnvelope): Promise<RuntimeConfigSnapshotWriteResult>;
  loadSnapshot(): Promise<RuntimeConfigTopologySnapshot>;
  setCameraStreamPolicy(input: CameraStreamPolicyWrite): Promise<CameraStreamPolicyRecord>;
  setCameraSdEnabled(input: CameraSdEnabledWrite): Promise<CameraSdEnabledResult>;
  listCameraStreamPolicies(tenantId: string): Promise<CameraStreamPolicyReadRecord[]>;
  purgeTenant(tenantId: string): Promise<Record<string, number>>;
  listSdOnDemandStreamPolicies(): Promise<CameraStreamPolicyRecord[]>;
  listPendingStreamPolicies(limit?: number): Promise<DueCameraStreamPolicy[]>;
  isCurrentStreamPolicy(record: CameraStreamPolicyRecord): Promise<boolean>;
  markStreamPolicyPublished(record: CameraStreamPolicyRecord): Promise<void>;
  markStreamPolicyFailed(record: CameraStreamPolicyRecord, reason: string): Promise<void>;
}

/**
 * `on_demand` is accepted from the operator (gateway camera update -> topology
 * -> this store) and honoured by every read below.
 *
 * WHETHER IT DOES ANYTHING IS A DEPLOYMENT SETTING. `SdDemandController` is the
 * only writer of `sdEnabled`, and `startup.ts` constructs it only when
 * `RUNTIME_CONFIG_SD_DEMAND_ENABLED` is true. With that switch off — the
 * default — an `on_demand` camera keeps `sdEnabled: true` and streams exactly
 * like `always`, with no warning on any surface. Check the switch before
 * reading the plumbing below as evidence the feature is doing something.
 */
export type CameraSdMode = 'always' | 'on_demand';

/** Where the ai_hd feed is delivered. Absent means `cloud` — no default is ever
 * materialized into storage, so policies written before this field existed stay
 * byte-compatible on the retained MQTT payload. */
export type CameraAiHdDelivery = 'cloud' | 'direct';

export interface CameraStreamPolicyWrite {
  expectedVersion?: number;
  tenantId: string;
  cameraId: string;
  aiHdEnabled: boolean;
  sdMode?: CameraSdMode;
  aiHdDelivery?: CameraAiHdDelivery;
  actorId: string;
  /** Untrusted wire input; validated into the record by `setCameraStreamPolicy`. */
  aiHdAllowedClients?: unknown;
}

/** The SD demand controller would flip `sdEnabled` on `on_demand` cameras only
 * (see the decoy warning on `CameraSdMode` — it is not wired). It never carries
 * `aiHdEnabled`, so it cannot use `CameraStreamPolicyWrite`. */
export interface CameraSdEnabledWrite {
  tenantId: string;
  cameraId: string;
  sdEnabled: boolean;
  sdCloudEnabled?: boolean;
  actorId: string;
}

export interface CameraSdEnabledResult {
  record: CameraStreamPolicyRecord;
  /** False when the write was skipped: the camera is not `on_demand`, or the
   * stored value already matches. No version bump and no outbox row. */
  changed: boolean;
}

export interface CameraStreamPolicyRecord {
  tenantId: string;
  cameraRecordId: string;
  cameraId: string;
  agentId: string;
  sdEnabled: boolean;
  sdCloudEnabled?: boolean;
  aiHdEnabled: boolean;
  sdMode: CameraSdMode;
  /**
   * Where the ai_hd feed is served from. Absent means the pre-direct-feed behaviour
   * (cloud), so an older connector that never reads this field is unaffected.
   */
  aiHdDelivery?: CameraAiHdDelivery;
  /**
   * The one authorization model for direct delivery: the hub mints a short-lived,
   * per-camera read ticket, and this list of service-client ids is a second deny-only
   * check behind that decision -- never a grant on its own. The connector
   * (`stream_auth.py`) compares the ticket's subject against it, and the subject is the
   * stable client id, so these are client ids and never display names or addresses.
   * Lease-free by design: there is no `expiresAt` here, because the ticket TTL is the
   * single freshness bound and a second bound could only disagree with it.
   */
  aiHdAllowedClients?: string[];
  /** Publish reason threaded to the retained MQTT payload. Absent means the
   * operator path, which publishes `inventory_toggle` exactly as it always has.
   * Stored on the record so outbox retries republish the same reason. */
  reason?: string;
  version: number;
  updatedAt: number;
  updatedBy: string;
}

type DueCameraStreamPolicy = CameraStreamPolicyRecord & { status: 'pending' | 'published' };

/** The mutable half of a policy record: everything the version loop does not own. */
type CameraStreamPolicyFields = Pick<
  CameraStreamPolicyRecord,
  | 'sdEnabled'
  | 'sdCloudEnabled'
  | 'aiHdEnabled'
  | 'sdMode'
  | 'aiHdDelivery'
  | 'aiHdAllowedClients'
  | 'reason'
>;

export type StreamPolicyPublicationFailureCode =
  | 'downstream_unavailable'
  | 'downstream_denied'
  | 'downstream_rejected'
  | 'downstream_publication_failed';

export interface CameraStreamPolicyPublication {
  status: 'pending' | 'published';
  attempts: number;
  nextAttemptAt?: string;
  publishedAt?: string;
  failureCode?: StreamPolicyPublicationFailureCode;
}

export interface CameraStreamPolicyReadRecord extends CameraStreamPolicyRecord {
  publication: CameraStreamPolicyPublication;
}

type RefreshStateDocument = Document & {
  _id: string;
  generation: number;
  targets: RuntimeConfigTarget[];
  requestedAt: string;
  requestedByActions: string[];
  mode: RuntimeConfigMode;
  processedRequestIds: string[];
  status?: RuntimeConfigStatus;
};

type SnapshotDocument = Document &
  RuntimeConfigSnapshotEnvelope & {
    _id: string;
    contentHash: string;
    updatedAt: string;
  };

type SnapshotCamera = NonNullable<RuntimeConfigTopologySnapshot['cameras']>[number];

type StreamPolicyDocument = Document & CameraStreamPolicyRecord & {
  _id: string;
  activityDisabled?: boolean;
  topologyVersion?: number;
};

type StreamPolicyOutboxDocument = Document &
  CameraStreamPolicyRecord & {
    _id: string;
    status: 'pending' | 'published';
    attempts: number;
    nextAttemptAt: string;
    lastFailureReason?: string;
    publishedAt?: string;
  };

export interface MongoRuntimeConfigAuthorityStoreOptions {
  /**
   * Rule-5 switch, off by default; see `RuntimeConfigSdDemandConfig`. It only
   * ever changes the seed for a camera that has NEVER had a stream policy —
   * every seed below is a `$setOnInsert` — so an existing camera's stored
   * policy is untouched in either position.
   */
  seedSdOnDemand?: boolean;
}

export class MongoRuntimeConfigAuthorityStore implements RuntimeConfigAuthorityStore {
  private readonly seedSdOnDemand: boolean;

  constructor(
    private readonly db: Db,
    options: MongoRuntimeConfigAuthorityStoreOptions = {},
  ) {
    this.seedSdOnDemand = options.seedSdOnDemand === true;
  }

  async initialize(): Promise<void> {
    await Promise.all([
      this.db.collection(SNAPSHOT_COLLECTION).createIndex({ tenantId: 1 }, { unique: true }),
      this.db.collection(SNAPSHOT_COLLECTION).createIndex({ updatedAt: -1 }),
      this.db
        .collection(STREAM_POLICY_COLLECTION)
        .createIndex({ tenantId: 1, cameraRecordId: 1 }, { unique: true }),
      this.db
        .collection(STREAM_POLICY_OUTBOX_COLLECTION)
        .createIndex({ nextAttemptAt: 1, updatedAt: 1 }),
    ]);
    await this.db.collection<RefreshStateDocument>(STATE_COLLECTION).updateOne(
      { _id: GLOBAL_STATE_ID },
      {
        $setOnInsert: {
          _id: GLOBAL_STATE_ID,
          generation: 0,
          targets: [],
          requestedAt: new Date(0).toISOString(),
          requestedByActions: [],
          mode: 'enforce',
          processedRequestIds: [],
        },
      },
      { upsert: true },
    );
    await this.requeueAuthoritativeStreamPolicies();
  }

  /**
   * Seed and requeue an authoritative stream policy for every camera in every
   * tenant snapshot, so a retained MQTT payload exists after a broker or
   * controller restart.
   *
   * EVERY camera must come out of here with a policy row. A connector running
   * SD on demand starts with SD off and turns it on only when a retained policy
   * says so, so a camera this pass skips is a camera that never streams again —
   * with no error, and every health signal still green. That is why a malformed
   * row is logged and stepped over rather than thrown: a throw here aborts the
   * whole pass (`initialize()` -> `createMongoRuntimeConfigTopologySource`),
   * leaving every camera behind the bad one with no retained policy either.
   */
  private async requeueAuthoritativeStreamPolicies(): Promise<void> {
    const snapshots = await this.db
      .collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
      .find({})
      .toArray();

    for (const snapshot of snapshots) {
      for (const camera of snapshot.snapshot.cameras ?? []) {
        await this.seedCameraStreamPolicy(snapshot.tenantId, camera, snapshot.version, { requeueExisting: true });
      }
    }
  }

  /**
   * Seed one camera's authoritative stream policy and queue it for publication.
   *
   * `initialize()` republishes every camera so a retained MQTT payload exists
   * after a broker or controller restart. Snapshot changes only queue new or
   * moved policies and withdrawals.
   */
  private async seedCameraStreamPolicy(
    rawTenantId: unknown,
    camera: SnapshotCamera,
    topologyVersion: number,
    { requeueExisting }: { requeueExisting: boolean },
  ): Promise<void> {
    const policies = this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION);
    const outbox = this.db.collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION);
    const tenantId = optionalString(rawTenantId);
    const cameraRecordId = optionalString(camera.id) ?? optionalString(camera.cameraId);
    const cameraId = optionalString(camera.cameraId) ?? optionalString(camera.id);
    const agentId = optionalString(camera.agentId);
    // A row with no tenant, no camera id or no agent cannot address a publish at
    // all, so it gets no policy — but it is refused by name, not dropped. This
    // is the only skip left here.
    if (!tenantId || !cameraRecordId || !cameraId || !agentId) {
      logStreamPolicyRequeueIssue('runtime_config_stream_policy_requeue_refused', {
        tenantId: tenantId ?? null,
        cameraId: cameraId ?? null,
        cameraRecordId: cameraRecordId ?? null,
        field: !tenantId ? 'tenantId' : !cameraRecordId || !cameraId ? 'cameraId' : 'agentId',
        impact: 'no_stream_policy_published_camera_will_not_stream',
      });
      return;
    }
    const storedAiHdEnabled: unknown = camera.streamPolicy?.aiHdEnabled;
    if (
      storedAiHdEnabled !== undefined &&
      storedAiHdEnabled !== null &&
      typeof storedAiHdEnabled !== 'boolean'
    ) {
      logStreamPolicyRequeueIssue('runtime_config_stream_policy_requeue_field_invalid', {
        tenantId,
        cameraId,
        cameraRecordId,
        field: 'streamPolicy.aiHdEnabled',
        defaultedTo: false,
      });
    }
    const id = `${tenantId}:${cameraRecordId}`;
    if (camera.permitted === false || camera.siteArchived === true) {
      await this.writeStreamPolicyWithVersionGuard({
        tenantId, cameraRecordId, cameraId, agentId,
        topologyVersion,
        actorId: 'topology-activity-withdrawal', disableActivity: camera.siteArchived === true,
        mutate: (existing) => {
          if (existing && existing.agentId === agentId && existing.cameraId === cameraId &&
              !existing.sdEnabled && !existing.aiHdEnabled &&
              existing.sdCloudEnabled === false && (!camera.siteArchived || existing.activityDisabled === true)) return null;
          return { sdEnabled: false, sdCloudEnabled: false, aiHdEnabled: false,
            sdMode: existing?.sdMode ?? normalizeSdMode(camera.streamPolicy?.sdMode) ?? 'on_demand',
            ...(existing?.aiHdDelivery ? { aiHdDelivery: existing.aiHdDelivery } : {}),
            ...(existing?.aiHdAllowedClients ? { aiHdAllowedClients: existing.aiHdAllowedClients } : {}) };
        },
      });
      // Continue into the existing requeue path so a restart/retry repairs a missing stop publication.
    } else {
      await this.writeStreamPolicyWithVersionGuard({
        tenantId, cameraRecordId, cameraId, agentId, topologyVersion,
        actorId: 'topology-route-reconciliation',
        seed: {
          tenantId, cameraRecordId, cameraId, agentId,
          sdEnabled: this.seedSdOnDemand
            ? camera.streamPolicy?.sdEnabled === true
            : camera.streamPolicy?.sdEnabled !== false,
          aiHdEnabled: storedAiHdEnabled === true,
          sdMode: normalizeSdMode(camera.streamPolicy?.sdMode) ?? 'on_demand',
          version: Math.max(1, Number(camera.streamPolicy?.version) || 1),
          updatedAt: Number(camera.streamPolicy?.updatedAt) || Date.now(),
          updatedBy: camera.streamPolicy?.updatedBy?.trim() || 'topology-snapshot-migration',
        },
        mutate: (existing) => {
          if (!existing || (existing.agentId === agentId && existing.cameraId === cameraId)) return null;
          const { sdEnabled, sdCloudEnabled, aiHdEnabled, sdMode, aiHdDelivery, aiHdAllowedClients, reason } = existing;
          return { sdEnabled, aiHdEnabled, sdMode: sdMode ?? 'always',
            ...(sdCloudEnabled !== undefined ? { sdCloudEnabled } : {}),
            ...(aiHdDelivery ? { aiHdDelivery } : {}),
            ...(aiHdAllowedClients ? { aiHdAllowedClients } : {}),
            ...(reason ? { reason } : {}) };
        },
      });
    }
    if (!requeueExisting && camera.permitted !== false && camera.siteArchived !== true) return;
    const current = await policies.findOne({ _id: id });
    if (!current || current.topologyVersion !== topologyVersion) return;
    const authoritativePolicy = toStreamPolicyRecord(current);
    await outbox.updateOne(
      { _id: `${id}:${current.version}` },
      {
        $set: {
          ...authoritativePolicy,
          status: 'pending',
          attempts: 0,
          nextAttemptAt: new Date(0).toISOString(),
        },
        $unset: { publishedAt: '', lastFailureReason: '' },
      },
      { upsert: true },
    );
  }

  async requestRefresh(input: {
    targets: RuntimeConfigTarget[];
    action: string;
    mode: RuntimeConfigMode;
    requestId: string;
    requestedAt?: string;
  }): Promise<RuntimeConfigRequest> {
    const requestId = required(input.requestId, 'requestId');
    const action = required(input.action, 'action');
    const targets = normalizeTargets(input.targets);
    const collection = this.db.collection<RefreshStateDocument>(STATE_COLLECTION);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const current = await collection.findOne({ _id: GLOBAL_STATE_ID });
      if (!current) {
        await this.initialize();
        continue;
      }
      if ((current.processedRequestIds ?? []).includes(requestId)) {
        return toRequest(current);
      }

      const next: RuntimeConfigRequest = {
        generation: finiteGeneration(current.generation) + 1,
        targets: normalizeTargets([...(current.targets ?? []), ...targets]),
        requestedAt: input.requestedAt ?? new Date().toISOString(),
        requestedByActions: normalizeActions([...(current.requestedByActions ?? []), action]),
        mode: input.mode,
      };
      const processedRequestIds = [...(current.processedRequestIds ?? []), requestId].slice(
        -MAX_REQUEST_IDS,
      );
      const result = await collection.updateOne(
        {
          _id: GLOBAL_STATE_ID,
          generation: current.generation,
          processedRequestIds: { $ne: requestId },
        },
        { $set: { ...next, processedRequestIds } },
      );
      if (result.modifiedCount === 1) return next;
    }

    throw new Error('runtime_config_refresh_generation_conflict');
  }

  async getRequest(): Promise<RuntimeConfigRequest | null> {
    const state = await this.db
      .collection<RefreshStateDocument>(STATE_COLLECTION)
      .findOne({ _id: GLOBAL_STATE_ID });
    return state && finiteGeneration(state.generation) > 0 ? toRequest(state) : null;
  }

  async recordStatus(status: RuntimeConfigStatus): Promise<void> {
    const result = await this.db
      .collection<RefreshStateDocument>(STATE_COLLECTION)
      .updateOne(
        { _id: GLOBAL_STATE_ID },
        { $set: { status, statusUpdatedAt: new Date().toISOString() } },
      );
    if (result.matchedCount !== 1) throw new Error('runtime_config_authority_state_missing');
  }

  async getStatus(): Promise<RuntimeConfigStatus | null> {
    const state = await this.db
      .collection<RefreshStateDocument>(STATE_COLLECTION)
      .findOne({ _id: GLOBAL_STATE_ID });
    return state?.status ?? null;
  }

  async publishSnapshot(
    input: RuntimeConfigSnapshotEnvelope,
  ): Promise<RuntimeConfigSnapshotWriteResult> {
    const tenantId = required(input.tenantId, 'tenantId');
    const sourceEventId = required(input.sourceEventId, 'sourceEventId');
    if (!Number.isInteger(input.version) || input.version < 1) {
      throw new Error('runtime_config_snapshot_version_invalid');
    }
    const collection = this.db.collection<SnapshotDocument>(SNAPSHOT_COLLECTION);
    const existing = await collection.findOne({ _id: tenantId });
    const mergedSnapshot: RuntimeConfigTopologySnapshot = {
      // A complete device snapshot replaces authority; camera-only updates preserve its partition.
      aiWakeAssociations:
        input.snapshot.aiWakeAssociations ??
        (input.snapshot.devices !== undefined ? [] : (existing?.snapshot.aiWakeAssociations ?? [])),
      devices: input.snapshot.devices ?? existing?.snapshot.devices ?? [],
      agentBindings: input.snapshot.agentBindings ?? existing?.snapshot.agentBindings ?? [],
      cameraBindings: input.snapshot.cameraBindings ?? existing?.snapshot.cameraBindings ?? [],
      cameras: input.snapshot.cameras ?? existing?.snapshot.cameras ?? [],
    };
    assertTenantSnapshot(tenantId, mergedSnapshot);
    const contentHash = hashSnapshot(mergedSnapshot);

    if (
      existing &&
      existing.sourceEventId === sourceEventId &&
      existing.contentHash === contentHash
    ) {
      // Even an idempotent re-publish seeds, because the first attempt may have
      // written the snapshot and then died before the policy rows existed.
      await this.seedSnapshotCameras(tenantId, mergedSnapshot, existing.version);
      return { tenantId, version: existing.version, sourceEventId, contentHash, idempotent: true };
    }
    if (existing && input.version <= existing.version) {
      throw new Error('runtime_config_snapshot_version_stale');
    }

    const document: SnapshotDocument = {
      _id: tenantId,
      tenantId,
      version: input.version,
      sourceEventId,
      observedAt: input.observedAt ?? new Date().toISOString(),
      snapshot: mergedSnapshot,
      contentHash,
      updatedAt: new Date().toISOString(),
    };
    const result = existing
      ? await collection.replaceOne({ _id: tenantId, version: existing.version }, document)
      : await collection.insertOne(document);
    if ('modifiedCount' in result && result.modifiedCount !== 1) {
      throw new Error('runtime_config_snapshot_version_conflict');
    }

    // A camera added while this service is running gets its policy row and its
    // retained publish HERE. Without it, seeding only ever ran in
    // `initialize()`, so a camera installed at a customer site got neither
    // toggle until the next controller restart — and with the second toggle on,
    // "neither toggle" means it is not in the on_demand fleet the demand
    // controller polls, so nothing would ever have turned its SD on.
    await this.seedSnapshotCameras(tenantId, mergedSnapshot, document.version);

    return { tenantId, version: input.version, sourceEventId, contentHash, idempotent: false };
  }

  private async seedSnapshotCameras(
    tenantId: string,
    snapshot: RuntimeConfigTopologySnapshot,
    version: number,
  ): Promise<void> {
    for (const camera of snapshot.cameras ?? []) {
      await this.seedCameraStreamPolicy(tenantId, camera, version, { requeueExisting: false });
    }
  }

  async loadSnapshot(): Promise<RuntimeConfigTopologySnapshot> {
    const [rows, policies] = await Promise.all([
      this.db
        .collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
        .find({}, { sort: { tenantId: 1 } })
        .toArray(),
      this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION).find({}).toArray(),
    ]);
    // AN EMPTY READ IS A SUCCESSFUL READ. This used to throw
    // `runtime_config_authority_snapshot_missing` on `!rows.length`, which conflated two opposite
    // facts — "the store answered and holds nothing" and "the store could not be read" — when only
    // the second is a reason to refuse to render. A store that cannot be reached throws its own
    // error from the driver above and still fails the reconcile closed; that protection is intact.
    //
    // WHAT THE THROW COST ONCE A PURGE COULD REACH THIS STATE. Before the tenant purge nothing could
    // take a running cell from populated back to empty, so the throw was only ever seen at first
    // boot and `controller.ts` tolerated it there with a bootstrap-shaped exemption. Purging the last
    // tenant made the empty state reachable on a live cell: `reconcileOnce` returned null forever,
    // the generated ConfigMaps stayed at the pre-purge render, and the deleted customer's devices
    // stayed in the MQTT ACL permanently while the purge reported `ok`.
    //
    // An empty ACL IS the correct authorisation set for a cell with no tenants, and it errs in the
    // safe direction: rendering empty denies, keeping the stale render authorises. The bootstrap
    // exemption in `controller.ts` went with this line — it existed only to tolerate this throw.
    const policyByCamera = new Map(
      policies.map((policy) => [`${policy.tenantId}:${policy.cameraRecordId}`, policy]),
    );
    return rows.reduce<Required<RuntimeConfigTopologySnapshot>>(
      (result, row) => ({
        aiWakeAssociations: [
          ...result.aiWakeAssociations,
          ...(row.snapshot.aiWakeAssociations ?? []),
        ],
        devices: [...result.devices, ...(row.snapshot.devices ?? [])],
        agentBindings: [...result.agentBindings, ...(row.snapshot.agentBindings ?? [])],
        cameraBindings: [...result.cameraBindings, ...(row.snapshot.cameraBindings ?? [])],
        cameras: [
          ...result.cameras,
          ...(row.snapshot.cameras ?? []).map((camera) => {
            const recordId = required(camera.id ?? camera.cameraId, 'cameraId');
            const policy = policyByCamera.get(`${row.tenantId}:${recordId}`);
            return policy
              ? {
                  ...camera,
                  streamPolicy: {
                    sdEnabled: policy.sdEnabled,
                    ...(policy.sdCloudEnabled !== undefined
                      ? { sdCloudEnabled: policy.sdCloudEnabled }
                      : {}),
                    aiHdEnabled: policy.aiHdEnabled,
                    sdMode: policy.sdMode ?? 'always',
                    version: policy.version,
                    updatedAt: policy.updatedAt,
                    updatedBy: policy.updatedBy,
                  },
                }
              : camera;
          }),
        ],
      }),
      { devices: [], agentBindings: [], cameraBindings: [], cameras: [], aiWakeAssociations: [] },
    );
  }

  async setCameraStreamPolicy(input: CameraStreamPolicyWrite): Promise<CameraStreamPolicyRecord> {
    const tenantId = required(input.tenantId, 'tenantId');
    const requestedCameraId = required(input.cameraId, 'cameraId');
    const actorId = required(input.actorId, 'actorId');
    if (typeof input.aiHdEnabled !== 'boolean') {
      throw new Error('runtime_config_aiHdEnabled_required');
    }
    assertAiHdDirectFeedInput(input);
    const requestedAllowedClients = parseAiHdAllowedClients(input.aiHdAllowedClients);
    const snapshot = await this.db
      .collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
      .findOne({ _id: tenantId });
    const camera = snapshot?.snapshot.cameras?.find(
      (item) => item.id === requestedCameraId || item.cameraId === requestedCameraId,
    );
    if (!snapshot || !camera) throw new Error('runtime_config_camera_not_found');
    if (camera.permitted === false || camera.siteArchived === true) throw new Error('runtime_config_camera_activity_disabled');
    const cameraRecordId = required(camera.id ?? camera.cameraId, 'cameraId');
    const cameraId = required(camera.cameraId ?? camera.id, 'cameraId');
    const agentId = required(camera.agentId, 'agentId');

    // The operator mutator never declines, so the write always produces a record.
    return (await this.writeStreamPolicyWithVersionGuard({
      tenantId,
      cameraRecordId,
      cameraId,
      agentId,
      actorId,
      topologyVersion: snapshot.version,
      rejectStaleTopology: true,
      baseVersion: Number(camera.streamPolicy?.version) || 0,
      mutate: (existing) => {
        if (existing?.activityDisabled === true) throw new Error('runtime_config_camera_activity_disabled');
        if (input.expectedVersion !== undefined && (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 || existing?.version !== input.expectedVersion)) {
          throw new Error('runtime_config_stream_policy_version_conflict');
        }
        // The write is a full-document replaceOne, so anything not carried
        // forward here is erased. An aiHdEnabled-only toggle must not revert a
        // direct feed back to the paid cloud sink.
        const aiHdDelivery = input.aiHdDelivery ?? existing?.aiHdDelivery;
        const aiHdAllowedClients = requestedAllowedClients ?? existing?.aiHdAllowedClients;
        // Direct delivery is deliberately not gated on an authorized-client list being
        // present: the hub's own per-camera permission check gates the ticket mint, and
        // the connector's list is a narrowing check behind it. A write that reintroduces
        // the retired peer-address fields is dropped here rather than stored, so a legacy
        // client cannot resurrect a surface nothing enforces.
        return {
          sdEnabled:
            input.sdMode === 'always'
              ? true
              : (existing?.sdEnabled ?? camera.streamPolicy?.sdEnabled !== false),
          ...(input.sdMode === 'always'
            ? { sdCloudEnabled: true }
            : existing?.sdCloudEnabled !== undefined
              ? { sdCloudEnabled: existing.sdCloudEnabled }
              : {}),
          aiHdEnabled: input.aiHdEnabled,
          sdMode:
            normalizeSdMode(input.sdMode) ??
            existing?.sdMode ??
            normalizeSdMode(camera.streamPolicy?.sdMode) ??
            'on_demand',
          ...(aiHdDelivery ? { aiHdDelivery } : {}),
          ...(aiHdAllowedClients ? { aiHdAllowedClients } : {}),
        };
      },
    }))!;
  }

  async setCameraSdEnabled(input: CameraSdEnabledWrite): Promise<CameraSdEnabledResult> {
    const tenantId = required(input.tenantId, 'tenantId');
    const requestedCameraId = required(input.cameraId, 'cameraId');
    const actorId = required(input.actorId, 'actorId');
    if (typeof input.sdEnabled !== 'boolean') {
      throw new Error('runtime_config_sdEnabled_required');
    }
    const collection = this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION);
    // Demand only ever operates on cameras it already listed from this
    // collection; an absent record is a race, not a camera to create.
    const current =
      (await collection.findOne({ tenantId, cameraRecordId: requestedCameraId })) ??
      (await collection.findOne({ tenantId, cameraId: requestedCameraId }));
    if (!current) throw new Error('runtime_config_camera_not_found');

    const record = await this.writeStreamPolicyWithVersionGuard({
      tenantId,
      cameraRecordId: current.cameraRecordId,
      cameraId: current.cameraId,
      agentId: current.agentId,
      actorId,
      mutate: (existing) => {
        if (existing?.activityDisabled === true && input.sdEnabled) throw new Error('runtime_config_camera_activity_disabled');
        // The churn guard: a per-tick demand poll at steady state must bump no
        // version and queue no outbox row. `always` cameras are fenced here as
        // well as by the demand controller's own list filter.
        if (!existing) return null;
        if ((existing.sdMode ?? 'always') !== 'on_demand') return null;
        const cloudEnabled = input.sdEnabled && (input.sdCloudEnabled ?? true);
        if (
          existing.sdEnabled === input.sdEnabled &&
          (existing.sdCloudEnabled ?? existing.sdEnabled) === cloudEnabled
        )
          return null;
        return {
          sdEnabled: input.sdEnabled,
          sdCloudEnabled: cloudEnabled,
          aiHdEnabled: existing.aiHdEnabled,
          sdMode: existing.sdMode,
          ...(existing.aiHdDelivery ? { aiHdDelivery: existing.aiHdDelivery } : {}),
          // Carried like the other ai_hd fields: this write is a full-document replace,
          // so a field left out here is erased. Dropping the ticket allowlist on a routine
          // SD demand toggle would silently strip a camera's direct-read authorization.
          ...(existing.aiHdAllowedClients
            ? { aiHdAllowedClients: existing.aiHdAllowedClients }
            : {}),
          reason: 'sd_demand',
        };
      },
    });
    if (record) return { record, changed: true };
    const { _id: _documentId, topologyVersion: _topologyVersion, ...unchanged } = current;
    return { record: { ...unchanged, sdMode: current.sdMode ?? 'always' }, changed: false };
  }

  /** The one and only site that assigns a stream-policy `version`. The outbox
   * retry discards any row whose version is not current, so a second
   * version-assigning writer would silently drop publishes. `mutate` returning
   * null declines the policy change: no version bump and no outbox row. */
  private async writeStreamPolicyWithVersionGuard(input: {
    tenantId: string;
    cameraRecordId: string;
    cameraId: string;
    agentId: string;
    actorId: string;
    baseVersion?: number;
    disableActivity?: boolean;
    seed?: CameraStreamPolicyRecord;
    topologyVersion?: number;
    rejectStaleTopology?: true;
    mutate: (existing: StreamPolicyDocument | null) => CameraStreamPolicyFields | null;
  }): Promise<CameraStreamPolicyRecord | null> {
    const { tenantId, cameraRecordId, cameraId, agentId, actorId } = input;
    const collection = this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION);
    const id = `${tenantId}:${cameraRecordId}`;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = await collection.findOne({ tenantId, cameraRecordId });
      const topologyVersion = input.topologyVersion ?? existing?.topologyVersion;
      if (topologyVersion !== undefined && existing?.topologyVersion !== undefined &&
          topologyVersion < existing.topologyVersion) {
        if (input.rejectStaleTopology) throw new Error('runtime_config_stream_policy_version_conflict');
        return null;
      }
      // A newer snapshot can fence an older writer without changing the policy version.
      const currentFilter = existing ? {
        _id: id,
        version: existing.version,
        topologyVersion: existing.topologyVersion ?? { $exists: false },
      } : { _id: id };
      const fields = input.mutate(existing);
      if (!fields && existing) {
        if (topologyVersion === existing.topologyVersion) return null;
        const result = await collection.updateOne(currentFilter, { $set: { topologyVersion } });
        if (result.modifiedCount === 1) return null;
        continue;
      }
      const record: CameraStreamPolicyRecord | undefined = fields ? {
        tenantId,
        cameraRecordId,
        cameraId: input.topologyVersion === undefined ? (existing?.cameraId ?? cameraId) : cameraId,
        agentId: input.topologyVersion === undefined ? (existing?.agentId ?? agentId) : agentId,
        ...fields,
        version: (existing?.version ?? input.baseVersion ?? 0) + 1,
        updatedAt: Date.now(),
        updatedBy: actorId,
      } : input.seed;
      if (!record) return null;
      const document: StreamPolicyDocument = {
        _id: id,
        ...record,
        ...(input.disableActivity || existing?.activityDisabled ? { activityDisabled: true } : {}),
        ...(topologyVersion !== undefined ? { topologyVersion } : {}),
      };
      const result = existing
        ? await collection.replaceOne(currentFilter, document)
        : await collection.updateOne({ _id: id }, { $setOnInsert: document }, { upsert: true });
      const written = existing ? result.modifiedCount === 1 : result.upsertedCount === 1;
      if (!written) continue;
      await this.db
        .collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION)
        .updateOne(
          { _id: `${id}:${record.version}` },
          {
            $setOnInsert: {
              _id: `${id}:${record.version}`,
              ...record,
              status: 'pending',
              attempts: 0,
              nextAttemptAt: new Date(0).toISOString(),
            },
          },
          { upsert: true },
        );
      return record;
    }
    throw new Error('runtime_config_stream_policy_version_conflict');
  }

  async listCameraStreamPolicies(tenantId: string): Promise<CameraStreamPolicyReadRecord[]> {
    const normalizedTenantId = required(tenantId, 'tenantId');
    const [records, publicationRows] = await Promise.all([
      this.db
        .collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION)
        .find({ tenantId: normalizedTenantId })
        .sort({ cameraRecordId: 1 })
        .toArray(),
      this.db
        .collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION)
        .find({ tenantId: normalizedTenantId })
        .toArray(),
    ]);
    const publicationByPolicyVersion = new Map(
      publicationRows.map((row) => [`${row.cameraRecordId}:${row.version}`, row]),
    );
    return records.map((record) => ({
      ...toStreamPolicyRecord(record),
      sdMode: record.sdMode ?? 'always',
      publication: safePublicationState(
        publicationByPolicyVersion.get(`${record.cameraRecordId}:${record.version}`),
      ),
    }));
  }

  /**
   * Everything this store holds FOR ONE TENANT, deleted. See `tenant-purge.ts` for who calls it and
   * why the caller is topology rather than the tenancy purge driver.
   *
   * THREE COLLECTIONS, AND `runtime_config_refresh_states` IS DELIBERATELY NOT ONE OF THEM. That
   * fourth collection holds a single document keyed `_id: 'global'` (`GLOBAL_STATE_ID`) shared by
   * every tenant: it has no `tenantId` field, so a tenant purge has nothing of its own there, and
   * deleting it would reset the refresh generation for every OTHER tenant on the cell.
   *
   * WHY THE SNAPSHOT MATTERS MORE THAN ITS ROW COUNT SUGGESTS. `loadSnapshot` reads EVERY tenant's
   * snapshot document and the renderers turn the result into the MQTT ACL, the processor manifest
   * and the transcoder manifest. A purged tenant whose snapshot document survives keeps its devices
   * in the rendered ACL — i.e. a deleted customer's device certificate would still be authorised to
   * publish. The delete is what removes them; the reconcile that follows is what re-renders.
   *
   * Idempotent by construction: `deleteMany` on a filter that matches nothing returns 0, which is
   * the ordinary answer on a re-driven purge and is a statement that this store was looked at.
   */
  async purgeTenant(tenantId: string): Promise<Record<string, number>> {
    const normalizedTenantId = required(tenantId, 'tenantId');
    const [snapshots, policies, outbox] = await Promise.all([
      this.db
        .collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
        .deleteMany({ tenantId: normalizedTenantId }),
      this.db
        .collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION)
        .deleteMany({ tenantId: normalizedTenantId }),
      this.db
        .collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION)
        .deleteMany({ tenantId: normalizedTenantId }),
    ]);
    return {
      runtimeConfigTopologySnapshots: snapshots.deletedCount ?? 0,
      runtimeConfigCameraStreamPolicies: policies.deletedCount ?? 0,
      runtimeConfigStreamPolicyOutbox: outbox.deletedCount ?? 0,
    };
  }

  /** Platform-wide by design: the SD demand controller is a platform component
   * like the stream-policy owner, records are already tenant-keyed, and nothing
   * joins across tenants. Records written before `sdMode` existed have no field
   * and are correctly excluded — absent means `always`. */
  async listSdOnDemandStreamPolicies(): Promise<CameraStreamPolicyRecord[]> {
    const records = await this.db
      .collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION)
      .find({ sdMode: 'on_demand' })
      .toArray();
    return records.map(({ _id: _documentId, topologyVersion: _topologyVersion, ...record }) => record);
  }

  async listPendingStreamPolicies(limit = 25): Promise<DueCameraStreamPolicy[]> {
    const current = await this.db
      .collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION)
      .find({})
      .toArray();
    const currentById = new Map(
      current.map((record) => [`${record.tenantId}:${record.cameraRecordId}`, record]),
    );
    const due = this.db
      .collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION)
      .find({ nextAttemptAt: { $lte: new Date().toISOString() } })
      .sort({ nextAttemptAt: 1, updatedAt: 1 });
    const boundedLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.trunc(limit))) : 25;
    const candidates: DueCameraStreamPolicy[] = [];
    const snapshots = new Map<string, SnapshotDocument | null>();
    // Limit current work, not superseded rows; the cursor closes when iteration stops.
    for await (const record of due) {
      const policy = currentById.get(`${record.tenantId}:${record.cameraRecordId}`);
      if (!policy || policy.version !== record.version) continue;
      if (!snapshots.has(record.tenantId)) {
        snapshots.set(record.tenantId, await this.db.collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
          .findOne({ _id: record.tenantId }));
      }
      if (!isPublishableStreamPolicy(record, policy, snapshots.get(record.tenantId))) continue;
      candidates.push(record);
      if (candidates.length >= boundedLimit) break;
    }
    return candidates;
  }

  async isCurrentStreamPolicy(record: CameraStreamPolicyRecord): Promise<boolean> {
    const [policy, snapshot] = await Promise.all([
      this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION)
        .findOne({ _id: `${record.tenantId}:${record.cameraRecordId}` }),
      this.db.collection<SnapshotDocument>(SNAPSHOT_COLLECTION).findOne({ _id: record.tenantId }),
    ]);
    return isPublishableStreamPolicy(record, policy, snapshot);
  }

  async markStreamPolicyPublished(record: CameraStreamPolicyRecord): Promise<void> {
    await this.db.collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION).updateOne(
      { _id: `${record.tenantId}:${record.cameraRecordId}:${record.version}` },
      {
        $set: { status: 'published', publishedAt: new Date().toISOString(),
          nextAttemptAt: new Date(Date.now() + 60_000).toISOString() },
        $unset: { lastFailureReason: '' },
      },
    );
  }

  async markStreamPolicyFailed(record: CameraStreamPolicyRecord, reason: string): Promise<void> {
    const collection = this.db.collection<StreamPolicyOutboxDocument>(
      STREAM_POLICY_OUTBOX_COLLECTION,
    );
    const current = await collection.findOne({
      _id: `${record.tenantId}:${record.cameraRecordId}:${record.version}`,
    });
    const attempts = (current?.attempts ?? 0) + 1;
    const delayMs = Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6));
    await collection.updateOne(
      { _id: `${record.tenantId}:${record.cameraRecordId}:${record.version}` },
      {
        $set: {
          status: 'pending',
          attempts,
          nextAttemptAt: new Date(Date.now() + delayMs).toISOString(),
          lastFailureReason: reason.slice(0, 240),
        },
      },
    );
  }
}

function toStreamPolicyRecord(document: StreamPolicyDocument): CameraStreamPolicyRecord {
  const { _id, activityDisabled, topologyVersion, ...record } = document;
  return record;
}

function isPublishableStreamPolicy(
  record: CameraStreamPolicyRecord,
  policy: StreamPolicyDocument | null,
  snapshot: SnapshotDocument | null | undefined,
): boolean {
  if (!policy || policy.version !== record.version || policy.agentId !== record.agentId ||
      policy.cameraId !== record.cameraId) return false;
  const camera = snapshot?.snapshot.cameras?.find(
    (entry) => (optionalString(entry.id) ?? optionalString(entry.cameraId)) === record.cameraRecordId,
  );
  if (!camera || optionalString(camera.agentId) !== record.agentId ||
      (optionalString(camera.cameraId) ?? optionalString(camera.id)) !== record.cameraId) return false;
  if (camera.permitted !== false && camera.siteArchived !== true && !policy.activityDisabled) return true;
  return !record.sdEnabled && record.sdCloudEnabled === false && !record.aiHdEnabled;
}

function safePublicationState(row?: StreamPolicyOutboxDocument): CameraStreamPolicyPublication {
  if (!row) {
    return {
      status: 'pending',
      attempts: 0,
      failureCode: 'downstream_publication_failed',
    };
  }
  if (row.status === 'published') {
    return {
      status: 'published',
      attempts: Math.max(0, row.attempts),
      ...(row.publishedAt ? { publishedAt: row.publishedAt } : {}),
    };
  }
  return {
    status: 'pending',
    attempts: Math.max(0, row.attempts),
    ...(row.nextAttemptAt ? { nextAttemptAt: row.nextAttemptAt } : {}),
    ...(row.lastFailureReason
      ? { failureCode: publicationFailureCode(row.lastFailureReason) }
      : {}),
  };
}

function publicationFailureCode(reason: string): StreamPolicyPublicationFailureCode {
  const normalized = reason.toLowerCase();
  if (/timeout|timed out|unavailable|refused|disconnect|network|socket|dns/.test(normalized)) {
    return 'downstream_unavailable';
  }
  if (/unauthori[sz]ed|forbidden|denied|token|credential/.test(normalized)) {
    return 'downstream_denied';
  }
  if (/invalid|reject|malformed|payload|schema/.test(normalized)) {
    return 'downstream_rejected';
  }
  return 'downstream_publication_failed';
}

function toRequest(state: RefreshStateDocument): RuntimeConfigRequest {
  return {
    generation: finiteGeneration(state.generation),
    targets: normalizeTargets(state.targets ?? []),
    requestedAt: state.requestedAt,
    requestedByActions: normalizeActions(state.requestedByActions ?? []),
    mode: state.mode,
  };
}

function finiteGeneration(value: unknown) {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : 0;
}

function normalizeActions(actions: string[]) {
  return Array.from(new Set(actions.map((action) => action.trim()).filter(Boolean))).slice(-50);
}

// `parseAiHdDelivery` stood here. It validated the same field, with the same error
// name, that assertAiHdDirectFeedInput already validates -- the two arrived from
// different lanes at the 2026-07-31 merge. One validator, so the two cannot drift
// into disagreeing about what a legal delivery value is.

function parseAiHdAllowedClients(value: unknown): string[] | undefined {
  // Only an absent key means "leave the stored list alone". An explicit null is a
  // malformed list, and reading it as omission would keep the camera's previous
  // authorization while reporting the write as applied.
  if (value === undefined) return undefined;
  const names = Array.isArray(value)
    ? Array.from(new Set(value.map((name) => (typeof name === 'string' ? name.trim() : ''))))
    : [];
  if (!names.length || names.length > 16 || names.some((name) => !name)) {
    throw new Error('runtime_config_aiHdAllowedClients_invalid');
  }
  return names;
}

function optionalString(value: unknown): string | undefined {
  const normalized = typeof value === 'string' ? value.trim() : '';
  return normalized || undefined;
}

function required(value: unknown, field: string) {
  const normalized = optionalString(value);
  if (!normalized) throw new Error(`runtime_config_${field}_required`);
  return normalized;
}

/** One JSON line on stderr, the same shape `sd-demand-controller.ts` logs. The
 * store takes no logger and threading one through every construction site to
 * carry two events would be a larger change than the defect. */
function logStreamPolicyRequeueIssue(event: string, fields: Record<string, unknown>): void {
  console.error(JSON.stringify({ event, ...fields }));
}

function normalizeSdMode(value: unknown): CameraSdMode | undefined {
  if (value === undefined) return undefined;
  if (value === 'always' || value === 'on_demand') return value;
  throw new Error('runtime_config_sdMode_invalid');
}

function assertAiHdDirectFeedInput(input: CameraStreamPolicyWrite) {
  if (
    input.aiHdDelivery !== undefined &&
    input.aiHdDelivery !== 'cloud' &&
    input.aiHdDelivery !== 'direct'
  ) {
    throw new Error('runtime_config_aiHdDelivery_invalid');
  }
}

function assertTenantSnapshot(tenantId: string, snapshot: RuntimeConfigTopologySnapshot) {
  AiWakeRuntimeSnapshotSchema.parse({ aiWakeAssociations: snapshot.aiWakeAssociations ?? [] });
  const rows = [
    ...(snapshot.aiWakeAssociations ?? []),
    ...(snapshot.devices ?? []),
    ...(snapshot.agentBindings ?? []),
    ...(snapshot.cameraBindings ?? []),
    ...(snapshot.cameras ?? []),
  ];
  if (rows.some((row) => row.tenantId !== tenantId)) {
    throw new Error('runtime_config_snapshot_tenant_mismatch');
  }
}

function hashSnapshot(snapshot: RuntimeConfigTopologySnapshot) {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}
