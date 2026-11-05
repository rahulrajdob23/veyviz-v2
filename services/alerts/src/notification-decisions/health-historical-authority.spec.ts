import type {Connection} from 'mongoose';
import {policy,externalFact,T0} from '../response-policy/response-policy.test-fixtures';
import {policyHash} from '../response-policy/response-policy.contract';
import {HealthHistoricalAuthority} from './health-historical-authority';
describe('historical health local authorization',()=>{
 const previous=process.env.I3_HEALTH_PATH_QUALIFIED;
 beforeEach(()=>{process.env.I3_HEALTH_PATH_QUALIFIED='true';});
 afterAll(()=>{if(previous===undefined)delete process.env.I3_HEALTH_PATH_QUALIFIED;else process.env.I3_HEALTH_PATH_QUALIFIED=previous;});
 it('rechecks the same approval and source in the actual evaluation transaction',async()=>{
  const selected=policy();selected.location={kind:'camera',id:'camera-b',siteId:'site',revision:'r1'};
  selected.selectors=[{id:'health',kind:'external_alert',sourceId:'source',domainClass:'health',registryIds:['camera-b']}];
  selected.stages=[{id:'medium',severity:'medium',requires:[],condition:{kind:'occurrence',selectorId:'health'},routeRefs:['controlled-sink']}];
  const approval={sourceId:'source',definition:{kind:'coverage_observation',domainClass:'health',typeKey:'camera-health',location:selected.location}};
  const marker={openingObservationId:'opening',openingCutHash:'a'.repeat(64),terminalObservationId:'terminal',terminalCutHash:'b'.repeat(64),monitorRevision:policyHash(approval)};
  const fact=externalFact({id:'health-fact',sourceId:'source',tenantId:'tenant',registryId:'camera-b',incidentId:'incident',episodeId:'episode',domainClass:'health',location:selected.location,
   status:'observed_interval',occurredAt:T0+2000,firstSeenAt:T0,originalSeverity:'high',sourceRevision:'1',openingSourceId:'event',historicalCoverage:marker});
  const reference={kind:'source_actionable',contractVersion:'alerts.source-actionable.v1',tenantId:'tenant',registryId:'camera-b',id:'source-fact',hash:'c'.repeat(64)};
  const proof={contractVersion:'alerts.response.historical-coverage-proof.v1',quality:'immutable_observed_interval',tenantId:'tenant',registryId:'camera-b',factId:fact.id,factHash:policyHash(fact),...marker,
   positiveSince:T0,confirmedThrough:T0+2000,maxGapMs:1000,clockErrorMs:1};
  const record={version:1,reference,fact,proof},session={inTransaction:()=>true},tx={session,get:jest.fn(async(kind:string)=>kind==='head'?{enabled:true,publishedRevision:1}:kind==='revision'?selected:record)};
  const current=jest.fn(async()=>approval),source=jest.fn(async()=>({tenantId:'tenant',registryId:'camera-b',incidentId:'incident',eventId:'event',sourceRevision:1,severity:'high',typeKey:'camera-health'}));
  const query={readConcern(){return this;},lean(){return this;},exec:async()=>({data:record})};
  const owner=new HealthHistoricalAuthority({model:()=>({findOne:()=>query})} as unknown as Connection,{current} as never,{readCurrentInSession:source} as never,()=>T0);
  const prepared=await owner.prepare(selected,reference.id,marker.terminalCutHash);expect(prepared).not.toBeNull();
  expect(await owner.assertCurrent(tx as never,prepared!.input)).toBe(true);
  expect(await owner.assertCurrent(tx as never,structuredClone(prepared!.input))).toBe(true);
  expect(await owner.assertCurrent(tx as never,{...prepared!.input,validUntil:prepared!.input.validUntil+1})).toBe(false);
  current.mockResolvedValueOnce(null as never);expect(await owner.assertCurrent(tx as never,prepared!.input)).toBe(false);
  process.env.I3_HEALTH_PATH_QUALIFIED='false';expect(await owner.assertCurrent(tx as never,prepared!.input)).toBe(false);expect(await owner.prepare(selected,reference.id,marker.terminalCutHash)).toBeNull();
  expect(source).toHaveBeenCalled();
 });
});
