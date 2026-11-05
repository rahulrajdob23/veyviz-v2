import {MeasurementV2Service} from './measurement-v2.service';
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {POLICY_COVERAGE_DELIVERY_MODEL} from '../models/policy-coverage-delivery.model';
import {POLICY_COVERAGE_CURRENT_MODEL,POLICY_COVERAGE_JOURNAL_MODEL} from '../models/policy-coverage-observation.model';
import {POLICY_COVERAGE_DELIVERY_MODEL,PolicyCoverageDeliverySchema} from '../models/policy-coverage-delivery.model';
import {MEASUREMENT_V2_DURABLE_MODELS} from '../models/measurement-v2.model';
import {PolicyCoverageObserver} from './policy-coverage-observer';
import {markMeasurementTenantPurged} from './measurement-tenant-fence';
import type {PolicyCoverageObservation} from '@veyviz/contracts/dist/policy-coverage-observation-v1';
import type {KernelClockSample} from './capture-clock-sample';
const uri=(()=>{const v=process.env.ANALYTICS_INTEGRATION_MONGO_URI;if(!v||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');return v;})();
/** Real Mongo journal, restart/CAS and tenant purge. Gateway/readiness/kernel fixtures are synthetic, never provider proof. */
describe('durable per-camera observed coverage evidence',()=>{
 let connection:Connection,owner:PolicyCoverageObserver,state:PolicyCoverageObservation['state'],at:number,boot:string,readCount:number;
 const dbName=`i3_coverage_${randomUUID().replaceAll('-','')}`,T0=1700000000000,input={version:1 as const,tenantId:'tenant-a',registryId:'camera-a',expectedStreamPolicyVersion:1};
 const scope={tenantId:'tenant-a',registryId:'camera-a',siteId:'site-a',agentId:'connector-a',cameraId:'short-a',streamPolicyVersion:1,streamPolicyHash:'a'.repeat(64),variant:'sd' as const,expectedPublishing:'continuous' as const};
 const kernel=async():Promise<KernelClockSample>=>{const offset=readCount++%2,ms=at+offset;return {version:1,state:'synchronized',bootId:boot,realtimeNs:String(BigInt(ms)*1000000n),monotonicBeforeNs:String(BigInt(ms-T0+1000)*1000000n),monotonicAfterNs:String(BigInt(ms-T0+1000)*1000000n+10n),maxErrorUs:1,precisionUs:0,resolutionNs:1};};
 const port={observe:async()=>state==='unknown'?{version:1 as const,tenantId:input.tenantId,registryId:input.registryId,state,reason:'control_unavailable' as const}:{version:1 as const,tenantId:input.tenantId,registryId:input.registryId,state,scope}};
 beforeAll(async()=>{connection=await createConnection(uri,{dbName}).asPromise();for(const model of MEASUREMENT_V2_DURABLE_MODELS)await connection.model(model.name,model.schema).createIndexes();await (connection.models[POLICY_COVERAGE_DELIVERY_MODEL]??connection.model(POLICY_COVERAGE_DELIVERY_MODEL,PolicyCoverageDeliverySchema)).createIndexes();},30000);
 beforeEach(async()=>{for(const model of Object.values(connection.models))await model.deleteMany({});state='ready';at=T0;boot='11111111-1111-4111-8111-111111111111';readCount=0;owner=new PolicyCoverageObserver(connection,port,kernel);});
 afterAll(async()=>{if(connection){try{if(connection.name!==dbName||!/^i3_coverage_[a-f0-9]{32}$/.test(dbName))throw new Error('foreign_cleanup_refused');await connection.dropDatabase();}finally{await connection.close();}}});
 it('retains one observed loss onset and distinct confirmation through process-owner restart',async()=>{
   const good=await owner.sample(input);state='not_ready';at+=20000;const bad=await owner.sample(input);expect(bad.lastGood).toEqual(good.bound);expect(bad.firstBad).toEqual(bad.bound);expect(bad.episodeId).toBeDefined();
   owner=new PolicyCoverageObserver(connection,port,kernel);at+=20000;const continuing=await owner.sample(input);expect(continuing.episodeId).toBe(bad.episodeId);expect(continuing.firstBad).toEqual(bad.firstBad);expect(continuing.openingObservationId).toBe(bad.observationId);expect(await owner.opening(continuing)).toEqual(bad);expect(continuing.confirmedThrough?.lowerAt).toBeGreaterThan(bad.firstBad!.upperAt);
   expect(await connection.model(POLICY_COVERAGE_JOURNAL_MODEL).countDocuments()).toBe(3);expect(await owner.current(input)).toEqual(continuing);
 });
 it('atomically enqueues the original opening only after the same approved epoch observed ready and not-ready',async()=>{
   const monitor={version:1,tenantId:'tenant-a',policyId:'policy-a',policyRevision:1,policyHash:'b'.repeat(64),sourceId:'approved-a',sourceRevision:1,sourceName:'Camera health',typeKey:'camera-health',registryId:'camera-a',siteId:'site-a',monitorRevision:'c'.repeat(64)};
   const epoch={sourceId:monitor.sourceId,sourceRevision:monitor.sourceRevision,monitorRevision:monitor.monitorRevision};
   await owner.sample(input,[epoch],[monitor]);state='not_ready';at+=10000;const bad=await owner.sample(input,[epoch],[monitor]);
   const row=await connection.model<{tenantId:string;registryId:string;sourceId:string;episodeId:string;data:unknown}>(POLICY_COVERAGE_DELIVERY_MODEL).findOne({tenantId:input.tenantId}).lean().exec();
   expect(row).toMatchObject({tenantId:input.tenantId,registryId:input.registryId,sourceId:monitor.sourceId,episodeId:bad.episodeId,data:{status:'opening_pending',openingObservationId:bad.observationId,openingCutHash:bad.cutHash}});
   await markMeasurementTenantPurged(connection,input.tenantId);at+=10000;await expect(owner.sample(input,[epoch],[monitor])).rejects.toThrow('measurement_tenant_purged');
   expect(await connection.model(POLICY_COVERAGE_DELIVERY_MODEL).countDocuments()).toBe(1);
 });
 it.each(['control','gap','boot'] as const)('breaks continuity for %s and never restarts a loss from already absent',async variant=>{
   await owner.sample(input);state='not_ready';at+=20000;const bad=await owner.sample(input);expect(bad.episodeId).toBeDefined();
   if(variant==='control'){state='unknown';at+=10000;await owner.sample(input);state='not_ready';}
   if(variant==='gap')at+=40000;else at+=10000;if(variant==='boot')boot='22222222-2222-4222-8222-222222222222';
   const held=await owner.sample(input);expect(held.episodeId).toBeUndefined();expect(held.firstBad).toBeUndefined();expect(held.unknownGap).toBeDefined();
   at+=10000;expect((await owner.sample(input)).episodeId).toBeUndefined();state='ready';at+=10000;await owner.sample(input);state='not_ready';at+=10000;expect((await owner.sample(input)).episodeId).not.toBe(bad.episodeId);
 });
 it('records recovery without calling it continuing loss and isolates foreign current reads',async()=>{
   await owner.sample(input);state='not_ready';at+=10000;await owner.sample(input);state='ready';at+=10000;const recovered=await owner.sample(input);expect(recovered.recovery).toEqual(recovered.bound);expect(recovered.firstBad).toBeUndefined();
   expect(await owner.current({...input,tenantId:'foreign'})).toBeNull();expect(await owner.current({...input,expectedStreamPolicyVersion:2})).toBeNull();
 });
 it('rejects altered current cuts and preserves the existing tenant purge tombstone',async()=>{
   await owner.sample(input);await connection.model(POLICY_COVERAGE_CURRENT_MODEL).updateOne({tenantId:input.tenantId},{$set:{'data.previousHash':'b'.repeat(64)}});await expect(owner.current(input)).rejects.toThrow('cut_tampered');
   await markMeasurementTenantPurged(connection,input.tenantId);at+=10000;await expect(owner.sample(input)).rejects.toThrow('measurement_tenant_purged');expect(await connection.model(POLICY_COVERAGE_JOURNAL_MODEL).countDocuments()).toBe(1);
 });
 it('actual existing Analytics purge owner deletes both new collections, preserves foreign rows and refuses resurrection',async()=>{
   await owner.sample(input);await connection.model(POLICY_COVERAGE_CURRENT_MODEL).create({tenantId:'foreign',registryId:'camera-a',sequence:1,data:{fixture:true}});
   await connection.model(POLICY_COVERAGE_JOURNAL_MODEL).create({tenantId:'foreign',registryId:'camera-a',sequence:1,observationId:randomUUID(),data:{fixture:true}});
   await connection.model(POLICY_COVERAGE_DELIVERY_MODEL).create([input.tenantId,'foreign'].map(tenantId=>({tenantId,registryId:'camera-a',sourceId:'health',episodeId:'episode',sequence:1,nextAttemptAt:new Date(),data:{fixture:true}})));
   const result=await new MeasurementV2Service(connection).purgeTenant(input.tenantId);expect(result.policyCoverageCurrent).toBe(1);expect(result.policyCoverageJournal).toBe(1);expect(result.policyCoverageDelivery).toBe(1);
   expect(await connection.model(POLICY_COVERAGE_DELIVERY_MODEL).countDocuments({tenantId:input.tenantId})).toBe(0);expect(await connection.model(POLICY_COVERAGE_DELIVERY_MODEL).countDocuments({tenantId:'foreign'})).toBe(1);
   expect(await connection.model(POLICY_COVERAGE_CURRENT_MODEL).countDocuments({tenantId:'foreign'})).toBe(1);expect(await connection.model(POLICY_COVERAGE_JOURNAL_MODEL).countDocuments({tenantId:'foreign'})).toBe(1);
   expect(await connection.model('MeasurementWorkFence').countDocuments({tenantId:input.tenantId,kind:'tenant_control',state:'purged'})).toBe(1);
   at+=10000;await expect(owner.sample(input)).rejects.toThrow('measurement_tenant_purged');
 });

});
