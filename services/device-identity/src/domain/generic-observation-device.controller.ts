import {BadRequestException,Controller,Optional} from '@nestjs/common';
import {MessagePattern,Payload} from '@nestjs/microservices';
import {z} from 'zod';
import {verifyObservationArm} from './generic-observation-arm-verifier';
import {GenericObservationIamArmClient} from './generic-observation-iam-arm.client';
import {GENERIC_OBSERVATION_GRANT_COMMANDS,GenericObservationDeviceGrantReadSchema,GenericObservationGrantReadResultSchema,GenericObservationGrantArmSchema,GenericObservationPublicCaReadSchema,GenericObservationPublicCaResultSchema,GenericObservationArmVerificationResultSchema} from '@veyviz/contracts/dist/generic-observation-grant-v1';
import {requireDeviceIdentityInternalToken} from '../auth/internal-auth';
import {CertificateAuthorityService} from './certificate-authority.service';
import {DeviceIdentityStore} from '../persistence/device-identity.store';
import {GenericObservationDeviceFence} from './generic-observation-device-fence.service';
@Controller()
export class GenericObservationDeviceController {
 constructor(private readonly owner:GenericObservationDeviceFence,private readonly store:DeviceIdentityStore,private readonly ca:CertificateAuthorityService,@Optional() private readonly iam?:GenericObservationIamArmClient){}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.armDevice})
 async arm(@Payload() raw:unknown){if(process.env.GENERIC_OBSERVATION_ARM_ENABLED?.trim().toLowerCase()!=='true')throw new BadRequestException('Observation arm unavailable');const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);if(!carrier.success)throw new BadRequestException('Invalid device authority carrier');requireDeviceIdentityInternalToken(carrier.data);const {internalToken:_token,...body}=carrier.data;const {signed,...scope}=body;const input=GenericObservationGrantArmSchema.parse(scope);const proof=await verifyObservationArm(this.store,this.ca,signed);if(proof.tenantId!==input.tenantId||proof.clientId!==input.clientId||proof.registryId!==input.registryId||proof.requestId!==input.requestId)throw new BadRequestException('Observation scope mismatch');const iamInput={...input,payloadHash:proof.payloadHash};const iamClient=this.iam;if(!iamClient)throw new BadRequestException('Observation IAM authority unavailable');const iam=await iamClient.readCurrentIamArm(iamInput);
  return this.owner.arm(input.tenantId,input.clientId,input.registryId,input.requestId,async()=>{const fresh=await verifyObservationArm(this.store,this.ca,signed),currentIam=await iamClient.readCurrentIamArm(iamInput);if(fresh.payloadHash!==proof.payloadHash||currentIam.generation!==iam.generation||currentIam.commandId!==iam.commandId||currentIam.requestHash!==iam.requestHash)return false;const current=await this.store.requireServiceClient(input.tenantId,input.clientId),certificate=await this.store.getActiveCertificate(input.tenantId,'service_client',input.clientId);return current.tenantId===input.tenantId&&current.clientId===input.clientId&&current.adminStatus==='active'&&!!certificate;},proof.payloadHash);
 }
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.verifyArm})
 async verifyArm(@Payload() raw:unknown){const carrier=z.object({internalToken:z.string(),signed:z.unknown()}).strict().parse(raw);requireDeviceIdentityInternalToken(carrier);return GenericObservationArmVerificationResultSchema.parse(await verifyObservationArm(this.store,this.ca,carrier.signed));}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.readPublicCa})
 async publicCa(@Payload() raw:unknown){const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);if(!carrier.success)throw new BadRequestException('Invalid public CA carrier');requireDeviceIdentityInternalToken(carrier.data);const {internalToken:_token,...body}=carrier.data;const input=GenericObservationPublicCaReadSchema.parse(body);return GenericObservationPublicCaResultSchema.parse(await this.ca.existingPublicBundle(input.tenantId,'service_client'));}
 @MessagePattern({cmd:GENERIC_OBSERVATION_GRANT_COMMANDS.readDevice})
 async read(@Payload() raw:unknown){const carrier=z.object({internalToken:z.string()}).passthrough().safeParse(raw);if(!carrier.success)throw new BadRequestException('Invalid device authority carrier');requireDeviceIdentityInternalToken(carrier.data);const {internalToken:_token,...body}=carrier.data;const input=GenericObservationDeviceGrantReadSchema.parse(body);const command=await this.owner.readCommand(input.tenantId,input.clientId,input.commandId);return GenericObservationGrantReadResultSchema.parse({version:1,commandId:input.commandId,phase:command.phase,blocks:command.blocks,confirmations:command.confirmations});}
}
