import {getConnectionToken} from '@nestjs/mongoose';
import {AlertsCoreModule} from '../modules/alerts-core.module';
import {NotificationRuntime,ledgerPolicyScopeAllowed} from './notification-runtime';
import {LedgerDeadlineRegistrationDispatcher} from './ledger-deadline-registration-dispatcher';
import {LedgerDeadlineEvaluationDispatcher} from './ledger-deadline-evaluation-dispatcher';
import {ResponsePolicyRuntimeAdmission} from '../response-policy/response-policy-runtime-admission';
import {policy} from '../response-policy/response-policy.test-fixtures';
import {configuredRuntimeQualified} from './configured-runtime-gate';

describe('actual Ledger policy owner composition',()=>{
 const providers=Reflect.getMetadata('providers',AlertsCoreModule) as Array<{provide?:unknown;inject?:unknown[];useFactory?:(...args:any[])=>any}>;
 const factory=(type:unknown)=>providers.find(value=>value?.provide===type)!;
 it('keeps actual Ledger activation disabled by default and mounts both concrete dispatchers behind runtime ports',async()=>{
  expect(configuredRuntimeQualified(undefined)).toBe(false);
  expect(factory(LedgerDeadlineRegistrationDispatcher).inject).toEqual([getConnectionToken(),NotificationRuntime]);
  const rows={},connection={model:jest.fn(()=>rows)},runtime={ledgerSourceOwners:()=>({reader:undefined,registrar:undefined,evaluation:undefined})};
  const registration=factory(LedgerDeadlineRegistrationDispatcher).useFactory!(connection,runtime);
  expect(registration).toBeInstanceOf(LedgerDeadlineRegistrationDispatcher);expect(Reflect.get(registration,'reader')).toBeUndefined();expect(Reflect.get(registration,'owner')).toBeUndefined();
  const outbox={claimDueByEventType:jest.fn()},evaluation=factory(LedgerDeadlineEvaluationDispatcher).useFactory!(outbox,runtime);
  expect(evaluation).toBeInstanceOf(LedgerDeadlineEvaluationDispatcher);expect(await evaluation.tick()).toBe(false);expect(outbox.claimDueByEventType).not.toHaveBeenCalled();
 });
 it('supplies the identical actual runtime capability to topology publication and runtime admission',()=>{
  const capability={allows:jest.fn()},topology={bindLedgerSources:jest.fn()},runtime={ledgerPolicyCapability:()=>capability,resolutionExecutionCapability:()=>undefined,predicateEvaluationOwner:()=>undefined};
  const admission=factory(ResponsePolicyRuntimeAdmission).useFactory!({},false,{},topology,runtime);
  expect(topology.bindLedgerSources).toHaveBeenCalledWith(capability);expect(Reflect.get(admission,'ledgerSources')).toBe(capability);
 });
 function example(){const p=policy(),native=p.selectors.find(selector=>selector.kind==='rule')!;p.selectors.push({id:'deadline',kind:'ledger_overdue',sourceId:'ledger-deadline:acceptance',domainClass:'operational',registryIds:[...native.registryIds]});const allowed=new Set(p.selectors.flatMap(selector=>selector.registryIds));expect(ledgerPolicyScopeAllowed(p,allowed)).toBe(true);return {p,allowed};}
 it.each(['camera','source','purpose','no-native-parent'] as const)('refuses %s Ledger capability from an otherwise valid scoped policy',variant=>{
  const e=example(),deadline=e.p.selectors.at(-1)!;
  if(variant==='camera')e.allowed.clear();else if(variant==='source')deadline.sourceId='invented-owner';else if(variant==='purpose')deadline.domainClass='security';else e.p.selectors=e.p.selectors.filter(selector=>selector.kind!=='rule');
  expect(ledgerPolicyScopeAllowed(e.p,e.allowed)).toBe(false);
 });
});
