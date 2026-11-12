import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { Model } from 'mongoose';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defaultIfEmpty, firstValueFrom, timeout } from 'rxjs';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { normalizePlateText } from '@veyviz/shared/dist/domain/plate-text';
import { withLprTenantWrite } from './lpr-tenant-fence';
import { resolveSecretEnvValue } from '@veyviz/shared/dist/config/secret-env';
import {
  startAdaptivePoller,
  type AdaptivePoller,
} from '@veyviz/shared/dist/domain/adaptive-poller';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import {
  LPR_PURPOSE_MODEL,
  LPR_VEHICLE_POLICY_MODEL,
  LPR_VISIT_SESSION_MODEL,
} from './lpr-read.schemas';

type LprDoc = Record<string, unknown>;
type LprAuthorityPayload = LprDoc & {
  tenantId?: string;
  id?: string;
  visitId?: string;
  sessionId?: string;
  principalId?: string;
  idempotencyKey?: string;
  body?: LprDoc;
  items?: LprDoc[];
  allowedCameraIds?: string[];
};

const POLICY_MODES = ['log_only', 'monitor', 'restrict', 'auto_allow'] as const;
const LPR_VISIT_DECISIONS = [
  'denied_entry',
  'authorized_once',
  'authorized_by_manager',
  'false_read',
  'escalated',
  'resolved',
] as const;

@Injectable()
export class LprAuthorityService implements OnModuleInit, OnModuleDestroy {
  private readonly alertsClient: Pick<ClientProxy, 'send'>;
  private readonly logger = new Logger(LprAuthorityService.name);
  private escalationPoller?: AdaptivePoller;
  private recoveringEscalations = false;

  constructor(
    @InjectModel(LPR_VISIT_SESSION_MODEL)
    private readonly visitSessionModel: Model<LprDoc>,
    @InjectModel(LPR_VEHICLE_POLICY_MODEL)
    private readonly vehiclePolicyModel: Model<LprDoc>,
    @InjectModel(LPR_PURPOSE_MODEL)
    private readonly purposeModel: Model<LprDoc>,
    @Optional()
    alertsClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.alertsClient =
      alertsClient ??
      createInternalTcpClient({
        hostEnvKeys: ['ALERTS_SERVICE_HOST'],
        portEnvKeys: ['ALERTS_SERVICE_PORT'],
        defaultHost: 'alerts-service',
      });
  }

  onModuleInit() {
    this.escalationPoller = startAdaptivePoller(
      { activeIntervalMs: 5_000, maxIdleIntervalMs: 30_000 },
      async () => (await this.recoverEscalatedDecisions()).selected > 0,
    );
  }

  onModuleDestroy() {
    this.escalationPoller?.stop();
    this.escalationPoller = undefined;
  }

  async recoverEscalatedDecisions(limit = 25) {
    if (this.recoveringEscalations) return { selected: 0, skipped: true };
    this.recoveringEscalations = true;
    try {
      const now = Date.now();
      const actionQuery = {
        action: 'visit_decision',
        decision: 'escalated',
        id: { $type: 'string', $regex: /^\S(?:.*\S)?$/ },
        $or: this.dueDecisionEffects(now, 'notificationIntent'),
      };
      const candidates = await this.visitSessionModel
        .aggregate<LprDoc>([
          {
            $match: {
              tenantId: { $type: 'string', $regex: /^\S(?:.*\S)?$/ },
              operatorActions: { $elemMatch: actionQuery },
            },
          },
          { $unwind: '$operatorActions' },
          {
            $match: {
              'operatorActions.action': 'visit_decision',
              'operatorActions.decision': 'escalated',
              'operatorActions.id': actionQuery.id,
              $or: this.dueDecisionEffects(now, 'operatorActions.notificationIntent'),
            },
          },
          {
            $sort: {
              'operatorActions.notificationIntent.nextAttemptAt': 1,
              _id: 1,
              'operatorActions.id': 1,
            },
          },
          { $limit: Math.max(1, Math.min(Number.isFinite(limit) ? Math.trunc(limit) : 25, 100)) },
          {
            $project: {
              tenantId: 1,
              id: 1,
              cameraId: 1,
              cameraName: 1,
              zoneId: 1,
              zoneName: 1,
              operatorActions: 1,
            },
          },
        ])
        .exec();
      for (const session of candidates) {
        const tenantId = this.nonEmpty(session.tenantId)!;
        const sessionId = this.nonEmpty(session.id) ?? String(session._id);
        await this.tryDeliverDecisionEffects(
          tenantId,
          session,
          session.operatorActions as LprDoc,
          sessionId,
          true,
        );
      }
      return { selected: candidates.length, skipped: false };
    } finally {
      this.recoveringEscalations = false;
    }
  }

