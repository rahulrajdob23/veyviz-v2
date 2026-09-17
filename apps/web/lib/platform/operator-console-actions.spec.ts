import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import {
  LIFECYCLE_ACTION_FAILURE_STATUSES,
  LIFECYCLE_ACTION_MESSAGE_KEYS,
  LIFECYCLE_ACTION_PERMISSIONS,
  LIFECYCLE_ACTION_REFUSED_KEYS,
  LIFECYCLE_ACTION_TARGET_STATES,
  SETUP_DIAGNOSIS_KINDS,
  TENANCY_REFUSAL_MESSAGE_KEYS,
  TENANT_HEALTHS,
  TENANT_LIFECYCLE_ACTIONS,
  TENANT_LIFECYCLE_STATES,
  actionCarriesIdempotencyKey,
  buildActionBody,
  canApproveTenant,
  canRunLifecycleAction,
  diagnoseSetup,
  inventoryStateFromResponse,
  isoInstant,
  latestOperation,
  lifecycleActionAlwaysConfirms,
  lifecycleActionFromStates,
  lifecycleFailureMessageKey,
  lifecycleReasonIssue,
  nextWriteAttempt,
  noActionReason,
  platformActionBodySchemas,
  platformLifecycleActionSchema,
  platformOperationListSchema,
  platformOperationSchema,
  platformTenantSummarySchema,
  readOutcomeFromResponse,
  refusalMessageKey,
  refusalNeedsConfirmSlug,
  reopenKeepsRequest,
  tenantActionsOffered,
  tenantHealth,
  writeOutcomeFromResponse,
  type PlatformOperationSummary,
  type PlatformTenantSummary,
  type TenantLifecycleAction,
  type TrackedRow,
} from '@/lib/platform/operator-portal';

const tenant = (overrides: Partial<PlatformTenantSummary> = {}): PlatformTenantSummary => ({
  id: '9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70',
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  lifecycleState: 'ACTIVE',
  planId: 'starter',
  planRevision: 1,
  entitlementRevision: 1,
  dataRegion: 'asia-south1',
  isolationTier: 'shared-cell',
  cellId: 'cell-asia-south1-a',
  desiredConfigurationRevision: 1,
  observedConfigurationRevision: 1,
  ...overrides,
});

const operation = (
  overrides: Partial<PlatformOperationSummary> = {},
): PlatformOperationSummary => ({
  operationId: 'op-1',
  state: 'RUNNING',
  stepResults: [],
  ...overrides,
});

/**
 * `Extract`, not a conditional type. `TrackedRow` is a UNION, so `TrackedRow extends {progress: infer P}`
 * is false and the parameter resolved to `never` — six pre-existing `tsc` errors in this file, and every
 * caller below silently unchecked, which is the direction that matters: an argument typed `never` cannot
 * catch a progress shape the console does not produce.
 *
 * THE RETURN IS THE NARROW MEMBER TOO, and it has to be. Annotating it as the whole `TrackedRow` union
 * put `.progress` off limits on the result, so a caller that wanted to hand the SAME progress to
 * `tenantActionsOffered` had to reach through the union and earned a `TS2339`. Narrow is assignable
 * everywhere the union is expected, so nothing that takes a `TrackedRow` from this helper is affected.
 */
const read = (
  progress: Extract<TrackedRow, { status: 'read' }>['progress'],
): Extract<TrackedRow, { status: 'read' }> => ({
  status: 'read',
  operationId: 'op-1',
  progress,
});

const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');

/**
 * The owner's own transition table, READ FROM ITS SOURCE rather than restated here.
 *
 * `apps/web` cannot import a service — `tenant-lifecycle.ts` sits behind NestJS and mongoose — so
 * the gate reads the file as text. THE SLICER IS THE RISK AND IT IS GUARDED FOR THAT REASON: an
 * anchor that stops matching narrows the table to nothing, and a gate that loops over nothing is
 * green. So the block must be found, must yield rows, and must not have run past its own end.
 */
function ownerLifecycleTransitions(): Map<string, string[]> {
  const source = readFileSync(
    path.join(REPO_ROOT, 'services', 'tenancy', 'src', 'tenant-lifecycle.ts'),
    'utf8',
  );
  const start = source.indexOf('export const TENANT_LIFECYCLE_TRANSITIONS');
  const end = source.indexOf('\n};', start);
  expect(`found=${start >= 0} bounded=${end > start}`).toBe('found=true bounded=true');

  const block = source.slice(start, end);
  // Ran past the end of the declaration and swallowed the next one — the shape that turns a
  // truncation into a silently WIDER table rather than a red test.
  expect(`overran=${block.indexOf('export const', 1) !== -1}`).toBe('overran=false');

  const table = new Map<string, string[]>();
  for (const [, state, targets] of block.matchAll(/^ {2}(\w+): \[([^\]]*)\],$/gm)) {
    table.set(
      state,
      [...targets.matchAll(/'(\w+)'/g)].map((match) => match[1]),
    );
  }
  expect(`rows=${table.size > 0}`).toBe('rows=true');
  return table;
}

