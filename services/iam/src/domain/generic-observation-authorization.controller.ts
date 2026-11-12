import {BadRequestException,Controller} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {verifyArmWithDeviceOwner} from '../clients/generic-observation-arm-verifier.client';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationGrantReadSchema,GenericObservationGrantReadResultSchema,GenericObservationGrantArmSchema,GenericObservationCurrentIamArmReadSchema,GenericObservationCurrentIamArmResultSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {requireInternalServiceToken} from '../internal-auth';
import {IamService} from './iam.service';
import {GenericObservationAuthorizationFence} from './generic-observation-authorization-fence.service';
@Controller()
export class GenericObservationAuthorizationController {
 constructor(private readonly owner:GenericObservationAuthorizationFence,private readonly iam:IamService){}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.armIam})
 async arm(@Payload() raw:unknown){if(process.env.GENERIC_OBSERVATION_ARM_ENABLED?.trim().toLowerCase()!=='true')throw new BadRequestException('Observation arm unavailable');const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);if(!carrier.success)throw new BadRequestException('Invalid authority carrier');requireInternalServiceToken(carrier.data);const {internalToken:_token,...body}=carrier.data;const {signed,...scope}=body;const input=GenericObservationGrantArmSchema.parse(scope);const proof=await verifyArmWithDeviceOwner(signed);if(proof.tenantId!==input.tenantId||proof.clientId!==input.clientId||proof.registryId!==input.registryId||proof.requestId!==input.requestId)throw new BadRequestException('Observation scope mismatch');
  return this.owner.arm(input.tenantId,input.registryId,input.clientId,input.requestId,async()=>{const fresh=await verifyArmWithDeviceOwner(signed);if(fresh.payloadHash!==proof.payloadHash)return false;const current=await this.iam.resolvePrincipalPermissions(input.tenantId,input.clientId,'client',{cameraId:input.registryId});return current.data.includes('alerts.ingest.write');},proof.payloadHash);
 }
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.readCurrentIamArm})
 async readCurrentArm(@Payload() raw:unknown){const carrier=z.object({internalToken:z.string()}).passthrough().parse(raw);requireInternalServiceToken(carrier);const {internalToken:_token,...body}=carrier;const input=GenericObservationCurrentIamArmReadSchema.parse(body);return GenericObservationCurrentIamArmResultSchema.parse(await this.owner.readCurrentArm(input));}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.readIam})
 async read(@Payload() raw:unknown){const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);if(!carrier.success)throw new BadRequestException('Invalid authority carrier');requireInternalServiceToken(carrier.data);const {internalToken:_token,...body}=carrier.data;const input=GenericObservationGrantReadSchema.parse(body);const command=await this.owner.readCommand(input.commandId);const blocks=command.blocks.filter(block=>block.tenantId===input.tenantId);if(blocks.length===0)throw new BadRequestException('Unknown observation authority command');return GenericObservationGrantReadResultSchema.parse({version:1,commandId:input.commandId,phase:command.phase,blocks,confirmations:(command.confirmations??[]).filter(value=>value.tenantId===input.tenantId)});}
}
