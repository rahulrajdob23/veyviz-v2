import assert from 'node:assert/strict';
import test from 'node:test';
import { IncidentTaskStatusV2ResultSchema } from '../dist/incident-task-context-v1.js';
import {
  IncidentTaskStatusV3ResultSchema, TICKET_TRANSITION_EVENT_V3, TicketDrilldownQuerySchema,
  TicketTaskActionV3BodySchema, TicketTransitionV3Schema,
} from '../dist/incident-task-context-v3.js';
import { StaffGroupUpsertBodySchema } from '../dist/staff-group-v1.js';

const scope = { tenantId: 'tenant-a', siteId: 'site-a', registryId: 'camera-a', incidentId: 'incident-a', eventId: 'event-a' };
const action = { eventId: 'event-a', cycleId: 'cycle-a', expectedVersion: 1, commandId: 'command-a' };

test('group writes require a bounded unique membership and its current revision', () => {
  const group = { name: 'Night staff', memberPrincipalIds: ['staff-a'], leadPrincipalId: 'staff-a',
    supervisorPrincipalId: 'supervisor-a', escalationPolicy: { onUnattended: 'notify_supervisor' },
    expectedRev: 0, commandId: 'group-create' };
  assert.equal(StaffGroupUpsertBodySchema.parse(group).escalationPolicy.maxAutoReassignAttempts, 2);
  assert.equal(StaffGroupUpsertBodySchema.safeParse({ ...group, groupId: 'group-a' }).success, false);
  assert.equal(StaffGroupUpsertBodySchema.safeParse({ ...group, memberPrincipalIds: ['staff-a', 'staff-a'] }).success, false);
  assert.equal(StaffGroupUpsertBodySchema.safeParse({ ...group, leadPrincipalId: 'outsider' }).success, false);
  assert.equal(StaffGroupUpsertBodySchema.safeParse({ ...group, dutySchedule: {
    timezone: 'Unknown/Zone', windows: [{ days: [1], start: '21:00', end: '06:00' }],
  } }).success, false);
});

test('actions require a cycle and a version and validate notes and reason codes', () => {
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'claim' }).success, true);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'claim', assigneeId: 'other' }).success, false);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'claim', cycleId: undefined }).success, false);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'release' }).success, true);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'force_assign', assigneeId: 'backup' }).success, false);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'resolve', reasonCode: 'shift_handover', note: 'Resolved' }).success, false);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'resolve', reasonCode: 'false_alarm' }).success, false);
  assert.equal(TicketTaskActionV3BodySchema.safeParse({ ...action, action: 'resolve', reasonCode: 'false_alarm', note: 'Checked site' }).success, true);
});

test('an unclaimed Critical ticket is available in v3 and unrepresentable in v2', () => {
  const current = { ...scope, available: true, actions: [{ action: 'claim', evidenceRefs: {} }], task: {
    cycleId: 'cycle-a', eventVersion: 1, state: 'unclaimed', severity: 'critical', assigneeId: null,
    assignedGroupId: 'group-a', staffGroupRevision: 1, workflowId: 'workflow-a', policyRevision: 'policy-a',
    verificationRequired: true,
  } };
  assert.equal(IncidentTaskStatusV3ResultSchema.parse(current).task.severity, 'critical');
  assert.equal(IncidentTaskStatusV2ResultSchema.safeParse(current).success, false);
  assert.equal(IncidentTaskStatusV3ResultSchema.safeParse({ available: false, ...scope }).success, false);
});

test('v3 transitions keep opening and cycle identity with no v1 event fallback', () => {
  const open = { ...scope, version: 3, eventType: TICKET_TRANSITION_EVENT_V3, openingAlertId: 'alert-a',
    sourceEventId: 'source-a', cycleId: 'cycle-a', eventVersion: 1, commandId: 'open-a', actorId: 'system',
    occurredAt: 1, action: 'open', state: 'unclaimed', severity: 'critical', assignedGroupId: 'group-a',
    staffGroupRevision: 1, assigneeId: null, policyRevision: 'policy-a' };
  assert.equal(TicketTransitionV3Schema.safeParse(open).success, true);
  assert.equal(TicketTransitionV3Schema.safeParse({ ...open, eventType: 'operations.ledger.task.transition.v1' }).success, false);
  assert.equal(TicketTransitionV3Schema.safeParse({ ...open, action: 'escalate' }).success, false);
  assert.equal(TicketTransitionV3Schema.safeParse({ ...open, assigneeId: 'other' }).success, false);
});

test('drill-down uses a valid time window and bounded cursor pages', () => {
  assert.equal(TicketDrilldownQuerySchema.parse({ level: 'tickets', from: '1', to: '2' }).limit, 50);
  assert.equal(TicketDrilldownQuerySchema.safeParse({ level: 'tickets', from: 2, to: 2 }).success, false);
  assert.equal(TicketDrilldownQuerySchema.safeParse({ level: 'tickets', from: 1, to: 2, limit: 101 }).success, false);
});
