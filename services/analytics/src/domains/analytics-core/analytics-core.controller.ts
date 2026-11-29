import {ConfiguredActionMilestoneReadSchema} from '@veyviz/contracts/dist/configured-action-milestone-v1';
import {CAPTURE_CLOCK_COMMANDS,CaptureClockReceiptReadSchema} from '@veyviz/contracts/dist/measurement-capture-clock-v1';
import { ConfiguredActionReadSchema, ConfiguredActionEffectReadSchema, ConfiguredActionDecisionReadSchema } from '@veyviz/contracts/dist/measurement-configured-action-v1';
import {MeasurementAssignedOutcomeBaseSchema} from '@veyviz/contracts/dist/measurement-assigned-outcome-v1';
import {MEASUREMENT_CURRENT_OUTPUT_COMMAND,MeasurementCurrentOutputRequestSchema} from '@veyviz/contracts/dist/measurement-current-output-v1';
import {MeasurementIngestOutcomeSchema} from '@veyviz/shared/dist/domain/measurement-v2';
import { isMeasurementV2EnabledForTenant, readMeasurementV2Flags } from '@veyviz/shared/dist/domain/measurement-v2-flags';
import { BadRequestException, Controller, ForbiddenException, Optional, ServiceUnavailableException, UseFilters } from '@nestjs/common';
import { HttpRpcExceptionFilter } from '../../http-rpc-exception.filter';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { AnalyticsDomainService } from '../analytics/analytics.service';
import { DASHBOARD_READ_MODEL_COMMANDS } from './dashboard-read-model.commands';
import { MeasurementConfigProjectionService } from '../../services/measurement-config-projection.service';
import { requireInternalServiceToken } from '../internal-auth';
import { z } from 'zod';
import { MEASUREMENT_V2_INGEST_COMMANDS, MEASUREMENT_V2_TOPOLOGY_COMMANDS } from '@veyviz/contracts';
import {MeasurementV2Service} from '../../services/measurement-v2.service';
import {RuntimeConfigReadRequestSchema,RUNTIME_CONFIG_COMMANDS} from '@veyviz/contracts/dist/runtime-config-projection-intent-v1';
import {MeasurementWorkInstallSchema,MeasurementWorkFenceSchema} from '@veyviz/contracts/dist/ai-measurement-work-v1';
import {MeasurementPlanControlInstallSchema,MeasurementPlanWorkInstallV2Schema} from '@veyviz/contracts/dist/measurement-plan-control-v1';
import { ExactCrossingMachineIntakeService } from '../../operator-first/exact-crossing-machine-intake.service';
import {RULE_ACTIONABLE_PIN_COMMANDS,RuleActionableAcquireV1Schema,RuleActionableReleaseV1Schema} from '@veyviz/contracts/dist/measurement-rule-actionable-pin-v1';

const projectionRequest=z.object({tenantId:z.string().min(1),projection:z.object({registryId:z.string().min(1).max(128)}).passthrough(),internalToken:z.string().optional()}).strict();
const frameRequest=z.object({tenantId:z.string().min(1).max(200),publisherId:z.string().min(1).max(200),body:z.unknown(),internalToken:z.string().optional()}).strict();
const assignedFrameRequest=frameRequest.extend({assignmentAuthority:MeasurementWorkFenceSchema.optional()}).strict();
const capabilityRequest=z.object({tenantId:z.string().min(1).max(200),registryId:z.string().min(1).max(128).optional(),internalToken:z.string().optional()}).strict();
const internalInstallRequest=z.object({internalToken:z.string().optional()}).passthrough();

type AnalyticsControllerPayload<TMethod extends keyof AnalyticsDomainService> =
  AnalyticsDomainService[TMethod] extends (payload: infer TPayload) => unknown ? TPayload : never;

@Controller()
export class AnalyticsCoreController {
  constructor(private readonly analyticsService: AnalyticsDomainService,
    @Optional() private readonly measurementConfiguration?:MeasurementConfigProjectionService,
    @Optional() private readonly measurementV2?:MeasurementV2Service,
    @Optional() private readonly exactCrossingIntake?:ExactCrossingMachineIntakeService) {}

