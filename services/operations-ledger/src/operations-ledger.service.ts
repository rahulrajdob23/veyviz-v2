import { Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { readFileSync } from 'node:fs';
import type { OperationsLedgerCommand } from './contracts/operations-ledger-command-contracts';
import { OperationsLedgerDomainService } from './domain/operations-ledger-domain.service';

type AuthorizedOperationsLedgerPayload = Record<string, unknown> & {
  tenantId: string;
};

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
        return this.domain.listEvents({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.events.review': {
        const body = this.requireBody(input, ['status', 'actorId', 'actorRole']);
        return this.domain.reviewEvent({
          tenantId: input.tenantId,
          eventId: this.requireString(input, 'eventId'),
          status: body.status,
          actorId: body.actorId,
          actorRole: body.actorRole,
          note: body.note,
          requestId: body.requestId,
          allowedCameraIds,
        } as never);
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
          decision: body.decision,
          actorId: body.actorId,
          actorRole: body.actorRole,
          note: body.note,
          assignToUserId: body.assignToUserId,
          requestId: body.requestId,
          allowedCameraIds,
        } as never);
      }
      case 'operations.ledger.areas':
        return this.domain.listAreas({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.areas.upsert': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.upsertArea({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        } as never);
      }
      case 'operations.ledger.rules':
        return this.domain.listRules({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.rule_templates':
        return this.domain.listRuleTemplates(input as never);
      case 'operations.ledger.rule_instances.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createRuleInstance({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        } as never);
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
        } as never);
      }
      case 'operations.ledger.contexts':
        return this.domain.listContexts({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.contexts.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createContext({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        } as never);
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
        } as never);
      }
      case 'operations.ledger.camera_capabilities':
        return this.domain.listCameraCapabilities({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.evidence_health':
        return this.domain.listEvidenceHealth({ ...input, allowedCameraIds } as never);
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
        } as never);
      }
      case 'operations.ledger.area_camera_mappings':
        return this.domain.listAreaCameraMappings({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.report_data':
        return this.domain.getReportData({ ...input, allowedCameraIds } as never);
      case 'operations.ledger.reports.create': {
        const body = this.requireBody(input, ['actorId', 'actorRole']);
        return this.domain.createReport({
          tenantId: input.tenantId,
          body,
          actorId: body.actorId,
          actorRole: body.actorRole,
          requestId: body.requestId,
          allowedCameraIds,
        } as never);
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

  private requireBody(input: AuthorizedOperationsLedgerPayload, fields: string[]) {
    if (!input.body || typeof input.body !== 'object' || Array.isArray(input.body)) {
      throw new RpcException({ statusCode: 400, error: 'BODY_REQUIRED' });
    }
    const body = input.body as Record<string, unknown>;
    for (const field of fields) this.requireString(body, field);
    return body as Record<string, unknown> & Record<(typeof fields)[number], string>;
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

  private readString(value: unknown) {
    return typeof value === 'string' ? value : '';
  }
}
