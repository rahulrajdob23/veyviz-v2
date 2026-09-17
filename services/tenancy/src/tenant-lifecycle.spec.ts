import assert from 'node:assert/strict';
import test from 'node:test';
import { TENANT_LIFECYCLE_STATES } from '@veyviz/contracts';
import {
  TENANT_APPROVAL_STATE,
  TENANT_LIFECYCLE_ERROR_CODE,
  TENANT_LIFECYCLE_TRANSITIONS,
  assertLegalLifecycleTransition,
  isLegalLifecycleTransition,
  lifecycleMachineCoversContract,
} from './tenant-lifecycle';

// `tenancy.tenant.approve` refuses any state but this one, and writes `approvedBy` WITHOUT moving
// the tenant — the move it unblocks stays the engine's. That is only coherent while the machine
// still has an edge out of the approval state into provisioning: delete it and approval becomes a
// write that unblocks nothing, with no other test in the tree saying so.
test('approval parks in a state the machine can still leave for PROVISIONING', () => {
  assert.equal(TENANT_APPROVAL_STATE, 'PENDING_APPROVAL');
  assert.ok(
    isLegalLifecycleTransition(TENANT_APPROVAL_STATE, 'PROVISIONING'),
    'approval would unblock nothing without the PENDING_APPROVAL -> PROVISIONING edge',
  );
  // And approval adds no edge of its own: the approval state's targets are unchanged.
  assert.deepEqual(TENANT_LIFECYCLE_TRANSITIONS[TENANT_APPROVAL_STATE], [
    'PROVISIONING',
    'PROVISIONING_FAILED',
  ]);
});

test('every contract lifecycle state is a declared node of the machine', () => {
  assert.equal(lifecycleMachineCoversContract(), true);
  assert.deepEqual(
    Object.keys(TENANT_LIFECYCLE_TRANSITIONS).sort(),
    [...TENANT_LIFECYCLE_STATES].sort(),
  );
});

test('every declared target is itself a known state', () => {
  // A typo in a target is not a compile error under a `readonly string[]` value position, and it
  // would silently make one edge unreachable rather than fail anywhere visible.
  const known = new Set<string>(TENANT_LIFECYCLE_STATES);
  for (const [from, targets] of Object.entries(TENANT_LIFECYCLE_TRANSITIONS)) {
    for (const to of targets) {
      assert.ok(known.has(to), `${from} -> ${to} names a state the contract does not declare`);
    }
  }
});

test('the pack 01 happy path is legal end to end', () => {
  const path = [
    'DRAFT',
    'VALIDATING',
    'PENDING_APPROVAL',
    'PROVISIONING',
    'VERIFYING',
    'ACTIVE',
  ] as const;
  for (let index = 0; index < path.length - 1; index += 1) {
    assert.equal(
      isLegalLifecycleTransition(path[index], path[index + 1]),
      true,
      `${path[index]} -> ${path[index + 1]} must be legal`,
    );
  }
});

test('the contract deletion chain is legal end to end', () => {
  const chain = [
    'ACTIVE',
    'DELETION_REQUESTED',
    'FROZEN',
    'RETENTION_HOLD',
    'PURGE_APPROVED',
    'PURGING',
    'DELETED',
  ] as const;
  for (let index = 0; index < chain.length - 1; index += 1) {
    assert.equal(isLegalLifecycleTransition(chain[index], chain[index + 1]), true);
  }
});

// MUTATION PROOF: add `'ACTIVE'` to `PROVISIONING_FAILED` in TENANT_LIFECYCLE_TRANSITIONS and
// this test goes red while every other test in this file stays green.
test('PROVISIONING_FAILED is retryable and sweepable, and reaches nothing else', () => {
  assert.deepEqual([...TENANT_LIFECYCLE_TRANSITIONS.PROVISIONING_FAILED].sort(), [
    'DELETION_REQUESTED',
    'PROVISIONING',
  ]);
  assert.equal(isLegalLifecycleTransition('PROVISIONING_FAILED', 'ACTIVE'), false);
  assert.equal(isLegalLifecycleTransition('PROVISIONING_FAILED', 'VERIFYING'), false);
});

test('DELETED is terminal', () => {
  assert.deepEqual(TENANT_LIFECYCLE_TRANSITIONS.DELETED, []);
  for (const state of TENANT_LIFECYCLE_STATES) {
    assert.equal(isLegalLifecycleTransition('DELETED', state), false);
  }
});

test('a state is never legally a transition to itself', () => {
  // Re-entering a state is the shape a resumed step takes, and the engine handles it by NOT
  // transitioning rather than by declaring a self-edge. A self-edge would also make the failure
  // path silently re-write a state it had already written.
  for (const state of TENANT_LIFECYCLE_STATES) {
    assert.equal(isLegalLifecycleTransition(state, state), false, `${state} has a self-edge`);
  }
});

// MUTATION PROOF: make `assertLegalLifecycleTransition` return instead of throw, and this goes red.
test('an illegal transition throws with the stable code and both states', () => {
  assert.throws(
    () => assertLegalLifecycleTransition('DRAFT', 'ACTIVE'),
    (error: unknown) => {
      const body = (error as { response?: Record<string, unknown> }).response;
      assert.equal(body?.code, TENANT_LIFECYCLE_ERROR_CODE);
      assert.equal(body?.from, 'DRAFT');
      assert.equal(body?.to, 'ACTIVE');
      assert.equal((error as { getStatus?: () => number }).getStatus?.(), 409);
      return true;
    },
  );
});

test('a legal transition is silent', () => {
  assert.doesNotThrow(() => assertLegalLifecycleTransition('DRAFT', 'VALIDATING'));
});
