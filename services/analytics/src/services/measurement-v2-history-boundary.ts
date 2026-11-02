import type { DrawingMeasurementBindingV1, DrawingRuleRevisionV2, MeasurementObservationV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import {MeasurementObservationV2Schema} from '@veyviz/shared/dist/domain/measurement-v2';
import { evaluateMeasurementRulePredicates } from './measurement-v2-evaluator';

/** Sampling can thin constant gauges, never their first zero or configured predicate boundary. */
export function materialHistoryBoundary(before: Record<string, any> | undefined, after: {
  observation: MeasurementObservationV2; binding: DrawingMeasurementBindingV1; occurredAt: number;
  calibrationVersion: number; publisherId: string; sourceInstanceId: string; discontinuous: boolean;
}, rules: DrawingRuleRevisionV2[]): boolean {
  if (!before || after.discontinuous || before.calibrationVersion !== after.calibrationVersion ||
    before.bindingRevisionId !== after.binding.bindingRevisionId || before.bindingHash !== after.binding.bindingHash ||
    before.publisherId !== after.publisherId || before.sourceInstanceId !== after.sourceInstanceId) return true;
  const parsed=MeasurementObservationV2Schema.safeParse(before.observation),next=after.observation;
  if(!parsed.success||parsed.data.measurementKind!==next.measurementKind)return true;
  const previous=parsed.data;
  const gauge = (value: MeasurementObservationV2) => value.measurementKind === 'occupancy' || value.measurementKind === 'restricted_presence'
    ? value.occupancy : value.measurementKind === 'queue_depth' ? value.queueDepth : undefined;
  const oldValue = gauge(previous), newValue = gauge(next);
  if (oldValue !== undefined && newValue !== undefined && (oldValue === 0) !== (newValue === 0)) return true;
  if (next.measurementKind === 'line_crossing' && previous.measurementKind === 'line_crossing' && next.counter.counterEpoch !== previous.counter.counterEpoch) return true;
  for (const rule of rules) {
    if (!rule.measurementBindingIds.includes(after.binding.measurementBindingId)) continue;
    const oldResults = evaluateMeasurementRulePredicates(rule, [after.binding], [previous]).predicates;
    const newResults = evaluateMeasurementRulePredicates(rule, [after.binding], [next]).predicates;
    if (oldResults.some((predicate, index) => predicate.result !== newResults[index]?.result)) return true;
  }
  return false;
}
