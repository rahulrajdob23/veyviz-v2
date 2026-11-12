import {z} from 'zod';
import {ref} from './response-policy-v1';

const time=z.number().int().nonnegative().safe();
export const ResponsePolicySeveritySchema=z.enum(['low','medium','high','critical']);
export const ResponsePolicyResultFactV1Schema=z.object({
  id:ref,incidentId:ref,eventId:ref,registryId:ref,eventName:z.string().min(1).max(200),
  sourceAt:time,confirmedAt:time,receivedAt:time.optional(),originalSeverity:ResponsePolicySeveritySchema,
  sourceTimeAssurance:z.enum(['producer_reported_unverified','producer_reported_bounded']).optional(),
  value:z.number().finite().optional(),unit:z.string().max(80).optional(),locationName:z.string().max(200).optional(),
}).strict().refine(fact=>fact.confirmedAt>=fact.sourceAt,'confirmation precedes source');
export const ResponsePolicyResultV1Schema=z.object({
  version:z.literal(1),decisionId:ref,tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),
  caseId:ref,stageId:ref,state:z.enum(['active','resolved','withdrawn']),severity:ResponsePolicySeveritySchema,
  occurredAt:time,occurredAtAuthority:z.literal('owner_decision').optional(),coverageOrigin:z.literal('simulated').optional(),policyName:z.string().min(1).max(120),staffInstruction:z.string().max(2000).optional(),
  explanation:z.string().min(1).max(4000),registryIds:z.array(ref).min(1).max(64),incidentIds:z.array(ref).min(1).max(64),
  facts:z.array(ResponsePolicyResultFactV1Schema).min(1).max(64),
  notification:z.object({occasion:z.enum(['initial','escalation','reminder','resolution']),
    status:z.enum(['pending','sent','failed','suppressed','unknown'])}).strict().optional(),
  task:z.object({id:ref,state:ref,assigneeId:ref.optional(),nextAction:z.string().max(500).optional(),dueAt:time.optional()}).strict().optional(),
}).strict().superRefine((value,ctx)=>{
  if(new Set(value.registryIds).size!==value.registryIds.length||new Set(value.incidentIds).size!==value.incidentIds.length||
    new Set(value.facts.map(fact=>fact.id)).size!==value.facts.length||value.facts.some(fact=>
      !value.registryIds.includes(fact.registryId)||!value.incidentIds.includes(fact.incidentId)))
    ctx.addIssue({code:'custom',message:'inconsistent committed response scope'});
});
export type ResponsePolicyResultV1=z.infer<typeof ResponsePolicyResultV1Schema>;
export type ResponsePolicyResultFactV1=z.infer<typeof ResponsePolicyResultFactV1Schema>;

export const RESPONSE_POLICY_CHANGED_EVENT='alerts.incident-response.changed.v1';

export const RESPONSE_POLICY_STAFF_EVENT='alerts.response-policy.staff-follow-up.v1';
