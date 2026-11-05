import {Body,Controller,Post,Req} from '@nestjs/common';
import type {Request} from 'express';
import {PolicyLocationSaveV1Schema,PolicyLocationReadV1Schema,PolicyLocationCurrentV1Schema} from '@veyviz/contracts/dist/policy-location-v1';
import type {z} from 'zod';
import {Tenant} from '../../auth/tenant.decorator';
import {Roles} from '../../auth/roles.decorator';
import {RequirePermission} from '../../auth/permissions.decorator';
import type {RequestUser} from '../../auth/types';
import {ZodValidationPipe} from '../../common/zod.pipe';
import {PolicyLocationGatewayService} from './policy-location.service';

type UserRequest=Request&{user?:RequestUser};
@Controller('api/alerts/response-policy-locations')
export class PolicyLocationGatewayController{
  constructor(private readonly owner:PolicyLocationGatewayService){}
  @Post('save') @Roles('admin','viewer') @RequirePermission('alerts.response_policies.configure')
  save(@Body(new ZodValidationPipe(PolicyLocationSaveV1Schema)) body:z.infer<typeof PolicyLocationSaveV1Schema>,@Tenant() tenantId:string,@Req() request:UserRequest){
    return this.owner.save(body,tenantId,request.user,request.ip??request.socket?.remoteAddress);
  }
  @Post('read') @Roles('admin','viewer') @RequirePermission('alerts.response_policies.read')
  read(@Body(new ZodValidationPipe(PolicyLocationReadV1Schema)) body:z.infer<typeof PolicyLocationReadV1Schema>,@Tenant() tenantId:string,@Req() request:UserRequest){
    return this.owner.read(body,tenantId,request.user,request.ip??request.socket?.remoteAddress);
  }
  @Post('current') @Roles('admin','viewer') @RequirePermission('alerts.response_policies.read')
  current(@Body(new ZodValidationPipe(PolicyLocationCurrentV1Schema)) body:z.infer<typeof PolicyLocationCurrentV1Schema>,@Tenant() tenantId:string,@Req() request:UserRequest){
    return this.owner.current(body,tenantId,request.user,request.ip??request.socket?.remoteAddress);
  }
}
