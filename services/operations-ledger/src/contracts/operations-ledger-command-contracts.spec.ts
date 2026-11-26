import { OperationsLedgerTaskPolicyReadPayloadSchema, OperationsLedgerTaskPolicySchema } from '@veyviz/contracts';
import {
  OPERATIONS_LEDGER_COMMANDS,
  OPERATIONS_LEDGER_EXTRACTION_CONTRACT,
} from './operations-ledger-command-contracts';

describe('operations ledger extraction contract', () => {
  it('keeps acceptance timing optional and requires a deadline for reminders', () => {
    const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    const policy = { revision: 'r1', attendanceDueMs: 60000, escalationRoleId: 'role', transitionRoles: Object.fromEntries(actions.map(action => [action, ['role']])), evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };
    expect(OperationsLedgerTaskPolicySchema.parse(policy)).toEqual(policy);
    expect(OperationsLedgerTaskPolicySchema.parse({ ...policy, acceptanceDueMs: 1000, reminderMs: 2000 })).toMatchObject({ acceptanceDueMs: 1000, reminderMs: 2000 });
    expect(OperationsLedgerTaskPolicySchema.safeParse({ ...policy, reminderMs: 2000 }).success).toBe(false);
  });
  it('declares the complete owner command surface', () => {
    expect(OPERATIONS_LEDGER_COMMANDS).toHaveLength(46);
    expect(OPERATIONS_LEDGER_COMMANDS).toEqual(expect.arrayContaining([
      'operations.ledger.task-policy.list.v1',
      'operations.ledger.staff-workflow.read.v1',
      'operations.ledger.staff-task.assign.v1',
      'operations.ledger.events.review.v2', 'operations.ledger.exceptions.decision.v2', 'operations.ledger.tasks.action.v1', 'operations.ledger.tasks.capabilities.v1', 'operations.ledger.task-policy.read.v1', 'operations.ledger.task-policy.write.v1',
      'operations.ledger.task-policy.write.v3',
      'operations.ledger.visits.create.v1', 'operations.ledger.visits.list.v1', 'operations.ledger.visits.transition.v1', 'operations.ledger.visits.choices.v1',
    ]));
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.events');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.reports.get');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.lpr_visit_decision.record');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.areas.upsert');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.calibration_published');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.analytics_events.publish');
    expect(OPERATIONS_LEDGER_COMMANDS).toContain('operations.ledger.outbox.replay');
  });

  it('requires an explicit workflow for camera-scoped queue reads and rejects forged actor fields', () => {
    const envelope = { tenantId: 'tenant', internalToken: 'token', allowedCameraIds: ['camera'], body: { actorId: 'actor', actorRole: 'role' } };
    expect(OperationsLedgerTaskPolicyReadPayloadSchema.safeParse({ ...envelope, body: { ...envelope.body, workflowId: 'named', scopedQueue: true } }).success).toBe(true);
    expect(OperationsLedgerTaskPolicyReadPayloadSchema.safeParse({ ...envelope, body: { ...envelope.body, scopedQueue: true } }).success).toBe(false);
    expect(OperationsLedgerTaskPolicyReadPayloadSchema.safeParse({ ...envelope, body: { ...envelope.body, workflowId: 'named', scopedQueue: true, eventId: 'event' } }).success).toBe(false);
    expect(OperationsLedgerTaskPolicyReadPayloadSchema.safeParse({ ...envelope, body: { ...envelope.body, actorIdOverride: 'forged' } }).success).toBe(false);
  });
  it('declares the owner service authoritative after migration', () => {
    expect(OPERATIONS_LEDGER_EXTRACTION_CONTRACT).toMatchObject({
      ownerService: 'operations-ledger-service',
      privateDb: 'veyviz_operations_ledger',
      appUser: 'veyviz_operations_ledger_app',
      commandCount: 46,
      analyticsCompatibilityPreserved: false,
      productionReady: true,
    });
  });
});
