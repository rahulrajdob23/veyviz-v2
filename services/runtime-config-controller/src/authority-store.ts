import { createHash } from 'node:crypto';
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
  listSdOnDemandStreamPolicies(): Promise<CameraStreamPolicyRecord[]>;
  listPendingStreamPolicies(limit?: number): Promise<CameraStreamPolicyRecord[]>;
  markStreamPolicyPublished(record: CameraStreamPolicyRecord): Promise<void>;
  markStreamPolicyFailed(record: CameraStreamPolicyRecord, reason: string): Promise<void>;
}

export type CameraSdMode = 'always' | 'on_demand';

/** Where the ai_hd feed is delivered. Absent means `cloud` — no default is ever
 * materialized into storage, so policies written before this field existed stay
 * byte-compatible on the retained MQTT payload. */
export type CameraAiHdDelivery = 'cloud' | 'direct';

export interface CameraStreamPolicyWrite {
  tenantId: string;
  cameraId: string;
  aiHdEnabled: boolean;
  sdMode?: CameraSdMode;
  aiHdDelivery?: CameraAiHdDelivery;
  aiHdAllowedPeers?: string[];
  aiHdDirectAddress?: string;
  actorId: string;
  /** Untrusted wire input; validated into the record by `setCameraStreamPolicy`. */
  aiHdAllowedClients?: unknown;
}

/** The SD demand controller flips `sdEnabled` on `on_demand` cameras only. It
 * never carries `aiHdEnabled`, so it cannot use `CameraStreamPolicyWrite`. */
export interface CameraSdEnabledWrite {
  tenantId: string;
  cameraId: string;
  sdEnabled: boolean;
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
  aiHdEnabled: boolean;
  sdMode: CameraSdMode;
  /**
   * Where the ai_hd feed is served from. Absent means the pre-direct-feed behaviour
   * (cloud), so an older connector that never reads this field is unaffected.
   */
  aiHdDelivery?: CameraAiHdDelivery;
  /**
   * MERGE NOTE (2026-07-31): two authorization models for direct delivery are carried
   * here at once. Two lanes each built one end to end, and a merge is the wrong place
   * to discard either. They must not both ship.
   *
   * `aiHdAllowedPeers` / `aiHdDirectAddress` are the peer-address model: an operator
   * registers the AI client's tailnet address and the connector admits that address.
   * A full web surface exists for it (inventory and service-client screens).
   *
   * `aiHdAllowedClients` is the ticket model the Product Owner decided on: the hub mints
   * a 30-second, single-use, per-camera read ticket, and this list of service-client
   * NAMES is only a second deny-only check behind that decision -- never a grant on its
   * own. Deliberately not addresses. Lease-free by design: there is no `expiresAt` here,
   * because the ticket TTL is the single freshness bound and a second bound could only
   * disagree with it.
   *
   * The connector enforces the ticket model (`stream_auth.py`), so the peer-address
   * fields are inert configuration today. Retiring them is a decision plus a web change,
   * not a merge resolution.
   */
  aiHdAllowedPeers?: string[];
  aiHdDirectAddress?: string;
  aiHdAllowedClients?: string[];
  /** Publish reason threaded to the retained MQTT payload. Absent means the
   * operator path, which publishes `inventory_toggle` exactly as it always has.
   * Stored on the record so outbox retries republish the same reason. */
  reason?: string;
  version: number;
  updatedAt: number;
  updatedBy: string;
}

/** The mutable half of a policy record: everything the version loop does not own. */
type CameraStreamPolicyFields = Pick<
  CameraStreamPolicyRecord,
  | 'sdEnabled'
  | 'aiHdEnabled'
  | 'sdMode'
  | 'aiHdDelivery'
  | 'aiHdAllowedPeers'
  | 'aiHdDirectAddress'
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

type StreamPolicyDocument = Document & CameraStreamPolicyRecord & { _id: string };

type StreamPolicyOutboxDocument = Document &
  CameraStreamPolicyRecord & {
    _id: string;
    status: 'pending' | 'published';
    attempts: number;
    nextAttemptAt: string;
    lastFailureReason?: string;
    publishedAt?: string;
  };

