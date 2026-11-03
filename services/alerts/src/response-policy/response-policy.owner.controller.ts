import { Controller } from '@nestjs/common';
import { MessagePattern, Payload } from '@nestjs/microservices';
import { ResponsePolicyOwner } from './response-policy.owner';

@Controller()
export class ResponsePolicyOwnerController {
  constructor(private readonly owner: ResponsePolicyOwner) {}

  @MessagePattern({ cmd: 'alerts.response-policy.list.v1' })
  list(@Payload() payload: Parameters<ResponsePolicyOwner['list']>[0]) { return this.owner.list(payload); }

  @MessagePattern({ cmd: 'alerts.response-policy.read.v1' })
  read(@Payload() payload: Parameters<ResponsePolicyOwner['read']>[0]) { return this.owner.read(payload); }

  @MessagePattern({ cmd: 'alerts.response-policy.save.v1' })
  save(@Payload() payload: Parameters<ResponsePolicyOwner['save']>[0]) { return this.owner.save(payload); }

  @MessagePattern({ cmd: 'alerts.response-policy.withdraw.v1' })
  withdraw(@Payload() payload: Parameters<ResponsePolicyOwner['withdraw']>[0]) { return this.owner.withdraw(payload); }

  @MessagePattern({ cmd: 'alerts.response-policy.preview.v1' })
  preview(@Payload() payload: Parameters<ResponsePolicyOwner['preview']>[0]) { return this.owner.preview(payload); }
}
