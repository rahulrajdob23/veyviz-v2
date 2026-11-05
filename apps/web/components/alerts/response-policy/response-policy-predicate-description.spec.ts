import {describeRulePredicate} from './response-policy-predicate-description';
it('describes only the actual owner predicate and threshold',()=>{
  expect(describeRulePredicate({predicate:'queue_depth',comparison:'gte',value:5})).toBe('Queue depth: at least 5');
  expect(describeRulePredicate({predicate:'occupancy_count',comparison:'eq',value:2})).toBe('Occupancy: exactly 2');
  expect(describeRulePredicate({predicate:'line_crossing_count',comparison:'gt',value:3,direction:'out',rollingIntervalSeconds:60})).toBe('Line crossings: more than 3, out direction over 60 seconds');
  expect(describeRulePredicate({predicate:'individual_dwell',minimumSubjects:2,minimumDwellSeconds:120})).toBe('Individual dwell: at least 2 people each for 120 seconds');
});
