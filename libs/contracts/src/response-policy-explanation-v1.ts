import type {ResponsePolicyV1,ResponseConditionNode} from './response-policy-v1';
import type {ResponsePolicyResultFactV1} from './response-policy-result-v1';
import type {ResponsePolicyV2,ResponseConditionNodeV2} from './response-policy-v2';
export type ResponseExplanationFact=ResponsePolicyResultFactV1&{sourceId:string;episodeId?:string;predicateIndex?:number};
const duration=(ms:number)=>ms%60000===0?`${ms/60000} minute${ms===60000?'':'s'}`:`${ms/1000} seconds`;
/** Pure formatter: selected committed facts, never a second condition evaluator or a sender. */
export function formatResponsePolicyExplanation(policy:ResponsePolicyV1,stageId:string,facts:ResponseExplanationFact[],kind:'stage'|'reminder'='stage'){
  const stage=policy.stages.find(value=>value.id===stageId);if(!stage||!facts.length)throw new Error('response_explanation_unavailable');
  const selected=(id:string)=>{const selector=policy.selectors.find(value=>value.id===id);return selector?facts.filter(fact=>
    fact.sourceId===selector.sourceId&&selector.registryIds.includes(fact.registryId)&&
    (selector.predicateIndex===undefined||selector.predicateIndex===fact.predicateIndex)):[];};
  const name=(id:string)=>[...new Set(selected(id).map(fact=>fact.eventName))].map(value=>value.slice(0,100)).join(' and ')||'Selected event';
  const describe=(node:ResponseConditionNode):string=>{
    if('children' in node){const join=node.kind==='any'?' or ':' and ';const body=node.children.map(describe).join(join);
      return node.kind==='sequence'?`${body}, in that order within ${duration(node.withinMs)}`:`(${body})`;}
    if(node.kind==='event_delay'){
      const first=selected(node.firstSelectorId),second=selected(node.secondSelectorId);
      const elapsed=first.length&&second.length?Math.min(...second.map(fact=>fact.sourceAt))-Math.min(...first.map(fact=>fact.sourceAt)):undefined;
      return `${name(node.secondSelectorId)} followed ${name(node.firstSelectorId)}${elapsed!==undefined&&elapsed>=0?` by ${duration(elapsed)} between recorded openings`:''} (within ${duration(node.maxDelayMs)}${node.minDelayMs>1?`, minimum ${duration(node.minDelayMs)}`:''})${node.secondMinimumDurationMs!==undefined?`; ${name(node.secondSelectorId)} was confirmed for at least ${duration(node.secondMinimumDurationMs)}`:''}`;
    }
    if(node.kind==='corroboration')return `${node.selectorIds.map(name).join(' and ')} corroborated${node.ordered?' in order':''} within ${duration(node.withinMs)}`;
    const values=selected(node.selectorId),measurements=values.filter(fact=>fact.value!==undefined).map(fact=>`${fact.value}${fact.unit?` ${fact.unit}`:''}`);
    if(node.kind==='duration')return `${name(node.selectorId)} continued for at least ${duration(node.minimumMs)}`;
    if(node.kind==='recurrences')return `${name(node.selectorId)} occurred ${new Set(values.map(fact=>fact.episodeId??fact.eventId)).size} distinct times (required ${node.minimum})`;
    return `${name(node.selectorId)} occurred${measurements.length?` with recorded value ${measurements.join(', ')}`:''}`;
  };
  const condition=stage.condition.kind==='expression'?stage.condition.root:stage.condition;
  const message=`${describe(condition)}. ${policy.name??'Response policy'} selected ${stage.severity[0].toUpperCase()+stage.severity.slice(1)} priority.${kind==='reminder'?' This is a separately configured reminder.':''}`;
  return message.length<=4000?message:message.slice(0,3940)+'… Further matched facts are retained in the evidence.';
}

/** Format an already committed V2 decision; this never evaluates evidence or infers a missing clock. */
export function formatResponsePolicyV2Explanation(policy:ResponsePolicyV2,stageId:string,facts:ResponseExplanationFact[],kind:'stage'|'reminder'='stage'){
  const stage=policy.stages.find(value=>value.id===stageId);if(!stage||!facts.length)throw new Error('response_explanation_unavailable');
  const name=(id:string)=>{const selector=policy.selectors.find(value=>value.id===id);return [...new Set(facts.filter(fact=>selector&&
    fact.sourceId===selector.sourceId&&selector.registryIds.includes(fact.registryId)&&
    (selector.predicateIndex===undefined||selector.predicateIndex===fact.predicateIndex)).map(fact=>fact.eventName.slice(0,100)))].join(' and ')||'Selected event';};
  const timing=(value:{kind:string;durationMs?:number})=>value.kind==='unrestricted'?'':value.durationMs===undefined?'':
    value.kind==='within'?` within ${duration(value.durationMs)}`:value.kind==='after_at_least'?` after at least ${duration(value.durationMs)}`:
      value.kind==='active_for'?` for at least ${duration(value.durationMs)}`:'';
  const describe=(node:ResponseConditionNodeV2):string=>{
    if(node.kind==='any'||node.kind==='all'||node.kind==='sequence'){
      const text=node.children.map(describe).join(node.kind==='any'?' or ':' and ');
      return node.kind==='sequence'?`(${text}) in order${timing(node.timing)}`:node.kind==='all'?`(${text})${timing(node.timing)}`:`(${text})`;
    }
    if(node.kind==='absence')return `${name(node.missingSelectorId)} absent after ${name(node.triggerSelectorId)}${timing(node.timing)}`;
    if(node.kind==='overlapping_states')return `${node.selectorIds.map(name).join(' and ')} overlapped${timing(node.timing)}`;
    if(node.kind==='duration')return `${name(node.selectorId)} continued${timing(node.timing)}`;
    if(node.kind==='recurrences')return `${name(node.selectorId)} occurred at least ${node.minimum} times${timing(node.timing)}`;
    return `${name(node.selectorId)} occurred`;
  };
  const message=`${describe(stage.condition.root)}. ${policy.name??'Response policy'} selected ${stage.severity[0].toUpperCase()+stage.severity.slice(1)} priority.${kind==='reminder'?' This is a separately configured reminder.':''}`;
  return message.length<=4000?message:message.slice(0,3940)+'… Further matched facts are retained in the evidence.';
}