  async upsertVehiclePolicy(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const supplied = this.inputBody(payload);
    const requestedPlateText = this.nonEmpty(supplied.plateText)?.toUpperCase();
    const id = this.nonEmpty(supplied.id);
    if (!requestedPlateText && !id) {
      throw new BadRequestException('plateText is required');
    }
    const existing = await this.vehiclePolicyModel
      .findOne(
        id
          ? { tenantId, $or: this.buildIdOr(id) }
          : {
              tenantId,
              normalizedPlateText: normalizePlateText(requestedPlateText!),
            },
      )
      .lean();
    const input = {
      ...existing,
      ...Object.fromEntries(Object.entries(supplied).filter(([, value]) => value !== undefined)),
    };
    const plateText = this.nonEmpty(input.plateText)?.toUpperCase();
    if (!plateText) throw new BadRequestException('plateText is required');
    const normalizedPlateText = normalizePlateText(plateText);
    const toggles = this.resolvePolicyToggleState(supplied, existing);
    const policyChanged = ['mode', 'alertOnDetection', 'automateGateAccess', 'restrictEntry'].some(
      (field) => supplied[field] !== undefined,
    );
    const mode = this.deriveLegacyPolicyMode(toggles);
    const actorDisplayName = this.nonEmpty(input.actorDisplayName);
    const update = {
      tenantId,
      plateText,
      normalizedPlateText,
      mode,
      enabled: input.enabled !== false,
      alertOnDetection: toggles.alertOnDetection,
      automateGateAccess: toggles.automateGateAccess,
      restrictEntry: toggles.restrictEntry,
      alertTypeKey:
        this.nonEmpty(supplied.alertTypeKey) ??
        (!policyChanged ? this.nonEmpty(existing?.alertTypeKey) : undefined) ??
        (toggles.restrictEntry
          ? 'lpr_restricted_vehicle'
          : toggles.alertOnDetection
            ? 'lpr_monitored_vehicle'
            : undefined),
      severity: this.nonEmpty(input.severity)?.toLowerCase(),
      notes: this.nonEmpty(input.notes),
      expiresAt:
        supplied.expiresAt === undefined
          ? existing?.expiresAt
          : supplied.expiresAt
            ? Date.parse(String(supplied.expiresAt))
            : undefined,
      updatedBy: actorDisplayName,
    };

    const doc = await withLprTenantWrite(this.vehiclePolicyModel.db,tenantId,async session=>await this.vehiclePolicyModel
      .findOneAndUpdate(
        id ? { tenantId, $or: this.buildIdOr(id) } : { tenantId, normalizedPlateText },
        {
          $set: update,
          $setOnInsert: { createdBy: actorDisplayName },
        },
        {
          new: true,
          upsert: true,
          session,
        },
      )
      .lean());
    return this.serializePolicy(doc, tenantId);
  }

  async deleteVehiclePolicy(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const id = this.nonEmpty(payload.id) ?? this.nonEmpty(payload.policyId);
    if (!id) {
      throw new BadRequestException('id is required');
    }
    const deleted = await withLprTenantWrite(this.vehiclePolicyModel.db,tenantId,async session=>await this.vehiclePolicyModel.findOneAndDelete({
      tenantId,
      $or: this.buildIdOr(id),
    },{session}));
    if (!deleted) {
      throw new NotFoundException(`LPR vehicle policy "${id}" not found`);
    }
    return { tenantId, id, deleted: true };
  }

  async replacePurposes(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const items = Array.isArray(payload.items) ? payload.items : [];
    const docs = items
      .map((item, index) => ({
        tenantId,
        label: this.nonEmpty(item.label) ?? '',
        enabled: item.enabled !== false,
        sortOrder: Number(item.sortOrder) || index,
      }))
      .filter((item) => item.label);
    await withLprTenantWrite(this.purposeModel.db,tenantId,async session=>{
      await this.purposeModel.deleteMany({ tenantId }, {session});
      if (docs.length > 0) await this.purposeModel.insertMany(docs, { ordered: false, session });
      return true;
    });
    return this.listPurposes({ tenantId });
  }

