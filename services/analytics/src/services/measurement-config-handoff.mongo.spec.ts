// Cloud-only separate owner databases; transport intercepts call real owner methods, not live service authority.
import {createConnection,type Connection} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {from} from 'rxjs';
import {MeasurementConfigProjectionEntity,MeasurementConfigProjectionSchema,MeasurementWorkFenceSchema,MeasurementConfigHandoffReceiptEntity,MeasurementConfigHandoffReceiptSchema} from '../models/measurement-v2.model';
import {MeasurementConfigProjectionService} from './measurement-config-projection.service';
import {touchMeasurementTenant} from './measurement-tenant-fence';
import {projectionFixture} from './__fixtures__/measurement-config.fixture';
import {AlertsWorkCurrentProjection} from '../../../alerts/src/notification-decisions/alerts-work-current-projection';
import {RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema} from '../../../alerts/src/response-policy/response-policy.store';
import {AlertTriageGenerationEntity,AlertTriageGenerationSchema} from '../../../alerts/src/models/alert-triage.model';

const uri=process.env.ANALYTICS_V2_MONGO_URI;
(uri?describe:describe.skip)('I4 configured projection ordered owner handoff',()=>{
  let analytics:Connection,alerts:Connection,config:MeasurementConfigProjectionService,local:AlertsWorkCurrentProjection;
  let failHold=false,failFinal=false;
  const oldToken=process.env.INTERNAL_SERVICE_TOKEN,oldFile=process.env.INTERNAL_SERVICE_TOKEN_FILE;
  beforeAll(async()=>{
    const suffix=randomUUID().replaceAll('-','');analytics=await createConnection(uri!,{dbName:`i4_cfg_analytics_${suffix}`}).asPromise();
    alerts=await createConnection(uri!,{dbName:`i4_cfg_alerts_${suffix}`}).asPromise();
    const model=analytics.model(MeasurementConfigProjectionEntity.name,MeasurementConfigProjectionSchema);await model.init();
    await analytics.model('MeasurementWorkFence',MeasurementWorkFenceSchema).init();
    await analytics.model(MeasurementConfigHandoffReceiptEntity.name,MeasurementConfigHandoffReceiptSchema).createIndexes();
    await alerts.model(RESPONSE_POLICY_MODEL,ResponsePolicyRecordSchema).init();await alerts.model(AlertTriageGenerationEntity.name,AlertTriageGenerationSchema).init();
    config=new MeasurementConfigProjectionService(model);local=new AlertsWorkCurrentProjection(alerts);
    Reflect.set(config,'alertsClient',{send:(_pattern:unknown,payload:{intent:unknown;phase:'hold'|'final'})=>{
      if(payload.phase==='hold'&&failHold||payload.phase==='final'&&failFinal)return from(Promise.reject(new Error('fixture destination unavailable')));
      return from(local.installConfig({intent:payload.intent,phase:payload.phase}));},close:()=>undefined});
    Reflect.set(local,'analyticsClient',{send:(_pattern:unknown,payload:Record<string,unknown>)=>{
      const {internalToken:_token,...query}=payload;return from(config.readHandoff(query));},close:()=>undefined});
  },30000);
  beforeEach(async()=>{for(const c of [analytics,alerts])for(const model of Object.values(c.models))await model.deleteMany({});
    failHold=false;failFinal=false;process.env.INTERNAL_SERVICE_TOKEN='fixture-config-token';delete process.env.INTERNAL_SERVICE_TOKEN_FILE;});
  afterAll(async()=>{if(oldToken===undefined)delete process.env.INTERNAL_SERVICE_TOKEN;else process.env.INTERNAL_SERVICE_TOKEN=oldToken;
    if(oldFile===undefined)delete process.env.INTERNAL_SERVICE_TOKEN_FILE;else process.env.INTERNAL_SERVICE_TOKEN_FILE=oldFile;
    await analytics?.close();await alerts?.close();});
  it('resumes hold, commit and final ACK without accepting a pending-only bootstrap',async()=>{
    const raw=projectionFixture(),p={...raw,rules:raw.rules.map((rule,index)=>index?rule:{...rule,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    const model=analytics.model(MeasurementConfigProjectionEntity.name);
    failHold=true;await expect(config.project('tenant-a',p)).rejects.toThrow();
    expect(await config.read('tenant-a',p.registryId)).toBeNull();
    expect(await model.findOne({tenantId:'tenant-a',registryId:p.registryId}).lean()).toMatchObject({activeAvailable:false,handoffRequired:true,configHandoff:{phase:'staged'}});
    failHold=false;failFinal=true;await expect(config.project('tenant-a',p)).rejects.toThrow();
    expect(await model.findOne({tenantId:'tenant-a',registryId:p.registryId}).lean()).toMatchObject({activeAvailable:true,configHandoff:{phase:'committed'}});
    failFinal=false;expect((await config.project('tenant-a',p)).data.status).toBe('accepted');
    expect((await config.project('tenant-a',p)).data.status).toBe('duplicate');
    const withdrawal={...p,projectionSeq:p.projectionSeq+1,rules:[],geometryRevisionIdByRuleId:{}};
    expect((await config.project('tenant-a',withdrawal)).data.status).toBe('accepted');
    expect(await model.findOne({tenantId:'tenant-a',registryId:p.registryId}).lean()).toMatchObject({handoffRequired:true,configHandoff:{phase:'complete',intent:{state:'disabled'}}});
  });
  it('reroutes a paused legacy projection after configured completion before replacing the active head',async()=>{
    const raw=projectionFixture(),configured={...raw,projectionSeq:raw.projectionSeq+1,rules:raw.rules.map((rule,index)=>index?rule:{...rule,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    const legacy={...raw,projectionSeq:raw.projectionSeq+2};let release!:()=>void,signal!:()=>void;
    const entered=new Promise<void>(resolve=>{signal=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    const original=(config as any).projectLegacy.bind(config);
    const spy=jest.spyOn(config as any,'projectLegacy').mockImplementation(async (...args:any[])=>{
      if(args[1].projectionSeq===legacy.projectionSeq&&!args[2]){signal();await resume;}return original(...args);
    });
    const pending=config.project('tenant-a',legacy);
    try{await entered;expect((await config.project('tenant-a',configured)).data.status).toBe('accepted');release();
      expect((await pending).data.status).toBe('accepted');
      const row=await analytics.model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a',registryId:raw.registryId}).lean();
      expect(row).toMatchObject({projectionSeq:legacy.projectionSeq,handoffRequired:true,configHandoff:{phase:'complete',intent:{projectionSeq:legacy.projectionSeq,state:'disabled'}}});
      expect(await analytics.model(MeasurementConfigHandoffReceiptEntity.name).countDocuments({tenantId:'tenant-a',registryId:raw.registryId})).toBe(2);
    }finally{release();spy.mockRestore();}
  });
  it('orders an initially disabled configured policy and its later removal',async()=>{
    const raw=projectionFixture(),disabled={...raw,rules:raw.rules.map((rule,index)=>index?rule:{...rule,enabled:false,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    expect((await config.project('tenant-a',disabled)).data.status).toBe('accepted');
    const model=analytics.model(MeasurementConfigProjectionEntity.name);
    expect(await model.findOne({tenantId:'tenant-a',registryId:raw.registryId}).lean()).toMatchObject({handoffRequired:true,configHandoff:{phase:'complete',intent:{state:'disabled'}}});
    const removed={...raw,projectionSeq:raw.projectionSeq+1,rules:[],geometryRevisionIdByRuleId:{}};
    expect((await config.project('tenant-a',removed)).data.status).toBe('accepted');
    expect(await model.findOne({tenantId:'tenant-a',registryId:raw.registryId}).lean()).toMatchObject({handoffRequired:true,configHandoff:{phase:'complete',intent:{state:'disabled'}}});
    expect(await analytics.model(MeasurementConfigHandoffReceiptEntity.name).countDocuments({tenantId:'tenant-a',registryId:raw.registryId})).toBe(2);
  });
  it('retains an exact old final receipt after a newer head without restoring it, and refuses replay after purge',async()=>{
    const raw=projectionFixture(),p={...raw,rules:raw.rules.map((rule,index)=>index?rule:{...rule,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    expect((await config.project('tenant-a',p)).data.status).toBe('accepted'); // sender loses this ACK
    const next={...p,projectionSeq:p.projectionSeq+1,rules:[],geometryRevisionIdByRuleId:{}};
    expect((await config.project('tenant-a',next)).data.status).toBe('accepted');
    expect((await config.project('tenant-a',p)).data.status).toBe('duplicate');
    const conflict={...p,rules:[],geometryRevisionIdByRuleId:{}};
    expect((await config.project('tenant-a',conflict)).data.status).toBe('conflict');
    expect(await analytics.model(MeasurementConfigProjectionEntity.name).findOne({tenantId:'tenant-a',registryId:p.registryId}).lean()).toMatchObject({projectionSeq:next.projectionSeq,configHandoff:{phase:'complete',intent:{state:'disabled'}}});
    expect(await analytics.model(MeasurementConfigHandoffReceiptEntity.name).countDocuments({tenantId:'tenant-a',registryId:p.registryId})).toBe(2);
    await config.purgeTenant('tenant-a');
    await expect(config.project('tenant-a',p)).rejects.toThrow('measurement_tenant_purged');
    expect(await analytics.model(MeasurementConfigHandoffReceiptEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
  });
  it('counts scoped projection and handoff receipt deletion, preserves another tenant and resumes idempotently',async()=>{
    const raw=projectionFixture(),p={...raw,rules:raw.rules.map((rule,index)=>index?rule:{...rule,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    expect((await config.project('tenant-a',p)).data.status).toBe('accepted');
    const projections=analytics.model(MeasurementConfigProjectionEntity.name),receipts=analytics.model(MeasurementConfigHandoffReceiptEntity.name);
    for(const model of [projections,receipts]){
      const row=await model.findOne({tenantId:'tenant-a'}).lean();
      if(!row)throw new Error('Expected owner fixture');
      const {_id,...copy}=row;await model.collection.insertOne({...copy,tenantId:'tenant-b'});
    }
    expect(await config.purgeTenantDetailed('tenant-a')).toEqual({projections:1,receipts:1});
    expect(await config.purgeTenantDetailed('tenant-a')).toEqual({projections:0,receipts:0});
    expect(await projections.countDocuments({tenantId:'tenant-b'})).toBe(1);
    expect(await receipts.countDocuments({tenantId:'tenant-b'})).toBe(1);
    await expect(config.project('tenant-a',p)).rejects.toThrow('measurement_tenant_purged');
  });
  it('refuses an enrolled projection paused before its tenant fence when purge commits first',async()=>{
    const raw=projectionFixture(),p={...raw,rules:raw.rules.map((rule,index)=>index?rule:{...rule,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    const fences=analytics.model('MeasurementWorkFence');
    const original=fences.findOneAndUpdate.bind(fences);let release!:()=>void,signal!:()=>void,paused=true;
    const entered=new Promise<void>(resolve=>{signal=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    const spy=jest.spyOn(fences,'findOneAndUpdate').mockImplementation((...args:any[])=>{
      if(!paused)return (original as any)(...args);
      paused=false;return {lean:()=>({exec:async()=>{signal();await resume;return (original as any)(...args).lean().exec();}})} as any;
    });
    const pending=config.project('tenant-a',p);
    try{
      await entered;await config.purgeTenant('tenant-a');release();
      await expect(pending).rejects.toThrow('measurement_tenant_purged');
      expect(await analytics.model(MeasurementConfigProjectionEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
      expect(await fences.countDocuments({tenantId:'tenant-a',kind:'tenant_control',state:'purged'})).toBe(1);
    }finally{release();spy.mockRestore();}
  });
  it('retries a stale Mongo transaction against a committed purge tombstone without resurrection',async()=>{
    const fences=analytics.model('MeasurementWorkFence');
    await config.project('tenant-a',projectionFixture());
    let release!:()=>void,signal!:()=>void,first=true;
    const entered=new Promise<void>(resolve=>{signal=resolve;}),resume=new Promise<void>(resolve=>{release=resolve;});
    const session=await analytics.startSession();
    const pending=session.withTransaction(async()=>{
      await fences.findOne({tenantId:'tenant-a',kind:'tenant_control'}).session(session).lean().exec();
      if(first){first=false;signal();await resume;}
      await touchMeasurementTenant(analytics,session,'tenant-a');
    },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
    try{await entered;await config.purgeTenant('tenant-a');release();
      await expect(pending).rejects.toThrow('measurement_tenant_purged');
      expect(await fences.countDocuments({tenantId:'tenant-a',kind:'tenant_control',state:'purged'})).toBe(1);
      expect(await analytics.model(MeasurementConfigProjectionEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    }finally{release();await session.endSession();}
  });
  it('does not resume a staged configuration after a retained Analytics tenant purge',async()=>{
    const raw=projectionFixture(),p={...raw,rules:raw.rules.map((rule,index)=>index?rule:{...rule,
      evaluationPolicy:{version:1 as const,mode:'configured_affected_rules' as const,maxAgeMs:10000,maxSkewMs:3000}})};
    failHold=true;await expect(config.project('tenant-a',p)).rejects.toThrow();
    await config.purgeTenant('tenant-a');failHold=false;
    await expect(config.project('tenant-a',p)).rejects.toThrow('measurement_tenant_purged');
    expect(await analytics.model(MeasurementConfigProjectionEntity.name).countDocuments({tenantId:'tenant-a'})).toBe(0);
    expect(await analytics.model('MeasurementWorkFence').countDocuments({tenantId:'tenant-a',kind:'tenant_control',state:'purged'})).toBe(1);
  });
});
