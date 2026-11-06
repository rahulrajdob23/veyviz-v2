import type {NativePolicyRuntimeEvidence} from './native-policy-runtime-evidence';
import type {PreparedPolicyOperation} from './prepared-policy-operation';
import type {VisitHistoricalAuthority} from './visit-historical-authority';

export type VisitRuntimeCapability = Readonly<{supportsVisitSource(): boolean}>;
const issued = new WeakSet<object>();
/** Called only after the runtime has installed this exact authority and operation owner. */
export function bindVisitRuntime(native:NativePolicyRuntimeEvidence, operations:PreparedPolicyOperation, authority:VisitHistoricalAuthority):VisitRuntimeCapability {
  const methods=(owner:object,names:string[])=>names.every(name=>typeof Reflect.get(owner,name)==='function');
  if (!native.visitAuthorityInstalled(authority) || !operations.nativeVisitOwnerIs(native) ||
    !methods(native,['bindVisitOperation','visitInputsFor','refreshForVisitInSession','assertVisitInSession','predicateInputsFor','predicateProofHashFor','predicateProofsInSession']) ||
    !methods(operations,['enrollVisit','acquire','consumeVisitInSession','advanceVisitSlot','clearUnenrolledVisitSlot'])) throw new Error('visit_runtime_composition_unavailable');
  const capability=Object.freeze({supportsVisitSource:()=>process.env.I3_VISIT_PATH_QUALIFIED==='true' && native.visitAuthorityInstalled(authority) && operations.nativeVisitOwnerIs(native)});
  issued.add(capability);return capability;
}
export function isVisitRuntimeCapability(value:unknown):value is VisitRuntimeCapability {
  return !!value && typeof value==='object' && issued.has(value);
}
