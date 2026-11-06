import type {ResponseConditionNode,ResponsePolicyV1} from './response-policy-v1';

/** Every matching branch that selects Visit must select a native contributor too. */
export function visitPublicationSupported(policy:ResponsePolicyV1,visitSelectors:ReadonlySet<string>):boolean {
 const native=new Set(policy.selectors.filter(selector=>selector.kind==='rule').map(selector=>selector.id));
 // Bits 1 and 2 represent Visit and native contributors; bit 4 is unsupported Visit duration.
 const leaf=(ids:readonly string[])=>ids.reduce((mask,id)=>mask|(visitSelectors.has(id)?1:0)|(native.has(id)?2:0),0);
 const evaluate=(node:ResponseConditionNode):Set<number>=>{
  if('children' in node){
   if(node.kind==='any')return new Set(node.children.flatMap(child=>[...evaluate(child)]));
   return node.children.reduce((masks,child)=>{
    const next=new Set<number>();for(const left of masks)for(const right of evaluate(child))next.add(left|right);return next;
   },new Set([0]));
  }
  if(node.kind==='event_delay')return new Set([leaf([node.firstSelectorId,node.secondSelectorId])|(node.secondMinimumDurationMs!==undefined&&visitSelectors.has(node.secondSelectorId)?4:0)]);
  if(node.kind==='duration'&&visitSelectors.has(node.selectorId))return new Set([leaf([node.selectorId])|4]);
  if(node.kind==='corroboration')return new Set([leaf(node.selectorIds)]);
  return new Set([leaf([node.selectorId])]);
 };
 return policy.stages.every(stage=>{
  const node=stage.condition.kind==='expression'?stage.condition.root:stage.condition;
  return [...evaluate(node)].every(mask=>(mask&4)===0&&(mask&3)!==1);
 });
}
