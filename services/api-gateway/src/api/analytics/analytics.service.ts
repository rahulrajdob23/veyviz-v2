import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import type { ClientProxy } from '@nestjs/microservices';
import type { Observable } from 'rxjs';
import { defaultIfEmpty, firstValueFrom } from 'rxjs';
import type { RequestUser } from '../../auth/types';
import { PermissionsResolverService } from '../../auth/permissions-resolver.service';
import { API_GATEWAY_INTERNAL_COMMANDS } from '@veyviz/contracts';
import {
  OperatorSiteFactSnapshotSchema,
  OccupancyCorrectionInputSchema,
  OccupancyCorrectionContextSchema,
  OccupancyCorrectionSchema,
  type OperatorSiteFactSnapshot,
} from '@veyviz/contracts/dist/operator-facts';
import {
  withInternalToken,
  withContractPayload,
} from '../../common/internal-payload';
import { resolvePrincipalCameraScope } from '../../common/request-principal';
import type { InternalMessage } from '../../common/internal-payload';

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
  siteId?: string;
  range?: string;
};

type AnalyticsOperatorFactsMessage = InternalMessage & {
  tenantId: string;
  siteId: string;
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

type AlertStatsMessage = InternalMessage & {
  tenantId: string;
  view: 'incidents';
  from: number;
  to: number;
  agentId?: string;
  siteId?: string;
  cameraIds?: string[];
  severity?: string;
};

type InfrastructureAlertCategoryGroup = {
  resourceId?: string;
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
  siteId?: string;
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.perimeters' },
          withInternalToken({
            tenantId,
            query: {
              type,
              agentId,
              zoneId,
              allowedCameraIds,
            },
          }) satisfies AnalyticsListPerimetersMessage,
        ),
    );
  }

  async getOperatorFacts(
    tenantId: string,
    siteId: string,
    user?: RequestUser,
    sourceIp?: string,
  ): Promise<OperatorSiteFactSnapshot> {
    const response = await this.sendScoped(
      tenantId,
      'analytics.global_kpis.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send<unknown>(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.operatorFactsCurrent },
          withInternalToken({
            tenantId,
            siteId,
            allowedCameraIds,
          }) satisfies AnalyticsOperatorFactsMessage,
        ),
    );
    return OperatorSiteFactSnapshotSchema.parse(response);
  }

  private correctionActor(tenantId: string, user?: RequestUser) {
    if (
      !user?.sub?.trim() ||
      user.tenantId !== tenantId ||
      (user.principalType ?? 'user') !== 'user'
    ) {
      throw new ForbiddenException(
        'Occupancy corrections require an authenticated tenant user',
      );
    }
    return user.sub;
  }

  async getCorrectionContext(
    tenantId: string,
    target: { siteId: string; boundarySetId: string },
    user?: RequestUser,
    sourceIp?: string,
  ) {
    this.correctionActor(tenantId, user);
    if (!target.siteId?.trim() || !target.boundarySetId?.trim())
      throw new BadRequestException('Site and measured place are required');
    const response = await this.sendScoped(
      tenantId,
      'topology.polygons.write',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.operator_facts.correction_context' },
          withInternalToken({ tenantId, ...target, allowedCameraIds }),
        ),
    );
    return OccupancyCorrectionContextSchema.parse(response);
  }

  async correctOccupancy(
    tenantId: string,
    body: unknown,
    user?: RequestUser,
    sourceIp?: string,
  ) {
    const actor = this.correctionActor(tenantId, user);
    const parsed = OccupancyCorrectionInputSchema.safeParse(body);
    if (!parsed.success || Date.parse(parsed.data.effectiveAt) > Date.now())
      throw new BadRequestException('Invalid occupancy correction');
    const response = await this.sendScoped(
      tenantId,
      'topology.polygons.write',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.operator_facts.correct' },
          withInternalToken({
            tenantId,
            ...parsed.data,
            actor,
            allowedCameraIds,
          }),
        ),
    );
    return OccupancyCorrectionSchema.parse(response);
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.history' },
          withInternalToken({
            tenantId,
            perimeterId,
            from,
            to,
            limit,
            allowedCameraIds,
          }) satisfies AnalyticsHistoryMessage,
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
    siteId?: string,
  ) {
    return this.sendSimple(
      'analytics.global_kpis',
      'analytics.global_kpis.read',
      tenantId,
      agentId,
      user,
      sourceIp,
      siteId,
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.unit_history' },
          withInternalToken({
            tenantId,
            unitId,
            range,
            type,
            allowedCameraIds,
          }) satisfies AnalyticsUnitHistoryMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.camera_analytics' },
          withInternalToken({
            tenantId,
            cameraId,
            allowedCameraIds,
          }) satisfies AnalyticsCameraAnalyticsMessage,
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
    siteId?: string,
  ) {
    const effectiveRange = range?.trim() || 'day';
    return this.sendScoped(
      tenantId,
      'analytics.trends.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.trends' },
          withInternalToken({
            tenantId,
            range: effectiveRange,
            perimeterId,
            agentId,
            siteId,
            allowedCameraIds,
          }) satisfies AnalyticsTrendsMessage,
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
    period: { from?: number; to?: number; siteId?: string } = {},
  ) {
    const now = Date.now();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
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
                withInternalToken({
                  tenantId,
                  agentId,
                  allowedCameraIds,
                }) satisfies AnalyticsSimpleMessage,
              )
              .pipe(defaultIfEmpty(undefined)),
          ),
          firstValueFrom(
            this.alertsAuthorityClient
              .send(
                { cmd: 'alerts.stats' },
                withInternalToken({
                  tenantId,
                  agentId,
                  view: 'incidents',
                  from: period.from ?? startOfToday.getTime(),
                  to: period.to ?? now,
                  ...(period.siteId ? { siteId: period.siteId } : {}),
                  cameraIds: allowedCameraIds ?? [],
                }) satisfies AlertStatsMessage,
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
    const now = Date.now();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const effectiveQuery = {
      ...query,
      from: query.from ?? String(startOfToday.getTime()),
      to: query.to ?? String(now),
    };
    return this.sendScoped(
      tenantId,
      'analytics.infrastructure.read',
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsAuthorityClient.send<unknown>(
          { cmd: 'alerts.stats' },
          withInternalToken({
            ...effectiveQuery,
            tenantId,
            view: 'incidents',
            type: 'ai_rule_queue_threshold',
            cameraIds: allowedCameraIds ?? [],
          }),
        ),
    );
  }

  getLeaderboards(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
    siteId?: string,
    range?: string,
  ) {
    return this.sendSimple(
      'analytics.leaderboards',
      'analytics.leaderboards.read',
      tenantId,
      agentId,
      user,
      sourceIp,
      siteId,
      range,
    );
  }

  getHotColdZones(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
    siteId?: string,
  ) {
    return this.sendSimple(
      'analytics.hot_cold_zones',
      'analytics.hot_cold_zones.read',
      tenantId,
      agentId,
      user,
      sourceIp,
      siteId,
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.conversion' },
          withInternalToken({
            tenantId,
            sourceId,
            targetId,
            range,
            allowedCameraIds,
          }) satisfies AnalyticsConversionMessage,
        ),
    );
  }

  getDirectory(
    tenantId: string,
    agentId?: string,
    user?: RequestUser,
    sourceIp?: string,
    siteId?: string,
    range?: string,
  ) {
    return this.sendSimple(
      'analytics.directory',
      'analytics.directory.read',
      tenantId,
      agentId,
      user,
      sourceIp,
      siteId,
      range,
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
        this.alertsClient.send<unknown>(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprEvents },
          withContractPayload(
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
            } satisfies AnalyticsLnprEventsMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats },
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lnprStats,
            {
              tenantId,
              cameraId,
              agentId,
              from,
              to,
              allowedCameraIds,
            } satisfies AnalyticsLnprStatsMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessions },
          withContractPayload(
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
            } satisfies AnalyticsLprVisitSessionsMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession },
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSession,
            {
              tenantId,
              id,
              allowedCameraIds,
            } satisfies AnalyticsLprVisitSessionMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary },
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSummary,
            {
              tenantId,
              cameraId,
              agentId,
              from,
              to,
              allowedCameraIds,
            } satisfies AnalyticsLprVisitSessionsMessage,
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
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.list,
            {
              tenantId,
              query,
            } satisfies AnalyticsLprVehiclePolicyListMessage,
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
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.upsert,
            {
              tenantId,
              body,
            } satisfies AnalyticsLprVehiclePolicyUpsertMessage,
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
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVehiclePolicies.delete,
            {
              tenantId,
              id,
            } satisfies AnalyticsIdMessage,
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
          withContractPayload(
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
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprPurposes.replace,
            {
              tenantId,
              items,
            } satisfies AnalyticsLprPurposesReplaceMessage,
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
        this.alertsClient.send<unknown>(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsVisitorLog,
          },
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsVisitorLog,
            {
              tenantId,
              id,
              body,
              allowedCameraIds,
            } satisfies AnalyticsLprVisitorLogMessage,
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
        this.alertsClient.send<unknown>(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsDecision,
          },
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsDecision,
            {
              tenantId,
              id,
              body,
              allowedCameraIds,
            } satisfies AnalyticsLprVisitorLogMessage,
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
        this.alertsClient.send<unknown>(
          {
            cmd: API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsAuthorityFlag,
          },
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics
              .lprVisitSessionsAuthorityFlag,
            {
              tenantId,
              id,
              body,
              allowedCameraIds,
            } satisfies AnalyticsLprVisitorLogMessage,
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
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprRecognitionsIngest,
            {
              tenantId,
              body,
            } satisfies AnalyticsLprRecognitionIngestMessage,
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
          withContractPayload(
            API_GATEWAY_INTERNAL_COMMANDS.analytics.lprVisitSessionsRebuild,
            {
              tenantId,
              body,
            } satisfies AnalyticsLprVisitSessionRebuildMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.delete_perimeter' },
          withInternalToken({
            tenantId,
            id,
            allowedCameraIds,
          }) satisfies AnalyticsIdMessage,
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
        this.alertsClient.send<unknown>(
          { cmd: 'analytics.reset_camera' },
          withInternalToken({
            tenantId,
            id: cameraId,
            allowedCameraIds,
          }) satisfies AnalyticsIdMessage,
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
    siteId?: string,
    range?: string,
  ) {
    return this.sendScoped(
      tenantId,
      permissionId,
      user,
      sourceIp,
      (allowedCameraIds) =>
        this.alertsClient.send<unknown>(
          { cmd: command },
          withInternalToken({
            tenantId,
            agentId,
            siteId,
            allowedCameraIds,
            ...(range !== undefined ? { range } : {}),
          }) satisfies AnalyticsSimpleMessage,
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
    return resolvePrincipalCameraScope(
      this.permissionsResolver,
      tenantId.trim(),
      permissionId,
      user,
      sourceIp,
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
      ...(stats.completeness === 'complete' || stats.completeness === 'partial'
        ? { completeness: stats.completeness }
        : {}),
      ...(stats.timeBasis === 'detection_event_time'
        ? { timeBasis: stats.timeBasis }
        : {}),
      ...(stats.metric === 'grouped_incidents' ? { metric: stats.metric } : {}),
      ...(typeof stats.from === 'number' && Number.isSafeInteger(stats.from)
        ? { from: stats.from }
        : {}),
      ...(typeof stats.to === 'number' && Number.isSafeInteger(stats.to)
        ? { to: stats.to }
        : {}),
      ...(typeof stats.generatedAt === 'string' &&
      stats.generatedAt.length <= 40 && Number.isFinite(Date.parse(stats.generatedAt))
        ? { generatedAt: stats.generatedAt }
        : {}),
      alertsByFloor:
        Array.isArray(stats.byFloorCategory)
          ? alertsByFloor
          : Array.isArray(base.alertsByFloor)
            ? base.alertsByFloor
            : [],
      alertsByZone:
        Array.isArray(stats.byZoneCategory)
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
        const configuredName = group[nameKey];
        const name = typeof configuredName === 'string' && configuredName.trim()
          ? configuredName : String(group[idKey] ?? '');
        const category = String(group.category ?? '').trim();
        const count = Number(group.count ?? 0);
        if (!name || !category || !Number.isFinite(count) || count <= 0) {
          return null;
        }
        return { name, category, count,
          ...(typeof group[idKey] === 'string' && group[idKey] ? { resourceId: group[idKey] } : {}),
        };
      })
      .filter((row): row is InfrastructureAlertCategoryGroup => row !== null);
  }
}
