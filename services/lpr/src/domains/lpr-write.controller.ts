import {
  BadRequestException,
  ConflictException,
  Controller,
  Inject,
  Optional,
  UseFilters,
} from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import type { TenantPurgeRequest, TenantPurgeResult } from '@veyviz/contracts';
import { createHash } from 'node:crypto';
import { requireInternalServiceToken } from '../auth/internal-auth';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import {
  buildLprAnalyticsSummaryFact,
  LPR_ANALYTICS_SUMMARY_FACT_TYPE,
} from '../contracts/lpr-analytics-summary-facts';
import { LprAuthorityService } from './lpr-authority.service';
import { LprOutboxService } from './lpr-outbox.service';
import { LprRecognitionMaterializer } from './lpr-recognition-materializer.service';
import { LprTenantPurgeService } from './lpr-tenant-purge.service';
import { LprSnapshotUploadService, managedSnapshotPointer } from '../uploads/lpr-snapshot-upload.service';

type LprWritePayload = Record<string, unknown> & {
  tenantId?: string;
  internalToken?: string;
  idempotencyKey?: string;
};

type LprOutboxCommand = {
  command: (typeof LprWriteController.nativeWriteCommands)[number];
  eventType: string;
  aggregateType: string;
  aggregateId: (payload: LprWritePayload) => string;
};

const SENSITIVE_PAYLOAD_KEYS = new Set([
  'accesstoken',
  'access_token',
  'authorization',
  'claimsnapshot',
  'clientsecret',
  'client_secret',
  'cookie',
  'idtoken',
  'id_token',
  'internaltoken',
  'internal_token',
  'privatekey',
  'private_key',
  'refreshtoken',
  'refresh_token',
  'token',
  'verifiedsnapshot',
]);

@Controller()
@UseFilters(HttpRpcExceptionFilter)
export class LprWriteController {
  static readonly nativeWriteCommands = [
    'lpr.vehicle_policies.upsert',
    'lpr.vehicle_policies.delete',
    'lpr.purposes.replace',
    'lpr.visit_sessions.visitor_log',
    'lpr.visit_sessions.authority_flag',
    'lpr.visit_sessions.decision',
    'lpr.recognitions.ingest',
    'lpr.visit_sessions.rebuild',
  ] as const;

  constructor(
    private readonly outbox: LprOutboxService,
    @Inject(LprRecognitionMaterializer)
    private readonly recognitionMaterializer?: LprRecognitionMaterializer,
    @Optional()
    private readonly authorityService?: LprAuthorityService,
    @Optional()
    private readonly tenantPurge?: LprTenantPurgeService,
    @Optional()
    private readonly snapshotUploads?: LprSnapshotUploadService,
  ) {}

  /**
   * `lpr.tenant.purge` — see `LprTenantPurgeService` for the collection-scoped delete. Refuses
   * rather than 500s when unwired, matching iam's `iam.tenant.purge` handler: the provider is
   * registered unconditionally by `LprModule`, so absent means a build that never registered it.
   */
  @MessagePattern({ cmd: 'lpr.tenant.purge' })
  purgeTenant(
    @Payload() payload: TenantPurgeRequest & { internalToken?: string },
  ): Promise<TenantPurgeResult> | TenantPurgeResult {
    requireInternalServiceToken(payload, 'lpr service');
    const tenantId = String(payload.tenantId ?? '').trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    if (!this.tenantPurge) {
      return { ok: false, reason: 'lpr_purge_service_not_wired' };
    }
    return this.tenantPurge.purgeTenant(tenantId);
  }

