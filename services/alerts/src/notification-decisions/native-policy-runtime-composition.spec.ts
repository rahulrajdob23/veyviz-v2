import {configuredRuntimeQualified} from './configured-runtime-gate';
import {getConnectionToken} from '@nestjs/mongoose';
import {AlertsCoreModule} from '../modules/alerts-core.module';
import {PreparedPolicyTimer} from './prepared-policy-timer';
import {PreparedPolicyOperation} from './prepared-policy-operation';
import {NotificationRuntime} from './notification-runtime';
import {NATIVE_POLICY_TIMER_EVIDENCE} from './native-policy-evidence';

describe('native policy timer composition',()=>{
  const providers=Reflect.getMetadata('providers',AlertsCoreModule) as Array<unknown>;
  const factory=()=>providers.find((value:any)=>value?.provide===PreparedPolicyTimer) as {
    inject:unknown[];useFactory:(connection:unknown,runtime:unknown,operations:unknown)=>PreparedPolicyTimer|undefined};
  it('registers the concrete timer behind the actual runtime owner, with installed activation off by default',()=>{
    expect(factory().inject).toEqual([getConnectionToken(),NotificationRuntime,PreparedPolicyOperation]);
    expect(factory().useFactory({}, {nativeTimerEvidenceOwner:()=>undefined}, {})).toBeUndefined();
    expect(providers.some((value:any)=>value?.provide==='I4_CONFIGURED_PATH_QUALIFIED')).toBe(true);
    expect(configuredRuntimeQualified('false')).toBe(false);
  });
  it('parses only an explicit deployment qualification and rejects malformed configuration',()=>{
    const previous=process.env.I4_CONFIGURED_PATH_QUALIFIED;delete process.env.I4_CONFIGURED_PATH_QUALIFIED;
    try{expect(configuredRuntimeQualified()).toBe(false);expect(configuredRuntimeQualified('true')).toBe(true);
      for(const value of ['', 'TRUE', '1', ' true'])expect(()=>configuredRuntimeQualified(value)).toThrow('configured_runtime_qualification_configuration_invalid');
    }finally{if(previous===undefined)delete process.env.I4_CONFIGURED_PATH_QUALIFIED;else process.env.I4_CONFIGURED_PATH_QUALIFIED=previous;}
  });
  it('never inherits global I4 qualification for an absent independent feature gate',()=>{
    const names=['I4_CONFIGURED_PATH_QUALIFIED','I3_HEALTH_PATH_QUALIFIED','I3_LEDGER_PATH_QUALIFIED','I3_PREDICATE_PATH_QUALIFIED','D4_COUNT_PATH_QUALIFIED'];
    const before=names.map(name=>process.env[name]);try{
      process.env.I4_CONFIGURED_PATH_QUALIFIED='true';for(const name of names.slice(1))delete process.env[name];
      expect(configuredRuntimeQualified(undefined)).toBe(false);
      for(const token of names){const selected=providers.find((value:any)=>value?.provide===token) as {useFactory:()=>boolean};expect(selected.useFactory()).toBe(token==='I4_CONFIGURED_PATH_QUALIFIED');}
    }finally{names.forEach((name,index)=>{if(before[index]===undefined)delete process.env[name];else process.env[name]=before[index];});}
  });
  it('supplies the identical privately composed evidence owner to the token and actual timer',()=>{
    const native={},resolution={},connection={model:jest.fn(()=>({}))},runtime={nativeTimerEvidenceOwner:()=>native,resolutionExecutionCapability:()=>resolution},operations={};
    const token=providers.find((value:any)=>value?.provide===NATIVE_POLICY_TIMER_EVIDENCE) as {useFactory:(runtime:unknown)=>unknown};
    expect(token.useFactory(runtime)).toBe(native);const timer=factory().useFactory(connection,runtime,operations);
    expect(timer).toBeInstanceOf(PreparedPolicyTimer);expect(Reflect.get(timer!,'nativeEvidence')).toBe(native);expect(Reflect.get(timer!,'resolutionCapability')).toBe(resolution);
    // No onModuleInit is called here: this source test performs no timer, RPC or provider effects.
    expect(connection.model).toHaveBeenCalledTimes(1);
  });
});
