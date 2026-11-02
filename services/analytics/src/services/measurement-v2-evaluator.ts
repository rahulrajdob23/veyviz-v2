import type { DrawingMeasurementBindingV1,DrawingRuleRevisionV2,DrawingRulePredicate,MeasurementObservationV2 } from '@veyviz/shared/dist/domain/measurement-v2';

export type MeasurementRuleResult={status:'true'|'false'|'unavailable';reason?:'unsupported_evidence'};
export type MeasurementPredicateResult={index:number;predicate:DrawingRulePredicate['predicate'];result:'true'|'false'|'unknown';bindingIds:string[];value?:number;reason?:'unsupported_evidence'|'missing_or_ambiguous_input'};
export type MeasurementRuleEvidence=MeasurementRuleResult&{predicates:MeasurementPredicateResult[]};
function compare(actual:number,comparison:Extract<DrawingRulePredicate,{comparison:string}>['comparison'],expected:number){
  return comparison==='gte'?actual>=expected:comparison==='gt'?actual>expected:comparison==='lte'?actual<=expected:comparison==='lt'?actual<expected:actual===expected;
}
/** Preserve each branch's evidence; an ANY match never makes an unrelated predicate true. */
export function evaluateMeasurementRulePredicates(rule:DrawingRuleRevisionV2,bindings:DrawingMeasurementBindingV1[],observations:MeasurementObservationV2[],configured?:{allowMissingAny:true}):MeasurementRuleEvidence {
  let complete=true;
  const relevant:MeasurementObservationV2[]=[];
  for(const id of rule.measurementBindingIds){
    const binding=bindings.find(b=>b.measurementBindingId===id);
    const matching=observations.filter(o=>o.measurementBindingId===id);
    if(!binding||!binding.enabled||matching.length!==1){complete=false;continue;}
    const o=matching[0];
    if(o.geometryId!==binding.geometryId||o.measurementKind!==binding.measurementKind||o.objectClass!==binding.objectClass){complete=false;continue;}
    relevant.push(o);
  }
  const predicates=rule.condition.predicates.map((predicate,index):MeasurementPredicateResult=>{
    let values:number[]=[];
    let bindingIds:string[]=[];
    const take=(o:MeasurementObservationV2,value:number|undefined)=>{if(value!==undefined){values.push(value);bindingIds.push(o.measurementBindingId!);}};
    if(predicate.predicate==='queue_depth')for(const o of relevant)if(o.measurementKind==='queue_depth')take(o,o.queueDepth);
    if(predicate.predicate==='occupancy_count')for(const o of relevant)if(o.measurementKind==='occupancy'||o.measurementKind==='restricted_presence'||o.measurementKind==='queue_depth')take(o,o.occupancy);
    if(predicate.predicate==='presence_count')for(const o of relevant)if(o.measurementKind==='restricted_presence')take(o,o.occupancy);
    if(predicate.predicate==='detection_confidence'){
      for(const o of relevant)if(o.measurementKind==='lpr_recognition')take(o,o.confidence);
      return values.length===1&&Number.isFinite(values[0])?{index,predicate:predicate.predicate,result:values[0]>=predicate.minimumConfidence?'true':'false',bindingIds,value:values[0]}:{index,predicate:predicate.predicate,result:'unknown',bindingIds,reason:'missing_or_ambiguous_input'};
    }
    // Aggregate max dwell/subjects do not establish threshold-qualified individual dwell.
    // Rolling line incidents require timestamped complete-window counter history; native LPR owns policy outcomes.
    if(predicate.predicate==='individual_dwell'||predicate.predicate==='line_crossing_count'||predicate.predicate==='lpr_policy_outcome')return {index,predicate:predicate.predicate,result:'unknown',bindingIds,reason:'unsupported_evidence'};
    if(!values.length||values.some(v=>!Number.isSafeInteger(v)||v<0||v!==values[0]))return {index,predicate:predicate.predicate,result:'unknown',bindingIds,reason:'missing_or_ambiguous_input'};
    return {index,predicate:predicate.predicate,result:compare(values[0],predicate.comparison,predicate.value)?'true':'false',bindingIds,value:values[0]};
  });
  // An unsupported branch cannot silently become an executable subset of an `any` rule.
  if(predicates.some(row=>row.reason==='unsupported_evidence'))return {status:'unavailable',reason:'unsupported_evidence',predicates};
  if(!complete||predicates.some(row=>row.result==='unknown')){
    if(configured?.allowMissingAny&&rule.condition.operator==='any'&&predicates.some(row=>row.result==='true'))return {status:'true',predicates};
    return {status:'unavailable',reason:'unsupported_evidence',predicates};
  }
  return {status:(rule.condition.operator==='all'?predicates.every(row=>row.result==='true'):predicates.some(row=>row.result==='true'))?'true':'false',predicates};
}

/** Legacy callers retain their exact aggregate shape and explicit-input semantics. */
export function evaluateMeasurementRuleCondition(rule:DrawingRuleRevisionV2,bindings:DrawingMeasurementBindingV1[],observations:MeasurementObservationV2[]):MeasurementRuleResult {
  const {status,reason}=evaluateMeasurementRulePredicates(rule,bindings,observations);
  return {status,...(reason?{reason}:{})};
}
