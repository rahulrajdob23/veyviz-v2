import {Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {ResponsePolicySourceOwner} from './response-policy-source.owner';
@Controller()
export class ResponsePolicySourceOwnerController {
  constructor(private readonly owner:ResponsePolicySourceOwner){}
  @MessagePattern({cmd:'alerts.response-policy.source-monitor.current.v1'})
  monitors(@Payload() payload:Parameters<ResponsePolicySourceOwner['monitors']>[0]){return this.owner.monitors(payload);}
  @MessagePattern({cmd:'alerts.response-policy.source-approval.save.v1'})
  save(@Payload() payload:Parameters<ResponsePolicySourceOwner['save']>[0]){return this.owner.save(payload);}
  @MessagePattern({cmd:'alerts.response-policy.source-approval.manage.v1'})
  manage(@Payload() payload:Parameters<ResponsePolicySourceOwner['manage']>[0]){return this.owner.manage(payload);}
  @MessagePattern({cmd:'alerts.response-policy.source-approval.choices.v1'})
  choices(@Payload() payload:Parameters<ResponsePolicySourceOwner['choices']>[0]){return this.owner.choices(payload);}
}
