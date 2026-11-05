import {Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {HealthCoverageEvidenceOwner} from './health-coverage-evidence.owner';
@Controller()
export class HealthCoverageEvidenceController{
 constructor(private readonly owner:HealthCoverageEvidenceOwner){}
 @MessagePattern({cmd:'alerts.health.coverage.evidence.accept.v1'})
 async accept(@Payload() payload:unknown){const envelope=z.object({internalToken:z.string().optional()}).passthrough().parse(payload);
  requireInternalServiceToken(envelope,'alerts health coverage evidence');const {internalToken:_token,...body}=envelope;return {data:await this.owner.accept(body)};
 }
}
