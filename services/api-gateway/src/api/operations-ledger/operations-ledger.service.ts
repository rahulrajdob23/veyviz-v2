import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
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
  OperationsLedgerCameraCapabilityBody,
  OperationsLedgerContextBody,
  OperationsLedgerDecisionBody,
  OperationsLedgerListEventsQuery,
  OperationsLedgerReportBody,
  OperationsLedgerReviewBody,
  OperationsLedgerRuleInstanceBody,
  OperationsLedgerScopeQuery,
} from './operations-ledger.schemas';

type InternalMessage = {
  tenantId: string;
  internalToken?: string;
  [key: string]: unknown;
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

  async listEvents(input: {
    tenantId: string;
    query: OperationsLedgerListEventsQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.ledger.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send(API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.events, {
      tenantId,
      ...input.query,
      allowedCameraIds,
    });
  }

  async listExceptions(input: {
    tenantId: string;
    query: OperationsLedgerListEventsQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    return this.listEvents(input);
  }

  async getException(input: {
    tenantId: string;
    exceptionId: string;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.ledger.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.exceptions.get', {
      tenantId,
      exceptionId: input.exceptionId,
      allowedCameraIds,
    });
  }

  async reviewEvent(input: {
    tenantId: string;
    eventId: string;
    body: OperationsLedgerReviewBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.events.review',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send(
      API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.eventsReview,
      {
        tenantId,
        eventId: input.eventId,
        allowedCameraIds,
        body: {
          ...input.body,
          actorId: input.user?.sub ?? 'unknown',
          actorRole: input.user?.roles?.[0] ?? 'unknown',
          requestId: input.user?.jti,
        },
        sourceIp: input.sourceIp,
      },
    );
  }

  async decideException(input: {
    tenantId: string;
    exceptionId: string;
    body: OperationsLedgerDecisionBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.events.review',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send(
      API_GATEWAY_INTERNAL_COMMANDS.operationsLedger.exceptionsDecision,
      {
        tenantId,
        exceptionId: input.exceptionId,
        allowedCameraIds,
        body: {
          ...input.body,
          actorId: input.user?.sub ?? 'unknown',
          actorRole: input.user?.roles?.[0] ?? 'unknown',
          requestId: input.user?.jti,
        },
        sourceIp: input.sourceIp,
      },
    );
  }

  async listAreas(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.ledger.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.areas', {
      tenantId,
      siteId: input.query.siteId,
      allowedCameraIds,
    });
  }

  async upsertArea(input: {
    tenantId: string;
    body: OperationsLedgerAreaBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.context.write',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.areas.upsert', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async listRules(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.rules.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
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

  listRuleInstances(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    return this.listRules(input);
  }

  async createRuleInstance(input: {
    tenantId: string;
    body: OperationsLedgerRuleInstanceBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.rules.write',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.rule_instances.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async updateRuleInstance(input: {
    tenantId: string;
    ruleId: string;
    body: OperationsLedgerRuleInstanceBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.rules.write',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.rule_instances.update', {
      tenantId,
      ruleId: input.ruleId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async listContexts(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.context.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.contexts', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async createContext(input: {
    tenantId: string;
    body: OperationsLedgerContextBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.context.write',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.contexts.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async updateContext(input: {
    tenantId: string;
    contextId: string;
    body: OperationsLedgerContextBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.context.write',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.contexts.update', {
      tenantId,
      contextId: input.contextId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async listCameraCapabilities(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.camera_capability.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.camera_capabilities', {
      tenantId,
      siteId: input.query.siteId,
      allowedCameraIds,
    });
  }

  async evidenceHealth(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.ledger.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.evidence_health', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async updateCameraCapability(input: {
    tenantId: string;
    cameraId: string;
    body: OperationsLedgerCameraCapabilityBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.camera_capability.write',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.camera_capabilities.update', {
      tenantId,
      cameraId: input.cameraId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async listAreaCameraMappings(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.context.read',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.area_camera_mappings', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async reportData(input: {
    tenantId: string;
    query: OperationsLedgerScopeQuery;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.reports.run',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.report_data', {
      tenantId,
      siteId: input.query.siteId,
      areaId: input.query.areaId,
      allowedCameraIds,
    });
  }

  async createReport(input: {
    tenantId: string;
    body: OperationsLedgerReportBody;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.reports.run',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.reports.create', {
      tenantId,
      allowedCameraIds,
      body: {
        ...input.body,
        actorId: input.user?.sub ?? 'unknown',
        actorRole: input.user?.roles?.[0] ?? 'unknown',
        requestId: input.user?.jti,
      },
      sourceIp: input.sourceIp,
    });
  }

  async getReport(input: {
    tenantId: string;
    reportId: string;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    const tenantId = this.requireTenant(input.tenantId);
    const allowedCameraIds = await this.resolveCameraScope({
      tenantId,
      permissionId: 'operations.reports.run',
      user: input.user,
      sourceIp: input.sourceIp,
    });
    return this.send('operations.ledger.reports.get', {
      tenantId,
      reportId: input.reportId,
      allowedCameraIds,
    });
  }

  private async send(cmd: InternalCommandName, payload: InternalMessage) {
    try {
      return await firstValueFrom(
        this.analyticsClient.send(
          { cmd },
          parseApiGatewayCommandPayload(cmd, this.withInternalToken(payload)),
        ),
      );
    } catch (error) {
      this.mapRpcError(error);
    }
  }

  private withInternalToken<T extends InternalMessage>(payload: T) {
    const internalToken = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!internalToken) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken,
    };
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

  private resolveCameraScope(input: {
    tenantId: string;
    permissionId: string;
    user?: RequestUser;
    sourceIp?: string;
  }) {
    return this.objectAuth.resolveAllowedCameraIds(input);
  }

  private mapRpcError(error: unknown): never {
    const statusCode = this.extractRpcStatusCode(error);
    const message = this.extractRpcErrorMessage(error);
    if (statusCode === 400) {
      throw new BadRequestException(message ?? 'invalid request');
    }
    if (statusCode === 401) {
      throw new UnauthorizedException(message ?? 'unauthorized');
    }
    if (statusCode === 403) {
      throw new ForbiddenException(message ?? 'forbidden');
    }
    if (statusCode === 404) throw new NotFoundException(message ?? 'not found');
    if (message && /(required|invalid|unknown|not found)/i.test(message)) {
      throw new BadRequestException(message);
    }
    if (error instanceof Error) {
      throw error;
    }
    throw new Error(message ?? 'internal service call failed');
  }

  private extractRpcStatusCode(error: unknown): number | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const status = (error as { status?: unknown }).status;
    if (typeof status === 'number') return status;
    const statusCode = (error as { statusCode?: unknown }).statusCode;
    if (typeof statusCode === 'number') return statusCode;
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const responseStatus = (response as { statusCode?: unknown }).statusCode;
      if (typeof responseStatus === 'number') return responseStatus;
    }
    return undefined;
  }

  private extractRpcErrorMessage(error: unknown): string | undefined {
    if (!error || typeof error !== 'object') return undefined;
    const direct = (error as { message?: unknown }).message;
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const response = (error as { response?: unknown }).response;
    if (response && typeof response === 'object') {
      const message = (response as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim()) return message.trim();
      const responseError = (response as { error?: unknown }).error;
      if (typeof responseError === 'string' && responseError.trim()) {
        return responseError.trim();
      }
    }
    return undefined;
  }
}
