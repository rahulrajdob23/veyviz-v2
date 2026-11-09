import type {ActionableFact,CaseState,ResponsePolicyV1} from '../response-policy/response-policy.contract';
import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';
const rank:Record<string,number>={low:1,medium:2,high:3,critical:4};
export function responsePolicyOccasion(policy:ResponsePolicyV1|ResponsePolicyV2,state:CaseState,fact:ActionableFact):'initial'|'escalation'|'reminder'|'resolution'|undefined{
  if(fact.kind==='reminder')return 'reminder';
  if(fact.kind==='resolution')return 'resolution';
  const index=policy.stages.findIndex(stage=>stage.id===fact.stageId);if(index<0)return undefined;
  const current=state.stages[fact.stageId];if(!current)return undefined;
  const prior=policy.stages.filter((stage,position)=>stage.id!==fact.stageId&&state.stages[stage.id]&&
    (state.stages[stage.id].at<current.at||state.stages[stage.id].at===current.at&&position<index));
  if(!prior.length)return 'initial';
  return rank[fact.severity]>Math.max(...prior.map(stage=>rank[stage.severity]))?'escalation':undefined;
}
