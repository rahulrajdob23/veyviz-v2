import type {Connection} from 'mongoose';
import {MongoResponsePolicyStore} from '../response-policy/response-policy.store';
import {ResponsePolicyService} from '../response-policy/response-policy.service';
import type {ActionableFact,CaseState,CheckpointOwner,CoverageOwner,PolicyAuthority,PolicyTransaction,ResponsePolicyV1} from '../response-policy/response-policy.contract';
import {HealthHistoricalAuthority} from './health-historical-authority';

/** Compose actual existing native owners; absent native evidence must remain unavailable. */
export function createHealthPolicyService(input:{connection:Connection;nativeAuthority:PolicyAuthority;nativeCoverage:CoverageOwner;checkpoint:CheckpointOwner;
 health:HealthHistoricalAuthority;capture:(tx:PolicyTransaction,fact:ActionableFact)=>Promise<unknown>;
 project:(tx:PolicyTransaction,policy:ResponsePolicyV1,state:CaseState,facts:ActionableFact[])=>Promise<void>}){
 const {nativeAuthority:base,nativeCoverage,health}=input;
 const authority:PolicyAuthority={
  verifyMilestone:(milestone,policy)=>base.verifyMilestone(milestone,policy),
  ...(base.verifyCheckpoint?{verifyCheckpoint:base.verifyCheckpoint.bind(base)}:{}),
  verifyExternal:(reference,policy)=>reference.startsWith('health-evidence:')||reference.startsWith('coverage-policy-fact:')?health.verifyExternal(reference,policy):base.verifyExternal(reference,policy),
  verifyRetainedFact:(fact,policy)=>fact.status==='observed_interval'?health.verifyRetainedFact(fact,policy):base.verifyRetainedFact?.(fact,policy)??Promise.resolve(null),
  assertCurrent:(tx,value)=>value.authorityRef.startsWith('health-historical:')?health.assertCurrent(tx,value):base.assertCurrent(tx,value),
  authorizePolicy:(tx,actor,policy)=>base.authorizePolicy(tx,actor,policy),
  ...(base.validatePublication?{validatePublication:base.validatePublication.bind(base)}:{}),
 };
 const coverage:CoverageOwner={current:request=>request.fact.status==='observed_interval'?health.coverage(request.policy,request.fact):nativeCoverage.current(request)};
 return new ResponsePolicyService(new MongoResponsePolicyStore(input.connection),authority,coverage,input.checkpoint,Date.now,input.capture,input.project);
}
