import {Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {VisitFollowUpCreateOwner} from './visit-follow-up-create.owner';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
@Controller()
export class VisitFollowUpBindingController{
  constructor(private readonly owner:VisitFollowUpBindingOwner,private readonly createOwner:VisitFollowUpCreateOwner){}
  @MessagePattern({cmd:'alerts.visit-follow-up.binding.choices.v1'})
  choices(@Payload() payload:unknown){return this.owner.choices(payload);}
  @MessagePattern({cmd:'alerts.visit-follow-up.binding.read.v1'})
  read(@Payload() payload:unknown){return this.owner.read(payload);}
  @MessagePattern({cmd:'alerts.visit-follow-up.create.v1'})
  create(@Payload() payload:unknown){return this.createOwner.create(payload);}
}
