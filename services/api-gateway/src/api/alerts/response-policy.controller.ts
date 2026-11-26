import {
  TicketingRoutingConfigureV3RequestSchema,
  type TicketingRoutingConfigureV3Request,
} from '@veyviz/contracts/dist/ticketing-routing-configure-v3';
import { BadRequestException, Body, Controller, Get, Param, Post, Put, Query, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { TicketingPublishedListQueryV3Schema } from '@veyviz/contracts/dist/ticketing-routing-published-list-v3';
import type { Request } from 'express';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TicketingNativeTypeChoicesQuerySchema } from '@veyviz/contracts/dist/ticketing-routing-native-type-choices-v3';
import { ResponsePolicySchema } from '@veyviz/contracts/dist/response-policy-v2';
import { ResponsePolicySimulationV2Schema } from '@veyviz/contracts/dist/response-policy-simulation-v2';
import { Tenant } from '../../auth/tenant.decorator';
import { Roles } from '../../auth/roles.decorator';
import { RequirePermission } from '../../auth/permissions.decorator';
import type { RequestUser } from '../../auth/types';
import { ZodValidationPipe } from '../../common/zod.pipe';
import { AlertsService } from './alerts.service';
import {PolicyRouteChoicesRequestSchema,PolicyRouteSaveRequestSchema} from '@veyviz/contracts/dist/response-policy-route-v1';
import {PolicyProducerTimeReadRequestSchema,PolicyProducerTimeSaveRequestSchema} from '@veyviz/contracts/dist/response-policy-producer-time-v1';

export const ResponsePolicyListQuerySchema = z.object({ cursor: z.string().max(2048).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }).strict();
export const ResponsePolicyReadQuerySchema = z.object({ revision: z.coerce.number().int().positive().safe().optional() }).strict();
export const ResponsePolicyCamerasSchema = z.object({ cursor: z.string().min(1).max(1024).optional(), limit: z.number().int().min(1).max(10).optional(), siteId: ref.optional() }).strict();
export const ResponsePolicyCatalogSchema = z.object({ registryId: ref }).strict();
export const ResponsePolicyLookupSchema = z.object({ policyId: ref, revision: z.number().int().positive().safe().optional() }).strict();
export const ResponsePolicySaveSchema = z.object({ policy: ResponsePolicySchema, expectedRevision: z.number().int().nonnegative().safe(), commandId: ref }).strict();
export const ResponsePolicyWithdrawSchema = z.object({ expectedRevision: z.number().int().positive().safe() }).strict();
export const ResponsePolicyPreviewSchema = z.object({ policy: ResponsePolicySchema, facts: z.array(z.unknown()).max(64), now: z.number().int().nonnegative().safe(), simulation: ResponsePolicySimulationV2Schema.optional() }).strict()
  .refine(value=>value.policy.schemaVersion!=='responsePolicyV2'||value.facts.length===0,{message:'V2 preview evidence unavailable',path:['facts']})
  .refine(value=>value.simulation===undefined||value.policy.schemaVersion==='responsePolicyV2',{message:'simulation requires V2 policy',path:['simulation']});

type UserRequest = Request & { user?: RequestUser };
const sourceIp = (req: UserRequest) => req.ip ?? req.socket?.remoteAddress;

@ApiTags('alerts')
@Controller('api/alerts/response-policies')
export class ResponsePolicyController {
  constructor(private readonly alerts: AlertsService) {}
  @Post('producer-time/read')
  @Roles('admin')
  @RequirePermission('alerts.response_policies.configure')
  producerTimeRead(@Body(new ZodValidationPipe(PolicyProducerTimeReadRequestSchema)) body:z.infer<typeof PolicyProducerTimeReadRequestSchema>,@Tenant() tenantId:string,@Req() req:UserRequest){
    return this.alerts.readResponsePolicyProducerTime(body,tenantId,req.user,sourceIp(req));
  }
  @Put('producer-time')
  @Roles('admin')
  @RequirePermission('alerts.response_policies.configure')
  producerTimeSave(@Body(new ZodValidationPipe(PolicyProducerTimeSaveRequestSchema)) body:z.infer<typeof PolicyProducerTimeSaveRequestSchema>,@Tenant() tenantId:string,@Req() req:UserRequest){
    return this.alerts.saveResponsePolicyProducerTime(body,tenantId,req.user,sourceIp(req));
  }
  @Post('ticketing-routing')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.configure')
  configureTicketingRouting(
    @Body(new ZodValidationPipe(TicketingRoutingConfigureV3RequestSchema)) body: TicketingRoutingConfigureV3Request,
    @Tenant() tenantId: string,
    @Req() req: UserRequest,
  ) {
    return this.alerts.configureTicketingRouting(body, tenantId, req.user, sourceIp(req));
  }

  @Post('ticketing-published-list')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.configure')
  ticketingPublishedList(
    @Body(new ZodValidationPipe(TicketingPublishedListQueryV3Schema)) body: z.infer<typeof TicketingPublishedListQueryV3Schema>,
    @Tenant() tenantId: string,
    @Req() req: UserRequest,
  ) {
    return this.alerts.ticketingPublishedList(body, tenantId, req.user, sourceIp(req));
  }

