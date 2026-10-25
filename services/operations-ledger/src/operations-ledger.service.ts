import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import type { OperationsLedgerCommand } from './contracts/operations-ledger-command-contracts';
import { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';

type AuthorizedOperationsLedgerPayload = Record<string, unknown> & {
  tenantId: string;
};

// A review status or exception decision is written straight onto the stored event, so the owner
// checks the vocabulary itself rather than trusting whoever called it.
const REVIEW_STATUSES = [
  'reviewing',
  'authorized',
  'escalated',
  'resolved',
  'false_positive',
] as const;

const EXCEPTION_DECISIONS = [
  'assigned_action',
  'authorized',
  'resolved',
  'false_alert',
  'incident_locked',
] as const;

@Injectable()
export class OperationsLedgerService {
  constructor(private readonly domain: OperationsLedgerDomainService) {}

  handleCommand(command: OperationsLedgerCommand, payload: unknown) {
    const input = this.requireAuthorizedPayload(payload);
    const allowedCameraIds = Array.isArray(input.allowedCameraIds)
      ? input.allowedCameraIds.map(String)
      : undefined;

    switch (command) {
      case 'operations.ledger.events':
        return this.domain.listEvents({
          ...this.listScope(input, allowedCameraIds),
          status: this.optionalString(input.status),
          from: this.optionalString(input.from),
          to: this.optionalString(input.to),
          limit: this.optionalString(input.limit),
        });
      case 'operations.ledger.events.review': {
        const body = this.requireBody(input, ['status', 'actorId', 'actorRole']);
        return this.domain.reviewEvent({
          tenantId: input.tenantId,
          eventId: this.requireString(input, 'eventId'),
          status: this.requireEnum(body, 'status', REVIEW_STATUSES),
          actorId: body.actorId,
          actorRole: body.actorRole,
          note: body.note,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.exceptions.get':
        return this.domain.getException({
          tenantId: input.tenantId,
          exceptionId: this.requireString(input, 'exceptionId'),
          allowedCameraIds,
        });
      case 'operations.ledger.exceptions.decision': {
        const body = this.requireBody(input, ['decision', 'actorId', 'actorRole']);
        return this.domain.decideException({
          tenantId: input.tenantId,
          exceptionId: this.requireString(input, 'exceptionId'),
          decision: this.requireEnum(body, 'decision', EXCEPTION_DECISIONS),
          actorId: body.actorId,
          actorRole: body.actorRole,
          note: body.note,
          assignToUserId: body.assignToUserId,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.areas':
        return this.domain.listAreas(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.areas.upsert': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.upsertArea({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.rules':
        return this.domain.listRules(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.rule_templates':
        return this.domain.listRuleTemplates(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.rule_instances.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createRuleInstance({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.rule_instances.update': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.updateRuleInstance({
          tenantId: input.tenantId,
          ruleId: this.requireString(input, 'ruleId'),
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.contexts':
        return this.domain.listContexts(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.contexts.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createContext({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.contexts.update': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.updateContext({
          tenantId: input.tenantId,
          contextId: this.requireString(input, 'contextId'),
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.camera_capabilities':
        return this.domain.listCameraCapabilities(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.evidence_health':
        return this.domain.listEvidenceHealth(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.camera_capabilities.update': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.updateCameraCapability({
          tenantId: input.tenantId,
          cameraId: this.requireString(input, 'cameraId'),
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.area_camera_mappings':
        return this.domain.listAreaCameraMappings(this.listScope(input, allowedCameraIds));
      case 'operations.ledger.report_data':
        return this.domain.getReportData({
          ...this.listScope(input, allowedCameraIds),
          section: this.optionalString(input.section),
          from: this.optionalString(input.from), to: this.optionalString(input.to),
          cursor: this.optionalString(input.cursor),
          limit: input.limit === undefined ? undefined : Number(input.limit),
        });
      case 'operations.ledger.reports.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createReport({
          tenantId: input.tenantId,
          // Unlike every other body on this boundary, createReport declares a
          // structured body (siteId/from/to/sections) and none of it is checked
          // here. siteId is still caught downstream by getSettingsOrThrow; the
          // date range and section list are not checked anywhere. The cast is
          // narrowed to this one field so the rest of the call stays typed.
          body: body as unknown as Parameters<
            OperationsLedgerDomainService['createReport']
          >[0]['body'],
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        });
      }
      case 'operations.ledger.reports.get':
        return this.domain.getReport({
          tenantId: input.tenantId,
          reportId: this.requireString(input, 'reportId'),
          allowedCameraIds,
        });
      case 'operations.ledger.lpr_visit_decision.record':
        return this.domain.publishLprVisitDecision(this.omitInternalToken(input) as never);
      case 'operations.ledger.calibration_published':
        return this.domain.publishDrawingCalibrationEvent(this.omitInternalToken(input) as never);
      case 'operations.ledger.outbox.replay':
        return this.domain.replayOperationsLedgerOutbox({
          tenantId: input.tenantId,
          limit: this.optionalNumber(input.limit),
          eventIds: Array.isArray(input.eventIds) ? input.eventIds.map(String) : undefined,
          includeDeadLettered: input.includeDeadLettered === true,
        });
      case 'operations.ledger.analytics_events.publish':
        if (Array.isArray(input.auditEvents)) {
          return this.domain.publishAuditEvents(
            input.tenantId,
            input.auditEvents as Array<Record<string, unknown>>,
          );
        }
        if (!Array.isArray(input.events)) {
          throw new RpcException({ statusCode: 400, error: 'EVENTS_REQUIRED' });
        }
        return this.domain.publishAnalyticsEvents(
          input.tenantId,
          input.events as Array<Record<string, unknown>>,
        );
    }
  }

  /**
   * Public seam for `operations-ledger.tenant.purge`, which is a flat `{tenantId, purgeId,
   * internalToken}` cross-service contract (`TenantPurgeRequest` in `@veyviz/contracts`) rather
   * than one of this service's own enveloped commands -- it does not go through `handleCommand`'s
   * switch. Reuses the same tenant/token guard every other command here already runs, so the purge
   * handler cannot be authorized more loosely than the rest of this service.
   */
  authorizeTenantPurge(payload: unknown): { tenantId: string } {
    const { tenantId } = this.requireAuthorizedPayload(payload);
    return { tenantId };
  }

  private requireAuthorizedPayload(payload: unknown): AuthorizedOperationsLedgerPayload {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new RpcException({ statusCode: 400, error: 'INVALID_OPERATIONS_LEDGER_PAYLOAD' });
    }
    const input = payload as Record<string, unknown>;
    const tenantId = this.readString(input.tenantId).trim();
    if (!tenantId) {
      throw new RpcException({ statusCode: 400, error: 'TENANT_REQUIRED' });
    }
    const suppliedToken = this.readString(input.internalToken).trim();
    if (!suppliedToken || suppliedToken !== this.readInternalServiceToken()) {
      throw new RpcException({ statusCode: 403, error: 'INVALID_INTERNAL_TOKEN' });
    }
    return { ...input, tenantId };
  }

  // Generic over the field names so the caller gets `string` back for the fields it
  // asked for. Declaring `fields: string[]` widened every one of them to `unknown`,
  // which is why every call site used to erase its whole argument with `as never` --
  // and an argument typed `never` also stops the compiler noticing a misspelled or
  // missing field on the way to the domain service.
  private requireBody<Field extends string>(
    input: AuthorizedOperationsLedgerPayload,
    fields: readonly Field[],
  ) {
    if (!input.body || typeof input.body !== 'object' || Array.isArray(input.body)) {
      throw new RpcException({ statusCode: 400, error: 'BODY_REQUIRED' });
    }
    const body = input.body as Record<string, unknown>;
    for (const field of fields) this.requireString(body, field);
    // The loop above proves the named fields are non-empty strings. The three below
    // are not checked by anything; they are forwarded exactly as they arrived, which
    // is what this boundary has always done with them.
    return body as Record<string, unknown> &
      Record<Field, string> & { note?: string; assignToUserId?: string; requestId?: string };
  }

  private requireString(input: Record<string, unknown>, field: string) {
    const value = this.readString(input[field]).trim();
    if (!value) {
      throw new RpcException({ statusCode: 400, error: 'FIELD_REQUIRED', field });
    }
    return value;
  }

  private readInternalServiceToken(): string {
    const tokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (tokenFile) {
      const token = readFileSync(tokenFile, 'utf8').trim();
      if (!token) {
        throw new RpcException({ statusCode: 500, error: 'INTERNAL_SERVICE_TOKEN_FILE_EMPTY' });
      }
      return token;
    }
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new RpcException({ statusCode: 500, error: 'INTERNAL_SERVICE_TOKEN_REQUIRED' });
    }
    return token;
  }

  private omitInternalToken(payload: AuthorizedOperationsLedgerPayload) {
    const { internalToken: _internalToken, ...safePayload } = payload;
    return safePayload;
  }

  private optionalNumber(value: unknown) {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  private optionalString(value: unknown) {
    const text = this.readString(value).trim();
    return text || undefined;
  }

  private requireEnum<T extends string>(
    input: Record<string, unknown>,
    field: string,
    allowed: readonly T[],
  ): T {
    const value = this.requireString(input, field);
    if (!allowed.includes(value as T)) {
      throw new RpcException({ statusCode: 400, error: 'FIELD_INVALID', field });
    }
    return value as T;
  }

  // The optional scope superset the list commands accept; each one reads only the fields it
  // declares. Building it explicitly keeps the internal service token — and anything else the
  // caller sent — out of the domain layer.
  private listScope(
    input: AuthorizedOperationsLedgerPayload,
    allowedCameraIds: string[] | undefined,
  ) {
    return {
      tenantId: input.tenantId,
      siteId: this.optionalString(input.siteId),
      areaId: this.optionalString(input.areaId),
      allowedCameraIds,
    };
  }

  private readString(value: unknown) {
    return typeof value === 'string' ? value : '';
  }
}
