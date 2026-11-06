import {policy} from './response-policy.test-fixtures';
import {visitPublicationSupported} from '@veyviz/contracts/dist/visit-publication-guard-v1';
import type {ResponseConditionNode} from '@veyviz/contracts/dist/response-policy-v1';

describe('Visit publication contributor guard',()=>{
 const visits=new Set(['visit']);
 const check=(root:ResponseConditionNode)=>{
  const value=policy();value.selectors.push({id:'visit',kind:'external_alert',sourceId:'visit-source',domainClass:'operational',registryIds:['camera-b']});
  value.stages[0].condition={kind:'expression',version:1,root};return visitPublicationSupported(value,visits);
 };
 const native={kind:'occurrence' as const,selectorId:'crowd'},visit={kind:'occurrence' as const,selectorId:'visit'};
 it('accepts genuine cross-camera all and ordered conditions, and native-only branches',()=>{
  expect(check({kind:'all',children:[native,visit]})).toBe(true);
  expect(check({kind:'sequence',withinMs:300000,children:[native,visit]})).toBe(true);
  expect(check({kind:'any',children:[native,{kind:'all',children:[native,visit]}]})).toBe(true);
  expect(check({kind:'event_delay',firstSelectorId:'crowd',secondSelectorId:'visit',minDelayMs:0,maxDelayMs:300000})).toBe(true);
 });
 it('rejects every branch that can select Visit without a native contributor',()=>{
  expect(check(visit)).toBe(false);
  expect(check({kind:'any',children:[native,visit]})).toBe(false);
  expect(check({kind:'all',children:[{kind:'any',children:[native,visit]},visit]})).toBe(false);
  expect(check({kind:'corroboration',selectorIds:['visit','other'],ordered:false,independent:true,withinMs:300000})).toBe(false);
  expect(check({kind:'all',children:[native,{kind:'duration',selectorId:'visit',minimumMs:1000}]})).toBe(false);
  expect(check({kind:'event_delay',firstSelectorId:'crowd',secondSelectorId:'visit',minDelayMs:0,maxDelayMs:300000,secondMinimumDurationMs:1000})).toBe(false);
 });
});
