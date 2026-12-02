import { z } from 'zod';
import { ref } from './response-policy-v1';

export const TICKET_COMMANDS_V3 = {
  assign: 'operations.ledger.staff-task.assign.v3',
  action: 'operations.ledger.tasks.action.v3',
  drilldown: 'operations.ledger.tickets.drilldown.v3',
  status: 'operations.ledger.incidents.task-status.v3',
} as const;
export const TICKET_TRANSITION_EVENT_V3 = 'operations.ledger.ticket.transition.v3';

export const TICKET_TASK_STATES_V3 = ['unclaimed', 'assigned', 'accepted', 'attended', 'resolved', 'verified'] as const;
export const TICKET_TASK_ACTIONS_V3 = ['claim', 'release', 'assign', 'force_assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'] as const;
export const TICKET_RESOLUTION_CODES = [
  'genuine_resolved', 'false_alarm', 'maintenance_needed', 'escalated_external', 'authorized_activity',
] as const;
const assignmentReasons = ['unattended_takeover', 'shift_handover', 'skill_match', 'responder_unavailable'] as const;
const resolutionCode = z.enum(TICKET_RESOLUTION_CODES);
const assignmentReason = z.enum(assignmentReasons);
const action = z.enum(TICKET_TASK_ACTIONS_V3);
const state = z.enum(TICKET_TASK_STATES_V3);
const severity = z.enum(['low', 'medium', 'high', 'critical']);
const revision = z.number().int().positive().safe();
const epoch = z.number().int().nonnegative().safe();
const taskEvidenceRef = z.string().min(1).max(512).refine(value =>
  value === value.trim() && !/[\u0000-\u001f\u007f]/.test(value));

const evidenceRefs = z.object({
  snapshotObjectId: taskEvidenceRef.optional(),
  clipObjectId: taskEvidenceRef.optional(),
  recordingId: taskEvidenceRef.optional(),
}).strict();
const taskIdentity = { eventId: ref, cycleId: ref, expectedVersion: revision };

export const TicketTaskActionV3BodySchema = z.object({
  ...taskIdentity,
  action,
  commandId: ref,
  assigneeId: ref.optional(),
  reasonCode: z.union([resolutionCode, assignmentReason]).optional(),
  note: z.string().trim().min(1).max(2000).optional(),
  evidenceRefs: evidenceRefs.optional(),
}).strict().superRefine((value, context) => {
  const assigning = value.action === 'assign' || value.action === 'force_assign';
  if (assigning !== Boolean(value.assigneeId)) {
    context.addIssue({ code: 'custom', path: ['assigneeId'], message: 'An assignee is required only for assignment' });
  }
  if (value.action === 'force_assign' && !assignmentReason.safeParse(value.reasonCode).success) {
    context.addIssue({ code: 'custom', path: ['reasonCode'], message: 'Force assignment requires an assignment reason' });
  }
  if (value.action === 'resolve' && !resolutionCode.safeParse(value.reasonCode).success) {
    context.addIssue({ code: 'custom', path: ['reasonCode'], message: 'Resolution requires a resolution code' });
  }
  if (value.action === 'resolve' && !value.note) {
    context.addIssue({ code: 'custom', path: ['note'], message: 'Resolution requires a note' });
  }
});
export type TicketTaskActionV3Body = z.infer<typeof TicketTaskActionV3BodySchema>;

export const IncidentTaskStatusV3BodySchema = z.object({ incidentId: ref, commandId: ref }).strict();

export const IncidentTaskStatusV3ResultSchema = z.discriminatedUnion('available', [
  z.object({ available: z.literal(false) }).strict(),
  z.object({
    available: z.literal(true),
    tenantId: ref,
    siteId: ref,
    registryId: ref,
    incidentId: ref,
    eventId: ref,
    task: z.object({
      cycleId: ref,
      eventVersion: revision,
      state,
      severity,
      assigneeId: ref.nullable(),
      assignedGroupId: ref,
      staffGroupRevision: revision,
      workflowId: ref,
      policyRevision: ref,
      verificationRequired: z.boolean(),
      acceptanceDueAt: epoch.optional(),
      attendanceDueAt: epoch.optional(),
    }).strict(),
    actions: z.array(z.object({ action, evidenceRefs }).strict()).max(TICKET_TASK_ACTIONS_V3.length)
      .refine(values => new Set(values.map(value => value.action)).size === values.length),
  }).strict(),
]);
export type IncidentTaskStatusV3Result = z.infer<typeof IncidentTaskStatusV3ResultSchema>;

