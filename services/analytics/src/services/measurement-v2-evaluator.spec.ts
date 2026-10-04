import {evaluateMeasurementRuleCondition} from './measurement-v2-evaluator';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {validateMeasurementProjection} from './measurement-config-projection.service';
import type {DrawingRuleRevisionV2,MeasurementObservationV2} from '@veyviz/shared/dist/domain/measurement-v2';
const p=validateMeasurementProjection('tenant-a',projectionFixture());
const queue:MeasurementObservationV2={geometryId:'geometry-a',measurementBindingId:'queue',objectClass:'person',measurementKind:'queue_depth',queueDepth:12};
const crowd:MeasurementObservationV2={geometryId:'geometry-a',measurementBindingId:'crowd',objectClass:'person',measurementKind:'occupancy',occupancy:18};
it('explicit sibling inputs cannot infer the other measurement or rule',()=>{
  expect(evaluateMeasurementRuleCondition(p.rules[0],p.bindings,[queue]).status).toBe('true');
  expect(evaluateMeasurementRuleCondition(p.rules[1],p.bindings,[queue]).status).toBe('unavailable');
  expect(evaluateMeasurementRuleCondition(p.rules[1],p.bindings,[crowd]).status).toBe('true');
  expect(evaluateMeasurementRuleCondition(p.rules[0],p.bindings,[crowd]).status).toBe('unavailable');
});
it.each([['gte',10,true],['gt',10,false],['lte',10,true],['lt',10,false],['eq',10,true],['gte',0,true],['eq',0,false]] as const)('checks %s comparison at %s without adding gauges', (comparison,value,expected)=>{
  const rule={...p.rules[0],condition:{operator:'all',predicates:[{predicate:'queue_depth',comparison,value}]}} as DrawingRuleRevisionV2;
  expect(evaluateMeasurementRuleCondition(rule,p.bindings,[{...queue,queueDepth:10}]).status).toBe(expected?'true':'false');
});
it('aggregate dwell and claimed qualifying subjects cannot prove threshold-bound individual dwell',()=>{
  const rule={...p.rules[0],condition:{operator:'all',predicates:[{predicate:'individual_dwell',minimumSubjects:2,minimumDwellSeconds:120}]}} as DrawingRuleRevisionV2;
  const binding={...p.bindings[0],intent:'dwell_zone',measurementKind:'dwell'} as typeof p.bindings[number];
  const aggregate:MeasurementObservationV2={geometryId:'geometry-a',measurementBindingId:'queue',objectClass:'person',measurementKind:'dwell',measurable:true,subjectCount:2,qualifyingSubjectCount:2,maxDwellSeconds:120};
  expect(evaluateMeasurementRuleCondition(rule,[binding],[aggregate])).toMatchObject({status:'unavailable'});
});
it('does not activate only the available part of an unsupported any condition',()=>{
  const rule={...p.rules[0],condition:{operator:'any',predicates:[...p.rules[0].condition.predicates,{predicate:'individual_dwell',minimumSubjects:1,minimumDwellSeconds:10}]}} as DrawingRuleRevisionV2;
  expect(evaluateMeasurementRuleCondition(rule,p.bindings,[queue]).status).toBe('unavailable');
  expect(evaluateMeasurementRuleCondition(p.rules[0],p.bindings,[queue,{...queue,queueDepth:5}]).status).toBe('unavailable');
});
