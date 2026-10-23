import type { DrawingMeasurementBindingV1,DrawingRuleRevisionV2,DrawingRulePredicate,MeasurementObservationV2 } from '@veyviz/shared/dist/domain/measurement-v2';

export type MeasurementRuleResult={status:'true'|'false'|'unavailable';reason?:'unsupported_evidence'};
function compare(actual:number,comparison:Extract<DrawingRulePredicate,{comparison:string}>['comparison'],expected:number){
  return comparison==='gte'?actual>=expected:comparison==='gt'?actual>expected:comparison==='lte'?actual<=expected:comparison==='lt'?actual<expected:actual===expected;
}
/** Evaluates only the explicitly selected rule and its explicitly supplied bindings. */
export function evaluateMeasurementRuleCondition(rule:DrawingRuleRevisionV2,bindings:DrawingMeasurementBindingV1[],observations:MeasurementObservationV2[]):MeasurementRuleResult {
  const unknown:MeasurementRuleResult={status:'unavailable',reason:'unsupported_evidence'};
  const relevant:MeasurementObservationV2[]=[];
  for(const id of rule.measurementBindingIds){
    const binding=bindings.find(b=>b.measurementBindingId===id);
    const matching=observations.filter(o=>o.measurementBindingId===id);
    if(!binding||!binding.enabled||matching.length!==1)return unknown;
    const o=matching[0];
    if(o.geometryId!==binding.geometryId||o.measurementKind!==binding.measurementKind||o.objectClass!==binding.objectClass)return unknown;
    relevant.push(o);
  }
  const outcomes=rule.condition.predicates.map(predicate=>{
    let values:number[]=[];
    if(predicate.predicate==='queue_depth')values=relevant.flatMap(o=>o.measurementKind==='queue_depth'?[o.queueDepth]:[]);
    if(predicate.predicate==='occupancy_count')values=relevant.flatMap(o=>(o.measurementKind==='occupancy'||o.measurementKind==='restricted_presence')?[o.occupancy]:o.measurementKind==='queue_depth'&&o.occupancy!==undefined?[o.occupancy]:[]);
    if(predicate.predicate==='presence_count')values=relevant.flatMap(o=>o.measurementKind==='restricted_presence'?[o.occupancy]:[]);
    if(predicate.predicate==='detection_confidence'){
      values=relevant.flatMap(o=>o.measurementKind==='lpr_recognition'?[o.confidence]:[]);
      return values.length===1&&Number.isFinite(values[0])?values[0]>=predicate.minimumConfidence:undefined;
    }
    // Aggregate max dwell/subjects do not establish threshold-qualified individual dwell.
    // Rolling line incidents require timestamped complete-window counter history; native LPR owns policy outcomes.
    if(predicate.predicate==='individual_dwell'||predicate.predicate==='line_crossing_count'||predicate.predicate==='lpr_policy_outcome')return undefined;
    if(!values.length||values.some(v=>!Number.isSafeInteger(v)||v<0||v!==values[0]))return undefined;
    return compare(values[0],predicate.comparison,predicate.value);
  });
  // An unsupported branch cannot silently become an executable subset of an `any` rule.
  if(outcomes.some(v=>v===undefined))return unknown;
  return {status:(rule.condition.operator==='all'?outcomes.every(Boolean):outcomes.some(Boolean))?'true':'false'};
}
