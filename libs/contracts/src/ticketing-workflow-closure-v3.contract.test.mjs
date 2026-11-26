import assert from 'node:assert/strict';
import test from 'node:test';
import { OperationsLedgerTaskPolicySchema } from '../dist/api-gateway-commands.js';
import { TicketingWorkflowClosurePolicyV3Schema } from '../dist/ticketing-workflow-closure-v3.js';

const policy = {
  schemaVersion: 'ticketingWorkflowClosureV3',
  tenantId: 'tenant-a', workflowId: 'workflow-a', workflowRevision: 'workflow-r1',
  evidenceKinds: { resolve: [], verify: [] },
  verification: { required: true, requireDistinctActor: true },
};
const parse = input => TicketingWorkflowClosurePolicyV3Schema.safeParse(input);

test('requires explicit V3 evidence kinds independently for Resolve and Verify', () => {
  assert.deepEqual(TicketingWorkflowClosurePolicyV3Schema.parse(policy), policy);
  const combinations = [
    { resolve: ['recordingId', 'clipObjectId'], verify: [] },
    { resolve: [], verify: ['snapshotObjectId'] },
  ];
  for (const evidenceKinds of combinations) {
    assert.deepEqual(TicketingWorkflowClosurePolicyV3Schema.parse({ ...policy, evidenceKinds }).evidenceKinds, evidenceKinds);
  }
  for (const evidenceKinds of [undefined, {}, { resolve: [] }, { verify: [] }, { resolve: [], verify: null },
    { resolve: [], verify: [], attend: [] }, { resolve: ['photo'], verify: [] },
    { resolve: [], verify: ['clipObjectId', 'clipObjectId'] }]) {
    assert.equal(parse({ ...policy, evidenceKinds }).success, false);
  }
});

test('binds V3 closure configuration to a tenant and exact workflow revision', () => {
  for (const changed of [
    { schemaVersion: undefined }, { schemaVersion: 'responsePolicyV2' }, { tenantId: undefined },
    { workflowId: ' workflow-a' }, { workflowRevision: undefined }, { workflowRevision: '' },
    { workflowRevision: 1 }, { actorId: 'untrusted-principal' }, { enabled: true },
  ]) {
    assert.equal(parse({ ...policy, ...changed }).success, false);
  }
});

test('allows one-step closure or verification by a distinct actor only', () => {
  const verification = { required: false, requireDistinctActor: false };
  assert.deepEqual(TicketingWorkflowClosurePolicyV3Schema.parse({ ...policy, verification }).verification, verification);
  for (const invalid of [
    undefined, {}, { required: true }, { required: false },
    { required: true, requireDistinctActor: false },
    { required: false, requireDistinctActor: true },
    { required: true, requireDistinctActor: true, actorId: 'untrusted-principal' },
  ]) {
    assert.equal(parse({ ...policy, verification: invalid }).success, false);
  }
});

test('retains required evidence in the legacy workflow contract', () => {
  const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
  const legacy = {
    revision: 'legacy-r1', attendanceDueMs: 60000, escalationRoleId: 'supervisor',
    transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
    evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])),
  };
  assert.deepEqual(OperationsLedgerTaskPolicySchema.parse(legacy), legacy);
  for (const action of ['resolve', 'verify']) {
    assert.equal(OperationsLedgerTaskPolicySchema.safeParse({
      ...legacy, evidenceKinds: { ...legacy.evidenceKinds, [action]: [] },
    }).success, false);
  }
  assert.equal(OperationsLedgerTaskPolicySchema.safeParse(policy).success, false);
  assert.equal(parse(legacy).success, false);
});
