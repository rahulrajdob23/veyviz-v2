import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AnalyticsDomainService } from '../analytics/analytics.service';

type AnalyticsControllerPayload<TMethod extends keyof AnalyticsDomainService> =
  AnalyticsDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
export class OperationsLedgerController {
  constructor(private readonly analyticsService: AnalyticsDomainService) {}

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

  @MessagePattern({ cmd: 'analytics.operations_ledger_outbox.replay' })
  operationsLedgerOutboxReplay(
    @Payload() payload: AnalyticsControllerPayload<'analyticsOperationsLedgerOutboxReplay'>,
  ) {
    return this.analyticsService.analyticsOperationsLedgerOutboxReplay(payload);
  }

  @MessagePattern({ cmd: 'operations.ledger.calibration_published' })
  operationsLedgerCalibrationPublished(
    @Payload() payload: AnalyticsControllerPayload<'operationsLedgerCalibrationPublished'>,
  ) {
    return this.analyticsService.operationsLedgerCalibrationPublished(payload);
  }
}
