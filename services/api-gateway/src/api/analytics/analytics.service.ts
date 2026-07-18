import { Injectable } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { ClientProxy } from '@nestjs/microservices';
import type { Observable } from 'rxjs';
import { defaultIfEmpty, firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import {
  API_GATEWAY_INTERNAL_COMMANDS,
  type InternalCommandName,
  parseApiGatewayCommandPayload,
} from '@veyviz/contracts';

type InternalMessage = {
  internalToken?: string;
};

type AnalyticsListPerimetersMessage = InternalMessage & {
  tenantId: string;
  query: {
    type?: string;
    agentId?: string;
    zoneId?: string;
    allowedCameraIds?: string[];
  };
};

type AnalyticsHistoryMessage = InternalMessage & {
  tenantId: string;
  perimeterId: string;
  from?: string;
  to?: string;
  limit?: string;
  allowedCameraIds?: string[];
};

type AnalyticsSimpleMessage = InternalMessage & {
  tenantId: string;
  agentId?: string;
  allowedCameraIds?: string[];
};

type AnalyticsQueueBreachesQuery = {
  from?: string;
  to?: string;
  siteId?: string;
  floorId?: string;
  agentId?: string;
  zoneId?: string;
  cameraId?: string;
  ruleIntent?: string;
  ruleId?: string;
  geometryId?: string;
  calibrationVersion?: string;
};

type AnalyticsQueueBreachesMessage = InternalMessage & {
  tenantId: string;
  query: AnalyticsQueueBreachesQuery & {
    allowedCameraIds?: string[];
  };
};

type AlertStatsMessage = InternalMessage & {
  tenantId: string;
  agentId?: string;
  cameraIds?: string[];
  severity?: string;
};

type InfrastructureAlertCategoryGroup = {
  name: string;
  count: number;
  category: string;
};

type AlertStatsCategoryGroup = {
  floorName?: string;
  floorId?: string;
  zoneName?: string;
  zoneId?: string;
  category?: string;
  count?: number;
};

type AnalyticsUnitHistoryMessage = InternalMessage & {
  tenantId: string;
  unitId: string;
  range?: string;
  type?: string;
  allowedCameraIds?: string[];
};

type AnalyticsCameraAnalyticsMessage = InternalMessage & {
  tenantId: string;
  cameraId: string;
  allowedCameraIds?: string[];
};

type AnalyticsTrendsMessage = InternalMessage & {
  tenantId: string;
  range: string;
  perimeterId?: string;
  agentId?: string;
  allowedCameraIds?: string[];
};

type AnalyticsIdMessage = InternalMessage & {
  tenantId: string;
  id: string;
  allowedCameraIds?: string[];
};

type AnalyticsConversionMessage = InternalMessage & {
  tenantId: string;
  sourceId: string;
  targetId: string;
  range?: string;
  allowedCameraIds?: string[];
};

type AnalyticsLnprEventsMessage = InternalMessage & {
  tenantId: string;
  cameraId?: string;
  agentId?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
  allowedCameraIds?: string[];
};

type AnalyticsLnprStatsMessage = InternalMessage & {
  tenantId: string;
  cameraId?: string;
  agentId?: string;
  from?: string;
  to?: string;
  allowedCameraIds?: string[];
};

type AnalyticsLprVisitSessionsMessage = InternalMessage & {
  tenantId: string;
  cameraId?: string;
  agentId?: string;
  plateText?: string;
  from?: string;
  to?: string;
  page?: string;
  limit?: string;
  allowedCameraIds?: string[];
};

type AnalyticsLprVisitSessionMessage = InternalMessage & {
  tenantId: string;
  id: string;
  allowedCameraIds?: string[];
};

type AnalyticsLprVehiclePolicyListMessage = InternalMessage & {
  tenantId: string;
  query?: {
    q?: string;
    mode?: string;
    enabled?: string;
  };
};

type AnalyticsLprVehiclePolicyUpsertMessage = InternalMessage & {
  tenantId: string;
  body: Record<string, unknown>;
};

type AnalyticsLprPurposesReplaceMessage = InternalMessage & {
  tenantId: string;
  items: Array<Record<string, unknown>>;
};

type AnalyticsLprVisitorLogMessage = InternalMessage & {
  tenantId: string;
  id: string;
  body: Record<string, unknown>;
  allowedCameraIds?: string[];
};

type AnalyticsLprRecognitionIngestMessage = InternalMessage & {
  tenantId: string;
  body: Record<string, unknown>;
};

type AnalyticsLprVisitSessionRebuildMessage = InternalMessage & {
  tenantId: string;
  body: Record<string, unknown>;
};

@Injectable()
export class AnalyticsService {
  private readonly alertsClient: ClientProxy;
  private readonly alertsAuthorityClient: ClientProxy;

  constructor(
    private readonly permissionsResolver: PermissionsResolverService,
  ) {
    this.alertsClient = createInternalTcpClient({
      hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
      portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
    });
    this.alertsAuthorityClient = createInternalTcpClient({
      hostEnvKeys: ['ALERTS_SERVICE_HOST'],
      portEnvKeys: ['ALERTS_SERVICE_PORT'],
    });
  }

  private withInternalToken<T extends Record<string, unknown>>(payload: T) {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      throw new Error(
        'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
      );
    }
    return {
      ...payload,
      internalToken: token,
    } as T;
  }

  private withContractPayload<T extends Record<string, unknown>>(
    command: InternalCommandName,
    payload: T,
  ): T {
    return parseApiGatewayCommandPayload(
      command,
      this.withInternalToken(payload),
    ) as T;
  }

  listPerimeters(
    tenantId: string,
    type?: string,
    agentId?: string,
    zoneId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.perimeters.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.perimeters' },
          this.withInternalToken({
            tenantId,
            query: {
              type,
              agentId,
              zoneId,
              allowedCameraIds,
            },
          }) as AnalyticsListPerimetersMessage,
        ),
    );
  }

  getHistory(
    tenantId: string,
    perimeterId: string,
    from?: string,
    to?: string,
    limit?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.history.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.history' },
          this.withInternalToken({
            tenantId,
            perimeterId,
            from,
            to,
            limit,
            allowedCameraIds,
          }) as AnalyticsHistoryMessage,
        ),
    );
  }

  getKpis(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSimple(
      'analytics.kpis',
      'analytics.kpis.read',
      tenantId,
      agentId,
      user,
      sourceIp,
    );
  }

  getGlobalKpis(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSimple(
      'analytics.global_kpis',
      'analytics.global_kpis.read',
      tenantId,
      agentId,
      user,
      sourceIp,
    );
  }

  getTreeGrid(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSimple(
      'analytics.tree_grid',
      'analytics.tree_grid.read',
      tenantId,
      agentId,
      user,
      sourceIp,
    );
  }

  getUnitHistory(
    tenantId: string,
    unitId: string,
    range?: string,
    type?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.history.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.unit_history' },
          this.withInternalToken({
            tenantId,
            unitId,
            range,
            type,
            allowedCameraIds,
          }) as AnalyticsUnitHistoryMessage,
        ),
    );
  }

  getCameraAnalytics(
    tenantId: string,
    cameraId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.history.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.camera_analytics' },
          this.withInternalToken({
            tenantId,
            cameraId,
            allowedCameraIds,
          }) as AnalyticsCameraAnalyticsMessage,
        ),
    );
  }

  getTrends(
    tenantId: string,
    range?: string,
    perimeterId?: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const effectiveRange = range?.trim() || 'day';
    return this.sendScoped(
      tenantId,
      'analytics.trends.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.trends' },
          this.withInternalToken({
            tenantId,
            range: effectiveRange,
            perimeterId,
            agentId,
            allowedCameraIds,
          }) as AnalyticsTrendsMessage,
        ),
    );
  }

  getFloorTraffic(tenantId: string, user?: RequestUser, sourceIp?: string) {
    return this.sendSimple(
      'analytics.floor_traffic',
      'analytics.floor_traffic.read',
      tenantId,
      undefined,
      user,
      sourceIp,
    );
  }

  getInfrastructure(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.infrastructure.read',
      user,
      sourceIp,
      async (allowedCameraIds) => {
        const [infrastructure, alertStats] = await Promise.all([
          firstValueFrom(
            this.alertsClient
              .send(
                { cmd: 'analytics.infrastructure' },
                this.withInternalToken({
                  tenantId,
                  agentId,
                  allowedCameraIds,
                }) as AnalyticsSimpleMessage,
              )
              .pipe(defaultIfEmpty(undefined)),
          ),
          firstValueFrom(
            this.alertsAuthorityClient
              .send(
                { cmd: 'alerts.stats' },
                this.withInternalToken({
                  tenantId,
                  agentId,
                  cameraIds: allowedCameraIds,
                  severity: 'critical,high,medium,low,attention',
                }) as AlertStatsMessage,
              )
              .pipe(defaultIfEmpty(undefined)),
          ),
        ]);
        return this.mergeInfrastructureAlerts(infrastructure, alertStats);
      },
    );
  }

  getQueueBreaches(
    tenantId: string,
    query: AnalyticsQueueBreachesQuery = {},
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.infrastructure.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.queueBreaches,
            {
              tenantId,
              query: {
                ...query,
                allowedCameraIds,
              },
            } as AnalyticsQueueBreachesMessage,
          ),
        ),
    );
  }

  getLeaderboards(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSimple(
      'analytics.leaderboards',
      'analytics.leaderboards.read',
      tenantId,
      agentId,
      user,
      sourceIp,
    );
  }

  getHotColdZones(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSimple(
      'analytics.hot_cold_zones',
      'analytics.hot_cold_zones.read',
      tenantId,
      agentId,
      user,
      sourceIp,
    );
  }

  getConversion(
    tenantId: string,
    sourceId: string,
    targetId: string,
    range?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.conversion.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.conversion' },
          this.withInternalToken({
            tenantId,
            sourceId,
            targetId,
            range,
            allowedCameraIds,
          }) as AnalyticsConversionMessage,
        ),
    );
  }

  getDirectory(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendSimple(
      'analytics.directory',
      'analytics.directory.read',
      tenantId,
      agentId,
      user,
      sourceIp,
    );
  }

  getLnprEvents(
    tenantId: string,
    cameraId?: string,
    from?: string,
    to?: string,
    page?: string,
    limit?: string,
    user?: RequestUser,
    sourceIp?: string,
    agentId?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.lnpr.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents,
            {
              tenantId,
              cameraId,
              agentId,
              from,
              to,
              page,
              limit,
              allowedCameraIds,
            } as AnalyticsLnprEventsMessage,
          ),
        ),
    );
  }

  getLnprStats(
    tenantId: string,
    cameraId?: string,
    from?: string,
    to?: string,
    user?: RequestUser,
    sourceIp?: string,
    agentId?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.lnpr.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats,
            {
              tenantId,
              cameraId,
              agentId,
              from,
              to,
              allowedCameraIds,
            } as AnalyticsLnprStatsMessage,
          ),
        ),
    );
  }

  getLprVisitSessions(
    tenantId: string,
    cameraId?: string,
    plateText?: string,
    from?: string,
    to?: string,
    page?: string,
    limit?: string,
    user?: RequestUser,
    sourceIp?: string,
    agentId?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.lnpr.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions,
            {
              tenantId,
              cameraId,
              agentId,
              plateText,
              from,
              to,
              page,
              limit,
              allowedCameraIds,
            } as AnalyticsLprVisitSessionsMessage,
          ),
        ),
    );
  }

  getLprVisitSession(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.lnpr.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession,
            {
              tenantId,
              id,
              allowedCameraIds,
            } as AnalyticsLprVisitSessionMessage,
          ),
        ),
    );
  }

  getLprVisitSummary(
    tenantId: string,
    cameraId?: string,
    from?: string,
    to?: string,
    user?: RequestUser,
    sourceIp?: string,
    agentId?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.lnpr.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary,
            {
              tenantId,
              cameraId,
              agentId,
              from,
              to,
              allowedCameraIds,
            } as AnalyticsLprVisitSessionsMessage,
          ),
        ),
    );
  }

  listLprVehiclePolicies(
    tenantId: string,
    query: { q?: string; mode?: string; enabled?: string },
  ) {
    return firstValueFrom(
      this.alertsClient
        .send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies
              .list,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list,
            {
              tenantId,
              query,
            } as AnalyticsLprVehiclePolicyListMessage,
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  upsertLprVehiclePolicy(tenantId: string, body: Record<string, unknown>) {
    return firstValueFrom(
      this.alertsClient
        .send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies
              .upsert,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert,
            {
              tenantId,
              body,
            } as AnalyticsLprVehiclePolicyUpsertMessage,
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  deleteLprVehiclePolicy(tenantId: string, id: string) {
    return firstValueFrom(
      this.alertsClient
        .send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies
              .delete,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete,
            {
              tenantId,
              id,
            } as AnalyticsIdMessage,
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  listLprPurposes(tenantId: string) {
    return firstValueFrom(
      this.alertsClient
        .send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.list },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.list,
            { tenantId },
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  replaceLprPurposes(tenantId: string, items: Array<Record<string, unknown>>) {
    return firstValueFrom(
      this.alertsClient
        .send(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.replace },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.replace,
            {
              tenantId,
              items,
            } as AnalyticsLprPurposesReplaceMessage,
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  appendLprVisitorLog(
    tenantId: string,
    id: string,
    body: Record<string, unknown>,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'lpr.visits.annotate',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsVisitorLog,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog,
            {
              tenantId,
              id,
              body,
              allowedCameraIds,
            } as AnalyticsLprVisitorLogMessage,
          ),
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
    return this.sendScoped(
      tenantId,
      'lpr.visits.annotate',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsDecision,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision,
            {
              tenantId,
              id,
              body,
              allowedCameraIds,
            } as AnalyticsLprVisitorLogMessage,
          ),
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
    return this.sendScoped(
      tenantId,
      'lpr.authorities.notify',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsAuthorityFlag,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsAuthorityFlag,
            {
              tenantId,
              id,
              body,
              allowedCameraIds,
            } as AnalyticsLprVisitorLogMessage,
          ),
        ),
    );
  }

  ingestLprRecognition(tenantId: string, body: Record<string, unknown>) {
    return firstValueFrom(
      this.alertsClient
        .send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest,
            {
              tenantId,
              body,
            } as AnalyticsLprRecognitionIngestMessage,
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  rebuildLprVisitSessions(tenantId: string, body: Record<string, unknown>) {
    return firstValueFrom(
      this.alertsClient
        .send(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsRebuild,
          },
          this.withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild,
            {
              tenantId,
              body,
            } as AnalyticsLprVisitSessionRebuildMessage,
          ),
        )
        .pipe(defaultIfEmpty(undefined)),
    );
  }

  deletePerimeter(
    tenantId: string,
    id: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.perimeters.delete',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.delete_perimeter' },
          this.withInternalToken({
            tenantId,
            id,
            allowedCameraIds,
          }) as AnalyticsIdMessage,
        ),
    );
  }

  resetCamera(
    tenantId: string,
    cameraId: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      'analytics.camera_resets.execute',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: 'analytics.reset_camera' },
          this.withInternalToken({
            tenantId,
            id: cameraId,
            allowedCameraIds,
          }) as AnalyticsIdMessage,
        ),
    );
  }

  private async sendSimple(
    command: string,
    permissionId: string,
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    return this.sendScoped(
      tenantId,
      permissionId,
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send(
          { cmd: command },
          this.withInternalToken({
            tenantId,
            agentId,
            allowedCameraIds,
          }) as AnalyticsSimpleMessage,
        ),
    );
  }

  private async sendScoped<T>(
    tenantId: string,
    permissionId: string,
    user: RequestUser | undefined,
    sourceIp: string | undefined,
    buildRequest: (
      allowedCameraIds: string[] | undefined,
    ) => Observable<T> | Promise<T>,
  ): Promise<T> {
    const allowedCameraIds = await this.resolveAllowedCameraIds(
      tenantId,
      permissionId,
      user,
      sourceIp,
    );
    const request = buildRequest(allowedCameraIds);
    if (typeof (request as Promise<T>)?.then === 'function') {
      return request as Promise<T>;
    }
    return firstValueFrom(
      (request as Observable<T>).pipe(defaultIfEmpty(undefined as T)),
    );
  }

  private async resolveAllowedCameraIds(
    tenantId: string,
    permissionId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<string[] | undefined> {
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

  private getPrincipalIds(user?: RequestUser): string[] {
    if (!user) return [];
    return Array.from(
      new Set(
        [user.sub, ...(user.principalIds ?? [])]
          .map((value) => value?.trim())
          .filter((value): value is string => Boolean(value)),
      ),
    );
  }

  private mergeInfrastructureAlerts(
    infrastructure: unknown,
    alertStats: unknown,
  ) {
    const base =
      infrastructure && typeof infrastructure === 'object'
        ? ({ ...(infrastructure as Record<string, unknown>) } as Record<
            string,
            unknown
          >)
        : {};
    const stats =
      alertStats && typeof alertStats === 'object'
        ? (alertStats as Record<string, unknown>)
        : {};
    const alertsByFloor = this.toInfrastructureAlertGroups(
      stats.byFloorCategory,
      'floor',
    );
    const alertsByZone = this.toInfrastructureAlertGroups(
      stats.byZoneCategory,
      'zone',
    );

    return {
      ...base,
      alertsByFloor:
        alertsByFloor.length > 0
          ? alertsByFloor
          : Array.isArray(base.alertsByFloor)
            ? base.alertsByFloor
            : [],
      alertsByZone:
        alertsByZone.length > 0
          ? alertsByZone
          : Array.isArray(base.alertsByZone)
            ? base.alertsByZone
            : [],
    };
  }

  private toInfrastructureAlertGroups(
    rows: unknown,
    scope: 'floor' | 'zone',
  ): InfrastructureAlertCategoryGroup[] {
    if (!Array.isArray(rows)) return [];
    const nameKey = scope === 'floor' ? 'floorName' : 'zoneName';
    const idKey = scope === 'floor' ? 'floorId' : 'zoneId';
    return rows
      .map((row) => {
        const group = row as AlertStatsCategoryGroup;
        const name = String(group[nameKey] ?? group[idKey] ?? '').trim();
        const category = String(group.category ?? '').trim();
        const count = Number(group.count ?? 0);
        if (!name || !category || !Number.isFinite(count) || count <= 0) {
          return null;
        }
        return { name, category, count };
      })
      .filter((row): row is InfrastructureAlertCategoryGroup => row !== null);
  }
}
