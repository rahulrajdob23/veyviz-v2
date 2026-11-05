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
    expect(providers.some((value:any)=>value?.provide==='I4_CONFIGURED_PATH_QUALIFIED')).toBe(false);
  });
  it('supplies the identical privately composed evidence owner to the token and actual timer',()=>{
    const native={},connection={model:jest.fn(()=>({}))},runtime={nativeTimerEvidenceOwner:()=>native},operations={};
    const token=providers.find((value:any)=>value?.provide===NATIVE_POLICY_TIMER_EVIDENCE) as {useFactory:(runtime:unknown)=>unknown};
    expect(token.useFactory(runtime)).toBe(native);const timer=factory().useFactory(connection,runtime,operations);
    expect(timer).toBeInstanceOf(PreparedPolicyTimer);expect(Reflect.get(timer!,'nativeEvidence')).toBe(native);
    // No onModuleInit is called here: this source test performs no timer, RPC or provider effects.
    expect(connection.model).toHaveBeenCalledTimes(1);
  });
});