describe('the health dot in the tenant list', () => {
  it('answers for every lifecycle state the contract can return, and never invents one', () => {
    // TOTAL BY CONSTRUCTION. The fall-through is `unknown`, so a state added upstream that this
    // build has never heard of cannot paint green — which is the only outcome that would matter.
    for (const state of TENANT_LIFECYCLE_STATES) {
      const health = tenantHealth(tenant({ lifecycleState: state }));
      expect(`${state}=${TENANT_HEALTHS.includes(health)}`).toBe(`${state}=true`);
    }
  });

  it('calls an active, converged customer healthy and nothing else', () => {
    expect(tenantHealth(tenant())).toBe('healthy');
  });

  it('never calls a state it has no rule for healthy', () => {
    expect(tenantHealth(tenant({ lifecycleState: 'A_STATE_FROM_THE_FUTURE' as never }))).toBe(
      'unknown',
    );
  });

  it('shows a customer whose setup is under way and unreadable as unknown, not as working', () => {
    /**
     * THE ONE THAT MATTERS. Operator playbook § 13.3: a customer this console cannot follow "is
     * not a healthy customer, it is an unread one". A blue "being set up" dot over a customer
     * parked on a missing deployment setting is the false "fine" the playbook's own rules forbid.
     */
    const provisioning = tenant({ lifecycleState: 'PROVISIONING' });

    expect(tenantHealth(provisioning, { status: 'untracked' })).toBe('unknown');
    expect(tenantHealth(provisioning, read({ status: 'unreadable', failures: 1 }))).toBe('unknown');
    expect(tenantHealth(provisioning, read({ status: 'unknown' }))).toBe('unknown');
  });

  it('shows a followed setup as working, including one whose first read has not come back', () => {
    const provisioning = tenant({ lifecycleState: 'PROVISIONING' });

    expect(tenantHealth(provisioning, { status: 'pending', operationId: 'op-1' })).toBe('working');
    expect(tenantHealth(provisioning, read({ status: 'inFlight', step: 'verify' }))).toBe(
      'working',
    );
  });

  it('separates deliberately stopped from broken, in both directions', () => {
    // A suspended customer is a decision somebody took. Painting it red teaches an operator to
    // ignore red on the day one is real.
    for (const state of [
      'SUSPENDED',
      'FROZEN',
      'DELETION_REQUESTED',
      'RETENTION_HOLD',
      'PURGE_APPROVED',
      'PURGING',
      'DELETED',
    ] as const) {
      expect(`${state}=${tenantHealth(tenant({ lifecycleState: state }))}`).toBe(
        `${state}=stopped`,
      );
    }
    expect(tenantHealth(tenant({ lifecycleState: 'PROVISIONING_FAILED' }))).toBe('failed');
  });

  it('keeps a suspended customer stopped even when a stale operation record says it failed', () => {
    // The operator suspended them. An older setup failure is not the headline, and ordering the
    // rules the other way would paint every deliberately-stopped customer red for ever.
    expect(tenantHealth(tenant({ lifecycleState: 'SUSPENDED' }), read({ status: 'failed' }))).toBe(
      'stopped',
    );
  });

  it('lets a followed failure outrank a lifecycle state that has not caught up', () => {
    expect(
      tenantHealth(tenant({ lifecycleState: 'PROVISIONING' }), read({ status: 'failed' })),
    ).toBe('failed');
    expect(
      tenantHealth(tenant({ lifecycleState: 'PROVISIONING' }), read({ status: 'waitingOperator' })),
    ).toBe('attention');
  });

  it('asks for the operator on a pending approval', () => {
    expect(tenantHealth(tenant({ lifecycleState: 'PENDING_APPROVAL' }))).toBe('attention');
  });

  it('flags a converged customer that has fallen behind, and never one that never converged', () => {
    // `observed > 0` is load-bearing: the provisioning saga stamps a desired revision and leaves
    // observed at 0 for EVERY tenant it creates, so the other reading makes every customer amber
    // for ever — the permanent warning that teaches an operator to stop reading the column.
    expect(
      tenantHealth(tenant({ observedConfigurationRevision: 1, desiredConfigurationRevision: 2 })),
    ).toBe('attention');
    expect(
      tenantHealth(tenant({ observedConfigurationRevision: 0, desiredConfigurationRevision: 2 })),
    ).toBe('healthy');
  });
});