  async listPurposes(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const items = await this.purposeModel
      .find({ tenantId })
      .sort({ sortOrder: 1, label: 1 })
      .lean();
    return { data: items.map((item) => this.serializePurpose(item, tenantId)) };
  }

  async appendVisitorLog(payload: LprAuthorityPayload) {
    const { tenantId, sessionId, input, session } = await this.loadSession(payload);
    const entry = {
      id: `${Date.now()}`,
      purpose: this.nonEmpty(input.purpose),
      destination: this.nonEmpty(input.destination),
      passengerCount: Number(input.passengerCount) || undefined,
      expectedDuration: this.nonEmpty(input.expectedDuration),
      contactName: this.nonEmpty(input.contactName),
      contactPhone: this.nonEmpty(input.contactPhone),
      badgeRef: this.nonEmpty(input.badgeRef),
      notes: this.nonEmpty(input.notes),
      createdAt: Date.now(),
      createdBy: this.nonEmpty(input.actorDisplayName),
      createdBySubject: this.nonEmpty(input.actorId),
    };
    await withLprTenantWrite(this.visitSessionModel.db,tenantId,async mongoSession=>await this.visitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { visitorLog: entry } }, { session: mongoSession },
    ));
    return this.loadUpdatedSession(tenantId, session._id, sessionId);
  }

  async recordVisitDecision(payload: LprAuthorityPayload) {
    const { tenantId, sessionId, input, session } = await this.loadSession(payload);
    const decision = this.nonEmpty(input.decision)?.toLowerCase();
    if (!decision || !(LPR_VISIT_DECISIONS as readonly string[]).includes(decision)) {
      throw new BadRequestException('valid visit decision is required');
    }
    // This identity is derived by the authenticated gateway or native mobile
    // facade. `actorId` in the body is presentation metadata only and must not
    // become authority for a durable decision.
    const principalId = this.nonEmpty(payload.principalId);
    if (!principalId) {
      throw new BadRequestException('principalId is required');
    }
    const note = this.nonEmpty(input.note) ?? this.nonEmpty(input.approvalNote);
    const payloadHash = this.decisionPayloadHash(decision, note);
    const idempotencyKey =
      this.nonEmpty(payload.idempotencyKey) ??
      this.decisionIdempotencyKey(tenantId, sessionId, principalId, payloadHash);
    const existingAction = this.findDecisionAction(session, principalId, idempotencyKey);
    if (existingAction) {
      return this.replayDecisionReceipt(tenantId, sessionId, session, existingAction, payloadHash);
    }
    const occurredAtMs = Date.now();
    const actionId = randomUUID();
    const entry = {
      id: actionId,
      action: 'visit_decision',
      decision,
      principalId,
      idempotencyKey,
      idempotencyPayloadHash: payloadHash,
      status: 'recorded',
      approvedByName: this.nonEmpty(input.approvedByName),
      approvedByRole: this.nonEmpty(input.approvedByRole),
      approvalNote: note,
      approvalExpiresAt: input.approvalExpiresAt
        ? Date.parse(String(input.approvalExpiresAt))
        : undefined,
      notes: this.nonEmpty(input.notes),
      createdAt: occurredAtMs,
      createdBy: this.nonEmpty(input.actorDisplayName),
      createdBySubject: principalId,
      notificationIntent:
        decision === 'escalated'
          ? {
              status: 'pending',
              alertId: `lpr-escalated:${tenantId}:${actionId}`,
              nextAttemptAt: occurredAtMs,
            }
          : undefined,
    };
    const write = await withLprTenantWrite(this.visitSessionModel.db,tenantId,async mongoSession=>await this.visitSessionModel.updateOne(
      {
        _id: session._id,
        tenantId,
        operatorActions: {
          $not: {
            $elemMatch: {
              action: 'visit_decision',
              principalId,
              idempotencyKey,
            },
          },
        },
      },
      {
        $push: { operatorActions: entry },
        $set: { disposition: decision },
      }, { session: mongoSession },
    ));
    if (Number(write.modifiedCount ?? 0) !== 1) {
      const concurrentSession = await this.loadUpdatedSessionDoc(tenantId, session._id, sessionId);
      const concurrentAction = this.findDecisionAction(
        concurrentSession,
        principalId,
        idempotencyKey,
      );
      if (!concurrentAction) {
        throw new ConflictException('visit decision idempotency conflict');
      }
      return this.replayDecisionReceipt(
        tenantId,
        sessionId,
        concurrentSession,
        concurrentAction,
        payloadHash,
      );
    }
    const updated = await this.loadUpdatedSessionDoc(tenantId, session._id, sessionId);
    await this.tryDeliverDecisionEffects(tenantId, updated, entry, sessionId);
    return this.decisionReceipt(tenantId, sessionId, entry, false);
  }

  async flagVisitToAuthorities(payload: LprAuthorityPayload) {
    const { tenantId, sessionId, input, session } = await this.loadSession(payload);
    if (!this.nonEmpty(session.cameraId) || !this.nonEmpty(session.plateText))
      throw new BadRequestException('LPR_AUTHORITY_FLAG_EVIDENCE_UNAVAILABLE');
    const claimId = randomUUID();
    const actionId = randomUUID();
    const entry = {
      id: actionId,
      action: 'authority_flag',
      reason: this.nonEmpty(input.reason),
      notes: this.nonEmpty(input.notes),
      createdAt: Date.now(),
      createdBy: this.nonEmpty(input.actorDisplayName),
      createdBySubject: this.nonEmpty(input.actorId),
      notificationIntent: { status: 'processing', claimId, claimedAt: Date.now(), alertId: `lpr-authority:${tenantId}:${actionId}` },
    };
    const intentWrite = await withLprTenantWrite(this.visitSessionModel.db,tenantId,async mongoSession=>await this.visitSessionModel.updateOne(
      { _id: session._id, tenantId, operatorActions: { $not: { $elemMatch: {
        action: 'authority_flag', 'notificationIntent.status': { $ne: 'emitted' },
      } } } },
      { $push: { operatorActions: entry } }, { session: mongoSession },
    ));
    if (Number(intentWrite.modifiedCount ?? 0) !== 1) {
      throw new ConflictException('LPR_AUTHORITY_FLAG_INTENT_NOT_RECORDED');
    }
    try {
      await this.notifyAuthorityFlag(tenantId, session, entry, sessionId);
      // alerts.notify acknowledges handling, not durable canonical Alert persistence
      // or provider delivery. Preserve the outcome for explicit reconciliation.
      if (!await this.markDecisionEffect(tenantId,session._id,entry.id,claimId,'unknown')) throw new Error('LPR_AUTHORITY_FLAG_SETTLEMENT_UNKNOWN');
    } catch (error) {
      await this.markDecisionEffect(tenantId,session._id,entry.id,claimId,'unknown');
      throw error;
    }
    return { ...(await this.loadUpdatedSession(tenantId, session._id, sessionId)), notificationOutcome: 'unknown' as const };
  }

  async assertVisitSessionAccess(payload: LprAuthorityPayload): Promise<void> {
    await this.loadSession(payload);
  }

  private async loadSession(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const sessionId =
      this.nonEmpty(payload.visitId) ??
      this.nonEmpty(payload.id) ??
      this.nonEmpty(payload.sessionId);
    if (!sessionId) {
      throw new BadRequestException('id is required');
    }
    const query = {
      tenantId,
      $or: this.buildIdOr(sessionId),
      ...this.buildAllowedCameraFilter(payload.allowedCameraIds),
    };
    const session = await this.visitSessionModel.findOne(query).lean();
    if (!session) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }
    return { tenantId, sessionId, input: this.inputBody(payload), session };
  }

  private async loadUpdatedSession(tenantId: string, id: unknown, sessionId: string) {
    const updated = await this.loadUpdatedSessionDoc(tenantId, id, sessionId);
    return this.serializeVisitSession(updated, tenantId);
  }

  private async loadUpdatedSessionDoc(tenantId: string, id: unknown, sessionId: string) {
    const updated = await this.visitSessionModel.findOne({ _id: id, tenantId }).lean();
    if (!updated) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }
    return updated;
  }

  private findDecisionAction(session: LprDoc, principalId: string, idempotencyKey: string) {
    const actions = Array.isArray(session.operatorActions)
      ? session.operatorActions.map((entry) => entry as LprDoc)
      : [];
    return actions.find(
      (entry) =>
        entry.action === 'visit_decision' &&
        this.nonEmpty(entry.principalId) === principalId &&
        this.nonEmpty(entry.idempotencyKey) === idempotencyKey,
    );
  }

  private async replayDecisionReceipt(
    tenantId: string,
    sessionId: string,
    session: LprDoc,
    action: LprDoc,
    expectedPayloadHash: string,
  ) {
    if (this.nonEmpty(action.idempotencyPayloadHash) !== expectedPayloadHash) {
      throw new ConflictException('visit decision idempotency payload conflict');
    }
    await this.tryDeliverDecisionEffects(tenantId, session, action, sessionId);
    return this.decisionReceipt(tenantId, sessionId, action, true);
  }

  private decisionReceipt(tenantId: string, visitId: string, action: LprDoc, replayed: boolean) {
    const actionId = this.nonEmpty(action.id);
    const occurredAt = this.numberToIso(action.createdAt);
    if (!actionId || !occurredAt) {
      throw new ConflictException('visit decision receipt is incomplete');
    }
    return {
      tenantId,
      visitId,
      actionId,
      status: 'recorded' as const,
      replayed,
      occurredAt,
      notificationStatus: this.nonEmpty(this.recordValue(action.notificationIntent, 'status')),
    };
  }

  private decisionPayloadHash(decision: string, note?: string) {
    return createHash('sha256')
      .update(JSON.stringify({ decision, note: note ?? null }))
      .digest('hex');
  }

  private decisionIdempotencyKey(
    tenantId: string,
    sessionId: string,
    principalId: string,
    payloadHash: string,
  ) {
    return `lpr.visit-decision:${createHash('sha256').update(`${tenantId}:${sessionId}:${principalId}:${payloadHash}`).digest('hex')}`;
  }
  private async tryDeliverDecisionEffects(
    tenantId: string,
    session: LprDoc,
    action: LprDoc,
    sessionId: string,
    automatic = false,
  ) {
    try {
      await this.deliverDecisionEffects(tenantId, session, action, sessionId, automatic);
    } catch {
      this.logger.warn('Visit decision saved; escalation outcome requires reconciliation');
    }
  }

  private async deliverDecisionEffects(
    tenantId: string,
    session: LprDoc,
    action: LprDoc,
    sessionId: string,
    automatic = false,
  ) {
    const actionId = this.nonEmpty(action.id);
    if (!actionId) return;

    if (this.nonEmpty(action.decision) !== 'escalated') return;
    const claimId = await this.claimDecisionEffect(tenantId, session._id, actionId, automatic);
    if (claimId) {
      try {
        await this.notifyEscalatedDecision(tenantId, session, action, sessionId);
        if (await this.markDecisionEffect(tenantId, session._id, actionId, claimId, 'emitted')) {
          action.notificationIntent = {
            ...(action.notificationIntent as LprDoc),
            status: 'emitted',
          };
        }
      } catch (error) {
        if (await this.markDecisionEffect(tenantId, session._id, actionId, claimId, 'unknown')) {
          action.notificationIntent = { ...(action.notificationIntent as LprDoc), status: 'unknown' };
        }
        throw error;
      }
    }
  }

  private dueDecisionEffects(now: number, prefix: string) {
    return [
      {
        [`${prefix}.status`]: 'pending',
        $or: [
          { [`${prefix}.nextAttemptAt`]: { $lte: now } },
          { [`${prefix}.nextAttemptAt`]: { $exists: false } },
        ],
      },
    ];
  }

  private async claimDecisionEffect(
    tenantId: string,
    sessionObjectId: unknown,
    actionId: string,
    automatic = false,
  ) {
    const effect = 'notificationIntent';
    const claimId = randomUUID();
    const result = await withLprTenantWrite(this.visitSessionModel.db,tenantId,async session=>await this.visitSessionModel.updateOne(
      {
        _id: sessionObjectId,
        tenantId,
        operatorActions: {
          $elemMatch: {
            id: actionId,
            $or: automatic
              ? this.dueDecisionEffects(Date.now(), effect)
              : [{ [`${effect}.status`]: 'pending' }],
          },
        },
      },
      {
        $set: {
          [`operatorActions.$[action].${effect}.status`]: 'processing',
          [`operatorActions.$[action].${effect}.claimId`]: claimId,
          [`operatorActions.$[action].${effect}.claimedAt`]: Date.now(),
        },
      },
      { arrayFilters: [{ 'action.id': actionId }], session },
    ));
    return Number(result.modifiedCount ?? 0) === 1 ? claimId : null;
  }

  private async markDecisionEffect(
    tenantId: string,
    sessionObjectId: unknown,
    actionId: string,
    claimId: string,
    status: 'pending' | 'emitted' | 'unknown',
  ) {
    const effect = 'notificationIntent';
    const result = await withLprTenantWrite(this.visitSessionModel.db,tenantId,async session=>await this.visitSessionModel.updateOne(
      {
        _id: sessionObjectId,
        tenantId,
        operatorActions: { $elemMatch: { id: actionId, 'notificationIntent.claimId': claimId } },
      },
      {
        $set: {
          [`operatorActions.$[action].${effect}.status`]: status,
          ...(status === 'emitted' ? { [`operatorActions.$[action].${effect}.emittedAt`]: Date.now() }
            : status === 'pending' ? { [`operatorActions.$[action].${effect}.nextAttemptAt`]: Date.now() + 30_000 } : {}),
        },
      },
      { arrayFilters: [{ 'action.id': actionId, 'action.notificationIntent.claimId': claimId }], session },
    ));
    return Number(result.modifiedCount ?? 0) === 1;
  }

  private recordValue(value: unknown, key: string) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    return (value as Record<string, unknown>)[key];
  }

  private async notifyEscalatedDecision(
    tenantId: string,
    session: LprDoc,
    action: LprDoc,
    sessionId: string,
  ) {
    const cameraId = this.nonEmpty(session.cameraId);
    const alertId = this.nonEmpty(this.recordValue(action.notificationIntent, 'alertId'));
    const occurredAt = this.numberToIso(action.createdAt);
    if (!cameraId || !alertId || !occurredAt) {
      throw new BadRequestException('Escalation evidence is incomplete');
    }
    const response = await firstValueFrom(
      this.alertsClient
        .send(
          { cmd: 'alerts.create' },
          this.withOptionalInternalToken({
            tenantId,
            body: {
              id: alertId,
              cameraId,
              ts: Date.parse(occurredAt),
              type: 'lpr_visit_escalated',
              alertTypeKey: 'lpr_visit_escalated',
              payload: {
                message: 'LPR visit escalated for operator response',
                lpr: {
                  sessionId,
                  actionId: this.nonEmpty(action.id),
                  cameraId,
                  cameraName: this.nonEmpty(session.cameraName),
                  zoneId: this.nonEmpty(session.zoneId),
                  zoneName: this.nonEmpty(session.zoneName),
                },
                alertTags: ['LPR escalated'],
              },
            },
          }),
        )
        .pipe(timeout(5000), defaultIfEmpty(undefined)),
    );
    if (
      this.nonEmpty(this.recordValue(response, 'id')) !== alertId ||
      this.recordValue(response, 'suppressed') === true
    ) {
      throw new ConflictException('Escalation Alert persistence was not acknowledged');
    }
  }

  private async notifyAuthorityFlag(
    tenantId: string,
    session: LprDoc,
    action: LprDoc,
    sessionId: string,
  ) {
    const cameraId = this.nonEmpty(session.cameraId);
    const plateText = this.nonEmpty(session.plateText);
    const alertId = this.nonEmpty(this.recordValue(action.notificationIntent, 'alertId'));
    if (!cameraId || !plateText || !alertId) {
      throw new Error('LPR_AUTHORITY_FLAG_EVIDENCE_UNAVAILABLE');
    }
    const response=await firstValueFrom(
      this.alertsClient
        .send(
          { cmd: 'alerts.notify' },
          this.withOptionalInternalToken({
            tenantId,
            id: alertId,
            deviceId: cameraId,
            type: 'lpr_authority_flagged',
            category: 'suspicious',
            severity: 'high',
            level: 'warning',
            message: `Vehicle ${plateText} flagged to authorities`,
            createdAt: new Date().toISOString(),
            payload: {
              lpr: {
                sessionId,
                plateText,
                reason: action.reason,
                notes: action.notes,
                actorId: action.createdBySubject,
                actorDisplayName: action.createdBy,
                cameraId,
                cameraName: this.nonEmpty(session.cameraName),
                zoneId: this.nonEmpty(session.zoneId),
                zoneName: this.nonEmpty(session.zoneName),
              },
              alertTags: ['Authority flagged'],
            },
          }),
        )
        .pipe(timeout(5000), defaultIfEmpty(undefined)),
    );
    if (this.recordValue(response,'acknowledged')!==true || this.recordValue(response,'alertId')!==alertId)
      throw new Error('LPR_AUTHORITY_FLAG_SETTLEMENT_UNKNOWN');
  }

  private inputBody(payload: LprAuthorityPayload) {
    return payload.body && typeof payload.body === 'object' ? payload.body : payload;
  }

  private buildAllowedCameraFilter(allowedCameraIds?: string[]) {
    if (!Array.isArray(allowedCameraIds)) {
      return {};
    }
    const expanded = this.expandCameraIds(allowedCameraIds);
    return { cameraId: { $in: expanded } };
  }

  private expandCameraIds(cameraIds: string[]) {
    const expanded = new Set<string>();
    for (const value of cameraIds) {
      const trimmed = value?.trim();
      if (!trimmed) continue;
      expanded.add(trimmed);
      expanded.add(trimmed.toLowerCase());
    }
    return [...expanded];
  }

  private buildIdOr(id: string) {
    const candidates: LprDoc[] = [{ id }];
    if (/^[a-f\d]{24}$/i.test(id)) {
      candidates.push({ _id: id });
    }
    return candidates;
  }

  private resolvePolicyToggleState(input: LprDoc, existing?: LprDoc | null) {
    const seededFromExisting = {
      alertOnDetection: existing?.alertOnDetection === true || existing?.mode === 'monitor',
      automateGateAccess: existing?.automateGateAccess === true || existing?.mode === 'auto_allow',
      restrictEntry: existing?.restrictEntry === true || existing?.mode === 'restrict',
    };
    const mode = this.nonEmpty(input.mode)?.toLowerCase();
    if (mode && !POLICY_MODES.includes(mode as (typeof POLICY_MODES)[number])) {
      throw new BadRequestException('valid mode is required');
    }
    let next = { ...seededFromExisting };
    if (mode) {
      next = this.policyStateFromLegacyMode(mode as (typeof POLICY_MODES)[number]);
    }
    if (typeof input.alertOnDetection === 'boolean') {
      next.alertOnDetection = input.alertOnDetection;
    }
    if (typeof input.automateGateAccess === 'boolean') {
      next.automateGateAccess = input.automateGateAccess;
    }
    if (typeof input.restrictEntry === 'boolean') {
      next.restrictEntry = input.restrictEntry;
    }
    if (next.automateGateAccess && next.restrictEntry) {
      throw new BadRequestException('automateGateAccess and restrictEntry cannot both be true');
    }
    return next;
  }

  private policyStateFromLegacyMode(mode: (typeof POLICY_MODES)[number]) {
    if (mode === 'monitor') {
      return {
        alertOnDetection: true,
        automateGateAccess: false,
        restrictEntry: false,
      };
    }
    if (mode === 'restrict') {
      return {
        alertOnDetection: true,
        automateGateAccess: false,
        restrictEntry: true,
      };
    }
    if (mode === 'auto_allow') {
      return {
        alertOnDetection: false,
        automateGateAccess: true,
        restrictEntry: false,
      };
    }
    return {
      alertOnDetection: false,
      automateGateAccess: false,
      restrictEntry: false,
    };
  }

  private deriveLegacyPolicyMode(input: {
    alertOnDetection?: boolean;
    automateGateAccess?: boolean;
    restrictEntry?: boolean;
  }) {
    if (input.restrictEntry) return 'restrict';
    if (input.automateGateAccess) return 'auto_allow';
    if (input.alertOnDetection) return 'monitor';
    return 'log_only';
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

  private serializePolicy(item: LprDoc | null, expectedTenantId: string) {
    if (!item) {
      throw new NotFoundException('LPR vehicle policy not found');
    }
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
      alertTypeKey: this.nonEmpty(item.alertTypeKey),
      severity: this.nonEmpty(item.severity),
      notes: this.nonEmpty(item.notes),
      expiresAt:
        typeof item.expiresAt === 'number' && Number.isFinite(item.expiresAt)
          ? new Date(item.expiresAt).toISOString()
          : undefined,
      createdBy: this.nonEmpty(item.createdBy),
      updatedBy: this.nonEmpty(item.updatedBy),
    };
  }

  private serializeVisitSession(item: LprDoc, expectedTenantId: string) {
    const tenantId = this.requireMatchingTenant(item, expectedTenantId);
    const operatorActions = Array.isArray(item.operatorActions)
      ? item.operatorActions.map((entry) => entry as LprDoc)
      : [];
    const visitorLog = Array.isArray(item.visitorLog)
      ? item.visitorLog.map((entry) => entry as LprDoc)
      : [];
    const visitDecisions = operatorActions
      .filter(
        (entry) =>
          entry.action === 'visit_decision' &&
          typeof entry.decision === 'string' &&
          (LPR_VISIT_DECISIONS as readonly string[]).includes(entry.decision),
      )
      .map((entry) => ({
        tenantId,
        id: String(entry.id ?? ''),
        decision: String(entry.decision ?? ''),
        approvalNote: this.nonEmpty(entry.approvalNote),
        approvedByName: this.nonEmpty(entry.approvedByName),
        approvedByRole: this.nonEmpty(entry.approvedByRole),
        approvalExpiresAt: this.numberToIso(entry.approvalExpiresAt),
        notes: this.nonEmpty(entry.notes),
        createdAt: this.numberToIso(entry.createdAt) ?? new Date().toISOString(),
        createdBy: this.nonEmpty(entry.createdBy),
        createdBySubject: this.nonEmpty(entry.createdBySubject),
      }));

    return {
      tenantId,
      id: String(item.id ?? item._id ?? ''),
      plateText: String(item.plateText ?? ''),
      normalizedPlateText: String(item.normalizedPlateText ?? ''),
      cameraId: String(item.cameraId ?? ''),
      agentId: String(item.agentId ?? ''),
      entryAt: this.numberToIso(item.entryAt) ?? new Date().toISOString(),
      status: String(item.status ?? 'open'),
      policyStatus: String(item.policyStatus ?? 'unconfigured'),
      confidence: Number(item.confidence ?? 0) || 0,
      direction: String(item.direction ?? 'unknown'),
      watchlistStatus: this.nonEmpty(item.watchlistStatus) ?? 'unknown',
      vehicleClass: this.nonEmpty(item.vehicleClass),
      relationRefs: {
        alertRef: this.opaqueRelation(item.alertId),
        recordingRef: this.opaqueRelation(
          item.recordingId ?? this.recordValue(item.recording, 'id'),
        ),
        evidenceRef: this.opaqueRelation(item.evidenceId ?? item.snapshotId ?? item.captureId),
        sourceEventRef: this.opaqueRelation(item.sourceEventId),
      },
      visitorLog: visitorLog.map((entry) => ({
        tenantId,
        id: String(entry.id ?? ''),
        plateText: String(item.plateText ?? ''),
        cameraId: String(item.cameraId ?? ''),
        visitId: String(item.id ?? item._id ?? ''),
        purpose: this.nonEmpty(entry.purpose),
        destination: this.nonEmpty(entry.destination),
        passengerCount: typeof entry.passengerCount === 'number' ? entry.passengerCount : undefined,
        expectedDuration: this.nonEmpty(entry.expectedDuration),
        notes: this.nonEmpty(entry.notes),
        createdAt: this.numberToIso(entry.createdAt) ?? new Date().toISOString(),
        createdBy: this.nonEmpty(entry.createdBy),
        createdBySubject: this.nonEmpty(entry.createdBySubject),
      })),
      operatorActions: operatorActions.map((entry) => ({
        tenantId,
        id: String(entry.id ?? ''),
        action: String(entry.action ?? ''),
        reason: this.nonEmpty(entry.reason),
        notes: this.nonEmpty(entry.notes),
        decision: this.nonEmpty(entry.decision),
        createdAt: this.numberToIso(entry.createdAt) ?? new Date().toISOString(),
        createdBy: this.nonEmpty(entry.createdBy),
        createdBySubject: this.nonEmpty(entry.createdBySubject),
      })),
      visitDecisions,
      latestVisitDecision: visitDecisions.at(-1),
    };
  }

  private numberToIso(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value)
      ? new Date(value).toISOString()
      : undefined;
  }

  private opaqueRelation(value: unknown) {
    const normalized = this.nonEmpty(value);
    if (!normalized || /^(?:https?|gs|s3):|[\\/]/i.test(normalized)) return undefined;
    return normalized;
  }

  private requireMatchingTenant(item: LprDoc, expectedTenantId: string) {
    const tenantId = this.nonEmpty(item.tenantId);
    if (!tenantId || tenantId !== expectedTenantId) {
      throw new BadRequestException('LPR owner row tenant mismatch');
    }
    return tenantId;
  }

  private withOptionalInternalToken(payload: LprDoc) {
    const token = resolveSecretEnvValue({
      fileKeys: ['INTERNAL_SERVICE_TOKEN_FILE'], valueKeys: ['INTERNAL_SERVICE_TOKEN', 'INTERNAL_TOKEN'],
      readFile: path => readFileSync(path, 'utf8'),
    });
    return token ? { ...payload, internalToken: token } : payload;
  }

  private requireTenant(payload: LprAuthorityPayload) {
    const tenantId = payload.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private nonEmpty(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }
}
