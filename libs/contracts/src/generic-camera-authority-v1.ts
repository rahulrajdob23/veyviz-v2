import { z } from 'zod';

const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const generation=z.number().int().nonnegative().safe();
export const GENERIC_CAMERA_AUTHORITY_MAX_MEMBERS=5000;
export const GENERIC_CAMERA_AUTHORITY_MAX_BYTES=2*1024*1024;
export const GENERIC_CAMERA_AUTHORITY_COMMANDS={
  block:'alerts.generic-camera-authority.block.v1',
  confirm:'alerts.generic-camera-authority.confirm.v1',
  read:'topology.generic-camera-authority.read.v1',
  purgeState:'alerts.generic-camera-authority.purge-state.v1',
  enroll:'topology.generic-camera-authority.enroll.v1',
} as const;

export const GenericCameraCanonicalScopeV1Schema=z.object({tenantId:ref,registryId:ref,siteId:ref,
  cameraId:ref.optional(),agentId:ref.optional(),zoneId:ref.optional(),floorId:ref.optional()}).strict();
export type GenericCameraCanonicalScopeV1=z.infer<typeof GenericCameraCanonicalScopeV1Schema>;

const member=z.object({registryId:ref,generation:generation.positive()}).strict();
const identity={version:z.literal(1),tenantId:ref,commandId:ref,requestHash:hash,cohortDigest:hash};
const ordered=(members:Array<{registryId:string}>)=>members.every((m,i)=>i===0||members[i-1].registryId<m.registryId);
const bounded=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value)).byteLength<=GENERIC_CAMERA_AUTHORITY_MAX_BYTES;
export const GenericCameraAuthorityBlockV1Schema=z.object({...identity,
  members:z.array(member).max(GENERIC_CAMERA_AUTHORITY_MAX_MEMBERS)}).strict()
  .refine(value=>ordered(value.members),'Members must be unique and sorted by canonical registry ID')
  .refine(bounded,'Camera authority message exceeds its byte bound');
export type GenericCameraAuthorityBlockV1=z.infer<typeof GenericCameraAuthorityBlockV1Schema>;

const confirmationMember=member.extend({canonicalScope:GenericCameraCanonicalScopeV1Schema.nullable(),
  semanticHash:hash,enabled:z.boolean()}).strict();
export const GenericCameraAuthorityConfirmV1Schema=z.object({...identity,outcome:z.enum(['applied','cancelled']),
  members:z.array(confirmationMember).max(GENERIC_CAMERA_AUTHORITY_MAX_MEMBERS)}).strict()
  .refine(value=>ordered(value.members),'Members must be unique and sorted by canonical registry ID')
  .refine(value=>value.members.every(m=>(!m.enabled||m.canonicalScope!==null)&&(!m.canonicalScope||
    m.canonicalScope.tenantId===value.tenantId&&m.canonicalScope.registryId===m.registryId)),'Canonical scope mismatch')
  .refine(bounded,'Camera authority message exceeds its byte bound');
export type GenericCameraAuthorityConfirmV1=z.infer<typeof GenericCameraAuthorityConfirmV1Schema>;

export const GenericCameraAuthorityAckV1Schema=z.object({...identity,
  members:z.array(z.object({registryId:ref,requestedGeneration:generation.positive(),generation:generation.positive(),
    state:z.enum(['blocked','confirmed']),result:z.enum(['accepted','duplicate','stale'])}).strict())
    .max(GENERIC_CAMERA_AUTHORITY_MAX_MEMBERS)}).strict()
  .refine(value=>ordered(value.members),'Acknowledgements must be unique and sorted')
  .refine(value=>value.members.every(m=>m.result==='stale'?m.generation>m.requestedGeneration:m.generation===m.requestedGeneration),
    'Acknowledgement generation mismatch').refine(bounded,'Camera authority acknowledgement exceeds its byte bound');
export type GenericCameraAuthorityAckV1=z.infer<typeof GenericCameraAuthorityAckV1Schema>;

export const GenericCameraAuthorityReadV1Schema=z.object({version:z.literal(1),tenantId:ref,commandId:ref}).strict();
export const GenericCameraAuthorityPurgeStateRequestV1Schema=z.object({version:z.literal(1),tenantId:ref}).strict();
export const GenericCameraAuthorityPurgeStateV1Schema=z.object({version:z.literal(1),tenantId:ref,generation,
  purgedAt:z.number().int().nonnegative().safe().nullable()}).strict();
export const GenericCameraAuthorityEnrollV1Schema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,
  actorType:z.literal('user'),actorId:ref,permissionId:z.literal('alerts.response_policies.configure'),
  allowedCameraIds:z.array(ref).min(1).max(1000)}).strict()
  .refine(value=>new Set(value.allowedCameraIds).size===value.allowedCameraIds.length&&value.allowedCameraIds.includes(value.registryId),
    'Enrollment must belong to the authenticated policy configuration scope').refine(bounded,'Enrollment carrier exceeds its byte bound');
export type GenericCameraAuthorityEnrollV1=z.infer<typeof GenericCameraAuthorityEnrollV1Schema>;
export const GenericCameraAuthorityReadResultV1Schema=z.object({block:GenericCameraAuthorityBlockV1Schema,
  confirmation:GenericCameraAuthorityConfirmV1Schema.nullable()}).strict()
  .refine(({block,confirmation})=>!confirmation||(confirmation.tenantId===block.tenantId&&confirmation.commandId===block.commandId&&
    confirmation.requestHash===block.requestHash&&confirmation.cohortDigest===block.cohortDigest&&
    confirmation.members.length===block.members.length&&confirmation.members.every((m,i)=>m.registryId===block.members[i].registryId&&m.generation===block.members[i].generation)),
    'Committed confirmation differs from its reserved cohort').refine(bounded,'Camera authority read exceeds its byte bound');

/** Hash this with the existing sorted SHA-256 owner helper; disabled absence has no invented location. */
export function genericCameraSemanticState(tenantId:string,registryId:string,scope:GenericCameraCanonicalScopeV1|null,enabled:boolean){
  ref.parse(tenantId);ref.parse(registryId);
  const parsed=scope===null?null:GenericCameraCanonicalScopeV1Schema.parse(scope);
  if(enabled&&!parsed||parsed&&(parsed.tenantId!==tenantId||parsed.registryId!==registryId))throw new Error('generic_camera_scope_mismatch');
  return {tenantId,registryId,...parsed,enabled};
}
