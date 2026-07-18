import { Injectable, Optional } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import { OPERATIONS_LEDGER_COMMANDS, type OperationsLedgerCommand } from '@veyviz/contracts';
import { readFileSync } from 'node:fs';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';

type LedgerInput = Record<string, unknown> & { tenantId: string };

export type OperationsListEventsInput = LedgerInput & {
  siteId?: string;
  status?: string;
  areaId?: string;
  from?: string;
  to?: string;
  allowedCameraIds?: string[];
  limit?: string;
};

@Injectable()
export class OperationsLedgerService {
  static readonly ownerService = 'operations-ledger-service';
  static readonly commands = OPERATIONS_LEDGER_COMMANDS;
  private readonly client: ClientProxy;

  constructor(@Optional() client?: ClientProxy) {
    this.client =
      client ??
      createInternalTcpClient({
        hostEnvKeys: ['OPERATIONS_LEDGER_SERVICE_HOST', 'OPERATIONS_LEDGER_HOST'],
        portEnvKeys: ['OPERATIONS_LEDGER_SERVICE_PORT', 'OPERATIONS_LEDGER_PORT'],
        tlsEnabledEnvKeys: ['OPERATIONS_LEDGER_SERVICE_TLS_ENABLED'],
        defaultHost: 'operations-ledger-service',
        defaultPort: 7001,
        tlsDefault: false,
      });
  }

  publishAnalyticsEvents(events: Array<Record<string, unknown>>) {
    const tenantId = String(events[0]?.tenantId ?? '').trim();
    if (!tenantId || events.length === 0) return Promise.resolve({ accepted: 0 });
    return this.call('operations.ledger.analytics_events.publish', { tenantId, events });
  }

  evaluateAnalyticsEvents(events: Array<Record<string, unknown>>) {
    return this.publishAnalyticsEvents(events);
  }

  publishLprVisitDecision(input: LedgerInput) {
    return this.call('operations.ledger.lpr_visit_decision.record', input);
  }

  recordLprVisitDecision(input: LedgerInput) {
    return this.publishLprVisitDecision(input);
  }

  publishDrawingCalibrationEvent(input: LedgerInput) {
    return this.call('operations.ledger.calibration_published', input);
  }

  replayOperationsLedgerOutbox(input: LedgerInput) {
    return this.call('operations.ledger.outbox.replay', input);
  }

  listEvents(input: LedgerInput) {
    return this.call('operations.ledger.events', input);
  }

  reviewEvent(input: LedgerInput) {
    const { status, actorId, actorRole, note, requestId, ...scope } = input;
    return this.call('operations.ledger.events.review', {
      ...scope,
      body: { status, actorId, actorRole, note, requestId },
    });
  }

  getException(input: LedgerInput) {
    return this.call('operations.ledger.exceptions.get', input);
  }

  decideException(input: LedgerInput) {
    const { decision, actorId, actorRole, note, assignToUserId, requestId, ...scope } = input;
    return this.call('operations.ledger.exceptions.decision', {
      ...scope,
      body: { decision, actorId, actorRole, note, assignToUserId, requestId },
    });
  }

  listAreas(input: LedgerInput) {
    return this.call('operations.ledger.areas', input);
  }

  upsertArea(input: LedgerInput) {
    return this.call('operations.ledger.areas.upsert', this.flattenBody(input));
  }

  listRules(input: LedgerInput) {
    return this.call('operations.ledger.rules', input);
  }

  listRuleTemplates(input: LedgerInput) {
    return this.call('operations.ledger.rule_templates', input);
  }

  createRuleInstance(input: LedgerInput) {
    return this.call('operations.ledger.rule_instances.create', this.flattenBody(input));
  }

  updateRuleInstance(input: LedgerInput) {
    return this.call('operations.ledger.rule_instances.update', this.flattenBody(input));
  }

  listContexts(input: LedgerInput) {
    return this.call('operations.ledger.contexts', input);
  }

  createContext(input: LedgerInput) {
    return this.call('operations.ledger.contexts.create', this.flattenBody(input));
  }

  updateContext(input: LedgerInput) {
    return this.call('operations.ledger.contexts.update', this.flattenBody(input));
  }

  listCameraCapabilities(input: LedgerInput) {
    return this.call('operations.ledger.camera_capabilities', input);
  }

  listEvidenceHealth(input: LedgerInput) {
    return this.call('operations.ledger.evidence_health', input);
  }

  updateCameraCapability(input: LedgerInput) {
    return this.call('operations.ledger.camera_capabilities.update', this.flattenBody(input));
  }

  listAreaCameraMappings(input: LedgerInput) {
    return this.call('operations.ledger.area_camera_mappings', input);
  }

  getReportData(input: LedgerInput) {
    return this.call('operations.ledger.report_data', input);
  }

  createReport(input: LedgerInput) {
    return this.call('operations.ledger.reports.create', this.flattenBody(input));
  }

  getReport(input: LedgerInput) {
    return this.call('operations.ledger.reports.get', input);
  }

  private flattenBody(input: LedgerInput) {
    const { actorId, actorRole, requestId, ...rest } = input;
    const existingBody =
      rest.body && typeof rest.body === 'object' && !Array.isArray(rest.body) ? rest.body : {};
    return {
      ...rest,
      body: { ...existingBody, actorId, actorRole, requestId },
    };
  }

  private call(command: OperationsLedgerCommand, payload: LedgerInput | Record<string, unknown>) {
    return firstValueFrom(
      this.client.send(
        { cmd: command },
        { ...payload, internalToken: this.readInternalServiceToken() },
      ),
    );
  }

  private readInternalServiceToken() {
    const filePath = process.env.INTERNAL_SERVICE_TOKEN_FILE?.trim();
    if (filePath) {
      const token = readFileSync(filePath, 'utf8').trim();
      if (token) return token;
    }
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) throw new Error('INTERNAL_SERVICE_TOKEN_REQUIRED');
    return token;
  }
}