export class MongoRuntimeConfigAuthorityStore implements RuntimeConfigAuthorityStore {
  constructor(private readonly db: Db) {}

  async initialize(): Promise<void> {
    await Promise.all([
      this.db.collection(SNAPSHOT_COLLECTION).createIndex({ tenantId: 1 }, { unique: true }),
      this.db.collection(SNAPSHOT_COLLECTION).createIndex({ updatedAt: -1 }),
      this.db
        .collection(STREAM_POLICY_COLLECTION)
        .createIndex({ tenantId: 1, cameraRecordId: 1 }, { unique: true }),
      this.db
        .collection(STREAM_POLICY_OUTBOX_COLLECTION)
        .createIndex({ status: 1, nextAttemptAt: 1 }),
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

  private async requeueAuthoritativeStreamPolicies(): Promise<void> {
    const snapshots = await this.db
      .collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
      .find({})
      .toArray();
    const policies = this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION);
    const outbox = this.db.collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION);

    for (const snapshot of snapshots) {
      for (const camera of snapshot.snapshot.cameras ?? []) {
        if (typeof camera.streamPolicy?.aiHdEnabled !== 'boolean') continue;
        const cameraRecordId = required(camera.id ?? camera.cameraId, 'cameraId');
        const cameraId = required(camera.cameraId ?? camera.id, 'cameraId');
        const id = `${snapshot.tenantId}:${cameraRecordId}`;
        const seeded: CameraStreamPolicyRecord = {
          tenantId: snapshot.tenantId,
          cameraRecordId,
          cameraId,
          agentId: required(camera.agentId, 'agentId'),
          sdEnabled: camera.streamPolicy.sdEnabled !== false,
          aiHdEnabled: camera.streamPolicy.aiHdEnabled,
          sdMode: 'always',
          version: Math.max(1, Number(camera.streamPolicy.version) || 1),
          updatedAt: Number(camera.streamPolicy.updatedAt) || Date.now(),
          updatedBy: camera.streamPolicy.updatedBy?.trim() || 'topology-snapshot-migration',
        };
        await policies.updateOne(
          { _id: id },
          { $setOnInsert: { _id: id, ...seeded } },
          { upsert: true },
        );
        const current = (await policies.findOne({ _id: id }))!;
        const { _id: _policyDocumentId, ...authoritativePolicy } = current;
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
    }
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

    return { tenantId, version: input.version, sourceEventId, contentHash, idempotent: false };
  }

  async loadSnapshot(): Promise<RuntimeConfigTopologySnapshot> {
    const [rows, policies] = await Promise.all([
      this.db
        .collection<SnapshotDocument>(SNAPSHOT_COLLECTION)
        .find({}, { sort: { tenantId: 1 } })
        .toArray(),
      this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION).find({}).toArray(),
    ]);
    if (!rows.length) throw new Error('runtime_config_authority_snapshot_missing');
    const policyByCamera = new Map(
      policies.map((policy) => [`${policy.tenantId}:${policy.cameraRecordId}`, policy]),
    );
    return rows.reduce<Required<RuntimeConfigTopologySnapshot>>(
      (result, row) => ({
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
      { devices: [], agentBindings: [], cameraBindings: [], cameras: [] },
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
    if (!camera) throw new Error('runtime_config_camera_not_found');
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
      baseVersion: Number(camera.streamPolicy?.version) || 0,
      mutate: (existing) => {
        // The write is a full-document replaceOne, so anything not carried
        // forward here is erased. An aiHdEnabled-only toggle must not revert a
        // direct feed back to the paid cloud sink.
        const aiHdDelivery = input.aiHdDelivery ?? existing?.aiHdDelivery;
        const aiHdAllowedPeers = input.aiHdAllowedPeers ?? existing?.aiHdAllowedPeers;
        const aiHdDirectAddress = input.aiHdDirectAddress ?? existing?.aiHdDirectAddress;
        const aiHdAllowedClients = requestedAllowedClients ?? existing?.aiHdAllowedClients;
        // MERGE NOTE (2026-07-31): the peer-address lane guarded this write with
        // `runtime_config_aiHd_direct_peers_and_address_required`, refusing direct
        // delivery unless an operator had registered a peer list and an address.
        // That guard cannot survive the ticket model the Product Owner chose: the hub
        // authorizes each read with a 30-second signed ticket and the connector never
        // consults a peer address, so keeping it would make the decided design
        // unreachable -- direct mode could not be turned on at all. The shape of these
        // fields is still validated by assertAiHdDirectFeedInput when they are supplied.
        return {
          sdEnabled: existing?.sdEnabled ?? camera.streamPolicy?.sdEnabled !== false,
          aiHdEnabled: input.aiHdEnabled,
          sdMode: normalizeSdMode(input.sdMode) ?? existing?.sdMode ?? 'always',
          ...(aiHdDelivery ? { aiHdDelivery } : {}),
          ...(aiHdAllowedPeers ? { aiHdAllowedPeers } : {}),
          ...(aiHdDirectAddress ? { aiHdDirectAddress } : {}),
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
        // The churn guard: a per-tick demand poll at steady state must bump no
        // version and queue no outbox row. `always` cameras are fenced here as
        // well as by the demand controller's own list filter.
        if (!existing) return null;
        if ((existing.sdMode ?? 'always') !== 'on_demand') return null;
        if (existing.sdEnabled === input.sdEnabled) return null;
        return {
          sdEnabled: input.sdEnabled,
          aiHdEnabled: existing.aiHdEnabled,
          sdMode: existing.sdMode,
          ...(existing.aiHdDelivery ? { aiHdDelivery: existing.aiHdDelivery } : {}),
          ...(existing.aiHdAllowedPeers ? { aiHdAllowedPeers: existing.aiHdAllowedPeers } : {}),
          ...(existing.aiHdDirectAddress ? { aiHdDirectAddress: existing.aiHdDirectAddress } : {}),
          // Carried like the other ai_hd fields: this write is a full-document replace,
          // so a field left out here is erased. Dropping the ticket allowlist on a routine
          // SD demand toggle would silently strip a camera's direct-read authorization.
          ...(existing.aiHdAllowedClients ? { aiHdAllowedClients: existing.aiHdAllowedClients } : {}),
          reason: 'sd_demand',
        };
      },
    });
    if (record) return { record, changed: true };
    const { _id: _documentId, ...unchanged } = current;
    return { record: { ...unchanged, sdMode: current.sdMode ?? 'always' }, changed: false };
  }

  /** The one and only site that assigns a stream-policy `version`. The outbox
   * retry discards any row whose version is not current, so a second
   * version-assigning writer would silently drop publishes. `mutate` returning
   * null declines the write entirely: no version bump, no outbox row. */
  private async writeStreamPolicyWithVersionGuard(input: {
    tenantId: string;
    cameraRecordId: string;
    cameraId: string;
    agentId: string;
    actorId: string;
    baseVersion?: number;
    mutate: (existing: StreamPolicyDocument | null) => CameraStreamPolicyFields | null;
  }): Promise<CameraStreamPolicyRecord | null> {
    const { tenantId, cameraRecordId, cameraId, agentId, actorId } = input;
    const collection = this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION);
    const id = `${tenantId}:${cameraRecordId}`;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = await collection.findOne({ tenantId, cameraRecordId });
      const fields = input.mutate(existing);
      if (!fields) return null;
      const record: CameraStreamPolicyRecord = {
        tenantId,
        cameraRecordId,
        cameraId,
        agentId,
        ...fields,
        version: (existing?.version ?? input.baseVersion ?? 0) + 1,
        updatedAt: Date.now(),
        updatedBy: actorId,
      };
      const result = existing
        ? await collection.replaceOne(
            { _id: id, version: existing.version },
            { _id: id, ...record },
          )
        : await collection.updateOne(
            { _id: id },
            { $setOnInsert: { _id: id, ...record } },
            { upsert: true },
          );
      const written =
        ('modifiedCount' in result && result.modifiedCount === 1) ||
        ('upsertedCount' in result && result.upsertedCount === 1);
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
    return records.map(({ _id: _documentId, ...record }) => ({
      ...record,
      sdMode: record.sdMode ?? 'always',
      publication: safePublicationState(
        publicationByPolicyVersion.get(`${record.cameraRecordId}:${record.version}`),
      ),
    }));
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
    return records.map(({ _id: _documentId, ...record }) => record);
  }

  async listPendingStreamPolicies(limit = 25): Promise<CameraStreamPolicyRecord[]> {
    const candidates = await this.db
      .collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION)
      .find({ status: 'pending', nextAttemptAt: { $lte: new Date().toISOString() } })
      .sort({ updatedAt: 1 })
      .limit(Math.max(1, Math.min(100, limit)))
      .toArray();
    const current = await this.db
      .collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION)
      .find({})
      .toArray();
    const currentVersion = new Map(
      current.map((record) => [`${record.tenantId}:${record.cameraRecordId}`, record.version]),
    );
    return candidates.filter(
      (record) =>
        currentVersion.get(`${record.tenantId}:${record.cameraRecordId}`) === record.version,
    );
  }