describe('which lifecycle action is offered', () => {
  it('offers suspend only where a customer is actually running', () => {
    expect(canRunLifecycleAction('suspend', 'ACTIVE')).toBe(true);
    expect(canRunLifecycleAction('suspend', 'DRAFT')).toBe(false);
  });

  it('never offers an action the owner has no edge for, however sensible it looks', () => {
    /**
     * THE GATE THAT READS THE OWNER'S TABLE, rather than a second copy of the answer.
     *
     * `PROVISIONING_FAILED` shipped on the suspend list because stopping a half-built customer
     * reads as obviously right. `TENANT_LIFECYCLE_TRANSITIONS` gives it `PROVISIONING` and
     * `DELETION_REQUESTED` and no `SUSPENDING`, so `assertLegalLifecycleTransition` refuses the
     * saga's first move EVERY time — a button that can never work, on the row an operator is most
     * likely to be trying to act on, whose refusal this console renders as "this customer has
     * already moved on".
     *
     * Keyed on the owner's file, so the day L1 declares the edge this test goes green on its own
     * and the state can come back; and a state deleted upstream reddens here instead of rotting.
     */
    const transitions = ownerLifecycleTransitions();

    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      const target = LIFECYCLE_ACTION_TARGET_STATES[action];
      const offeredFrom = lifecycleActionFromStates(action);
      expect(`${action} offered from something=${offeredFrom.length > 0}`).toBe(
        `${action} offered from something=true`,
      );

      for (const state of offeredFrom) {
        /**
         * A LEGAL EDGE, **OR** THE TARGET ITSELF — and the second half is the owner's rule, not an
         * exemption carved out for one action.
         *
         * `openLifecycleOperation` asks exactly this: `resuming = tenant.lifecycleState === enterState`,
         * and only if that is false does it demand `isLegalLifecycleTransition`. So a tenant standing in
         * the state a command enters is admitted to RE-DRIVE it — which is how a lifecycle operation
         * that failed terminally mid-table stops being a customer recoverable only by a hand-written
         * database mutation. Reading the table alone would call that a dead button and refuse to offer
         * it, on the one row an operator most needs it.
         *
         * It widens nothing today except `purge` from `FROZEN`: no other action's from-state equals its
         * own target, so every other row is still decided by the owner's table exactly as before.
         */
        const admitted = state === target || transitions.get(state)?.includes(target);
        expect(`${action}: ${state} -> ${target}=${admitted}`).toBe(
          `${action}: ${state} -> ${target}=true`,
        );
      }
    }
  });

  it('does not offer suspend from PROVISIONING_FAILED, because the owner has no edge for it', () => {
    // Named on its own so the reason survives: it is the state that shipped, and the one to restore
    // first if L1 ever declares `PROVISIONING_FAILED -> SUSPENDING`.
    expect(ownerLifecycleTransitions().get('PROVISIONING_FAILED')).not.toContain('SUSPENDING');
    expect(canRunLifecycleAction('suspend', 'PROVISIONING_FAILED')).toBe(false);
  });

  it('offers reactivate only from SUSPENDED', () => {
    expect(canRunLifecycleAction('reactivate', 'SUSPENDED')).toBe(true);
    expect(canRunLifecycleAction('reactivate', 'ACTIVE')).toBe(false);
  });

  it('offers removal from every state the owner has a deletion edge for, and no other', () => {
    /**
     * THE CIRCULAR JUSTIFICATION THIS REPLACES. Removal used to be offered from `PROVISIONING_FAILED`
     * alone, and the absence of a typed-name confirmation was defended on the grounds that the action
     * "is never offered from ACTIVE, so the type-the-name branch would be unreachable code". The branch
     * was unreachable only because the offer was withheld — and `ACTIVE`, `SUSPENDED` and `VERIFYING`
     * all carry `DELETION_REQUESTED` in the owner's own table, which is read here rather than restated.
     *
     * `VERIFYING` matters most of the four: it is the state every customer on the cell is actually in,
     * because their verification parks. Without it the console offered nothing at all on the only rows
     * an operator ever sees.
     */
    const transitions = ownerLifecycleTransitions();
    const withDeletionEdge = [...transitions.entries()]
      .filter(([, targets]) => targets.includes('DELETION_REQUESTED'))
      .map(([state]) => state)
      .sort();

    expect(withDeletionEdge.length).toBeGreaterThan(1);
    expect(lifecycleActionFromStates('delete').sort()).toEqual(withDeletionEdge);
  });

  it('offers the verification acceptance only for an operation parked on its verification', () => {
    /**
     * THE ONE ACTION THAT MOVES THE CUSTOMER WHO IS ACTUALLY STUCK, and the one the lifecycle state
     * cannot decide on its own. Measured on the cell: `manga` is `VERIFYING` with its operation
     * `WAITING_CONFIGURATION` at `verify`, re-driven every thirty seconds for ever. The owner refuses
     * an acceptance for anything else — a park at another step clears with a deployment, not a
     * signature — so state alone would offer a signature for a deployment problem.
     */
    const parked = {
      lifecycleState: 'VERIFYING',
      progress: read({ status: 'waitingOperator', step: 'verify' }).progress,
    };
    expect(tenantActionsOffered(parked)).toContain('accept-verification');

    // A park at a DIFFERENT step: same state, same status, and the acceptance must not be offered.
    expect(
      tenantActionsOffered({
        lifecycleState: 'VERIFYING',
        progress: { status: 'waitingOperator', step: 'reserve-placement' },
      }),
    ).not.toContain('accept-verification');

    // Not parked at all, and no progress read at all. Neither may offer it.
    for (const progress of [
      { status: 'inFlight', step: 'verify' } as const,
      { status: 'failed' } as const,
      { status: 'unreadable', failures: 3 } as const,
      null,
    ]) {
      expect(
        `${progress?.status ?? 'none'}=${tenantActionsOffered({ lifecycleState: 'VERIFYING', progress }).join(',')}`,
      ).toBe(`${progress?.status ?? 'none'}=delete`);
    }
  });

  it('still offers the recovery when the progress read has failed', () => {
    // A failed poll must not hide the retry from the operator watching a broken customer.
    // `PROVISIONING_FAILED` is only reachable from a failed operation, so the state answers it alone.
    for (const progress of [null, { status: 'unreadable', failures: 3 } as const]) {
      expect(
        tenantActionsOffered({ lifecycleState: 'PROVISIONING_FAILED', progress }).sort(),
      ).toEqual(['delete', 'retry']);
    }
  });

  it('says a PARKED setup is parked, not that it is still running', () => {
    // `noActionUnderway` promises "the setup carries on by itself once it is fixed", which is false of a
    // verification parked since the day the customer was created. Two sentences, two next moves.
    expect(
      noActionReason({
        lifecycleState: 'VERIFYING',
        progress: { status: 'waitingOperator', step: 'project-catalog' },
      }),
    ).toBe('noActionParked');
    expect(noActionReason({ lifecycleState: 'VERIFYING', progress: null })).toBe(
      'noActionUnderway',
    );
    expect(
      noActionReason({ lifecycleState: 'PROVISIONING', progress: { status: 'inFlight' } }),
    ).toBe('noActionUnderway');
  });

  it('offers nothing but the purge anywhere on the deletion chain', () => {
    /**
     * `FROZEN` carries suspend semantics while the tenant is already on its way to deletion, and
     * that is exactly why it is a separate state from `SUSPENDED` in `libs/contracts`. An ordinary
     * resume reaching it would undo a deletion freeze from a button labelled "Reactivate".
     *
     * `purge` IS THE ONE EXCEPTION, AND IT IS THE POINT OF THE CHAIN RATHER THAN A HOLE IN IT. Until
     * it had a route this loop read "no action, any state, false", which was true and also meant a
     * customer marked for removal had nothing an operator could press — the deletion chain existed and
     * nobody could drive it. The exception is stated as the two states the OWNER admits and no others,
     * so widening it later is an edit to this list rather than a silent consequence.
     */
    const PURGE_STARTS_FROM = new Set(['DELETION_REQUESTED', 'FROZEN']);
    for (const state of [
      'DELETION_REQUESTED',
      'FROZEN',
      'RETENTION_HOLD',
      'PURGE_APPROVED',
      'PURGING',
      'DELETED',
    ] as const) {
      for (const action of TENANT_LIFECYCLE_ACTIONS) {
        const allowed = action === 'purge' && PURGE_STARTS_FROM.has(state);
        expect(`${action}/${state}=${canRunLifecycleAction(action, state)}`).toBe(
          `${action}/${state}=${allowed}`,
        );
      }
    }
  });

  /**
   * THE HALF OF THE RULE ABOVE THAT MATTERS MOST, PULLED OUT SO IT CANNOT BE LOOSENED BY ACCIDENT.
   *
   * `RETENTION_HOLD`, `PURGE_APPROVED` and `PURGING` are states a purge ALREADY REACHED and stopped in.
   * A fresh `tenancy.tenant.purge` from any of them is refused as an illegal transition — the owner's
   * enter state is `FROZEN`, and neither the transition table nor its resume rule admits those three —
   * so offering the button there would be a button that can only ever 409, on the row an operator is
   * most desperate to act on. That is the precise defect `LIFECYCLE_ACTION_FROM_STATES` was rewritten
   * to abolish for `suspend`/`PROVISIONING_FAILED`, and it must not come back through the purge.
   *
   * `DELETED` is the tombstone: there is nothing left to erase.
   */
  it('never offers a purge from a state the owner would refuse it in', () => {
    for (const state of ['RETENTION_HOLD', 'PURGE_APPROVED', 'PURGING', 'DELETED'] as const) {
      expect(`purge/${state}=${canRunLifecycleAction('purge', state)}`).toBe(
        `purge/${state}=false`,
      );
    }
    // The control: it IS offered where the owner admits it, so the four assertions above are not
    // passing because the action was withheld everywhere.
    expect(canRunLifecycleAction('purge', 'DELETION_REQUESTED')).toBe(true);
    expect(canRunLifecycleAction('purge', 'FROZEN')).toBe(true);
  });
});

describe('whether the Approve button is offered', () => {
  /**
   * THE OWNER'S OWN COMPLAINT, DRIVEN THROUGH THE FUNCTION THAT DECIDES IT: "post clicking approve the
   * button still remains for some time and then changes".
   *
   * This decision used to be a closure inside `tenant-inventory-workspace.tsx` and a JSX condition inside
   * `tenant-detail-workspace.tsx`. Neither could be executed here — `jest.config.js` matches `*.spec.ts`,
   * this package has no jsdom, and nothing installed can render a client component — so a reviewer
   * measured that deleting the guard from the component restored the complaint with all 826 tests green.
   * It is one pure function now, called by both screens, and these cases are the real one.
   */
  it('withholds it once this operator has answered, and while the request is out', () => {
    const at = '2026-08-17T00:00:00.000Z';
    for (const status of ['approved', 'submitting'] as const) {
      expect(
        `${status}=${canApproveTenant({ lifecycleState: 'PENDING_APPROVAL', notice: { status, at } })}`,
      ).toBe(`${status}=false`);
    }
  });

  it('withholds it on the STALE progress signal too, not only on the row', () => {
    // Both signals are stale by exactly the transition that matters. The owner's own 200 outranks each of
    // them independently, so each has to be checked independently: a guard that only covered the row
    // would re-offer the button on a customer whose followed operation still says "waiting for you".
    expect(
      canApproveTenant({
        lifecycleState: 'PROVISIONING',
        notice: { status: 'approved', at: '2026-08-17T00:00:00.000Z' },
        progress: { status: 'waitingApproval' },
      }),
    ).toBe(false);
  });

  it('offers it from the row, and from a followed operation waiting on approval', () => {
    // Two independent signals, either of which is enough: a create lands as DRAFT and the engine moves it
    // a moment later, so the row an operator just created is stale and the operation is not.
    expect(canApproveTenant({ lifecycleState: 'PENDING_APPROVAL' })).toBe(true);
    expect(
      canApproveTenant({ lifecycleState: 'DRAFT', progress: { status: 'waitingApproval' } }),
    ).toBe(true);
  });

  it('does NOT withhold it on an unknown outcome — pressing again is the way out', () => {
    // The copy says approving twice is safe, because `approvedBy` is written once. Withholding the button
    // after an interrupted request would strand the operator on the one branch that tells them to retry.
    expect(
      canApproveTenant({
        lifecycleState: 'PENDING_APPROVAL',
        notice: { status: 'interrupted', at: '2026-08-17T00:00:00.000Z' },
      }),
    ).toBe(true);
    expect(canApproveTenant({ lifecycleState: 'PENDING_APPROVAL', notice: undefined })).toBe(true);
  });

  it('never offers it from a state the owner will not accept an approval from', () => {
    for (const state of TENANT_LIFECYCLE_STATES.filter((s) => s !== 'PENDING_APPROVAL')) {
      expect(`${state}=${canApproveTenant({ lifecycleState: state })}`).toBe(`${state}=false`);
    }
  });
});

