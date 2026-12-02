import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { Model } from 'mongoose';
import { readFileSync } from 'node:fs';
import { defaultIfEmpty, firstValueFrom, timeout } from 'rxjs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizePlateText } from '@veyviz/shared/dist/domain/plate-text';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {
  LNPR_EVENT_MODEL,
  LPR_PURPOSE_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
  LprPolicyEvaluationSchema,
} from './lpr-read.schemas';
import type {
  LprScopedReadMessage,
  LprVehiclePolicyListMessage,
  LprVisitSessionMessage,
  LprVisitSessionsMessage,
  LprVisitSnapshotMediaMessage,
} from './lpr-read.types';
import { LprWorkflowStore } from '../workflow/lpr-workflow.store';
import { reportOwnerSummaryRequestSchema, lprReportSummarySchema } from '@veyviz/contracts';
import { listReportSiteCameras, resolveReportOwnerScope } from '@veyviz/shared/dist/domain/report-owner-scope';

type LprDoc = Record<string, unknown>;
type VisitSnapshotKind = 'entry' | 'exit';
type NumberRangeFilter = { $gte?: number; $lte?: number };
const POLICY_MODES = ['log_only', 'monitor', 'restrict', 'auto_allow'] as const;
const VISIT_OUTCOMES = new Set([
  'opened', 'repeated_entry', 'closed', 'direction_unresolved', 'ambiguous_open_visit', 'event_order_unresolved', 'unmatched_exit',
]);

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
    @Optional() alertsClient?: Pick<ClientProxy, 'send'>,
    @Optional() recordingsClient?: Pick<ClientProxy, 'send'>,
    @Optional() topologyClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.topologyClient = topologyClient ?? createInternalTcpClient({
      hostEnvKeys: ['TOPOLOGY_SERVICE_HOST'], portEnvKeys: ['TOPOLOGY_SERVICE_PORT'], defaultHost: 'topology-service',
    });
    this.alertsClient =
      alertsClient ??
      createInternalTcpClient({
        hostEnvKeys: ['ALERTS_SERVICE_HOST'],
        portEnvKeys: ['ALERTS_SERVICE_PORT'],
        defaultHost: 'alerts-service',
      });
    this.recordingsClient =
      recordingsClient ??
      createInternalTcpClient({
        hostEnvKeys: ['RECORDINGS_SERVICE_HOST'],
        portEnvKeys: ['RECORDINGS_SERVICE_PORT'],
        defaultHost: 'recordings-service',
      });
  }

  private readonly alertsClient: Pick<ClientProxy, 'send'>;
  private readonly recordingsClient: Pick<ClientProxy, 'send'>;
  private readonly topologyClient: Pick<ClientProxy, 'send'>;

  private async scopedCameraFilter(payload: LprScopedReadMessage): Promise<LprDoc | null> {
    if (!payload.siteId?.trim()) {
      return this.buildLnprCameraFilter(payload.cameraId, payload.allowedCameraIds, payload.agentId);
    }
    if (!Array.isArray(payload.allowedCameraIds) || payload.allowedCameraIds.length === 0) return null;
    const siteId = payload.siteId.trim();
    const { keys } = await listReportSiteCameras({ tenantId: this.requireTenant(payload), siteId }, (cmd, body) =>
      firstValueFrom(this.topologyClient.send({ cmd }, { ...body, internalToken: payload.internalToken })
        .pipe(timeout(2_000), defaultIfEmpty(undefined))));
    const allowed = new Set(payload.allowedCameraIds);
    const requested = payload.cameraId?.trim();
    const cameraIds = [...keys].filter(([id, aliases]) =>
      (allowed.has(id) || aliases.some((key) => allowed.has(key))) &&
      (!requested || aliases.includes(requested))).flatMap(([, aliases]) => aliases);
    if (cameraIds.length === 0) return null;
    return { cameraId: { $in: cameraIds }, ...(payload.agentId ? { agentId: payload.agentId } : {}),
      $or: [{ siteId }, { siteId: { $exists: false } }, { siteId: null }] };
  }

  async getReportSummary(payload: unknown) {
    const request = reportOwnerSummaryRequestSchema.parse(payload);
    const resolved = await resolveReportOwnerScope(request, (cmd, body) => firstValueFrom(
      this.topologyClient.send({ cmd }, { ...body, internalToken: request.internalToken })
        .pipe(timeout(2_000), defaultIfEmpty(undefined)),
    ));
    const capturedAt = new Date().toISOString();
    const current = { capturedAt, dataThrough: null, completeness: 'complete' as const, basis: 'current_tenant_policy_inventory', reason: null };
    const retained = { capturedAt, dataThrough: null, completeness: resolved.scope.cameraIds.length ? 'partial' as const : 'complete' as const,
      basis: 'retained_owner_records', reason: resolved.scope.cameraIds.length ? 'Retained history has no completeness watermark or retention coverage proof.' : null };
    const byMode = { log_only: 0, monitor: 0, restrict: 0, auto_allow: 0, unknown: 0 };
    const policyRows = await this.vehiclePolicyModel.aggregate([{ $match: { tenantId: request.tenantId } },
      { $group: { _id: '$mode', count: { $sum: 1 } } }]).option({ maxTimeMS: 2_000 });
    for (const row of policyRows) {
      const key = Object.prototype.hasOwnProperty.call(byMode, row._id) ? row._id as keyof typeof byMode : 'unknown';
      byMode[key] += row.count;
    }
    let totalVisits = 0;
    let events = 0;
    let distinctVisits = 0;
    let distinctActors = 0;
    let unknownActorEvents = 0;
    let policyHits: Record<string, unknown> = { capturedAt, dataThrough: null, completeness: 'unavailable',
      basis: 'historical_policy_evaluations_not_retained',
      reason: 'No valid immutable first-commit policy observations are retained for the selected recognition occurrence window; earlier or invalid records cannot establish policy hits.' };
    const byDecision = { denied_entry: 0, authorized_once: 0, authorized_by_manager: 0, false_read: 0, escalated: 0, resolved: 0, unknown: 0 };
    if (resolved.cameraKeys.length) {
      const match = { tenantId: request.tenantId, ...(request.siteId === 'all'
        ? { $or: resolved.siteCameraKeys.map(({ siteId, cameraKeys }) => ({ siteId, cameraId: { $in: cameraKeys } })) }
        : { siteId: request.siteId, cameraId: { $in: resolved.cameraKeys } }) };
      const visits = await this.visitSessionModel.aggregate([{ $match: { ...match,
        entryAt: { $gte: request.from, $lt: request.to } } }, { $count: 'total' }]).option({ maxTimeMS: 2_000 });
      totalVisits = visits[0]?.total ?? 0;
      const [decisions] = await this.visitSessionModel.aggregate([
        { $match: { ...match, operatorActions: { $elemMatch: { action: 'visit_decision', createdAt: { $gte: request.from, $lt: request.to } } } } },
        { $unwind: { path: '$operatorActions', includeArrayIndex: 'actionIndex' } },
        { $match: { 'operatorActions.action': 'visit_decision', 'operatorActions.createdAt': { $gte: request.from, $lt: request.to } } },
        { $group: { _id: { visit: { $ifNull: ['$id', '$_id'] }, identity: { $ifNull: ['$operatorActions.id',
          { $cond: [{ $and: [{ $ne: [{ $ifNull: ['$operatorActions.idempotencyKey', ''] }, ''] },
            { $ne: [{ $ifNull: ['$operatorActions.principalId', ''] }, ''] }] },
          { key: '$operatorActions.idempotencyKey', principal: '$operatorActions.principalId' }, '$actionIndex'] }] } },
          decision: { $first: '$operatorActions.decision' },
          principals: { $addToSet: { $cond: [{ $eq: [{ $type: '$operatorActions.principalId' }, 'string'] },
            { $trim: { input: '$operatorActions.principalId' } }, ''] } } } },
        // Conflicting or absent identities stay unknown; body/display identities are not authority.
        { $set: { principal: { $cond: [{ $eq: [{ $size: '$principals' }, 1] },
          { $arrayElemAt: ['$principals', 0] }, ''] } } },
        { $facet: { totals: [{ $group: { _id: null, events: { $sum: 1 }, visits: { $addToSet: '$_id.visit' },
          principals: { $addToSet: '$principal' }, unknownActorEvents: { $sum: { $cond: [{ $eq: ['$principal', ''] }, 1, 0] } } } }],
          categories: [{ $group: { _id: '$decision', count: { $sum: 1 } } }] } },
      ]).option({ maxTimeMS: 2_000 });
      events = decisions?.totals[0]?.events ?? 0;
      distinctVisits = decisions?.totals[0]?.visits.length ?? 0;
      distinctActors = (decisions?.totals[0]?.principals ?? []).filter((principal: unknown) =>
        typeof principal === 'string' && principal.length > 0).length;
      unknownActorEvents = decisions?.totals[0]?.unknownActorEvents ?? 0;
      for (const row of decisions?.categories ?? []) {
        const key = Object.prototype.hasOwnProperty.call(byDecision, row._id) ? row._id as keyof typeof byDecision : 'unknown';
        byDecision[key] += row.count;
      }
      policyHits = await this.summarizePolicyObservations(match, request.from, request.to, capturedAt, policyHits);
    }
    return lprReportSummarySchema.parse({ scope: resolved.scope,
      policies: { ...current, attribution: 'tenant_wide', total: Object.values(byMode).reduce((sum, n) => sum + n, 0), byMode },
      visits: { ...retained, basis: 'entry_time_retained_visits', total: totalVisits },
      decisions: { ...retained, basis: 'decision_time_retained_operator_actions', events, distinctVisits, byDecision },
      actors: { ...retained, basis: 'decision_time_retained_principals', events, distinctActors, unknownActorEvents },
      policyHits,
    });
  }

  private async summarizePolicyObservations(match: Record<string, unknown>, from: number, to: number,
    capturedAt: string, unavailable: Record<string, unknown>) {
    const string = (path: string) => ({ $cond: [{ $eq: [{ $type: path }, 'string'] }, path, ''] });
    const evaluatedAt = '$policyEvaluation.evaluatedAt';
    const valid = { $and: [
      { $gt: [{ $strLenCP: { $trim: { input: string('$sourceEventId') } } }, 0] },
      { $eq: ['$policyEvaluation.schemaVersion', 1] },
      { $eq: ['$policyEvaluation.basis', 'current_policy_at_first_recognition_commit'] },
      { $eq: ['$policyEvaluation.scopeBasis', 'topology_at_first_processing'] },
      { $regexMatch: { input: string('$policyEvaluation.inputDigest'), regex: '^[a-f0-9]{64}$' } },
      { $ne: [string(evaluatedAt), ''] },
      { $eq: [string(evaluatedAt), { $dateToString: { date: { $convert: { input: string(evaluatedAt), to: 'date', onError: null } },
        format: '%Y-%m-%dT%H:%M:%S.%LZ', timezone: 'UTC', onNull: '' } }] },
      ...['alertOnDetection', 'automateGateAccess', 'restrictEntry'].map(key => ({ $eq: [{ $type: '$policyEvaluation.' + key }, 'bool'] })),
      ...['policyId', 'alertTypeKey', 'severity', 'policyNotes'].map(key => ({ $in: [{ $type: '$policyEvaluation.' + key }, ['missing', 'string']] })),
      { $or: [{ $eq: [{ $type: '$policyEvaluation.policyExpiresAt' }, 'missing'] }, { $and: [
        { $in: [{ $type: '$policyEvaluation.policyExpiresAt' }, ['double', 'int', 'long', 'decimal']] },
        { $gt: ['$policyEvaluation.policyExpiresAt', -Infinity] }, { $lt: ['$policyEvaluation.policyExpiresAt', Infinity] },
      ] }] },
      { $eq: [{ $size: { $setDifference: [{ $map: { input: { $objectToArray: { $cond: [
        { $eq: [{ $type: '$policyEvaluation' }, 'object'] }, '$policyEvaluation', {}] } }, as: 'field', in: '$$field.k' } },
        Object.keys(LprPolicyEvaluationSchema.paths)] } }, 0] },
      { $or: [
        { $and: [{ $eq: ['$policyEvaluation.outcome', 'matched'] }, { $in: ['$policyEvaluation.policyStatus', [...POLICY_MODES]] },
          { $gt: [{ $strLenCP: { $trim: { input: string('$policyEvaluation.policyId') } } }, 0] }] },
        { $and: [{ $eq: ['$policyEvaluation.outcome', 'no_match'] }, { $eq: ['$policyEvaluation.policyStatus', 'unconfigured'] },
          { $eq: [{ $type: '$policyEvaluation.policyId' }, 'missing'] },
          ...['alertOnDetection', 'automateGateAccess', 'restrictEntry'].map(key => ({ $eq: ['$policyEvaluation.' + key, false] }))] },
      ] },
    ] };
    const [result] = await this.lnprEventModel.aggregate([
      { $match: { ...match, ts: { $gte: from, $lt: to } } },
      { $group: { _id: { $cond: [{ $gt: [{ $strLenCP: { $trim: { input: string('$sourceEventId') } } }, 0] },
        { $trim: { input: string('$sourceEventId') } }, '$_id'] },
        evaluations: { $addToSet: { $cond: [valid, '$policyEvaluation', null] } } } },
      // Conflicting or mixed legacy/v1 duplicates stay unknown; never select a convenient association.
      { $set: { evaluation: { $cond: [{ $eq: [{ $size: '$evaluations' }, 1] }, { $arrayElemAt: ['$evaluations', 0] }, null] } } },
      { $facet: {
        totals: [{ $group: { _id: null, total: { $sum: 1 },
          evaluated: { $sum: { $cond: [{ $ne: ['$evaluation', null] }, 1, 0] } },
          matched: { $sum: { $cond: [{ $eq: ['$evaluation.outcome', 'matched'] }, 1, 0] } },
          noMatch: { $sum: { $cond: [{ $eq: ['$evaluation.outcome', 'no_match'] }, 1, 0] } },
          unknown: { $sum: { $cond: [{ $eq: ['$evaluation', null] }, 1, 0] } } } }],
        modes: [{ $match: { 'evaluation.outcome': 'matched' } }, { $group: { _id: '$evaluation.policyStatus', count: { $sum: 1 } } }],
        bounds: [{ $match: { evaluation: { $ne: null } } }, { $group: { _id: null,
          from: { $min: '$evaluation.evaluatedAt' }, through: { $max: '$evaluation.evaluatedAt' } } }],
      } },
    ]).option({ maxTimeMS: 2_000 });
    const totals = result?.totals[0];
    if (!totals?.evaluated) return unavailable;
    const byMode = { log_only: 0, monitor: 0, restrict: 0, auto_allow: 0 };
    for (const row of result.modes) byMode[row._id as keyof typeof byMode] = row.count;
    const { _id, ...counts } = totals;
    return { capturedAt, dataThrough: null, completeness: 'partial', basis: 'first_commit_retained_policy_observations',
      reason: 'Counts cover retained valid first-commit policy observations only; earlier, legacy or invalid evaluations remain unknown, and retention completeness is not proven. Policy was observed at first processing, not necessarily in force at recognition occurrence.',
      ...counts, byMode, evaluatedFrom: result.bounds[0].from, evaluatedThrough: result.bounds[0].through };
  }

  async getLnprEvents(payload: LprScopedReadMessage) {
    const tenantId = this.requireTenant(payload);
    const pageNumber = Math.max(Number(payload.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(payload.limit) || 50, 1), 200);
    const cameraFilter = await this.scopedCameraFilter(payload);
    if (cameraFilter === null) {
      return { data: [], meta: { page: pageNumber, limit: pageSize, total: 0 } };
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'ts', payload.from, payload.to);

    const total = await this.lnprEventModel.countDocuments(filter);
    const items = await this.lnprEventModel
      .find(filter)
      .sort({ ts: -1, id: 1, _id: 1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .lean();

    return {
      data: items.map((item) => this.serializeLnprEvent(item, tenantId, payload)),
      meta: { page: pageNumber, limit: pageSize, total },
    };
  }

  async getLnprStats(payload: LprScopedReadMessage) {
    const tenantId = this.requireTenant(payload);
    const cameraFilter = await this.scopedCameraFilter(payload);
    if (cameraFilter === null) {
      return this.emptyLnprStats(tenantId);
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

    return result
      ? { ...this.emptyLnprStats(tenantId), ...result, tenantId }
      : this.emptyLnprStats(tenantId);
  }

  async getLprVisitSessions(payload: LprVisitSessionsMessage) {
    const tenantId = this.requireTenant(payload);
    const pageNumber = Math.max(Number(payload.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(payload.limit) || 20, 1), 100);
    const cameraFilter = await this.scopedCameraFilter(payload);
    if (cameraFilter === null) {
      return { data: [], meta: { page: pageNumber, limit: pageSize, total: 0 } };
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'entryAt', payload.from, payload.to);

    if (payload.zoneId?.trim()) filter.zoneId = payload.zoneId.trim();
    if (payload.floorId?.trim()) {
      this.appendAnd(filter, {
        $or: [{ floorId: payload.floorId.trim() }, { agentId: payload.floorId.trim() }],
      });
    }
    if (payload.plateText?.trim()) {
      const normalizedPlateText = normalizePlateText(payload.plateText);
      if (normalizedPlateText) {
        filter.normalizedPlateText = normalizedPlateText;
      }
    }
    if (payload.search?.trim()) {
      const search = payload.search.trim().slice(0, 120);
      const normalizedSearch = normalizePlateText(search);
      const searchable: LprDoc[] = [
        { plateText: { $regex: escapeRegExp(search), $options: 'i' } },
        { cameraName: { $regex: escapeRegExp(search), $options: 'i' } },
        { zoneName: { $regex: escapeRegExp(search), $options: 'i' } },
      ];
      if (normalizedSearch) {
        searchable.unshift({
          normalizedPlateText: { $regex: escapeRegExp(normalizedSearch), $options: 'i' },
        });
      }
      this.appendAnd(filter, { $or: searchable });
    }
    const dispositions = this.dispositionValues(payload.disposition);
    if (dispositions.length > 0) {
      this.appendAnd(filter, {
        $or: [
          { disposition: { $in: dispositions } },
          {
            disposition: { $exists: false },
            operatorActions: {
              $elemMatch: { action: 'visit_decision', decision: { $in: dispositions } },
            },
          },
          ...(dispositions.includes('unreviewed')
            ? [
                {
                  disposition: { $exists: false },
                  operatorActions: {
                    $not: { $elemMatch: { action: 'visit_decision' } },
                  },
                },
              ]
            : []),
        ],
      });
    }

    const [total, dispositionRows] = await Promise.all([
      this.visitSessionModel.countDocuments(filter),
      this.visitSessionModel.aggregate([
        { $match: filter },
        { $project: { disposition: this.dispositionExpression() } },
        { $group: { _id: '$disposition', count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
    ]);
    const direction = payload.order === 'occurredAt_asc' ? 1 : -1;
    const items = await this.visitSessionModel
      .find(filter)
      .sort({ entryAt: direction, id: 1, _id: 1 })
      .skip((pageNumber - 1) * pageSize)
      .limit(pageSize)
      .lean();

    return {
      data: items.map((item) => this.serializeVisitSession(item, tenantId, payload)),
      meta: {
        page: pageNumber,
        limit: pageSize,
        total,
        aggregate: {
          total,
          byDisposition: dispositionRows.map((row) => ({
            disposition: nonEmptyString(row._id) ?? 'unreviewed',
            count: Math.max(0, Math.trunc(Number(row.count) || 0)),
          })),
          generatedAt: new Date().toISOString(),
          completeness: 'complete' as const,
        },
      },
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
    const visit = this.serializeVisitSession(item, tenantId, payload);
    return this.resolveVisitOwnerMedia(visit, payload);
  }

  // Storage coordinates for one visit snapshot, for the gateway media proxy
  // only. The raw stored URL never leaves this method.
  async getLnprEventSnapshotMediaMetadata(payload: LprVisitSnapshotMediaMessage) {
    const tenantId = this.requireTenant(payload);
    const item = await this.lnprEventModel.findOne({ tenantId, $or: this.buildIdOr(payload.id),
      ...this.buildAllowedCameraFilter(payload.allowedCameraIds) }).lean();
    if (!item) throw new NotFoundException('media not found');
    this.requireMatchingTenant(item, tenantId);
    const stored = this.record(item.snapshotStoredObject);
    const cameraId = String(item.cameraId ?? '');
    if (stored) {
      if (stored.owner !== 'lpr' || stored.provider !== 'gcs' || stored.tenantId !== tenantId || stored.cameraId !== cameraId ||
        typeof stored.objectKey !== 'string' || !stored.objectKey.startsWith(`tenants/${tenantId}/lpr/snapshots/`) ||
        typeof stored.bucketName !== 'string' || typeof stored.version !== 'string' || !/^[1-9][0-9]*$/.test(stored.version) ||
        !Number.isSafeInteger(stored.sizeBytes) || Number(stored.sizeBytes) <= 0 ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(String(stored.contentType))) throw new NotFoundException('media not found');
      const { sizeBytes, contentType, ...storedObject } = stored;
      return { id: String(item.id ?? item._id), tenantId, cameraId, objectKey: stored.objectKey, storedObject, sizeBytes, contentType };
    }
    const object = storageObjectFromUrl(item.snapshotUrl);
    if (!object || object.objectKey.includes('/lpr/snapshots/')) throw new NotFoundException('media not found');
    return { id: String(item.id ?? item._id), tenantId, cameraId, bucket: object.bucket, objectKey: object.objectKey,
      contentType: object.objectKey.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg' };
  }

  async getLprVisitSnapshotMediaMetadata(payload: LprVisitSnapshotMediaMessage) {
    const tenantId = this.requireTenant(payload);
    const filter: LprDoc = {
      tenantId,
      $or: this.buildIdOr(payload.id),
      ...this.buildAllowedCameraFilter(payload.allowedCameraIds),
    };
    const item = await this.visitSessionModel.findOne(filter).lean();
    if (!item) {
      throw new NotFoundException('media not found');
    }
    this.requireMatchingTenant(item, tenantId);
    const kind = payload.kind === 'exit' ? 'exit' : 'entry';
    const snapshot = this.selectVisitSnapshot(item, kind);
    const cameraId = snapshot && this.visitSnapshotCamera(item, snapshot, kind);
    const entryCameraId = nonEmptyString(item.cameraId);
    if (!snapshot || !cameraId || !entryCameraId ||
      !this.isCameraAllowed(entryCameraId, payload.allowedCameraIds) ||
      !this.isCameraAllowed(cameraId, payload.allowedCameraIds)) {
      throw new NotFoundException('media not found');
    }
    const media = this.visitSnapshotStorage(item, snapshot, kind, tenantId, cameraId);
    if (!media) throw new NotFoundException('media not found');
    return { id: String(item.id ?? item._id ?? payload.id), tenantId, cameraId, ...media };
  }

  private selectVisitSnapshot(item: LprDoc, kind: VisitSnapshotKind) {
    const direct = item[kind === 'entry' ? 'entrySnapshot' : 'exitSnapshot'];
    if (direct != null) {
      const snapshot = this.record(direct);
      return snapshot && (snapshot.tag === kind || (snapshot.tag == null && item.visitProjectionVersion !== 1))
        ? snapshot : undefined;
    }
    const snapshot = Array.isArray(item.snapshots)
      ? item.snapshots.map((value) => this.record(value)).find((value) => value?.tag === kind)
      : undefined;
    if (snapshot) return snapshot;
    if (kind === 'entry' && (item.snapshotStoredObject != null || item.snapshotUrl != null)) {
      return { tag: kind, ts: item.entryAt };
    }
    return undefined;
  }

  private visitSnapshotCamera(item: LprDoc, snapshot: LprDoc, kind: VisitSnapshotKind) {
    const entryCameraId = nonEmptyString(item.cameraId);
    const snapshotCameraId = nonEmptyString(snapshot.cameraId);
    if (!entryCameraId || (snapshot.cameraId != null && !snapshotCameraId)) return undefined;
    if (kind === 'entry') return !snapshotCameraId || snapshotCameraId === entryCameraId ? entryCameraId : undefined;

    const exitCameraId = nonEmptyString(item.exitCameraId);
    if ((item.exitCameraId != null && !exitCameraId) || (exitCameraId && snapshotCameraId && exitCameraId !== snapshotCameraId)) {
      return undefined;
    }
    if (item.visitProjectionVersion === 1 && (!exitCameraId || !snapshotCameraId)) return undefined;
    return exitCameraId ?? snapshotCameraId ?? entryCameraId;
  }

  private visitSnapshotStorage(item: LprDoc, snapshot: LprDoc, kind: VisitSnapshotKind, tenantId: string, cameraId: string) {
    const legacyEntry = kind === 'entry' && (item.visitProjectionVersion !== 1 || snapshot.cameraId == null);
    const storedValue = snapshot.snapshotStoredObject ?? (legacyEntry ? item.snapshotStoredObject : undefined);
    if (storedValue != null) {
      const stored = this.record(storedValue);
      if (!stored) return undefined;
      const { owner, provider, tenantId: storedTenantId, cameraId: storedCameraId, bucketName, objectKey, version, sizeBytes, contentType } = stored;
      const prefix = `tenants/${tenantId}/lpr/snapshots/`;
      if (owner !== 'lpr' || provider !== 'gcs' || storedTenantId !== tenantId || storedCameraId !== cameraId ||
        typeof bucketName !== 'string' || typeof objectKey !== 'string' ||
        !validSnapshotCoordinates(bucketName, objectKey) || !objectKey.startsWith(prefix) ||
        typeof version !== 'string' || !/^[1-9][0-9]*$/.test(version) ||
        typeof sizeBytes !== 'number' || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0 ||
        (contentType !== 'image/jpeg' && contentType !== 'image/png' && contentType !== 'image/webp')) return undefined;
      const path = objectKey.slice(prefix.length);
      if (!path.startsWith(`${cameraId}/`) && !(legacyEntry && snapshot.snapshotStoredObject == null && !path.includes('/'))) return undefined;
      return { objectKey, storedObject: { owner, provider, tenantId, cameraId, bucketName, objectKey, version }, sizeBytes, contentType };
    }

    const url = snapshot.imageUrl ?? (legacyEntry ? item.snapshotUrl : undefined);
    const object = storageObjectFromUrl(url);
    if (!object || typeof url !== 'string' || url.trim() !== `gs://${object.bucket}/${object.objectKey}` ||
      !validSnapshotCoordinates(object.bucket, object.objectKey) ||
      (!object.objectKey.startsWith(`tenants/${tenantId}/`) && !object.objectKey.startsWith(`${tenantId}/`)) ||
      object.objectKey.toLowerCase().includes('/lpr/snapshots/')) return undefined;

    const extension = object.objectKey.split('.').pop()?.toLowerCase();
    return { ...object, contentType: extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg' };
  }

  async getLprVisitSummary(payload: LprScopedReadMessage) {
    const tenantId = this.requireTenant(payload);
    const cameraFilter = await this.scopedCameraFilter(payload);
    if (cameraFilter === null) {
      return this.emptyVisitSummary(tenantId);
    }

    const filter: LprDoc = { tenantId };
    Object.assign(filter, cameraFilter);
    this.addRangeFilter(filter, 'entryAt', payload.from, payload.to);

    const allowedCameras = { $literal: Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds.filter(nonEmptyString) : [] };
    const isLegacyVisit = { $ne: [{ $ifNull: ['$visitProjectionVersion', 0] }, 1] };
    const legacyExitCamera = {
      $cond: [
        { $ne: [{ $ifNull: ['$exitSnapshot', null] }, null] },
        { $ifNull: ['$exitSnapshot.cameraId', null] },
        {
          $let: {
            vars: {
              snapshot: {
                $arrayElemAt: [{ $filter: {
                  input: { $cond: [{ $isArray: '$snapshots' }, '$snapshots', []] },
                  as: 'snapshot', cond: { $eq: ['$$snapshot.tag', 'exit'] }, limit: 1,
                } }, 0],
              },
            },
            in: { $ifNull: ['$$snapshot.cameraId', null] },
          },
        },
      ],
    };
    const scopedExit = {
      $let: {
        vars: { exitCamera: { $ifNull: ['$exitCameraId', { $cond: [isLegacyVisit, legacyExitCamera, null] }] } },
        in: {
          $or: [
            { $and: [isLegacyVisit, { $eq: ['$$exitCamera', null] }] },
            { $and: [{ $in: ['$cameraId', allowedCameras] }, { $in: ['$$exitCamera', allowedCameras] }] },
          ],
        },
      },
    };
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
              $cond: [{ $and: [{ $gt: ['$durationSeconds', 0] }, scopedExit] }, '$durationSeconds', '$$REMOVE'],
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

    const summary = result
      ? { ...this.emptyVisitSummary(tenantId), ...result, tenantId }
      : this.emptyVisitSummary(tenantId);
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
      const normalizedPlateText = normalizePlateText(payload.query.q);
      filter.$or = [
        { normalizedPlateText: { $regex: normalizedPlateText, $options: 'i' } },
        { plateText: { $regex: payload.query.q.trim(), $options: 'i' } },
      ];
    }

    const items = await this.vehiclePolicyModel
      .find(filter)
      .sort({ updatedAt: -1, plateText: 1, id: 1, _id: 1 })
      .lean();
    return { data: items.map((item) => this.serializePolicy(item, tenantId)) };
  }

  async listLprPurposes(payload: { tenantId: string }) {
    const tenantId = this.requireTenant(payload);
    const items = await this.purposeModel
      .find({ tenantId })
      .sort({ sortOrder: 1, label: 1, id: 1, _id: 1 })
      .lean();
    return { data: items.map((item) => this.serializePurpose(item, tenantId)) };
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

  private appendAnd(filter: LprDoc, clause: LprDoc) {
    const clauses = Array.isArray(filter.$and) ? (filter.$and as LprDoc[]) : [];
    filter.$and = [...clauses, clause];
  }

  private dispositionValues(value?: string) {
    if (!value?.trim()) return [];
    return [
      ...new Set(
        value
          .split(',')
          .map((entry) => entry.trim().toLowerCase())
          .filter(Boolean),
      ),
    ]
      .filter((entry) => /^[a-z0-9_.:-]{1,80}$/.test(entry))
      .slice(0, 8);
  }

  private dispositionExpression() {
    return {
      $ifNull: [
        '$disposition',
        {
          $let: {
            vars: {
              decisions: {
                $filter: {
                  input: { $ifNull: ['$operatorActions', []] },
                  as: 'action',
                  cond: { $eq: ['$$action.action', 'visit_decision'] },
                },
              },
            },
            in: {
              $ifNull: [{ $arrayElemAt: ['$$decisions.decision', -1] }, 'unreviewed'],
            },
          },
        },
      ],
    };
  }

  private emptyLnprStats(tenantId: string) {
    return {
      tenantId,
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

  private emptyVisitSummary(tenantId: string) {
    return {
      tenantId,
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

  private serializePurpose(item: LprDoc, expectedTenantId: string) {
    return {
      tenantId: this.requireMatchingTenant(item, expectedTenantId),
      id: String(item.id ?? item._id ?? ''),
      label: String(item.label ?? ''),
      enabled: item.enabled !== false,
      sortOrder: Number(item.sortOrder ?? 0) || 0,
    };
  }

  private serializePolicy(item: LprDoc, expectedTenantId: string) {
    return {
      tenantId: this.requireMatchingTenant(item, expectedTenantId),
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

  private serializeVisitSession(
    item: LprDoc,
    expectedTenantId: string,
    capabilities: LprVisitSessionsMessage | LprVisitSessionMessage,
  ) {
    const tenantId = this.requireMatchingTenant(item, expectedTenantId);
    const cameraId = String(item.cameraId ?? '');
    const entry = this.selectVisitSnapshot(item, 'entry');
    const exit = this.selectVisitSnapshot(item, 'exit');
    const authored = item.visitProjectionVersion === 1;
    const exitCameraId = item.exitCameraId ?? (authored ? undefined : exit?.cameraId);
    const scopedExitCameraId = nonEmptyString(exitCameraId);
    const status = String(item.status ?? 'open');
    const hasExitFacts = item.exitAt != null || item.durationSeconds != null || status === 'closed' || status === 'exited';
    const hideExit = exitCameraId == null
      ? authored && hasExitFacts
      : !scopedExitCameraId || !this.isCameraAllowed(cameraId, capabilities.allowedCameraIds) ||
        !this.isCameraAllowed(scopedExitCameraId, capabilities.allowedCameraIds);
    const entries: [LprDoc | undefined, VisitSnapshotKind | 'pass'][] = [[entry, 'entry']];
    if (Array.isArray(item.snapshots)) {
      for (const value of item.snapshots) {
        const snapshot = this.record(value);
        if (snapshot?.tag === 'pass') entries.push([snapshot, 'pass']);
      }
    }
    entries.push([exit, 'exit']);
    const snapshots = entries.flatMap(([value, tag]) => {
      if (!value || (tag === 'exit' && hideExit) || (typeof value.ts !== 'number' && typeof value.ts !== 'string')) return [];
      const timestamp = new Date(Number(value.ts));
      const snapshotCamera = tag === 'pass'
        ? nonEmptyString(value.cameraId ?? item.cameraId)
        : this.visitSnapshotCamera(item, value, tag);
      if (!Number.isFinite(timestamp.getTime()) || !snapshotCamera ||
        !this.isCameraAllowed(cameraId, capabilities.allowedCameraIds) ||
        !this.isCameraAllowed(snapshotCamera, capabilities.allowedCameraIds)) return [];

      // Old entry evidence inherited visit relations. A selected exit with its own camera has its own evidence.
      const hasOwnScope = value.cameraId != null || (tag === 'exit' && item.exitCameraId != null);
      const relationSource = hasOwnScope ? value : { ...item, ...value };
      const hasStoredMedia = tag === 'pass'
        ? Boolean(storageObjectFromUrl(value.imageUrl ?? item.snapshotUrl))
        : Boolean(this.visitSnapshotStorage(item, value, tag, tenantId, snapshotCamera));
      return [{
        tenantId,
        tag,
        ...(hasOwnScope ? { cameraId: snapshotCamera } : {}),
        occurredAt: timestamp.toISOString(),
        relationRefs: this.relationRefs(relationSource, snapshotCamera, capabilities),
        media: hasStoredMedia && hasOwnScope
          ? { state: 'available' as const, reason: 'stored_object' }
          : this.snapshotMedia(relationSource, snapshotCamera, capabilities, hasStoredMedia),
      }];
    });

    const entrySnapshot = snapshots.find((snapshot) => snapshot.tag === 'entry');
    const exitSnapshot = snapshots.find((snapshot) => snapshot.tag === 'exit');
    const firstDetectionAtValue = Number(item.firstDetectionAt ?? item.entryAt);
    const preExitLatest = item.preExitLatestDetectionAt;
    const preExitLatestDetectionAt = hideExit && typeof preExitLatest === 'number' && preExitLatest >= Number(item.entryAt) &&
      (typeof item.exitAt !== 'number' || preExitLatest < item.exitAt) ? numberToIso(preExitLatest) : undefined;
    const latestDetectionAt = hideExit
      ? preExitLatestDetectionAt ?? this.requireTimestampIso(item.entryAt, 'visit entryAt')
      : numberToIso(Number(item.latestDetectionAt ?? item.exitAt ?? item.entryAt));
    const detectionCountValue = hideExit
      ? (Number.isSafeInteger(item.preExitDetectionCount) ? item.preExitDetectionCount : undefined)
      : Number(item.detectionCount);
    const visitorLogEntries = Array.isArray(item.visitorLog) ? item.visitorLog : [];
    const operatorActionEntries = Array.isArray(item.operatorActions) ? item.operatorActions : [];

    return {
      tenantId,
      id: String(item.id ?? item._id ?? ''),
      siteId: nonEmptyString(item.siteId),
      plateText: String(item.plateText ?? ''),
      normalizedPlateText: String(item.normalizedPlateText ?? ''),
      cameraId,
      cameraName: nonEmptyString(item.cameraName),
      agentId: String(item.agentId ?? ''),
      zoneId: nonEmptyString(item.zoneId),
      zoneName: nonEmptyString(item.zoneName),
      occurredAt: this.requireTimestampIso(item.entryAt, 'visit entryAt'),
      entryAt: this.requireTimestampIso(item.entryAt, 'visit entryAt'),
      firstDetectionAt: Number.isFinite(firstDetectionAtValue)
        ? new Date(firstDetectionAtValue).toISOString()
        : undefined,
      latestDetectionAt,
      detectionCount:
        typeof detectionCountValue === 'number' && Number.isFinite(detectionCountValue) && detectionCountValue > 0
          ? Math.round(detectionCountValue)
          : hideExit ? 1 : snapshots.length || 1,
      exitAt: hideExit ? undefined : numberToIso(item.exitAt),
      durationSeconds:
        !hideExit && typeof item.durationSeconds === 'number' && Number.isFinite(item.durationSeconds)
          ? item.durationSeconds
          : undefined,
      status: hideExit ? 'open' : status,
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
      ...(this.isCameraAllowed(cameraId, capabilities.allowedWatchlistCameraIds)
        ? {
            watchlistStatus: nonEmptyString(item.watchlistStatus) ?? 'unknown',
            watchlistLabel: nonEmptyString(item.watchlistLabel),
          }
        : {}),
      relationRefs: this.relationRefs(item, cameraId, capabilities),
      lastSeenCameraId: hideExit ? undefined : nonEmptyString(item.lastSeenCameraId),
      pairingReason: hideExit ? undefined : nonEmptyString(item.pairingReason),
      entrySnapshot,
      exitSnapshot,
      snapshots,
      recording: this.recordingMedia(item, cameraId, capabilities),
      visitorLog: this.isCameraAllowed(cameraId, capabilities.allowedVisitorLogCameraIds)
        ? visitorLogEntries.map((entry: LprDoc) => ({
            tenantId,
            id: String(entry.id ?? ''),
            plateText: String(item.plateText ?? ''),
            cameraId: String(item.cameraId ?? ''),
            visitId: String(item.id ?? item._id ?? ''),
            purpose: nonEmptyString(entry.purpose),
            destination: nonEmptyString(entry.destination),
            passengerCount:
              typeof entry.passengerCount === 'number' ? entry.passengerCount : undefined,
            expectedDuration: nonEmptyString(entry.expectedDuration),
            contactName: nonEmptyString(entry.contactName),
            contactPhone: nonEmptyString(entry.contactPhone),
            badgeRef: this.opaqueRelation(entry.badgeRef),
            notes: nonEmptyString(entry.notes),
            occurredAt: this.requireTimestampIso(entry.createdAt, 'visitor log createdAt'),
            createdAt: this.requireTimestampIso(entry.createdAt, 'visitor log createdAt'),
            createdBy: nonEmptyString(entry.createdBy),
            createdBySubject: nonEmptyString(entry.createdBySubject),
          }))
        : [],
      operatorActions: operatorActionEntries.map((entry: LprDoc) => ({
        tenantId,
        id: String(entry?.id ?? ''),
        action: typeof entry?.action === 'string' ? entry.action : '',
        decision: nonEmptyString(entry?.decision),
        approvalNote: nonEmptyString(entry?.approvalNote),
        approvedByName: nonEmptyString(entry?.approvedByName),
        approvedByRole: nonEmptyString(entry?.approvedByRole),
        approvalExpiresAt: numberToIso(entry?.approvalExpiresAt),
        notificationStatus: nonEmptyString(this.record(entry?.notificationIntent)?.status),
        idempotencyKey: nonEmptyString(entry?.idempotencyKey),
        reason: nonEmptyString(entry?.reason),
        notes: nonEmptyString(entry?.notes),
        occurredAt: this.requireTimestampIso(entry?.createdAt, 'operator action createdAt'),
        createdAt: this.requireTimestampIso(entry?.createdAt, 'operator action createdAt'),
        createdBy: nonEmptyString(entry?.createdBy),
        createdBySubject: nonEmptyString(entry?.createdBySubject),
      })),
      createdAt: dateLikeToIso(item.createdAt),
      updatedAt: dateLikeToIso(item.updatedAt),
    };
  }

  private serializeLnprEvent(
    item: LprDoc,
    expectedTenantId: string,
    capabilities: LprScopedReadMessage,
  ) {
    const tenantId = this.requireMatchingTenant(item, expectedTenantId);
    const occurredAt = this.requireTimestampIso(item.ts, 'LNPR event ts');
    const cameraId = String(item.cameraId ?? '');
    const visitOutcome = nonEmptyString(this.record(item.visitProjection)?.outcome);
    const stored = this.record(item.snapshotStoredObject);
    const managed = stored && stored.owner === 'lpr' && stored.provider === 'gcs' && stored.tenantId === tenantId && stored.cameraId === cameraId &&
      typeof stored.objectKey === 'string' && stored.objectKey.startsWith(`tenants/${tenantId}/lpr/snapshots/`) &&
      typeof stored.bucketName === 'string' && stored.bucketName.length > 0 && typeof stored.version === 'string' && /^[1-9][0-9]*$/.test(stored.version) &&
      Number.isSafeInteger(stored.sizeBytes) && Number(stored.sizeBytes) > 0 && ['image/jpeg', 'image/png', 'image/webp'].includes(String(stored.contentType));
    const legacy = !stored && storageObjectFromUrl(item.snapshotUrl);
    const available = Boolean(managed || (legacy && !legacy.objectKey.includes('/lpr/snapshots/')));
    return {
      tenantId,
      id: String(item.id ?? item._id ?? `${item.cameraId}-${item.ts}`),
      cameraId,
      cameraName: item.cameraName,
      agentId: item.agentId,
      siteId: item.siteId,
      zoneId: item.zoneId,
      zoneName: item.zoneName,
      occurredAt,
      ts: occurredAt,
      plateText: item.plateText,
      confidence: item.confidence,
      direction: item.direction,
      ...(visitOutcome && VISIT_OUTCOMES.has(visitOutcome) && this.isCameraAllowed(cameraId, capabilities.allowedCameraIds)
        ? { visitOutcome }
        : {}),
      snapshotMedia: available ? { state: 'available', reason: 'stored_object' } : { state: 'unavailable', reason: 'not_stored' },
      bbox: item.bbox,
      ...(this.isCameraAllowed(cameraId, capabilities.allowedWatchlistCameraIds)
        ? {
            watchlistStatus: item.watchlistStatus,
            watchlistLabel: nonEmptyString(item.watchlistLabel),
          }
        : {}),
      policyStatus: item.policyStatus,
      vehicleClass: item.vehicleClass,
      relationRefs: this.relationRefs(item, cameraId, capabilities),
    };
  }

  private relationRefs(
    item: LprDoc,
    cameraId: string,
    capabilities: LprScopedReadMessage | LprVisitSessionMessage,
  ) {
    const recording = this.record(item.recording);
    const refs = {
      alertRef: this.isCameraAllowed(cameraId, capabilities.allowedAlertCameraIds)
        ? this.opaqueRelation(item.alertId)
        : undefined,
      recordingRef: this.isCameraAllowed(cameraId, capabilities.allowedRecordingCameraIds)
        ? this.opaqueRelation(item.recordingId ?? recording?.id)
        : undefined,
      evidenceRef: this.isCameraAllowed(cameraId, capabilities.allowedAlertCameraIds)
        ? this.opaqueRelation(item.evidenceId ?? item.snapshotId ?? item.captureId)
        : undefined,
      sourceEventRef: this.opaqueRelation(item.sourceEventId),
    };
    return Object.fromEntries(Object.entries(refs).filter(([, value]) => value !== undefined));
  }
  private snapshotMedia(
    item: LprDoc,
    cameraId: string,
    capabilities: LprScopedReadMessage | LprVisitSessionMessage,
    hasStoredMedia: boolean,
  ) {
    const rawRef = this.opaqueRelation(item.alertId ?? item.evidenceId ?? item.snapshotId);
    if (rawRef && !this.isCameraAllowed(cameraId, capabilities.allowedAlertCameraIds)) {
      return { state: 'restricted' as const, owner: 'alerts' as const };
    }
    const refs = this.relationRefs(item, cameraId, capabilities);
    if (refs.alertRef) {
      return {
        state: 'processing' as const,
        owner: 'alerts' as const,
        ref: refs.alertRef,
        reason: 'owner_resolution_required',
      };
    }
    if (refs.evidenceRef) {
      return {
        state: 'processing' as const,
        owner: 'alerts' as const,
        ref: refs.evidenceRef,
        reason: 'owner_resolution_required',
      };
    }
    if (hasStoredMedia) {
      return { state: 'available' as const, reason: 'stored_object' };
    }
    return { state: 'missing' as const, reason: 'no_evidence_reference' };
  }

  private recordingMedia(
    item: LprDoc,
    cameraId: string,
    capabilities: LprScopedReadMessage | LprVisitSessionMessage,
  ) {
    const recording = this.record(item.recording);
    const rawRef = this.opaqueRelation(item.recordingId ?? recording?.id);
    if (rawRef && !this.isCameraAllowed(cameraId, capabilities.allowedRecordingCameraIds)) {
      return { state: 'restricted' as const, owner: 'recordings' as const };
    }
    const refs = this.relationRefs(item, cameraId, capabilities);
    if (refs.recordingRef) {
      return {
        state: 'processing' as const,
        owner: 'recordings' as const,
        ref: refs.recordingRef,
        reason: 'owner_resolution_required',
      };
    }
    if (item.recordingId !== undefined || item.recording !== undefined) {
      return {
        state: 'processing' as const,
        owner: 'recordings' as const,
        reason: 'owner_resolution_required',
      };
    }
    return { state: 'missing' as const, reason: 'no_recording_reference' };
  }

  private record(value: unknown) {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as LprDoc)
      : undefined;
  }

  private isCameraAllowed(cameraId: string, allowedCameraIds?: string[]) {
    return Array.isArray(allowedCameraIds) && allowedCameraIds.includes(cameraId);
  }

  private async resolveVisitOwnerMedia(visit: LprDoc, capabilities: LprVisitSessionMessage) {
    const tenantId = String(visit.tenantId ?? '');
    const cameraId = String(visit.cameraId ?? '');
    const refs = this.record(visit.relationRefs) ?? {};
    const internalToken = resolveSecretEnvValue({
      fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'], valueKeys: ['INTERNAL_SERVICE_TOKEN'],
      readFile: path => readFileSync(path, 'utf8'),
    });
    if (!internalToken) return visit;

    const recordingRef = this.opaqueRelation(refs.recordingRef);
    const alertLookups = new Map<string, ReturnType<typeof this.resolveOwnerReference>>();
    const snapshotResolutions = ['entrySnapshot', 'exitSnapshot'].map(async (key) => {
      const snapshot = this.record(visit[key]);
      const media = this.record(snapshot?.media);
      if (!snapshot || media?.owner !== 'alerts' || media.state !== 'processing') return;
      const alertRef = this.opaqueRelation(media.ref);
      if (!alertRef) return;

      const snapshotCamera = nonEmptyString(snapshot.cameraId) ?? cameraId;
      const lookupKey = JSON.stringify([snapshotCamera, alertRef]);
      let lookup = alertLookups.get(lookupKey);
      if (!lookup) {
        lookup = this.resolveOwnerReference(this.alertsClient, 'alerts.detail', {
          tenantId, id: alertRef, permissionId: 'alerts.alerts.read',
          allowedCameraIds: capabilities.allowedAlertCameraIds ?? [], internalToken,
        }, tenantId, snapshotCamera);
        alertLookups.set(lookupKey, lookup);
      }
      const state = await lookup;
      if (state === 'restricted' && snapshot.cameraId) {
        const { alertRef: _alertRef, evidenceRef: _evidenceRef, ...allowedRefs } = this.record(snapshot.relationRefs) ?? {};
        snapshot.relationRefs = allowedRefs;
      }
      snapshot.media = {
        state, owner: 'alerts',
        ...(state === 'available' ? { ref: alertRef } : {}),
        ...(state === 'processing' ? { ref: alertRef, reason: 'owner_temporarily_unavailable' } : {}),
      };
    });
    const [recordingState] = await Promise.all([
      recordingRef
        ? this.resolveOwnerReference(
            this.recordingsClient,
            'recordings.get',
            {
              tenantId,
              id: recordingRef,
              allowedCameraIds: capabilities.allowedRecordingCameraIds ?? [],
              internalToken,
            },
            tenantId,
            cameraId,
          )
        : undefined,
      Promise.all(snapshotResolutions),
    ]);

    if (recordingRef && recordingState) {
      visit.recording = {
        state: recordingState,
        owner: 'recordings',
        ...(recordingState === 'available' ? { ref: recordingRef } : {}),
        ...(recordingState === 'processing'
          ? { ref: recordingRef, reason: 'owner_temporarily_unavailable' }
          : {}),
      };
    }
    return visit;
  }

  private async resolveOwnerReference(
    client: Pick<ClientProxy, 'send'>,
    command: 'alerts.detail' | 'recordings.get' | 'recordings.media_metadata',
    payload: Record<string, unknown>,
    tenantId: string,
    cameraId: string,
  ): Promise<'available' | 'restricted' | 'missing' | 'processing'> {
    try {
      const response = await firstValueFrom(
        client.send({ cmd: command }, payload).pipe(timeout(1_500), defaultIfEmpty(undefined)),
      );
      const envelope = this.record(response);
      const row = this.record(envelope?.data) ?? envelope;
      if (!row) return 'missing';
      if (
        nonEmptyString(row.tenantId) !== tenantId ||
        ((command === 'alerts.detail' || nonEmptyString(row.cameraId)) && row.cameraId !== cameraId)
      ) {
        return 'restricted';
      }
      if (command === 'recordings.get') {
        return this.resolveOwnerReference(client, 'recordings.media_metadata',
          { ...payload, includeAvailability: true }, tenantId, cameraId);
      }
      if (command === 'recordings.media_metadata') {
        if (row.id !== payload.id || row.cameraId !== cameraId) return 'restricted';
        if (row.availability === 'missing') return 'missing';
        return row.availability === 'available' ? 'available' : 'processing';
      }
      return 'available';
    } catch (error) {
      const status = ownerErrorStatus(error);
      if (status === 403) return 'restricted';
      if (status === 404) return 'missing';
      return 'processing';
    }
  }

  private opaqueRelation(value: unknown) {
    const normalized = nonEmptyString(value);
    if (!normalized || /^(?:https?|gs|s3):|[\\\\/]/i.test(normalized)) return undefined;
    return normalized;
  }

  private requireMatchingTenant(item: LprDoc, expectedTenantId: string) {
    const rowTenantId = nonEmptyString(item.tenantId);
    if (!rowTenantId || rowTenantId !== expectedTenantId) {
      throw new BadRequestException('LPR owner row tenant mismatch');
    }
    return rowTenantId;
  }

  private requireTimestampIso(value: unknown, field: string) {
    const iso = dateLikeToIso(value);
    if (!iso) throw new BadRequestException(`${field} is required`);
    return iso;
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
      ...(payload.siteId?.trim() ? [`site=${payload.siteId.trim()}`] : []),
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

// A stored snapshot is only servable when it names a private object. A vendor
// `https://` URL is neither readable by the gateway service account nor safe to
// hand to a client, so it is treated as no stored object at all.
function storageObjectFromUrl(value: unknown) {
  const url = nonEmptyString(value)?.trim();
  const match = url ? /^gs:\/\/([^/]+)\/(.+)$/.exec(url) : null;
  if (!match) return undefined;
  const bucket = match[1].trim();
  const objectKey = match[2].trim();
  if (!bucket || !objectKey) return undefined;
  return { bucket, objectKey };
}

function validSnapshotCoordinates(bucket: string, objectKey: string) {
  return /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket) &&
    Buffer.byteLength(objectKey) <= 1024 && !/[\\%?#\x00-\x1f\x7f]/.test(objectKey) &&
    objectKey.split('/').every((part) => part.trim() === part && part !== '' && part !== '.' && part !== '..');
}

function numberToIso(value: unknown) {
  if (typeof value !== 'number') return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function dateLikeToIso(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  return numberToIso(value);
}

function ownerErrorStatus(error: unknown) {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as Record<string, unknown>;
  const response =
    record.response && typeof record.response === 'object'
      ? (record.response as Record<string, unknown>)
      : undefined;
  const value = record.statusCode ?? record.status ?? response?.statusCode ?? response?.status;
  const status = Number(value);
  return Number.isInteger(status) ? status : undefined;
}
