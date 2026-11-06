import {NotificationRuntime} from './notification-runtime';
import {isVisitRuntimeCapability} from './visit-runtime-capability';
import {createMountedCountOwners,hasMountedPredicateOwner} from '../measurement-rule-counts/measurement-rule-counts-mounted';

// The real runtime method and Count factory are exercised; Mongo index, transport,
// native and operation-owner boundaries are isolated unit fixtures, not service proof.
describe('Visit runtime composition',()=>{
 const old=process.env.I3_VISIT_PATH_QUALIFIED;
 afterEach(()=>{if(old===undefined)delete process.env.I3_VISIT_PATH_QUALIFIED;else process.env.I3_VISIT_PATH_QUALIFIED=old;});
 function fixture(missingHook=false){
  const authority={},other={},predicate={};let installed:unknown,registered:unknown;
  const native={installVisitAuthority(value:unknown){if(installed&&installed!==value)throw new Error('native_visit_conflict');installed=value;},
   visitAuthorityInstalled:(value:unknown)=>installed===value,
   bindVisitOperation:()=>{},visitInputsFor:()=>{},refreshForVisitInSession:()=>{},assertVisitInSession:()=>{},
   predicateInputsFor:()=>{},predicateProofHashFor:()=>{},predicateProofsInSession:()=>{}};
  if(missingHook)Reflect.deleteProperty(native,'bindVisitOperation');
  const operations={registerNativeVisitEvidenceOwner(value:unknown){if(registered)throw new Error('owner_conflict');registered=value;},
   nativeVisitOwnerIs:(value:unknown)=>registered===value,enrollVisit:()=>{},acquire:()=>{},consumeVisitInSession:()=>{},advanceVisitSlot:()=>{},clearUnenrolledVisitSlot:()=>{}};
  const runtime=Object.create(NotificationRuntime.prototype) as NotificationRuntime;
  Object.assign(runtime,{nativeEvidence:native,visitOperations:operations,predicateEvaluation:predicate,policyWork:{},configuredPolicyRecovery:{}});
  const index={name:'response_policy_count_pending_due_v1',key:{'data.dueAt':1,_id:1},partialFilterExpression:{kind:'count_progress',key:'head','data.status':'pending'}};
  const connection={model:()=>({collection:{listIndexes:()=>({toArray:async()=>[index]})}})};
  const app={measurementRuleCountMaterializer:()=>({})};
  const mount=()=>createMountedCountOwners(connection as never,app as never,runtime,{} as never,true,predicate as never);
  return {runtime,native,operations,authority,other,mount,registered:()=>registered};
 }
 it('issues only after the actual Count factory mounts on the same runtime and reuses the same authority',async()=>{
  process.env.I3_VISIT_PATH_QUALIFIED='true';const f=fixture();
  expect(f.runtime.installVisitSourceOwner(f.authority as never,f.operations as never)).toBeUndefined();expect(f.registered()).toBeUndefined();
  expect(hasMountedPredicateOwner(f.runtime)).toBe(false);expect(await f.mount()).toBeDefined();expect(hasMountedPredicateOwner(f.runtime)).toBe(true);
  process.env.I3_VISIT_PATH_QUALIFIED='false';expect(f.runtime.installVisitSourceOwner(f.authority as never,f.operations as never)).toBeUndefined();expect(f.registered()).toBeUndefined();
  process.env.I3_VISIT_PATH_QUALIFIED='true';
  const capability=f.runtime.installVisitSourceOwner(f.authority as never,f.operations as never);
  expect(isVisitRuntimeCapability(capability)).toBe(true);expect(capability?.supportsVisitSource()).toBe(true);
  expect(f.runtime.installVisitSourceOwner(f.authority as never,f.operations as never)).toBe(capability);
  expect(()=>f.runtime.installVisitSourceOwner(f.other as never,f.operations as never)).toThrow('visit_runtime_owner_conflict');
  expect(f.runtime.visitSourceCapability()).toBe(capability);
 });
 it('never publishes a partially installed owner when a required hook is missing',async()=>{
  process.env.I3_VISIT_PATH_QUALIFIED='true';const f=fixture(true);expect(await f.mount()).toBeDefined();
  expect(()=>f.runtime.installVisitSourceOwner(f.authority as never,f.operations as never)).toThrow('visit_runtime_composition_unavailable');
  expect(f.runtime.visitSourceCapability()).toBeUndefined();expect(isVisitRuntimeCapability({supportsVisitSource:()=>true})).toBe(false);
 });
});
