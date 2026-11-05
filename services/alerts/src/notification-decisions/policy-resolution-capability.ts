import type {ActionableFact,CaseState,PolicyTransaction,ResponsePolicyV1} from '../response-policy/response-policy.contract';
import type {PolicyResolutionCapture} from './policy-resolution-capture';
import type {ConfiguredPolicyCut} from './configured-policy-cut';
import type {ConfiguredProviderExecution} from './configured-provider-execution';

export type ResolutionExecutionCapability=Readonly<{currentInSession(tx:PolicyTransaction,fact:ActionableFact):Promise<boolean>;captureInSession(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,commandId:string,audit:unknown):Promise<ActionableFact>;captureLedgerInSession(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,factId:string,proof:unknown):Promise<ActionableFact>;captureAutomaticInSession(tx:PolicyTransaction,policy:ResponsePolicyV1,before:CaseState,after:CaseState,traceId:string,trace:unknown):Promise<ActionableFact>}>;
const issued=new WeakSet<object>();
/** Only the runtime composition factory can bind its real, shared capture/cut/provider owner graph. */
export function bindResolutionExecution(capture:PolicyResolutionCapture,cut:ConfiguredPolicyCut,provider:ConfiguredProviderExecution):ResolutionExecutionCapability{
 const current=Reflect.get(provider,'current');
 if(!current||Reflect.get(current,'owner')!==cut||Reflect.get(capture,'sources')!==Reflect.get(cut,'source')||
   Reflect.get(capture,'connection')!==Reflect.get(cut,'connection'))throw new Error('resolution_execution_composition_unavailable');
 const value=Object.freeze({currentInSession:capture.currentInSession.bind(capture),captureInSession:capture.capture.bind(capture),captureLedgerInSession:capture.captureLedger.bind(capture),captureAutomaticInSession:capture.captureAutomatic.bind(capture)});issued.add(value);return value;
}
export function isResolutionExecutionCapability(value:unknown):value is ResolutionExecutionCapability{
 return !!value&&typeof value==='object'&&issued.has(value);
}