  @MessagePattern({ cmd: 'lpr.vehicle_policies.upsert' })
  async upsertVehiclePolicy(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.vehicle_policies.upsert',
      eventType: 'lpr.vehicle-policy.upsert.requested',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: (input) => this.firstNonEmpty(input.policyId, input.id, input.plateText),
    };
    const accepted = await this.enqueue(payload, command);
    const applied = await this.authorityService?.upsertVehiclePolicy(
      this.omitInternalToken(payload),
    );
    if (applied !== undefined)
      await this.appendAnalyticsSummary(payload, command, accepted, applied);
    return applied ?? accepted;
  }

  @MessagePattern({ cmd: 'lpr.vehicle_policies.delete' })
  async deleteVehiclePolicy(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.vehicle_policies.delete',
      eventType: 'lpr.vehicle-policy.delete.requested',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: (input) => this.firstNonEmpty(input.policyId, input.id, input.plateText),
    };
    const accepted = await this.enqueue(payload, command);
    const applied = await this.authorityService?.deleteVehiclePolicy(
      this.omitInternalToken(payload),
    );
    if (applied !== undefined)
      await this.appendAnalyticsSummary(payload, command, accepted, applied);
    return applied ?? accepted;
  }

  @MessagePattern({ cmd: 'lpr.purposes.replace' })
  async replacePurposes(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.purposes.replace',
      eventType: 'lpr.purpose-catalog.replace.requested',
      aggregateType: 'lpr.purpose-catalog',
      aggregateId: () => 'purpose-catalog',
    };
    const accepted = await this.enqueue(payload, command);
    const applied = await this.authorityService?.replacePurposes(this.omitInternalToken(payload));
    if (applied !== undefined)
      await this.appendAnalyticsSummary(payload, command, accepted, applied);
    return applied ?? accepted;
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.visitor_log' })
  async appendVisitorLog(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.visit_sessions.visitor_log',
      eventType: 'lpr.visit-session.visitor-log.append.requested',
      aggregateType: 'lpr.visit-session',
      aggregateId: (input) => this.firstNonEmpty(input.visitId, input.sessionId, input.id),
    };
    this.requireInternal(payload);
    await this.authorityService?.assertVisitSessionAccess(this.omitInternalToken(payload));
    const accepted = await this.enqueue(payload, command);
    const applied = await this.authorityService?.appendVisitorLog(this.omitInternalToken(payload));
    if (applied !== undefined)
      await this.appendAnalyticsSummary(payload, command, accepted, applied);
    return applied ?? accepted;
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.authority_flag' })
  async flagVisitToAuthorities(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.visit_sessions.authority_flag',
      eventType: 'lpr.visit-session.authority-flag.requested',
      aggregateType: 'lpr.visit-session',
      aggregateId: (input) => this.firstNonEmpty(input.visitId, input.sessionId, input.id),
    };
    this.requireInternal(payload);
    await this.authorityService?.assertVisitSessionAccess(this.omitInternalToken(payload));
    const accepted = await this.enqueue(payload, command);
    const applied = await this.authorityService?.flagVisitToAuthorities(
      this.omitInternalToken(payload),
    );
    if (applied !== undefined)
      await this.appendAnalyticsSummary(payload, command, accepted, applied);
    return applied ?? accepted;
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.decision' })
  async recordVisitDecision(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.visit_sessions.decision',
      eventType: 'lpr.visit-session.decision.requested',
      aggregateType: 'lpr.visit-session',
      aggregateId: (input) => this.firstNonEmpty(input.visitId, input.sessionId, input.id),
    };
    this.requireInternal(payload);
    const applied = await this.authorityService?.recordVisitDecision({
      ...this.omitInternalToken(payload),
      idempotencyKey: payload.idempotencyKey,
    });
    // Owner retry keys are principal-scoped; effects follow the saved action identity.
    const legacyKey = applied?.replayed
      ? await this.legacyDecisionKey(payload, command)
      : undefined;
    const accepted = await this.enqueue(
      payload,
      command,
      legacyKey ?? (applied ? `${command.command}:action:${applied.actionId}` : undefined),
    );
    if (applied !== undefined)
      await this.appendAnalyticsSummary(payload, command, accepted, applied);
    return applied ?? accepted;
  }

  @MessagePattern({ cmd: 'lpr.recognitions.ingest' })
  async ingestRecognition(@Payload() payload: LprWritePayload) {
    requireInternalServiceToken(payload, 'lpr service');
    if (!this.snapshotUploads && managedSnapshotPointer(payload)) throw new ConflictException('LPR snapshot authority unavailable');
    const verification = await this.snapshotUploads?.verifyRecognition(payload);
    const command: LprOutboxCommand = {
      command: 'lpr.recognitions.ingest',
      eventType: 'lpr.recognition.ingest.requested',
      aggregateType: 'lpr.recognition',
      aggregateId: (input) =>
        this.firstNonEmpty(input.recognitionId, input.eventId, input.sourceEventId, input.id),
    };
    const result = await this.enqueue(payload, command);
    const payloadWithoutToken = this.omitUnverifiedSnapshot(payload, verification?.snapshot);
    const materialized = verification
      ? await this.recognitionMaterializer?.materialize(payloadWithoutToken, verification.claimSnapshot)
      : await this.recognitionMaterializer?.materialize(payloadWithoutToken);
    if (materialized !== undefined) {
      await this.appendAnalyticsSummary(payload, command, result, materialized);
    }
    return materialized ? { ...result, materialized } : result;
  }

  private omitUnverifiedSnapshot(payload: LprWritePayload, verifiedSnapshot: unknown) {
    const result = this.omitInternalToken(payload);
    return verifiedSnapshot ? { ...result, verifiedSnapshot } : result;
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.rebuild' })
  async rebuildVisitSessions(@Payload() payload: LprWritePayload) {
    const command: LprOutboxCommand = {
      command: 'lpr.visit_sessions.rebuild',
      eventType: 'lpr.visit-session.rebuild.requested',
      aggregateType: 'lpr.visit-session-rebuild',
      aggregateId: (input) => this.firstNonEmpty(input.rebuildId, input.cameraId, 'all-cameras'),
    };
    const accepted = await this.enqueue(payload, command);
    const rebuilt = await this.recognitionMaterializer?.rebuildVisitSessions(
      this.omitInternalToken(payload),
    );
    if (rebuilt !== undefined) {
      await this.appendAnalyticsSummary(payload, command, accepted, rebuilt);
    }
    return rebuilt ? { ...accepted, rebuilt } : accepted;
  }

  private async enqueue(
    payload: LprWritePayload,
    command: LprOutboxCommand,
    idempotencyKey?: string,
  ) {
    this.requireInternal(payload);
    const tenantId = this.requireTenant(payload);
    const payloadWithoutToken = {
      ...this.omitInternalToken(payload),
      tenantId,
      ...(idempotencyKey && payload.idempotencyKey !== undefined
        ? { idempotencyKey: payload.idempotencyKey }
        : {}),
    };
    const aggregateId = command.aggregateId(payload);
    const record = await this.outbox.append({
      tenantId,
      eventType: command.eventType,
      aggregateType: command.aggregateType,
      aggregateId,
      idempotencyKey:
        idempotencyKey ??
        this.resolveIdempotencyKey(payload, command.command, aggregateId, payloadWithoutToken),
      payload: payloadWithoutToken,
      metadata: {
        command: command.command,
        source: 'lpr-write-controller',
      },
    });
    return {
      accepted: true,
      eventId: record.eventId,
      status: record.status,
    };
  }

  private async legacyDecisionKey(payload: LprWritePayload, command: LprOutboxCommand) {
    const aggregateId = command.aggregateId(payload);
    const legacyKey = this.resolveIdempotencyKey(
      payload,
      command.command,
      aggregateId,
      this.omitInternalToken(payload),
    );
    const legacy = await this.outbox.findExistingCommand({
      tenantId: this.requireTenant(payload),
      eventType: command.eventType,
      aggregateType: command.aggregateType,
      aggregateId,
      idempotencyKey: legacyKey,
    });
    if (!legacy) return undefined;
    const stored = legacy.payload;
    const principalId = this.optionalNonEmpty(stored?.principalId);
    const visitRefs = [stored?.visitId, stored?.sessionId, stored?.id].filter(
      (value) => value !== undefined,
    );
    const visits = visitRefs.map((value) => this.optionalNonEmpty(value));
    if (
      !stored ||
      typeof stored !== 'object' ||
      Array.isArray(stored) ||
      this.optionalNonEmpty(stored.tenantId) !== this.requireTenant(payload) ||
      !principalId ||
      !visits.length ||
      visits.some((value) => !value) ||
      new Set(visits).size !== 1 ||
      visits[0] !== aggregateId
    ) {
      throw new ConflictException('Existing LPR decision association is malformed');
    }
    if (principalId !== this.optionalNonEmpty(payload.principalId)) return undefined;
    const decisionFacts = (value: Record<string, unknown>) => {
      const body = value.body && typeof value.body === 'object' ? value.body : value;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new ConflictException('Existing LPR decision association is malformed');
      }
      const input = body as Record<string, unknown>;
      const decision = this.optionalNonEmpty(input.decision)?.toLowerCase();
      if (!decision) throw new ConflictException('Existing LPR decision association is malformed');
      return {
        decision,
        note: this.optionalNonEmpty(input.note) ?? this.optionalNonEmpty(input.approvalNote),
      };
    };
    const oldFacts = decisionFacts(stored),
      currentFacts = decisionFacts(payload);
    if (oldFacts.decision !== currentFacts.decision || oldFacts.note !== currentFacts.note) {
      if (!this.optionalNonEmpty(payload.idempotencyKey)) return undefined;
      throw new ConflictException('Existing LPR decision association conflicts with replay');
    }
    return legacyKey;
  }

  private async appendAnalyticsSummary(
    payload: LprWritePayload,
    command: LprOutboxCommand,
    accepted: { eventId: string },
    summaryLike: unknown,
  ) {
    const tenantId = this.requireTenant(payload);
    const aggregateId = this.analyticsAggregateId(tenantId, command, payload);
    const summary = this.summaryRecord(payload, summaryLike);
    const fact = buildLprAnalyticsSummaryFact({
      tenantId,
      command: command.command,
      aggregateType: command.aggregateType,
      aggregateId,
      causationEventId: accepted.eventId,
      summary,
    });
    await this.outbox.append({
      tenantId,
      eventType: LPR_ANALYTICS_SUMMARY_FACT_TYPE,
      aggregateType: command.aggregateType,
      aggregateId,
      idempotencyKey: fact.idempotencyKey,
      occurredAt: new Date(fact.occurredAt),
      payload: fact,
      metadata: {
        contract: LPR_ANALYTICS_SUMMARY_FACT_TYPE,
        consumer: 'analytics-service',
        source: 'lpr-service',
      },
    });
  }

  private summaryRecord(payload: LprWritePayload, value: unknown): Record<string, unknown> {
    const input = this.omitInternalToken(payload);
    const result =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
    const allowed = new Set([
      'alertOnDetection',
      'automateGateAccess',
      'cameraId',
      'deleted',
      'deletedSessionCount',
      'detectionCount',
      'enabled',
      'eventCount',
      'existingSessionCount',
      'id',
      'lnprUpserted',
      'materialized',
      'mode',
      'policyStatus',
      'processed',
      'reason',
      'requiresClearExisting',
      'restrictEntry',
      'siteId',
      'skipped',
      'sourceEventIdHash',
      'status',
      'visitSessionUpserted',
      'zoneId',
    ]);
    const summary: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(result)) {
      if (allowed.has(key)) summary[key] = child;
    }
    const body =
      input.body && typeof input.body === 'object' && !Array.isArray(input.body)
        ? (input.body as Record<string, unknown>)
        : input;
    for (const key of ['decision', 'mode', 'enabled', 'cameraId', 'siteId', 'zoneId']) {
      if (summary[key] === undefined && body[key] !== undefined) summary[key] = body[key];
    }
    return summary;
  }

  private analyticsAggregateId(
    tenantId: string,
    command: LprOutboxCommand,
    payload: LprWritePayload,
  ) {
    const source = command.aggregateId(payload);
    return createHash('sha256')
      .update(`${tenantId}:${command.aggregateType}:${source}`)
      .digest('hex');
  }

  private requireInternal(payload: LprWritePayload) {
    requireInternalServiceToken(payload, 'lpr service');
  }

  private requireTenant(payload: LprWritePayload) {
    const tenantId = String(payload.tenantId ?? '').trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }

  private omitInternalToken(payload: LprWritePayload) {
    const {
      idempotencyKey: _idempotencyKey,
      internalToken: _internalToken,
      ...safePayload
    } = payload;
    return this.scrubSensitiveObject(safePayload);
  }

  private firstNonEmpty(...values: unknown[]) {
    for (const value of values) {
      const normalized = this.optionalNonEmpty(value);
      if (normalized) return normalized;
    }
    return 'unknown';
  }

  private optionalNonEmpty(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private resolveIdempotencyKey(
    payload: LprWritePayload,
    command: LprOutboxCommand['command'],
    aggregateId: string,
    safePayload: Record<string, unknown>,
  ) {
    const explicit = this.optionalNonEmpty(payload.idempotencyKey);
    if (explicit) return explicit;
    if (aggregateId && aggregateId !== 'unknown') {
      return `${this.idempotencyCommandPrefix(command)}:${aggregateId}`;
    }
    return `${this.idempotencyCommandPrefix(command)}:${this.stablePayloadHash(safePayload)}`;
  }

  private idempotencyCommandPrefix(command: LprOutboxCommand['command']) {
    return command === 'lpr.recognitions.ingest' ? 'lpr.recognition' : command;
  }

  private stablePayloadHash(value: Record<string, unknown>) {
    return createHash('sha256').update(this.stableStringify(value)).digest('hex');
  }

  private stableStringify(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${this.stableStringify(record[key])}`)
        .join(',')}}`;
    }
    return JSON.stringify(value);
  }

  private scrubSensitiveObject(value: Record<string, unknown>) {
    return this.scrubSensitivePayload(value) as Record<string, unknown>;
  }

  private scrubSensitivePayload(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.scrubSensitivePayload(item));
    }
    if (!value || typeof value !== 'object') {
      return value;
    }

    const scrubbed: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      if (SENSITIVE_PAYLOAD_KEYS.has(key.toLowerCase())) {
        continue;
      }
      scrubbed[key] = this.scrubSensitivePayload(child);
    }
    return scrubbed;
  }
}
