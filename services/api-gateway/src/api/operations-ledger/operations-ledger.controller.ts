import {OperationsLedgerIncidentTaskContextBodySchema,type OperationsLedgerIncidentTaskContextBody} from './operations-ledger.schemas';
import { GuestIdentityPolicyWriteV2Schema, GuestIdentityCreateV2Schema, GuestIdentityListV2Schema, GuestArrivalV2Schema } from '@veyviz/contracts/dist/manual-guest-identity-v2';
import type { z } from 'zod';
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { OperationsLedgerService } from './operations-ledger.service';
import {
  ManualGuestChoicesQuery, ManualGuestChoicesQuerySchema,
  ManualGuestListQuery, ManualGuestListQuerySchema,
  ManualGuestCreateBody, ManualGuestCreateBodySchema,
  ManualGuestTransitionBody, ManualGuestTransitionBodySchema,
  OperationsLedgerAreaBody,
  OperationsLedgerAreaBodySchema,
  OperationsLedgerRoutingAreaCreateBody,
  OperationsLedgerRoutingAreaCreateBodySchema,
  OperationsLedgerAlertTriageQuery,
  OperationsLedgerAlertTriageQuerySchema,
  OperationsLedgerCameraCapabilityBody,
  OperationsLedgerCameraCapabilityBodySchema,
  OperationsLedgerContextBody,
  OperationsLedgerContextBodySchema,
  OperationsLedgerDecisionBody,
  OperationsLedgerDecisionBodySchema,
  OperationsLedgerDecisionV2Body,
  OperationsLedgerDecisionV2BodySchema,
  OperationsLedgerReviewV2Body,
  OperationsLedgerReviewV2BodySchema,
  OperationsLedgerRoleAckBody,
  OperationsLedgerRoleAckBodySchema,
  OperationsLedgerTaskActionBody,
  OperationsLedgerTaskActionBodySchema,
  OperationsLedgerTaskPolicyListBody, OperationsLedgerTaskPolicyListBodySchema,
  OperationsLedgerTaskPolicyBody,
  OperationsLedgerTaskPolicyBodySchema,
  OperationsLedgerListEventsQuery,
  OperationsLedgerListEventsQuerySchema,
  OperationsLedgerReportBody,
  OperationsLedgerReportBodySchema,
  OperationsLedgerReportDataQuery,
  OperationsLedgerReportDataQuerySchema,
  OperationsLedgerReviewBody,
  OperationsLedgerReviewBodySchema,
  OperationsLedgerRuleInstanceBody,
  OperationsLedgerRuleInstanceBodySchema,
  OperationsLedgerScopeQuery,
  OperationsLedgerScopeQuerySchema,
} from './operations-ledger.schemas';

@ApiTags('operations-ledger')
@Controller('api/operations-ledger')
export class OperationsLedgerController {
  constructor(private readonly operationsLedger: OperationsLedgerService) {}

