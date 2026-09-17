import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_INTEGRATION_DESIRED_STATES,
  AI_INTEGRATION_GATE_OUTCOMES,
  AI_INTEGRATION_OBSERVED_STATES,
  AI_INTEGRATION_READINESS_STAGES,
  deriveObservedState,
  furthestPassedStage,
  gateOutcome,
  type AiIntegrationReadinessGate,
} from './ai-integration.readiness';

function allGates(outcome: string): AiIntegrationReadinessGate[] {
  return AI_INTEGRATION_READINESS_STAGES.map((stage) => ({
    stage,
    outcome: outcome as AiIntegrationReadinessGate['outcome'],
  }));
}

function enabled(overrides: Record<string, unknown> = {}) {
  return {
    desiredState: AI_INTEGRATION_DESIRED_STATES.enabled as string,
    ...overrides,
  } as Parameters<typeof deriveObservedState>[0];
}

// The ladder is pack 07 WI-5 lines 142-144. Pinned in order and by length so a stage cannot be
// dropped, reordered or quietly added without this failing.
test('the readiness ladder is the eight WI-5 stages, in order', () => {
  assert.deepEqual(
    [...AI_INTEGRATION_READINESS_STAGES],
    [
      'IDENTITY_ISSUED',
      'CERT_SEEN_AT_EDGE',
      'SYNTHETIC_EVENT_ACCEPTED',
      'OWNER_PERSISTED',
      'READ_MODEL_PROJECTED',
      'CUSTOMER_VISIBLE',
      'WRONG_TENANT_REFUSED',
      'WRONG_CAMERA_REFUSED',
    ],
  );
});

// READY is a verdict, never a gate. A writable READY stage is a single write away from a fail-open.
test('READY is not a stage anything can write', () => {
  assert.ok(!(AI_INTEGRATION_READINESS_STAGES as readonly string[]).includes('READY'));
});

test('a gate nothing has recorded reads as PENDING, never as passed', () => {
  for (const stage of AI_INTEGRATION_READINESS_STAGES) {
    assert.equal(gateOutcome(undefined, stage), AI_INTEGRATION_GATE_OUTCOMES.pending);
    assert.equal(gateOutcome([], stage), AI_INTEGRATION_GATE_OUTCOMES.pending);
  }
});

// The whole point of the aggregate: a freshly created integration has never been proven and says so.
test('an integration with no gates at all is PENDING, not READY', () => {
  assert.equal(deriveObservedState(enabled()), AI_INTEGRATION_OBSERVED_STATES.pending);
  assert.equal(
    deriveObservedState(enabled({ readinessGates: [] })),
    AI_INTEGRATION_OBSERVED_STATES.pending,
  );
});

test('READY requires every gate to have passed', () => {
  assert.equal(
    deriveObservedState(enabled({ readinessGates: allGates(AI_INTEGRATION_GATE_OUTCOMES.passed) })),
    AI_INTEGRATION_OBSERVED_STATES.ready,
  );

  // One gate missing from the array — the shape an older writer or a half-finished canary leaves.
  for (const dropped of AI_INTEGRATION_READINESS_STAGES) {
    const gates = allGates(AI_INTEGRATION_GATE_OUTCOMES.passed).filter(
      (gate) => gate.stage !== dropped,
    );
    assert.equal(
      deriveObservedState(enabled({ readinessGates: gates })),
      AI_INTEGRATION_OBSERVED_STATES.pending,
      `${dropped} missing must not read as READY`,
    );
  }
});

/**
 * The RCA class-3 instance this rule was written from: "a SKIPPED baseline counted as a pass
 * guarded 25 images with nothing". Make `SKIPPED_TENANT_WIDE_SCOPE` count as a pass in
 * `deriveObservedState` and this test goes red.
 */
test('a skipped gate is NEEDS_ACTION, never READY', () => {
  for (const skipped of AI_INTEGRATION_READINESS_STAGES) {
    const gates = allGates(AI_INTEGRATION_GATE_OUTCOMES.passed).map((gate) =>
      gate.stage === skipped
        ? { ...gate, outcome: AI_INTEGRATION_GATE_OUTCOMES.skippedTenantWideScope }
        : gate,
    );
    assert.equal(
      deriveObservedState(enabled({ readinessGates: gates })),
      AI_INTEGRATION_OBSERVED_STATES.needsAction,
      `${skipped} skipped must not read as READY`,
    );
  }
});

test('a failed gate outranks the rest and reports FAILED', () => {
  const gates = allGates(AI_INTEGRATION_GATE_OUTCOMES.passed).map((gate) =>
    gate.stage === 'OWNER_PERSISTED'
      ? { ...gate, outcome: AI_INTEGRATION_GATE_OUTCOMES.failed }
      : gate,
  );
  assert.equal(
    deriveObservedState(enabled({ readinessGates: gates })),
    AI_INTEGRATION_OBSERVED_STATES.failed,
  );
});

test('a recorded failureCode reports FAILED even with every gate passed', () => {
  assert.equal(
    deriveObservedState(
      enabled({
        failureCode: 'ai_integration_certificate_still_issued',
        readinessGates: allGates(AI_INTEGRATION_GATE_OUTCOMES.passed),
      }),
    ),
    AI_INTEGRATION_OBSERVED_STATES.failed,
  );
});

// A switched-off integration has no readiness question. Reporting it FAILED would fill the operator
// portal with alarms that mean "off".
test('a disabled integration is DISABLED, whatever its gates say', () => {
  for (const outcome of Object.values(AI_INTEGRATION_GATE_OUTCOMES)) {
    assert.equal(
      deriveObservedState({
        desiredState: AI_INTEGRATION_DESIRED_STATES.disabled,
        failureCode: 'anything',
        readinessGates: allGates(outcome),
      }),
      AI_INTEGRATION_OBSERVED_STATES.disabled,
    );
  }
});

test('furthestPassedStage reports the contiguous prefix, not the highest pass', () => {
  assert.equal(furthestPassedStage([]), undefined);
  assert.equal(furthestPassedStage(undefined), undefined);

  const twoPassed: AiIntegrationReadinessGate[] = [
    { stage: 'IDENTITY_ISSUED', outcome: AI_INTEGRATION_GATE_OUTCOMES.passed },
    { stage: 'CERT_SEEN_AT_EDGE', outcome: AI_INTEGRATION_GATE_OUTCOMES.passed },
  ];
  assert.equal(furthestPassedStage(twoPassed), 'CERT_SEEN_AT_EDGE');

  // A later pass over an earlier gap is a broken canary, not progress: reporting CUSTOMER_VISIBLE
  // here would tell an operator the integration is nearly ready when the certificate was never
  // seen at the edge at all.
  const gapped: AiIntegrationReadinessGate[] = [
    { stage: 'IDENTITY_ISSUED', outcome: AI_INTEGRATION_GATE_OUTCOMES.passed },
    { stage: 'CUSTOMER_VISIBLE', outcome: AI_INTEGRATION_GATE_OUTCOMES.passed },
  ];
  assert.equal(furthestPassedStage(gapped), 'IDENTITY_ISSUED');
});
