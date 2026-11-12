import {z} from 'zod';
import {ref} from './response-policy-v1';
const hash=z.string().regex(/^[a-f0-9]{64}$/),generation=z.number().int().positive().safe();
const base={version:z.literal(1),tenantId:ref,registryId:ref,clientId:ref,issuer:z.enum(['iam','device_identity']),generation,commandId:ref,requestHash:hash};
/** Transport validation only; caller must independently verify committed issuing-owner command. */
export const GenericObservationGrantBlockSchema=z.object(base).strict();
export const GenericObservationGrantConfirmSchema=z.object({...base,enabled:z.boolean(),authorityHash:hash,outcome:z.enum(['applied','cancelled'])}).strict();
export const GenericObservationGrantAckSchema=z.object({...base,state:z.enum(['blocked','confirmed']),currentGeneration:generation,result:z.enum(['accepted','duplicate','stale'])}).strict();
export type GenericObservationGrantBlock=z.infer<typeof GenericObservationGrantBlockSchema>;
export type GenericObservationGrantConfirm=z.infer<typeof GenericObservationGrantConfirmSchema>;
export const GENERIC_OBSERVATION_GRANT_COMMANDS={block:'alerts.generic-observation-grant.block.v1',confirm:'alerts.generic-observation-grant.confirm.v1',armIam:'iam.generic-observation-grant.arm.v1',armDevice:'device-identity.generic-observation-grant.arm.v1',readIam:'iam.generic-observation-grant.read.v1',readDevice:'device-identity.generic-observation-grant.read.v1',readPublicCa:'device-identity.generic-observation-public-ca.read.v1',verifyArm:'device-identity.generic-observation-arm.verify.v1',readCurrentIamArm:'iam.generic-observation-arm.current.v1'} as const;
export const GenericObservationGrantReadSchema=z.object({version:z.literal(1),commandId:ref,tenantId:ref}).strict();
export const GenericObservationGrantReadResultSchema=z.object({version:z.literal(1),commandId:ref,phase:z.enum(['reserved','blocked','applied','cancelled']),blocks:z.array(GenericObservationGrantBlockSchema).max(5000),confirmations:z.array(GenericObservationGrantConfirmSchema).max(5000)}).strict();

export const GenericObservationDeviceGrantReadSchema=GenericObservationGrantReadSchema.extend({clientId:ref}).strict();

export const GenericObservationGrantArmSchema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,clientId:ref,requestId:ref}).strict();

export const GenericObservationPublicCaReadSchema=z.object({version:z.literal(1),tenantId:ref}).strict();
export const GenericObservationPublicCaResultSchema=z.object({version:z.literal(1),tenantId:ref,purpose:z.literal('service_client'),issuer:ref,revision:hash,caCertificatePem:z.string().min(1).max(16384),caCertificateFingerprint:hash}).strict().refine(value=>value.revision===value.caCertificateFingerprint);
export const GenericObservationArmVerificationResultSchema=z.object({version:z.literal(1),tenantId:ref,clientId:ref,registryId:ref,requestId:ref,payloadHash:hash}).strict();

/** IAM owner snapshot; it is not a cross-service lease. */
export const GenericObservationCurrentIamArmReadSchema=GenericObservationGrantArmSchema.extend({payloadHash:hash}).strict();
export const GenericObservationCurrentIamArmResultSchema=GenericObservationCurrentIamArmReadSchema.extend({generation,commandId:ref,requestHash:hash}).strict();
