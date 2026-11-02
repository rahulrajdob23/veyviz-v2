import {
  ForbiddenException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { RequestUser } from '../../auth/types';
import { resolveTenantOperationsLedgerConfig } from '../../config/tenant-menu-config';
import { OperationsLedgerObjectAuth } from './operations-ledger.object-auth';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import type {
  OperationsLedgerAreaBody,
  OperationsLedgerAlertTriageQuery,
  OperationsLedgerCameraCapabilityBody,
  OperationsLedgerContextBody,
  OperationsLedgerDecisionBody,
  OperationsLedgerDecisionV2Body,
  OperationsLedgerReviewV2Body,
  OperationsLedgerTaskActionBody,
  OperationsLedgerListEventsQuery,
  OperationsLedgerReportBody,
  OperationsLedgerReportDataQuery,
  OperationsLedgerReviewBody,
  OperationsLedgerRuleInstanceBody,
  OperationsLedgerScopeQuery,
} from './operations-ledger.schemas';
import { withInternalToken } from '../../common/internal-payload';
import {
  OWNER_VALIDATION_MESSAGE_PATTERN,
  extractRpcErrorCode,
  extractRpcErrorMessage,
  extractRpcStatusCode,
  throwRpcHttpException,
} from '../../common/rpc-http-error';

type InternalMessage = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
};

/** Every operator-facing call carries the same tenant + principal + audit trio. */
type ScopedInput = {
  tenantId: string;
  user?: RequestUser;
  sourceIp?: string;
};

@Injectable()
export class OperationsLedgerService {
  private readonly analyticsClient: ClientProxy;