describe('the body each action sends', () => {
  /**
   * THE DEFECT THIS PINS: one `.strict()` schema requiring `idempotencyKey` was used for every write, and
   * the owner's retry schema REFUSES that key. So retry sent one, the gateway answered 400, and the
   * operator read "this customer cannot be changed this way right now" for a request they got right. The
   * BFF re-validated with the same shared schema, so it could not have dropped the key either.
   *
   * Both halves are asserted for each action — what `buildActionBody` SENDS and what
   * `platformActionBodySchemas` ACCEPTS — because a schema that permits a field nothing sends is a
   * half-working route, and a body carrying a field the schema forbids is a 400 the operator cannot fix.
   */
  const input = { reason: '  needs a rebuild  ', idempotencyKey: 'key-1', confirmSlug: ' manga ' };

  it('sends the key on the four writes that open or replay an operation', () => {
    for (const action of ['suspend', 'reactivate', 'delete', 'purge'] as const) {
      const body = buildActionBody(action, input);
      expect(`${action}:${'idempotencyKey' in body}`).toBe(`${action}:true`);
      expect(actionCarriesIdempotencyKey(action)).toBe(true);
    }
  });

  it('sends NO key on the two the owner refuses one for, and the schema refuses one too', () => {
    for (const action of ['retry', 'accept-verification'] as const) {
      const body = buildActionBody(action, input);
      expect(`${action}:${'idempotencyKey' in body}`).toBe(`${action}:false`);
      expect(actionCarriesIdempotencyKey(action)).toBe(false);
      // The BFF re-validates with this. A key that slipped through here would be a 400 one hop later.
      expect(
        `${action}:${platformActionBodySchemas[action].safeParse({ reason: 'x', idempotencyKey: 'k' }).success}`,
      ).toBe(`${action}:false`);
      expect(platformActionBodySchemas[action].safeParse({ reason: 'x' }).success).toBe(true);
    }
  });

  it('carries the typed confirmation on the two removal steps, and only on those', () => {
    const body = buildActionBody('delete', input);
    expect(body).toEqual({
      reason: 'needs a rebuild',
      idempotencyKey: 'key-1',
      confirmSlug: 'manga',
    });

    // Omitted when the operator has not typed one — the first attempt, which the owner answers with the
    // refusal that raises the box. A blank string must not be sent: it is a confirmation of nothing.
    expect(buildActionBody('delete', { ...input, confirmSlug: '   ' })).toEqual({
      reason: 'needs a rebuild',
      idempotencyKey: 'key-1',
    });

    /**
     * PURGE SENDS IT UNCONDITIONALLY, WHICH IS THE OPPOSITE OF DELETE ONE ASSERTION UP.
     *
     * Delete omits a blank token because its first attempt is SUPPOSED to go without one — the owner
     * answers with the refusal that raises the box. Purge has no such first attempt: the schema
     * requires the token, so a blank one must reach it and be refused, rather than being dropped into
     * a body that reads as a purge nobody confirmed. Both ends of that are asserted, because the
     * omission and the empty string are indistinguishable to a reader of the sent body alone.
     */
    expect(buildActionBody('purge', input)).toEqual({
      reason: 'needs a rebuild',
      idempotencyKey: 'key-1',
      confirmSlug: 'manga',
    });
    expect(buildActionBody('purge', { ...input, confirmSlug: '   ' })).toEqual({
      reason: 'needs a rebuild',
      idempotencyKey: 'key-1',
      confirmSlug: '',
    });
    expect(
      platformActionBodySchemas.purge.safeParse(
        buildActionBody('purge', { ...input, confirmSlug: '   ' }),
      ).success,
    ).toBe(false);

    // And no other action may carry it. The owner's suspend schema is `.strict()` without the key, so a
    // suspend body carrying one is a 400 — which is the reason those schemas are written apart.
    for (const action of [
      'approve',
      'suspend',
      'reactivate',
      'retry',
      'accept-verification',
    ] as const) {
      expect(`${action}:${'confirmSlug' in buildActionBody(action, input)}`).toBe(
        `${action}:false`,
      );
      expect(
        `${action}:${platformActionBodySchemas[action].safeParse({ reason: 'x', idempotencyKey: 'k', confirmSlug: 'manga' }).success}`,
      ).toBe(`${action}:false`);
    }
  });

  it('trims the reason and refuses a body naming anything the operator does not choose', () => {
    // `buildActionBody` now answers a union that includes approve's EMPTY body, so `reason` is read
    // off the member that declares it rather than off the union. The cast is on the result, not on
    // the argument: the call itself must still type-check exactly as it did.
    expect((buildActionBody('suspend', input) as { reason: string }).reason).toBe(
      'needs a rebuild',
    );
    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      const body = buildActionBody(action, input) as Record<string, unknown>;
      expect(`${action}:${platformActionBodySchemas[action].safeParse(body).success}`).toBe(
        `${action}:true`,
      );
      // `.strict()`: a browser that believed it named the actor and was quietly overridden is the defect
      // class this repo keeps paying for. Refused, not stripped.
      expect(
        `${action}:${platformActionBodySchemas[action].safeParse({ ...body, actorId: 'somebody-else' }).success}`,
      ).toBe(`${action}:false`);
    }
  });

  it('has a schema for every action, so a seventh cannot borrow a sixth’s shape', () => {
    expect(Object.keys(platformActionBodySchemas).sort()).toEqual(
      [...TENANT_LIFECYCLE_ACTIONS].sort(),
    );
  });

  /**
   * WHICH DIALOG PUTS THE CONFIRM BOX UP BEFORE THE FIRST ATTEMPT — the one behaviour that separates
   * the purge dialog from the other six, driven through the function rather than read off the
   * component (which this package cannot render at all: `testMatch` is `*.spec.ts`, there is no jsdom,
   * and a reviewer measured that deleting a guard from a component left the whole suite green).
   *
   * MUTATION PROOF: make `lifecycleActionAlwaysConfirms` return `false` unconditionally and the first
   * assertion goes red; make it return `true` and the second and third do. Deriving it from the schema
   * rather than from a list of action names is what makes the two impossible to add apart — a required
   * confirmation with no box is a button that can only ever produce a 400 naming a field the operator
   * was never shown.
   */
  it('raises the confirm box before the first attempt on the purge and on nothing else', () => {
    expect(lifecycleActionAlwaysConfirms('purge')).toBe(true);
    // Delete's box waits for the owner's refusal, because whether it is needed depends on the
    // customer's state — a fact this console has not read.
    expect(lifecycleActionAlwaysConfirms('delete')).toBe(false);
    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      expect(`${action}:${lifecycleActionAlwaysConfirms(action)}`).toBe(
        `${action}:${action === 'purge'}`,
      );
    }
  });
});

