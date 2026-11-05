import {Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {HealthCoverageCreateOwner} from './health-coverage-create.owner';
@Controller()
export class HealthCoverageCreateController{
 constructor(private readonly owner:HealthCoverageCreateOwner){}
 @MessagePattern({cmd:'alerts.health.coverage.create.v1'})
 async create(@Payload() payload:unknown){const envelope=z.object({internalToken:z.string().optional()}).passthrough().parse(payload);
  requireInternalServiceToken(envelope,'alerts health coverage create');const {internalToken:_token,...body}=envelope;return this.owner.create(body);
 }
}