export const TicketDrilldownQuerySchema = z.object({
  level: z.enum(['portfolio', 'site', 'area', 'group', 'tickets']),
  siteId: ref.optional(),
  areaId: ref.optional(),
  staffGroupId: ref.optional(),
  state: z.enum(['all', 'unattended', 'sla_breached', 'in_progress', 'pending_verify', 'resolved']).default('all'),
  severity: severity.optional(),
  from: z.coerce.number().int().nonnegative().safe(),
  to: z.coerce.number().int().nonnegative().safe(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  includeFilterChoices: z.literal('1').optional(),
}).strict().refine(query => query.from < query.to, { path: ['to'], message: 'End must follow start' });
export type TicketDrilldownQuery = z.infer<typeof TicketDrilldownQuerySchema>;

export const TicketTransitionV3Schema = z.object({
  version: z.literal(3),
  eventType: z.literal(TICKET_TRANSITION_EVENT_V3),
  tenantId: ref,
  siteId: ref,
  registryId: ref,
  incidentId: ref,
  openingAlertId: ref,
  sourceEventId: ref,
  eventId: ref,
  cycleId: ref,
  eventVersion: revision,
  commandId: ref,
  actorId: ref,
  occurredAt: epoch,
  action: z.enum(['open', 'escalate', ...TICKET_TASK_ACTIONS_V3]),
  state,
  severity,
  assignedGroupId: ref,
  staffGroupRevision: revision,
  assigneeId: ref.nullable(),
  policyRevision: ref,
  escalationLevel: revision.optional(),
}).strict().superRefine((transition, context) => {
  if ((transition.action === 'escalate') !== (transition.escalationLevel !== undefined)) {
    context.addIssue({ code: 'custom', path: ['escalationLevel'], message: 'Level is required only for escalation' });
  }
  if (transition.state === 'unclaimed' && transition.assigneeId !== null) {
    context.addIssue({ code: 'custom', path: ['assigneeId'], message: 'Unclaimed tickets cannot have an assignee' });
  }
});
export type TicketTransitionV3 = z.infer<typeof TicketTransitionV3Schema>;

export const COMMAND_TOWER_ESCALATION_REASONS_HEADER = 'x-veyviz-ticket-escalation-reasons';
export const TicketCommandTowerFilterChoicesV3Schema = z.object({
  areas: z.array(z.object({ areaId: ref, label: ref.optional() }).strict()).max(64)
    .refine(areas => new Set(areas.map(area => area.areaId)).size === areas.length),
  staffGroupIds: z.array(ref).max(500).refine(ids => new Set(ids).size === ids.length),
}).strict();

export const TicketCommandTowerEscalationReasonV3Schema = z.enum([
  'no_eligible_members', 'group_policy', 'automatic_limit', 'no_untried_member',
]);
export const TicketCommandTowerEscalationV3Schema = z.object({
  eventVersion: revision,
  commandId: ref,
  reason: TicketCommandTowerEscalationReasonV3Schema,
}).strict();
export type TicketCommandTowerEscalationV3 = z.infer<typeof TicketCommandTowerEscalationV3Schema>;

export const TicketCommandTowerDetailV3Schema = z.object({
  status: IncidentTaskStatusV3ResultSchema.options[1],
  timeline: z.array(TicketTransitionV3Schema).max(50).nullable(),
  escalationReasons: z.array(TicketCommandTowerEscalationV3Schema).min(1).max(50).optional(),
}).strict().refine(detail => {
  if (!detail.escalationReasons) return true;
  const versions = new Set(detail.escalationReasons.map(reason => reason.eventVersion));
  return versions.size === detail.escalationReasons.length && detail.escalationReasons.every(reason =>
    detail.timeline?.some(item => item.action === 'escalate' && item.eventVersion === reason.eventVersion &&
      item.commandId === reason.commandId));
}, { path: ['escalationReasons'], message: 'Each escalation reason must identify a distinct timeline transition' });

export const TICKET_INCIDENT_RESOLUTION_COMMAND_V3 = 'alerts.ledger.ticket-resolution.accept.v3' as const;
export const TicketIncidentResolutionFactV3Schema = TicketTransitionV3Schema.refine(transition =>
  (transition.action === 'resolve' && transition.state === 'resolved') ||
  (transition.action === 'verify' && transition.state === 'verified'));
