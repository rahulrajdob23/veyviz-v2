import {AnalyticsQueriesService} from './analytics-queries.service';
import {MeasurementV2Service} from './measurement-v2.service';
import {MeasurementConfigProjectionEntity} from '../models/measurement-v2.model';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import type {MeasurementConfigProjectionV2} from '@veyviz/shared/dist/domain/measurement-v2';

describe('Analytics queries consume canonical V2 measurements',()=>{
  const oldEnv={...process.env};
  beforeEach(()=>{process.env.MEASUREMENT_V2_INGEST_ENABLED='true';process.env.MEASUREMENT_V2_RULE_ENGINE_MODE='active';process.env.MEASUREMENT_V2_TENANT_ALLOWLIST='tenant-a';});
  afterAll(()=>{process.env=oldEnv;});
  function fixture(){
    const p=projectionFixture() as MeasurementConfigProjectionV2;
    p.rules=[];p.geometryRevisionIdByRuleId={};
    p.bindings=p.bindings.map(b=>({...b,currentAnalyticsEnabled:true,historyAnalyticsEnabled:true}));
    const now=Date.now()-1000;
    const states=p.bindings.map((b,index)=>({tenantId:p.tenantId,registryId:p.registryId,geometryId:b.geometryId,measurementKind:b.measurementKind,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,projectionSeq:p.projectionSeq,analyticsEnabled:true,occurredAt:now,
      observation:{geometryId:b.geometryId,measurementKind:b.measurementKind,objectClass:b.objectClass,measurementBindingId:b.measurementBindingId,bindingRevisionId:b.bindingRevisionId,bindingHash:b.bindingHash,...(index?{occupancy:0}:{queueDepth:8})}}));
    const history=states.map((s,index)=>({...s,eventId:`event-${index}`}));
    const lean=(rows:unknown)=>({select:jest.fn().mockReturnValue({lean:async()=>rows}),lean:async()=>rows});
    // Apply the query predicates used by these readers so mocks cannot inject an
    // authorized identity or return legacy rows outside the requested scope.
    const matches=(row:Record<string,unknown>,filter:Record<string,unknown>):boolean=>Object.entries(filter).every(([key,value])=>{
      if(key==='$or')return (value as Record<string,unknown>[]).some(part=>matches(row,part));
      if(value&&typeof value==='object'&&'$in' in value)return (value.$in as unknown[]).includes(row[key]);
      if(value&&typeof value==='object'&&'$exists' in value)return (row[key]!==undefined)===value.$exists;
      return row[key]===value;
    });
    const tables={ [MeasurementConfigProjectionEntity.name]:[{tenantId:p.tenantId,registryId:p.registryId,projection:p}],MeasurementCurrentState:states,MeasurementHistory:history };
    const models=Object.fromEntries(Object.entries(tables).map(([name,rows])=>[name,{find:jest.fn().mockImplementation(()=>({...lean(rows),sort:()=>({lean:()=>({cursor:()=>({async *[Symbol.asyncIterator](){yield* rows;},close:async()=>{}})})})}))}]));
    const owner=new MeasurementV2Service({model:(name:string)=>models[name]} as never);
    const cameras=[{tenantId:'tenant-a',id:'resource-a',cameraId:'local-a',siteId:'site-a',agentId:'floor-a',zoneLabel:'Gate'}];
    const legacy=[{tenantId:'tenant-a',id:'ai:resource-a:geometry-a:1:person:queue_zone',registryId:'resource-a',cameraId:'resource-a',polygonId:'geometry-a',objectClass:'person',label:'Gate count',type:'perimeter',latestCount:99,lastUpdated:now},
      {tenantId:'tenant-a',id:'legacy-unrelated',cameraId:'resource-a',label:'Other area',type:'perimeter',latestCount:3,lastUpdated:now}];
    const perimeter={find:jest.fn().mockImplementation((filter:Record<string,unknown>)=>lean(legacy.filter(row=>matches(row,filter)))),findOne:jest.fn().mockReturnValue(lean(null))};
    const events={aggregate:jest.fn().mockResolvedValue([])};
    const cameraModel={find:jest.fn().mockImplementation((filter:Record<string,unknown>)=>lean(cameras.filter(row=>matches(row,filter)))),findOne:jest.fn().mockImplementation((filter:Record<string,unknown>)=>lean(cameras.find(row=>matches(row,filter))??null))};
    const service=new AnalyticsQueriesService(perimeter as never,events as never,{aggregate:async()=>[]} as never,{find:()=>lean([])} as never,cameraModel as never,{} as never,{} as never,{} as never,{} as never,{} as never,undefined,owner);
    return {service,p,states,history,cameras,legacy,perimeter,events,cameraModel};
  }
  it('shows two explicit binding rows with rule OFF, real zero, supported category and readable labels',async()=>{
    const {service}=fixture();
    const result=await service.getCameraAnalytics('tenant-a','resource-a',['resource-a']);
    expect(result.livePerimeters).toHaveLength(3);
    expect(result.livePerimeters).toEqual(expect.arrayContaining([
      expect.objectContaining({measurementBindingId:'crowd',directReading:0,occupancy:0,status:'available',category:'Common Area',name:'Gate count'}),
      expect.objectContaining({measurementBindingId:'queue',directReading:8,queueDepth:8,status:'available'}),
      expect.objectContaining({id:'legacy-unrelated',directReading:3}),
    ]));
    expect(result.livePerimeters.some(r=>r.directReading===99)).toBe(false);
    expect(result.configSummary.totalPerimeters).toBe(3);
  });
  it('makes stale or current-OFF values unavailable while retaining independent siblings',async()=>{
    const {service,p,states}=fixture();p.bindings[0].currentAnalyticsEnabled=false;states[1].occurredAt=Date.now()-120_000;
    const result=await service.getCameraAnalytics('tenant-a','resource-a',['resource-a']);
    expect(result.livePerimeters.filter(r=>r.id.startsWith('measurement-v2:')).every(r=>r.directReading===null&&r.status==='unavailable')).toBe(true);
    expect(result.livePerimeters.find(r=>r.id==='legacy-unrelated')?.directReading).toBe(3);
  });
  it('uses canonical camera/site scope and denies foreign IDs and ambiguous transport aliases',async()=>{
    const {service,cameras}=fixture();
    cameras.push({...cameras[0],id:'foreign-resource',cameraId:'foreign-local',siteId:'site-b'});
    expect((await service.getCameraAnalytics('tenant-a','foreign-resource',['resource-a'])).livePerimeters).toEqual([]);
    const directory=await service.getDirectory('tenant-a',undefined,['resource-a'],'site-b');
    expect(directory.perimeters.some(r=>r.id.startsWith('measurement-v2:'))).toBe(false);
    cameras[1].cameraId='local-a';
    const ambiguous=await service.getCameraAnalytics('tenant-a','local-a',['resource-a','foreign-resource']);
    expect(ambiguous.livePerimeters.some(r=>r.id.startsWith('measurement-v2:'))).toBe(false);
  });
  it('returns scoped directory bindings without adding overlapping observations or fabricating dwell',async()=>{
    const {service}=fixture();
    const directory=await service.getDirectory('tenant-a',undefined,['resource-a'],'site-a');
    expect(directory.perimeters).toHaveLength(3);
    expect(directory.perimeters.filter(r=>r.id.startsWith('measurement-v2:')).map(r=>r.directReading)).toEqual([8,0]);
    expect(directory.perimeters.every(r=>r.directReading!==99)).toBe(true);
    expect(directory.perimeters.filter(r=>r.id.startsWith('measurement-v2:')).every(r=>r.dwellMinutes===null)).toBe(true);
  });
  it('drills down by binding ID without any legacy perimeter and preserves historical class/revision after withdrawal',async()=>{
    const {service,p,history,perimeter}=fixture();
    p.bindings=[];p.geometryRevisionIdByMeasurementBindingId={};
    history[1].bindingRevisionId='old-revision';history[1].observation.bindingRevisionId='old-revision';history[1].observation.objectClass='vehicle';
    process.env.MEASUREMENT_V2_INGEST_ENABLED='false';
    const result=await service.getUnitHistory('tenant-a','measurement-v2:resource-a:crowd','day','perimeter',['resource-a']);
    expect(result.trendData).toEqual([expect.objectContaining({directReading:0,peakDirectReading:0,entries:null,exits:null,measurementBindingId:'crowd',objectClass:'vehicle',bindingRevisionId:'old-revision'})]);
    expect(perimeter.findOne).not.toHaveBeenCalled();
    const foreign=await service.getUnitHistory('tenant-a','measurement-v2:foreign-resource:crowd','day','perimeter',['resource-a']);
    expect(foreign).toEqual({trendData:[],patternData:[]});
  });
  it('keeps camera history separate by binding and revision instead of summing overlapping areas',async()=>{
    const {service,history}=fixture();
    history.push({...history[1],eventId:'previous-revision',bindingRevisionId:'old-revision',observation:{...history[1].observation,bindingRevisionId:'old-revision',occupancy:2}});
    const result=await service.getUnitHistory('tenant-a','resource-a','day','camera',['resource-a']);
    expect(result.trendData).toHaveLength(3);
    expect(result.trendData.map(r=>r.peakDirectReading).sort((a,b)=>Number(a)-Number(b))).toEqual([0,2,8]);
    expect(result.trendData.every(r=>r.entries===null&&r.exits===null)).toBe(true);
    expect(new Set(result.trendData.map(r=>'bindingRevisionId' in r?r.bindingRevisionId:undefined)).size).toBe(3);
  });
});
