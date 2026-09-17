/**
 * Pack 07 WI-5's staged readiness ladder, and the one function that turns it into the customer
 * -visible verdict.
 *
 * The pack's outcome sentence is "reports a truthful `READY` / `NEEDS_ACTION` / `FAILED`", and the
 * thing it is replacing is named in WI-5: "pod runs, cert exists". That old rule is RCA class 2 in
 * its purest form — two facts that are true of an integration that has never processed a frame,
 * presented as readiness.
 *
 * WI-1 puts `readiness` on the aggregate; WI-5 builds the canary that fills it. This module is the
 * first half: the vocabulary, the order, and the derivation. **Nothing in this repo runs a canary
 * yet**, so every gate on a freshly created integration is `PENDING` and the integration is
 * `PENDING`, never `READY`.
 */

/**
 * What the tenant asked for. Two values, because that is all an integration can be asked to be.
 *
 * Declared here rather than in the model so `deriveObservedState` reads the same constant the
 * schema enum is built from; a third copy of the string `'ENABLED'` is how the verdict and the
 * store stop agreeing.
 */
export const AI_INTEGRATION_DESIRED_STATES = {
  enabled: 'ENABLED',
  disabled: 'DISABLED',
} as const;

export type AiIntegrationDesiredState =
  (typeof AI_INTEGRATION_DESIRED_STATES)[keyof typeof AI_INTEGRATION_DESIRED_STATES];

/**
 * Pack 07 WI-5 lines 142-144, in order, minus the trailing `READY`.
 *
 * `READY` is deliberately NOT a stage. It is the verdict reached when every stage has passed, and
 * making it a stage would let it be *written* — a canary (or a bug, or an operator) could set the
 * last stage to READY without the eight before it, which is precisely the fail-open this ladder
 * exists to prevent. The verdict is derived, never stored; see `deriveObservedState`.
 *
 * `WRONG_CAMERA_REFUSED` tests the addendum's **layer 4** (a result naming a camera outside the
 * submitting service client's assignment is refused at ingest), not a stream-pull wall. That is why
 * it can pass honestly today-forward rather than sitting skipped forever: the addendum reframed it
 * (pack 07 lines 219-221). The read-side stream-pull variant is deferred and is not on this ladder
 * at all — an absent gate cannot be mistaken for a passing one.
 */
export const AI_INTEGRATION_READINESS_STAGES = [
  'IDENTITY_ISSUED',
  'CERT_SEEN_AT_EDGE',
  'SYNTHETIC_EVENT_ACCEPTED',
  'OWNER_PERSISTED',
  'READ_MODEL_PROJECTED',
  'CUSTOMER_VISIBLE',
  'WRONG_TENANT_REFUSED',
  'WRONG_CAMERA_REFUSED',
] as const;

export type AiIntegrationReadinessStage = (typeof AI_INTEGRATION_READINESS_STAGES)[number];

/**
 * What one gate can say, and the reason `SKIPPED_TENANT_WIDE_SCOPE` is a fourth value rather than a
 * flavour of `PASSED`.
 *
 * WI-5: "mark the gate `SKIPPED_TENANT_WIDE_SCOPE` rather than lying with a pass". The RCA record
 * has the counter-example already paid for: a SKIPPED baseline counted as a pass guarded 25 images
 * with nothing (03, class 3). So a skip is its own outcome, it is NOT ready, and `deriveObservedState`
 * answers `NEEDS_ACTION` for it — a human has to decide whether an unprovable gate is acceptable.
 *
 * `PENDING` is what an ABSENT gate reads as. That is the load-bearing default: a canary that never
 * ran, a stage a later work item adds, and a record written by an older build all resolve to "not
 * proven", never to "proven".
 */
export const AI_INTEGRATION_GATE_OUTCOMES = {
  pending: 'PENDING',
  passed: 'PASSED',
  failed: 'FAILED',
  skippedTenantWideScope: 'SKIPPED_TENANT_WIDE_SCOPE',
} as const;

