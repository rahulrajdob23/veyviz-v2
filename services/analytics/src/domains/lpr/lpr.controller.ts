import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AnalyticsDomainService } from '../analytics/analytics.service';
import { LPR_COMMANDS, LPR_COMPATIBILITY_COMMANDS } from './lpr.commands';
import { requireInternalServiceToken } from '../internal-auth';
import { LprSummaryFactService } from './lpr-summary-fact.service';

type AnalyticsControllerPayload<TMethod extends keyof AnalyticsDomainService> =
  AnalyticsDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
export class LprController {
  constructor(
    private readonly analyticsService: AnalyticsDomainService,
    private readonly summaryFacts: LprSummaryFactService,
  ) {}

  static readonly commandContract = LPR_COMMANDS;
  static readonly compatibilityCommands = LPR_COMPATIBILITY_COMMANDS;

  @MessagePattern({ cmd: 'analytics.lpr_summary_facts.ingest' })
  ingestSummaryFact(
    @Payload() payload: { tenantId?: string; internalToken?: string; fact?: unknown },
  ) {
    requireInternalServiceToken(payload, 'analytics service');
    const tenantId = String(payload.tenantId ?? '').trim();
    if (!tenantId) throw new Error('tenantId is required');
    return this.summaryFacts.ingest(tenantId, payload.fact);
  }

  @MessagePattern({ cmd: 'analytics.lpr_summary_facts.status' })
  summaryFactStatus(@Payload() payload: { tenantId?: string; internalToken?: string }) {
    requireInternalServiceToken(payload, 'analytics service');
    const tenantId = String(payload.tenantId ?? '').trim();
    if (!tenantId) throw new Error('tenantId is required');
    return this.summaryFacts.readStatus(tenantId);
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
}
