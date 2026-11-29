import {createConnection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {validateMeasurementProjection,MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementWorkFenceSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../models/measurement-v2.model';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
it('validates full explicit siblings and empty withdrawal; rejects cross-owner identity or ambiguous maps',()=>{
  const p=projectionFixture();expect(validateMeasurementProjection('tenant-a',p).rules).toHaveLength(2);
  expect(()=>validateMeasurementProjection('other-tenant',p)).toThrow();
  expect(()=>validateMeasurementProjection('tenant-a',{...p,bindings:[...p.bindings,p.bindings[0]]})).toThrow();
  expect(()=>validateMeasurementProjection('tenant-a',{...p,geometryRevisionIdByRuleId:{'queue-rule':'geometry-rev1'}})).toThrow();
  expect(()=>validateMeasurementProjection('tenant-a',{...p,geometries:[{...p.geometries[0],siteId:'site-b'}]})).toThrow();
  expect(()=>validateMeasurementProjection('tenant-a',{...p,rules:[{...p.rules[0],measurementBindingIds:['missing']}]})).toThrow();
  expect(validateMeasurementProjection('tenant-a',{...p,geometries:[],bindings:[],rules:[],geometryRevisionIdByMeasurementBindingId:{},geometryRevisionIdByRuleId:{}}).rules).toEqual([]);
});
it('rejects a non-crossing projection before persistence for a count-only camera', async () => {
  const startSession=jest.fn();
  const service=new MeasurementConfigProjectionService({db:{startSession}} as never);
  const p=projectionFixture();
  await expect(service.project('tenant-a',p,[p.bindings[0].geometryId])).rejects.toMatchObject({ status:403 });
  expect(startSession).not.toHaveBeenCalled();
});
const uri=process.env.ANALYTICS_V2_MONGO_URI;
it('requires an explicit bounded configured-evaluation policy while absent policy retains the legacy immutable projection',()=>{
  const p=projectionFixture(),policy={version:1,mode:'configured_affected_rules',maxAgeMs:10_000,maxSkewMs:3000};
  expect(validateMeasurementProjection('tenant-a',p)).toEqual(p);
  const projection=(evaluationPolicy:unknown)=>({...p,rules:p.rules.map(rule=>({...rule,evaluationPolicy}))});
  expect(validateMeasurementProjection('tenant-a',projection(policy)).rules[0].evaluationPolicy).toEqual(policy);
  for(const evaluationPolicy of [{...policy,maxAgeMs:0},{...policy,maxSkewMs:0},{...policy,maxSkewMs:10_001},
    {...policy,maxAgeMs:Number.MAX_SAFE_INTEGER},{...policy,version:2},{...policy,ready:true}])
    expect(()=>validateMeasurementProjection('tenant-a',projection(evaluationPolicy))).toThrow();
});
(uri?it:it.skip)('REAL Mongo full-set CAS survives concurrency/restart, rejects altered/old epochs and withdraws atomically',async()=>{
  const dbName=`workflow_v2_projection_${randomUUID().replaceAll('-','')}`;
  const connection=await createConnection(uri!,{dbName}).asPromise();
  try{
    const model=connection.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);
    await connection.model('MeasurementWorkFence',MeasurementWorkFenceSchema).init();
    connection.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema);
    const service=new MeasurementConfigProjectionService(model);await service.onModuleInit();
    const p=projectionFixture();
    const results=await Promise.all([service.project('tenant-a',p),service.project('tenant-a',p)]);
    expect(results.map(r=>r.data.status).sort()).toEqual(['accepted','duplicate']);
    expect(await model.countDocuments()).toBe(1);
    const restarted=new MeasurementConfigProjectionService(model);
    expect(await restarted.read('tenant-a','resource-a')).toEqual(validateMeasurementProjection('tenant-a',p));
    expect((await restarted.project('tenant-a',{...p,projectedAt:'2026-10-02T00:00:01.000Z'})).data.status).toBe('conflict');
    const newer={...p,projectionSeq:3};
    expect((await service.project('tenant-a',newer)).data.status).toBe('accepted');
    expect((await restarted.project('tenant-a',p)).data).toMatchObject({status:'stale',currentProjectionSeq:3});
    const withdrawn={...p,projectionSeq:4,geometries:[],bindings:[],rules:[],geometryRevisionIdByMeasurementBindingId:{},geometryRevisionIdByRuleId:{}};
    expect((await restarted.project('tenant-a',withdrawn)).data.status).toBe('accepted');
    expect((await service.read('tenant-a','resource-a'))?.rules).toEqual([]);
    const other={...withdrawn,tenantId:'tenant-b',projectionSeq:1};
    await service.project('tenant-b',other);
    expect(await restarted.purgeTenant('tenant-a')).toBe(1);
    await expect(restarted.read('tenant-a','resource-a')).rejects.toThrow('measurement_tenant_purged');
    expect(await restarted.read('tenant-b','resource-a')).not.toBeNull();
    console.log(JSON.stringify({dbName,fixtureWrites:'isolated UUID database',status:'PASS',collections:['measurement_config_projections'],proof:'actual Mongo atomic full-set CAS, restart, conflict, supersession, withdrawal and tenant purge'}));
  }finally{await connection.close();}
},30_000);
