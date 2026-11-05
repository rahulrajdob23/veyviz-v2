import {BadRequestException,ConflictException,Controller,HttpException,ServiceUnavailableException} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {ZodError} from 'zod';
import {POLICY_ROUTE_COMMANDS} from '@veyviz/contracts/dist/response-policy-route-v1';
import {ResponsePolicyRouteOwner} from './response-policy-route.owner';
@Controller()
export class ResponsePolicyRouteOwnerController{
  constructor(private readonly owner:ResponsePolicyRouteOwner){}
  @MessagePattern({cmd:POLICY_ROUTE_COMMANDS.choices})
  choices(@Payload() payload:Parameters<ResponsePolicyRouteOwner['choices']>[0]){return this.invoke(()=>this.owner.choices(payload));}
  @MessagePattern({cmd:POLICY_ROUTE_COMMANDS.ledgerChoices})
  ledgerChoices(@Payload() payload:Parameters<ResponsePolicyRouteOwner['ledgerChoices']>[0]){return this.invoke(()=>this.owner.ledgerChoices(payload));}
  @MessagePattern({cmd:POLICY_ROUTE_COMMANDS.defaultRecipients})
  defaultRecipients(@Payload() payload:Parameters<ResponsePolicyRouteOwner['defaultRecipients']>[0]){return this.invoke(()=>this.owner.defaultRecipients(payload));}
  @MessagePattern({cmd:POLICY_ROUTE_COMMANDS.save})
  save(@Payload() payload:Parameters<ResponsePolicyRouteOwner['save']>[0]){return this.invoke(()=>this.owner.save(payload));}
  private async invoke<T>(work:()=>Promise<T>){
    try{return await work();}catch(error){
      if(error instanceof HttpException)throw error;
      if(error instanceof ZodError)throw new BadRequestException('Invalid policy notification route');
      if(error instanceof Error&&error.message==='notification_policy_route_conflict')throw new ConflictException('Policy notification route changed');
      if(error instanceof Error&&['notification_policy_route_unavailable','response_policy_unavailable'].includes(error.message))throw new ServiceUnavailableException('Policy notification routes unavailable');
      throw error;
    }
  }
}
