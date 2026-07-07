import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { defaultIfEmpty, firstValueFrom } from 'rxjs';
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
export class LprAuthorityService {
  private readonly alertsClient: Pick<ClientProxy, 'send'>;
  private readonly ledgerClient: Pick<ClientProxy, 'send'>;

  constructor(
    @InjectModel(LPR_VISIT_SESSION_MODEL)
    private readonly visitSessionModel: Model<LprDoc>,
    @InjectModel(LPR_VEHICLE_POLICY_MODEL)
    private readonly vehiclePolicyModel: Model<LprDoc>,
    @InjectModel(LPR_PURPOSE_MODEL)
    private readonly purposeModel: Model<LprDoc>,
    @Optional()
    alertsClient?: Pick<ClientProxy, 'send'>,
    @Optional()
    ledgerClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.alertsClient =
      alertsClient ??
      createInternalTcpClient({
        hostEnvKeys: ['ALERTS_SERVICE_HOST'],
        portEnvKeys: ['ALERTS_SERVICE_PORT'],
        defaultHost: 'alerts-service',
      });
    this.ledgerClient =
      ledgerClient ??
      createInternalTcpClient({
        hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'],
        portEnvKeys: ['OPERATIONS_LEDGER_SERVICE_PORT', 'OPERATIONS_LEDGER_PORT'],
        defaultHost: 'operations-ledger-service',
        tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED'],
      });
  }

  async upsertVehiclePolicy(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const input = this.inputBody(payload);
    const plateText = this.nonEmpty(input.plateText)?.toUpperCase();
    if (!plateText) {
      throw new BadRequestException('plateText is required');
    }
    const normalizedPlateText = this.normalizePlateText(plateText);
    const id = this.nonEmpty(input.id);
    const existing = await this.vehiclePolicyModel
      .findOne(id ? { tenantId, $or: this.buildIdOr(id) } : { tenantId, normalizedPlateText })
      .lean();
    const toggles = this.resolvePolicyToggleState(input, existing);
    const mode = this.deriveLegacyPolicyMode(toggles);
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
        this.nonEmpty(input.alertTypeKey) ??
        (toggles.restrictEntry
          ? 'lpr_restricted_vehicle'
          : toggles.alertOnDetection
            ? 'lpr_monitored_vehicle'
            : undefined),
      severity: this.nonEmpty(input.severity)?.toLowerCase(),
      notes: this.nonEmpty(input.notes),
      expiresAt: input.expiresAt ? Date.parse(String(input.expiresAt)) : undefined,
      createdBy: this.nonEmpty(input.actorDisplayName),
      updatedBy: this.nonEmpty(input.actorDisplayName),
    };

