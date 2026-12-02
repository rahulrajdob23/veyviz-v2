import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { TenantPurgeRequest, TenantPurgeResult } from '@veyviz/contracts';
import type { TenantScopedMallOccupancySnapshot } from '@veyviz/shared';
import { AnalyticsQueriesService } from '../../services/analytics-queries.service';
import { AnalyticsService } from '../../services/analytics.service';
import {
  OperationsLedgerService,
  type OperationsListEventsInput,
} from '../../services/operations-ledger.service';
import { DashboardReadModelService } from '../../services/dashboard-read-model.service';
import {
  OperationalTelemetryService,
  type DashboardAuthContext,
  type DashboardReadModelMessage,
} from '../../services/operational-telemetry.service';
import { PublishTicketWatchService } from '../../services/publish-ticket-watch.service';
import type { PublishTicketOutcome } from '../../models/publish-ticket-state.model';
import { requireInternalServiceToken, type InternalMessage } from '../internal-auth';

const PUBLISH_TICKET_OUTCOMES: readonly PublishTicketOutcome[] = ['granted', 'refused', 'denied'];

type PublishTicketRecordMessage = InternalMessage & {
  tenantId: string;
  body?: {
    agentId?: string;
    deviceId?: string;
    cameraId?: string;
    outcome?: string;
    ts?: number;
  };
};

