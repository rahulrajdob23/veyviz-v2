import {z} from 'zod';
import {location,ref} from './response-policy-v1';

export const VISIT_FOLLOW_UP_RECEIPT_READ = 'operations.ledger.visit-follow-up.receipt.read.v1';
export const VISIT_FOLLOW_UP_BINDING_READ = 'alerts.visit-follow-up.binding.read.v1';
export const VISIT_FOLLOW_UP_BINDING_CHOICES = 'alerts.visit-follow-up.binding.choices.v1';
const time = z.number().int().nonnegative().safe();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const nanos = z.string().regex(/^(0|[1-9][0-9]{0,19})$/);
const clockSample = z.object({ version:z.literal(1), state:z.literal('synchronized'), bootId:z.string().uuid(), realtimeNs:nanos,
  monotonicBeforeNs:nanos, monotonicAfterNs:nanos, maxErrorUs:z.number().int().positive().max(60000000),
  precisionUs:z.number().int().nonnegative().max(60000000), resolutionNs:z.union([z.literal(1),z.literal(1000)]) }).strict();
export const VisitFollowUpBindingSchema = z.object({ sourceId:ref, sourceRevision:z.number().int().positive().safe(), sourceApprovalHash:digest,
  policyId:ref, policyRevision:z.number().int().positive().safe(), policyHash:digest, label:z.string().trim().min(1).max(240), location, typeKey:ref, registryId:ref, registryIds:z.array(ref).min(1).max(64).refine(ids=>new Set(ids).size===ids.length), siteId:ref }).strict()
  .refine(value=>value.location.siteId===value.siteId&&value.registryIds.includes(value.registryId));
export const VisitFollowUpReceiptSchema = z.object({ version:z.literal(1), tenantId:ref, factId:ref, visitId:ref, areaId:ref, cycleId:ref,
  visitVersion:z.number().int().positive().safe(), deadlineAt:time, occurredAt:time,
  clockProof:z.object({before:clockSample,after:clockSample}).strict(), binding:VisitFollowUpBindingSchema }).strict()
  .refine(value=>value.deadlineAt<=value.occurredAt);
export const VisitFollowUpReceiptReadSchema = z.object({ tenantId:ref, factId:ref, internalToken:z.string().min(1).max(4096) }).strict();
export const VisitFollowUpReceiptResultSchema = z.object({data:VisitFollowUpReceiptSchema.nullable()}).strict();
export const VisitFollowUpBindingReadSchema = z.object({tenantId:ref,internalToken:z.string().min(1).max(4096),binding:VisitFollowUpBindingSchema}).strict();
export const VisitFollowUpBindingResultSchema = z.object({data:VisitFollowUpBindingSchema.nullable()}).strict();
export type VisitFollowUpBinding=z.infer<typeof VisitFollowUpBindingSchema>;
export type VisitFollowUpReceipt=z.infer<typeof VisitFollowUpReceiptSchema>;

export const VisitFollowUpChoicesRequestSchema=z.object({tenantId:ref,internalToken:z.string().min(1).max(4096),actorId:ref,actorType:z.literal('user'),
  permissionId:z.literal('alerts.response_policies.read'),allowedCameraIds:z.array(ref).min(1).max(1000).refine(ids=>new Set(ids).size===ids.length),siteId:ref,registryId:ref}).strict()
  .refine(value=>value.allowedCameraIds.includes(value.registryId));
export const VisitFollowUpChoicesResultSchema=z.object({available:z.boolean(),items:z.array(z.object({binding:VisitFollowUpBindingSchema,label:z.string().trim().min(1).max(240)}).strict()).max(50),limited:z.boolean()}).strict().refine(value=>value.available||value.items.length===0);

export const VisitFollowUpSavedBindingReadSchema=z.object({tenantId:ref,internalToken:z.string().min(1).max(4096),allowedCameraIds:z.array(ref).min(1).max(500),body:z.object({siteId:ref,areaId:ref,visitId:ref,actorId:ref,actorRole:ref}).strict()}).strict();
export const VisitFollowUpLabelResultSchema=z.object({label:z.string().trim().min(1).max(240)}).strict();

export const VisitFollowUpCreateReceiptSchema=z.object({accepted:z.literal(true),tenantId:ref,factId:ref,eventId:ref}).strict();
