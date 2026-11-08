import {z} from 'zod';
import {ref} from './response-policy-v1';
import {ResponsePolicySchema} from './response-policy-v2';

const opaque=ref.refine(value=>!/@|https?:\/\/|\s/.test(value));
const integer=z.number().int().nonnegative().safe(),unique=(values:string[])=>new Set(values).size===values.length;
const routeRef=z.string().regex(/^i4-policy-route:[a-f0-9]{64}$/);
export const POLICY_ROUTE_COMMANDS={choices:'alerts.response-policy.route-choices.v1',save:'alerts.response-policy.route-save.v1',defaultRecipients:'alerts.response-policy.default-recipients.v1',ledgerChoices:'alerts.response-policy.ledger-choices.v1'} as const;
export const PolicyRouteQuietHoursSchema=z.object({timezone:z.string().min(1).max(100).refine(value=>{try{new Intl.DateTimeFormat('en',{timeZone:value});return true;}catch{return false;}}),
  blocked:z.array(z.object({day:integer.max(6),startMinute:integer.max(1439),endMinute:integer.min(1).max(1440)}).strict().refine(value=>value.startMinute<value.endMinute)).max(64)}).strict();
export const PolicyRouteConfigurationSchema=z.object({recipientId:opaque,consent:z.enum(['opted_in','opted_out']),enabled:z.boolean(),registryIds:z.array(ref).min(1).max(64).refine(unique),
  typeKeys:z.array(ref).min(1).max(100).refine(unique),severities:z.array(z.enum(['low','medium','high','critical'])).min(1).max(4).refine(unique),
  purposes:z.array(z.enum(['operational','security','health'])).min(1).max(3).refine(unique),quietHours:PolicyRouteQuietHoursSchema}).strict();
export type PolicyRouteConfiguration=z.infer<typeof PolicyRouteConfigurationSchema>;
export const PolicyNotificationRouteSchema=PolicyRouteConfigurationSchema.extend({version:z.literal(1),tenantId:ref,policyId:ref,stageId:ref,
  routeRef,principalId:opaque,revision:integer.positive()}).strict();
export type PolicyNotificationRoute=z.infer<typeof PolicyNotificationRouteSchema>;
export const PolicyRouteChoicesRequestSchema=z.object({policy:ResponsePolicySchema,stageId:ref}).strict();
export const PolicyRouteSaveRequestSchema=PolicyRouteChoicesRequestSchema.extend({configuration:PolicyRouteConfigurationSchema,
  expectedRevision:integer,expectedRoutingRevision:integer.positive()}).strict();
const safeLabel=z.string().trim().min(1).max(160).refine(value=>!/@|https?:\/\/|[+\d][\d\s().-]{5,}/i.test(value));
export const PolicyRouteChoicesResponseSchema=z.object({data:z.object({tenantId:ref,policyId:ref,stageId:ref,routingRevision:integer.positive(),
  registryIds:z.array(ref).min(1).max(64).refine(unique),typeKeys:z.array(ref).min(1).max(100).refine(unique),purposes:z.array(z.enum(['operational','security','health'])).min(1).max(3).refine(unique),
  recipients:z.array(z.object({recipientId:opaque,label:safeLabel,channel:z.enum(['email','whatsapp'])}).strict()).max(100),
  notificationTypes:z.array(z.object({responseTypeKey:ref,label:z.string().min(1).max(200),defaultSeverity:z.enum(['low','medium','high','critical']),
    defaults:z.object({revision:ref,hash:z.string().regex(/^[a-f0-9]{64}$/),emailCount:integer,whatsappCount:integer,notifyOnSeverities:z.array(z.enum(['low','medium','high','critical'])).max(4).refine(unique)}).strict()}).strict()).max(200).optional(),
  routes:z.array(z.object({routeRef,revision:integer.positive(),configuration:PolicyRouteConfigurationSchema}).strict()).max(100)}).strict(),runtimeAvailable:z.literal(false)}).strict();
export const PolicyRouteSaveResponseSchema=z.object({data:z.object({routeRef,revision:integer.positive()}).strict(),runtimeAvailable:z.literal(false)}).strict();

export const PolicyDefaultRecipientsResponseSchema=z.object({data:z.object({tenantId:ref,policyId:ref,stageId:ref,routingRevision:integer.positive(),recipients:z.array(z.object({recipientId:opaque,label:safeLabel,channel:z.enum(['email','whatsapp'])}).strict()).max(100)}).strict()}).strict();

export const PolicyLedgerChoicesResponseSchema=z.object({data:z.object({tenantId:ref,policyId:ref,stageId:ref,items:z.array(z.object({sourceId:z.enum(['ledger-deadline:acceptance','ledger-deadline:attendance']),registryId:ref,label:z.string().trim().min(1).max(200),providerAvailable:z.boolean()}).strict()).max(128).refine(items=>new Set(items.map(item=>JSON.stringify([item.sourceId,item.registryId]))).size===items.length)}).strict()}).strict();
