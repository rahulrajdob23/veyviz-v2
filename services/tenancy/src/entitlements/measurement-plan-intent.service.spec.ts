import assert from 'node:assert/strict';
import {afterEach,test} from 'node:test';
import {MeasurementPlanIntentService} from './measurement-plan-intent.service';

const previousMarker=process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;
afterEach(()=>{if(previousMarker===undefined)delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;else process.env.MEASUREMENT_PLAN_FENCE_REQUIRED=previousMarker;});
const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
function fixture(){
 const tenant:any={id:'tenant-uuid',slug:'tenant-a',lifecycleState:'ACTIVE',planId:'fixture-plan',planRevision:1,entitlementRevision:1};
 const operation:any={operationId:'op-1',tenantId:tenant.id,actorId:'actor-a',measurementPlanIntents:[],measurementPlanReceipts:[]};
 const operationRows:any[]=[operation];
 let pending=false,changeBeforeCas=false,changeBeforeHold=false,loseResponse=false,hideReceipt=false,lateAck:any;const accepted:any[]=[];
 const at=(obj:any,key:string)=>key.split('.').reduce((v,k)=>v?.[k],obj);
 const matches=(obj:any,filter:any)=>Object.entries(filter).every(([k,v]:[string,any])=>{
  const got=at(obj,k);if(v&&typeof v==='object'&&!Array.isArray(v)){
   if('$exists'in v)return (got!==undefined)===v.$exists;
   if('$ne'in v&&k==='measurementPlanIntents.authorityEventId')return !obj.measurementPlanIntents.some((x:any)=>x.authorityEventId===v.$ne);
   if('$ne'in v&&k==='measurementPlanReceipts.install.authorityEventId')return !obj.measurementPlanReceipts.some((x:any)=>x.install.authorityEventId===v.$ne);
   return JSON.stringify(got)===JSON.stringify(v);
  }return got===v;
 });
 const query=(value:any)=>({lean:()=>({exec:async()=>value===null?null:clone(value)})});
 const tenants={findOne:(f:any)=>query(matches(tenant,f)?tenant:null),updateOne:(f:any,u:any)=>({exec:async()=>{
  if(changeBeforeCas){tenant.entitlementRevision++;changeBeforeCas=false;}
  if(changeBeforeHold&&u.$set?.measurementAIHold){tenant.measurementPlanControl.desired.payloadHash='0'.repeat(64);changeBeforeHold=false;}
  if(!matches(tenant,f))return {matchedCount:0};
  for(const [k,v] of Object.entries(u.$set||{})){if(k.startsWith('measurementPlanControl.'))tenant.measurementPlanControl[k.split('.')[1]]=clone(v);else tenant[k]=clone(v);}for(const k of Object.keys(u.$unset||{}))delete tenant[k];return {matchedCount:1};
 }})};
 const operations={findOne:(f:any)=>query(operationRows.find(o=>matches(o,f))||null),updateOne:(f:any,u:any)=>({exec:async()=>{
  const selected=operationRows.find(o=>matches(o,f));if(!selected)return {matchedCount:0};for(const [key,value] of Object.entries(u.$push))selected[key].push(clone(value));return {matchedCount:1};
 }})};
 let decision:any={version:1,tenantId:'tenant-a',planId:'fixture-plan',planRevision:1,entitlementRevision:1,status:'eligible',reason:'plan_includes_ai'};
 const plans={readCurrent:async()=>clone(decision),readCurrentForRelease:async()=>clone(decision)};
 const port={accept:async(v:any)=>{if(!accepted.some(x=>x.authorityEventId===v.authorityEventId))accepted.push(clone(v));if(loseResponse)throw Error('lost response');},receipt:async(v:any)=>({data:!hideReceipt&&accepted.some(x=>JSON.stringify(x)===JSON.stringify(v))?{install:clone(v),result:'pending_writer_ack',recordedAt:'2026-11-03T00:00:00.000Z'}:null}),current:async()=>({data:pending?null:lateAck??(()=>{const {expectedGeneration,...ack}=accepted.at(-1);return ack;})()})};
 const service=new MeasurementPlanIntentService(tenants as never,operations as never,plans as never,port);
 return {tenant,operation,operationRows,service,accepted,setPending:(v:boolean)=>{pending=v;},setLateAck:(v:any)=>{lateAck=v;},loseResponse:(v:boolean)=>{loseResponse=v;},hideReceipt:(v:boolean)=>{hideReceipt=v;},race:()=>{changeBeforeCas=true;},raceHold:()=>{changeBeforeHold=true;},setDecision:(v:any)=>{decision=v;}};
}
test('strict marker preserves pre-cutover legacy only and rejects malformed values',async()=>{
 const f=fixture();delete process.env.MEASUREMENT_PLAN_FENCE_REQUIRED;assert.equal((await f.service.ensure('tenant-a','op-1','actor-a','disabled')).state,'legacy');
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='invalid';await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));
});
test('exact current intent and writer ACK are retained; superseded enable is not a current owner read',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture(),on=await f.service.ensure('tenant-a','op-1','actor-a','enabled');assert.equal(on.state,'acknowledged');
 if(on.state!=='acknowledged')throw Error('missing ack');assert.equal((await f.service.readIntent({tenantId:'tenant-a',authorityEventId:on.install.authorityEventId})).data.payloadHash,on.install.payloadHash);
 const off=await f.service.ensure('tenant-a','op-1','actor-a','disabled');assert.equal(off.state,'acknowledged');assert.equal(f.operation.measurementPlanIntents.length,2);
 await assert.rejects(f.service.readIntent({tenantId:'tenant-a',authorityEventId:on.install.authorityEventId}));
});
test('pending ACK retries the identical immutable intent and never replaces it',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.setPending(true);await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));const issued=clone(f.tenant.measurementPlanControl.desired);
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','enabled'));f.setPending(false);const result=await f.service.ensure('tenant-a','op-1','actor-a','disabled');assert.equal(result.state,'acknowledged');assert.deepEqual(f.accepted.at(-1),issued);assert.equal(f.operation.measurementPlanIntents.length,1);
});
test('lost enable response recovers only its committed receipt before parking withdrawal',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.setPending(true);f.loseResponse(true);f.hideReceipt(true);
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','enabled'));
 const enabled=clone(f.tenant.measurementPlanControl.desired);assert.equal(f.tenant.measurementPlanControl.acceptedReceipt,undefined);
 f.setDecision({version:1,tenantId:'tenant-a',planId:'fixture-plan',planRevision:1,entitlementRevision:1,status:'ineligible',reason:'plan_excludes_ai'});
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));assert.deepEqual(f.tenant.measurementPlanControl.desired,enabled);
 f.hideReceipt(false);await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));
 assert.equal(f.tenant.measurementPlanControl.desired.fence.state,'disabled');assert.equal(f.operation.measurementPlanIntents.length,2);assert.equal(f.operation.measurementPlanReceipts[0].install.authorityEventId,enabled.authorityEventId);
 const {expectedGeneration,...late}=enabled;f.setLateAck(late);f.setPending(false);
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));assert.equal(f.tenant.measurementPlanControl.completedAck,undefined);
 f.setLateAck(undefined);const off=await f.service.ensure('tenant-a','op-1','actor-a','disabled');assert.equal(off.state,'acknowledged');
 await assert.rejects(f.service.readIntent({tenantId:'tenant-a',authorityEventId:enabled.authorityEventId}));
});
test('competing withdrawals cannot issue different successors for one generation',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.setPending(true);
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','enabled'));
 await Promise.allSettled([f.service.ensure('tenant-a','op-1','actor-a','disabled'),f.service.ensure('tenant-a','op-1','actor-a','disabled')]);
 const disabled=f.operation.measurementPlanIntents.filter((v:any)=>v.fence.state==='disabled');
 assert.equal(disabled.length,1);assert.deepEqual(f.tenant.measurementPlanControl.desired,disabled[0]);
 assert.equal(f.tenant.measurementPlanControl.completedAck,undefined);
});
test('a corrupt stored acceptance cannot authorize a successor',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.setPending(true);
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','enabled'));
 f.tenant.measurementPlanControl.acceptedReceipt.install.payloadHash='0'.repeat(64);
 await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));
 assert.equal(f.operation.measurementPlanIntents.length,1);
});
test('active hold survives retry and only an authorized fresh release clears it after ACK',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();
 f.operation.operationType='tenant.measurement-plan-withdraw';await f.service.setHold('tenant-a','op-1','actor-a');
 assert.equal(f.tenant.lifecycleState,'ACTIVE');await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','enabled'));
 assert.equal((await f.service.ensure('tenant-a','op-1','actor-a','disabled')).state,'acknowledged');
 f.operation.state='SUCCEEDED';
 await f.service.setHold('tenant-a','op-1','actor-a');assert.equal(f.tenant.measurementAIHold.state,'held');
 const release={operationId:'op-release',tenantId:f.tenant.id,actorId:'actor-a',operationType:'tenant.measurement-plan-release-hold',measurementExpectedHold:{withdrawOperationId:'op-1',disabledGeneration:f.tenant.measurementPlanControl.desired.fence.planGeneration},measurementPlanIntents:[],measurementPlanReceipts:[]};f.operationRows.push(release);
 release.measurementExpectedHold.withdrawOperationId='stale-withdraw';await assert.rejects(f.service.beginRelease('tenant-a','op-release','actor-a'));release.measurementExpectedHold.withdrawOperationId='op-1';
 release.measurementExpectedHold.disabledGeneration++;await assert.rejects(f.service.beginRelease('tenant-a','op-release','actor-a'));release.measurementExpectedHold.disabledGeneration--;
 await f.service.beginRelease('tenant-a','op-release','actor-a');assert.equal(f.tenant.measurementAIHold.state,'release_pending');
 f.setPending(true);await assert.rejects(f.service.ensure('tenant-a','op-release','actor-a','enabled'));assert.equal(f.tenant.measurementAIHold.state,'release_pending');
 f.setPending(false);assert.equal((await f.service.ensure('tenant-a','op-release','actor-a','enabled')).state,'acknowledged');await f.service.finishRelease('tenant-a','op-release','actor-a');
 assert.equal(f.tenant.measurementAIHold,undefined);await f.service.beginRelease('tenant-a','op-release','actor-a');await f.service.finishRelease('tenant-a','op-release','actor-a');
});
test('a new withdrawal cancels pending release and prevents its late enabled ACK',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.operation.operationType='tenant.measurement-plan-withdraw';await f.service.setHold('tenant-a','op-1','actor-a');await f.service.ensure('tenant-a','op-1','actor-a','disabled');f.operation.state='SUCCEEDED';
 f.operationRows.push({operationId:'release',tenantId:f.tenant.id,actorId:'actor-a',operationType:'tenant.measurement-plan-release-hold',measurementExpectedHold:{withdrawOperationId:'op-1',disabledGeneration:f.tenant.measurementPlanControl.desired.fence.planGeneration},measurementPlanIntents:[],measurementPlanReceipts:[]});
 await f.service.beginRelease('tenant-a','release','actor-a');f.setPending(true);await assert.rejects(f.service.ensure('tenant-a','release','actor-a','enabled'));
 f.operationRows.push({operationId:'withdraw-again',tenantId:f.tenant.id,actorId:'actor-a',operationType:'tenant.measurement-plan-withdraw',measurementPlanIntents:[],measurementPlanReceipts:[]});
 await f.service.setHold('tenant-a','withdraw-again','actor-a');await assert.rejects(f.service.finishRelease('tenant-a','release','actor-a'));
 assert.equal(f.tenant.measurementAIHold.state,'held');assert.equal(f.tenant.measurementAIHold.withdrawOperationId,'withdraw-again');
});
test('setting an active hold immediately closes current enabled owner reads',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();
 const on=await f.service.ensure('tenant-a','op-1','actor-a','enabled');if(on.state!=='acknowledged')throw Error('missing ack');
 f.operationRows.push({operationId:'withdraw',tenantId:f.tenant.id,actorId:'actor-a',operationType:'tenant.measurement-plan-withdraw',measurementPlanIntents:[],measurementPlanReceipts:[]});
 await f.service.setHold('tenant-a','withdraw','actor-a');await assert.rejects(f.service.readIntent({tenantId:'tenant-a',authorityEventId:on.install.authorityEventId}));
 assert.equal(f.tenant.lifecycleState,'ACTIVE');
});
test('a stale hold CAS cannot cross a changed plan-control record',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();await f.service.ensure('tenant-a','op-1','actor-a','enabled');
 f.operationRows.push({operationId:'withdraw',tenantId:f.tenant.id,actorId:'actor-a',operationType:'tenant.measurement-plan-withdraw',measurementPlanIntents:[],measurementPlanReceipts:[]});
 f.raceHold();await assert.rejects(f.service.setHold('tenant-a','withdraw','actor-a'));assert.equal(f.tenant.measurementAIHold,undefined);
});
test('raced tenant revision cannot publish or acknowledge stale eligibility',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.race();await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','enabled'));assert.equal(f.tenant.measurementPlanControl,undefined);assert.equal(f.operation.measurementPlanIntents.length,1);assert.equal(f.accepted.length,0);
});
test('ineligible plans cannot issue enable and foreign intent reads fail closed',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture();f.setDecision({version:1,tenantId:'tenant-a',planId:'fixture-plan',planRevision:1,entitlementRevision:1,status:'ineligible',reason:'plan_excludes_ai'});assert.equal((await f.service.ensure('tenant-a','op-1','actor-a','enabled')).state,'not_eligible');assert.equal(f.accepted.length,1);assert.equal(f.accepted[0].fence.state,'disabled');await assert.rejects(f.service.readIntent({tenantId:'tenant-b',authorityEventId:'foreign'}));
});

test('changed or duplicated immutable event evidence and changed plan proofs fail closed',async()=>{
 process.env.MEASUREMENT_PLAN_FENCE_REQUIRED='true';const f=fixture(),on=await f.service.ensure('tenant-a','op-1','actor-a','enabled');if(on.state!=='acknowledged')throw Error('missing ack');
 const saved=clone(f.operation.measurementPlanIntents[0]);f.operation.measurementPlanIntents.push({...clone(saved),payloadHash:'0'.repeat(64)});
 await assert.rejects(f.service.readIntent({tenantId:'tenant-a',authorityEventId:on.install.authorityEventId}));await assert.rejects(f.service.ensure('tenant-a','op-1','actor-a','disabled'));
 f.operation.measurementPlanIntents.pop();f.setDecision({version:1,tenantId:'tenant-a',planId:'fixture-plan',planRevision:1,entitlementRevision:1,status:'ineligible',reason:'plan_excludes_ai'});
 await assert.rejects(f.service.readIntent({tenantId:'tenant-a',authorityEventId:on.install.authorityEventId}));
});
