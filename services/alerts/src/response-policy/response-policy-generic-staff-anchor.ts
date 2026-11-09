import {z} from 'zod';
import {StaffTaskAssignResultSchema,StaffTaskAssignV2BodySchema} from '@veyviz/contracts/dist/staff-follow-up-v1';
import {ruleEpisodeHash} from '@veyviz/contracts/dist/rule-episode-v1';
import {policyHash,ref,type CaseState,type PolicyTransaction} from './response-policy.contract';

const hash=z.string().regex(/^[a-f0-9]{64}$/);
const identity=z.object({version:z.literal(1),tenantId:ref,policyId:ref,policyRevision:z.number().int().positive().safe(),caseId:ref,
  firstDecisionId:ref,body:StaffTaskAssignV2BodySchema,digest:hash}).strict();
const pending=identity.extend({state:z.literal('pending')}).strict();
const committed=identity.extend({state:z.literal('committed'),outcome:StaffTaskAssignResultSchema}).strict();
const anchorSchema=z.discriminatedUnion('state',[pending,committed]);
export type GenericStaffCaseAnchor=z.infer<typeof anchorSchema>;
const key=(caseId:string,revision:number)=>policyHash([caseId,revision]);
const unavailable=()=>new Error('generic_staff_case_anchor_unavailable');
function sameWorkflow(a:z.infer<typeof StaffTaskAssignV2BodySchema>,b:z.infer<typeof StaffTaskAssignV2BodySchema>){
  return a.workflowId===b.workflowId&&a.revision===b.revision&&a.ownerId===b.ownerId&&a.backupId===b.backupId;
}
function validate(anchor:GenericStaffCaseAnchor,tenantId:string,policyId:string,state:CaseState,allowInactive=false){
  if(anchor.tenantId!==tenantId||anchor.policyId!==policyId||anchor.caseId!==state.id||anchor.policyRevision!==state.revision||
    state.tenantId!==tenantId||state.policyId!==policyId||(!allowInactive&&state.status!=='active')||anchor.firstDecisionId!==anchor.body.decisionId||
    !('sourceKind' in anchor.body.opening)||anchor.body.opening.sourceKind!=='generic_alert'||!state.registryIds.includes(anchor.body.opening.registryId)||
    anchor.digest!==ruleEpisodeHash({version:2,tenantId,body:anchor.body}))throw unavailable();
}

/** Read only for exact receipt recovery; a non-active case cannot reserve a new effect. */
export async function readGenericStaffAnchor(tx:PolicyTransaction,state:CaseState){
  const raw=await tx.get<unknown>('i3.generic-staff-case-anchor',key(state.id,state.revision));if(!raw)return null;
  const parsed=anchorSchema.safeParse(raw);if(!parsed.success)throw unavailable();validate(parsed.data,state.tenantId,state.policyId,state,true);return parsed.data;
}

/** Call in the existing active-case transaction after real SOURCE and current authority checks. */
export async function reserveGenericStaffAnchor(tx:PolicyTransaction,state:CaseState,raw:unknown){
  const body=StaffTaskAssignV2BodySchema.parse(raw);
  if(!('sourceKind' in body.opening)||body.opening.sourceKind!=='generic_alert')throw unavailable();
  const recordKey=key(state.id,state.revision),prior=await tx.get<unknown>('i3.generic-staff-case-anchor',recordKey);
  if(prior){const parsed=anchorSchema.safeParse(prior);if(!parsed.success)throw unavailable();validate(parsed.data,state.tenantId,state.policyId,state);
    if(!sameWorkflow(parsed.data.body,body))throw new Error('generic_staff_workflow_conflict');
    return parsed.data;
  }
  const value=pending.parse({version:1,tenantId:state.tenantId,policyId:state.policyId,policyRevision:state.revision,caseId:state.id,
    firstDecisionId:body.decisionId,body,digest:ruleEpisodeHash({version:2,tenantId:state.tenantId,body}),state:'pending'});
  validate(value,state.tenantId,state.policyId,state);await tx.append('i3.generic-staff-case-anchor',recordKey,value);return value;
}

/** Only the first frozen command may settle the anchor; all later stages retain its identity. */
export async function commitGenericStaffAnchor(tx:PolicyTransaction,state:CaseState,anchor:GenericStaffCaseAnchor,rawOutcome:unknown){
  const outcome=StaffTaskAssignResultSchema.parse(rawOutcome),recordKey=key(state.id,state.revision);
  const current=anchorSchema.safeParse(await tx.get('i3.generic-staff-case-anchor',recordKey));
  if(!current.success)throw unavailable();validate(current.data,state.tenantId,state.policyId,state,true);
  if(current.data.firstDecisionId!==anchor.firstDecisionId||current.data.digest!==anchor.digest||policyHash(current.data.body)!==policyHash(anchor.body))throw unavailable();
  if(current.data.state==='committed'){if(policyHash(current.data.outcome)!==policyHash(outcome))throw new Error('generic_staff_receipt_conflict');return current.data;}
  const value=committed.parse({...current.data,state:'committed',outcome});await tx.put('i3.generic-staff-case-anchor',recordKey,value);return value;
}