describe('what an operator is told when the control plane refuses', () => {
  /**
   * EVERY REFUSAL THE OWNER CAN STATE HAS A SENTENCE, and before this four sentences covered twelve
   * codes. `rejected` — "this customer cannot be changed this way right now" — stood in for a missing
   * typed confirmation, an over-long reason and a reused idempotency key alike: three different next
   * moves behind one line of copy.
   *
   * The codes are read from the OWNER'S OWN source, not restated here, so a code this console invents is
   * red rather than a sentence nobody ever sees.
   */
  function ownerErrorCodes(): string[] {
    const source = readFileSync(
      path.join(REPO_ROOT, 'services', 'tenancy', 'src', 'tenancy.service.ts'),
      'utf8',
    );
    const start = source.indexOf('const TENANCY_ERROR_CODES = {');
    const end = source.indexOf('\n} as const;', start);
    expect(`found=${start >= 0} bounded=${end > start}`).toBe('found=true bounded=true');
    const block = source.slice(start, end);
    // Ran past its own end and swallowed the next declaration — the shape that turns a truncation into a
    // silently WIDER list rather than a red test.
    expect(`overran=${block.indexOf('const ', 1) !== -1 && block.includes('} as const;')}`).toBe(
      'overran=false',
    );
    const codes = [...block.matchAll(/^ {2}\w+: '(tenancy_[a-z_]+)',$/gm)].map((match) => match[1]);
    expect(`entries=${codes.length > 0}`).toBe('entries=true');
    return codes;
  }

  it('invents no code the owner does not state', () => {
    const stated = new Set(ownerErrorCodes());
    const invented = [...TENANCY_REFUSAL_MESSAGE_KEYS.keys()].filter((code) => !stated.has(code));
    expect(invented).toEqual([]);
  });

  it('reads the whole map rather than looping over nothing', () => {
    // A `Map` that had become empty would make every loop here vacuous, and vacuous is green.
    expect(TENANCY_REFUSAL_MESSAGE_KEYS.size).toBeGreaterThan(5);
  });

  it('gives each code its own sentence, with no two sharing one', () => {
    const keys = [...TENANCY_REFUSAL_MESSAGE_KEYS.values()];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('falls through to the status sentence for a code this build has never heard of', () => {
    // L1 owns the code taxonomy and will grow it. An unrecognised code must lose the specific sentence,
    // never render the raw token, and never be mistaken for a recognised one.
    expect(refusalMessageKey('tenancy_something_added_later')).toBeUndefined();
    expect(refusalMessageKey(undefined)).toBeUndefined();
    // `toString` is a legal string, and a plain object would hand back a function here.
    expect(refusalMessageKey('toString')).toBeUndefined();
  });

  it('raises the typed confirmation ONLY on the owner’s own confirmation refusal', () => {
    // THE ONE CODE THAT CHANGES WHAT THE SCREEN DOES rather than only what it says. It is read off the
    // code and never off the prose, because the gateway TRANSLATES that prose — matching words would
    // work in English and silently stop working in Arabic, on the prompt that stands between a mis-click
    // and a live customer's removal.
    expect(
      refusalNeedsConfirmSlug({
        status: 'rejected',
        code: 'tenancy_deletion_confirmation_required',
      }),
    ).toBe(true);

    // A mismatch is NOT a request for confirmation: the operator supplied a name and it named somebody
    // else. Re-raising the box there would be asking again for something they already gave.
    expect(
      refusalNeedsConfirmSlug({
        status: 'rejected',
        code: 'tenancy_deletion_confirmation_mismatch',
      }),
    ).toBe(false);
    expect(refusalNeedsConfirmSlug({ status: 'rejected' })).toBe(false);
    // A 409 carrying that code would be a shape the owner does not produce; the status is checked anyway,
    // because a confirmation box on a conflict is a form that cannot succeed.
    expect(
      refusalNeedsConfirmSlug({
        status: 'conflict',
        code: 'tenancy_deletion_confirmation_required',
      }),
    ).toBe(false);
    expect(
      refusalNeedsConfirmSlug({
        status: 'unavailable',
        code: 'tenancy_deletion_confirmation_required',
      }),
    ).toBe(false);
  });

  it('carries the owner’s code out of a 400 and a 409, and refuses one that is not a code', () => {
    const accepted = writeOutcomeFromResponse(
      400,
      { code: 'tenancy_deletion_confirmation_required', detail: 'requires confirmSlug' },
      { okStatus: 202, schema: platformOperationSchema },
    );
    expect(accepted).toEqual({
      status: 'rejected',
      detail: 'requires confirmSlug',
      code: 'tenancy_deletion_confirmation_required',
    });

    const conflict = writeOutcomeFromResponse(
      409,
      { code: 'tenancy_operation_not_retryable' },
      { okStatus: 202, schema: platformOperationSchema },
    );
    expect(conflict).toEqual({ status: 'conflict', code: 'tenancy_operation_not_retryable' });

    // Bounded and shape-checked where it is CONSUMED, because it crossed a hop. It is looked up in a Map
    // and never rendered, so the risk is an unbounded upstream string reaching a comparison.
    for (const code of ['', '   ', 'has spaces', '400', 'x'.repeat(65), 42, null, { a: 1 }]) {
      const outcome = writeOutcomeFromResponse(
        400,
        { code },
        { okStatus: 202, schema: platformOperationSchema },
      );
      expect(`${JSON.stringify(code)}=${'code' in outcome}`).toBe(`${JSON.stringify(code)}=false`);
    }
  });

  it('shows the missing-permission sentence on the 403 an operator will really hit', () => {
    /**
     * THE REFUSAL THAT ACTUALLY OCCURS, not a hypothetical one. The live operator role holds four
     * permission rows; `platform.operations.retry` and `platform.tenants.delete` arrive only when the
     * realm is re-bootstrapped, so until then every press of the two new buttons ends in a 403 — and the
     * sentence it used to show named no permission at all, against a house rule that says a refusal names
     * it in plain words.
     *
     * Driven through `lifecycleFailureMessageKey` because that is now where the choice lives. It used to be
     * a three-branch expression inside a `.tsx`, which this package cannot load at all, so every claim
     * about what an operator reads was a claim about unexecuted source.
     */
    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      expect(`${action}=${lifecycleFailureMessageKey(action, { status: 'refused' })}`).toBe(
        `${action}=${LIFECYCLE_ACTION_REFUSED_KEYS[action]}`,
      );
    }

    // Each action gets its OWN sentence — a shared one could not name a per-action permission.
    expect(new Set(Object.values(LIFECYCLE_ACTION_REFUSED_KEYS)).size).toBe(
      TENANT_LIFECYCLE_ACTIONS.length,
    );

    // A REFUSAL IS NEVER OUTRANKED BY AN UPSTREAM CODE. `refused` carries none, and reading one here
    // would replace the permission name with a sentence about something else.
    expect(
      lifecycleFailureMessageKey('delete', {
        status: 'refused',
        code: 'tenancy_deletion_confirmation_required',
      }),
    ).toBe(LIFECYCLE_ACTION_REFUSED_KEYS.delete);

    // The owner's code wins on the two statuses that carry one, and the status sentence is the floor.
    expect(
      lifecycleFailureMessageKey('delete', {
        status: 'rejected',
        code: 'tenancy_deletion_confirmation_mismatch',
      }),
    ).toBe('refusalConfirmationMismatch');
    expect(
      lifecycleFailureMessageKey('retry', {
        status: 'conflict',
        code: 'tenancy_operation_not_retryable',
      }),
    ).toBe('refusalNotRetryable');
    expect(
      lifecycleFailureMessageKey('retry', { status: 'rejected', code: 'never_heard_of_it' }),
    ).toBe(LIFECYCLE_ACTION_MESSAGE_KEYS.rejected);
    expect(lifecycleFailureMessageKey('retry', { status: 'unavailable' })).toBe(
      LIFECYCLE_ACTION_MESSAGE_KEYS.unavailable,
    );

    // TOTAL. Every failure status resolves to a key this build has copy for, for every action.
    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      for (const status of LIFECYCLE_ACTION_FAILURE_STATUSES) {
        const key = lifecycleFailureMessageKey(action, { status });
        expect(`${action}/${status} named=${typeof key === 'string' && key.length > 0}`).toBe(
          `${action}/${status} named=true`,
        );
      }
    }
  });

  it('names the missing permission per action, and every action has one', () => {
    // The house rule: a refusal names the permission in plain words, never "Access Denied". It is named
    // from THIS side because `PermissionsGuard` throws a fixed `'insufficient permission'` string with no
    // key in it — measured, not assumed — so there is nothing upstream to relay.
    expect(Object.keys(LIFECYCLE_ACTION_REFUSED_KEYS).sort()).toEqual(
      [...TENANT_LIFECYCLE_ACTIONS].sort(),
    );
    expect(Object.keys(LIFECYCLE_ACTION_PERMISSIONS).sort()).toEqual(
      [...TENANT_LIFECYCLE_ACTIONS].sort(),
    );
    // Each key resolves to a distinct sentence except where two actions genuinely share a permission.
    expect(LIFECYCLE_ACTION_PERMISSIONS.suspend).toBe(LIFECYCLE_ACTION_PERMISSIONS.reactivate);
    // FIVE, not four: `approve` joined this dialog with `platform.tenants.approve`, which nothing
    // else uses. Suspend and reactivate are still the only pair that shares one.
    // STILL FIVE WITH SEVEN ACTIONS. `purge` shares `platform.tenants.delete` — the contract's own
    // decision, because a seventh key would need a catalogue entry, an IAM entry and a grant before
    // anyone could purge the customers already waiting. Two pairs now share a key: suspend/reactivate
    // because they are inverses, and delete/purge because the second-person rule is what separates
    // them, not a permission.
    expect(new Set(Object.values(LIFECYCLE_ACTION_PERMISSIONS)).size).toBe(5);
  });

  it('demands the same permission keys the gateway’s own decorators do', () => {
    // Read from the controller rather than restated, so a route re-gated upstream reddens here instead of
    // this console naming a permission nobody needs.
    const source = readFileSync(
      path.join(
        REPO_ROOT,
        'services',
        'api-gateway',
        'src',
        'api',
        'platform',
        'platform-tenants.controller.ts',
      ),
      'utf8',
    );
    const routeSegments: Record<TenantLifecycleAction, string> = {
      approve: 'tenants/:id/approve',
      suspend: 'tenants/:id/suspend',
      reactivate: 'tenants/:id/reactivate',
      retry: 'tenants/:id/retry',
      delete: 'tenants/:id/delete',
      purge: 'tenants/:id/purge',
      'accept-verification': 'tenants/:id/accept-verification',
    };

    for (const action of TENANT_LIFECYCLE_ACTIONS) {
      const at = source.indexOf(`@Post('${routeSegments[action]}')`);
      expect(`${action} route declared=${at >= 0}`).toBe(`${action} route declared=true`);
      // The decorator within the same method header, so a neighbouring route's key cannot be read.
      const header = source.slice(at, at + 400);
      const required = /@RequirePermission\('([a-z.]+)'\)/.exec(header)?.[1];
      expect(`${action}=${required}`).toBe(`${action}=${LIFECYCLE_ACTION_PERMISSIONS[action]}`);
    }
  });

  it('has a BFF route DIRECTORY per action, named for the action it forwards', () => {
    /**
     * THE HALF OF THE ROUTE NAME NOTHING WAS CHECKING, and its absence is what shipped the defect this
     * test exists for. The console posted `.../withdraw` while the gateway served `.../delete`; Nest
     * answered its unknown-route 404, this area maps a 404 to a deployment fault, and the operator was
     * told the feature is not on this cell — permanently, for a request they got right.
     *
     * The test above proves the GATEWAY declares each segment. Nothing proved the BFF directory that
     * calls it is spelled the same, and a directory name is not a symbol, so neither the compiler nor a
     * reference sweep can notice. Renaming this folder back reproduces the original defect exactly, with
     * every other test in this file still green.
     *
     * BOTH DIRECTIONS. Set equality, so a folder for an action that no longer exists is as red as an
     * action with no folder — the first is a dead endpoint, the second is a dead button.
     */
    const routeRoot = path.join(
      REPO_ROOT,
      'apps',
      'web',
      'app',
      'web-api',
      'platform',
      'tenants',
      '[id]',
    );
    const directories = readdirSync(routeRoot, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);

    /**
     * APPROVE IS A DIRECTORY LIKE THE OTHERS AND NOT A SHARED-HELPER ROUTE, and the split is the
     * owner's rather than this console's: the gateway's approve answers **200 with the tenant** and
     * takes no body, where the other five answer 202 with an operation and take a reason. Its BFF
     * route is therefore hand-written and does not call `handleTenantLifecycleAction`.
     *
     * The thing this test exists to catch is unchanged for it: the folder must be SPELLED the same
     * as the segment the gateway serves. The console once posted `.../withdraw` at a gateway serving
     * `.../delete`, Nest answered its unknown-route 404, and the operator was told the feature is not
     * on this cell — permanently, for a request they got right.
     */
    const SHARED_HELPER_ACTIONS = TENANT_LIFECYCLE_ACTIONS.filter((action) => action !== 'approve');

    // BOTH DIRECTIONS. Set equality, so a folder for an action that no longer exists is as red as an
    // action with no folder — the first is a dead endpoint, the second is a dead button.
    expect(
      directories.filter((name) => TENANT_LIFECYCLE_ACTIONS.includes(name as never)).sort(),
    ).toEqual([...TENANT_LIFECYCLE_ACTIONS].sort());

    const helperDirs = directories.filter((name) =>
      readFileSync(path.join(routeRoot, name, 'route.ts'), 'utf8').includes(
        'return handleTenantLifecycleAction(',
      ),
    );
    expect(helperDirs.sort()).toEqual([...SHARED_HELPER_ACTIONS].sort());

    // And each one forwards ITS OWN name. Five correctly-named folders that all forward `'suspend'`
    // would satisfy the set above and still send every press to one route.
    for (const action of SHARED_HELPER_ACTIONS) {
      const source = readFileSync(path.join(routeRoot, action, 'route.ts'), 'utf8');
      expect(`${action} forwards itself=${source.includes(`, '${action}', rid)`)}`).toBe(
        `${action} forwards itself=true`,
      );
    }

    // Approve's own route, checked against the segment it must call rather than against the helper.
    const approveSource = readFileSync(path.join(routeRoot, 'approve', 'route.ts'), 'utf8');
    expect(
      `approve calls its own segment=${approveSource.includes('platform/tenants/${id}/approve')}`,
    ).toBe('approve calls its own segment=true');
  });
});

