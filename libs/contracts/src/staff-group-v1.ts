import { z } from 'zod';
import { ref } from './response-policy-v1';

export const STAFF_GROUP_COMMANDS = {
  list: 'iam.staff-groups.list.v1',
  read: 'iam.staff-groups.read.v1',
  upsert: 'iam.staff-groups.upsert.v1',
  archive: 'iam.staff-groups.archive.v1',
  resolveActiveMembers: 'iam.staff-groups.resolve-active-members.v1',
  readinessCheck: 'iam.staff-groups.readiness-check.v1',
} as const;

const distinct = <T>(values: T[]) => new Set(values).size === values.length;
const timeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const timezone = z.string().trim().min(1).max(64).refine(value => {
  if (/^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, 'IANA timezone required');

export const StaffGroupDutyScheduleSchema = z.object({
  timezone,
  // Sunday = 0. A window ending before its start continues into the next day.
  windows: z.array(z.object({
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7).refine(distinct),
    start: timeOfDay,
    end: timeOfDay,
  }).strict().refine(window => window.start !== window.end, { path: ['end'] })).min(1).max(14),
}).strict();

export const StaffGroupEscalationPolicySchema = z.object({
  onUnattended: z.enum(['notify_supervisor', 'auto_assign_round_robin', 'auto_assign_lead']),
  fallbackGroupId: ref.optional(),
  maxAutoReassignAttempts: z.number().int().min(1).max(5).default(2),
}).strict();

const groupFields = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  siteIds: z.array(ref).max(64).refine(distinct).default([]),
  areaIds: z.array(ref).max(128).refine(distinct).default([]),
  memberPrincipalIds: z.array(ref).min(1).max(50).refine(distinct),
  leadPrincipalId: ref,
  supervisorPrincipalId: ref.optional(),
  dutySchedule: StaffGroupDutyScheduleSchema.optional(),
  escalationPolicy: StaffGroupEscalationPolicySchema,
}).strict();

export const StaffGroupUpsertBodySchema = groupFields.extend({
  groupId: ref.optional(),
  expectedRev: z.number().int().nonnegative().safe(),
  commandId: ref,
}).strict().superRefine((group, context) => {
  if (!group.memberPrincipalIds.includes(group.leadPrincipalId)) {
    context.addIssue({ code: 'custom', path: ['leadPrincipalId'], message: 'Group lead must be a member' });
  }
  if (Boolean(group.groupId) !== (group.expectedRev > 0)) {
    context.addIssue({ code: 'custom', path: ['expectedRev'], message: 'A group update requires its current revision' });
  }
  if (group.escalationPolicy.onUnattended === 'notify_supervisor' && !group.supervisorPrincipalId) {
    context.addIssue({ code: 'custom', path: ['supervisorPrincipalId'], message: 'Supervisor required' });
  }
  if (group.groupId && group.groupId === group.escalationPolicy.fallbackGroupId) {
    context.addIssue({ code: 'custom', path: ['escalationPolicy', 'fallbackGroupId'], message: 'Fallback must be a different group' });
  }
});
export type StaffGroupUpsertBody = z.infer<typeof StaffGroupUpsertBodySchema>;

export const StaffGroupRecordSchema = groupFields.extend({
  tenantId: ref,
  groupId: ref,
  rev: z.number().int().positive().safe(),
  archived: z.boolean(),
}).strict();
export type StaffGroupRecord = z.infer<typeof StaffGroupRecordSchema>;

export const StaffGroupListBodySchema = z.object({
  siteId: ref.optional(),
  cursor: ref.optional(),
  limit: z.number().int().min(1).max(100).default(50),
}).strict();
export const StaffGroupListResultSchema = z.object({
  groups: z.array(StaffGroupRecordSchema).max(100),
  nextCursor: ref.optional(),
}).strict();

export const StaffGroupReadBodySchema = z.object({ groupId: ref }).strict();
export const StaffGroupArchiveBodySchema = StaffGroupReadBodySchema.extend({
  expectedRev: z.number().int().positive().safe(),
  commandId: ref,
}).strict();

export const StaffGroupResolveMembersBodySchema = z.object({
  groupId: ref,
  siteId: ref,
  areaId: ref.optional(),
  registryId: ref,
  workflowId: ref,
  policyRevision: ref,
  requiredRoleIds: z.array(ref).min(1).max(16).refine(distinct),
}).strict();

export const ResolvedGroupMemberSchema = z.object({
  principalId: ref,
  label: z.string().trim().min(1).max(200),
  enabled: z.boolean(),
  onDuty: z.boolean(),
  isLead: z.boolean(),
  cameraAuthorized: z.boolean(),
  hasRequiredTaskRoles: z.boolean(),
}).strict();

export const StaffGroupResolveMembersResultSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }).strict(),
  z.object({
    available: z.literal(true),
    groupId: ref,
    groupName: z.string().trim().min(1).max(100),
    rev: z.number().int().positive().safe(),
    leadPrincipalId: ref,
    supervisorPrincipalId: ref.optional(),
    dutySchedule: StaffGroupDutyScheduleSchema.optional(),
    escalationPolicy: StaffGroupEscalationPolicySchema,
    members: z.array(ResolvedGroupMemberSchema).max(50).refine(members =>
      distinct(members.map(member => member.principalId))),
  }).strict(),
]);
