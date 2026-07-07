import { Inject, Injectable, Optional } from '@nestjs/common';
import type { ClientProxy } from '@nestjs/microservices';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type CriticalApiGatewayCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';
import { defaultIfEmpty, firstValueFrom } from 'rxjs';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import type { RequestUser } from '../../auth/types';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AnalyticsService } from '../analytics/analytics.service';

export const LPR_NATIVE_CLIENT = Symbol('LPR_NATIVE_CLIENT');

type NativeLprPayload = Record<string, unknown> & {
  tenantId: string;
  internalToken?: string;
};

type LprVisitSessionsQuery = {
  cameraId?: string;
  agentId?: string;
  plateText?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
};

type LprScopedReadQuery = {
  cameraId?: string;
  agentId?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
};

type NativeLprCommandName = Extract<
  CriticalApiGatewayCommandName,
  `lpr.${string}`
>;

@Injectable()
export class LprAuthorityRoutingService {
  private readonly nativeClient: Pick<ClientProxy, 'send'>;

  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly permissionsResolver: PermissionsResolverService,
    @Optional()
    @Inject(LPR_NATIVE_CLIENT)
    nativeClient?: Pick<ClientProxy, 'send'>,
  ) {
    this.nativeClient =
      nativeClient ??
      createInternalTcpClient({
        hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
        portEnvKeys: ['LPR_SERVICE_PORT', 'LPR_PORT'],
        defaultHost: 'lpr-service',
      });
  }

  ingestLprRecognition(tenantId: string, body: Record<string, unknown>) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.recognitionsIngest,
      { tenantId, body },
      () => this.analyticsService.ingestLprRecognition(tenantId, body),
    );
  }

  getLnprEvents(
    tenantId: string,
    query: LprScopedReadQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      'lpr.lnpr_events',
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
      () =>
        this.analyticsService.getLnprEvents(
          tenantId,
          query.cameraId,
          query.from,
          query.to,
          query.page,
          query.limit,
          user,
          sourceIp,
          query.agentId,
        ),
    );
  }

  getLnprStats(
    tenantId: string,
    query: LprScopedReadQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      'lpr.lnpr_stats',
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
      () =>
        this.analyticsService.getLnprStats(
          tenantId,
          query.cameraId,
          query.from,
          query.to,
          user,
          sourceIp,
          query.agentId,
        ),
    );
  }

  getLprVisitSessions(
    tenantId: string,
    query: LprVisitSessionsQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      'lpr.visit_sessions',
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
      () =>
        this.analyticsService.getLprVisitSessions(
          tenantId,
          query.cameraId,
          query.plateText,
          query.from,
          query.to,
          query.page,
          query.limit,
          user,
          sourceIp,
          query.agentId,
        ),
    );
  }

  getLprVisitSession(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      'lpr.visit_session',
      'analytics.lnpr.read',
      { tenantId, id },
      user,
      sourceIp,
      () =>
        this.analyticsService.getLprVisitSession(tenantId, id, user, sourceIp),
    );
  }

  getLprVisitSummary(
    tenantId: string,
    query: LprScopedReadQuery,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      'lpr.visit_summary',
      'analytics.lnpr.read',
      { tenantId, ...query },
      user,
      sourceIp,
      () =>
        this.analyticsService.getLprVisitSummary(
          tenantId,
          query.cameraId,
          query.from,
          query.to,
          user,
          sourceIp,
          query.agentId,
        ),
    );
  }

  listLprVehiclePolicies(
    tenantId: string,
    query: { q?: string; mode?: string; enabled?: string },
  ) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.list,
      { tenantId, query },
      () => this.analyticsService.listLprVehiclePolicies(tenantId, query),
    );
  }

  upsertLprVehiclePolicy(tenantId: string, body: Record<string, unknown>) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.upsert,
      { tenantId, body },
      () => this.analyticsService.upsertLprVehiclePolicy(tenantId, body),
    );
  }

  deleteLprVehiclePolicy(tenantId: string, id: string) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.vehiclePolicies.delete,
      { tenantId, id },
      () => this.analyticsService.deleteLprVehiclePolicy(tenantId, id),
    );
  }

  listLprPurposes(tenantId: string) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.list,
      { tenantId },
      () => this.analyticsService.listLprPurposes(tenantId),
    );
  }

  replaceLprPurposes(tenantId: string, items: Array<Record<string, unknown>>) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.purposes.replace,
      { tenantId, items },
      () => this.analyticsService.replaceLprPurposes(tenantId, items),
    );
  }

  rebuildLprVisitSessions(tenantId: string, body: Record<string, unknown>) {
    return this.nativeOrAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.rebuild,
      { tenantId, body },
      () => this.analyticsService.rebuildLprVisitSessions(tenantId, body),
    );
  }

  appendLprVisitorLog(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.visitorLog,
      'lpr.visits.annotate',
      { tenantId, id, body },
      user,
      sourceIp,
      () =>
        this.analyticsService.appendLprVisitorLog(
          tenantId,
          id,
          body,
          user,
          sourceIp,
        ),
    );
  }

  flagLprVisitToAuthorities(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.authorityFlag,
      'lpr.authorities.notify',
      { tenantId, id, body },
      user,
      sourceIp,
      () =>
        this.analyticsService.flagLprVisitToAuthorities(
          tenantId,
          id,
          body,
          user,
          sourceIp,
        ),
    );
  }

  recordLprVisitDecision(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.nativeOrScopedAnalytics(
      API_GATEWAY_INTERNAL_COMMANDS.nativeLpr.decision,
      'lpr.visits.annotate',
      { tenantId, id, body },
      user,
      sourceIp,
      () =>
        this.analyticsService.recordLprVisitDecision(
          tenantId,
          id,
          body,
          user,
          sourceIp,
        ),
    );
  }

  private async nativeOrScopedAnalytics<T>(
    command: NativeLprCommandName,
    permissionId: string,
    payload: NativeLprPayload,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    analyticsCall: () => Promise<T>,
  ): Promise<T> {
    if (!this.isNativeAuthorityEnabled()) {
      return analyticsCall();
    }

    const allowedCameraIds = await this.resolveAllowedCameraIds(
      payload.tenantId,
      permissionId,
      user,
      sourceIp,
    );
    return this.nativeOrAnalytics(
      command,
      { ...payload, allowedCameraIds },
      analyticsCall,
    );
  }

  private async nativeOrAnalytics<T>(
    command: NativeLprCommandName,
    payload: NativeLprPayload,
    analyticsCall: () => Promise<T>,
  ): Promise<T> {
    if (!this.isNativeAuthorityEnabled()) {
      return analyticsCall();
    }
    try {
      return await this.sendNative<T>(command, payload);
    } catch (error) {
      if (this.isAnalyticsFallbackEnabled()) {
        return analyticsCall();
      }
      throw error;
    }
  }

  private sendNative<T>(
    command: NativeLprCommandName,
    payload: NativeLprPayload,
  ) {
    return firstValueFrom(
      this.nativeClient
        .send(
          { cmd: command },
          parseApiGatewayCommandPayload(
            command,
            this.withInternalToken(payload),
          ),
        )
        .pipe(defaultIfEmpty(undefined as T)),
    );
  }

  private withInternalToken<T extends NativeLprPayload>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    };
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const principalIds = this.getPrincipalIds(user);
    if (!user || principalIds.length === 0) {
      return undefined;
    }
    return this.permissionsResolver.resolveAllowedCameraIds(
      tenantId.trim(),
      user.principalType ?? 'user',
      principalIds,
      permissionId,
      sourceIp?.trim() || undefined,
    );
  }

  private getPrincipalIds(user?: RequestUser) {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }

  private isNativeAuthorityEnabled() {
    return (
      process.env.LPR_SERVICE_AUTHORITY_ENABLED?.trim().toLowerCase() === 'true'
    );
  }

  private isAnalyticsFallbackEnabled() {
    return (
      process.env.LPR_SERVICE_AUTHORITY_FALLBACK_TO_ANALYTICS?.trim().toLowerCase() ===
      'true'
    );
  }
}