describe('the reason a suspension is recorded with', () => {
  it('refuses a blank or whitespace-only reason', () => {
    // Playbook § 5: "type the reason". "Somebody suspended them at some point" is not a record.
    expect(lifecycleReasonIssue('')).toBe(true);
    expect(lifecycleReasonIssue('   \n\t ')).toBe(true);
    expect(lifecycleReasonIssue('repeated abuse reports')).toBe(false);
  });

  it('refuses a reason longer than the owner will store', () => {
    expect(lifecycleReasonIssue('x'.repeat(1000))).toBe(false);
    expect(lifecycleReasonIssue('x'.repeat(1001))).toBe(true);
  });

  it('refuses a body that names anything the operator does not get to choose', () => {
    // `.strict()`: a browser that believed it named the actor and was quietly overridden is the
    // defect class this repo keeps paying for. Refused, not stripped.
    const valid = { reason: 'abuse', idempotencyKey: 'k-1' };
    expect(platformLifecycleActionSchema.safeParse(valid).success).toBe(true);
    expect(
      platformLifecycleActionSchema.safeParse({ ...valid, actorId: 'somebody-else' }).success,
    ).toBe(false);
    expect(platformLifecycleActionSchema.safeParse({ idempotencyKey: 'k-1' }).success).toBe(false);
    expect(platformLifecycleActionSchema.safeParse({ reason: 'abuse' }).success).toBe(false);
  });

  it('has a message for every failure status the dialog can classify', () => {
    expect([...LIFECYCLE_ACTION_FAILURE_STATUSES]).toEqual([
      'refused',
      'rejected',
      'conflict',
      'unavailable',
    ]);
  });
});