  @MessagePattern({cmd:MEASUREMENT_CURRENT_OUTPUT_COMMAND})
  @UseFilters(HttpRpcExceptionFilter)
  currentOutput(@Payload() input:unknown){
    const payload=MeasurementCurrentOutputRequestSchema.parse(input);requireInternalServiceToken(payload,'analytics current output');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    return this.measurementV2.readCurrentOutput(payload);
  }

  @MessagePattern({cmd:RULE_ACTIONABLE_PIN_COMMANDS.acquire})
  @UseFilters(HttpRpcExceptionFilter)
  acquireRuleActionablePin(@Payload() input:unknown){
    const payload=RuleActionableAcquireV1Schema.parse(input);requireInternalServiceToken(payload,'analytics rule actionable pin');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    return this.measurementV2.acquireRuleActionablePin(payload.operation,payload.expectedExistingPinHash);
  }
  @MessagePattern({cmd:RULE_ACTIONABLE_PIN_COMMANDS.release})
  @UseFilters(HttpRpcExceptionFilter)
  releaseRuleActionablePin(@Payload() input:unknown){
    const payload=RuleActionableReleaseV1Schema.parse(input);requireInternalServiceToken(payload,'analytics rule actionable release');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const {internalToken:_token,...scope}=payload;return this.measurementV2.releaseRuleActionablePin(scope);
  }

  @MessagePattern({cmd:CAPTURE_CLOCK_COMMANDS.issue})
  @UseFilters(HttpRpcExceptionFilter)
  issueCaptureChallenge(@Payload() input:unknown){
    const payload=frameRequest.extend({assignmentAuthority:MeasurementWorkFenceSchema}).strict().parse(input);
    requireInternalServiceToken(payload,'analytics capture challenge');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    return this.measurementV2.issueCaptureChallenge(payload.tenantId,payload.publisherId,payload.body,payload.assignmentAuthority);
  }
  @MessagePattern({cmd:CAPTURE_CLOCK_COMMANDS.submit})
  @UseFilters(HttpRpcExceptionFilter)
  async submitFreshAssignedFrame(@Payload() input:unknown){
    const payload=frameRequest.extend({assignmentAuthority:MeasurementWorkFenceSchema}).strict().parse(input);
    requireInternalServiceToken(payload,'analytics fresh assigned frame');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const response=MeasurementAssignedOutcomeBaseSchema.parse(await this.measurementV2.submitFreshAssigned(
      payload.tenantId,payload.publisherId,payload.body,payload.assignmentAuthority));
    return {data:{...response.data,receipt:MeasurementIngestOutcomeSchema.parse(response.data.receipt)}};
  }
  @MessagePattern({cmd:CAPTURE_CLOCK_COMMANDS.read})
  @UseFilters(HttpRpcExceptionFilter)
  readCaptureClockReceipt(@Payload() input:unknown){
    const payload=CaptureClockReceiptReadSchema.parse(input);
    requireInternalServiceToken(payload,'analytics capture clock receipt');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const {internalToken:_token,...request}=payload;
    return this.measurementV2.readCaptureClockReceipt(request);
  }

