import { BadRequestException, ConflictException, Injectable, Optional, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Types, type ClientSession, type Model } from 'mongoose';
import { TimeoutError, defer, firstValueFrom, retry, throwError, timeout, timer } from 'rxjs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizePlateText } from '@veyviz/shared/dist/domain/plate-text';
import { withLprTenantWrite } from './lpr-tenant-fence';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import {
  LNPR_EVENT_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
  LPR_POLICY_EVALUATION_INDEX,
  LprPolicyEvaluationSchema,
} from './lpr-read.schemas';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type LprDoc = Record<string, unknown>;
type CameraFlowRole = 'entry' | 'exit' | 'bidirectional';
type CameraReply = { data?: LprDoc[]; meta?: { page?: number; limit?: number } };
type ResolvedCamera = {
  cameraId: string;
  agentId: string;
  siteId: string;
  localCameraId: string;
  lprFlowRole?: CameraFlowRole;
};

@Injectable()
export class LprRecognitionMaterializer implements OnModuleDestroy {
  constructor(
    @InjectModel(LNPR_EVENT_MODEL)
    private readonly lnprEventModel: Model<LprDoc>,
    @InjectModel(LPR_VISIT_SESSION_MODEL)
    private readonly visitSessionModel: Model<LprDoc>,
    @Optional()
    @InjectModel(LPR_VEHICLE_POLICY_MODEL)
    private readonly vehiclePolicyModel?: Model<LprDoc>,
    @Optional() topologyClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.topologyClient = topologyClient ?? createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'], portEnvKeys: ['TOPOLOGY_SERVICE_PORT'], defaultHost: 'topology-service',
    });
  }

  private readonly topologyClient: Pick<ClientProxy, 'send'>;

  onModuleDestroy() { (this.topologyClient as ClientProxy).close?.(); }

  async materialize(payload: Record<string, unknown>, claimSnapshot?: (session: ClientSession) => Promise<void>) {
    return this.materializeRecognition(payload, false, claimSnapshot);
  }

  private async materializeRecognition(payload: Record<string, unknown>, retained = false,
    claimSnapshot?: (session: ClientSession) => Promise<void>) {
    const event = this.normalizePayload(payload);
    const tenantId = this.nonEmpty(event.tenantId);
    const plateText = this.resolvePlateText(event);
    const cameraId =
      this.nonEmpty(event.registryId) ??
      this.nonEmpty(event.cameraId) ??
      this.referenceId(event.camera);
    const agentId = this.nonEmpty(event.agentId) ?? this.referenceId(event.agent);
    const ts = this.resolveTimestamp(event);
    const sourceEventId = this.recognitionIdentity(payload);
    if (!tenantId || !sourceEventId || !plateText || !cameraId || !Number.isFinite(ts)) {
      return { materialized: false, reason: 'missing-required-recognition-fields' };
    }

    const normalizedPlateText = normalizePlateText(plateText);
    let inputDigest = createHash('sha256').update(JSON.stringify([
      tenantId, cameraId, agentId ?? '', normalizedPlateText, ts, this.nonEmpty(event.siteId) ?? '',
      this.nonEmpty(event.cameraId) ?? this.referenceId(event.camera) ?? '',
    ])).digest('hex');
    const existing = await this.lnprEventModel.find({ tenantId, sourceEventId }).limit(2).lean();
    if (existing.length > 1) throw new ConflictException('Recognition identity is ambiguous');
    let stored = existing[0];
    let policy: LprDoc | null = null;
    let canonical: ResolvedCamera | undefined;
    let evaluation: LprDoc | undefined;
    if (!stored) {
      await this.requireEvaluationIndex();
      if (!this.vehiclePolicyModel) throw new ServiceUnavailableException('Policy evaluation owner is not wired');
      canonical = await this.resolveCamera(tenantId, cameraId, agentId);
      if (this.nonEmpty(event.siteId) && event.siteId !== canonical.siteId) {
        throw new ConflictException('Recognition site conflicts with Topology');
      }
      const suppliedCamera = this.nonEmpty(event.cameraId) ?? this.referenceId(event.camera);
      if (suppliedCamera && ![canonical.cameraId, canonical.localCameraId].includes(suppliedCamera)) {
        throw new ConflictException('Recognition camera aliases conflict with Topology');
      }
      policy = await this.findMatchingPolicy(tenantId, normalizedPlateText, ts);
      evaluation = this.validateEvaluation({
        schemaVersion: 1, basis: 'current_policy_at_first_recognition_commit',
        scopeBasis: 'topology_at_first_processing', evaluatedAt: new Date().toISOString(), inputDigest,
        outcome: policy ? 'matched' : 'no_match', ...this.policyFields(policy),
      });
    } else {
      if (retained && stored.policyEvaluation) inputDigest = String(this.validateEvaluation(stored.policyEvaluation).inputDigest);
      this.assertAssociation(stored, { inputDigest, cameraId, agentId, normalizedPlateText, ts, siteId: event.siteId });
      // Legacy rows keep their compatible visit projection, but never gain evaluation evidence.
      if (!stored.policyEvaluation) policy = await this.findMatchingPolicy(tenantId, normalizedPlateText, ts);
    }
    const snapshotUrl = this.resolveMediaUrl(event.snapshot) ?? this.nonEmpty(event.snapshotUrl);
    const recordingUrl = this.resolveMediaUrl(event.recording) ?? this.nonEmpty(event.recordingUrl);
    const snapshotId =
      this.referenceId(event.snapshot) ??
      this.referenceId(event.evidence) ??
      this.nonEmpty(event.snapshotId) ??
      this.nonEmpty(event.evidenceId);
    const recordingId = this.referenceId(event.recording) ?? this.nonEmpty(event.recordingId);
    const recordingDurationSeconds =
      this.numberValue(this.recordValue(event.recording, 'durationSeconds')) ??
      this.numberValue(event.recordingDurationSeconds);
    const recordingMimeType =
      this.nonEmpty(this.recordValue(event.recording, 'mimeType')) ??
      this.nonEmpty(event.recordingMimeType);
    const common = {
      tenantId,
      siteId: canonical?.siteId ?? this.nonEmpty(event.siteId),
      cameraId: canonical?.cameraId ?? cameraId,
      registryId: canonical?.cameraId ?? this.nonEmpty(event.registryId) ?? cameraId,
      cameraName: this.nonEmpty(event.cameraName) ?? this.referenceName(event.camera),
      agentId: canonical?.agentId ?? agentId,
      zoneId: this.nonEmpty(event.zoneId) ?? this.referenceId(event.zone),
      zoneName: this.nonEmpty(event.zoneName) ?? this.referenceName(event.zone),
      plateText,
      normalizedPlateText,
      confidence: this.resolveConfidence(event),
      direction: this.nonEmpty(event.direction) ?? 'unknown',
      ...(canonical?.lprFlowRole ? { lprFlowRoleAtRecognition: canonical.lprFlowRole } : {}),
      bbox: this.normalizeBbox(event.bbox),
      watchlistStatus:
        this.nonEmpty(event.watchlistStatus) ??
        this.nonEmpty(this.recordValue(event.watchlist, 'status')) ??
        'unknown',
      watchlistLabel:
        this.nonEmpty(event.watchlistLabel) ??
        this.nonEmpty(this.recordValue(event.watchlist, 'label')),
      vehicleClass: this.nonEmpty(event.vehicleClass) ?? 'vehicle',
      aiRuleId: this.nonEmpty(event.ruleId) ?? this.nonEmpty(event.aiRuleId),
      aiRuleGeometryId: this.nonEmpty(event.lineCalibrationId) ?? this.nonEmpty(event.geometryId),
      aiRuleLineId: this.nonEmpty(event.lineId) ?? this.nonEmpty(event.geometryId),
      criteriaHash: this.nonEmpty(event.criteriaHash),
      criteriaRevisionId: this.nonEmpty(event.criteriaRevisionId),
      sourceEventId,
      alertId:
        this.nonEmpty(event.alertId) ??
        this.nonEmpty(this.recordValue(event.alert, 'id')) ??
        this.nonEmpty(this.recordValue(event.evidence, 'alertId')),
      snapshotId,
      recordingId,
      calibrationVersion: this.numberValue(event.calibrationVersion),
      topologyCursor: this.nonEmpty(event.topologyCursor),
      snapshotUrl,
      ...(payload.verifiedSnapshot ? { snapshotStoredObject: payload.verifiedSnapshot } : {}),
      recordingUrl,
      recordingDurationSeconds,
      recordingMimeType,
    };

    let lnprUpserted = 0;
    let authoredVisitChanged: number | undefined;
    if (!stored) {
      const insertedId = new Types.ObjectId();
      try {
        const committed = await withLprTenantWrite(this.lnprEventModel.db, tenantId, async session => {
          const winner = await this.lnprEventModel.findOneAndUpdate(
            { tenantId, sourceEventId },
            { $setOnInsert: { _id: insertedId, ...common, ts, policyEvaluation: evaluation } },
            { upsert: true, new: true, session },
          ).lean();
          const inserted = winner && String(winner._id) === String(insertedId);
          if (inserted && claimSnapshot) await claimSnapshot(session);
          const visitChanged = winner && inserted && this.isAuthoredVisit(winner)
            ? await this.projectAuthoredVisit(tenantId, winner, session) : undefined;
          return { winner, visitChanged };
        });
        stored = committed.winner;
        authoredVisitChanged = committed.visitChanged;
        lnprUpserted = String(stored?._id) === String(insertedId) ? 1 : 0;
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
        const winners = await this.lnprEventModel.find({ tenantId, sourceEventId }).limit(2).lean();
        if (winners.length !== 1) throw new ConflictException('Recognition commit winner is ambiguous');
        stored = winners[0];
      }
      if (!stored) throw new ServiceUnavailableException('Recognition commit did not return its durable record');
      this.assertAssociation(stored, { inputDigest, cameraId, agentId, normalizedPlateText, ts, siteId: event.siteId });
    }
    const recognition = { materialized: true, sourceEventIdHash: this.shortHash(sourceEventId), lnprUpserted };
    if (payload.verifiedSnapshot && JSON.stringify(stored.snapshotStoredObject) !== JSON.stringify(payload.verifiedSnapshot)) {
      throw new ConflictException('Recognition snapshot conflicts with committed evidence');
    }
    if (this.isAuthoredVisit(stored)) {
      // A scoped rebuild can omit the other gate's events. The live association is durable.
      const changed = retained ? 0 : authoredVisitChanged ?? await this.projectAuthoredVisit(tenantId, stored);
      return { ...recognition, visitSessionUpserted: changed };
    }
    // Reuse the committed direction and gate role for both retries and rebuilds.
    if (stored.direction !== 'inbound' || stored.lprFlowRoleAtRecognition === 'exit') {
      return { ...recognition, visitSessionUpserted: 0 };
    }

    const savedEvaluation = stored.policyEvaluation ? this.validateEvaluation(stored.policyEvaluation) : undefined;
    const { _id, ts: savedTs, policyEvaluation: _evaluation, lprFlowRoleAtRecognition: _gateRole, ...savedCommon } = stored;
    const fields = savedEvaluation ? this.evaluationFields(savedEvaluation) : this.policyFields(policy);

    const sessionResult = await withLprTenantWrite(this.visitSessionModel.db,tenantId,async session=>await this.visitSessionModel.updateOne(
      { tenantId, sourceEventId },
      {
        $setOnInsert: {
          ...savedCommon,
          id: sourceEventId,
          entryAt: savedTs,
          firstDetectionAt: savedTs,
          latestDetectionAt: savedTs,
          detectionCount: 1,
          status: 'open',
          ...fields,
          snapshots: savedCommon.snapshotUrl ? [{ tag: 'entry', ts: savedTs, imageUrl: savedCommon.snapshotUrl }] : [],
          entrySnapshot: savedCommon.snapshotUrl ? { tag: 'entry', ts: savedTs, imageUrl: savedCommon.snapshotUrl } : undefined,
          recording: savedCommon.recordingUrl
            ? {
                source: 'ai-service',
                url: savedCommon.recordingUrl,
                playable: true,
                downloadable: true,
                mimeType: savedCommon.recordingMimeType,
                durationSeconds: savedCommon.recordingDurationSeconds,
              }
            : undefined,
          visitorLog: [],
          operatorActions: [],
        },
      },
      { upsert: true, session },
    ));

    return {
      ...recognition,
      visitSessionUpserted: this.changedCount(sessionResult),
    };
  }

  private isAuthoredVisit(event: LprDoc): boolean {
    return ['entry', 'exit', 'bidirectional'].includes(String(event.lprFlowRoleAtRecognition)) &&
      Boolean(event.policyEvaluation && this.nonEmpty(event.siteId));
  }

  private async projectAuthoredVisit(tenantId: string, stored: LprDoc, existingSession?: ClientSession) {
    if (stored.visitProjection) return 0;
    if (this.lnprEventModel.db !== this.visitSessionModel.db) {
      throw new ServiceUnavailableException('Vehicle visit transactional owner unavailable');
    }
    const project = async (session: ClientSession) => {
      const event = await this.lnprEventModel.findOne({ tenantId, _id: stored._id }).session(session).lean();
      if (!event) throw new ServiceUnavailableException('Recognition commit is unavailable for visit projection');
      if (event.visitProjection) return 0;
      const { _id, ts, policyEvaluation, lprFlowRoleAtRecognition, ...facts } = event;
      const scope = { tenantId, siteId: facts.siteId, normalizedPlateText: facts.normalizedPlateText };
      const capturedAt = Number(ts);
      const inbound = facts.direction === 'inbound' && lprFlowRoleAtRecognition !== 'exit';
      const outbound = facts.direction === 'outbound' && lprFlowRoleAtRecognition !== 'entry';
      const remember = async (outcome: string, visitId?: string) => {
        const written = await this.lnprEventModel.updateOne({ tenantId, _id, visitProjection: { $exists: false } },
          { $set: { visitProjection: { outcome, ...(visitId ? { visitId } : {}) } } }, { session });
        if (written.modifiedCount !== 1) throw new ServiceUnavailableException('Vehicle visit association was not committed');
      };
      if (!inbound && !outbound) {
        await remember('direction_unresolved');
        return 0;
      }

      const open = await this.visitSessionModel.find({ ...scope, status: { $in: ['open', 'inside'] } })
        .session(session).limit(2).lean();
      if (open.length > 1) {
        await remember('ambiguous_open_visit');
        return 0;
      }
      const visit = open[0];
      if (visit) {
        const entryAt = Number(visit.entryAt);
        const lastSeen = Number(visit.latestDetectionAt ?? visit.entryAt);
        const visitId = this.nonEmpty(visit.id) ?? this.nonEmpty(visit.sourceEventId);
        if (!visitId || !Number.isFinite(entryAt) || !Number.isFinite(lastSeen) || capturedAt < entryAt ||
          (outbound && capturedAt <= Math.max(entryAt, lastSeen))) {
          await remember('event_order_unresolved');
          return 0;
        }

        // Visits created before this projection had no per-recognition receipt.
        if (inbound && visit.sourceEventId === facts.sourceEventId) {
          await this.visitSessionModel.updateOne({ tenantId, _id: visit._id },
            { $set: { visitProjectionVersion: 1 } }, { session });
          await remember('opened', visitId);
          return 0;
        }
        if (inbound && visit.cameraId && visit.cameraId !== facts.cameraId) {
          // Keep the other gate's raw evidence separate from entry-camera activity totals.
          await remember('repeated_entry', visitId);
          return 0;
        }
        const exitSnapshot = outbound ? this.authoredSnapshot(event, 'exit') : undefined;
        const update = outbound ? {
          $set: {
            status: 'closed', exitAt: capturedAt, durationSeconds: Math.floor((capturedAt - entryAt) / 1000),
            exitCameraId: facts.cameraId, exitSourceEventId: facts.sourceEventId, visitProjectionVersion: 1,
            preExitLatestDetectionAt: lastSeen,
            preExitDetectionCount: Number.isSafeInteger(visit.detectionCount) ? visit.detectionCount : 1,
            ...(exitSnapshot ? { exitSnapshot } : {}),
            ...(exitSnapshot && !Array.isArray(visit.snapshots) ? { snapshots: [exitSnapshot] } : {}),
          },
          ...(exitSnapshot && Array.isArray(visit.snapshots) ? { $push: { snapshots: exitSnapshot } } : {}),
        } : { $set: { visitProjectionVersion: 1 } };
        const result = await this.visitSessionModel.updateOne({ tenantId, _id: visit._id, status: visit.status }, {
          ...update, $max: { latestDetectionAt: capturedAt }, $inc: { detectionCount: 1 },
        }, { session });
        if (result.modifiedCount !== 1) throw new ServiceUnavailableException('Vehicle visit update was not committed');
        await remember(outbound ? 'closed' : 'repeated_entry', visitId);
        return 1;
      }

      if (outbound) {
        await remember('unmatched_exit');
        return 0;
      }
      const laterVisit = await this.visitSessionModel.exists({ ...scope, status: 'closed', exitAt: { $gte: capturedAt } }).session(session);
      if (laterVisit) {
        await remember('event_order_unresolved');
        return 0;
      }
      const visitId = String(facts.sourceEventId);
      const entrySnapshot = this.authoredSnapshot(event, 'entry');
      const firstPolicy = this.evaluationFields(this.validateEvaluation(policyEvaluation));
      await this.visitSessionModel.updateOne({ tenantId, sourceEventId: visitId }, { $setOnInsert: {
        ...facts, ...firstPolicy, id: visitId, visitProjectionVersion: 1,
        status: 'open', entryAt: capturedAt, firstDetectionAt: capturedAt, latestDetectionAt: capturedAt, detectionCount: 1,
        snapshots: entrySnapshot ? [entrySnapshot] : [], ...(entrySnapshot ? { entrySnapshot } : {}),
        visitorLog: [], operatorActions: [],
      } }, { upsert: true, session });
      await remember('opened', visitId);
      return 1;
    };
    return existingSession ? project(existingSession) : withLprTenantWrite(this.visitSessionModel.db, tenantId, project);
  }

  private authoredSnapshot(event: LprDoc, tag: 'entry' | 'exit') {
    const imageUrl = this.nonEmpty(event.snapshotUrl);
    if (!imageUrl && !event.snapshotStoredObject && !event.snapshotId && !event.alertId) return undefined;
    return {
      tag, ts: event.ts, cameraId: event.cameraId, sourceEventId: event.sourceEventId,
      ...(imageUrl ? { imageUrl } : {}),
      ...(event.snapshotStoredObject ? { snapshotStoredObject: event.snapshotStoredObject } : {}),
      ...(event.snapshotId ? { snapshotId: event.snapshotId } : {}),
      ...(event.alertId ? { alertId: event.alertId } : {}),
    };
  }

  async rebuildVisitSessions(payload: Record<string, unknown>) {
    const tenantId = this.nonEmpty(payload.tenantId);
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }

    const siteId = this.nonEmpty(payload.siteId);
    const cameraId = this.nonEmpty(payload.cameraId);
    const fromTs = this.numberValue(payload.fromTs);
    const toTs = this.numberValue(payload.toTs);
    if (fromTs !== undefined && toTs !== undefined && fromTs > toTs) {
      throw new BadRequestException('fromTs must be less than or equal to toTs');
    }
    if (
      payload.clearExisting === true &&
      !siteId &&
      !cameraId &&
      fromTs === undefined &&
      toTs === undefined
    ) {
      throw new BadRequestException(
        'clearExisting rebuild requires siteId, cameraId, or a time window scope',
      );
    }

    const eventQuery: LprDoc = { tenantId };
    const sessionQuery: LprDoc = { tenantId };
    if (siteId) {
      eventQuery.siteId = siteId;
      sessionQuery.siteId = siteId;
    }
    if (cameraId) {
      eventQuery.cameraId = cameraId;
      sessionQuery.cameraId = cameraId;
    }
    if (fromTs !== undefined || toTs !== undefined) {
      eventQuery.ts = {
        ...(fromTs !== undefined ? { $gte: fromTs } : {}),
        ...(toTs !== undefined ? { $lte: toTs } : {}),
      };
      sessionQuery.entryAt = {
        ...(fromTs !== undefined ? { $gte: fromTs } : {}),
        ...(toTs !== undefined ? { $lte: toTs } : {}),
      };
    }

    const [existingSessionCount, eventCount] = await Promise.all([
      this.visitSessionModel.countDocuments(sessionQuery),
      this.lnprEventModel.countDocuments(eventQuery),
    ]);

    if (eventCount === 0) {
      return {
        existingSessionCount,
        eventCount,
        processed: 0,
        deletedSessionCount: 0,
        skipped: false,
        requiresClearExisting: false,
      };
    }
    if (existingSessionCount > 0 && payload.clearExisting !== true) {
      return {
        existingSessionCount,
        eventCount,
        processed: 0,
        deletedSessionCount: 0,
        skipped: true,
        requiresClearExisting: true,
      };
    }

    let deletedSessionCount = 0;
    if (payload.clearExisting === true) {
      const authoredCount = await this.lnprEventModel.countDocuments({ ...eventQuery,
        lprFlowRoleAtRecognition: { $in: ['entry', 'exit', 'bidirectional'] }, 'policyEvaluation.schemaVersion': 1 });
      if (authoredCount) throw new ConflictException('Scoped rebuild cannot clear authored vehicle visits');
      const deleteResult = await withLprTenantWrite(this.visitSessionModel.db, tenantId, async session =>
        this.visitSessionModel.deleteMany({ ...sessionQuery, visitProjectionVersion: { $ne: 1 } }, { session }));
      deletedSessionCount = deleteResult.deletedCount ?? 0;
    }

    const batchSize = Math.max(1, this.numberValue(payload.batchSize) ?? 200);
    const cursor = this.lnprEventModel.find(eventQuery).sort({ ts: 1, _id: 1 }).lean().cursor();
    let processed = 0;
    let authoredSkipped = 0;
    let batch: LprDoc[] = [];

    for await (const event of cursor) {
      if (this.isAuthoredVisit(event as LprDoc)) {
        authoredSkipped += 1;
        continue;
      }
      batch.push(event as LprDoc);
      if (batch.length >= batchSize) {
        processed += await this.materializeBatch(batch);
        batch = [];
      }
    }
    if (batch.length > 0) {
      processed += await this.materializeBatch(batch);
    }

    return {
      existingSessionCount,
      eventCount,
      processed,
      ...(authoredSkipped ? { authoredSkipped } : {}),
      deletedSessionCount,
      skipped: false,
      requiresClearExisting: false,
    };
  }

  private normalizePayload(payload: Record<string, unknown>): Record<string, unknown> {
    const body = payload.body;
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      return { ...payload, ...(body as Record<string, unknown>), tenantId: payload.tenantId };
    }
    return payload;
  }

  recognitionIdentity(payload: Record<string, unknown>) {
    const event = this.normalizePayload(payload);
    const tenantId = this.nonEmpty(event.tenantId);
    const cameraId = this.nonEmpty(event.registryId) ?? this.nonEmpty(event.cameraId) ?? this.referenceId(event.camera);
    const agentId = this.nonEmpty(event.agentId) ?? this.referenceId(event.agent);
    const plateText = this.resolvePlateText(event);
    const ts = this.resolveTimestamp(event);
    return this.nonEmpty(event.sourceEventId) ?? this.nonEmpty(event.eventId) ?? this.nonEmpty(event.id) ??
      this.deriveSourceEventId({ tenantId, cameraId, agentId, plateText, ts });
  }

  private async findMatchingPolicy(tenantId: string, normalizedPlateText: string, ts: number) {
    if (!this.vehiclePolicyModel) {
      return null;
    }
    return this.vehiclePolicyModel
      .findOne({
        tenantId,
        normalizedPlateText,
        enabled: { $ne: false },
        $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gte: ts } }],
      })
      .lean();
  }

  private async materializeBatch(events: LprDoc[]) {
    for (const event of events) {
      await this.materializeRecognition(event, true);
    }
    return events.length;
  }

  private async requireEvaluationIndex() {
    const indexes = await this.lnprEventModel.collection.indexes();
    if (!indexes.some(index => index.name === LPR_POLICY_EVALUATION_INDEX && index.unique === true &&
      JSON.stringify(index.key) === JSON.stringify({ tenantId: 1, sourceEventId: 1 }) &&
      JSON.stringify(index.partialFilterExpression) === JSON.stringify({ 'policyEvaluation.schemaVersion': 1 }))) {
      throw new ServiceUnavailableException('Immutable policy evaluation identity index is unavailable');
    }
  }

  private async resolveCamera(tenantId: string, cameraId: string, agentId?: string): Promise<ResolvedCamera> {
    const payload = {
      tenantId, internalToken: resolveSecretEnvValue({
        fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'], valueKeys: ['INTERNAL_SERVICE_TOKEN'],
        readFile: path => readFileSync(path, 'utf8'),
      }) || undefined,
      query: { page: 1, limit: 2, cameraRef: cameraId, ...(agentId ? { agentId } : {}) },
    };
    let reply: CameraReply;
    try {
      reply = await firstValueFrom(defer(() => this.topologyClient.send<CameraReply>({ cmd: 'cameras.list' }, payload)).pipe(
        // The exact read can be repeated when Nest loses the socket. Keep one deadline across both attempts.
        retry({ count: 1, delay: error => this.isTopologySocketReset(error) ? timer(50) : throwError(() => error) }),
        timeout(2_000),
      ));
    } catch (error) {
      if (error instanceof TimeoutError || this.isTopologySocketReset(error)) {
        throw new ServiceUnavailableException('Topology recognition camera lookup unavailable');
      }
      throw error;
    }
    if (!Array.isArray(reply?.data) || reply.data.length > 2 || reply.meta?.page !== 1 || reply.meta.limit !== 2) {
      throw new ServiceUnavailableException('Invalid bounded Topology camera reply');
    }
    if (reply.data.length !== 1) throw new ConflictException('Recognition camera is missing or ambiguous');
    const camera = reply.data[0], id = this.nonEmpty(camera?.id), localId = this.nonEmpty(camera?.cameraId);
    if (!id || !localId || !this.nonEmpty(camera.agentId) || !this.nonEmpty(camera.siteId) ||
      camera.tenantId !== tenantId || (agentId && camera.agentId !== agentId) || (id !== cameraId && localId !== cameraId)) {
      throw new ConflictException('Foreign or malformed Topology camera');
    }
    const role = this.recordValue(camera.lprFlowRoleConfig, 'flowRole');
    const updatedAt = this.recordValue(camera.lprFlowRoleConfig, 'updatedAt');
    const authoredRole = (role === 'entry' || role === 'exit' || role === 'bidirectional') &&
      role === camera.lprFlowRole && typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0;
    return {
      cameraId: String(camera.id), localCameraId: String(camera.cameraId),
      agentId: String(camera.agentId), siteId: String(camera.siteId),
      ...(authoredRole ? { lprFlowRole: role } : {}),
    };
  }

  private isTopologySocketReset(error: unknown): boolean {
    return error === 'Connection closed' || (error instanceof Error &&
      (error.message === 'Connection closed' || (error as NodeJS.ErrnoException).code === 'ECONNRESET'));
  }

  private validateEvaluation(value: unknown): LprDoc {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConflictException('Invalid retained policy evaluation');
    const input = value as LprDoc;
    if (input.schemaVersion !== 1 || typeof input.evaluatedAt !== 'string' ||
      typeof input.inputDigest !== 'string' || ['alertOnDetection', 'automateGateAccess', 'restrictEntry'].some(key => typeof input[key] !== 'boolean')) {
      throw new ConflictException('Invalid retained policy evaluation');
    }
    try {
      if (Object.keys(input).some(key => !LprPolicyEvaluationSchema.path(key)) ||
        input.basis !== 'current_policy_at_first_recognition_commit' || input.scopeBasis !== 'topology_at_first_processing' ||
        !Number.isFinite(Date.parse(input.evaluatedAt as string)) || new Date(input.evaluatedAt as string).toISOString() !== input.evaluatedAt ||
        !/^[a-f0-9]{64}$/.test(input.inputDigest as string) || !['matched', 'no_match'].includes(String(input.outcome)) ||
        !['log_only', 'monitor', 'restrict', 'auto_allow', 'unconfigured'].includes(String(input.policyStatus)) ||
        ['policyId', 'alertTypeKey', 'severity', 'policyNotes'].some(key => input[key] !== undefined && typeof input[key] !== 'string') ||
        (input.policyExpiresAt !== undefined && (typeof input.policyExpiresAt !== 'number' || !Number.isFinite(input.policyExpiresAt)))) {
        throw new Error('Invalid evaluation fields');
      }
      if ((input.outcome === 'matched' && (!this.nonEmpty(input.policyId) || input.policyStatus === 'unconfigured')) ||
        (input.outcome === 'no_match' && (input.policyId !== undefined || input.policyStatus !== 'unconfigured' ||
          input.alertOnDetection || input.automateGateAccess || input.restrictEntry))) throw new Error('Inconsistent evaluation outcome');
      return input;
    } catch { throw new ConflictException('Invalid retained policy evaluation'); }
  }

  private assertAssociation(stored: LprDoc, input: { inputDigest: string; cameraId: string; agentId?: string; normalizedPlateText: string; ts: number; siteId: unknown }) {
    if (stored.policyEvaluation) {
      if (this.validateEvaluation(stored.policyEvaluation).inputDigest !== input.inputDigest) throw new ConflictException('Recognition identity conflicts with committed input');
    } else if (stored.ts !== input.ts || stored.cameraId !== input.cameraId ||
      normalizePlateText(String(stored.normalizedPlateText ?? stored.plateText ?? '')) !== input.normalizedPlateText ||
      (stored.agentId && input.agentId && stored.agentId !== input.agentId) ||
      (stored.siteId && input.siteId && stored.siteId !== input.siteId)) {
      throw new ConflictException('Legacy recognition identity conflicts with retained input');
    }
  }

  private policyFields(policy: LprDoc | null) {
    return {
      policyStatus: this.derivePolicyMode(policy), policyId: this.policyId(policy),
      alertOnDetection: policy?.alertOnDetection === true || policy?.mode === 'monitor',
      automateGateAccess: policy?.automateGateAccess === true || policy?.mode === 'auto_allow',
      restrictEntry: policy?.restrictEntry === true || policy?.mode === 'restrict',
      alertTypeKey: this.nonEmpty(policy?.alertTypeKey), severity: this.nonEmpty(policy?.severity),
      policyNotes: this.nonEmpty(policy?.notes),
      policyExpiresAt: typeof policy?.expiresAt === 'number' && Number.isFinite(policy.expiresAt) ? policy.expiresAt : undefined,
    };
  }

  private evaluationFields(evaluation: LprDoc) {
    const { schemaVersion, basis, scopeBasis, evaluatedAt, inputDigest, outcome, ...fields } = evaluation;
    return fields;
  }

  private nonEmpty(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private numberValue(value: unknown): number | undefined {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  private resolveTimestamp(event: Record<string, unknown>) {
    const numericTs = this.numberValue(event.ts);
    if (numericTs !== undefined) return numericTs;
    const numericTimestamp = this.numberValue(event.timestamp);
    if (numericTimestamp !== undefined) return numericTimestamp;
    const occurredAt = this.nonEmpty(event.occurredAt);
    if (!occurredAt) return Number.NaN;
    return Date.parse(occurredAt);
  }

  private resolvePlateText(event: Record<string, unknown>) {
    return this.nonEmpty(event.plateText) ?? this.nonEmpty(this.recordValue(event.plate, 'text'));
  }

  private resolveConfidence(event: Record<string, unknown>) {
    return (
      this.numberValue(event.confidence) ??
      this.numberValue(this.recordValue(event.plate, 'confidence')) ??
      0
    );
  }

  private recordValue(value: unknown, key: string) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    return (value as Record<string, unknown>)[key];
  }

  private referenceId(value: unknown) {
    return this.nonEmpty(this.recordValue(value, 'id'));
  }

  private referenceName(value: unknown) {
    return this.nonEmpty(this.recordValue(value, 'name'));
  }

  private resolveMediaUrl(value: unknown) {
    const publicUrl =
      this.nonEmpty(this.recordValue(value, 'publicUrl')) ??
      this.nonEmpty(this.recordValue(value, 'url'));
    if (publicUrl) return publicUrl;
    const bucket = this.nonEmpty(this.recordValue(value, 'bucket'));
    const objectKey = this.nonEmpty(this.recordValue(value, 'objectKey'));
    return bucket && objectKey ? `gs://${bucket}/${objectKey}` : undefined;
  }

  private deriveSourceEventId(input: {
    tenantId?: string;
    cameraId?: string;
    agentId?: string;
    plateText?: string;
    ts: number;
  }) {
    if (!input.tenantId || !input.cameraId || !input.plateText || !Number.isFinite(input.ts)) {
      return undefined;
    }
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          input.tenantId,
          input.cameraId,
          input.agentId ?? '',
          input.ts,
          normalizePlateText(input.plateText),
        ]),
      )
      .digest('hex');
    return `http-lpr:${digest}`;
  }

  private derivePolicyMode(policy?: LprDoc | null) {
    if (!policy || policy.enabled === false) return 'unconfigured';
    if (policy.restrictEntry === true || policy.mode === 'restrict') return 'restrict';
    if (policy.automateGateAccess === true || policy.mode === 'auto_allow') return 'auto_allow';
    if (policy.alertOnDetection === true || policy.mode === 'monitor') return 'monitor';
    if (policy.mode === 'log_only') return 'log_only';
    return 'log_only';
  }

  private policyId(policy?: LprDoc | null) {
    const id = policy?._id;
    if (typeof id === 'string') return id;
    if (id && typeof id === 'object' && typeof id.toString === 'function') {
      return id.toString();
    }
    return this.nonEmpty(policy?.id);
  }

  private normalizeBbox(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    return value;
  }

  private changedCount(result: { upsertedCount?: number; modifiedCount?: number }) {
    return Number(result.upsertedCount ?? 0) + Number(result.modifiedCount ?? 0);
  }

  private shortHash(value: string) {
    let hash = 0;
    for (let index = 0; index < value.length; index += 1) {
      hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  }
}
