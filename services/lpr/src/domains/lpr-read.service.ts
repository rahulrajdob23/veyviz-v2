import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import {
  LNPR_EVENT_MODEL,
  LPR_PURPOSE_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
} from './lpr-read.schemas';
import type {
  LprScopedReadMessage,
  LprVehiclePolicyListMessage,
  LprVisitSessionMessage,
  LprVisitSessionsMessage,
} from './lpr-read.types';
import { LprWorkflowStore } from '../workflow/lpr-workflow.store';

type LprDoc = Record<string, unknown>;
type NumberRangeFilter = { $gte?: number; $lte?: number };
type RecordingDoc = {
  source?: unknown;
  url?: unknown;
  playable?: unknown;
  downloadable?: unknown;
  mimeType?: unknown;
  durationSeconds?: unknown;
};

const POLICY_MODES = ['log_only', 'monitor', 'restrict', 'auto_allow'] as const;

@Injectable()
export class LprReadService {
  constructor(
    @InjectModel(LNPR_EVENT_MODEL)
    private readonly lnprEventModel: Model<LprDoc>,
    @InjectModel(LPR_VISIT_SESSION_MODEL)
    private readonly visitSessionModel: Model<LprDoc>,
    @InjectModel(LPR_VEHICLE_POLICY_MODEL)
    private readonly vehiclePolicyModel: Model<LprDoc>,
    @InjectModel(LPR_PURPOSE_MODEL)
    private readonly purposeModel: Model<LprDoc>,
    private readonly workflowStore: LprWorkflowStore,
  ) {}

