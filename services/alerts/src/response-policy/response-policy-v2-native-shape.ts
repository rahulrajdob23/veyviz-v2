import type {ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';

/** The sole initial V2 capability; later predicates, effects and multiple cameras remain unavailable. */
export function isV2NativeNoEffectShape(policy:ResponsePolicyV2):boolean{
  const selector=policy.selectors[0],stage=policy.stages[0];
  return policy.state==='published'&&policy.location.kind==='drawing'&&policy.selectors.length===1&&selector.kind==='rule'&&
    selector.registryIds.length===1&&selector.ruleRevisions?.length===1&&selector.predicateIndex===0&&policy.stages.length===1&&stage.condition.root.kind==='occurrence'&&
    stage.condition.root.selectorId===selector.id&&stage.requires.length===0&&stage.routeRefs.length===0&&stage.reminderMs===undefined&&
    !policy.followUp&&(!policy.notifications||policy.notifications.mode==='disabled');
}
