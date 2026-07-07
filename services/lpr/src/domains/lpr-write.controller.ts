import { BadRequestException, Controller, Inject, Optional } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import { requireInternalServiceToken } from '../auth/internal-auth';
import { LprAuthorityService } from './lpr-authority.service';
import { LprOutboxService } from './lpr-outbox.service';
import { LprRecognitionMaterializer } from './lpr-recognition-materializer.service';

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
]);

@Controller()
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
  ) {}

  @MessagePattern({ cmd: 'lpr.vehicle_policies.upsert' })
  async upsertVehiclePolicy(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.vehicle_policies.upsert',
      eventType: 'lpr.vehicle-policy.upsert.requested',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: (input) => this.firstNonEmpty(input.policyId, input.id, input.plateText),
    });
    return (
      (await this.authorityService?.upsertVehiclePolicy(this.omitInternalToken(payload))) ??
      accepted
    );
  }

  @MessagePattern({ cmd: 'lpr.vehicle_policies.delete' })
  async deleteVehiclePolicy(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.vehicle_policies.delete',
      eventType: 'lpr.vehicle-policy.delete.requested',
      aggregateType: 'lpr.vehicle-policy',
      aggregateId: (input) => this.firstNonEmpty(input.policyId, input.id, input.plateText),
    });
    return (
      (await this.authorityService?.deleteVehiclePolicy(this.omitInternalToken(payload))) ??
      accepted
    );
  }

  @MessagePattern({ cmd: 'lpr.purposes.replace' })
  async replacePurposes(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.purposes.replace',
      eventType: 'lpr.purpose-catalog.replace.requested',
      aggregateType: 'lpr.purpose-catalog',
      aggregateId: () => 'purpose-catalog',
    });
    return (
      (await this.authorityService?.replacePurposes(this.omitInternalToken(payload))) ?? accepted
    );
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.visitor_log' })
  async appendVisitorLog(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.visit_sessions.visitor_log',
      eventType: 'lpr.visit-session.visitor-log.append.requested',
      aggregateType: 'lpr.visit-session',
      aggregateId: (input) => this.firstNonEmpty(input.visitId, input.sessionId, input.id),
    });
    return (
      (await this.authorityService?.appendVisitorLog(this.omitInternalToken(payload))) ?? accepted
    );
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.authority_flag' })
  async flagVisitToAuthorities(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.visit_sessions.authority_flag',
      eventType: 'lpr.visit-session.authority-flag.requested',
      aggregateType: 'lpr.visit-session',
      aggregateId: (input) => this.firstNonEmpty(input.visitId, input.sessionId, input.id),
    });
    return (
      (await this.authorityService?.flagVisitToAuthorities(this.omitInternalToken(payload))) ??
      accepted
    );
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.decision' })
  async recordVisitDecision(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.visit_sessions.decision',
      eventType: 'lpr.visit-session.decision.requested',
      aggregateType: 'lpr.visit-session',
      aggregateId: (input) => this.firstNonEmpty(input.visitId, input.sessionId, input.id),
    });
    return (
      (await this.authorityService?.recordVisitDecision(this.omitInternalToken(payload))) ??
      accepted
    );
  }

  @MessagePattern({ cmd: 'lpr.recognitions.ingest' })
  async ingestRecognition(@Payload() payload: LprWritePayload) {
    const result = await this.enqueue(payload, {
      command: 'lpr.recognitions.ingest',
      eventType: 'lpr.recognition.ingest.requested',
      aggregateType: 'lpr.recognition',
      aggregateId: (input) =>
        this.firstNonEmpty(input.recognitionId, input.eventId, input.sourceEventId, input.id),
    });
    const payloadWithoutToken = this.omitInternalToken(payload);
    const materialized = await this.recognitionMaterializer?.materialize(payloadWithoutToken);
    return materialized ? { ...result, materialized } : result;
  }

  @MessagePattern({ cmd: 'lpr.visit_sessions.rebuild' })
  async rebuildVisitSessions(@Payload() payload: LprWritePayload) {
    const accepted = await this.enqueue(payload, {
      command: 'lpr.visit_sessions.rebuild',
      eventType: 'lpr.visit-session.rebuild.requested',
      aggregateType: 'lpr.visit-session-rebuild',
      aggregateId: (input) => this.firstNonEmpty(input.rebuildId, input.cameraId, 'all-cameras'),
    });
    const rebuilt = await this.recognitionMaterializer?.rebuildVisitSessions(
      this.omitInternalToken(payload),
    );
    return rebuilt ? { ...accepted, rebuilt } : accepted;
  }

  private async enqueue(payload: LprWritePayload, command: LprOutboxCommand) {
    this.requireInternal(payload);
    const tenantId = this.requireTenant(payload);
    const payloadWithoutToken = {
      ...this.omitInternalToken(payload),
      tenantId,
    };
    const aggregateId = command.aggregateId(payload);
    const record = await this.outbox.append({
      tenantId,
      eventType: command.eventType,
      aggregateType: command.aggregateType,
      aggregateId,
      idempotencyKey: this.resolveIdempotencyKey(
        payload,
        command.command,
        aggregateId,
        payloadWithoutToken,
      ),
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
