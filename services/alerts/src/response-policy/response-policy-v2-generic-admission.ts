import {z} from 'zod';
import {ActionableReferenceSchema} from '../notification-decisions/notification-decisions.contract';
import {policyHash} from './response-policy.contract';

// This is an internal validation result, not an authorization capability. The
// SOURCE owner must create the receipt in the same transaction as the event.
const ref=z.string().min(1).max(200).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const time=z.number().int().nonnegative().safe().max(8_640_000_000_000_000);
export const GENERIC_HTTP_TIME_CONTRACT='veyviz.generic-event-time.v1' as const;

/** Operator-owned assumptions: the sender cannot choose their own error or limits. */
export const GenericHttpTimeAssumptionsSchema=z.object({version:z.literal(GENERIC_HTTP_TIME_CONTRACT),
  configId:ref,configRevision:ref,unit:z.literal('unix_epoch_milliseconds'),precisionMs:time.positive(),clockErrorMs:time,
  maxFutureSkewMs:time,maxAdmissionAgeMs:time}).strict();
export type GenericHttpTimeAssumptions=z.infer<typeof GenericHttpTimeAssumptionsSchema>;

const input=z.object({tenantId:ref,registryId:ref,eventId:ref,principalType:z.literal('client'),principalId:ref,
  inputHash:hash,cameraIdentityHash:hash,occurredAtMs:time,receivedAtMs:time}).strict();
export type GenericHttpAdmissionInput=z.infer<typeof input>;
const reported=input.extend({contractVersion:z.literal(GENERIC_HTTP_TIME_CONTRACT),unit:z.literal('unix_epoch_milliseconds')});
export const GenericHttpAdmissionSchema=z.discriminatedUnion('assurance',[
  reported.extend({assurance:z.literal('unverified')}).strict(),
  reported.extend({assurance:z.literal('bounded'),configId:ref,configRevision:ref,precisionMs:time.positive(),clockErrorMs:time,
    lowerAt:time,upperAt:time,maxFutureSkewMs:time,maxAdmissionAgeMs:time}).strict(),
]);
const receiptBody=z.object({version:z.literal(1),admission:GenericHttpAdmissionSchema,reference:ActionableReferenceSchema,
  incidentId:ref,catalogId:ref,catalogBindingHash:hash}).strict();
export const GENERIC_EVENT_ADMISSION_KIND='i3.generic-event-admission';
export const GenericEventAdmissionReceiptSchema=receiptBody.extend({digest:hash}).strict().refine(value=>{
  const {digest,...body}=value;return policyHash(body)===digest&&value.reference.kind==='source_actionable'&&
    !value.reference.originKind&&value.reference.tenantId===value.admission.tenantId&&value.reference.registryId===value.admission.registryId;
});

/** Validate once against the owner clock. Replays must use the retained receipt. */
export function validateGenericHttpAdmission(raw:unknown,rawAssumptions:unknown){
  const parsed=input.safeParse(raw),config=GenericHttpTimeAssumptionsSchema.safeParse(rawAssumptions);
  if(!parsed.success)return null;
  if(rawAssumptions===undefined)return {...parsed.data,contractVersion:GENERIC_HTTP_TIME_CONTRACT,
    unit:'unix_epoch_milliseconds' as const,assurance:'unverified' as const};
  if(!config.success)return null;
  const value=parsed.data,assumptions=config.data;
  const lower=value.occurredAtMs-assumptions.clockErrorMs;
  const upper=value.occurredAtMs+assumptions.clockErrorMs+assumptions.precisionMs-1;
  if(!Number.isSafeInteger(lower)||!Number.isSafeInteger(upper)||lower<0||upper>8_640_000_000_000_000||
    value.occurredAtMs%assumptions.precisionMs!==0||
    upper-value.receivedAtMs>assumptions.maxFutureSkewMs||
    value.receivedAtMs-lower>assumptions.maxAdmissionAgeMs)return null;
  return {...value,contractVersion:GENERIC_HTTP_TIME_CONTRACT,unit:assumptions.unit,
    configId:assumptions.configId,configRevision:assumptions.configRevision,
    precisionMs:assumptions.precisionMs,clockErrorMs:assumptions.clockErrorMs,lowerAt:lower,upperAt:upper,
    maxFutureSkewMs:assumptions.maxFutureSkewMs,maxAdmissionAgeMs:assumptions.maxAdmissionAgeMs,assurance:'bounded' as const};
}

/** The caller must supply a SOURCE reference obtained from the actual same-session owner. */
export function genericEventAdmissionReceipt(raw:unknown,rawAssumptions:unknown,reference:unknown,incidentId:unknown,catalogId:unknown,catalogBindingHash:unknown){
  const admission=validateGenericHttpAdmission(raw,rawAssumptions);if(!admission)return null;
  const body=receiptBody.safeParse({version:1,admission,reference,incidentId,catalogId,catalogBindingHash});if(!body.success)return null;
  const result=GenericEventAdmissionReceiptSchema.safeParse({...body.data,digest:policyHash(body.data)});
  return result.success?result.data:null;
}
