import {of} from 'rxjs';
import {PolicyCoverageMonitor} from './policy-coverage-monitor';
import type {PolicyCoverageMonitor as Monitor} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
/** Mapping-only fixture: journal, clock, owner RPC and Alerts transport are synthetic. No provider pass. */
describe('observed coverage original SOURCE transport',()=>{
 const monitor:Monitor={version:1,tenantId:'tenant-a',policyId:'policy-a',policyRevision:1,policyHash:'a'.repeat(64),sourceId:'approved-a',sourceRevision:2,sourceName:'Observed gate coverage',typeKey:'camera-health',registryId:'camera-a',siteId:'site-a',monitorRevision:'b'.repeat(64)};
 const scope={tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a'},oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
 let owner:PolicyCoverageMonitor,send:jest.Mock,state:Record<string,unknown>,current:Monitor[];
 beforeEach(()=>{process.env.INTERNAL_SERVICE_TOKEN='fixture-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;owner=Object.create(PolicyCoverageMonitor.prototype);send=jest.fn(()=>of({data:{status:'accepted'}}));current=[monitor];
   state={observation:{state:'not_ready',scope},episodeId:'episode-a'};
   const opening={observationId:'opening-a',cutHash:'c'.repeat(64),lastGood:{lowerAt:1000,upperAt:1002},firstBad:{lowerAt:2000,upperAt:2002},observation:{scope}};
   Reflect.set(owner,'observer',{lastStreamVersion:async()=>7,sample:async()=>state,opening:async()=>opening});Reflect.set(owner,'monitors',async()=>current);Reflect.set(owner,'alerts',{send});
 });
 afterEach(()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;});
 it('replays the same immutable opening identity and leaves severity/camera resolution to the actual Alerts owner',async()=>{
   await owner.observeMonitor(monitor);await owner.observeMonitor(monitor);expect(send).toHaveBeenCalledTimes(2);expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
   const [command,request]=send.mock.calls[0];expect(command).toEqual({cmd:'alerts.create'});expect(request.body).toMatchObject({cameraId:'camera-a',ts:2000,type:'camera-health',payload:{policyCoverage:{sourceId:'approved-a',sourceRevision:2,openingObservationId:'opening-a',openingCutHash:'c'.repeat(64),meaning:'observed_stream_readiness_loss'}}});
   expect(request.body).not.toHaveProperty('severity');expect(request.body).not.toHaveProperty('agentId');expect(request.body).not.toHaveProperty('siteId');
 });
 it.each(['unknown','ready','withdrawn','wrong_site'] as const)('emits no SOURCE for %s',async variant=>{
   if(variant==='unknown'||variant==='ready')state.observation={state:variant,scope};if(variant==='withdrawn')current=[];if(variant==='wrong_site')state.observation={state:'not_ready',scope:{...scope,siteId:'foreign'}};
   await owner.observeMonitor(monitor);expect(send).not.toHaveBeenCalled();
 });
});