export type AiIntegrationGateOutcome =
  (typeof AI_INTEGRATION_GATE_OUTCOMES)[keyof typeof AI_INTEGRATION_GATE_OUTCOMES];

/** The pack's three truthful verdicts, plus the two states that are neither good nor bad news. */
export const AI_INTEGRATION_OBSERVED_STATES = {
  /** Switched off by the tenant or by pack 06 suspension. Not a failure and not a readiness claim. */
  disabled: 'DISABLED',
  /** Gates outstanding. The honest answer for every integration until a canary has actually run. */
  pending: 'PENDING',
  ready: 'READY',
  needsAction: 'NEEDS_ACTION',
  failed: 'FAILED',
} as const;

export type AiIntegrationObservedState =
  (typeof AI_INTEGRATION_OBSERVED_STATES)[keyof typeof AI_INTEGRATION_OBSERVED_STATES];

export type AiIntegrationReadinessGate = {
  stage: AiIntegrationReadinessStage;
  outcome: AiIntegrationGateOutcome;
  /** When the canary last decided this gate. Absent while the gate has never run. */
  at?: Date;
  /** Operator-safe detail only. Never a business payload and never a credential. */
  detailSafe?: string;
};

/**
 * The outcome of one stage, with both ABSENT and AMBIGUOUS resolving to `PENDING`.
 *
 * A lookup that returned `undefined` would put the "what does a missing gate mean?" decision at
 * every call site, and one call site treating it as harmless is the whole fail-open. It is decided
 * here, once.
 *
 * AMBIGUOUS IS THE SECOND HALF, AND ITS ABSENCE WAS A REAL DEFECT. This used to take the FIRST
 * match, so a record carrying eight `PASSED` gates plus a duplicate `FAILED` gate for one of them
 * derived `READY` — the duplicate was never looked at. Duplicate stages are now refused by a schema
 * validator, but a validator only guards writes that go through it: a legacy document, a direct
 * `updateOne` and a restored backup all bypass it, so the READ fails closed as well. Two answers
 * for one stage is not one of them being right; it is a record nobody can trust.
 */
export function gateOutcome(
  gates: readonly AiIntegrationReadinessGate[] | undefined,
  stage: AiIntegrationReadinessStage,
): AiIntegrationGateOutcome {
  const forStage = (gates ?? []).filter((gate) => gate?.stage === stage);
  if (forStage.length !== 1) return AI_INTEGRATION_GATE_OUTCOMES.pending;
  return forStage[0].outcome ?? AI_INTEGRATION_GATE_OUTCOMES.pending;
}

/** Every stage named on the record exactly once, and no stage the ladder does not declare. */
export function readinessGatesAreWellFormed(
  gates: readonly { stage?: unknown }[] | undefined,
): boolean {
  const stages = (gates ?? []).map((gate) => gate?.stage);
  if (new Set(stages).size !== stages.length) return false;
  return stages.every((stage) =>
    (AI_INTEGRATION_READINESS_STAGES as readonly unknown[]).includes(stage),
  );
}

/**
 * How far the ladder got, as a CONTIGUOUS PREFIX of passed stages.
 *
 * Contiguous, not "the highest one that passed": the stages are a chain of consequences — a
 * synthetic event cannot have been persisted by its owner if the certificate was never seen at the
 * edge — so a later pass over an earlier gap is evidence of a broken canary, not of progress.
 * Reporting it as progress would tell an operator the integration is nearly ready when the thing
 * that actually happened is that a gate was skipped.
 *
 * `undefined` means not even the first gate has passed.
 */
export function furthestPassedStage(
  gates: readonly AiIntegrationReadinessGate[] | undefined,
): AiIntegrationReadinessStage | undefined {
  let furthest: AiIntegrationReadinessStage | undefined;
  for (const stage of AI_INTEGRATION_READINESS_STAGES) {
    if (gateOutcome(gates, stage) !== AI_INTEGRATION_GATE_OUTCOMES.passed) break;
    furthest = stage;
  }
  return furthest;
}