  @MessagePattern({cmd:'analytics.measurements.configured-action.milestone.read.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  readConfiguredActionMilestone(@Payload() input:unknown) {
    const parsed=ConfiguredActionMilestoneReadSchema.parse(input);
    requireInternalServiceToken(parsed,'analytics configured action milestone read');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const {internalToken:_token,...scope}=parsed;
    return this.measurementV2.readConfiguredActionMilestone(scope);
  }

  @MessagePattern({cmd:'analytics.measurements.configured-action.decision.read.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  readConfiguredActionDecision(@Payload() input:unknown) {
    const parsed=ConfiguredActionDecisionReadSchema.parse(input);
    requireInternalServiceToken(parsed,'analytics configured action decision read');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const {internalToken:_token,...scope}=parsed;
    return this.measurementV2.readConfiguredActionDecision(scope);
  }

  @MessagePattern({cmd:'analytics.measurements.configured-action.effect.read.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  readConfiguredActionEffect(@Payload() input:unknown) {
    const parsed=ConfiguredActionEffectReadSchema.parse(input);
    requireInternalServiceToken(parsed,'analytics configured action effect read');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const {internalToken:_token,...scope}=parsed;
    return this.measurementV2.readConfiguredActionEffect(scope);
  }

  @MessagePattern({cmd:'analytics.measurements.configured-action.read.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  readConfiguredAction(@Payload() input:unknown) {
    const parsed=ConfiguredActionReadSchema.parse(input);
    requireInternalServiceToken(parsed,'analytics configured action read');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement owner unavailable');
    const {internalToken:_token,...scope}=parsed;
    return this.measurementV2.readConfiguredAction(scope);
  }

  @MessagePattern({cmd:MEASUREMENT_V2_INGEST_COMMANDS.submitCrossingObservation})
  @UseFilters(HttpRpcExceptionFilter)
  submitCrossingObservation(@Payload() input:unknown) {
    const parsed=frameRequest.safeParse(input);
    if(!parsed.success)throw new BadRequestException('Invalid crossing intake command');
    const payload=parsed.data;requireInternalServiceToken(payload,'analytics crossing observation');
    if(!this.exactCrossingIntake)throw new ServiceUnavailableException('Crossing intake owner is unavailable');
    return this.exactCrossingIntake.submit(payload.tenantId,payload.publisherId,payload.body);
  }

  @MessagePattern({cmd:'analytics.measurement-frame.submit'})
  async submitMeasurementFrame(@Payload() input:unknown){
    const payload=assignedFrameRequest.parse(input);requireInternalServiceToken(payload,'analytics measurement frame');
    if(!this.measurementV2)throw new Error('Measurement ingress owner is unavailable');
    if(!payload.assignmentAuthority)return this.measurementV2.submit(payload.tenantId,payload.publisherId,payload.body);
    const response=MeasurementAssignedOutcomeBaseSchema.parse(await this.measurementV2.submitAssigned(payload.tenantId,payload.publisherId,payload.body,payload.assignmentAuthority));
    return {data:MeasurementIngestOutcomeSchema.parse(response.data.receipt)};
  }
  @MessagePattern({cmd:MEASUREMENT_V2_INGEST_COMMANDS.submitFrameDurable})
  @UseFilters(HttpRpcExceptionFilter)
  submitDurableMeasurementFrame(@Payload() input:unknown){
    const payload=frameRequest.extend({assignmentAuthority:MeasurementWorkFenceSchema}).strict().parse(input);
    requireInternalServiceToken(payload,'analytics durable measurement frame');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement ingress owner is unavailable');
    return this.measurementV2.submitDurable(payload.tenantId,payload.publisherId,payload.body,payload.assignmentAuthority);
  }
  @MessagePattern({cmd:'analytics.measurement-frame.submit-assigned.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  async submitAssignedMeasurementFrame(@Payload() input:unknown){
    const payload=frameRequest.extend({assignmentAuthority:MeasurementWorkFenceSchema}).strict().parse(input);
    requireInternalServiceToken(payload,'analytics assigned measurement frame');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement ingress owner is unavailable');
    const response=MeasurementAssignedOutcomeBaseSchema.parse(await this.measurementV2.submitAssigned(payload.tenantId,payload.publisherId,payload.body,payload.assignmentAuthority));
    return {data:{...response.data,receipt:MeasurementIngestOutcomeSchema.parse(response.data.receipt)}};
  }
  @MessagePattern({cmd:'analytics.measurement-work.fence.install.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  installMeasurementWork(@Payload() input:unknown){
    const parsed=MeasurementWorkInstallSchema.extend({internalToken:z.string().optional()}).safeParse(input);
    if(!parsed.success)throw new BadRequestException('Invalid measurement authority install');
    requireInternalServiceToken(parsed.data,'analytics measurement work fence');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement writer is unavailable');
    const {internalToken:_token,...request}=parsed.data;
    return this.measurementV2.installMeasurementWork(request);
  }

  @MessagePattern({cmd:'analytics.measurement-plan.fence.install.v1'})
  @UseFilters(HttpRpcExceptionFilter)
  installMeasurementPlanControl(@Payload() input:unknown){
    const {internalToken,...request}=internalInstallRequest.parse(input);
    requireInternalServiceToken({internalToken},'analytics measurement plan control');
    const parsed=MeasurementPlanControlInstallSchema.safeParse(request);
    if(!parsed.success)throw new BadRequestException('Invalid measurement plan control install');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement writer is unavailable');
    return this.measurementV2.installMeasurementPlanControl(parsed.data);
  }

  @MessagePattern({cmd:'analytics.measurement-work.fence.install.v2'})
  @UseFilters(HttpRpcExceptionFilter)
  installCommercialMeasurementWork(@Payload() input:unknown){
    const {internalToken,...request}=internalInstallRequest.parse(input);
    requireInternalServiceToken({internalToken},'analytics commercial measurement work');
    const parsed=MeasurementPlanWorkInstallV2Schema.safeParse(request);
    if(!parsed.success)throw new BadRequestException('Invalid commercial measurement authority install');
    if(!this.measurementV2)throw new ServiceUnavailableException('Measurement writer is unavailable');
    return this.measurementV2.installMeasurementWork(parsed.data);
  }

  @MessagePattern({cmd:'analytics.measurement-capabilities.read'})
  readMeasurementCapabilities(@Payload() input:unknown){
    const payload=capabilityRequest.parse(input);requireInternalServiceToken(payload,'analytics measurement capabilities');
    if(!this.measurementV2)throw new Error('Measurement ingress owner is unavailable');
    const {tenantId,registryId}=payload;
    if (!registryId) return this.measurementV2.capabilities(tenantId,this.exactCrossingIntake?.supportsTenant(tenantId) ?? false);
    const boundaryIds=this.exactCrossingIntake?.commissioningBoundaries(tenantId,registryId);
    return this.measurementV2.capabilities(tenantId,!!boundaryIds?.length,
      boundaryIds?.length ? {registryId,boundaryIds} : undefined);
  }

  @MessagePattern({cmd:RUNTIME_CONFIG_COMMANDS.readIntent})
  @UseFilters(HttpRpcExceptionFilter)
  readMeasurementConfigIntent(@Payload() input:unknown){
    const envelope=RuntimeConfigReadRequestSchema.extend({internalToken:z.string().optional()}).strict().parse(input);
    requireInternalServiceToken(envelope,'analytics configuration owner');
    if(!this.measurementConfiguration)throw new ServiceUnavailableException('Measurement configuration owner is unavailable');
    const {internalToken:_token,...request}=envelope;return this.measurementConfiguration.readHandoff(request);
  }

  @MessagePattern({cmd:MEASUREMENT_V2_TOPOLOGY_COMMANDS.projectConfiguration})
  projectMeasurementConfiguration(@Payload() input:unknown){
    const payload=projectionRequest.parse(input);
    requireInternalServiceToken(payload,'analytics measurement configuration');
    if(!this.measurementConfiguration)throw new Error('Measurement configuration owner is unavailable');
    if (isMeasurementV2EnabledForTenant(readMeasurementV2Flags(process.env),payload.tenantId))
      return this.measurementConfiguration.project(payload.tenantId,payload.projection);
    const boundaryIds=this.exactCrossingIntake?.commissioningBoundaries(payload.tenantId,payload.projection.registryId);
    if (!boundaryIds?.length) throw new ForbiddenException('Measurement projection scope is not commissioned');
    return this.measurementConfiguration.project(payload.tenantId,payload.projection,boundaryIds);
  }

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
  @UseFilters(HttpRpcExceptionFilter)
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
