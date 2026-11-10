import type {ResponseConditionNodeV2,ResponsePolicyV2} from '@veyviz/contracts/dist/response-policy-v2';

/** Initial generic capability is deliberately limited to no-effect point conditions at one camera. */
function isSingleCameraPoint(policy:ResponsePolicyV2,ordered=false){
  const point=(node:ResponseConditionNodeV2):boolean=>node.kind==='occurrence'||node.kind==='any'&&node.children.every(point)||
    node.kind==='all'&&node.timing.kind==='unrestricted'&&node.children.every(point);
  const ids=new Set(policy.selectors.flatMap(selector=>selector.registryIds));
  const root=policy.stages[0]?.condition.root;
  const supported=ordered?!!root&&root.kind==='sequence'&&['unrestricted','within','after_at_least'].includes(root.timing.kind)&&root.children.length===2&&
    root.children.every(child=>child.kind==='occurrence')&&root.children[0].kind==='occurrence'&&root.children[1].kind==='occurrence'&&root.children[0].selectorId!==root.children[1].selectorId&&
    policy.selectors.length===2&&policy.selectors.every(selector=>root.children.some(child=>child.kind==='occurrence'&&child.selectorId===selector.id)):!!root&&point(root);
  return policy.state==='published'&&policy.location.kind==='camera'&&ids.size===1&&ids.has(policy.location.id)&&
    policy.selectors.every(selector=>selector.kind==='alert_type'&&selector.registryIds.length===1&&!!selector.sourceRevision)&&
    policy.stages.length===1&&supported&&!policy.stages[0].requires.length&&
    policy.stages[0].reminderMs===undefined;
}
export function isV2GenericPointNoEffectShape(policy:ResponsePolicyV2){
  return isSingleCameraPoint(policy)&&!policy.stages[0].routeRefs.length&&!policy.followUp&&
    (!policy.notifications||policy.notifications.mode==='disabled');
}
/** Shape only, never a readiness proof. Later stages, reminders and resolution stay unavailable. */
export function isV2GenericPointInitialEffectShape(policy:ResponsePolicyV2){
  return isSingleCameraPoint(policy)&&policy.followUp?.verificationRequired===true&&!!policy.notifications&&policy.notifications.mode!=='disabled'&&
    policy.notifications.occasions.length===1&&policy.notifications.occasions[0]==='initial';
}

/** Separate readiness is required: producer-reported bounds must come from a mounted owner. */
export function isV2GenericOrderedNoEffectShape(policy:ResponsePolicyV2){
  return isSingleCameraPoint(policy,true)&&!policy.stages[0].routeRefs.length&&!policy.followUp&&(!policy.notifications||policy.notifications.mode==='disabled');
}
export function isV2GenericOrderedInitialEffectShape(policy:ResponsePolicyV2){
  return isSingleCameraPoint(policy,true)&&policy.followUp?.verificationRequired===true&&!!policy.notifications&&policy.notifications.mode!=='disabled'&&
    policy.notifications.occasions.length===1&&policy.notifications.occasions[0]==='initial';
}
