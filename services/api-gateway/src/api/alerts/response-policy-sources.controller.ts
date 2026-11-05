import {Body,Controller,Post,Req} from '@nestjs/common';
import type {Request} from 'express';
import {z} from 'zod';
import {PolicySourceSaveRequestSchema,PolicySourceChoicesRequestSchema,PolicySourceManageRequestSchema} from '@veyviz/contracts/dist/response-policy-source-approval-v1';
import {Tenant} from '../../auth/tenant.decorator';
import {Roles} from '../../auth/roles.decorator';
import {RequirePermission} from '../../auth/permissions.decorator';
import type {RequestUser} from '../../auth/types';
import {ZodValidationPipe} from '../../common/zod.pipe';
import {AlertsService} from './alerts.service';
@Controller('api/alerts/response-policy-sources')
export class ResponsePolicySourcesController {
  constructor(private readonly alerts:AlertsService){}
  @Post('save') @Roles('admin') @RequirePermission('alerts.types.configure')
  save(@Body(new ZodValidationPipe(PolicySourceSaveRequestSchema)) body:z.infer<typeof PolicySourceSaveRequestSchema>,@Tenant() tenantId:string,@Req() req:Request&{user?:RequestUser}){
    return this.alerts.saveResponsePolicySource(body,tenantId,req.user,req.ip);
  }
  @Post('manage') @Roles('admin') @RequirePermission('alerts.types.configure')
  manage(@Body(new ZodValidationPipe(PolicySourceManageRequestSchema)) body:z.infer<typeof PolicySourceManageRequestSchema>,@Tenant() tenantId:string,@Req() req:Request&{user?:RequestUser}){
    return this.alerts.manageResponsePolicySources(body,tenantId,req.user,req.ip);
  }
  @Post('choices') @Roles('admin','viewer') @RequirePermission('alerts.response_policies.read')
  choices(@Body(new ZodValidationPipe(PolicySourceChoicesRequestSchema)) body:z.infer<typeof PolicySourceChoicesRequestSchema>,@Tenant() tenantId:string,@Req() req:Request&{user?:RequestUser}){
    return this.alerts.responsePolicySourceChoices(body,tenantId,req.user,req.ip);
  }
}
