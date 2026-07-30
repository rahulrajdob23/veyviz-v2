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
  listCameraStreamPolicies(tenantId: string): Promise<CameraStreamPolicyReadRecord[]>;
  listPendingStreamPolicies(limit?: number): Promise<CameraStreamPolicyRecord[]>;
  markStreamPolicyPublished(record: CameraStreamPolicyRecord): Promise<void>;
  markStreamPolicyFailed(record: CameraStreamPolicyRecord, reason: string): Promise<void>;
}

export interface CameraStreamPolicyWrite {
  tenantId: string;
  cameraId: string;
  aiHdEnabled: boolean;
  actorId: string;
  /** Untrusted wire input; validated into the record by `setCameraStreamPolicy`. */
  aiHdDelivery?: unknown;
  aiHdAllowedClients?: unknown;
}

export interface CameraStreamPolicyRecord {
  tenantId: string;
  cameraRecordId: string;
  cameraId: string;
  agentId: string;
  sdEnabled: boolean;
  aiHdEnabled: boolean;
  /**
   * Where the ai_hd feed is served from. Absent means the pre-direct-feed behaviour
   * (cloud), so an older connector that never reads this field is unaffected.
   */
  aiHdDelivery?: 'cloud' | 'direct';
  /**
   * Service-client NAMES the connector may serve directly — a second, deny-only check
   * behind the hub's own decision, never a grant on its own. Deliberately not addresses:
   * the direct feed is authorized by a short-lived hub-signed read ticket, not by peer IP.
   *
   * Lease-free by design: there is no `expiresAt` on this record. The read ticket's TTL is
   * the single freshness bound, so a second bound here could only disagree with it.
   */
  aiHdAllowedClients?: string[];
  version: number;
  updatedAt: number;
  updatedBy: string;
}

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
    const requestedDelivery = parseAiHdDelivery(input.aiHdDelivery);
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
    const collection = this.db.collection<StreamPolicyDocument>(STREAM_POLICY_COLLECTION);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = await collection.findOne({ tenantId, cameraRecordId });
      // A field the caller did not name keeps its stored value; a field neither the caller
      // nor the stored record carries stays absent, so a legacy row never grows a key.
      const aiHdDelivery = requestedDelivery ?? existing?.aiHdDelivery;
      const aiHdAllowedClients = requestedAllowedClients ?? existing?.aiHdAllowedClients;
      const record: CameraStreamPolicyRecord = {
        tenantId,
        cameraRecordId,
        cameraId,
        agentId,
        sdEnabled: existing?.sdEnabled ?? camera.streamPolicy?.sdEnabled !== false,
        aiHdEnabled: input.aiHdEnabled,
        ...(aiHdDelivery ? { aiHdDelivery } : {}),
        ...(aiHdAllowedClients ? { aiHdAllowedClients } : {}),
        version: (existing?.version ?? (Number(camera.streamPolicy?.version) || 0)) + 1,
        updatedAt: Date.now(),
        updatedBy: actorId,
      };
      const id = `${tenantId}:${cameraRecordId}`;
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
      publication: safePublicationState(
        publicationByPolicyVersion.get(`${record.cameraRecordId}:${record.version}`),
      ),
    }));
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

function parseAiHdDelivery(value: unknown): 'cloud' | 'direct' | undefined {
  if (value === undefined || value === null) return undefined;
  if (value === 'cloud' || value === 'direct') return value;
  throw new Error('runtime_config_aiHdDelivery_invalid');
}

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
