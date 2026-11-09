import type {Connection} from 'mongoose';
import {MongoNotificationSourceOwner} from '../notification-decisions/source-owner/notification-source-owner';
import {MongoSourceOnlyCut} from '../notification-decisions/source-owner/notification-source-only-cut';
import {ConfiguredCurrentAuthority} from '../notification-decisions/configured-current-authority';
import {ResponsePolicyV2GenericEvidence} from './response-policy-v2-generic-evidence';
import {ResponsePolicyService} from './response-policy.service';
import {ResponsePolicyV2SourceEnrollment} from './response-policy-v2-source-enrollment';

const issued=new WeakMap<object,{connection:Connection;source:MongoNotificationSourceOwner;evidence:ResponsePolicyV2GenericEvidence;service:ResponsePolicyService;enrollment:ResponsePolicyV2SourceEnrollment;cut:MongoSourceOnlyCut;current:ConfiguredCurrentAuthority}>();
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
