import type {Connection} from 'mongoose';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {MongoSourceOnlyCut} from '../notification-decisions/source-owner/notification-source-only-cut';
import {ConfiguredCurrentAuthority} from '../notification-decisions/configured-current-authority';
import {ResponsePolicyV2GenericEvidence} from './response-policy-v2-generic-evidence';
import {ResponsePolicyService} from './response-policy.service';
import {ResponsePolicyV2SourceEnrollment} from './response-policy-v2-source-enrollment';
import type {ConfiguredProviderExecution} from '../notification-decisions/configured-provider-execution';
import type {ResponsePolicyStaffOutboxDispatcher} from './response-policy-staff-outbox-dispatcher';
import type {ResponsePolicyV2GenericLedgerOpening} from './response-policy-v2-generic-ledger-opening';
import type {ResponsePolicyGenericLedgerFactOwner} from './response-policy-generic-ledger-fact.owner';
import type {ResponsePolicyGenericTaskClosureOwner} from './response-policy-generic-task-closure.owner';

const issued=new WeakMap<object,{connection:Connection;source:MongoNotificationSourceOwner;evidence:ResponsePolicyV2GenericEvidence;service:ResponsePolicyService;enrollment:ResponsePolicyV2SourceEnrollment;cut:MongoSourceOnlyCut;current:ConfiguredCurrentAuthority}>();
const effects=new WeakMap<object,{connection:Connection;point:object;cut:MongoSourceOnlyCut;current:ConfiguredCurrentAuthority;provider:ConfiguredProviderExecution;
  staff:ResponsePolicyStaffOutboxDispatcher;opening:ResponsePolicyV2GenericLedgerOpening;fact:ResponsePolicyGenericLedgerFactOwner;closure:ResponsePolicyGenericTaskClosureOwner}>();
/** Issued only by actual module composition, after all owner and delivery paths are installed. */
export function bindV2GenericPoint(connection:Connection,source:MongoNotificationSourceOwner,evidence:ResponsePolicyV2GenericEvidence,
  service:ResponsePolicyService,enrollment:ResponsePolicyV2SourceEnrollment,cut:MongoSourceOnlyCut,current:ConfiguredCurrentAuthority):Readonly<object>{
  if(!(source instanceof MongoNotificationSourceOwner)||!source.supportsV2Enrollment(connection)||!(evidence instanceof ResponsePolicyV2GenericEvidence)||!evidence.usesConnection(connection)||
    !(service instanceof ResponsePolicyService)||!service.hasV2Execution(evidence.owner)||!(cut instanceof MongoSourceOnlyCut)||!cut.supportsGeneric(connection,source)||
    !(enrollment instanceof ResponsePolicyV2SourceEnrollment)||!enrollment.usesExecution(connection,source,service,evidence)||
    !(current instanceof ConfiguredCurrentAuthority)||!current.supportsGeneric())throw new Error('response_policy_v2_generic_capability_unavailable');
  const token=Object.freeze({});issued.set(token,{connection,source,evidence,service,enrollment,cut,current});return token;
}
export function isV2GenericPoint(value:unknown,connection:Connection):boolean{
  if(!value||typeof value!=='object')return false;const bound=issued.get(value);
  return !!bound&&bound.connection===connection&&bound.source.supportsV2Enrollment(connection)&&bound.evidence.usesConnection(connection)&&bound.service.hasV2Execution(bound.evidence.owner)&&bound.enrollment.usesExecution(connection,bound.source,bound.service,bound.evidence)&&
    bound.cut.supportsGeneric(connection,bound.source)&&bound.current.supportsGeneric();
}
/** Issuance is reserved to module composition after its separately qualified receiver cohort is installed. */
export function bindV2GenericInitialEffects(connection:Connection,point:object,provider:ConfiguredProviderExecution,staff:ResponsePolicyStaffOutboxDispatcher,
  opening:ResponsePolicyV2GenericLedgerOpening,fact:ResponsePolicyGenericLedgerFactOwner,closure:ResponsePolicyGenericTaskClosureOwner):Readonly<object>{
  const core=issued.get(point);
  if(!core||!isV2GenericPoint(point,connection)||!provider.supportsGenericExecution(connection,core.current)||
    !staff.supportsGenericExecution(connection,opening,closure)||!opening.usesConnection(connection)||!fact.usesConnection(connection,opening)||!closure.usesConnection(connection))
    throw new Error('response_policy_v2_generic_effect_capability_unavailable');
  const token=Object.freeze({});effects.set(token,{connection,point,cut:core.cut,current:core.current,provider,staff,opening,fact,closure});return token;
}
export function isV2GenericInitialEffects(value:unknown,connection:Connection,cut?:MongoSourceOnlyCut):boolean{
  if(!value||typeof value!=='object')return false;const bound=effects.get(value);
  return !!bound&&bound.connection===connection&&(!cut||bound.cut===cut)&&isV2GenericPoint(bound.point,connection)&&
    bound.provider.supportsGenericExecution(connection,bound.current)&&bound.staff.supportsGenericExecution(connection,bound.opening,bound.closure)&&
    bound.opening.usesConnection(connection)&&bound.fact.usesConnection(connection,bound.opening)&&bound.closure.usesConnection(connection);
}