describe('what a reopened write dialog is holding', () => {
  /**
   * THE GUARANTEE HAS TO SURVIVE CANCEL, ESCAPE AND A CLICK ON THE OVERLAY.
   *
   * On an unknown outcome the dialog states that pressing the button again sends the SAME request
   * and cannot produce a second effect. All three exits route through the same open handler, so
   * reopening minted a fresh key and quietly made the next attempt a second operation — the exact
   * "one business became two customers" defect the copy exists to prevent, reintroduced by the one
   * escape an operator has when the request hangs.
   */
  it('keeps the request across a close when the outcome was never known', () => {
    expect(reopenKeepsRequest({ status: 'unavailable' })).toBe(true);
  });

  it('starts clean on a first open, and after any answer the owner actually gave', () => {
    expect(reopenKeepsRequest(null)).toBe(false);
    expect(
      reopenKeepsRequest({ status: 'accepted', data: { tenantId: 't', operationId: 'o' } }),
    ).toBe(false);
    for (const status of ['refused', 'rejected', 'conflict', 'hidden'] as const) {
      expect(`${status}=${reopenKeepsRequest({ status })}`).toBe(`${status}=false`);
    }
  });

  it('agrees with the rule the submit path already follows, rather than restating it', () => {
    // Two places deciding "is this outcome unknown" is one place for them to disagree, and the
    // disagreement would be invisible: the dialog would freeze the form and rotate the key.
    for (const status of LIFECYCLE_ACTION_FAILURE_STATUSES) {
      expect(`${status}=${reopenKeepsRequest({ status })}`).toBe(
        `${status}=${nextWriteAttempt(status) === 'sameRequest'}`,
      );
    }
  });
});

describe('a timestamp the screen is willing to paint', () => {
  it('accepts what the owner actually sends', () => {
    expect(isoInstant('2026-08-13T04:05:06.000Z')?.toISOString()).toBe('2026-08-13T04:05:06.000Z');
  });

  it('answers nothing for a value it cannot read, rather than an Invalid Date', () => {
    // A bad timestamp costs that one timestamp. It must never cost the whole record: the schema
    // deliberately does not pin the format, so this is where the narrowing happens.
    for (const bad of [undefined, '', 'not-a-date', '2026-13-45T99:99:99Z']) {
      expect(`${String(bad)}=${isoInstant(bad as string | undefined)}`).toBe(
        `${String(bad)}=undefined`,
      );
    }
  });
});

