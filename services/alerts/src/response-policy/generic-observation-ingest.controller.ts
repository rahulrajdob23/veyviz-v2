import {ruleEpisodeHash} from '../dto/rule-episode.dto';
import {GenericObservationSignatureOwner} from './generic-observation-signature.owner';
import {BadRequestException,Controller,ForbiddenException,Optional} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {GENERIC_OBSERVATION_COMMANDS,GenericObservationSignedRequestSchema} from '@veyviz/contracts/dist/generic-observation-checkpoint-v1';
import {requireInternalServiceToken} from '../domains/internal-auth';
import {GenericObservationReceiver} from './generic-observation-receiver';
import {ref} from './response-policy.contract';
const envelope=z.object({version:z.literal(1),tenantId:ref,internalToken:z.string(),principalId:ref,signed:GenericObservationSignedRequestSchema}).strict();
@Controller()
export class GenericObservationIngestController {
 constructor(@Optional() private readonly receiver?:GenericObservationReceiver,@Optional() private readonly signature?:GenericObservationSignatureOwner){}
 @MessagePattern({cmd:GENERIC_OBSERVATION_COMMANDS.ingest})
 async ingest(@Payload() raw:unknown){const parsed=envelope.safeParse(raw);if(!parsed.success)throw new BadRequestException('Invalid observation input');const input=parsed.data;requireInternalServiceToken(input,'alerts observation ingest');
  if(!this.receiver||!this.signature)throw new ForbiddenException('generic_observation_admission_unavailable');const candidate=input.signed;if(candidate.tenantId!==input.tenantId||candidate.clientId!==input.principalId)throw new ForbiddenException('generic_observation_admission_unavailable');
  const identity={tenantId:candidate.tenantId,principalId:candidate.clientId},{certificatePem:_certificate,signature:_signature,...signedPayload}=candidate,payloadHash=ruleEpisodeHash(signedPayload),receiver=this.receiver;
  const retained=await receiver.readCompleted(identity,candidate.requestId,payloadHash),signed=await this.signature.verify(candidate,Date.now(),retained?'historical':'current');if(retained)return retained.outcome;
  return receiver.executeSigned(identity,signed.requestId,payloadHash,async()=>{switch(signed.body.kind){case 'arm':return receiver.arm(identity,signed.body,signed);case 'resume':await receiver.resume(identity,signed.body.epoch);return {status:'active'};case 'close':await receiver.close(identity,signed.body.epoch);return {status:'closed'};case 'checkpoint':{const result=await receiver.checkpoint(identity,signed.body.checkpoint);if(!result||typeof result.digest!=='string')throw new Error('generic_observation_request_unavailable');return {status:'accepted',digest:result.digest};}}});
 }
}