type AnalyticsPerimetersMessage = InternalMessage & {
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

type AnalyticsQueueBreachesMessage = InternalMessage & {
  tenantId: string;
  query?: {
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
    allowedCameraIds?: string[];
  };
};

type AnalyticsHistoryUnitMessage = InternalMessage & {
  tenantId: string;
  unitId: string;
  range: string;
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

type AnalyticsTenantPurgeMessage = InternalMessage & TenantPurgeRequest;

type AnalyticsConversionMessage = InternalMessage & {
  tenantId: string;
  sourceId: string;
  targetId: string;
  range: string;
  allowedCameraIds?: string[];
};

type AnalyticsIdMessage = InternalMessage & {
  tenantId: string;
  id: string;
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
  items?: Array<Record<string, unknown>>;
};

type AnalyticsLprVisitorLogMessage = InternalMessage & {
  tenantId: string;
  id: string;
  body: Record<string, unknown>;
  allowedCameraIds?: string[];
};

type AnalyticsLprVisitSessionRebuildMessage = InternalMessage & {
  tenantId: string;
  body?: Record<string, unknown>;
};

type AnalyticsAiRuleMeasurementIngestMessage = InternalMessage & {
  tenantId: string;
  body?: Record<string, unknown>;
  criteria?: Record<string, unknown>;
};

type OperationsLedgerListEventsMessage = InternalMessage & OperationsListEventsInput;

type OperationsLedgerScopeMessage = InternalMessage & {
  tenantId: string;
  siteId?: string;
  areaId?: string;
  allowedCameraIds?: string[];
};

type OperationsLedgerIdMessage = InternalMessage & {
  tenantId: string;
  exceptionId?: string;
  reportId?: string;
  allowedCameraIds?: string[];
};

type OperationsLedgerReviewEventMessage = InternalMessage & {
  tenantId: string;
  eventId: string;
  allowedCameraIds?: string[];
  body?: {
    status?: 'reviewing' | 'authorized' | 'escalated' | 'resolved' | 'false_positive';
    actorId?: string;
    actorRole?: string;
    note?: string;
    requestId?: string;
  };
};

type OperationsLedgerDecisionMessage = InternalMessage & {
  tenantId: string;
  exceptionId: string;
  allowedCameraIds?: string[];
  body?: {
    decision?: 'assigned_action' | 'authorized' | 'resolved' | 'false_alert' | 'incident_locked';
    actorId?: string;
    actorRole?: string;
    note?: string;
    assignToUserId?: string;
    requestId?: string;
  };
};

type OperationsLedgerMutationMessage = InternalMessage & {
  tenantId: string;
  contextId?: string;
  ruleId?: string;
  cameraId?: string;
  allowedCameraIds?: string[];
  body?: Record<string, unknown> & {
    actorId?: string;
    actorRole?: string;
    requestId?: string;
  };
};

type OperationsLedgerOutboxReplayMessage = InternalMessage & {
  tenantId: string;
  limit?: number;
  eventIds?: string[];
  includeDeadLettered?: boolean;
};

type OperationsLedgerCalibrationPublishedMessage = InternalMessage & {
  tenantId: string;
  registryId?: string;
  cameraId?: string;
  siteId?: string;
  zoneId?: string;
  calibrationVersion?: number;
  lineIds?: string[];
  polygonIds?: string[];
  ignoreRegionIds?: string[];
  actorId?: string;
};

type OperationalTelemetryMessage = InternalMessage & {
  tenantId: string;
  body?: Record<string, unknown>;
  thresholdMs?: number | string;
  siteId?: string;
  page?: { limit?: number; cursor?: string };
  authContext?: DashboardAuthContext;
};

@Injectable()
export class AnalyticsDomainService {
  private readonly logger = new Logger(AnalyticsDomainService.name);

  constructor(
    private readonly analyticsQueries: AnalyticsQueriesService,
    private readonly analyticsRuntime: AnalyticsService,
    private readonly operationsLedger: OperationsLedgerService,
    private readonly dashboardReadModel: DashboardReadModelService,
    private readonly operationalTelemetry: OperationalTelemetryService,
    private readonly publishTicketWatch: PublishTicketWatchService,
  ) {}

  /**
   * Records how the hub answered one site's request for permission to publish
   * video. The gateway fires this and does not wait for it — a site must never
   * lose permission because telemetry was slow, or the fix would cause the
   * outage it was written to catch.
   *
   * An unreadable payload is dropped rather than thrown on, for the same reason:
   * there is no caller waiting for the answer, and a rejected RPC would only fill
   * the gateway's logs.
   */
  async publishTicketRecord(payload: PublishTicketRecordMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const agentId = typeof payload.body?.agentId === 'string' ? payload.body.agentId.trim() : '';
    const outcome = PUBLISH_TICKET_OUTCOMES.find((value) => value === payload.body?.outcome);
    if (!agentId || !outcome) return { recorded: false };
    await this.publishTicketWatch.record({
      tenantId,
      agentId,
      deviceId: typeof payload.body?.deviceId === 'string' ? payload.body.deviceId : undefined,
      cameraId: typeof payload.body?.cameraId === 'string' ? payload.body.cameraId : undefined,
      outcome,
      ts: Number(payload.body?.ts),
    });
    return { recorded: true };
  }

  async agentsHeartbeatIngest(payload: OperationalTelemetryMessage) {
    requireInternalServiceToken(payload);
    return this.operationalTelemetry.ingestHeartbeat({
      ...payload,
      tenantId: this.requireTenant(payload),
    });
  }

  async agentsHealth(payload: OperationalTelemetryMessage) {
    requireInternalServiceToken(payload);
    return this.operationalTelemetry.agentsHealth({
      ...payload,
      tenantId: this.requireTenant(payload),
    });
  }

  async liveCameras(payload: OperationalTelemetryMessage) {
    requireInternalServiceToken(payload);
    return this.operationalTelemetry.listLiveCameras({
      ...payload,
      tenantId: this.requireTenant(payload),
    });
  }

  async liveStateUpsert(payload: OperationalTelemetryMessage) {
    requireInternalServiceToken(payload);
    return this.operationalTelemetry.upsertLiveState({
      ...payload,
      tenantId: this.requireTenant(payload),
    });
  }

  async analyticsPerimeters(payload: AnalyticsPerimetersMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.listPerimeters(
      tenantId,
      payload.query?.type,
      payload.query?.agentId,
      payload.query?.zoneId,
      Array.isArray(payload.query?.allowedCameraIds) ? payload.query.allowedCameraIds : undefined,
    );
  }

  async analyticsHistory(payload: AnalyticsHistoryMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.perimeterId) {
      throw new BadRequestException('tenantId and perimeterId are required');
    }
    return this.analyticsQueries.getHistory(
      tenantId,
      payload.perimeterId,
      payload.from,
      payload.to,
      payload.limit,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsKpis(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getKpis(
      tenantId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsGlobalKpis(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getGlobalKpis(
      tenantId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.siteId,
    );
  }

  async analyticsUnitHistory(payload: AnalyticsHistoryUnitMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.unitId || !payload.range) {
      throw new BadRequestException('tenantId, unitId, and range are required');
    }
    return this.analyticsQueries.getUnitHistory(
      tenantId,
      payload.unitId,
      payload.range,
      payload.type,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsCameraAnalytics(payload: AnalyticsCameraAnalyticsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.cameraId) {
      throw new BadRequestException('tenantId and cameraId are required');
    }
    return this.analyticsQueries.getCameraAnalytics(
      tenantId,
      payload.cameraId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsTrends(payload: AnalyticsTrendsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.range) {
      throw new BadRequestException('tenantId and range are required');
    }
    return this.analyticsQueries.getTrends(
      tenantId,
      payload.range,
      payload.perimeterId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.siteId,
    );
  }

  async analyticsFloorTraffic(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getFloorTraffic(
      tenantId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsInfrastructure(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getInfrastructure(
      tenantId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsQueueBreaches(payload: AnalyticsQueueBreachesMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const query = payload.query ?? {};
    return this.analyticsQueries.getQueueBreaches(
      tenantId,
      query,
      Array.isArray(query.allowedCameraIds) ? query.allowedCameraIds : undefined,
    );
  }

  async analyticsLeaderboards(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getLeaderboards(
      tenantId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.siteId,
      payload.range,
    );
  }

  async analyticsHotColdZones(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getHotColdZones(
      tenantId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.siteId,
    );
  }

  async analyticsConversion(payload: AnalyticsConversionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.sourceId || !payload?.targetId || !payload?.range) {
      throw new BadRequestException('tenantId, sourceId, targetId, and range are required');
    }
    return this.analyticsQueries.getConversion(
      tenantId,
      payload.sourceId,
      payload.targetId,
      payload.range,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsDirectory(payload: AnalyticsSimpleMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getDirectory(
      tenantId,
      payload.agentId,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.siteId,
      payload.range,
    );
  }

  async dashboardSnapshot(
    payload: DashboardReadModelMessage,
  ): Promise<TenantScopedMallOccupancySnapshot> {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    const snapshot = await this.dashboardReadModel.getSnapshot({
      tenantId,
      authContext: payload.authContext,
      internalToken: payload.internalToken,
    });
    return { ...snapshot, tenantId };
  }

  async dashboardHistory(payload: DashboardReadModelMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.dashboardReadModel.getHistory({
      tenantId,
      authContext: payload.authContext,
      internalToken: payload.internalToken,
    });
  }

  dashboardEvents(payload: DashboardReadModelMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.dashboardReadModel.events({
      tenantId,
      authContext: payload.authContext,
      internalToken: payload.internalToken,
    });
  }

  async analyticsLnprEvents(payload: AnalyticsLnprEventsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getLnprEvents(
      tenantId,
      payload.cameraId,
      payload.from,
      payload.to,
      payload.page,
      payload.limit,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.agentId,
    );
  }

  async analyticsLnprStats(payload: AnalyticsLnprStatsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getLnprStats(
      tenantId,
      payload.cameraId,
      payload.from,
      payload.to,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.agentId,
    );
  }

  async analyticsLprVisitSessions(payload: AnalyticsLprVisitSessionsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getLprVisitSessions(
      tenantId,
      payload.cameraId,
      payload.plateText,
      payload.from,
      payload.to,
      payload.page,
      payload.limit,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.agentId,
    );
  }

  async analyticsLprVisitSession(payload: AnalyticsLprVisitSessionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.id) {
      throw new BadRequestException('tenantId and id are required');
    }
    return this.analyticsQueries.getLprVisitSession(
      tenantId,
      payload.id,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsLprVisitSummary(payload: AnalyticsLprVisitSessionsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.getLprVisitSummary(
      tenantId,
      payload.cameraId,
      payload.from,
      payload.to,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
      payload.agentId,
    );
  }

  async analyticsLprVehiclePolicies(payload: AnalyticsLprVehiclePolicyListMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.listLprVehiclePolicies(tenantId, payload.query);
  }

  async analyticsUpsertLprVehiclePolicy(payload: AnalyticsLprVehiclePolicyUpsertMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.upsertLprVehiclePolicy(tenantId, payload.body ?? {});
  }

  async analyticsDeleteLprVehiclePolicy(payload: AnalyticsIdMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.id) {
      throw new BadRequestException('tenantId and id are required');
    }
    return this.analyticsQueries.deleteLprVehiclePolicy(tenantId, payload.id);
  }

  async analyticsLprPurposes(payload: InternalMessage & { tenantId: string }) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.listLprPurposes(tenantId);
  }

  async analyticsReplaceLprPurposes(payload: AnalyticsLprPurposesReplaceMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.analyticsQueries.replaceLprPurposes(
      tenantId,
      Array.isArray(payload.items) ? payload.items : [],
    );
  }

  async analyticsAppendLprVisitorLog(payload: AnalyticsLprVisitorLogMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.id) {
      throw new BadRequestException('tenantId and id are required');
    }
    return this.analyticsQueries.appendLprVisitorLog(
      tenantId,
      payload.id,
      payload.body ?? {},
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsRecordLprVisitDecision(payload: AnalyticsLprVisitorLogMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.id) {
      throw new BadRequestException('tenantId and id are required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.analyticsQueries.recordLprVisitDecision(
      tenantId,
      payload.id,
      payload.body,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsFlagLprVisitToAuthorities(payload: AnalyticsLprVisitorLogMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('id is required');
    }
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.analyticsQueries.flagLprVisitToAuthorities(
      tenantId,
      payload.id,
      payload.body,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async analyticsIngestLprRecognition(
    payload: InternalMessage & {
      tenantId: string;
      body?: Record<string, unknown>;
    },
  ) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.analyticsRuntime.ingestLprRecognition(tenantId, payload.body);
  }

  async analyticsRebuildLprVisitSessions(payload: AnalyticsLprVisitSessionRebuildMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.analyticsRuntime.rebuildLprVisitSessions({
      ...(payload.body ?? {}),
      tenantId,
    });
  }

  async analyticsIngestAiRuleMeasurement(payload: AnalyticsAiRuleMeasurementIngestMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.body || typeof payload.body !== 'object') {
      throw new BadRequestException('body is required');
    }
    return this.analyticsRuntime.ingestAiRuleMeasurement(
      tenantId,
      payload.body,
      payload.criteria ?? {},
    );
  }

  async analyticsDeletePerimeter(payload: AnalyticsIdMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('tenantId and id are required');
    }
    return this.analyticsQueries.deletePerimeter(
      tenantId,
      payload.id,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  /**
   * `analytics.tenant.purge` — deletes this tenant's `perimeters` and `perimeterEvents`. Until
   * 2026-08-19 it also reported `analyticsRollups: 0` for a collection that has no model anywhere
   * in this service; that phantom is gone from the declaration, the purge list and the reply
   * together (see `AnalyticsQueriesService.purgeTenant`). Idempotent: a re-drive after a partial
   * finds nothing left and answers with zero counts, which is a legitimate success, not a failure.
   *
   * A STORE FAILURE IS A TERMINAL REFUSAL, NOT A THROWN FAULT. Auth and tenant validation still
   * throw, like every other handler here — but once the purge is under way, a `deleteMany` that
   * rejects must come back as `{ok: false}`. Left to escape, it reaches the driver as an RPC fault,
   * which classifies as `unreachable`/RETRYABLE, so the operation re-drives against a database that
   * is not going to answer any differently and burns its whole attempt budget before parking. The
   * other twelve owners all return a terminal `*_store_unavailable`; this one is the second command
   * in the walk, so an inconsistency here decides how the most destructive fan-out in the product
   * fails.
   */
  async purgeTenant(payload: AnalyticsTenantPurgeMessage): Promise<TenantPurgeResult> {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    try {
      const deleted = await this.analyticsQueries.purgeTenant(tenantId);
      return { ok: true, deleted };
    } catch (error) {
      this.logger.error(
        `analytics.tenant.purge failed for tenant ${tenantId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return { ok: false, reason: 'analytics_purge_store_unavailable' };
    }
  }

  async analyticsResetCamera(payload: AnalyticsIdMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload?.id) {
      throw new BadRequestException('tenantId and id are required');
    }
    return this.analyticsQueries.resetCamera(
      tenantId,
      payload.id,
      Array.isArray(payload.allowedCameraIds) ? payload.allowedCameraIds : undefined,
    );
  }

  async operationsLedgerEvents(payload: OperationsLedgerListEventsMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.operationsLedger.listEvents({
      tenantId,
      siteId: payload.siteId,
      status: payload.status,
      areaId: payload.areaId,
      from: payload.from,
      to: payload.to,
      limit: payload.limit,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerGetException(payload: OperationsLedgerIdMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.exceptionId) {
      throw new BadRequestException('exceptionId is required');
    }
    return this.operationsLedger.getException({
      tenantId,
      exceptionId: payload.exceptionId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerReviewEvent(payload: OperationsLedgerReviewEventMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.eventId) {
      throw new BadRequestException('eventId is required');
    }
    if (!payload.body?.status || !payload.body.actorId || !payload.body.actorRole) {
      throw new BadRequestException('status, actorId, and actorRole are required');
    }
    return this.operationsLedger.reviewEvent({
      tenantId,
      eventId: payload.eventId,
      status: payload.body.status,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      note: payload.body.note,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerDecideException(payload: OperationsLedgerDecisionMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.exceptionId) {
      throw new BadRequestException('exceptionId is required');
    }
    if (!payload.body?.decision || !payload.body.actorId || !payload.body.actorRole) {
      throw new BadRequestException('decision, actorId, and actorRole are required');
    }
    return this.operationsLedger.decideException({
      tenantId,
      exceptionId: payload.exceptionId,
      decision: payload.body.decision,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      note: payload.body.note,
      assignToUserId: payload.body.assignToUserId,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerAreas(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listAreas({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerUpsertArea(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.upsertArea({
      tenantId,
      body: payload.body,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerRules(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listRules({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      areaId: payload.areaId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerRuleTemplates(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listRuleTemplates({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
    });
  }

  async operationsLedgerCreateRuleInstance(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.createRuleInstance({
      tenantId,
      body: payload.body,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerUpdateRuleInstance(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.ruleId) {
      throw new BadRequestException('ruleId is required');
    }
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.updateRuleInstance({
      tenantId,
      ruleId: payload.ruleId,
      body: payload.body,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerContexts(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listContexts({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      areaId: payload.areaId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerCreateContext(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.createContext({
      tenantId,
      body: payload.body,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerUpdateContext(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.contextId) {
      throw new BadRequestException('contextId is required');
    }
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.updateContext({
      tenantId,
      contextId: payload.contextId,
      body: payload.body,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerCameraCapabilities(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listCameraCapabilities({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerEvidenceHealth(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listEvidenceHealth({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      areaId: payload.areaId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerUpdateCameraCapability(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.cameraId) {
      throw new BadRequestException('cameraId is required');
    }
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.updateCameraCapability({
      tenantId,
      cameraId: payload.cameraId,
      body: payload.body,
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerAreaCameraMappings(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.listAreaCameraMappings({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      areaId: payload.areaId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerReportData(payload: OperationsLedgerScopeMessage) {
    requireInternalServiceToken(payload);
    return this.operationsLedger.getReportData({
      tenantId: this.requireTenant(payload),
      siteId: payload.siteId,
      areaId: payload.areaId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerCreateReport(payload: OperationsLedgerMutationMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.body?.actorId || !payload.body.actorRole) {
      throw new BadRequestException('actorId and actorRole are required');
    }
    return this.operationsLedger.createReport({
      tenantId,
      body: payload.body as Parameters<OperationsLedgerService['createReport']>[0]['body'],
      actorId: payload.body.actorId,
      actorRole: payload.body.actorRole,
      requestId: payload.body.requestId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async operationsLedgerGetReport(payload: OperationsLedgerIdMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (!payload.reportId) {
      throw new BadRequestException('reportId is required');
    }
    return this.operationsLedger.getReport({
      tenantId,
      reportId: payload.reportId,
      allowedCameraIds: Array.isArray(payload.allowedCameraIds)
        ? payload.allowedCameraIds
        : undefined,
    });
  }

  async analyticsOperationsLedgerOutboxReplay(payload: OperationsLedgerOutboxReplayMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    return this.operationsLedger.replayOperationsLedgerOutbox({
      tenantId,
      limit: payload.limit,
      eventIds: Array.isArray(payload.eventIds) ? payload.eventIds : undefined,
      includeDeadLettered: payload.includeDeadLettered === true,
    });
  }

  async operationsLedgerCalibrationPublished(payload: OperationsLedgerCalibrationPublishedMessage) {
    requireInternalServiceToken(payload);
    const tenantId = this.requireTenant(payload);
    if (
      !payload.registryId ||
      !payload.cameraId ||
      !payload.siteId ||
      !payload.calibrationVersion
    ) {
      throw new BadRequestException(
        'registryId, cameraId, siteId, and calibrationVersion are required',
      );
    }
    return this.operationsLedger.publishDrawingCalibrationEvent({
      tenantId,
      registryId: payload.registryId,
      cameraId: payload.cameraId,
      siteId: payload.siteId,
      zoneId: payload.zoneId,
      calibrationVersion: payload.calibrationVersion,
      lineIds: payload.lineIds,
      polygonIds: payload.polygonIds,
      ignoreRegionIds: payload.ignoreRegionIds,
      actorId: payload.actorId,
    });
  }

  private requireTenant(payload: InternalMessage): string {
    const tenantId = payload?.tenantId?.trim();
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    return tenantId;
  }
}
