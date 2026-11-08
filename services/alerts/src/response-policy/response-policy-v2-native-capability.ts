import {NativePolicyRuntimeEvidence} from '../notification-decisions/native-policy-runtime-evidence';
import {PreparedPolicyMilestone} from '../notification-decisions/prepared-policy-milestone';
import type {Connection} from 'mongoose';

const issued=new WeakMap<object,{prepared:PreparedPolicyMilestone;native:NativePolicyRuntimeEvidence}>();
/** Module composition only; callers cannot qualify a runtime with a request flag. */
export function bindV2NativeOccurrence(prepared:PreparedPolicyMilestone,native:NativePolicyRuntimeEvidence):Readonly<object>{
  if(!(prepared instanceof PreparedPolicyMilestone)||!(native instanceof NativePolicyRuntimeEvidence)||!prepared.nativeOwnerInstalled(native))
    throw new Error('response_policy_v2_native_capability_unavailable');
  const capability=Object.freeze({});issued.set(capability,{prepared,native});return capability;
}
export function isV2NativeOccurrence(capability:unknown,connection:Connection):boolean{
  if(!capability||typeof capability!=='object')return false;
  const value=issued.get(capability);return !!value&&value.prepared.usesConnection(connection)&&value.native.usesConnection(connection)&&value.prepared.nativeOwnerInstalled(value.native);
}
