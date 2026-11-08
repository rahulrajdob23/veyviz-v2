import {z} from 'zod';
import {ServiceUnavailableException} from '@nestjs/common';
import type {ClientSession,Model} from 'mongoose';
import {ResponsePolicySchema} from '@veyviz/contracts/dist/response-policy-v2';
import {policyHash,policyWithdrawalCutoff,type Head} from '../../response-policy/response-policy.contract';
import {policyCatalogFenceScope, type ResponsePolicyRecord} from '../../response-policy/response-policy.store';

const ref=z.string().min(1).max(200),hash=z.string().regex(/^[a-f0-9]{64}$/),positive=z.number().int().positive().safe();
const policyHead=z.object({revision:positive,publishedRevision:positive.optional(),enabled:z.boolean(),
  withdrawnThroughRevision:z.number().int().nonnegative().safe().optional(),withdrawnAt:z.number().int().nonnegative().safe().optional()})
  .refine(head=>(head.publishedRevision??0)<=head.revision&&(head.withdrawnThroughRevision??0)<=head.revision&&
    (!head.enabled||head.publishedRevision===undefined||head.publishedRevision>policyWithdrawalCutoff(head)));
export const PolicyCandidateSnapshotSchema=z.object({version:z.literal(1),tenantId:ref,registryId:ref,causalActionId:ref,
  candidates:z.array(z.object({policyId:ref,revision:positive,policyHash:hash,ruleIds:z.array(ref).max(64)}).strict()).max(1000),
  pinnedCases:z.array(z.object({policyId:ref,caseId:ref,revision:positive,policyHash:hash}).strict()).max(1000),
  catalogHash:hash,caseHash:hash,evaluatorEnrollment:z.literal('pending')}).strict();

/** SOURCE enrollment is a policy snapshot, not a completed evaluator set or a dispatch cut. */
export async function snapshotPolicyCandidatesInSession(records:Model<ResponsePolicyRecord>,session:ClientSession,tenantId:string,registryId:string,causalActionId:string){
  if(!session.inTransaction())throw new ServiceUnavailableException('notification_policy_transaction_required');
  await records.updateOne(policyCatalogFenceScope(tenantId),{$inc:{fence:1},$setOnInsert:{data:{}}},{upsert:true,session}).exec();
  const heads=await records.find({tenantId,kind:'head'}).sort({policyId:1}).limit(1001).session(session).lean().exec();
  if(heads.length>1000)throw new ServiceUnavailableException('notification_policy_catalog_bound_exceeded');
  const candidates:Array<{policyId:string;revision:number;policyHash:string;ruleIds:string[]}>=[];
  const validHeads=new Map<string,Head>();
  for(const row of heads){
    const parsedHead=policyHead.safeParse(row.data);
    if(row.key!=='head'||!parsedHead.success)throw new ServiceUnavailableException('notification_policy_head_unavailable');
    const head=parsedHead.data;validHeads.set(row.policyId,head);
    if(!head.enabled)continue;
    if(!Number.isSafeInteger(head.publishedRevision)||Number(head.publishedRevision)<1)throw new ServiceUnavailableException('notification_policy_revision_unavailable');
    const revision=Number(head.publishedRevision);
    const stored=await records.findOne({tenantId,policyId:row.policyId,kind:'revision',key:String(revision)}).session(session).lean().exec();
    const parsed=ResponsePolicySchema.safeParse(stored?.data);
    if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.policyId!==row.policyId||parsed.data.revision!==revision||parsed.data.state!=='published')
      throw new ServiceUnavailableException('notification_policy_revision_unavailable');
    const ruleIds=[...new Set(parsed.data.selectors.filter(s=>s.kind==='rule'&&s.registryIds.includes(registryId)).map(s=>s.sourceId))].sort();
    // A camera-matching non-rule selector may also contribute; do not omit it.
    if(parsed.data.selectors.some(s=>s.registryIds.includes(registryId)))
      candidates.push({policyId:row.policyId,revision,policyHash:policyHash(parsed.data),ruleIds});
  }
  // Active cases retain their pinned policy revision across a later publication.
  // Keep them explicit; an empty set of current heads alone is not a closed cut.
  const caseRows=await records.find({tenantId,kind:'case'}).sort({policyId:1,key:1}).limit(1001).session(session).lean().exec();
  if(caseRows.length>1000)throw new ServiceUnavailableException('notification_policy_case_bound_exceeded');
  const pinnedCases:Array<{policyId:string;caseId:string;revision:number;policyHash:string}>=[];
  for(const row of caseRows){
    const value=row.data as {id?:unknown;policyId?:unknown;tenantId?:unknown;revision?:unknown;registryIds?:unknown;status?:unknown}|null;
    if(!value||!['active','closed','withdrawn'].includes(String(value.status)))throw new ServiceUnavailableException('notification_policy_case_unavailable');
    if(value.status!=='active')continue;
    if(value.tenantId!==tenantId||value.policyId!==row.policyId||value.id!==row.key||
      !Number.isSafeInteger(value.revision)||Number(value.revision)<1||!Array.isArray(value.registryIds)||
      value.registryIds.some(id=>typeof id!=='string'))throw new ServiceUnavailableException('notification_policy_case_unavailable');
    if(!value.registryIds.includes(registryId))continue;
    const revision=Number(value.revision);
    const head=validHeads.get(row.policyId);
    if(!head||head.publishedRevision===undefined)throw new ServiceUnavailableException('notification_policy_head_unavailable');
    if(revision>head.revision)throw new ServiceUnavailableException('notification_policy_case_unavailable');
    if(revision<=policyWithdrawalCutoff(head))continue;
    const stored=await records.findOne({tenantId,policyId:row.policyId,kind:'revision',key:String(revision)}).session(session).lean().exec();
    const parsed=ResponsePolicySchema.safeParse(stored?.data);
    if(!parsed.success||parsed.data.tenantId!==tenantId||parsed.data.policyId!==row.policyId||parsed.data.revision!==revision||parsed.data.state!=='published')
      throw new ServiceUnavailableException('notification_policy_case_revision_unavailable');
    pinnedCases.push({policyId:row.policyId,caseId:row.key,revision,policyHash:policyHash(parsed.data)});
  }
  const catalogHash=policyHash(heads.map(row=>[row.policyId,row.key,row.data]));
  const caseHash=policyHash(caseRows.map(row=>[row.policyId,row.key,row.data]));
  return PolicyCandidateSnapshotSchema.parse({version:1,tenantId,registryId,causalActionId,candidates,pinnedCases,catalogHash,caseHash,evaluatorEnrollment:'pending'});
}

export type PolicyCandidateSnapshot=Awaited<ReturnType<typeof snapshotPolicyCandidatesInSession>>;