/**
 * The verdict. Derived on every read, never stored.
 *
 * WI-1 lists `observedState` as a field of the aggregate. It is deliberately not a COLUMN here: a
 * stored verdict and the gates it was computed from are two statements of one truth, and the moment
 * a canary writes a gate without recomputing the verdict — or a later work item adds a stage the
 * old writer does not know about — the record contradicts itself and the reader cannot tell which
 * half is current. The tenant aggregate hit exactly this shape one file over and solved it the same
 * way (`toTenantRecord` projects, it does not mirror).
 *
 * Order of the branches is the whole safety property:
 *
 * 1. `DISABLED` first — an integration nobody asked to run has no readiness question to answer, and
 *    reporting a switched-off integration as `FAILED` because its gates never ran would fill the
 *    operator portal with alarms that mean "off".
 * 2. An explicit `failureCode` next. A failure the orchestrator recorded outranks the gates,
 *    because the thing that failed may be the canary itself.
 * 3. Any RAW gate `FAILED` -> `FAILED`. Raw, meaning every entry in the array, not one lookup per
 *    declared stage: a duplicate or an entry naming an undeclared stage must not be able to hide a
 *    failure simply by not being the one a per-stage lookup returns.
 * 4. Every gate `PASSED` -> `READY`. **Every**, with no exemptions: a skipped gate does not count,
 *    neither does an absent one, and neither does a stage that carries two answers. The array must
 *    also be exactly the ladder — no extra entries — or the record is not one this can read.
 * 5. Any gate skipped -> `NEEDS_ACTION`: a human decides whether an unprovable gate is acceptable.
 * 6. Otherwise `PENDING`.
 */
export function deriveObservedState(integration: {
  desiredState: string;
  failureCode?: string;
  readinessGates?: readonly AiIntegrationReadinessGate[];
}): AiIntegrationObservedState {
  if (integration.desiredState !== AI_INTEGRATION_DESIRED_STATES.enabled) {
    return AI_INTEGRATION_OBSERVED_STATES.disabled;
  }
  if (integration.failureCode) return AI_INTEGRATION_OBSERVED_STATES.failed;

  const raw = integration.readinessGates ?? [];
  if (raw.some((gate) => gate?.outcome === AI_INTEGRATION_GATE_OUTCOMES.failed)) {
    return AI_INTEGRATION_OBSERVED_STATES.failed;
  }

  const outcomes = AI_INTEGRATION_READINESS_STAGES.map((stage) =>
    gateOutcome(integration.readinessGates, stage),
  );
  if (!readinessGatesAreWellFormed(raw) || raw.length !== AI_INTEGRATION_READINESS_STAGES.length) {
    // A corrupt or extended array can still be honestly PENDING or NEEDS_ACTION; what it can never
    // be is READY. Fall through to the two branches below with the ready branch skipped.
    return raw.some((gate) => gate?.outcome === AI_INTEGRATION_GATE_OUTCOMES.skippedTenantWideScope)
      ? AI_INTEGRATION_OBSERVED_STATES.needsAction
      : AI_INTEGRATION_OBSERVED_STATES.pending;
  }
  if (outcomes.includes(AI_INTEGRATION_GATE_OUTCOMES.failed)) {
    return AI_INTEGRATION_OBSERVED_STATES.failed;
  }
  if (outcomes.every((outcome) => outcome === AI_INTEGRATION_GATE_OUTCOMES.passed)) {
    return AI_INTEGRATION_OBSERVED_STATES.ready;
  }
  if (outcomes.includes(AI_INTEGRATION_GATE_OUTCOMES.skippedTenantWideScope)) {
    return AI_INTEGRATION_OBSERVED_STATES.needsAction;
  }
  return AI_INTEGRATION_OBSERVED_STATES.pending;
}
