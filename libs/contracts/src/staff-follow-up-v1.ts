import { z } from 'zod';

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
