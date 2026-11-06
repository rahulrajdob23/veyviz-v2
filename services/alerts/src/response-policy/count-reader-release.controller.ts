import {Controller,ForbiddenException,Inject} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {configuredRuntimeQualified} from '../notification-decisions/configured-runtime-gate';
import {SourceReleasePermitSchema} from '../notification-decisions/source-owner/source-cutover-release.contract';
import {CountReaderCompatibilityOwner} from './count-reader-compatibility.owner';
import {ConfiguredCountReaderReleaseAuthority,CountReaderReleaseRequestSchema,CountReaderCapabilityScopeSchema} from './count-reader-release.authority';

export const D4_COUNT_READER_OWNER='D4_COUNT_READER_OWNER';
const envelope=CountReaderReleaseRequestSchema.innerType().extend({internalToken:z.string().min(1)}).strict();
const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const capabilityRequest=z.object({version:z.literal(1),action:z.literal('capability'),tenantId:ref,permitId:z.string().uuid(),internalToken:z.string().min(1)}).strict();

/** Private release control only; the ordinary user API cannot supply a reader admission. */
@Controller()
export class CountReaderReleaseController{
  constructor(private readonly authority:ConfiguredCountReaderReleaseAuthority,@Inject(D4_COUNT_READER_OWNER) private readonly owner:CountReaderCompatibilityOwner){}
  @MessagePattern({cmd:'alerts.measurement-count.reader-release.v1'})
  async execute(@Payload() raw:unknown){
    if(raw&&typeof raw==='object'&&Reflect.get(raw,'action')==='capability'){
      const request=capabilityRequest.parse(raw);requireInternalServiceToken(request,'Count reader capability probe');
      let permit:unknown,scope:unknown;try{permit=JSON.parse(process.env.I4_SOURCE_CUTOVER_PERMIT??'null');scope=JSON.parse(process.env.D4_COUNT_READER_CAPABILITY_SCOPE??'null');}catch{throw new ForbiddenException('count_reader_capability_unavailable');}
      const p=SourceReleasePermitSchema.safeParse(permit),selected=CountReaderCapabilityScopeSchema.safeParse(scope);
      if(!configuredRuntimeQualified(process.env.I4_CONFIGURED_PATH_QUALIFIED)||!configuredRuntimeQualified(process.env.D4_COUNT_PATH_QUALIFIED)||!p.success||!selected.success||p.data.expiresAt<=Date.now()||p.data.tenantId!==request.tenantId||p.data.permitId!==request.permitId||selected.data.tenantId!==request.tenantId)throw new ForbiddenException('count_reader_capability_unavailable');
      return {data:await this.owner.capability(selected.data,p.data.prepareId)};
    }
    const {internalToken,...request}=envelope.parse(raw),selected=this.authority.selected({request,internalToken});
    return {data:request.action==='admit'?await this.owner.admit(selected.input,selected.context):await this.owner.revoke(selected.input,selected.context)};
  }
}
