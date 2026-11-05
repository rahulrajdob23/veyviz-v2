import type {ResponsePolicyCatalog} from './response-policy-client';
type Predicate=ResponsePolicyCatalog['drawings'][number]['rules'][number]['predicates'][number]['predicate'];
const comparisons={gte:'at least',gt:'more than',lte:'at most',lt:'less than',eq:'exactly'} as const;
/** Describes the owner's existing rule predicate; it does not change or infer its threshold. */
export function describeRulePredicate(value:Predicate):string{
  if(value.predicate==='individual_dwell')return `Individual dwell: at least ${value.minimumSubjects} people each for ${value.minimumDwellSeconds} seconds${value.minimumTrackConfidence===undefined?'':`, minimum tracking confidence ${value.minimumTrackConfidence}`}`;
  if(value.predicate==='detection_confidence')return `Detection confidence: at least ${value.minimumConfidence}`;
  if(value.predicate==='lpr_policy_outcome')return `Plate policy outcome: ${value.outcome}${value.minimumConfidence===undefined?'':`, minimum confidence ${value.minimumConfidence}`}`;
  const name={occupancy_count:'Occupancy',queue_depth:'Queue depth',presence_count:'Presence',line_crossing_count:'Line crossings'}[value.predicate];
  const extra=value.predicate==='line_crossing_count'?`, ${value.direction} direction over ${value.rollingIntervalSeconds} seconds`:'';
  return `${name}: ${comparisons[value.comparison]} ${value.value}${extra}`;
}