  async getLnprEvents(payload: LprScopedReadMessage) {
    const tenantId = this.requireTenant(payload);
    const pageNumber = Math.max(Number(payload.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(payload.limit) || 50, 1), 200);
    const cameraFilter = this.buildLnprCameraFilter(
      payload.cameraId,
      payload.allowedCameraIds,
      payload.agentId,
    );
    if (cameraFilter === null) {
      return { data: [], meta: { page: pageNumber, limit: pageSize, total: 0 } };
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'ts', payload.from, payload.to);

    const total = await this.lnprEventModel.countDocuments(filter);
    const items = await this.lnprEventModel
      .find(filter)
      .sort({ ts: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .lean();

    return {
      data: items.map((item) => ({
        id: String(item.id ?? item._id ?? `${item.cameraId}-${item.ts}`),
        tenantId: item.tenantId,
        cameraId: item.cameraId,
        cameraName: item.cameraName,
        agentId: item.agentId,
        zoneId: item.zoneId,
        zoneName: item.zoneName,
        ts: new Date(Number(item.ts)).toISOString(),
        plateText: item.plateText,
        confidence: item.confidence,
        direction: item.direction,
        bbox: item.bbox,
        watchlistStatus: item.watchlistStatus,
        watchlistLabel: item.watchlistLabel,
        vehicleClass: item.vehicleClass,
      })),
      meta: { page: pageNumber, limit: pageSize, total },
    };
  }

  async getLnprStats(payload: LprScopedReadMessage) {
    const tenantId = this.requireTenant(payload);
    const cameraFilter = this.buildLnprCameraFilter(
      payload.cameraId,
      payload.allowedCameraIds,
      payload.agentId,
    );
    if (cameraFilter === null) {
      return this.emptyLnprStats();
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'ts', payload.from, payload.to);

    const [result] = await this.lnprEventModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalDetections: { $sum: 1 },
          uniquePlates: { $addToSet: '$plateText' },
          watchlistHits: {
            $sum: { $cond: [{ $eq: ['$watchlistStatus', 'blacklisted'] }, 1, 0] },
          },
          whitelisted: {
            $sum: { $cond: [{ $eq: ['$watchlistStatus', 'whitelisted'] }, 1, 0] },
          },
          unknown: {
            $sum: { $cond: [{ $eq: ['$watchlistStatus', 'unknown'] }, 1, 0] },
          },
          inbound: {
            $sum: { $cond: [{ $eq: ['$direction', 'inbound'] }, 1, 0] },
          },
          outbound: {
            $sum: { $cond: [{ $eq: ['$direction', 'outbound'] }, 1, 0] },
          },
          unknownDirection: {
            $sum: { $cond: [{ $eq: ['$direction', 'unknown'] }, 1, 0] },
          },
          cameraIds: { $addToSet: '$cameraId' },
        },
      },
      {
        $project: {
          _id: 0,
          totalDetections: 1,
          uniquePlates: { $size: '$uniquePlates' },
          watchlistHits: 1,
          whitelisted: 1,
          unknown: 1,
          inbound: 1,
          outbound: 1,
          unknownDirection: 1,
          cameraCount: { $size: '$cameraIds' },
        },
      },
    ]);

    return result ? { ...this.emptyLnprStats(), ...result } : this.emptyLnprStats();
  }

  async getLprVisitSessions(payload: LprVisitSessionsMessage) {
    const tenantId = this.requireTenant(payload);
    const pageNumber = Math.max(Number(payload.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(payload.limit) || 20, 1), 100);
    const cameraFilter = this.buildLnprCameraFilter(
      payload.cameraId,
      payload.allowedCameraIds,
      payload.agentId,
    );
    if (cameraFilter === null) {
      return { data: [], meta: { page: pageNumber, limit: pageSize, total: 0 } };
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'entryAt', payload.from, payload.to);
    if (payload.plateText?.trim()) {
      const normalizedPlateText = this.normalizePlateText(payload.plateText);
      if (normalizedPlateText) {
        filter.normalizedPlateText = {
          $regex: escapeRegExp(normalizedPlateText),
          $options: 'i',
        };
      }
    }

    const total = await this.visitSessionModel.countDocuments(filter);
    const items = await this.visitSessionModel
      .find(filter)
      .sort({ entryAt: -1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .lean();

    return {
      data: items.map((item) => this.serializeVisitSession(item)),
      meta: { page: pageNumber, limit: pageSize, total },
    };
  }

  async getLprVisitSession(payload: LprVisitSessionMessage) {
    const tenantId = this.requireTenant(payload);
    const filter: LprDoc = {
      tenantId,
      $or: this.buildIdOr(payload.id),
      ...this.buildAllowedCameraFilter(payload.allowedCameraIds),
    };
    const item = await this.visitSessionModel.findOne(filter).lean();
    if (!item) {
      throw new NotFoundException(`LPR visit session "${payload.id}" not found`);
    }
    return this.serializeVisitSession(item);
  }

  async getLprVisitSummary(payload: LprScopedReadMessage) {
    const tenantId = this.requireTenant(payload);
    const cameraFilter = this.buildLnprCameraFilter(
      payload.cameraId,
      payload.allowedCameraIds,
      payload.agentId,
    );
    if (cameraFilter === null) {
      return this.emptyVisitSummary();
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'entryAt', payload.from, payload.to);

    const [result] = await this.visitSessionModel.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalVisits: { $sum: 1 },
          uniqueVehicles: { $addToSet: '$normalizedPlateText' },
          monitoredHits: {
            $sum: { $cond: [{ $eq: ['$policyStatus', 'monitor'] }, 1, 0] },
          },
          restrictedHits: {
            $sum: { $cond: [{ $eq: ['$policyStatus', 'restrict'] }, 1, 0] },
          },
          avgDwellSeconds: {
            $avg: {
              $cond: [{ $gt: ['$durationSeconds', 0] }, '$durationSeconds', '$$REMOVE'],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalVisits: 1,
          uniqueVehicles: { $size: '$uniqueVehicles' },
          monitoredHits: 1,
          restrictedHits: 1,
          averageDwellMinutes: {
            $round: [{ $divide: [{ $ifNull: ['$avgDwellSeconds', 0] }, 60] }, 1],
          },
        },
      },
    ]);

    const summary = result ? { ...this.emptyVisitSummary(), ...result } : this.emptyVisitSummary();
    await this.workflowStore.upsertProjection({
      tenantId,
      projectionKey: 'lpr.visit-summary',
      sourceCursor: this.buildVisitSummaryProjectionCursor(payload, tenantId),
      payload: summary,
    });
    return summary;
  }

  async listLprVehiclePolicies(payload: LprVehiclePolicyListMessage) {
    const tenantId = this.requireTenant(payload);
    const filter: LprDoc = { tenantId };
    if (
      payload.query?.mode &&
      POLICY_MODES.includes(payload.query.mode as (typeof POLICY_MODES)[number])
    ) {
      filter.mode = payload.query.mode;
    }
    if (payload.query?.enabled === 'true' || payload.query?.enabled === 'false') {
      filter.enabled = payload.query.enabled === 'true';
    }
    if (payload.query?.q?.trim()) {
      const normalizedPlateText = this.normalizePlateText(payload.query.q);
      filter.$or = [
        { normalizedPlateText: { $regex: normalizedPlateText, $options: 'i' } },
        { plateText: { $regex: payload.query.q.trim(), $options: 'i' } },
      ];
    }

    const items = await this.vehiclePolicyModel
      .find(filter)
      .sort({ updatedAt: -1, plateText: 1 })
      .lean();
    return { data: items.map((item) => this.serializePolicy(item)) };
  }

  async listLprPurposes(payload: { tenantId: string }) {
    const tenantId = this.requireTenant(payload);
    const items = await this.purposeModel
      .find({ tenantId })
      .sort({ sortOrder: 1, label: 1 })
      .lean();
    return { data: items.map((item) => this.serializePurpose(item)) };
  }

  private addRangeFilter(filter: LprDoc, field: string, from?: string, to?: string) {
    const range: NumberRangeFilter = {};
    const fromValue = parseTimeFilter(from);
    const toValue = parseTimeFilter(to);
    if (fromValue !== undefined) range.$gte = fromValue;
    if (toValue !== undefined) range.$lte = toValue;
    if (range.$gte !== undefined || range.$lte !== undefined) {
      filter[field] = range;
    }
  }

  private emptyLnprStats() {
    return {
      totalDetections: 0,
      uniquePlates: 0,
      watchlistHits: 0,
      whitelisted: 0,
      unknown: 0,
      inbound: 0,
      outbound: 0,
      unknownDirection: 0,
      cameraCount: 0,
    };
  }

  private emptyVisitSummary() {
    return {
      totalVisits: 0,
      uniqueVehicles: 0,
      monitoredHits: 0,
      restrictedHits: 0,
      averageDwellMinutes: 0,
    };
  }

  private buildLnprCameraFilter(
    cameraId?: string,
    allowedCameraIds?: string[],
    agentId?: string,
  ): LprDoc | null {
    if (cameraId) {
      const scopedCameraIds = this.limitToAllowedCameraIds([cameraId], allowedCameraIds);
      if (Array.isArray(allowedCameraIds) && scopedCameraIds.length === 0) {
        return null;
      }
      return {
        cameraId: { $in: scopedCameraIds },
        ...(agentId ? { agentId } : {}),
      };
    }

    return {
      ...this.buildAllowedCameraFilter(allowedCameraIds),
      ...(agentId ? { agentId } : {}),
    };
  }

  private buildAllowedCameraFilter(allowedCameraIds?: string[]) {
    const expandedAllowedCameraIds = this.limitToAllowedCameraIds(
      allowedCameraIds,
      allowedCameraIds,
    );
    if (!Array.isArray(allowedCameraIds)) {
      return {};
    }
    return {
      cameraId:
        expandedAllowedCameraIds.length > 0 ? { $in: expandedAllowedCameraIds } : { $in: [] },
    };
  }

  private limitToAllowedCameraIds(cameraIds: string[] | undefined, allowedCameraIds?: string[]) {
    const expandedCameraIds = expandCameraIds(cameraIds);
    if (!Array.isArray(allowedCameraIds)) {
      return expandedCameraIds;
    }
    const allowedSet = new Set(expandCameraIds(allowedCameraIds));
    return expandedCameraIds.filter((cameraId) => allowedSet.has(cameraId));
  }

  private buildIdOr(id: string) {
    const candidates: LprDoc[] = [{ id }];
    if (/^[a-f\d]{24}$/i.test(id)) {
      candidates.push({ _id: id });
    }
    return candidates;
  }

  private normalizePlateText(value?: string | null) {
    return (value ?? '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  private serializePurpose(item: LprDoc) {
    return {
      id: String(item.id ?? item._id ?? ''),
      label: String(item.label ?? ''),
      enabled: item.enabled !== false,
      sortOrder: Number(item.sortOrder ?? 0) || 0,
    };
  }

  private serializePolicy(item: LprDoc) {
    return {
      id: String(item.id ?? item._id ?? ''),
      plateText: String(item.plateText ?? ''),
      normalizedPlateText: String(item.normalizedPlateText ?? ''),
      mode: this.deriveLegacyPolicyMode({
        alertOnDetection: item.alertOnDetection === true || item.mode === 'monitor',
        automateGateAccess: item.automateGateAccess === true || item.mode === 'auto_allow',
        restrictEntry: item.restrictEntry === true || item.mode === 'restrict',
      }),
      enabled: item.enabled !== false,
      alertOnDetection: item.alertOnDetection === true || item.mode === 'monitor',
      automateGateAccess: item.automateGateAccess === true || item.mode === 'auto_allow',
      restrictEntry: item.restrictEntry === true || item.mode === 'restrict',
      alertTypeKey: nonEmptyString(item.alertTypeKey),
      severity: nonEmptyString(item.severity),
      notes: nonEmptyString(item.notes),
      expiresAt: numberToIso(item.expiresAt),
      createdBy: nonEmptyString(item.createdBy),
      updatedBy: nonEmptyString(item.updatedBy),
      createdAt: dateLikeToIso(item.createdAt),
      updatedAt: dateLikeToIso(item.updatedAt),
    };
  }

  private serializeVisitSession(item: LprDoc) {
    const snapshots = Array.isArray(item.snapshots)
      ? item.snapshots
          .map((snapshot) => {
            const value = snapshot as LprDoc;
            const imageUrl = nonEmptyString(value?.imageUrl);
            const ts = Number(value?.ts);
            const tag = nonEmptyString(value?.tag) ?? '';
            if (!imageUrl || !Number.isFinite(ts) || !['entry', 'exit', 'pass'].includes(tag)) {
              return null;
            }
            return { tag, ts: new Date(ts).toISOString(), imageUrl };
          })
          .filter(Boolean)
      : [];

    const entrySnapshot = snapshots.find((snapshot) => snapshot?.tag === 'entry') ?? undefined;
    const exitSnapshot = snapshots.find((snapshot) => snapshot?.tag === 'exit') ?? undefined;
    const firstDetectionAtValue = Number(item.firstDetectionAt ?? item.entryAt);
    const latestDetectionAtValue = Number(item.latestDetectionAt ?? item.exitAt ?? item.entryAt);
    const detectionCountValue = Number(item.detectionCount);
    const recording =
      item.recording && typeof item.recording === 'object'
        ? (item.recording as RecordingDoc)
        : null;
    const visitorLogEntries = Array.isArray(item.visitorLog) ? item.visitorLog : [];
    const operatorActionEntries = Array.isArray(item.operatorActions) ? item.operatorActions : [];

    return {
      id: String(item.id ?? item._id ?? ''),
      siteId: nonEmptyString(item.siteId),
      plateText: String(item.plateText ?? ''),
      normalizedPlateText: String(item.normalizedPlateText ?? ''),
      cameraId: String(item.cameraId ?? ''),
      cameraName: nonEmptyString(item.cameraName),
      agentId: String(item.agentId ?? ''),
      zoneId: nonEmptyString(item.zoneId),
      zoneName: nonEmptyString(item.zoneName),
      entryAt: new Date(Number(item.entryAt ?? Date.now())).toISOString(),
      firstDetectionAt: Number.isFinite(firstDetectionAtValue)
        ? new Date(firstDetectionAtValue).toISOString()
        : undefined,
      latestDetectionAt: Number.isFinite(latestDetectionAtValue)
        ? new Date(latestDetectionAtValue).toISOString()
        : undefined,
      detectionCount:
        Number.isFinite(detectionCountValue) && detectionCountValue > 0
          ? Math.round(detectionCountValue)
          : snapshots.length || 1,
      exitAt: numberToIso(item.exitAt),
      durationSeconds:
        typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds)
          ? item.durationSeconds
          : undefined,
      status: String(item.status ?? 'open'),
      policyStatus: String(item.policyStatus ?? 'unconfigured'),
      policyId: nonEmptyString(item.policyId),
      alertOnDetection: item.alertOnDetection === true,
      automateGateAccess: item.automateGateAccess === true,
      restrictEntry: item.restrictEntry === true,
      alertTypeKey: nonEmptyString(item.alertTypeKey),
      severity: nonEmptyString(item.severity),
      policyNotes: nonEmptyString(item.policyNotes),
      policyExpiresAt: numberToIso(item.policyExpiresAt),
      confidence: Number(item.confidence ?? 0) || 0,
      direction: String(item.direction ?? 'unknown'),
      vehicleClass: nonEmptyString(item.vehicleClass),
      aiRuleId: nonEmptyString(item.aiRuleId),
      aiRuleGeometryId: nonEmptyString(item.aiRuleGeometryId),
      aiRuleLineId: nonEmptyString(item.aiRuleLineId),
      criteriaHash: nonEmptyString(item.criteriaHash),
      criteriaRevisionId: nonEmptyString(item.criteriaRevisionId),
      sourceEventId: nonEmptyString(item.sourceEventId),
      calibrationVersion:
        typeof item.calibrationVersion === 'number' && Number.isFinite(item.calibrationVersion)
          ? item.calibrationVersion
          : undefined,
      topologyCursor: nonEmptyString(item.topologyCursor),
      watchlistStatus: nonEmptyString(item.watchlistStatus) ?? 'unknown',
      watchlistLabel: nonEmptyString(item.watchlistLabel),
      lastSeenCameraId: nonEmptyString(item.lastSeenCameraId),
      pairingReason: nonEmptyString(item.pairingReason),
      entrySnapshot,
      exitSnapshot,
      snapshots,
      recording: recording
        ? {
            source: typeof recording.source === 'string' ? recording.source : 'ai-service',
            url: String(recording.url ?? ''),
            playable: recording.playable !== false,
            downloadable: recording.downloadable !== false,
            mimeType: nonEmptyString(recording.mimeType),
            durationSeconds:
              typeof recording.durationSeconds === 'number' &&
              Number.isFinite(recording.durationSeconds)
                ? recording.durationSeconds
                : undefined,
          }
        : undefined,
      visitorLog: visitorLogEntries.map((entry: LprDoc) => ({
        id: String(entry.id ?? ''),
        plateText: String(item.plateText ?? ''),
        cameraId: String(item.cameraId ?? ''),
        visitId: String(item.id ?? item._id ?? ''),
        purpose: nonEmptyString(entry.purpose),
        destination: nonEmptyString(entry.destination),
        passengerCount: typeof entry.passengerCount === 'number' ? entry.passengerCount : undefined,
        expectedDuration: nonEmptyString(entry.expectedDuration),
        contactName: nonEmptyString(entry.contactName),
        contactPhone: nonEmptyString(entry.contactPhone),
        badgeRef: nonEmptyString(entry.badgeRef),
        notes: nonEmptyString(entry.notes),
        createdAt:
          typeof entry.createdAt === 'number'
            ? new Date(entry.createdAt).toISOString()
            : new Date().toISOString(),
        createdBy: nonEmptyString(entry.createdBy),
        createdBySubject: nonEmptyString(entry.createdBySubject),
      })),
      operatorActions: operatorActionEntries.map((entry: LprDoc) => ({
        id: String(entry?.id ?? ''),
        action: typeof entry?.action === 'string' ? entry.action : '',
        reason: nonEmptyString(entry?.reason),
        notes: nonEmptyString(entry?.notes),
        createdAt:
          typeof entry?.createdAt === 'number'
            ? new Date(entry.createdAt).toISOString()
            : new Date().toISOString(),
        createdBy: nonEmptyString(entry?.createdBy),
        createdBySubject: nonEmptyString(entry?.createdBySubject),
      })),
      createdAt: dateLikeToIso(item.createdAt),
      updatedAt: dateLikeToIso(item.updatedAt),
    };
  }

  private deriveLegacyPolicyMode(input: {
    alertOnDetection?: boolean;
    automateGateAccess?: boolean;
    restrictEntry?: boolean;
  }) {
    if (input.automateGateAccess) return 'auto_allow';
    if (input.restrictEntry) return 'restrict';
    if (input.alertOnDetection) return 'monitor';
    return 'log_only';
  }

  private requireTenant(payload: { tenantId?: string | null }) {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private buildVisitSummaryProjectionCursor(payload: LprScopedReadMessage, tenantId: string) {
    return [
      tenantId,
      `agent=${payload.agentId ?? '*'}`,
      `camera=${payload.cameraId ?? '*'}`,
      `allowed=${
        Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds.join(',') : '*'
      }`,
      `from=${payload.from ?? '*'}`,
      `to=${payload.to ?? '*'}`,
    ].join('|');
  }
}

function parseTimeFilter(value?: string) {
  if (!value?.trim()) return undefined;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function expandCameraIds(cameraIds?: string[]) {
  if (!Array.isArray(cameraIds)) return [];
  const expanded = new Set<string>();
  for (const value of cameraIds) {
    const trimmed = value?.trim();
    if (!trimmed) continue;
    expanded.add(trimmed);
    expanded.add(trimmed.toLowerCase());
  }
  return [...expanded];
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nonEmptyString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function numberToIso(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? new Date(value).toISOString()
    : undefined;
}

function dateLikeToIso(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return numberToIso(value);
}
