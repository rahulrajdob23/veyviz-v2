import {z} from 'zod';
import {ref} from './response-policy-v1';
import {GenericStaffTaskOpeningSchema} from './generic-staff-opening-v1';
import {LedgerTaskTransitionIdentitySchema} from './ledger-task-transition-v1';

export const GENERIC_LEDGER_FACT_COMMAND='alerts.ledger.generic-fact.accept.v1' as const;
const genericFactBase=z.object({tenantId:ref,factId:ref,eventId:ref,incidentId:ref,cameraId:ref,registryId:ref,
  opening:GenericStaffTaskOpeningSchema,sourceEventIds:z.array(ref).min(1).max(100).refine(ids=>new Set(ids).size===ids.length),
  taskVersion:z.number().int().positive().safe(),actorId:ref,occurredAt:z.number().int().nonnegative().safe().max(8_640_000_000_000_000),
  evidenceRefs:z.object({snapshotObjectId:z.string().trim().min(1).max(512).optional(),
    clipObjectId:z.string().trim().min(1).max(512).optional(),recordingId:z.string().trim().min(1).max(512).optional()}).strict(),
});
const sameScope=(value:z.infer<typeof genericFactBase>)=>value.incidentId===value.opening.incidentId&&value.cameraId===value.registryId&&
  value.registryId===value.opening.registryId&&value.sourceEventIds.includes(value.opening.sourceEventId);
export const GenericLedgerTaskTransitionFactSchema=genericFactBase.extend({
  eventType:z.literal('operations.ledger.task.transition.v1'),action:z.enum(['assign','accept','attend','resolve','verify','reopen']),
  taskTransition:LedgerTaskTransitionIdentitySchema,
}).strict().refine(sameScope,'Committed generic source scope required');
export const GenericLedgerDeadlineIdentitySchema=z.object({kind:z.enum(['acceptance','attendance']),taskPolicyRevision:ref,taskCycleId:ref,
  deadlineAt:z.number().int().nonnegative().safe().max(8_640_000_000_000_000),
}).strict();
// The canonical kernel-clock owner validates these samples before any timed policy consumption.
export const GenericLedgerDeadlineFactSchema=genericFactBase.extend({eventType:z.enum(['operations.ledger.task.acceptance-overdue.v1','operations.ledger.action.overdue.v1']),
  action:z.literal('overdue'),deadline:GenericLedgerDeadlineIdentitySchema.extend({
    clockProof:z.object({before:z.record(z.unknown()),after:z.record(z.unknown())}).strict().optional(),
  }).strict(),
}).strict().refine(sameScope,'Committed generic source scope required').refine(value=>value.deadline.deadlineAt<=value.occurredAt&&
  (value.eventType==='operations.ledger.task.acceptance-overdue.v1'
    ?value.deadline.kind==='acceptance'&&value.actorId==='operations-ledger-service':value.deadline.kind==='attendance'),'Actual overdue deadline identity required');
export const GenericLedgerFactSchema=z.union([GenericLedgerTaskTransitionFactSchema,GenericLedgerDeadlineFactSchema]);
export type GenericLedgerFact=z.infer<typeof GenericLedgerFactSchema>;
export const GenericLedgerFactPayloadSchema=z.object({tenantId:ref,internalToken:z.string().min(1).max(4096),body:GenericLedgerFactSchema})
  .strict().refine(value=>value.tenantId===value.body.tenantId,'Tenant scope required');
const receiptIdentity={version:z.literal(1),accepted:z.literal(true),tenantId:ref,factId:ref,
  incidentId:ref,eventId:ref,bodyHash:z.string().regex(/^[a-f0-9]{64}$/),
  journalRevision:z.number().int().positive().safe(),
};
export const GenericLedgerFactReceiptSchema=z.union([
  z.object({...receiptIdentity,taskTransition:LedgerTaskTransitionIdentitySchema,deadline:z.never().optional()}).strict(),
  z.object({...receiptIdentity,deadline:GenericLedgerDeadlineIdentitySchema,taskTransition:z.never().optional()}).strict(),
]);
