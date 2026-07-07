import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AnalyticsDomainService } from './analytics.service';

type AnalyticsControllerPayload<TMethod extends keyof AnalyticsDomainService> =
  AnalyticsDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
export class AnalyticsDomainController {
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

  @MessagePattern({ cmd: 'analytics.tree_grid' })
  analyticsTreeGrid(@Payload() payload: AnalyticsControllerPayload<'analyticsTreeGrid'>) {
    return this.analyticsService.analyticsTreeGrid(payload);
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

  @MessagePattern({ cmd: 'analytics.lnpr_events' })
  analyticsLnprEvents(@Payload() payload: AnalyticsControllerPayload<'analyticsLnprEvents'>) {
    return this.analyticsService.analyticsLnprEvents(payload);
  }

  @MessagePattern({ cmd: 'analytics.lnpr_stats' })
  analyticsLnprStats(@Payload() payload: AnalyticsControllerPayload<'analyticsLnprStats'>) {
    return this.analyticsService.analyticsLnprStats(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_sessions' })
  analyticsLprVisitSessions(
    @Payload() payload: AnalyticsControllerPayload<'analyticsLprVisitSessions'>,
  ) {
    return this.analyticsService.analyticsLprVisitSessions(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_session' })
  analyticsLprVisitSession(
    @Payload() payload: AnalyticsControllerPayload<'analyticsLprVisitSession'>,
  ) {
    return this.analyticsService.analyticsLprVisitSession(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_summary' })
  analyticsLprVisitSummary(
    @Payload() payload: AnalyticsControllerPayload<'analyticsLprVisitSummary'>,
  ) {
    return this.analyticsService.analyticsLprVisitSummary(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_vehicle_policies.list' })
  analyticsLprVehiclePolicies(
    @Payload() payload: AnalyticsControllerPayload<'analyticsLprVehiclePolicies'>,
  ) {
    return this.analyticsService.analyticsLprVehiclePolicies(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_vehicle_policies.upsert' })
  analyticsUpsertLprVehiclePolicy(
    @Payload() payload: AnalyticsControllerPayload<'analyticsUpsertLprVehiclePolicy'>,
  ) {
    return this.analyticsService.analyticsUpsertLprVehiclePolicy(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_vehicle_policies.delete' })
  analyticsDeleteLprVehiclePolicy(
    @Payload() payload: AnalyticsControllerPayload<'analyticsDeleteLprVehiclePolicy'>,
  ) {
    return this.analyticsService.analyticsDeleteLprVehiclePolicy(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_purposes.list' })
  analyticsLprPurposes(@Payload() payload: AnalyticsControllerPayload<'analyticsLprPurposes'>) {
    return this.analyticsService.analyticsLprPurposes(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_purposes.replace' })
  analyticsReplaceLprPurposes(
    @Payload() payload: AnalyticsControllerPayload<'analyticsReplaceLprPurposes'>,
  ) {
    return this.analyticsService.analyticsReplaceLprPurposes(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_sessions.visitor_log' })
  analyticsAppendLprVisitorLog(
    @Payload() payload: AnalyticsControllerPayload<'analyticsAppendLprVisitorLog'>,
  ) {
    return this.analyticsService.analyticsAppendLprVisitorLog(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_sessions.decision' })
  analyticsRecordLprVisitDecision(
    @Payload() payload: AnalyticsControllerPayload<'analyticsRecordLprVisitDecision'>,
  ) {
    return this.analyticsService.analyticsRecordLprVisitDecision(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_sessions.authority_flag' })
  analyticsFlagLprVisitToAuthorities(
    @Payload() payload: AnalyticsControllerPayload<'analyticsFlagLprVisitToAuthorities'>,
  ) {
    return this.analyticsService.analyticsFlagLprVisitToAuthorities(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_recognitions.ingest' })
  analyticsIngestLprRecognition(
    @Payload() payload: AnalyticsControllerPayload<'analyticsIngestLprRecognition'>,
  ) {
    return this.analyticsService.analyticsIngestLprRecognition(payload);
  }

  @MessagePattern({ cmd: 'analytics.lpr_visit_sessions.rebuild' })
  analyticsRebuildLprVisitSessions(
    @Payload() payload: AnalyticsControllerPayload<'analyticsRebuildLprVisitSessions'>,
  ) {
    return this.analyticsService.analyticsRebuildLprVisitSessions(payload);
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

  @MessagePattern({ cmd: 'analytics.reset_camera' })
  analyticsResetCamera(@Payload() payload: AnalyticsControllerPayload<'analyticsResetCamera'>) {
    return this.analyticsService.analyticsResetCamera(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.events' })
  operationsLedgerEvents(@Payload() payload: AnalyticsControllerPayload<'operationsLedgerEvents'>) {
    return this.analyticsService.operationsLedgerEvents(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.events.review' })
  operationsLedgerReviewEvent(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerReviewEvent'>,
  ) {
    return this.analyticsService.operationsLedgerReviewEvent(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.exceptions.get' })
  operationsLedgerGetException(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerGetException'>,
  ) {
    return this.analyticsService.operationsLedgerGetException(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.exceptions.decision' })
  operationsLedgerDecideException(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerDecideException'>,
  ) {
    return this.analyticsService.operationsLedgerDecideException(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.areas' })
  operationsLedgerAreas(@Payload() payload: AnalyticsControllerPayload<'operationsLedgerAreas'>) {
    return this.analyticsService.operationsLedgerAreas(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.areas.upsert' })
  operationsLedgerUpsertArea(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerUpsertArea'>,
  ) {
    return this.analyticsService.operationsLedgerUpsertArea(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rules' })
  operationsLedgerRules(@Payload() payload: AnalyticsControllerPayload<'operationsLedgerRules'>) {
    return this.analyticsService.operationsLedgerRules(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rule_templates' })
  operationsLedgerRuleTemplates(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerRuleTemplates'>,
  ) {
    return this.analyticsService.operationsLedgerRuleTemplates(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rule_instances.create' })
  operationsLedgerCreateRuleInstance(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerCreateRuleInstance'>,
  ) {
    return this.analyticsService.operationsLedgerCreateRuleInstance(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.rule_instances.update' })
  operationsLedgerUpdateRuleInstance(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerUpdateRuleInstance'>,
  ) {
    return this.analyticsService.operationsLedgerUpdateRuleInstance(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.contexts' })
  operationsLedgerContexts(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerContexts'>,
  ) {
    return this.analyticsService.operationsLedgerContexts(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.contexts.create' })
  operationsLedgerCreateContext(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerCreateContext'>,
  ) {
    return this.analyticsService.operationsLedgerCreateContext(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.contexts.update' })
  operationsLedgerUpdateContext(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerUpdateContext'>,
  ) {
    return this.analyticsService.operationsLedgerUpdateContext(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.camera_capabilities' })
  operationsLedgerCameraCapabilities(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerCameraCapabilities'>,
  ) {
    return this.analyticsService.operationsLedgerCameraCapabilities(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.evidence_health' })
  operationsLedgerEvidenceHealth(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerEvidenceHealth'>,
  ) {
    return this.analyticsService.operationsLedgerEvidenceHealth(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.camera_capabilities.update' })
  operationsLedgerUpdateCameraCapability(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerUpdateCameraCapability'>,
  ) {
    return this.analyticsService.operationsLedgerUpdateCameraCapability(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.area_camera_mappings' })
  operationsLedgerAreaCameraMappings(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerAreaCameraMappings'>,
  ) {
    return this.analyticsService.operationsLedgerAreaCameraMappings(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.report_data' })
  operationsLedgerReportData(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerReportData'>,
  ) {
    return this.analyticsService.operationsLedgerReportData(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.reports.create' })
  operationsLedgerCreateReport(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerCreateReport'>,
  ) {
    return this.analyticsService.operationsLedgerCreateReport(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.reports.get' })
  operationsLedgerGetReport(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerGetReport'>,
  ) {
    return this.analyticsService.operationsLedgerGetReport(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.calibration_published' })
  operationsLedgerCalibrationPublished(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerCalibrationPublished'>,
  ) {
    return this.analyticsService.operationsLedgerCalibrationPublished(payload);
  }
}
