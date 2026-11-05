import {z} from 'zod';
import {ref} from './response-policy-v1';

const positive=z.number().int().positive().safe(),hash=z.string().regex(/^[a-f0-9]{64}$/);
export const POLICY_LOCATION_COMMANDS={save:'topology.policy-location.save.v1',read:'topology.policy-location.read.v1',current:'topology.policy-location.current.v1',verify:'topology.policy-location.verify-published-membership.v1'} as const;
export const PolicyLocationMemberV1Schema=z.object({registryId:ref,geometryId:ref,geometryRevisionId:ref,
  geometryHash:z.string().min(1).max(200),calibrationVersion:positive}).strict();
const members=z.array(PolicyLocationMemberV1Schema).min(1).max(64).refine(values=>
  new Set(values.map(value=>JSON.stringify([value.registryId,value.geometryId]))).size===values.length,'duplicate location member');
export const PolicyLocationDefinitionV1Schema=z.object({locationId:ref,siteId:ref,name:z.string().trim().min(1).max(120),enabled:z.boolean(),members}).strict();
export const PolicyLocationV1Schema=PolicyLocationDefinitionV1Schema.extend({version:z.literal(1),tenantId:ref,revision:positive,
  revisionId:ref,payloadHash:hash,createdBy:ref,createdAt:z.string().datetime({offset:true})}).strict();
export type PolicyLocationV1=z.infer<typeof PolicyLocationV1Schema>;
export const PolicyLocationSaveV1Schema=z.object({definition:PolicyLocationDefinitionV1Schema,
  expectedRevision:z.number().int().nonnegative().safe(),commandId:ref}).strict();
export const PolicyLocationReadV1Schema=z.object({locationId:ref}).strict();
export const PolicyLocationCurrentV1Schema=PolicyLocationReadV1Schema.extend({revisionId:ref}).strict();
const context=z.object({tenantId:ref,actorId:ref,actorType:z.literal('user'),permissionId:z.enum(['alerts.response_policies.read','alerts.response_policies.configure']),
  allowedCameraIds:z.array(ref).max(500).refine(values=>new Set(values).size===values.length),internalToken:z.string().optional()});
export const PolicyLocationSaveRequestV1Schema=context.extend({body:PolicyLocationSaveV1Schema}).strict();
export const PolicyLocationReadRequestV1Schema=context.merge(PolicyLocationReadV1Schema).strict();
export const PolicyLocationCurrentRequestV1Schema=context.merge(PolicyLocationCurrentV1Schema).strict();
export const PolicyLocationReadResultV1Schema=z.object({data:PolicyLocationV1Schema}).strict();
export const PolicyLocationCurrentResultV1Schema=z.object({data:z.object({location:PolicyLocationV1Schema,
  quality:z.literal('current_at_owner_snapshot')}).strict()}).strict();
/** Publication authorization remains with the caller's actual policy owner, never this purpose label. */
export const PolicyLocationMembershipRequestV1Schema=z.object({purpose:z.literal('published_policy_membership'),tenantId:ref,locationId:ref,siteId:ref,revisionId:ref,
  policyId:ref,policyRevision:positive,policyHash:hash,members,internalToken:z.string().optional()}).strict();
export const PolicyLocationMembershipResultV1Schema=z.object({data:z.object({version:z.literal(1),tenantId:ref,locationId:ref,revisionId:ref,
  policyId:ref,policyRevision:positive,policyHash:hash,membersDigest:hash,proofHash:hash,quality:z.literal('current_at_owner_snapshot')}).strict()}).strict();
/** A named location is an explicit owner membership, never a camera label or a physical floor. */
export function policyLocationContains(location:PolicyLocationV1,source:{tenantId:string;siteId:string;registryId:string;geometryId:string;geometryRevisionId:string;geometryHash:string;calibrationVersion:number}){
  return location.enabled&&location.tenantId===source.tenantId&&location.siteId===source.siteId&&location.members.some(member=>
    member.registryId===source.registryId&&member.geometryId===source.geometryId&&member.geometryRevisionId===source.geometryRevisionId&&
    member.geometryHash===source.geometryHash&&member.calibrationVersion===source.calibrationVersion);
}
export function policyLocationFactLocation(location:PolicyLocationV1,expected:{kind:string;id:string;siteId:string;revision:string},source:Parameters<typeof policyLocationContains>[1]){
  return expected.kind==='named_location'&&expected.id===location.locationId&&expected.siteId===location.siteId&&expected.revision===location.revisionId&&policyLocationContains(location,source)
    ? {kind:'named_location' as const,id:location.locationId,siteId:location.siteId,revision:location.revisionId}:null;
}
