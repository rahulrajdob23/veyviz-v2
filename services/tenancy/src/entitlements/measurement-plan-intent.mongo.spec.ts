import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createConnection} from 'mongoose';
import {TenantEntity,TenantSchema} from '../models/tenant.model';
import {TenantOperationEntity,TenantOperationSchema} from '../models/tenant-operation.model';
import {TenantOperationEngine} from '../tenant-operation.engine';
import {MeasurementPlanIntentService} from './measurement-plan-intent.service';
import type {MeasurementAIPlanService} from './measurement-ai-plan.service';

const uri=process.env.TENANCY_D1_MONGO_URI;
test('REAL Mongo D1 held withdrawal, claim restart and exact release CAS',{skip:!uri},async()=>{
 const parsed=new URL(uri!);assert.ok(['localhost','127.0.0.1','[::1]'].includes(parsed.hostname));
 const dbName=`d1_tenancy_${randomUUID().replaceAll('-','')}`;assert.match(dbName,/^d1_tenancy_[a-f0-9]{32}$/);
 const db=await createConnection(uri!,{dbName}).asPromise(),old=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
 try{
  process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';
  const tenants=db.model(TenantEntity.name,TenantSchema),operations=db.model(TenantOperationEntity.name,TenantOperationSchema);await tenants.createIndexes();await operations.createIndexes();
  const id='11111111-1111-4111-8111-111111111111',slug='fixture-tenant',now=new Date();
  await tenants.create({id,slug,displayName:'Fixture',lifecycleState:'ACTIVE',planId:'fixture-plan',planRevision:1,entitlementRevision:1,dataRegion:'asia-south1',isolationTier:'shared-cell',supportAccessPolicy:'approval-required',retentionPolicy:'standard-30d',createdBy:'fixture'});
  const operation=async(operationId:string,operationType:string,state='PENDING',extra:Record<string,unknown>={})=>operations.create({operationId,tenantId:id,idempotencyKey:operationId,operationType,state,nextAttemptAt:now,actorId:'fixture-actor',...extra});
  await operation('initial','fixture.initial','SUCCEEDED');
  const proof={version:1,tenantId:slug,planId:'fixture-plan',planRevision:1,entitlementRevision:1,status:'eligible',reason:'plan_includes_ai'};
  const plans={readCurrent:async()=>proof} as unknown as MeasurementAIPlanService;
  let pending=false;const accepted=new Map<string,any>();
  const port={accept:async(value:any)=>{accepted.set(value.authorityEventId,value);},receipt:async(value:any)=>({data:accepted.has(value.authorityEventId)?{install:accepted.get(value.authorityEventId),result:'pending_writer_ack',recordedAt:'2026-11-03T00:00:00.000Z'}:null}),current:async()=>({data:pending?null:(()=>{const latest=[...accepted.values()].at(-1);if(!latest)return null;const {expectedGeneration,...ack}=latest;return ack;})()})};
  const owner=new MeasurementPlanIntentService(tenants,operations,plans,port);const initial=await owner.ensure(slug,'initial','fixture-actor','enabled');assert.equal(initial.state,'acknowledged');if(initial.state!=='acknowledged')throw Error('missing enabled ACK');
  await operation('withdraw','tenant.measurement-plan-withdraw');pending=true;
  class Pump extends TenantOperationEngine{pumpOnce(){return this.pump();}}
  const engine=new Pump(operations,tenants,undefined,undefined,undefined,undefined,owner);await engine.pumpOnce();
  const parked=await operations.findOne({operationId:'withdraw'}).lean();assert.equal(parked?.state,'WAITING_CONFIGURATION');assert.equal(parked?.attemptCount,0);
  const held=await tenants.findOne({id}).lean();assert.equal(held?.lifecycleState,'ACTIVE');assert.equal((held?.measurementAIHold as any)?.state,'held');
  await assert.rejects(owner.readIntent({tenantId:slug,authorityEventId:initial.install.authorityEventId}));
  pending=false;await operations.updateOne({operationId:'withdraw'},{$set:{nextAttemptAt:new Date(0)}});
  const restarted=new Pump(operations,tenants,undefined,undefined,undefined,undefined,owner);await restarted.pumpOnce();
  const completed=await operations.findOne({operationId:'withdraw'}).lean();assert.equal(completed?.state,'SUCCEEDED');
  const disabled=(await tenants.findOne({id}).lean())?.measurementPlanControl as any;assert.equal(disabled.desired.fence.state,'disabled');assert.ok(disabled.completedAck);
  const expected={withdrawOperationId:'withdraw',disabledGeneration:disabled.desired.fence.planGeneration};
  await operation('release','tenant.measurement-plan-release-hold','PENDING',{measurementExpectedHold:expected});
  await assert.rejects(owner.beginRelease(slug,'release','wrong-actor'));await owner.beginRelease(slug,'release','fixture-actor');
  pending=true;await assert.rejects(owner.ensure(slug,'release','fixture-actor','enabled'));
  await operation('withdraw-new','tenant.measurement-plan-withdraw');
  const [withdrawal,lateRelease]=await Promise.allSettled([owner.setHold(slug,'withdraw-new','fixture-actor'),owner.finishRelease(slug,'release','fixture-actor')]);
  assert.equal(withdrawal.status,'fulfilled');assert.equal(lateRelease.status,'rejected');
  const latest=await tenants.findOne({id}).lean();assert.deepEqual(latest?.measurementAIHold,{state:'held',withdrawOperationId:'withdraw-new'});
  pending=false;const off=await owner.ensure(slug,'withdraw-new','fixture-actor','disabled');assert.equal(off.state,'acknowledged');if(off.state!=='acknowledged')throw Error('missing disabled ACK');
  await operations.updateOne({operationId:'withdraw-new'},{$set:{state:'SUCCEEDED'}});
  await operation('release-new','tenant.measurement-plan-release-hold','PENDING',{measurementExpectedHold:{withdrawOperationId:'withdraw-new',disabledGeneration:off.install.fence.planGeneration}});
  await owner.beginRelease(slug,'release-new','fixture-actor');const on=await owner.ensure(slug,'release-new','fixture-actor','enabled');assert.equal(on.state,'acknowledged');await owner.finishRelease(slug,'release-new','fixture-actor');
  await owner.beginRelease(slug,'release-new','fixture-actor');await owner.finishRelease(slug,'release-new','fixture-actor');
  assert.equal((await tenants.findOne({id}).lean())?.measurementAIHold,undefined);
  await assert.rejects(owner.setHold(slug,'withdraw-new','fixture-actor'));
 }finally{if(old===undefined)delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=old;try{await db.dropDatabase();}finally{await db.close();}}
});
