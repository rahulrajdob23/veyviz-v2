import {Controller} from '@nestjs/common';
import {InjectConnection} from '@nestjs/mongoose';
import {MessagePattern,Payload} from '@nestjs/microservices';
import type {Connection} from 'mongoose';
import {z} from 'zod';
import {POLICY_COVERAGE_IMMUTABLE_READ,POLICY_COVERAGE_TRANSITION_READ,PolicyCoverageImmutableResultSchema,PolicyCoverageTransitionResultSchema} from '@veyviz/contracts/dist/policy-coverage-immutable-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {PolicyCoverageImmutableReader} from './policy-coverage-immutable-reader';
@Controller()
export class PolicyCoverageImmutableController{
 constructor(@InjectConnection() private readonly connection:Connection){}
 @MessagePattern({cmd:POLICY_COVERAGE_IMMUTABLE_READ})
 async read(@Payload() payload:unknown){const envelope=z.object({internalToken:z.string().optional()}).passthrough().parse(payload);
  requireInternalServiceToken(envelope,'analytics immutable coverage interval');const {internalToken:_token,...body}=envelope;
  return PolicyCoverageImmutableResultSchema.parse({data:await new PolicyCoverageImmutableReader(this.connection).read(body)});
 }
 @MessagePattern({cmd:POLICY_COVERAGE_TRANSITION_READ})
 async transition(@Payload() payload:unknown){const envelope=z.object({internalToken:z.string().optional()}).passthrough().parse(payload);
  requireInternalServiceToken(envelope,'analytics immutable coverage transition');const {internalToken:_token,...body}=envelope;
  return PolicyCoverageTransitionResultSchema.parse({data:await new PolicyCoverageImmutableReader(this.connection).transition(body)});
 }
}
