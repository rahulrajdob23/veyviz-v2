import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AnalyticsDomainService } from '../analytics/analytics.service';
import { DASHBOARD_READ_MODEL_COMMANDS } from './dashboard-read-model.commands';

type AnalyticsControllerPayload<TMethod extends keyof AnalyticsDomainService> =
  AnalyticsDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
export class AnalyticsCoreController {
  constructor(private readonly analyticsService: AnalyticsDomainService) {}

  @MessagePattern({ cmd: 'analytics.perimeters' })
  analyticsPerimeters(@Payload() payload: AnalyticsControllerPayload<'analyticsPerimeters'>) {
    return this.analyticsService.analyticsPerimeters(payload);
  }

  @MessagePattern({ cmd: 'analytics.history' })
  analyticsHistory(@Payload() payload: AnalyticsControllerPayload<'analyticsHistory'>) {
    return this.analyticsService.analyticsHistory(payload);
  }

  @MessagePattern({ cmd: 'analytics.kpis' })
  analyticsKpis(@Payload() payload: AnalyticsControllerPayload<'analyticsKpis'>) {
    return this.analyticsService.analyticsKpis(payload);
  }

  @MessagePattern({ cmd: 'analytics.global_kpis' })
  analyticsGlobalKpis(@Payload() payload: AnalyticsControllerPayload<'analyticsGlobalKpis'>) {
    return this.analyticsService.analyticsGlobalKpis(payload);
  }

  @MessagePattern({ cmd: 'analytics.unit_history' })
  analyticsUnitHistory(@Payload() payload: AnalyticsControllerPayload<'analyticsUnitHistory'>) {
    return this.analyticsService.analyticsUnitHistory(payload);
  }

  @MessagePattern({ cmd: 'analytics.camera_analytics' })
  analyticsCameraAnalytics(
    @Payload() payload: AnalyticsControllerPayload<'analyticsCameraAnalytics'>,
  ) {
    return this.analyticsService.analyticsCameraAnalytics(payload);
  }

  @MessagePattern({ cmd: 'analytics.trends' })
  analyticsTrends(@Payload() payload: AnalyticsControllerPayload<'analyticsTrends'>) {
    return this.analyticsService.analyticsTrends(payload);
  }

  @MessagePattern({ cmd: 'analytics.floor_traffic' })
  analyticsFloorTraffic(@Payload() payload: AnalyticsControllerPayload<'analyticsFloorTraffic'>) {
    return this.analyticsService.analyticsFloorTraffic(payload);
  }

  @MessagePattern({ cmd: 'analytics.infrastructure' })
  analyticsInfrastructure(
    @Payload() payload: AnalyticsControllerPayload<'analyticsInfrastructure'>,
  ) {
    return this.analyticsService.analyticsInfrastructure(payload);
  }

  @MessagePattern({ cmd: 'analytics.queue_breaches' })
  analyticsQueueBreaches(@Payload() payload: AnalyticsControllerPayload<'analyticsQueueBreaches'>) {
    return this.analyticsService.analyticsQueueBreaches(payload);
  }

  @MessagePattern({ cmd: 'analytics.leaderboards' })
  analyticsLeaderboards(@Payload() payload: AnalyticsControllerPayload<'analyticsLeaderboards'>) {
    return this.analyticsService.analyticsLeaderboards(payload);
  }

  @MessagePattern({ cmd: 'analytics.hot_cold_zones' })
  analyticsHotColdZones(@Payload() payload: AnalyticsControllerPayload<'analyticsHotColdZones'>) {
    return this.analyticsService.analyticsHotColdZones(payload);
  }

  @MessagePattern({ cmd: 'analytics.conversion' })
  analyticsConversion(@Payload() payload: AnalyticsControllerPayload<'analyticsConversion'>) {
    return this.analyticsService.analyticsConversion(payload);
  }

  @MessagePattern({ cmd: 'analytics.directory' })
  analyticsDirectory(@Payload() payload: AnalyticsControllerPayload<'analyticsDirectory'>) {
    return this.analyticsService.analyticsDirectory(payload);
  }

  @MessagePattern({ cmd: 'analytics.ai_rule_measurements.ingest' })
  analyticsIngestAiRuleMeasurement(
    @Payload() payload: AnalyticsControllerPayload<'analyticsIngestAiRuleMeasurement'>,
  ) {
    return this.analyticsService.analyticsIngestAiRuleMeasurement(payload);
  }

  @MessagePattern({ cmd: 'analytics.delete_perimeter' })
  analyticsDeletePerimeter(
    @Payload() payload: AnalyticsControllerPayload<'analyticsDeletePerimeter'>,
  ) {
    return this.analyticsService.analyticsDeletePerimeter(payload);
  }

  @MessagePattern({ cmd: 'analytics.tenant.purge' })
  purgeTenant(@Payload() payload: AnalyticsControllerPayload<'purgeTenant'>) {
    return this.analyticsService.purgeTenant(payload);
  }

  @MessagePattern({ cmd: 'analytics.reset_camera' })
  analyticsResetCamera(@Payload() payload: AnalyticsControllerPayload<'analyticsResetCamera'>) {
    return this.analyticsService.analyticsResetCamera(payload);
  }

  @MessagePattern({ cmd: DASHBOARD_READ_MODEL_COMMANDS[0] })
  dashboardSnapshot(@Payload() payload: AnalyticsControllerPayload<'dashboardSnapshot'>) {
    return this.analyticsService.dashboardSnapshot(payload);
  }

  @MessagePattern({ cmd: DASHBOARD_READ_MODEL_COMMANDS[1] })
  dashboardHistory(@Payload() payload: AnalyticsControllerPayload<'dashboardHistory'>) {
    return this.analyticsService.dashboardHistory(payload);
  }

  @MessagePattern({ cmd: DASHBOARD_READ_MODEL_COMMANDS[2] })
  dashboardEvents(@Payload() payload: AnalyticsControllerPayload<'dashboardEvents'>) {
    return this.analyticsService.dashboardEvents(payload);
  }

  @MessagePattern({ cmd: 'agents.heartbeats.ingest' })
  agentsHeartbeatIngest(@Payload() payload: AnalyticsControllerPayload<'agentsHeartbeatIngest'>) {
    return this.analyticsService.agentsHeartbeatIngest(payload);
  }

  @MessagePattern({ cmd: 'agents.health' })
  agentsHealth(@Payload() payload: AnalyticsControllerPayload<'agentsHealth'>) {
    return this.analyticsService.agentsHealth(payload);
  }

  @MessagePattern({ cmd: 'live.cameras' })
  liveCameras(@Payload() payload: AnalyticsControllerPayload<'liveCameras'>) {
    return this.analyticsService.liveCameras(payload);
  }

  @MessagePattern({ cmd: 'live_state.upsert' })
  liveStateUpsert(@Payload() payload: AnalyticsControllerPayload<'liveStateUpsert'>) {
    return this.analyticsService.liveStateUpsert(payload);
  }

  @MessagePattern({ cmd: 'publish_ticket.record' })
  publishTicketRecord(@Payload() payload: AnalyticsControllerPayload<'publishTicketRecord'>) {
    return this.analyticsService.publishTicketRecord(payload);
  }
}