  constructor(private readonly objectAuth: OperationsLedgerObjectAuth) {
    this.analyticsClient = createInternalTcpClient({
      hostEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_HOST',
        'OPERATIONS_LEDGER_HOST',
        'ANALYTICS_SERVICE_HOST',
        'ANALYTICS_HOST',
      ],
      portEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_PORT',
        'OPERATIONS_LEDGER_PORT',
        'ANALYTICS_SERVICE_PORT',
        'ANALYTICS_PORT',
      ],
      defaultHost: 'operations-ledger-service',
      defaultPort: 7001,
    });
  }

  async listEvents(
    input: ScopedInput & {
      query: OperationsLedgerListEventsQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events, {
      tenantId,
      ...input.query,
      allowedCameraIds,
    });
  }

  async listAlertTriage(input: ScopedInput & { query: OperationsLedgerAlertTriageQuery }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.ledger.read', true);
    try {
      return await firstValueFrom(this.analyticsClient.send<unknown>(
        { cmd: 'operations.ledger.alert-triage.list.v1' },
        parseApiGatewayCommandPayload(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.alertTriageList, withInternalToken({
          tenantId, incidentId: input.query.incidentId, limit: input.query.limit,
          permissionId: 'operations.ledger.read', allowedCameraIds,
        })),
      ));
    } catch (error) {
      this.throwOwnerError(error);
    }
  }

  async listExceptions(
    input: ScopedInput & {
      query: OperationsLedgerListEventsQuery;
    },
  ) {
    return this.listEvents(input);
  }

  async getException(
    input: ScopedInput & {
      exceptionId: string;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send('operations.ledger.exceptions.get', {
      tenantId,
      exceptionId: input.exceptionId,
      allowedCameraIds,
    });
  }

  async reviewEvent(
    input: ScopedInput & {
      eventId: string;
      body: OperationsLedgerReviewBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.events.review',
      true,
    );
    return this.send(
      API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview,
      {
        tenantId,
        eventId: input.eventId,
        allowedCameraIds,
        body: {
          ...input.body,
          ...this.actor(input.user),
        },
        sourceIp: input.sourceIp,
      },
    );
  }

  async decideException(
    input: ScopedInput & {
      exceptionId: string;
      body: OperationsLedgerDecisionBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.events.review',
      true,
    );
    return this.send(
      API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision,
      {
        tenantId,
        exceptionId: input.exceptionId,
        allowedCameraIds,
        body: {
          ...input.body,
          ...this.actor(input.user),
        },
        sourceIp: input.sourceIp,
      },
    );
  }

  async reviewEventV2(input: ScopedInput & { eventId: string; body: OperationsLedgerReviewV2Body }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.events.review', true);
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReviewV2, {
      tenantId, eventId: input.eventId, allowedCameraIds, sourceIp: input.sourceIp,
      body: { ...input.body, ...this.actor(input.user) },
    });
  }

  async decideExceptionV2(input: ScopedInput & { exceptionId: string; body: OperationsLedgerDecisionV2Body }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.events.review', true);
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecisionV2, {
      tenantId, exceptionId: input.exceptionId, allowedCameraIds, sourceIp: input.sourceIp,
      body: { ...input.body, ...this.actor(input.user) },
    });
  }

  async taskAction(input: ScopedInput & { eventId: string; body: OperationsLedgerTaskActionBody }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.events.review', true);
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksAction, {
      tenantId, eventId: input.eventId, allowedCameraIds,
      body: { ...input.body, ...this.actor(input.user) },
    });
  }

  async taskCapabilities(input: ScopedInput & { eventId: string }) {
    const { tenantId, allowedCameraIds } = await this.scope(input, 'operations.events.review', true);
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.tasksCapabilities, {
      tenantId, eventId: input.eventId, allowedCameraIds, sourceIp: input.sourceIp, body: this.actor(input.user),
    });
  }

  async listAreas(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send('operations.ledger.areas', {
      tenantId,
      siteId: input.query.siteId,
      allowedCameraIds,
    });
  }

  async upsertArea(
    input: ScopedInput & {
      body: OperationsLedgerAreaBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.write',
    );
    return this.send('operations.ledger.areas.upsert', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listRules(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.rules.read',
    );
    return this.send('operations.ledger.rules', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  listRuleTemplates(tenantId: string) {
    return this.send('operations.ledger.rule_templates', {
      tenantId: this.requireTenant(tenantId),
    });
  }

  listRuleInstances(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    return this.listRules(input);
  }

  async createRuleInstance(
    input: ScopedInput & {
      body: OperationsLedgerRuleInstanceBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.rules.write',
    );
    return this.send('operations.ledger.rule_instances.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async updateRuleInstance(
    input: ScopedInput & {
      ruleId: string;
      body: OperationsLedgerRuleInstanceBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.rules.write',
    );
    return this.send('operations.ledger.rule_instances.update', {
      tenantId,
      ruleId: input.ruleId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listContexts(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.read',
    );
    return this.send('operations.ledger.contexts', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async createContext(
    input: ScopedInput & {
      body: OperationsLedgerContextBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.write',
    );
    return this.send('operations.ledger.contexts.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async updateContext(
    input: ScopedInput & {
      contextId: string;
      body: OperationsLedgerContextBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.write',
    );
    return this.send('operations.ledger.contexts.update', {
      tenantId,
      contextId: input.contextId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listCameraCapabilities(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.camera_capability.read',
    );
    return this.send('operations.ledger.camera_capabilities', {
      tenantId,
      siteId: input.query.siteId,
      allowedCameraIds,
    });
  }

  async evidenceHealth(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.ledger.read',
    );
    return this.send('operations.ledger.evidence_health', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async updateCameraCapability(
    input: ScopedInput & {
      cameraId: string;
      body: OperationsLedgerCameraCapabilityBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.camera_capability.write',
    );
    return this.send('operations.ledger.camera_capabilities.update', {
      tenantId,
      cameraId: input.cameraId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async listAreaCameraMappings(
    input: ScopedInput & {
      query: OperationsLedgerScopeQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.context.read',
    );
    return this.send('operations.ledger.area_camera_mappings', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async reportData(
    input: ScopedInput & {
      query: OperationsLedgerReportDataQuery;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.reports.run',
      input.query.section === 'alerts_triage',
    );
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.reportData, {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      section: input.query.section,
      from: input.query.from,
      to: input.query.to,
      cursor: input.query.cursor,
      limit: input.query.limit,
      allowedCameraIds,
    });
  }

  async createReport(
    input: ScopedInput & {
      body: OperationsLedgerReportBody;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.reports.run',
      input.body.sections.includes('alerts_triage'),
    );
    return this.send('operations.ledger.reports.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        ...this.actor(input.user),
      },
      sourceIp: input.sourceIp,
    });
  }

  async getReport(
    input: ScopedInput & {
      reportId: string;
    },
  ) {
    const { tenantId, allowedCameraIds } = await this.scope(
      input,
      'operations.reports.run',
    );
    return this.send('operations.ledger.reports.get', {
      tenantId,
      reportId: input.reportId,
      allowedCameraIds,
    });
  }

  /**
   * The preamble every route repeats: assert the tenant is present and the
   * module is enabled for it, then resolve the caller's camera scope.
   */
  private async scope(input: ScopedInput, permissionId: string, requireExplicitCameraIds = false) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId,
      user: input.user,
      sourceIp: input.sourceIp,
      ...(requireExplicitCameraIds ? { requireExplicitCameraIds: true } : {}),
    });
    return { tenantId, allowedCameraIds };
  }

  /** Actor provenance stamped onto every mutating owner command. */
  private actor(user?: RequestUser) {
    const subject = user?.sub?.trim();
    if (!subject) throw new UnauthorizedException('A human subject is required for this action.');
    if (user?.principalType === 'client' || user?.principalType === 'device')
      throw new ForbiddenException('A human user is required for this action.');
    return {
      actorId: subject,
      actorRole: user?.roles?.[0] ?? 'unknown',
      requestId: user?.jti,
    };
  }

  private async send(cmd: InternalCommandName, payload: InternalMessage) {
    try {
      return await firstValueFrom(
        this.analyticsClient.send<unknown>(
          { cmd },
          parseApiGatewayCommandPayload(cmd, withInternalToken(payload)),
        ),
      );
    } catch (error) {
      this.throwOwnerError(error);
    }
  }

  private throwOwnerError(error: unknown): never {
    const code = extractRpcErrorCode(error);
    if (extractRpcStatusCode(error) === 409 && code) {
      throw new ConflictException({ statusCode: 409, code, message: extractRpcErrorMessage(error) ?? 'conflict' });
    }
    throwRpcHttpException(error, { badRequestMessagePattern: OWNER_VALIDATION_MESSAGE_PATTERN });
  }

  private requireTenant(tenantId: string) {
    const resolvedTenantId = tenantId?.trim();
    if (!resolvedTenantId) {
      throw new UnauthorizedException('tenantId is required');
    }
    if (
      !resolveTenantOperationsLedgerConfig(process.env, resolvedTenantId)
        .topLevelEnabled
    ) {
      throw new ForbiddenException(
        'Operations Ledger is disabled for this tenant.',
      );
    }
    return resolvedTenantId;
  }

  private resolveCameraScope(
    input: ScopedInput & {
      permissionId: string;
      requireExplicitCameraIds?: boolean;
    },
  ) {
    return this.objectAuth.resolveAllowedCameraIds(input);
  }
}
