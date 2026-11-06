import {lstatSync,realpathSync,readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createConnection,type Connection} from 'mongoose';
import {from} from 'rxjs';
import * as kernelClock from '@veyviz/shared/dist/domain/kernel-clock-sample';
import type {VisitFollowUpBinding} from '@veyviz/contracts/dist/visit-follow-up-v1';
import type {ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {policyHash} from '../response-policy/response-policy.contract';
import {RESPONSE_POLICY_MODEL,type ResponsePolicyRecord} from '../response-policy/response-policy.store';
import type {AppService} from '../app.service';
import type {MongoNotificationSourceOwner} from './source-owner/notification-source-owner';
import type {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import type {HealthHistoricalAuthority} from './health-historical-authority';
import type {LedgerHistoricalAuthority} from './ledger-historical-authority';
import {VisitFollowUpBindingOwner} from './visit-follow-up-binding.owner';
import {VisitFollowUpCreateOwner} from './visit-follow-up-create.owner';
import {VisitFollowUpReceiptReader} from './visit-follow-up-receipt.reader';
import {VisitHistoricalOwner} from './visit-historical.owner';
import {VisitHistoricalAuthority} from './visit-historical-authority';
import {VisitSourceEvaluation} from './visit-source-evaluation';
import {SOURCE_FACT_KIND,sourceControlPolicyId,sourceFactId} from './source-owner/notification-source-owner.contract';
import {OperationsLedgerDomainService} from '../../../operations-ledger/src/domain/operations-ledger-domain.service';
import {OperationsLedgerService} from '../../../operations-ledger/src/operations-ledger.service';
import {OperationsVisitEntity,OperationsVisitSchema} from '../../../operations-ledger/src/models/operations-visit.model';
import {OperationsAreaEntity,OperationsAreaSchema} from '../../../operations-ledger/src/models/operations-area.model';
import {OperationsAreaCameraMappingEntity,OperationsAreaCameraMappingSchema} from '../../../operations-ledger/src/models/operations-area-camera-mapping.model';
import {OperationsAuditLogEntity,OperationsAuditLogSchema} from '../../../operations-ledger/src/models/operations-audit-log.model';
import {OperationsLedgerEventEntity,OperationsLedgerEventSchema} from '../../../operations-ledger/src/models/operations-ledger-event.model';
import {OperationsLedgerOutboxEventEntity,OperationsLedgerOutboxEventSchema} from '../../../operations-ledger/src/models/operations-ledger-outbox-event.model';
import {OperationsLedgerSettingsEntity,OperationsLedgerSettingsSchema} from '../../../operations-ledger/src/models/operations-ledger-settings.model';
import {OperationsAlertTriageTenantFenceEntity,OperationsAlertTriageTenantFenceSchema} from '../../../operations-ledger/src/models/operations-alert-triage-tenant-fence.model';

export type VisitNativeVariant='both_selected'|'only_visit_selected'|'unrelated_native'|'case_cas';
export interface VisitNativePorts {
 tenantId:string;policy:ResponsePolicyV1;binding:VisitFollowUpBinding;connection:Connection;app:AppService;
 source:Pick<MongoNotificationSourceOwner,'readCurrentInSession'>;bindings:VisitFollowUpBindingOwner;
 native:NativePolicyRuntimeEvidence;operations:PreparedPolicyOperation;visitAuthority:VisitHistoricalAuthority;reader:VisitFollowUpReceiptReader;
 health?:HealthHistoricalAuthority;ledger?:LedgerHistoricalAuthority;now():number;advance(ms:number):Promise<void>;
 deliver(actionable:unknown):Promise<{calls:number;jobs:number}>;deliveryCounts():Promise<{calls:number;jobs:number}>;
}
/** Called inside the existing real Native Mongo describe, after its shared lifecycle hooks. */
export function registerVisitNativeCases(ports:{setup(variant:VisitNativeVariant):Promise<VisitNativePorts>}) {
 it.each(['both_selected','only_visit_selected','unrelated_native','case_cas','visit_revoked','visit_wrong_input','visit_wrong_operation','visit_abort_retry'] as const)(
  'connects retained Ledger visit receipt to Native case with %s',async variant=>{
   const p=await ports.setup(variant==='only_visit_selected'||variant.startsWith('visit_')?'both_selected':variant as VisitNativeVariant),uri=process.env.ALERTS_INTEGRATION_MONGO_URI;
   if(!uri||!process.env.BUILD_ID)throw new Error('owned_cloud_mongo_required');
   const dbName=`i3_visit_native_${randomUUID().replaceAll('-','')}`,old={...process.env};
   const db=await createConnection(uri,{dbName,autoIndex:false,autoCreate:false}).asPromise();
   const spy=jest.spyOn(kernelClock,'readKernelClockSample'),bootId=randomUUID(),baseNs=BigInt(new Date().getTime())*1000000n,monoBase=process.hrtime.bigint();
   spy.mockImplementation(async()=>{const mono=process.hrtime.bigint();return {version:1,state:'synchronized',bootId,realtimeNs:String(baseNs+mono-monoBase),monotonicBeforeNs:String(mono),monotonicAfterNs:String(mono),maxErrorUs:10000,precisionUs:1,resolutionNs:1};});
   let create:VisitFollowUpCreateOwner|undefined,reader:VisitFollowUpReceiptReader|undefined;
   try{
    for(const [key,value] of Object.entries({INTERNAL_SERVICE_TOKEN:'fixture-token',OPERATIONS_MANUAL_VISITS_ENABLED:'true',OPERATIONS_VISIT_CAMERA_BINDING_QUALIFIED:'true',OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED:'true',OPERATIONS_VISIT_POLICY_LINK_QUALIFIED:'true',I3_VISIT_PATH_QUALIFIED:'true',OPERATIONS_LEDGER_SERVICE_TLS_ENABLED:'true'}))process.env[key]=value;
    delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
    const events=db.model(OperationsLedgerEventEntity.name,OperationsLedgerEventSchema),audit=db.model(OperationsAuditLogEntity.name,OperationsAuditLogSchema);
    const visits=db.model(OperationsVisitEntity.name,OperationsVisitSchema),areas=db.model(OperationsAreaEntity.name,OperationsAreaSchema);
    const mappings=db.model(OperationsAreaCameraMappingEntity.name,OperationsAreaCameraMappingSchema),settings=db.model(OperationsLedgerSettingsEntity.name,OperationsLedgerSettingsSchema);
    const outbox=db.model(OperationsLedgerOutboxEventEntity.name,OperationsLedgerOutboxEventSchema),fence=db.model(OperationsAlertTriageTenantFenceEntity.name,OperationsAlertTriageTenantFenceSchema);
    for(const model of [events,audit,visits,areas,mappings,settings,outbox,fence]){await model.createCollection();await model.createIndexes();}
    const domain=Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(domain,{eventModel:events,auditModel:audit,areaModel:areas,mappingModel:mappings,settingsModel:settings,outboxModel:outbox});
    const ledger=new OperationsLedgerService(domain);
    // This replaces only transport: the actual Alerts owner checks the exact published binding.
    Reflect.set(domain,'visitBindingCurrent',async(tenantId:string,binding:VisitFollowUpBinding)=>{
      const result=await p.bindings.read({tenantId,internalToken:'fixture-token',binding});return !!result.data&&policyHash(result.data)===policyHash(binding);
    });
    await settings.create({tenantId:p.tenantId,enabled:true,enabledSiteIds:[],rulePacks:[],updatedBy:'fixture'});
    await areas.collection.insertOne({tenantId:p.tenantId,siteId:p.binding.siteId,id:'visit-area',name:'Reception',enabled:true});
    await mappings.collection.insertOne({id:'visit-mapping',tenantId:p.tenantId,siteId:p.binding.siteId,areaId:'visit-area',cameraId:p.binding.registryId,enabled:true});
    const start=p.now(),deadline=start+1000,commandId='visit-create';
    if(deadline>=new Date().getTime())throw new Error('fixture_clock_not_behind_scanner');
    const input={tenantId:p.tenantId,internalToken:'fixture-token',allowedCameraIds:[p.binding.registryId],body:{actorId:'fixture-guard',actorRole:'guard',siteId:p.binding.siteId,areaId:'visit-area',visitRef:`v_${randomUUID().replaceAll('-','')}`,hostRef:null,commandId,expectedVersion:0,cameraRegistryId:p.binding.registryId,expectedFrom:new Date(start-1000).toISOString(),expectedUntil:new Date(start+120000).toISOString(),arrivalFollowUp:{deadlineAt:new Date(deadline).toISOString(),binding:p.binding}}};
    const visit=await ledger.handleCommand('operations.ledger.visits.create.v1',input) as {id:string};
    expect((await visits.findOne({tenantId:p.tenantId,id:visit.id}).lean().exec())?.arrivalFollowUp?.status).toBe('pending');
    await p.advance(5000);expect((await domain.runDueVisitFollowUps({tenantId:p.tenantId,limit:10})).emitted).toBe(1);
    expect((await domain.runDueVisitFollowUps({tenantId:p.tenantId,limit:10})).emitted).toBe(0);
    const row=await outbox.findOne({tenantId:p.tenantId,eventId:visit.id,eventType:'operations.visit.arrival-deadline-missed.v1'}).lean().exec();
    if(!row)throw new Error('fixture_visit_outbox_missing');
    expect(await audit.countDocuments({tenantId:p.tenantId,entityId:visit.id,action:'visit.arrival_deadline_missed'})).toBe(1);
    const request={tenantId:p.tenantId,factId:row.idempotencyKey,internalToken:'fixture-token'};
    const receipt=await ledger.readVisitFollowUpReceipt(request);expect(receipt.data).toMatchObject({visitId:visit.id,areaId:'visit-area',cycleId:commandId,binding:p.binding});
    expect(await ledger.readVisitFollowUpReceipt({...request,tenantId:'foreign'})).toEqual({data:null});
    const transport={send:(_pattern:unknown,payload:unknown)=>from(ledger.readVisitFollowUpReceipt(payload)),close:()=>undefined};
    create=new VisitFollowUpCreateOwner(p.connection,p.app,p.bindings,p.source);Reflect.set(create,'ledger',transport);
    reader=p.reader;Reflect.set(reader,'ledger',transport);
    const accepted=await create.create(request);expect(await create.create(request)).toEqual(accepted);
    const historical=new VisitHistoricalOwner(p.connection,reader,p.bindings),registration={tenantId:p.tenantId,policyId:p.policy.policyId,factId:row.idempotencyKey};
    const records=p.connection.model<ResponsePolicyRecord>(RESPONSE_POLICY_MODEL);
    if(variant==='both_selected'){
      await outbox.updateOne({_id:row._id},{$set:{'envelope.cycleId':'foreign-cycle'}});
      expect(await historical.register(registration)).toBeNull();expect(await p.deliveryCounts()).toEqual({calls:0,jobs:0});
      await outbox.updateOne({_id:row._id},{$set:{envelope:row.envelope}});
      await visits.updateOne({tenantId:p.tenantId,id:visit.id},{$set:{areaId:'foreign-area'}});
      expect(await historical.register(registration)).toBeNull();
      await visits.updateOne({tenantId:p.tenantId,id:visit.id},{$set:{areaId:'visit-area'}});
      const sourceKey=sourceFactId(p.tenantId,p.binding.registryId,accepted.eventId,'exact_type');
      const source=await records.findOne({tenantId:p.tenantId,policyId:sourceControlPolicyId(p.tenantId),kind:SOURCE_FACT_KIND,key:sourceKey}).lean().exec();
      if(!source)throw new Error('fixture_visit_source_missing');
      await records.updateOne({_id:source._id},{$set:{'data.fact.registryId':'foreign-camera'}});
      expect(await historical.register(registration)).toBeNull();expect(await p.deliveryCounts()).toEqual({calls:0,jobs:0});
      await records.updateOne({_id:source._id},{$set:{data:source.data}});
    }
    const registered=await historical.register(registration);
    expect(registered?.status).toBe('registered');if(!registered)throw new Error('fixture_visit_registration_missing');
    expect((await historical.register({tenantId:p.tenantId,policyId:p.policy.policyId,factId:row.idempotencyKey}))?.status).toBe('duplicate');
    const evaluator=new VisitSourceEvaluation(p.connection,p.native,p.operations,p.visitAuthority,p.health,p.ledger);
    let acquire:jest.SpyInstance|undefined,capture:jest.SpyInstance|undefined;
    if(variant==='only_visit_selected'){
      // Attack boundary for a legacy selection: preserve the real operation/lease and
      // owner-proven Visit fact, but present capture with only that selected fact.
      const original=p.native.captureInSession.bind(p.native);
      capture=jest.spyOn(p.native,'captureInSession').mockImplementationOnce(async(tx,evidence,fact)=>{
        const visitFact=await tx.get<{incidentId:string;registryId:string}>('verified-fact',`visit-occurrence:${registered.key}`);
        if(!visitFact)throw new Error('fixture_visit_fact_missing');
        return original(tx,evidence,{...fact,factIds:[`visit-occurrence:${registered.key}`],incidentIds:[visitFact.incidentId],registryIds:[visitFact.registryId]});
      });
    }
    if(variant==='case_cas'){
      const original=p.operations.acquire.bind(p.operations);
      acquire=jest.spyOn(p.operations,'acquire').mockImplementationOnce(async operation=>{
        const pin=await original(operation);
        const changed=await records.updateOne({tenantId:p.tenantId,policyId:p.policy.policyId,kind:'case'},{$inc:{'data.version':1}});
        if(changed.modifiedCount!==1)throw new Error('fixture_case_cas_missing');return pin;
      });
    }
    let injected=0,foreignChecked=false,staleEvidence:object|undefined;
    const realRefresh=p.native.refreshForVisitInSession.bind(p.native);
    const fault=variant.startsWith('visit_')?jest.spyOn(p.native,'refreshForVisitInSession').mockImplementation(async(tx,evidence)=>{
      await realRefresh(tx,evidence);injected++;
      if(variant==='visit_abort_retry')throw new Error('fixture_visit_after_refresh');
      if(variant==='visit_revoked'){
        const changed=await records.updateOne({tenantId:p.tenantId,policyId:p.policy.policyId,kind:'head',key:'head'},{$set:{'data.enabled':false}},{session:tx.session});
        if(changed.modifiedCount!==1)throw new Error('fixture_visit_revocation_missing');return;
      }
      const issued=Reflect.get(p.native,'issued') as WeakMap<object,any>,lease=issued.get(evidence);
      if(!lease?.incomingVisit||!lease.visitOperation)throw new Error('fixture_visit_lease_missing');
      if(variant==='visit_wrong_input')lease.incomingVisit={...lease.incomingVisit,fact:{...lease.incomingVisit.fact,id:'foreign-visit'}};
      if(variant==='visit_wrong_operation')lease.visitOperation={...lease.visitOperation,visitFactId:'foreign-visit'};
    }):undefined;
    const originalWith=Reflect.get(p.native,'withOperation');
    if(variant==='visit_abort_retry')Reflect.set(p.native,'withOperation',async(evidence:object,operation:any,work:any,aggregate:unknown)=>Reflect.apply(originalWith,p.native,[evidence,operation,async(check:any)=>work(async(session:any)=>{
      const allowed=await check(session);if(allowed&&!foreignChecked){const other=await p.connection.startSession();try{other.startTransaction();await expect(check(other)).rejects.toThrow();foreignChecked=true;staleEvidence=evidence;await other.abortTransaction();}finally{await other.endSession();}}return allowed;
    }),aggregate]));
    const result=await Promise.allSettled([evaluator.execute(p.tenantId,p.policy.policyId,registered.key)]);
    fault?.mockRestore();if(variant==='visit_abort_retry')Reflect.deleteProperty(p.native,'withOperation');
    if(variant.startsWith('visit_')){expect(injected).toBe(1);expect(result[0].status).toBe('rejected');
      expect(await records.countDocuments({tenantId:p.tenantId,policyId:p.policy.policyId,kind:'external-receipt','data.status':'accepted'})).toBe(0);
      expect(await records.countDocuments({tenantId:p.tenantId,policyId:p.policy.policyId,kind:'actionable','data.kind':'stage'})).toBe(0);
      expect(await p.deliveryCounts()).toEqual({calls:0,jobs:0});
      if(variant==='visit_abort_retry'){expect(foreignChecked).toBe(true);if(!staleEvidence)throw new Error('fixture_visit_stale_lease_missing');
        expect((Reflect.get(p.native,'issued') as WeakMap<object,unknown>).has(staleEvidence)).toBe(false);
        expect(await evaluator.execute(p.tenantId,p.policy.policyId,registered.key)).toMatchObject({status:'accepted'});
      }
    }
    if(variant==='both_selected'&&result[0].status==='rejected'&&process.env.I3_PREDICATE_PRIVATE_DIAGNOSTIC==='true'){
      const id=process.env.BUILD_ID,root='/run/veyviz-private/capture-predicate-owner',marker=root+'/owner';
      if(!id||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))throw new Error('fixture_private_capture_unavailable');
      const directory=lstatSync(root),owner=lstatSync(marker);
      if(!directory.isDirectory()||directory.isSymbolicLink()||realpathSync(root)!==root||!owner.isFile()||owner.isSymbolicLink()||readFileSync(marker,'utf8')!==id)throw new Error('fixture_private_capture_unavailable');
      const reason=result[0].reason,diagnostic={kind:'visit-evaluation-rejection-v1',variant:'both_selected',
        exceptionClass:reason instanceof Error?reason.name:'non_error',message:reason instanceof Error?reason.message:String(reason),stack:reason instanceof Error?reason.stack:undefined};
      const raw=JSON.stringify(diagnostic)+'\n';if(Buffer.byteLength(raw)>1024*1024)throw new Error('fixture_private_capture_unavailable');
      writeFileSync(root+'/visit.json',raw,{flag:'wx',mode:0o600});
    }
    if(capture)expect(capture).toHaveBeenCalledTimes(1);capture?.mockRestore();acquire?.mockRestore();
    const actions=await records.find({tenantId:p.tenantId,policyId:p.policy.policyId,kind:'actionable','data.kind':'stage'}).lean().exec();
    if(variant==='both_selected'){
      expect(result[0]).toMatchObject({status:'fulfilled',value:{status:'accepted'}});expect(actions).toHaveLength(1);
      expect(await evaluator.execute(p.tenantId,p.policy.policyId,registered.key)).toMatchObject({status:'duplicate'});
      const facts=Reflect.get(actions[0].data,'factIds');expect(Array.isArray(facts)&&facts.length>=2).toBe(true);
      const selected=await records.find({tenantId:p.tenantId,policyId:p.policy.policyId,kind:'verified-fact',key:{$in:facts}}).lean().exec();
      expect(selected.some(row=>Reflect.get(row.data,'kind')==='rule'&&Reflect.get(row.data,'registryId')!==p.binding.registryId)).toBe(true);
      expect(selected.some(row=>Reflect.get(row.data,'kind')==='external_alert'&&Reflect.get(row.data,'registryId')===p.binding.registryId&&!!Reflect.get(row.data,'historicalVisitOccurrence'))).toBe(true);
      expect(await p.deliver(actions[0].data)).toEqual({calls:1,jobs:1});
      expect(await create.create(request)).toEqual(accepted);
      expect((await historical.register(registration))?.status).toBe('duplicate');
      expect(await evaluator.execute(p.tenantId,p.policy.policyId,registered.key)).toMatchObject({status:'duplicate'});
      expect(await p.deliver(actions[0].data)).toEqual({calls:1,jobs:1});
    }else if(!variant.startsWith('visit_')){
      expect(actions).toHaveLength(0);expect(await p.deliveryCounts()).toEqual({calls:0,jobs:0});
      if(variant==='only_visit_selected'){expect(result[0].status).toBe('rejected');if(result[0].status==='rejected')expect(String(result[0].reason)).toContain('native_policy_runtime_evidence_unavailable');}
      if(variant==='case_cas')expect(result[0].status).toBe('rejected');
    }
   }finally{
    create?.onModuleDestroy();spy.mockRestore();process.env=old;
    try{if(db.name!==dbName||!/^i3_visit_native_[a-f0-9]{32}$/.test(dbName))throw new Error('foreign_visit_fixture_cleanup');await db.dropDatabase();}finally{await db.close();}
   }
  },240000);
}