describe('why a customer is stuck', () => {
  it('reports an unread setup record as unreadable, never as an empty one', () => {
    // "We could not read it" and "it says nothing happened" are different sentences to an
    // operator, and this console has already shipped the version that collapsed them.
    expect(diagnoseSetup(undefined)).toEqual({ kind: 'unreadable' });
  });

  it('names the step, the time and the blocker on a parked operation', () => {
    /**
     * `park()` UNSETS `failureCode` and `failureDetailSafe` and leaves the blocker on the running
     * step's `detailSafe`. A screen reading only the failure fields shows an indefinite
     * "provisioning" — exactly what operator playbook § 13.1 forbids.
     *
     * `detailSafe` IS A REAL `TENANCY_DETAIL_CODES` VALUE HERE, and it did not used to be. The
     * fixture read `'deployment is missing its cell identifier'`, which the owner cannot write:
     * `safeDetail()` REPLACES anything that is not on its own list, so every value that reaches
     * this field is a snake_case machine token. A prose fixture made the screen look like it was
     * rendering a sentence and hid the fact that it was printing an identifier at a person.
     */
    const diagnosis = diagnoseSetup(
      operation({
        state: 'WAITING_CONFIGURATION',
        stepResults: [
          { step: 'validate-intent', state: 'SUCCEEDED', startedAt: '2026-08-13T04:00:00.000Z' },
          {
            step: 'reserve-placement',
            state: 'RUNNING',
            startedAt: '2026-08-13T04:05:00.000Z',
            detailSafe: 'placement_cell_not_configured',
          },
        ],
      }),
    );

    expect(diagnosis).toEqual({
      kind: 'waitingOperator',
      step: 'reserve-placement',
      since: '2026-08-13T04:05:00.000Z',
      detail: 'placement_cell_not_configured',
    });
  });

  it('names when a failure happened and whether it will retry itself', () => {
    const failed = diagnoseSetup(
      operation({
        state: 'FAILED',
        failureCode: 'tenancy_upstream_rejected',
        failureDetailSafe: 'iam_rejected_request',
        nextAttemptAt: '2026-08-13T04:10:00.000Z',
        stepResults: [
          {
            step: 'provision-identity',
            state: 'FAILED',
            startedAt: '2026-08-13T04:05:00.000Z',
            completedAt: '2026-08-13T04:06:00.000Z',
          },
        ],
      }),
    );

    expect(failed).toEqual({
      kind: 'failed',
      step: 'provision-identity',
      at: '2026-08-13T04:06:00.000Z',
      code: 'tenancy_upstream_rejected',
      detail: 'iam_rejected_request',
      retryAt: '2026-08-13T04:10:00.000Z',
    });
  });

  it('falls back to when a failed step STARTED when it never finished', () => {
    const failed = diagnoseSetup(
      operation({
        state: 'FAILED',
        stepResults: [{ step: 'verify', state: 'FAILED', startedAt: '2026-08-13T04:05:00.000Z' }],
      }),
    );
    expect(failed).toEqual({ kind: 'failed', step: 'verify', at: '2026-08-13T04:05:00.000Z' });
  });

  it('picks the step that is NOT finished, not merely the last one recorded', () => {
    const diagnosis = diagnoseSetup(
      operation({
        state: 'WAITING_CONFIGURATION',
        stepResults: [
          { step: 'validate-intent', state: 'RUNNING', detailSafe: 'slug_not_dns_safe' },
          { step: 'await-approval', state: 'SUCCEEDED' },
        ],
      }),
    );
    expect(diagnosis).toEqual({
      kind: 'waitingOperator',
      step: 'validate-intent',
      detail: 'slug_not_dns_safe',
    });
  });

  it('never guesses that a state it has no name for means still working', () => {
    // L1 owns the operation-state taxonomy and grows it. Guessing "in flight" is how a screen
    // starts lying about a customer nobody is looking at.
    const diagnosis = diagnoseSetup(operation({ state: 'A_STATE_FROM_THE_FUTURE' }));
    expect(diagnosis).toEqual({ kind: 'unknownState', state: 'A_STATE_FROM_THE_FUTURE' });
  });

  it('produces only kinds the copy catalog has a next action for', () => {
    const kinds = new Set<string>();
    for (const state of [
      'PENDING',
      'RUNNING',
      'WAITING_APPROVAL',
      'WAITING_CONFIGURATION',
      'SUCCEEDED',
      'FAILED',
      'SOMETHING_ELSE',
    ]) {
      kinds.add(diagnoseSetup(operation({ state })).kind);
    }
    kinds.add(diagnoseSetup(undefined).kind);

    expect([...kinds].sort()).toEqual([...SETUP_DIAGNOSIS_KINDS].sort());
  });

  it('reports on the most recent operation, and nothing at all for a customer with none', () => {
    /**
     * THE DIRECTION IS THE TEST. `services/tenancy`'s `listOperations` is
     * `.find(filter).sort({ createdAt: -1 })` — NEWEST FIRST — so the most recent operation is the
     * FIRST entry. The fixture below is written in the store's real order and says so, because the
     * version it replaces asserted the opposite and pinned the wrong answer into a gate.
     *
     * `TenancyOperationRecord` carries no `createdAt`, so list order is the only signal there is
     * and this console cannot recover by re-sorting.
     */
    expect(latestOperation([])).toBeUndefined();

    const newestFirst = [
      operation({ operationId: 'op-newest', state: 'WAITING_CONFIGURATION' }),
      operation({ operationId: 'op-oldest', state: 'SUCCEEDED' }),
    ];
    expect(latestOperation(newestFirst)?.operationId).toBe('op-newest');

    // The product consequence, stated as an assertion rather than as a comment: this lane adds
    // suspend and reactivate, so a customer routinely holds a months-old `tenant.create` that
    // SUCCEEDED plus a newer lifecycle operation that is parked. Reading the list backwards
    // diagnosed the create and reported "this customer is set up" over the parked one.
    expect(diagnoseSetup(latestOperation(newestFirst)).kind).toBe('waitingOperator');
  });
});

describe('what the console will accept from the BFF', () => {
  it('keeps the step timestamps the detail screen needs, and tolerates their absence', () => {
    const withTimes = platformOperationSchema.safeParse({
      operationId: 'op-1',
      state: 'FAILED',
      operationType: 'tenant.create',
      attemptCount: 3,
      nextAttemptAt: '2026-08-13T04:10:00.000Z',
      stepResults: [
        {
          step: 'verify',
          state: 'FAILED',
          startedAt: '2026-08-13T04:05:00.000Z',
          completedAt: '2026-08-13T04:06:00.000Z',
        },
      ],
    });
    expect(withTimes.success).toBe(true);

    // The list screen's existing shape, with none of the new fields. Still a valid operation:
    // adding them as required would turn every older gateway's answer into a failed read.
    const withoutTimes = platformOperationSchema.safeParse({
      operationId: 'op-1',
      state: 'RUNNING',
      stepResults: [{ step: 'verify', state: 'RUNNING' }],
    });
    expect(withoutTimes.success).toBe(true);
  });

  it('refuses an operation list with no items array', () => {
    // An absent `items` is a failed read, not a customer whose setup has done nothing.
    expect(platformOperationListSchema.safeParse({ items: [] }).success).toBe(true);
    expect(platformOperationListSchema.safeParse({}).success).toBe(false);
    expect(platformOperationListSchema.safeParse({ items: null }).success).toBe(false);
  });

  it('tells a purged customer apart from a console that is not there', () => {
    /**
     * On this area a 404 is the REALM REFUSAL — the console does not exist for you — and the screen
     * turns it into Next's not-found page. Collapsing 410 into it would tell an operator who
     * mistyped a customer id that the operator console had been taken away from them.
     */
    expect(readOutcomeFromResponse(404, null, platformTenantSummarySchema).status).toBe('hidden');
    expect(readOutcomeFromResponse(410, null, platformTenantSummarySchema).status).toBe('gone');
    expect(readOutcomeFromResponse(403, null, platformTenantSummarySchema).status).toBe(
      'forbidden',
    );
    expect(readOutcomeFromResponse(502, null, platformTenantSummarySchema).status).toBe(
      'unreachable',
    );
  });

  it('never lets a body it could not parse become data', () => {
    expect(readOutcomeFromResponse(200, { id: '' }, platformTenantSummarySchema).status).toBe(
      'unreachable',
    );
    expect(readOutcomeFromResponse(200, null, platformTenantSummarySchema).status).toBe(
      'unreachable',
    );
  });

  it('leaves the inventory screen with no state it cannot render', () => {
    // The list has no `gone`: a collection that is not there is a failed read.
    expect(inventoryStateFromResponse(410, null).status).toBe('unreachable');
    expect(inventoryStateFromResponse(404, null).status).toBe('hidden');
    expect(inventoryStateFromResponse(200, { items: [] })).toEqual({
      status: 'ready',
      tenants: [],
    });
  });
});
