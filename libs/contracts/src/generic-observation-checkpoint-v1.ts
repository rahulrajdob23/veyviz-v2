import {z} from 'zod';
import {ref} from './response-policy-v1';
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const ms=z.number().int().nonnegative().safe().max(8_640_000_000_000_000);
const seq=z.number().int().positive().safe();
/** Observations are producer assertions; this schema alone never certifies coverage. */
export const GenericObservationDispositionSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('event'),sequence:seq,eventId:ref,inputHash:hash}).strict(),
  z.object({kind:z.literal('observed_no_match'),sequence:seq}).strict(),
]);
export const GenericObservationCheckpointBodySchema=z.object({version:z.literal(1),checkpointId:ref,registryId:ref,
  sourceId:ref,sourceRevision:hash,capabilityId:ref,capabilityRevision:ref,correlationDomain:ref,epoch:ref,
  previousCheckpointHash:hash,firstSequence:seq,lastSequence:seq,lowerAt:ms,upperAt:ms,watermark:ms,
  lowerInclusive:z.boolean(),upperInclusive:z.boolean(),clockErrorMs:ms,dispositions:z.array(GenericObservationDispositionSchema).min(1).max(128),
}).strict().superRefine((v,ctx)=>{
  if(v.firstSequence>v.lastSequence||v.lastSequence-v.firstSequence+1!==v.dispositions.length||
    v.dispositions.some((item,index)=>item.sequence!==v.firstSequence+index))ctx.addIssue({code:z.ZodIssueCode.custom,message:'contiguous sequence required'});
  if(v.lowerAt>v.upperAt||v.watermark<v.upperAt)ctx.addIssue({code:z.ZodIssueCode.custom,message:'closed interval and watermark required'});
  const ids=v.dispositions.flatMap(item=>item.kind==='event'?[item.eventId]:[]);
  if(new Set(ids).size!==ids.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:'unique event identity required'});
});
export type GenericObservationCheckpointBody=z.infer<typeof GenericObservationCheckpointBodySchema>;

export const GENERIC_OBSERVATION_COMMANDS={ingest:'alerts.generic-observation.ingest.v1'} as const;
export const GenericObservationEpochIdentitySchema=z.object({registryId:ref,sourceId:ref,sourceRevision:hash,capabilityId:ref,capabilityRevision:ref,correlationDomain:z.literal('camera'),epoch:ref}).strict();
export const GenericObservationRequestSchema=z.discriminatedUnion('kind',[z.object({kind:z.literal('arm'),requestId:ref,registryId:ref,sourceId:ref}).strict(),z.object({kind:z.literal('resume'),epoch:GenericObservationEpochIdentitySchema}).strict(),z.object({kind:z.literal('close'),epoch:GenericObservationEpochIdentitySchema}).strict(),z.object({kind:z.literal('checkpoint'),checkpoint:GenericObservationCheckpointBodySchema}).strict()]);
export type GenericObservationRequest=z.infer<typeof GenericObservationRequestSchema>;

/** A simulated producer proves possession, not physical observation or coverage truth. */
export const GenericObservationSignedRequestSchema=z.object({version:z.literal(1),audience:z.literal('alerts.generic-observation.v1'),tenantId:ref,clientId:ref,registryId:ref,requestId:ref,issuedAt:ms,expiresAt:ms,
 body:GenericObservationRequestSchema,certificateFingerprint:hash,certificatePem:z.string().min(1).max(8192),signature:z.string().min(1).max(1024).regex(/^[A-Za-z0-9+/]+={0,2}$/)}).strict().superRefine((value,ctx)=>{
 const camera=value.body.kind==='arm'?value.body.registryId:value.body.kind==='checkpoint'?value.body.checkpoint.registryId:value.body.epoch.registryId;
 if(camera!==value.registryId||value.issuedAt>=value.expiresAt||value.body.kind==='arm'&&value.body.requestId!==value.requestId)ctx.addIssue({code:'custom',message:'observation signed scope differs'});
});
export type GenericObservationSignedRequest=z.infer<typeof GenericObservationSignedRequestSchema>;