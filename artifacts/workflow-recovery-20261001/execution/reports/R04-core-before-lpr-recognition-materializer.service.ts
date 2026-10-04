import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import type { Model } from 'mongoose';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizePlateText } from '@veyviz/shared/dist/domain/plate-text';
import {
  LNPR_EVENT_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
} from './lpr-read.schemas';

type LprDoc = Record<string, unknown>;

@Injectable()
export class LprRecognitionMaterializer {
  constructor(
    @InjectModel(LNPR_EVENT_MODEL)
    private readonly lnprEventModel: Model<LprDoc>,
    @InjectModel(LPR_VISIT_SESSION_MODEL)
    private readonly visitSessionModel: Model<LprDoc>,
    @Optional()
    @InjectModel(LPR_VEHICLE_POLICY_MODEL)
    private readonly vehiclePolicyModel?: Model<LprDoc>,
  ) {}

  async materialize(payload: Record<string, unknown>) {
    const event = this.normalizePayload(payload);
    const tenantId = this.nonEmpty(event.tenantId);
    const plateText = this.resolvePlateText(event);
    const cameraId =
      this.nonEmpty(event.registryId) ??
      this.nonEmpty(event.cameraId) ??
      this.referenceId(event.camera);
    const agentId = this.nonEmpty(event.agentId) ?? this.referenceId(event.agent);
    const ts = this.resolveTimestamp(event);
    const sourceEventId =
      this.nonEmpty(event.sourceEventId) ??
      this.nonEmpty(event.eventId) ??
      this.nonEmpty(event.id) ??
      this.deriveSourceEventId({ tenantId, cameraId, agentId, plateText, ts });
    if (!tenantId || !sourceEventId || !plateText || !cameraId || !Number.isFinite(ts)) {
      return { materialized: false, reason: 'missing-required-recognition-fields' };
    }

    const normalizedPlateText = normalizePlateText(plateText);
    const policy = await this.findMatchingPolicy(tenantId, normalizedPlateText, ts);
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
      siteId: this.nonEmpty(event.siteId),
      cameraId,
      registryId: this.nonEmpty(event.registryId) ?? cameraId,
      cameraName: this.nonEmpty(event.cameraName) ?? this.referenceName(event.camera),
      agentId,
      zoneId: this.nonEmpty(event.zoneId) ?? this.referenceId(event.zone),
      zoneName: this.nonEmpty(event.zoneName) ?? this.referenceName(event.zone),
      plateText,
      normalizedPlateText,
      confidence: this.resolveConfidence(event),
      direction: this.nonEmpty(event.direction) ?? 'unknown',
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
      recordingUrl,
      recordingDurationSeconds,
      recordingMimeType,
    };

    const lnprResult = await this.lnprEventModel.updateOne(
      { tenantId, sourceEventId },
      {
        $setOnInsert: {
          ...common,
          ts,
        },
      },
      { upsert: true },
    );

    const sessionResult = await this.visitSessionModel.updateOne(
      { tenantId, sourceEventId },
      {
        $setOnInsert: {
          ...common,
          id: sourceEventId,
          entryAt: ts,
          firstDetectionAt: ts,
          latestDetectionAt: ts,
          detectionCount: 1,
          status: 'open',
          policyStatus: this.derivePolicyMode(policy),
          policyId: this.policyId(policy),
          alertOnDetection: policy?.alertOnDetection === true || policy?.mode === 'monitor',
          automateGateAccess: policy?.automateGateAccess === true || policy?.mode === 'auto_allow',
          restrictEntry: policy?.restrictEntry === true || policy?.mode === 'restrict',
          alertTypeKey: this.nonEmpty(policy?.alertTypeKey),
          severity: this.nonEmpty(policy?.severity),
          policyNotes: this.nonEmpty(policy?.notes),
          policyExpiresAt:
            typeof policy?.expiresAt === 'number' && Number.isFinite(policy.expiresAt)
              ? policy.expiresAt
              : undefined,
          snapshots: snapshotUrl ? [{ tag: 'entry', ts, imageUrl: snapshotUrl }] : [],
          entrySnapshot: snapshotUrl ? { tag: 'entry', ts, imageUrl: snapshotUrl } : undefined,
          recording: recordingUrl
            ? {
                source: 'ai-service',
                url: recordingUrl,
                playable: true,
                downloadable: true,
                mimeType: recordingMimeType,
                durationSeconds: recordingDurationSeconds,
              }
            : undefined,
          visitorLog: [],
          operatorActions: [],
        },
      },
      { upsert: true },
    );

    return {
      materialized: true,
      sourceEventIdHash: this.shortHash(sourceEventId),
      lnprUpserted: this.changedCount(lnprResult),
      visitSessionUpserted: this.changedCount(sessionResult),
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
      const deleteResult = await this.visitSessionModel.deleteMany(sessionQuery);
      deletedSessionCount = deleteResult.deletedCount ?? 0;
    }

    const batchSize = Math.max(1, this.numberValue(payload.batchSize) ?? 200);
    const cursor = this.lnprEventModel.find(eventQuery).sort({ ts: 1, _id: 1 }).lean().cursor();
    let processed = 0;
    let batch: LprDoc[] = [];

    for await (const event of cursor) {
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
      deletedSessionCount,
      skipped: false,
      requiresClearExisting: false,
    };
  }

  private normalizePayload(payload: Record<string, unknown>): Record<string, unknown> {
    const body = payload.body;
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      return { ...payload, ...(body as Record<string, unknown>) };
    }
    return payload;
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
      await this.materialize(event);
    }
    return events.length;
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