  async markStreamPolicyPublished(record: CameraStreamPolicyRecord): Promise<void> {
    await this.db.collection<StreamPolicyOutboxDocument>(STREAM_POLICY_OUTBOX_COLLECTION).updateOne(
      { _id: `${record.tenantId}:${record.cameraRecordId}:${record.version}` },
      {
        $set: { status: 'published', publishedAt: new Date().toISOString() },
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

function normalizeTargets(targets: RuntimeConfigTarget[]) {
  const valid = new Set<RuntimeConfigTarget>(['acl', 'processor', 'transcoder']);
  return Array.from(new Set(targets.filter((target) => valid.has(target))));
}

function normalizeActions(actions: string[]) {
  return Array.from(new Set(actions.map((action) => action.trim()).filter(Boolean))).slice(-50);
}

// `parseAiHdDelivery` stood here. It validated the same field, with the same error
// name, that assertAiHdDirectFeedInput already validates -- the two arrived from
// different lanes at the 2026-07-31 merge. One validator, so the two cannot drift
// into disagreeing about what a legal delivery value is.

function parseAiHdAllowedClients(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const names = Array.isArray(value)
    ? Array.from(new Set(value.map((name) => (typeof name === 'string' ? name.trim() : ''))))
    : [];
  if (!names.length || names.length > 16 || names.some((name) => !name)) {
    throw new Error('runtime_config_aiHdAllowedClients_invalid');
  }
  return names;
}

function required(value: unknown, field: string) {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) throw new Error(`runtime_config_${field}_required`);
  return normalized;
}

function normalizeSdMode(value: unknown): CameraSdMode | undefined {
  if (value === undefined) return undefined;
  if (value === 'always' || value === 'on_demand') return value;
  throw new Error('runtime_config_sdMode_invalid');
}

function isCgnatIpv4(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const octets = value.split('.');
  if (octets.length !== 4) return false;
  if (!octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)) return false;
  return Number(octets[0]) === 100 && Number(octets[1]) >= 64 && Number(octets[1]) <= 127;
}

function isCgnatAddress(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const [host, port, ...extra] = value.split(':');
  if (extra.length > 0) return false;
  if (port !== undefined && (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
    return false;
  }
  return isCgnatIpv4(host);
}

function assertAiHdDirectFeedInput(input: CameraStreamPolicyWrite) {
  if (
    input.aiHdDelivery !== undefined &&
    input.aiHdDelivery !== 'cloud' &&
    input.aiHdDelivery !== 'direct'
  ) {
    throw new Error('runtime_config_aiHdDelivery_invalid');
  }
  if (
    input.aiHdAllowedPeers !== undefined &&
    (!Array.isArray(input.aiHdAllowedPeers) ||
      input.aiHdAllowedPeers.length < 1 ||
      input.aiHdAllowedPeers.length > 16 ||
      !input.aiHdAllowedPeers.every(isCgnatIpv4))
  ) {
    throw new Error('runtime_config_aiHdAllowedPeers_invalid');
  }
  if (input.aiHdDirectAddress !== undefined && !isCgnatAddress(input.aiHdDirectAddress)) {
    throw new Error('runtime_config_aiHdDirectAddress_invalid');
  }
}

function assertTenantSnapshot(tenantId: string, snapshot: RuntimeConfigTopologySnapshot) {
  const rows = [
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
