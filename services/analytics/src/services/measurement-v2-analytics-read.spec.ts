import {MeasurementV2Service} from './measurement-v2.service';
import {MeasurementConfigProjectionEntity} from '../models/measurement-v2.model';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import type {MeasurementConfigProjectionV2} from '@veyviz/shared/dist/domain/measurement-v2';
import {Types} from 'mongoose';
async function collect<T>(rows:AsyncIterable<T>){const result:T[]=[];for await(const row of rows)result.push(row);return result;}

describe('Measurement V2 analytics reads',()=>{
  const oldEnv={...process.env};
  beforeEach(()=>{process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';});
  afterAll(()=>{process.env=oldEnv;});
  function fixture(){
    const p=projectionFixture() as MeasurementConfigProjectionV2;p.rules=[];p.geometryRevisionIdByRuleId={};
    p.bindings=p.bindings.map(b=>({...b,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true}));
    const observation=(index:number,value:number)=>{
      const b=p.bindings[index];return {geometryId:b.geometryId,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,objectClass:b.objectClass,measurementKind:b.measurementKind,...(index?{occupancy:value}:{queueDepth:value})};
    };
    const states=p.bindings.map((b,index)=>({tenantId:p.tenantId,registryId:p.registryId,geometryId:b.geometryId,measurementKind:b.measurementKind,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,projectionSeq:p.projectionSeq,analyticsEnabled:true,occurredAt:Date.now()-1000,observation:observation(index,index?0:8)}));
    const history=states.map((s,index)=>({...s,eventId:`event-${index}`}));
    const tables={ [MeasurementConfigProjectionEntity.name]:[{tenantId:p.tenantId,registryId:p.registryId,projection:p}],MeasurementCurrentState:states,MeasurementHistory:history };
    const models=Object.fromEntries(Object.entries(tables).map(([name,rows])=>[name,{find:jest.fn().mockImplementation(()=>({lean:async()=>rows,sort:()=>({lean:()=>({cursor:()=>({async *[Symbol.asyncIterator](){yield* rows;},close:async()=>{}})})})}))}]));
    return {p,states,history,models,service:new MeasurementV2Service({model:(name:string)=>models[name]} as never)};
  }
  it('reads rule-OFF binding-ON sibling measurements independently and preserves measured zero',async()=>{
    const {service}=fixture();
    const rows=await service.readCurrentAnalytics('tenant-a',['resource-a']);
    expect(rows.map(r=>[r.measurementBindingId,r.value])).toEqual([['queue',8],['crowd',0]]);
    expect(new Set(rows.map(r=>r.id)).size).toBe(2);
    expect(rows.every(r=>r.bindingRevisionId&&r.bindingHash)).toBe(true);
  });
  it.each([0,300])('retains the recorded %s and time after freshness expires, including a new reader',async value=>{
    const {service,states,models,p}=fixture();
    const at=Date.parse('2026-09-06T07:00:00.000Z');
    const recorded=states[1].observation;
    if(!('occupancy' in recorded))throw new Error('Expected the occupancy fixture');
    states[1].occurredAt=at;recorded.occupancy=value;
    const readAt=at+Math.max(314_000,p.bindings[1].freshnessThresholdSeconds*1000+1);
    expect((await service.readCurrentAnalytics('tenant-a',['resource-a'],readAt)).find(r=>r.measurementBindingId==='crowd'))
      .toMatchObject({value:null,occurredAt:at});
    const cold=new MeasurementV2Service({model:(name:string)=>models[name]} as never);
    const retained=(await cold.readLastRecordedAnalytics('tenant-a',['resource-a'],readAt)).find(r=>r.measurementBindingId==='crowd');
    expect(retained).toMatchObject({value,occurredAt:at,quality:'stale',
      bindingRevisionId:p.bindings[1].bindingRevisionId,bindingHash:p.bindings[1].bindingHash,projectionSeq:p.projectionSeq});
    states[1].occurredAt=readAt;recorded.occupancy=7;
    expect((await cold.readLastRecordedAnalytics('tenant-a',['resource-a'],readAt)).find(r=>r.measurementBindingId==='crowd'))
      .toMatchObject({value:7,occurredAt:readAt,quality:'good'});
  });
  it.each([
    ['old projection',{projectionSeq:0}],['wrong revision',{bindingRevisionId:'old'}],
    ['wrong hash',{bindingHash:'sha256:wrong'}],['wrong tenant',{tenantId:'foreign'}],
    ['wrong camera',{registryId:'foreign'}],['disabled stored visibility',{analyticsEnabled:false}],
    ['future',{occurredAt:Date.parse('2026-09-07T07:00:00.000Z')}],
    ['invalid time',{occurredAt:NaN}],['unscoped observation',{observation:{measurementKind:'occupancy',occupancy:99}}],
  ])('never resurrects %s evidence as a last recorded value',async(_name,patch)=>{
    const {service,states}=fixture();states[1].occurredAt=Date.parse('2026-09-06T07:00:00.000Z');Object.assign(states[1],patch);
    expect((await service.readLastRecordedAnalytics('tenant-a',['resource-a'],Date.parse('2026-09-06T07:10:00.000Z')))
      .find(r=>r.measurementBindingId==='crowd')?.value).toBeNull();
  });
  it('retains no values for disabled, withdrawn, foreign or analytics-OFF last-recorded sources',async()=>{
    const {service,p}=fixture();p.bindings[0].enabled=false;p.bindings[1].currentAnalyticsEnabled=false;
    expect((await service.readLastRecordedAnalytics('tenant-a',['resource-a'])).every(r=>r.value===null&&!r.observation)).toBe(true);
    expect(await service.readLastRecordedAnalytics('tenant-b',['resource-a'])).toEqual([]);
    expect(await service.readLastRecordedAnalytics('tenant-a',['foreign-resource'])).toEqual([]);
    p.bindings=[];
    expect((await service.readLastRecordedAnalytics('tenant-a',['resource-a'])).every(r=>r.value===null&&!r.enabled)).toBe(true);
  });
  it.each([
    ['stale',{occurredAt:Date.now()-120_000}],['future',{occurredAt:Date.now()+180_000}],
    ['old projection',{projectionSeq:0}],['wrong revision',{bindingRevisionId:'old'}],
    ['wrong hash',{bindingHash:'sha256:wrong'}],['disabled stored visibility',{analyticsEnabled:false}],
    ['wrong observation',{observation:{measurementKind:'occupancy',occupancy:99}}],
  ])('makes %s current evidence unavailable',async(_name,patch)=>{
    const {service,states}=fixture();Object.assign(states[1],patch);
    expect((await service.readCurrentAnalytics('tenant-a',['resource-a'])).find(r=>r.measurementBindingId==='crowd')?.value).toBeNull();
  });
  it('withholds disabled/current-OFF/withdrawn values without exposing stale observations',async()=>{
    const {service,p}=fixture();p.bindings[0].enabled=false;p.bindings[1].currentAnalyticsEnabled=false;
    let rows=await service.readCurrentAnalytics('tenant-a',['resource-a']);
    expect(rows.every(r=>r.value===null&&!r.observation)).toBe(true);
    p.bindings=[];p.geometryRevisionIdByMeasurementBindingId={};
    rows=await service.readCurrentAnalytics('tenant-a',['resource-a']);
    expect(rows).toHaveLength(2);expect(rows.every(r=>!r.enabled&&r.value===null)).toBe(true);
  });
  it('reads history when current visibility is OFF and keeps the original historical revision/hash',async()=>{
    const {service,p,history}=fixture();p.bindings[1].currentAnalyticsEnabled=false;
    history[1].bindingRevisionId='historical-revision';history[1].observation.bindingRevisionId='historical-revision';
    const rows=await collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,Date.now(),'crowd'));
    expect(rows).toHaveLength(1);expect(rows[0]).toMatchObject({value:0,bindingRevisionId:'historical-revision'});
    expect(rows[0]).not.toHaveProperty('projectionSeq');expect(rows[0]).not.toHaveProperty('calibrationVersion');
    p.bindings[1].historyAnalyticsEnabled=false;
    p.bindings=[];process.env.MEASUREMENT_V2_INGEST_ENABLED='false';
    history[1].observation.objectClass='vehicle';
    expect(await collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,Date.now(),'crowd'))).toEqual([expect.objectContaining({value:0,objectClass:'vehicle',bindingRevisionId:'historical-revision'})]);
  });
  it('scopes both stores by exact tenant/canonical camera and fails closed for empty or foreign scopes',async()=>{
    const {service,models}=fixture();
    expect(await service.readCurrentAnalytics('tenant-a',[])).toEqual([]);
    expect(await service.readCurrentAnalytics('tenant-b',['resource-a'])).toEqual([]);
    expect(await service.readCurrentAnalytics('tenant-a',['foreign-resource'])).toEqual([]);
    await collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,Date.now()));
    expect(models.MeasurementHistory.find).toHaveBeenCalledWith(expect.objectContaining({tenantId:'tenant-a',registryId:{$in:['resource-a']}}));
    process.env.MEASUREMENT_V2_INGEST_ENABLED='false';
    expect((await service.readCurrentAnalytics('tenant-a',['resource-a'])).every(r=>r.value===null)).toBe(true);
    expect((await service.readLastRecordedAnalytics('tenant-a',['resource-a'])).every(r=>r.value===null)).toBe(true);
    expect(await collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,Date.now()))).toHaveLength(2);
  });
  it('bounds dashboard history by immutable site and canonical camera while preserving the original revision and zero',async()=>{
    const {service,p,history,models}=fixture();
    const at=history[1].occurredAt,id=new Types.ObjectId();
    const owned={...history[1],_id:id,siteId:p.siteId,calibrationVersion:1,projectionSeq:1};
    const cursor={async *[Symbol.asyncIterator](){yield* [owned,{...owned,siteId:'foreign'},{...owned,tenantId:'tenant-b'},{...owned,siteId:undefined}];},close:jest.fn()};
    const query={sort:jest.fn().mockReturnThis(),limit:jest.fn().mockReturnThis(),maxTimeMS:jest.fn().mockReturnThis(),readConcern:jest.fn().mockReturnThis(),lean:()=>({cursor:()=>cursor})};
    models.MeasurementHistory.find.mockReturnValue(query);
    p.bindings[1].bindingRevisionId='today-is-different';
    const after={occurredAt:at+1,id:new Types.ObjectId().toHexString()};
    const rows=await collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,at+1000,undefined,{siteId:p.siteId,limit:2,after}));
    expect(rows).toEqual([expect.objectContaining({value:0,historyId:id.toHexString(),siteId:p.siteId,calibrationVersion:1,projectionSeq:1,bindingRevisionId:owned.bindingRevisionId,bindingHash:owned.bindingHash})]);
    expect(models.MeasurementHistory.find).toHaveBeenCalledWith(expect.objectContaining({tenantId:'tenant-a',siteId:p.siteId,registryId:{$in:['resource-a']},measurementKind:'occupancy','observation.objectClass':'person',$or:[{occurredAt:{$lt:after.occurredAt}},{occurredAt:after.occurredAt,_id:{$lt:new Types.ObjectId(after.id)}}]}));
    expect(query.sort).toHaveBeenCalledWith({occurredAt:-1,_id:-1});expect(query.limit).toHaveBeenCalledWith(2);expect(query.maxTimeMS).toHaveBeenCalledWith(3000);
    expect(query.readConcern).toHaveBeenCalledWith('majority');
    expect(cursor.close).toHaveBeenCalledTimes(1);
  });
  it('rejects malformed or unbounded dashboard history paging before reading a store',async()=>{
    const {service,models}=fixture();
    await expect(collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,1000,undefined,{siteId:'site-a',limit:502}))).rejects.toThrow('Invalid analytics history page');
    await expect(collect(service.readAnalyticsHistory('tenant-a',['resource-a'],0,1000,undefined,{siteId:'site-a',limit:1,after:{occurredAt:500,id:'invalid'}}))).rejects.toThrow('Invalid analytics history page');
    expect(models.MeasurementHistory.find).not.toHaveBeenCalled();
  });
});
