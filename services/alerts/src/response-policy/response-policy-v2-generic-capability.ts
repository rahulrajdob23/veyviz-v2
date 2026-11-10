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
import {GenericProducerTimeOwner} from './response-policy-v2-producer-time.owner';
import {GenericProducerTimeAccess} from './response-policy-v2-producer-time-access';
import type {GenericCameraScopeProjection} from './response-policy-v2-generic-camera-authority';
import type {ResponsePolicyOwner} from './response-policy.owner';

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

const ordered=new WeakMap<object,{connection:Connection;point:object;producer:GenericProducerTimeOwner;access:GenericProducerTimeAccess;camera:GenericCameraScopeProjection;writer:ResponsePolicyOwner}>();
/** Bound after module bootstrap to the actual configuration writer and both receipt owners. */
export function bindV2GenericOrdered(connection:Connection,point:object,producer:GenericProducerTimeOwner,access:GenericProducerTimeAccess,camera:GenericCameraScopeProjection,writer:ResponsePolicyOwner):Readonly<object>{
  const core=issued.get(point);
  if(!core||!isV2GenericPoint(point,connection)||!(producer instanceof GenericProducerTimeOwner)||!(access instanceof GenericProducerTimeAccess)||
    !core.source.usesProducerTime(connection,producer)||!core.evidence.usesProducerTime(producer)||!writer.supportsProducerTime(connection,producer,access,camera))throw new Error('response_policy_v2_generic_ordered_unavailable');
  const token=Object.freeze({});ordered.set(token,{connection,point,producer,access,camera,writer});return token;
}
export function isV2GenericOrdered(value:unknown,connection:Connection):boolean{
  if(!value||typeof value!=='object')return false;const bound=ordered.get(value);if(!bound||bound.connection!==connection||!isV2GenericPoint(bound.point,connection))return false;
  const core=issued.get(bound.point);return !!core&&core.source.usesProducerTime(connection,bound.producer)&&core.evidence.usesProducerTime(bound.producer)&&bound.writer.supportsProducerTime(connection,bound.producer,bound.access,bound.camera);
}
