import {PolicyFactSchema,policyHash,type PolicyFact,type PredicateTransitionProof} from '../response-policy/response-policy.contract';
import type {NativePolicyEvidenceAdapter} from './native-policy-evidence';
type Candidate=Awaited<ReturnType<NativePolicyEvidenceAdapter['preparePredicateTransitions']>>[number];
const unavailable=()=>new Error('native_predicate_transition_unavailable');
export const predicatePointId=(tenantId:string,policyId:string,registryId:string,ruleId:string,episodeId:string,predicateIndex:number,runGeneration:number,milestoneHash:string)=>
  `policy-predicate:${policyHash([tenantId,policyId,registryId,ruleId,episodeId,predicateIndex,runGeneration,milestoneHash])}`;
/** Pure mapping of a privately read owner candidate. This alone never grants policy authority. */
export function mapPredicateTransition(policyId:string,parent:PolicyFact,candidate:Candidate){
  const cut=candidate.checkpoint,predicate=cut.predicates[candidate.predicateIndex],milestone=candidate.milestone,receipt=candidate.receipt;
  if(!policyId||parent.kind!=='rule'||parent.status==='observed_occurrence'||parent.tenantId!==cut.tenantId||parent.registryId!==cut.registryId||
    parent.sourceId!==cut.ruleId||parent.episodeId!==cut.episodeId||parent.ruleRevisionId!==cut.ruleRevisionId||
    parent.predicateIndex!==candidate.predicateIndex||!parent.openingSourceId||milestone.kind!=='evidence'||milestone.boundary!=='predicate_transition'||
    milestone.checkpoint.payloadHash!==cut.payloadHash||predicate?.result!=='true'||predicate.run.generation!==candidate.runGeneration||
    candidate.lowerAt>receipt.capturedAt||receipt.capturedAt>candidate.upperAt||candidate.lowerAt<0||candidate.upperAt<parent.firstSeenAt)throw unavailable();
  const roots=[...new Set([parent.openingSourceId,...candidate.priorReceipts.map(value=>value.eventId),
    ...cut.sources.filter(source=>predicate.bindingIds.includes(source.measurementBindingId)).map(source=>source.eventId)])];
  if(!roots.length||roots.length>16)throw unavailable();
  const transition={milestoneId:milestone.milestoneId,milestoneHash:milestone.payloadHash,checkpointId:cut.checkpointId,checkpointHash:cut.payloadHash,
    predicateIndex:candidate.predicateIndex,runGeneration:candidate.runGeneration,lowerAt:candidate.lowerAt,upperAt:candidate.upperAt};
  const fact=PolicyFactSchema.parse({...parent,id:predicatePointId(parent.tenantId,policyId,parent.registryId,parent.sourceId,parent.episodeId,candidate.predicateIndex,candidate.runGeneration,milestone.payloadHash),
    status:'observed_occurrence',qualifiedAtOpen:false,occurredAt:receipt.capturedAt,closedAt:undefined,roots,
    predicateTrue:true,predicateTransition:transition,clockVerified:true,
    clockErrorMs:Math.max(...candidate.priorReceipts.map(value=>value.errorMs),...candidate.supportReceipts.map(value=>value.errorMs)),
    ...(parent.display?{display:{...parent.display,...(typeof predicate.value==='number'?{value:predicate.value}:{})}}:{}),
    checkpoint:{id:cut.checkpointId,hash:cut.payloadHash,streamGeneration:cut.streamGeneration,decisionThrough:cut.decisionThrough,runGeneration:candidate.runGeneration}});
  const receiptHash=policyHash({milestoneHash:milestone.payloadHash,checkpointHash:cut.payloadHash,
    priorReceipts:candidate.priorReceipts,supportReceipts:candidate.supportReceipts,causalReceipt:receipt});
  const proof:PredicateTransitionProof={factId:fact.id,factHash:policyHash(fact),transition,originalSourceRoot:fact.openingSourceId,roots:fact.roots,evidenceHash:receiptHash};
  return {fact,proof,captureEventId:receipt.eventId,captureFrameHash:receipt.framePayloadHash,captureReceiptHash:receipt.receiptHash,receiptHash};
}
