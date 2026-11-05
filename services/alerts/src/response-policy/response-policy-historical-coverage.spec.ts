// Evaluator fixtures are synthetic; owner/journal/dispatch races require their separate real-Mongo checks.
import {evaluateResponsePolicy,verifiedHistoricalCoverage,durationSelectors} from './response-policy-evaluator';
import {ExternalHistoricalCoverageProofSchema,PolicyFactSchema,ResponsePolicyV1Schema,policyHash,type CaseState,type PolicyCoverageProof} from './response-policy.contract';
import {policy,externalFact,T0} from './response-policy.test-fixtures';

function example(span=60000){
 const p=policy();p.windowMs=900000;p.freshnessMs=900000;p.allowedLatenessMs=900000;p.maxGapMs=15000;p.maxClockErrorMs=10;
 p.selectors=[{id:'entry',kind:'external_alert',sourceId:'entry-source',domainClass:'security',registryIds:['camera-a']},
  {id:'loss',kind:'external_alert',sourceId:'loss-source',domainClass:'health',registryIds:['camera-b']}];
 p.crossClassReasons=[{classes:['security','health'],reason:'Entry followed by coverage loss'}];
 p.stages=[{id:'critical',severity:'critical',requires:[],routeRefs:[],condition:{kind:'expression',version:1,
  root:{kind:'event_delay',firstSelectorId:'entry',secondSelectorId:'loss',minDelayMs:1,maxDelayMs:300000,secondMinimumDurationMs:60000}}}];
 const refs={openingObservationId:'opening',openingCutHash:'a'.repeat(64),terminalObservationId:'terminal',terminalCutHash:'b'.repeat(64),monitorRevision:'monitor-revision'};
 const first=externalFact({id:'entry-fact',sourceId:'entry-source',registryId:'camera-a',incidentId:'entry-incident',episodeId:'entry-episode',domainClass:'security',location:p.location,firstSeenAt:T0,occurredAt:T0,clockErrorMs:1});
 const second=externalFact({id:'loss-fact',sourceId:'loss-source',registryId:'camera-b',incidentId:'loss-incident',episodeId:'loss-episode',domainClass:'health',location:p.location,
  firstSeenAt:T0+240000,occurredAt:T0+240001+span,clockErrorMs:1,status:'observed_interval',historicalCoverage:refs});
 const proof=ExternalHistoricalCoverageProofSchema.parse({contractVersion:'alerts.response.historical-coverage-proof.v1',quality:'immutable_observed_interval',
  tenantId:p.tenantId,registryId:second.registryId,factId:second.id,factHash:policyHash(second),...refs,positiveSince:T0+240001,confirmedThrough:second.occurredAt,maxGapMs:10000,clockErrorMs:1});
 const state:CaseState={id:'case',policyId:p.policyId,revision:p.revision,tenantId:p.tenantId,locationKey:'location',openedAt:T0,updatedAt:second.occurredAt,status:'active',version:1,
  facts:[first,second],stages:{},registryIds:['camera-a','camera-b'],acknowledged:false,timerGeneration:1};
 const now=second.occurredAt+1,coverage=new Map<string,PolicyCoverageProof>([[second.id,proof]]);
 return{p,first,second,proof,state,now,coverage};
}
describe('immutable observed interval and combined event delay duration',()=>{
 it('uses one genuine occurrence per event to qualify within five minutes and a separately confirmed sixty seconds',()=>{
  const e=example();expect(ResponsePolicyV1Schema.parse(e.p)).toEqual(e.p);expect(durationSelectors(e.p.stages[0].condition)).toEqual(['loss']);
  expect(verifiedHistoricalCoverage(e.p,e.second,e.proof,e.now)).toBe(true);
  const result=evaluateResponsePolicy(e.p,e.state,e.now,e.coverage);expect(result.decisions).toHaveLength(1);
  expect(result.decisions[0].factIds).toEqual([e.first.id,e.second.id]);expect(new Set(result.decisions[0].factIds).size).toBe(2);
 });
 it('does not manufacture a sixtieth second from a recovered fifty-nine-second interval',()=>{
  const e=example(59000);e.second.status='closed';e.second.closedAt=e.second.occurredAt+1;e.proof.factHash=policyHash(e.second);
  expect(evaluateResponsePolicy(e.p,e.state,e.now,e.coverage).decisions).toHaveLength(0);
 });
 it.each(['tenant','camera','fact-hash','terminal','monitor','gap','clock'] as const)('rejects a mismatched or uncertified historical proof: %s',kind=>{
  const e=example();if(kind==='tenant')e.proof.tenantId='foreign';if(kind==='camera')e.proof.registryId='foreign';if(kind==='fact-hash')e.proof.factHash='0'.repeat(64);
  if(kind==='terminal')e.proof.terminalCutHash='c'.repeat(64);if(kind==='monitor')e.proof.monitorRevision='changed';if(kind==='gap')e.proof.maxGapMs=e.p.maxGapMs+1;if(kind==='clock')e.proof.clockErrorMs=e.p.maxClockErrorMs+1;
  expect(evaluateResponsePolicy(e.p,e.state,e.now,e.coverage).decisions).toHaveLength(0);
 });
 it('retains historical evidence while freshness prevents an overdue live decision',()=>{
  const e=example();const result=evaluateResponsePolicy(e.p,e.state,e.now+e.p.allowedLatenessMs+1,e.coverage);
  expect(result.decisions).toHaveLength(0);expect(result.state.facts).toEqual(e.state.facts);
 });
 it('requires the external historical discriminant and preserves legacy condition serialization',()=>{
  const e=example();expect(PolicyFactSchema.safeParse({...e.second,status:'active'}).success).toBe(false);
  expect(PolicyFactSchema.safeParse({...e.second,kind:'rule'}).success).toBe(false);
  expect(PolicyFactSchema.safeParse({...e.second,historicalCoverage:undefined}).success).toBe(false);
  const condition=e.p.stages[0].condition;if(condition.kind!=='expression'||condition.root.kind!=='event_delay')throw new Error('fixture');
  delete condition.root.secondMinimumDurationMs;const parsed=ResponsePolicyV1Schema.parse(e.p);expect(parsed).toEqual(e.p);expect(policyHash(parsed)).toBe(policyHash(e.p));
 });
});
