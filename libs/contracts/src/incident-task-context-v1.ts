import { z } from 'zod';
import { ref } from './response-policy-v1';
import { LedgerTaskTransitionIdentitySchema } from './ledger-task-transition-v1';

const actor = { actorId: ref, actorRole: ref };
export const IncidentTaskOpeningSchema = z.object({
  version: z.literal(1), tenantId: ref, incidentId: ref, siteId: ref,
  registryId: ref, ruleId: ref, episodeId: ref, openingAlertId: ref,
  sourceEventId: ref, openedAt: z.string().datetime().refine(value =>
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, 'Canonical UTC timestamp required'),
  openingHash: z.string().regex(/^[a-f0-9]{64}$/),
  workspaceGeneration: z.number().int().nonnegative().safe(),
}).strict();
export type IncidentTaskOpening = z.infer<typeof IncidentTaskOpeningSchema>;
export const ResolveLedgerOpeningBodySchema = z.object({
  incidentId: ref, allowedCameraIds: z.array(ref).min(1).max(500),
}).strict();
export const IncidentTaskContextBodySchema = z.object({ incidentId: ref, commandId: ref }).strict();
export const IncidentTaskContextOwnerBodySchema = IncidentTaskContextBodySchema.extend(actor).strict();
export const IncidentTaskContextResultSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false), reason: z.literal('configuration_required').optional() }).strict(),
  z.object({ available: z.literal(true), eventId: ref }).strict(),
]);

// Status is a bounded owner snapshot, not a future authorization lease.
export const IncidentTaskStatusV2BodySchema = IncidentTaskContextBodySchema;
export const IncidentTaskStatusV2OwnerBodySchema = IncidentTaskStatusV2BodySchema.extend({
  actorId: ref, roles: z.array(ref).max(16).refine(values => new Set(values).size === values.length),
  expectedEventId: ref, expectedRegistryId: ref, expectedWorkflowId: ref,
  expectedPolicyRevision: ref, expectedEventVersion: z.number().int().positive().safe(),
}).strict();
const taskAction = z.enum(['assign','accept','attend','resolve','verify','reopen']);
const taskEvidenceRef=z.string().min(1).max(512).refine(value=>value===value.trim()&&!/[\u0000-\u001f\u007f]/.test(value));
const taskEvidence = z.object({snapshotObjectId:taskEvidenceRef.optional(),clipObjectId:taskEvidenceRef.optional(),recordingId:taskEvidenceRef.optional()}).strict();
export const IncidentTaskStatusV2ResultSchema = z.discriminatedUnion('available',[
  z.object({available:z.literal(false)}).strict(),
  z.object({available:z.literal(true),tenantId:ref,eventId:ref,registryId:ref,siteId:ref,expectedPolicyRevision:ref,
    task:z.object({cycleId:ref,eventVersion:z.number().int().positive().safe(),state:z.enum(['assigned','accepted','attended','resolved','verified']),
      assigneeId:ref,backupId:ref.optional(),workflowId:ref,policyRevision:ref}).strict(),
    actions:z.array(z.object({action:taskAction,evidenceRefs:taskEvidence}).strict()).max(6)
      .refine(values=>new Set(values.map(value=>value.action)).size===values.length),
  }).strict(),
]);

// Accepted owner reservation shape for existing-task reads, never assignment authority.
export const IncidentTaskCommittedTransitionSchema = z.object({
  tenantId: ref, factId: ref, incidentId: ref, cameraId: ref, registryId: ref.optional(),
  opening: IncidentTaskOpeningSchema.pick({ ruleId: true, episodeId: true, registryId: true,
    openingAlertId: true, sourceEventId: true }).strict(),
  eventId: ref, sourceEventIds: z.array(ref).min(1).max(100),
  taskVersion: z.number().int().positive().safe(),
  eventType: z.literal('operations.ledger.task.transition.v1'),
  actorId: ref, occurredAt: z.number().int().nonnegative().safe(),
  action: z.enum(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen']),
  evidenceRefs: z.object({
    snapshotObjectId: z.string().trim().min(1).max(512).optional(),
    clipObjectId: z.string().trim().min(1).max(512).optional(),
    recordingId: z.string().trim().min(1).max(512).optional(),
  }).strict(),
  taskTransition: LedgerTaskTransitionIdentitySchema,
}).strict().refine(value => (value.registryId ?? value.cameraId) === value.opening.registryId &&
  value.sourceEventIds.includes(value.opening.sourceEventId), 'Committed opening identity required');
export type IncidentTaskCommittedTransition = z.infer<typeof IncidentTaskCommittedTransitionSchema>;
