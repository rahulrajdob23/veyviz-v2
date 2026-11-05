import {Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {HealthCoverageLifecycleOwner} from './health-coverage-lifecycle.owner';
@Controller()
export class HealthCoverageLifecycleController{
 constructor(private readonly owner:HealthCoverageLifecycleOwner){}
 @MessagePattern({cmd:'alerts.health.coverage.transition.accept.v1'})
 async accept(@Payload() payload:unknown){const envelope=z.object({internalToken:z.string().optional()}).passthrough().parse(payload);
  requireInternalServiceToken(envelope,'alerts health coverage transition');const {internalToken:_token,...body}=envelope;
  return {data:await this.owner.accept(body)};
 }
}