    const doc = await this.vehiclePolicyModel
      .findOneAndUpdate(
        id ? { tenantId, $or: this.buildIdOr(id) } : { tenantId, normalizedPlateText },
        {
          $set: update,
          $setOnInsert: { createdBy: update.createdBy },
        },
        {
          new: true,
          upsert: true,
        },
      )
      .lean();
    return this.serializePolicy(doc);
  }

  async deleteVehiclePolicy(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const id = this.nonEmpty(payload.id) ?? this.nonEmpty(payload.policyId);
    if (!id) {
      throw new BadRequestException('id is required');
    }
    const deleted = await this.vehiclePolicyModel.findOneAndDelete({
      tenantId,
      $or: this.buildIdOr(id),
    });
    if (!deleted) {
      throw new NotFoundException(`LPR vehicle policy "${id}" not found`);
    }
    return { id, deleted: true };
  }

  async replacePurposes(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const items = Array.isArray(payload.items) ? payload.items : [];
    await this.purposeModel.deleteMany({ tenantId });
    const docs = items
      .map((item, index) => ({
        tenantId,
        label: this.nonEmpty(item.label) ?? '',
        enabled: item.enabled !== false,
        sortOrder: Number(item.sortOrder) || index,
      }))
      .filter((item) => item.label);
    if (docs.length > 0) {
      await this.purposeModel.insertMany(docs, { ordered: false });
    }
    return this.listPurposes({ tenantId });
  }

  async listPurposes(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const items = await this.purposeModel
      .find({ tenantId })
      .sort({ sortOrder: 1, label: 1 })
      .lean();
    return { data: items.map((item) => this.serializePurpose(item)) };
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
    await this.visitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { visitorLog: entry } },
    );
    return this.loadUpdatedSession(tenantId, session._id, sessionId);
  }

  async recordVisitDecision(payload: LprAuthorityPayload) {
    const { tenantId, sessionId, input, session } = await this.loadSession(payload);
    const decision = this.nonEmpty(input.decision);
    if (!decision || !LPR_VISIT_DECISIONS.includes(decision as never)) {
      throw new BadRequestException('valid visit decision is required');
    }
    const entry = {
      id: randomUUID(),
      action: 'visit_decision',
      decision,
      approvedByName: this.nonEmpty(input.approvedByName),
      approvedByRole: this.nonEmpty(input.approvedByRole),
      approvalNote: this.nonEmpty(input.approvalNote),
      approvalExpiresAt: input.approvalExpiresAt
        ? Date.parse(String(input.approvalExpiresAt))
        : undefined,
      notes: this.nonEmpty(input.notes),
      createdAt: Date.now(),
      createdBy: this.nonEmpty(input.actorDisplayName),
      createdBySubject: this.nonEmpty(input.actorId),
    };
    await this.visitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { operatorActions: entry } },
    );
    const updated = await this.loadUpdatedSessionDoc(tenantId, session._id, sessionId);
    await this.publishVisitDecisionToLedger(tenantId, updated, entry, sessionId);
    return this.serializeVisitSession(updated);
  }

  async flagVisitToAuthorities(payload: LprAuthorityPayload) {
    const { tenantId, sessionId, input, session } = await this.loadSession(payload);
    const entry = {
      id: randomUUID(),
      action: 'authority_flag',
      reason: this.nonEmpty(input.reason),
      notes: this.nonEmpty(input.notes),
      createdAt: Date.now(),
      createdBy: this.nonEmpty(input.actorDisplayName),
      createdBySubject: this.nonEmpty(input.actorId),
    };
    await this.visitSessionModel.updateOne(
      { _id: session._id, tenantId },
      { $push: { operatorActions: entry } },
    );
    await this.notifyAuthorityFlag(tenantId, session, entry, sessionId);
    return this.loadUpdatedSession(tenantId, session._id, sessionId);
  }

  private async loadSession(payload: LprAuthorityPayload) {
    const tenantId = this.requireTenant(payload);
    const sessionId = this.nonEmpty(payload.id) ?? this.nonEmpty(payload.sessionId);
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
    return this.serializeVisitSession(updated);
  }

  private async loadUpdatedSessionDoc(tenantId: string, id: unknown, sessionId: string) {
    const updated = await this.visitSessionModel.findOne({ _id: id, tenantId }).lean();
    if (!updated) {
      throw new NotFoundException(`LPR visit session "${sessionId}" not found`);
    }
    return updated;
  }

  private async publishVisitDecisionToLedger(
    tenantId: string,
    session: LprDoc,
    action: LprDoc,
    sessionId: string,
  ) {
    const decision = this.nonEmpty(action.decision);
    const plateText = this.nonEmpty(session.plateText);
    const cameraId = this.nonEmpty(session.cameraId);
    const actionId = this.nonEmpty(action.id);
    if (!decision || !plateText || !cameraId || !actionId) {
      return;
    }

    await firstValueFrom(
      this.ledgerClient
        .send(
          { cmd: 'operations.ledger.lpr_visit_decision.record' },
          this.withOptionalInternalToken({
            tenantId,
            siteId: this.nonEmpty(session.siteId),
            zoneId: this.nonEmpty(session.zoneId),
            zoneName: this.nonEmpty(session.zoneName),
            visitId: sessionId,
            actionId,
            decision,
            decisionLabel: this.formatVisitDecisionLabel(decision),
            reason: this.nonEmpty(action.notes) ?? this.nonEmpty(action.approvalNote),
            plateText,
            cameraId,
            cameraName: this.nonEmpty(session.cameraName),
            actorId: this.nonEmpty(action.createdBySubject),
            actorDisplayName: this.nonEmpty(action.createdBy),
            occurredAt:
              typeof action.createdAt === 'number' && Number.isFinite(action.createdAt)
                ? new Date(action.createdAt).toISOString()
                : new Date().toISOString(),
            confidence:
              typeof session.confidence === 'number' && Number.isFinite(session.confidence)
                ? session.confidence
                : undefined,
            evidenceRefs: this.resolveLedgerEvidenceRefs(session),
            approval: {
              approvedByName: this.nonEmpty(action.approvedByName),
              approvedByRole: this.nonEmpty(action.approvedByRole),
              approvalNote: this.nonEmpty(action.approvalNote),
            },
            sourceEventType: 'lpr.visit_decision_recorded.v1',
          }),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  private resolveLedgerEvidenceRefs(session: LprDoc) {
    const entrySnapshot = this.recordValue(session.entrySnapshot, 'imageUrl');
    const exitSnapshot = this.recordValue(session.exitSnapshot, 'imageUrl');
    const firstSnapshot = Array.isArray(session.snapshots)
      ? this.recordValue(session.snapshots[0], 'imageUrl')
      : undefined;
    return {
      snapshotObjectId:
        this.nonEmpty(exitSnapshot) ??
        this.nonEmpty(entrySnapshot) ??
        this.nonEmpty(firstSnapshot),
      recordingId: this.nonEmpty(this.recordValue(session.recording, 'url')),
    };
  }

  private recordValue(value: unknown, key: string) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    return (value as Record<string, unknown>)[key];
  }

  private formatVisitDecisionLabel(decision: string) {
    return decision
      .split('_')
      .map((part, index) =>
        index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part,
      )
      .join(' ');
  }

  private async notifyAuthorityFlag(
    tenantId: string,
    session: LprDoc,
    action: LprDoc,
    sessionId: string,
  ) {
    const cameraId = this.nonEmpty(session.cameraId);
    const plateText = this.nonEmpty(session.plateText);
    if (!cameraId || !plateText) {
      return;
    }
    await firstValueFrom(
      this.alertsClient
        .send(
          { cmd: 'alerts.notify' },
          this.withOptionalInternalToken({
            tenantId,
            id: `lpr-authority:${sessionId}:${Date.now()}`,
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
        .pipe(defaultIfEmpty(undefined)),
    );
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

  private serializePurpose(item: LprDoc) {
    return {
      id: String(item.id ?? item._id ?? ''),
      label: String(item.label ?? ''),
      enabled: item.enabled !== false,
      sortOrder: Number(item.sortOrder ?? 0) || 0,
    };
  }

  private serializePolicy(item: LprDoc | null) {
    if (!item) {
      throw new NotFoundException('LPR vehicle policy not found');
    }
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

  private serializeVisitSession(item: LprDoc) {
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
          LPR_VISIT_DECISIONS.includes(entry.decision as never),
      )
      .map((entry) => ({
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
      visitorLog: visitorLog.map((entry) => ({
        id: String(entry.id ?? ''),
        plateText: String(item.plateText ?? ''),
        cameraId: String(item.cameraId ?? ''),
        visitId: String(item.id ?? item._id ?? ''),
        purpose: this.nonEmpty(entry.purpose),
        destination: this.nonEmpty(entry.destination),
        passengerCount:
          typeof entry.passengerCount === 'number' ? entry.passengerCount : undefined,
        expectedDuration: this.nonEmpty(entry.expectedDuration),
        contactName: this.nonEmpty(entry.contactName),
        contactPhone: this.nonEmpty(entry.contactPhone),
        badgeRef: this.nonEmpty(entry.badgeRef),
        notes: this.nonEmpty(entry.notes),
        createdAt: this.numberToIso(entry.createdAt) ?? new Date().toISOString(),
        createdBy: this.nonEmpty(entry.createdBy),
        createdBySubject: this.nonEmpty(entry.createdBySubject),
      })),
      operatorActions: operatorActions.map((entry) => ({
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
      latestVisitDecision: visitDecisions[0],
    };
  }

  private numberToIso(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value)
      ? new Date(value).toISOString()
      : undefined;
  }

  private withOptionalInternalToken(payload: LprDoc) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim() || process.env.INTERNAL_TOKEN?.trim();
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

  private normalizePlateText(value: string) {
    return value
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }
}
