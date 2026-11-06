import {Controller,ForbiddenException} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {requireInternalServiceToken} from '../../domains/internal-auth';
import {NotificationRuntime} from '../notification-runtime';
import {configuredRuntimeQualified} from '../configured-runtime-gate';
import {SourceReleasePermitSchema,SourceReleaseRequestSchema} from './source-cutover-release.contract';
const envelope=SourceReleaseRequestSchema.extend({internalToken:z.string().min(1)}).strict();
/** A release-configured machine operation, never a human Gateway permission. */
@Controller()
export class SourceCutoverReleaseController{
 constructor(private readonly runtime:NotificationRuntime){}
 @MessagePattern({cmd:'alerts.notification-source.release.v1'})
 async execute(@Payload() raw:unknown){
  const request=envelope.parse(raw);requireInternalServiceToken(request,'SOURCE release owner');
  let rawPermit:unknown;try{rawPermit=JSON.parse(process.env.I4_SOURCE_CUTOVER_PERMIT??'null');}catch{throw new ForbiddenException('source_release_permit_required');}
  const permit=SourceReleasePermitSchema.safeParse(rawPermit);
  if(!permit.success||permit.data.expiresAt<=Date.now()||
    request.tenantId!==permit.data.tenantId||request.prepareId!==permit.data.prepareId||request.permitId!==permit.data.permitId)
    throw new ForbiddenException('source_release_permit_required');
  if(request.phase==='status')return {data:await this.runtime.sourceCutoverStatus(request.tenantId,request.prepareId)};
  if(!configuredRuntimeQualified(process.env.I4_CONFIGURED_PATH_QUALIFIED))throw new ForbiddenException('source_release_permit_required');
  return {data:await this.runtime.releaseSourceCutover(request.tenantId,request.prepareId,request.phase)};
 }
}
