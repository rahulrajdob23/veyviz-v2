import {z} from 'zod';
import {ref,location} from './response-policy-v1';
export const POLICY_SOURCE_APPROVAL_COMMANDS={save:'alerts.response-policy.source-approval.save.v1',choices:'alerts.response-policy.source-approval.choices.v1'} as const;
const ids=z.array(ref).min(1).max(64).refine(value=>new Set(value).size===value.length);
export const PolicySourceDefinitionSchema=z.object({name:z.string().trim().min(1).max(120),enabled:z.boolean(),siteId:ref,registryIds:ids,location,
  kind:z.enum(['legacy_alert','coverage_observation','watchlist_match','task_state','visit_state']),typeKey:ref,
  domainClass:z.enum(['security','health','operational']),maintenance:z.enum(['none','suppress','unknown'])}).strict().superRefine((value,ctx)=>{
    if(value.kind==='coverage_observation'&&value.domainClass!=='health')ctx.addIssue({code:'custom',message:'Coverage observations belong to health'});
    if(value.location.siteId!==value.siteId)ctx.addIssue({code:'custom',message:'Source location must belong to its site'});
  });
export const PolicySourceSaveRequestSchema=z.object({approvalId:ref,expectedRevision:z.number().int().nonnegative().safe(),commandId:ref,definition:PolicySourceDefinitionSchema}).strict();
export const PolicySourceChoicesRequestSchema=z.object({registryId:ref}).strict();
export const PolicySourceApprovalSchema=z.object({version:z.literal(1),tenantId:ref,approvalId:ref,revision:z.number().int().positive().safe(),sourceId:ref,
  definition:PolicySourceDefinitionSchema,scopeHash:z.string().regex(/^[a-f0-9]{64}$/),typeHash:z.string().regex(/^[a-f0-9]{64}$/),
  approvedBy:ref,approvedAt:z.number().int().nonnegative().safe()}).strict();
export type PolicySourceApproval=z.infer<typeof PolicySourceApprovalSchema>;

export const PolicySourceManageRequestSchema=z.object({registryId:ref,registryIds:ids.optional()}).strict().refine(value=>!value.registryIds||value.registryIds.includes(value.registryId));
export const PolicySourceManageResultSchema=z.object({data:z.object({approvals:z.array(PolicySourceApprovalSchema).max(100),types:z.array(z.object({key:ref,label:z.string().trim().min(1).max(120)}).strict()).max(1000),providerAvailable:z.boolean()}).strict()}).strict();