  @Post('ticketing-type-choices')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.configure')
  ticketingNativeTypeChoices(
    @Body(new ZodValidationPipe(TicketingNativeTypeChoicesQuerySchema)) body: z.infer<typeof TicketingNativeTypeChoicesQuerySchema>,
    @Tenant() tenantId: string,
    @Req() req: UserRequest,
  ) {
    return this.alerts.ticketingNativeTypeChoices(body, tenantId, req.user, sourceIp(req));
  }

  @Post('routes/choices')
  @Roles('admin','viewer')
  @RequirePermission('alerts.response_policies.read')
  routeChoices(@Body(new ZodValidationPipe(PolicyRouteChoicesRequestSchema)) body:z.infer<typeof PolicyRouteChoicesRequestSchema>,@Tenant() tenantId:string,@Req() req:UserRequest){
    return this.alerts.responsePolicyRouteChoices(body,tenantId,req.user,sourceIp(req));
  }
  @Post('routes/ledger-choices')
  @Roles('admin')
  @RequirePermission('alerts.response_policies.configure')
  ledgerChoices(@Body(new ZodValidationPipe(PolicyRouteChoicesRequestSchema)) body:z.infer<typeof PolicyRouteChoicesRequestSchema>,@Tenant() tenantId:string,@Req() req:UserRequest){
    return this.alerts.responsePolicyLedgerChoices(body,tenantId,req.user,sourceIp(req));
  }
  @Post('routes/default-recipients')
  @Roles('admin')
  @RequirePermission('alerts.response_policies.configure')
  defaultRecipients(@Body(new ZodValidationPipe(PolicyRouteChoicesRequestSchema)) body:z.infer<typeof PolicyRouteChoicesRequestSchema>,@Tenant() tenantId:string,@Req() req:UserRequest){
    return this.alerts.responsePolicyDefaultRecipients(body,tenantId,req.user,sourceIp(req));
  }
  @Post('routes/save')
  @Roles('admin','viewer')
  @RequirePermission('alerts.response_policies.configure')
  saveRoute(@Body(new ZodValidationPipe(PolicyRouteSaveRequestSchema)) body:z.infer<typeof PolicyRouteSaveRequestSchema>,@Tenant() tenantId:string,@Req() req:UserRequest){
    return this.alerts.saveResponsePolicyRoute(body,tenantId,req.user,sourceIp(req));
  }

  @Get()
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.read')
  list(@Query(new ZodValidationPipe(ResponsePolicyListQuerySchema)) query: z.infer<typeof ResponsePolicyListQuerySchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.listResponsePolicies(query, tenantId, req.user, sourceIp(req));
  }

  @Post('preview')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.read')
  preview(@Body(new ZodValidationPipe(ResponsePolicyPreviewSchema)) body: z.infer<typeof ResponsePolicyPreviewSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.previewResponsePolicy(body, tenantId, req.user, sourceIp(req));
  }

  @Post('cameras')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.read')
  cameras(@Body(new ZodValidationPipe(ResponsePolicyCamerasSchema)) body: z.infer<typeof ResponsePolicyCamerasSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.responsePolicyCameras(body, tenantId, req.user, sourceIp(req));
  }

  @Post('catalog')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.read')
  catalog(@Body(new ZodValidationPipe(ResponsePolicyCatalogSchema)) body: z.infer<typeof ResponsePolicyCatalogSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.responsePolicyCatalog(body.registryId, tenantId, req.user, sourceIp(req));
  }

  // JSON preserves valid identifiers that URL path normalization would change.
  @Post('read')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.read')
  lookup(@Body(new ZodValidationPipe(ResponsePolicyLookupSchema)) body: z.infer<typeof ResponsePolicyLookupSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.readResponsePolicy(body.policyId, body.revision, tenantId, req.user, sourceIp(req));
  }

  @Get(':policyId')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.read')
  read(@Param('policyId', new ZodValidationPipe(ref)) policyId: string, @Query(new ZodValidationPipe(ResponsePolicyReadQuerySchema)) query: z.infer<typeof ResponsePolicyReadQuerySchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.readResponsePolicy(policyId, query.revision, tenantId, req.user, sourceIp(req));
  }

  @Post()
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.configure')
  create(@Body(new ZodValidationPipe(ResponsePolicySaveSchema)) body: z.infer<typeof ResponsePolicySaveSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.saveResponsePolicy(body, tenantId, req.user, sourceIp(req));
  }

  @Put(':policyId')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.configure')
  update(@Param('policyId', new ZodValidationPipe(ref)) policyId: string, @Body(new ZodValidationPipe(ResponsePolicySaveSchema)) body: z.infer<typeof ResponsePolicySaveSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    if (body.policy.policyId !== policyId) throw new BadRequestException('policyId does not match route');
    return this.alerts.saveResponsePolicy(body, tenantId, req.user, sourceIp(req));
  }

  @Post(':policyId/withdraw')
  @Roles('admin', 'viewer')
  @RequirePermission('alerts.response_policies.configure')
  withdraw(@Param('policyId', new ZodValidationPipe(ref)) policyId: string, @Body(new ZodValidationPipe(ResponsePolicyWithdrawSchema)) body: z.infer<typeof ResponsePolicyWithdrawSchema>, @Tenant() tenantId: string, @Req() req: UserRequest) {
    return this.alerts.withdrawResponsePolicy(policyId, body.expectedRevision, tenantId, req.user, sourceIp(req));
  }
}
