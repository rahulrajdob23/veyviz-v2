import {z} from 'zod';
const ref=z.string().trim().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/),time=z.number().int().nonnegative().safe();
export const POLICY_COVERAGE_OBSERVE_PATH='/internal/policy-coverage/observe' as const;
export const PolicyCoverageObservationRequestSchema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,expectedStreamPolicyVersion:z.number().int().positive().safe()}).strict();
export const PolicyCoverageScopeSchema=z.object({tenantId:ref,registryId:ref,siteId:ref,agentId:ref,cameraId:ref,streamPolicyVersion:z.number().int().positive().safe(),streamPolicyHash:hash,variant:z.literal('sd'),expectedPublishing:z.literal('continuous')}).strict();
export const PolicyCoverageObservationSchema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,state:z.enum(['ready','not_ready','unknown']),
  scope:PolicyCoverageScopeSchema.optional(),reason:z.enum(['current_scope_unavailable','stream_not_continuously_published','revision_changed','control_unavailable']).optional()}).strict().superRefine((v,c)=>{
  if(v.state!=='unknown'&&(!v.scope||v.reason))c.addIssue({code:z.ZodIssueCode.custom,message:'verified_scope_required'});
  if(v.scope&&(v.scope.tenantId!==v.tenantId||v.scope.registryId!==v.registryId))c.addIssue({code:z.ZodIssueCode.custom,message:'scope_mismatch'});
  if(v.state==='unknown'&&!v.reason)c.addIssue({code:z.ZodIssueCode.custom,message:'unknown_reason_required'});
});
export const PolicyCoverageBoundSchema=z.object({lowerAt:time,upperAt:time,errorMs:z.number().int().positive().safe(),bootId:z.string().uuid(),monotonicNs:z.string().regex(/^[0-9]{1,20}$/)}).strict().refine(v=>v.lowerAt<=v.upperAt);
export type PolicyCoverageObservationRequest=z.infer<typeof PolicyCoverageObservationRequestSchema>;
export type PolicyCoverageObservation=z.infer<typeof PolicyCoverageObservationSchema>;
export type PolicyCoverageBound=z.infer<typeof PolicyCoverageBoundSchema>;

export const PolicyCoverageMonitorSchema=z.object({version:z.literal(1),tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),policyHash:hash,
  sourceId:ref,sourceRevision:z.number().int().positive().safe(),sourceName:z.string().min(1).max(120),typeKey:ref,registryId:ref,siteId:ref,monitorRevision:hash}).strict();
export const PolicyCoverageMonitorsResultSchema=z.object({data:z.array(PolicyCoverageMonitorSchema).max(64)}).strict();
export type PolicyCoverageMonitor=z.infer<typeof PolicyCoverageMonitorSchema>;