  @Get('visits/choices')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.read')
  listVisitChoices(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(ManualGuestChoicesQuerySchema)) query: ManualGuestChoicesQuery) {
    return this.operationsLedger.listVisitChoices({ tenantId, user: req.user, sourceIp: this.sourceIp(req), query });
  }

  @Get('visits/follow-up-choices')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.write')
  visitFollowUpChoices(@Tenant() tenantId:string,@Req() req:Request & {user?:RequestUser},@Query('siteId') siteId:string,@Query('registryId') registryId:string){
    return this.operationsLedger.visitFollowUpChoices({tenantId,user:req.user,sourceIp:this.sourceIp(req),siteId,registryId});
  }

  @Get('visits/:id/follow-up-binding')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.write')
  visitFollowUpBinding(@Tenant() tenantId:string,@Req() req:Request & {user?:RequestUser},@Param('id') visitId:string,@Query('siteId') siteId:string,@Query('areaId') areaId:string){
    return this.operationsLedger.visitFollowUpBinding({tenantId,user:req.user,sourceIp:this.sourceIp(req),visitId,siteId,areaId});
  }

  @Get('visits')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.read')
  listVisits(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(ManualGuestListQuerySchema)) query: ManualGuestListQuery) {
    return this.operationsLedger.listVisits({ tenantId, user: req.user, sourceIp: this.sourceIp(req), query });
  }

  @Post('visits')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.write')
  createVisit(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(ManualGuestCreateBodySchema)) body: ManualGuestCreateBody) {
    return this.operationsLedger.createVisit({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Post('visits/actions')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.write')
  transitionVisit(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(ManualGuestTransitionBodySchema)) body: ManualGuestTransitionBody) {
    return this.operationsLedger.transitionVisit({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Get('alert-triage')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger.read')
  alertTriage(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerAlertTriageQuerySchema))
    query: OperationsLedgerAlertTriageQuery,
  ) {
    return this.operationsLedger.listAlertTriage({ tenantId, query, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Get('events')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger.read')
  listEvents(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerListEventsQuerySchema))
    query: OperationsLedgerListEventsQuery,
  ) {
    return this.operationsLedger.listEvents({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('exceptions')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger.read')
  listExceptions(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerListEventsQuerySchema))
    query: OperationsLedgerListEventsQuery,
  ) {
    return this.operationsLedger.listExceptions({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('exceptions/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger.read')
  getException(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('id') exceptionId: string,
  ) {
    return this.operationsLedger.getException({
      tenantId,
      exceptionId,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('events/:id/review')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  reviewEvent(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('id') eventId: string,
    @Body(new ZodValidationPipe(OperationsLedgerReviewBodySchema))
    body: OperationsLedgerReviewBody,
  ) {
    return this.operationsLedger.reviewEvent({
      tenantId,
      eventId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('exceptions/:id/decision')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  decideException(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('id') exceptionId: string,
    @Body(new ZodValidationPipe(OperationsLedgerDecisionBodySchema))
    body: OperationsLedgerDecisionBody,
  ) {
    return this.operationsLedger.decideException({
      tenantId,
      exceptionId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('v2/events/:id/review')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  reviewEventV2(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Param('id') eventId: string,
    @Body(new ZodValidationPipe(OperationsLedgerReviewV2BodySchema)) body: OperationsLedgerReviewV2Body) {
    return this.operationsLedger.reviewEventV2({ tenantId, eventId, body, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Post('v2/exceptions/:id/decision')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  decideExceptionV2(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Param('id') exceptionId: string,
    @Body(new ZodValidationPipe(OperationsLedgerDecisionV2BodySchema)) body: OperationsLedgerDecisionV2Body) {
    return this.operationsLedger.decideExceptionV2({ tenantId, exceptionId, body, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Get('v1/role-queue')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  roleQueue(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }, @Query('workflowId') workflowId?: string) {
    return this.operationsLedger.roleQueue({ tenantId, workflowId, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Post('v1/events/:id/escalations/:escalationId/ack')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  acknowledgeRoleQueue(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Param('id') eventId: string, @Param('escalationId') escalationId: string,
    @Body(new ZodValidationPipe(OperationsLedgerRoleAckBodySchema)) body: OperationsLedgerRoleAckBody) {
    return this.operationsLedger.acknowledgeRoleQueue({ tenantId, eventId, escalationId, body, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Post('v2/incidents/task-status')
  @Roles('admin','viewer')
  @RequirePermission('operations.events.review')
  incidentTaskStatusV2(@Tenant() tenantId:string,@Req() req:Request & {user?:RequestUser},
    @Body(new ZodValidationPipe(OperationsLedgerIncidentTaskContextBodySchema)) body:OperationsLedgerIncidentTaskContextBody){
    return this.operationsLedger.incidentTaskStatusV2({tenantId,body,user:req.user,sourceIp:this.sourceIp(req)});
  }

  @Post('v1/incidents/task-context')
  @Roles('admin','viewer')
  @RequirePermission('operations.events.review')
  incidentTaskContext(@Tenant() tenantId:string,@Req() req:Request & {user?:RequestUser},
    @Body(new ZodValidationPipe(OperationsLedgerIncidentTaskContextBodySchema)) body:OperationsLedgerIncidentTaskContextBody){
    return this.operationsLedger.incidentTaskContext({tenantId,body,user:req.user,sourceIp:this.sourceIp(req)});
  }

  @Post('v1/events/:id/task-action')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  taskAction(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Param('id') eventId: string,
    @Body(new ZodValidationPipe(OperationsLedgerTaskActionBodySchema)) body: OperationsLedgerTaskActionBody) {
    return this.operationsLedger.taskAction({ tenantId, eventId, body, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Get('v1/events/:id/task-capabilities')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  taskCapabilities(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }, @Param('id') eventId: string, @Query('workflowId') workflowId?: string) {
    return this.operationsLedger.taskCapabilities({ tenantId, eventId, workflowId, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Get('v1/events/:id/task-assignees')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.events.review')
  taskAssignees(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }, @Param('id') eventId: string, @Query('query') query?: string, @Query('workflowId') workflowId?: string) {
    return this.operationsLedger.taskAssignees({ tenantId, eventId, query, workflowId, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Post('v2/guest-visits')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.write')
  createGuestVisitV2(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(GuestIdentityCreateV2Schema)) body: z.infer<typeof GuestIdentityCreateV2Schema>) {
    return this.operationsLedger.createGuestVisitV2({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Post('v2/guest-visits/arrive')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.write')
  arriveGuestVisitV2(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(GuestArrivalV2Schema)) body: z.infer<typeof GuestArrivalV2Schema>) {
    return this.operationsLedger.arriveGuestVisitV2({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Post('v2/guest-visits/list')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger_visits.read')
  listGuestVisitsV2(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(GuestIdentityListV2Schema)) body: z.infer<typeof GuestIdentityListV2Schema>) {
    return this.operationsLedger.listGuestVisitsV2({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Get('v2/guest-identity-policy')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  guestIdentityPolicyRead(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }) {
    return this.operationsLedger.guestIdentityPolicyRead({ tenantId, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Put('v2/guest-identity-policy')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  guestIdentityPolicyWrite(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(GuestIdentityPolicyWriteV2Schema)) body: z.infer<typeof GuestIdentityPolicyWriteV2Schema>) {
    return this.operationsLedger.guestIdentityPolicyWrite({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Post('v1/task-policies/list')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  taskPolicyList(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerTaskPolicyListBodySchema)) body: OperationsLedgerTaskPolicyListBody) {
    return this.operationsLedger.taskPolicyList({ tenantId, body, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Get('v1/task-policy')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  taskPolicyRead(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser }, @Query('workflowId') workflowId?: string) {
    return this.operationsLedger.taskPolicyRead({ tenantId, workflowId, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Put('v1/task-policy')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  taskPolicyWrite(@Tenant() tenantId: string, @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerTaskPolicyBodySchema)) body: OperationsLedgerTaskPolicyBody) {
    return this.operationsLedger.taskPolicyWrite({ tenantId, user: req.user, sourceIp: this.sourceIp(req), body });
  }

  @Get('areas')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger.read')
  listAreas(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.listAreas({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('areas')
  @Roles('admin')
  @RequirePermission('operations.context.write')
  upsertArea(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerAreaBodySchema))
    body: OperationsLedgerAreaBody,
  ) {
    return this.operationsLedger.upsertArea({
      tenantId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('v1/routing-areas')
  @Roles('admin')
  @RequirePermission('operations.context.write')
  @Header('Cache-Control', 'private, no-store')
  routingAreaCapability(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerRoutingAreaCreateBodySchema.pick({ siteId: true })
      .extend({ cameraId: OperationsLedgerRoutingAreaCreateBodySchema.shape.registryId }).strict()))
    query: { siteId: string; cameraId: string },
  ) {
    return this.operationsLedger.routingAreaCapability({ tenantId, user: req.user, sourceIp: this.sourceIp(req) }, query);
  }

  @Post('v1/routing-areas')
  @Roles('admin')
  @RequirePermission('operations.context.write')
  createRoutingArea(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerRoutingAreaCreateBodySchema)) body: OperationsLedgerRoutingAreaCreateBody,
  ) {
    return this.operationsLedger.createRoutingArea({ tenantId, body, user: req.user, sourceIp: this.sourceIp(req) });
  }

  @Get('rules')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.rules.read')
  listRules(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.listRules({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('rule-templates')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.rules.read')
  listRuleTemplates(@Tenant() tenantId: string) {
    return this.operationsLedger.listRuleTemplates(tenantId);
  }

  @Get('rule-instances')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.rules.read')
  listRuleInstances(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.listRuleInstances({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('rule-instances')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  createRuleInstance(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerRuleInstanceBodySchema))
    body: OperationsLedgerRuleInstanceBody,
  ) {
    return this.operationsLedger.createRuleInstance({
      tenantId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Put('rule-instances/:id')
  @Roles('admin')
  @RequirePermission('operations.rules.write')
  updateRuleInstance(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('id') ruleId: string,
    @Body(new ZodValidationPipe(OperationsLedgerRuleInstanceBodySchema))
    body: OperationsLedgerRuleInstanceBody,
  ) {
    return this.operationsLedger.updateRuleInstance({
      tenantId,
      ruleId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('contexts')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.context.read')
  listContexts(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.listContexts({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('contexts')
  @Roles('admin')
  @RequirePermission('operations.context.write')
  createContext(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerContextBodySchema))
    body: OperationsLedgerContextBody,
  ) {
    return this.operationsLedger.createContext({
      tenantId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Put('contexts/:id')
  @Roles('admin')
  @RequirePermission('operations.context.write')
  updateContext(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('id') contextId: string,
    @Body(new ZodValidationPipe(OperationsLedgerContextBodySchema))
    body: OperationsLedgerContextBody,
  ) {
    return this.operationsLedger.updateContext({
      tenantId,
      contextId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('camera-capabilities')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.camera_capability.read')
  listCameraCapabilities(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.listCameraCapabilities({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('evidence-health')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.ledger.read')
  evidenceHealth(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.evidenceHealth({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Put('camera-capabilities/:cameraId')
  @Roles('admin')
  @RequirePermission('operations.camera_capability.write')
  updateCameraCapability(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('cameraId') cameraId: string,
    @Body(new ZodValidationPipe(OperationsLedgerCameraCapabilityBodySchema))
    body: OperationsLedgerCameraCapabilityBody,
  ) {
    return this.operationsLedger.updateCameraCapability({
      tenantId,
      cameraId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('area-camera-mappings')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.context.read')
  listAreaCameraMappings(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerScopeQuerySchema))
    query: OperationsLedgerScopeQuery,
  ) {
    return this.operationsLedger.listAreaCameraMappings({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('report-data')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.reports.run')
  reportData(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Query(new ZodValidationPipe(OperationsLedgerReportDataQuerySchema))
    query: OperationsLedgerReportDataQuery,
  ) {
    return this.operationsLedger.reportData({
      tenantId,
      query,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Post('reports')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.reports.run')
  createReport(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Body(new ZodValidationPipe(OperationsLedgerReportBodySchema))
    body: OperationsLedgerReportBody,
  ) {
    return this.operationsLedger.createReport({
      tenantId,
      body,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  @Get('reports/:id')
  @Roles('admin', 'viewer')
  @RequirePermission('operations.reports.run')
  getReport(
    @Tenant() tenantId: string,
    @Req() req: Request & { user?: RequestUser },
    @Param('id') reportId: string,
  ) {
    return this.operationsLedger.getReport({
      tenantId,
      reportId,
      user: req.user,
      sourceIp: this.sourceIp(req),
    });
  }

  private sourceIp(req: Request) {
    return req.ip ?? req.socket?.remoteAddress;
  }
}
