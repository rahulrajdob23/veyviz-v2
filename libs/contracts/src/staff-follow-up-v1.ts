import { z } from 'zod';
import {GenericStaffTaskOpeningSchema} from './generic-staff-opening-v1';

const id = z.string().min(1).max(200).refine(value => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value));
export const StaffEnabledReadBodySchema = z.object({ ids: z.array(id).min(1).max(2).refine(ids => new Set(ids).size === ids.length) }).strict();
export const StaffEnabledReadResultSchema = z.union([
  z.object({ available: z.literal(false) }).strict(),
  z.object({ available: z.literal(true), items: z.array(z.object({ id, enabled: z.boolean() }).strict()).min(1).max(2) }).strict(),
]);
export const StaffWorkflowReadPayloadSchema = z.object({ tenantId: id, internalToken: z.string().min(1).max(4096), body: z.object({ workflowId: id, revision: id, registryIds: z.array(id).min(1).max(64).refine(ids => new Set(ids).size === ids.length) }).strict() }).strict();
export const StaffWorkflowReadResultSchema = z.object({ revision: id, attendanceDueMs: z.number().int().positive().safe(), acceptanceDueMs: z.number().int().positive().safe().max(86400000).optional(), reminderMs: z.number().int().positive().safe().max(86400000).optional(), transitionRoles: z.object({
  accept: z.array(id).min(1).max(16), attend: z.array(id).min(1).max(16), resolve: z.array(id).min(1).max(16),
}).strict() }).strict();
export const StaffTaskAssignPayloadSchema = z.object({ tenantId: id, internalToken: z.string().min(1).max(4096), body: z.object({
  decisionId: id, registryId: id, sourceEventId: id, workflowId: id, revision: id, ownerId: id, backupId: id.optional(),
}).strict().refine(value => !value.backupId || value.backupId !== value.ownerId) }).strict();
export const StaffTaskAssignResultSchema = z.object({ eventId: id, taskCycleId: id, version: z.number().int().nonnegative().safe(), state: z.enum(['assigned', 'accepted', 'attended']), assigneeId: id }).strict();

// Current workspace generations are read evidence, never immutable assignment identity.
export const NativeStaffTaskOpeningV2Schema=z.object({incidentId:id,siteId:id,registryId:id,ruleId:id,episodeId:id,openingAlertId:id,sourceEventId:id}).strict();
export const StaffTaskOpeningV2Schema=z.union([NativeStaffTaskOpeningV2Schema,GenericStaffTaskOpeningSchema]);
export const StaffTaskAssignV2BodySchema=z.object({decisionId:id,opening:StaffTaskOpeningV2Schema,workflowId:id,revision:id,
  ownerId:id,backupId:id.optional()}).strict().refine(value=>!value.backupId||value.backupId!==value.ownerId);
export const StaffTaskAssignV2PayloadSchema=z.object({version:z.literal(2),tenantId:id,
  internalToken:z.string().min(1).max(4096),body:StaffTaskAssignV2BodySchema}).strict();
export type StaffTaskAssignV2Body=z.infer<typeof StaffTaskAssignV2BodySchema>;

const assignmentVersion=z.union([z.literal(1),z.literal(2)]),digest=z.string().regex(/^[a-f0-9]{64}$/);
export const StaffTaskAssignmentReadPayloadSchema=z.object({tenantId:id,internalToken:z.string().min(1).max(4096),
  body:z.object({decisionId:id,assignmentVersion,digest}).strict()}).strict();
const receiptIdentity={tenantId:id,decisionId:id,assignmentVersion,commandId:id,digest};
export const StaffTaskAssignmentReadResultSchema=z.discriminatedUnion('status',[
  z.object({...receiptIdentity,status:z.literal('committed'),outcome:StaffTaskAssignResultSchema}).strict(),
  z.object({...receiptIdentity,status:z.literal('absent')}).strict(),
  z.object({...receiptIdentity,status:z.literal('conflict')}).strict(),
  z.object({...receiptIdentity,status:z.literal('unavailable')}).strict(),
]);

export const STAFF_TASK_CURRENT_READ_COMMAND='operations.ledger.staff-task.current.read.v1' as const;
export const StaffTaskCurrentReadPayloadSchema=z.object({tenantId:id,internalToken:z.string().min(1).max(4096),
  body:z.object({eventId:id,taskCycleId:id,registryId:id}).strict(),
}).strict();
export const StaffTaskCurrentReadResultSchema=z.discriminatedUnion('available',[
  z.object({available:z.literal(false)}).strict(),
  z.object({available:z.literal(true),tenantId:id,registryId:id,eventId:id,taskCycleId:id,taskVersion:z.number().int().positive().safe(),
    state:z.enum(['assigned','accepted','attended','resolved','verified']),assigneeId:id,backupId:id.optional(),workflowId:id,revision:id,
    acceptanceDueAt:z.number().int().nonnegative().safe().max(8_640_000_000_000_000).optional(),
    acceptanceOverdueAt:z.number().int().nonnegative().safe().max(8_640_000_000_000_000).optional(),
    dueAt:z.number().int().nonnegative().safe().max(8_640_000_000_000_000).optional(),
    overdueAt:z.number().int().nonnegative().safe().max(8_640_000_000_000_000).optional(),
  }).strict(),
]);
