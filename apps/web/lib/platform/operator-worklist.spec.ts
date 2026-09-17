import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BUSINESS_ADDRESS_MAX_LENGTH,
  CONTACT_PHONE_MAX_LENGTH,
  LIFECYCLE_ACTION_COPY_KEYS,
  NEEDS_YOU_BUCKETS,
  PROVISIONING_STEP_LABEL_KEYS,
  SETUP_REASON_MESSAGE_KEYS,
  TENANT_BUCKETS,
  TENANT_BUCKET_MESSAGE_KEYS,
  TENANT_LIFECYCLE_ACTIONS,
  TENANT_LIFECYCLE_STATES,
  bucketCounts,
  bucketIsMoving,
  buildActionBody,
  coarseAge,
  coarseDuration,
  createTenantFormIssues,
  engineeringReport,
  entryWaitingSince,
  groupedCause,
  invitationMessageKey,
  isWaitingTooLong,
  lastCheckedIsStale,
  lifecycleActionTakesReason,
  lifecycleConsequenceKey,
  matchesWorklistFilter,
  needsYouCount,
  operationWorkKey,
  platformActionBodySchemas,
  platformTenantInventorySchema,
  platformTenantRowSchema,
  platformTenantSummarySchema,
  progressSentence,
  provisioningStateFromOperation,
  sortWorklist,
  stepElapsedMs,
  stepReasonPrefixKey,
  tenantActionsOffered,
  tenantBucket,
  writeOutcomeWithoutOperation,
  type PlatformOperationSummary,
  type PlatformTenantRow,
  type TenantBucket,
  type TrackedRow,
  type WorklistEntry,
} from '@/lib/platform/operator-portal';

const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');
const ENGINE = path.join(REPO_ROOT, 'services', 'tenancy', 'src', 'tenant-operation.engine.ts');

type Progress = Extract<TrackedRow, { status: 'read' }>['progress'];

/**
 * `lifecycleState` is widened to `string` on purpose: several cases below hand it a state THIS BUILD
 * HAS NEVER HEARD OF, which is the whole point of them — the owner grows that taxonomy and the
 * console has to be honest about a state it cannot name rather than guessing at one.
 */
const row = (
  overrides: Partial<Omit<PlatformTenantRow, 'lifecycleState'>> & { lifecycleState?: string } = {},
): PlatformTenantRow =>
  ({
    id: 'tnt-kgf',
    slug: 'kgf-studio',
    displayName: 'KGF Studio',
    lifecycleState: 'ACTIVE',
    planId: 'starter',
    planRevision: 1,
    entitlementRevision: 1,
    dataRegion: 'asia-south1',
    isolationTier: 'shared',
    cellId: 'cell-a',
    desiredConfigurationRevision: 1,
    observedConfigurationRevision: 1,
    ...overrides,
  }) as PlatformTenantRow;

const read = (progress: Progress): TrackedRow => ({
  status: 'read',
  operationId: 'op-1',
  progress,
});

function entry(tenant: PlatformTenantRow, progress?: Progress): WorklistEntry {
  return { tenant, row: progress ? read(progress) : { status: 'untracked' } };
}

const NOW = Date.parse('2026-08-18T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/* ---------------------------------------------------------------------------------------------- *
 * The privacy fence.
 * ---------------------------------------------------------------------------------------------- */

describe('where a customer’s contact details may appear', () => {
  const withContact = {
    ...row(),
    adminEmail: 'owner@kgf.example',
    contactPhone: '+91 98765 43210',
    businessAddress: '12 Residency Road, Bengaluru',
  };

  it('carries all three on the detail read, because that screen exists to contact a customer', () => {
    const parsed = platformTenantSummarySchema.parse(withContact);
    expect(parsed.adminEmail).toBe('owner@kgf.example');
    expect(parsed.contactPhone).toBe('+91 98765 43210');
    expect(parsed.businessAddress).toBe('12 Residency Road, Bengaluru');
  });

  it('STRIPS all three from an inventory row, whatever the upstream sent', () => {
    /**
     * THE FENCE, AND IT IS NOT REDUNDANT WITH THE OWNER'S OWN SPLIT.
     *
     * `services/tenancy` projects the list through `toTenantRecord`, which carries none of the three
     * — but the GATEWAY does not re-project a tenant read field by field; it validates a few keys and
     * relays. So on the wire the owner's projection is the only thing between a phone number and a
     * cross-tenant sweep, and this schema is the second one, at the boundary this package owns.
     *
     * A list is read over somebody's shoulder and screen-shared. An operator who needs to phone a
     * customer opens that customer.
     */
    const parsed = platformTenantRowSchema.parse(withContact);
    expect('adminEmail' in parsed).toBe(false);
    expect('contactPhone' in parsed).toBe(false);
    expect('businessAddress' in parsed).toBe(false);

    const inventory = platformTenantInventorySchema.parse({ items: [withContact] });
    expect(Object.keys(inventory.items[0]).sort()).toEqual(Object.keys(row()).sort());
  });

  it('never puts a contact field in the paste that goes to engineering', () => {
    // That string lands in a chat window, a ticket, an email thread — a wider audience than the one
    // screen these three fields are allowed on. The input type cannot carry them, so this asserts the
    // rendered output as well: a future field added to the payload has to fail here too.
    const report = engineeringReport({
      displayName: 'KGF Studio',
      slug: 'kgf-studio',
      tenantId: 'tnt-kgf',
      lifecycleState: 'PROVISIONING_FAILED',
      lifecycleLabel: 'Setup failed',
      operationId: 'op-1',
      step: 'dispatch-invitation',
      stepLabel: 'emailing the first administrator',
      detailCode: 'invitation_smtp_not_configured',
      detailLabel: 'the mail service has not been set up',
      failureCode: 'tenancy_invitation_smtp_unconfigured',
      readAt: '2026-08-18T12:00:00.000Z',
    });

    for (const secret of ['owner@kgf.example', '+91 98765 43210', 'Residency Road']) {
      expect(`${secret} pasted=${report.includes(secret)}`).toBe(`${secret} pasted=false`);
    }
    // Both halves are there: the sentences somebody reads, and the references somebody greps.
    expect(report).toContain('emailing the first administrator');
    expect(report).toContain('dispatch-invitation');
    expect(report).toContain('tenancy_invitation_smtp_unconfigured');
    expect(report).toContain('tnt-kgf');
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * The buckets.
 * ---------------------------------------------------------------------------------------------- */

describe('which bucket a customer is in', () => {
  it('answers for every lifecycle state the contract can return, and never invents one', () => {
    for (const state of TENANT_LIFECYCLE_STATES) {
      const bucket = tenantBucket(row({ lifecycleState: state }));
      expect(`${state}=${TENANT_BUCKETS.includes(bucket)}`).toBe(`${state}=true`);
    }
  });

  it('files a state this build has never heard of as stuck, never as running', () => {
    // The fall-through decides what an unknown state costs. `running` would file a customer nobody
    // can explain under "nothing to do here".
    expect(tenantBucket(row({ lifecycleState: 'A_STATE_FROM_THE_FUTURE' }))).toBe('stuck');
  });

  it('reads the state for the ordinary cases', () => {
    const cases: Array<[string, TenantBucket]> = [
      ['PENDING_APPROVAL', 'waiting'],
      ['PROVISIONING_FAILED', 'broken'],
      ['DRAFT', 'settingUp'],
      ['PROVISIONING', 'settingUp'],
      ['VERIFYING', 'settingUp'],
      ['MIGRATING', 'settingUp'],
      ['SUSPENDED', 'stopped'],
      ['DELETED', 'stopped'],
      ['ACTIVE', 'running'],
    ];
    for (const [state, bucket] of cases) {
      expect(`${state}=${tenantBucket(row({ lifecycleState: state }))}`).toBe(`${state}=${bucket}`);
    }
  });

  it('reads the OPERATION where the tenant state cannot see the answer', () => {
    // A park does not move the tenant: `park()` updates the operation and leaves `lifecycleState` at
    // `PROVISIONING`, so a customer stopped since Tuesday is the same pixels as one being set up.
    expect(
      tenantBucket(row({ lifecycleState: 'PROVISIONING' }), read({ status: 'inFlight' })),
    ).toBe('settingUp');
    expect(
      tenantBucket(row({ lifecycleState: 'PROVISIONING' }), read({ status: 'waitingOperator' })),
    ).toBe('stuck');
    expect(tenantBucket(row({ lifecycleState: 'PROVISIONING' }), read({ status: 'failed' }))).toBe(
      'broken',
    );
    expect(
      tenantBucket(row({ lifecycleState: 'DRAFT' }), read({ status: 'waitingApproval' })),
    ).toBe('waiting');
  });

  it('PROMOTES A STALLED REMOVAL out of Stopped, which is the one place it leaves tenantHealth', () => {
    /**
     * THE ROW THIS LIST MUST NOT HIDE, and the deep purge is what made it reachable.
     *
     * `tenantHealth` calls a park on a customer being removed `stopped`, correctly — a park is not a
     * fault. This function answers a different question: does a human have to do something. A purge
     * that parks on `purge_target_not_configured` re-drives itself every thirty seconds for ever and
     * nothing moves it without a deploy. Under a state-first rule it would sit under `Stopped`, which
     * is not in the default filter, and nobody would ever be shown it.
     */
    for (const state of ['DELETION_REQUESTED', 'FROZEN', 'RETENTION_HOLD', 'PURGING']) {
      expect(
        `${state}=${tenantBucket(row({ lifecycleState: state }), read({ status: 'waitingOperator' }))}`,
      ).toBe(`${state}=stuck`);
      // And without a park they stay where they belong.
      expect(`${state}=${tenantBucket(row({ lifecycleState: state }))}`).toBe(`${state}=stopped`);
    }
  });

  it('lets a deliberate stop outrank a stale failure, exactly as the health dot does', () => {
    // The operator stopped them. An older failure is not the headline, and ordering it the other way
    // would file every deliberately-stopped customer as broken.
    expect(tenantBucket(row({ lifecycleState: 'SUSPENDED' }), read({ status: 'failed' }))).toBe(
      'stopped',
    );
  });

  it('counts only the three buckets nothing moves without a person', () => {
    expect([...NEEDS_YOU_BUCKETS].sort()).toEqual(['broken', 'stuck', 'waiting']);
    const entries = [
      entry(row({ id: '1', lifecycleState: 'PENDING_APPROVAL' })),
      entry(row({ id: '2', lifecycleState: 'PROVISIONING_FAILED' })),
      entry(row({ id: '3', lifecycleState: 'PROVISIONING' }), { status: 'waitingOperator' }),
      entry(row({ id: '4', lifecycleState: 'ACTIVE' })),
      entry(row({ id: '5', lifecycleState: 'SUSPENDED' })),
      entry(row({ id: '6', lifecycleState: 'PROVISIONING' })),
    ];
    expect(needsYouCount(entries)).toBe(3);
    expect(bucketCounts(entries)).toEqual({
      waiting: 1,
      broken: 1,
      stuck: 1,
      settingUp: 1,
      stopped: 1,
      running: 1,
    });
  });

  it('names every bucket in the counts, including the empty ones', () => {
    // A count map missing its zeroes makes a chip render `undefined` rather than `0`.
    expect(Object.keys(bucketCounts([])).sort()).toEqual([...TENANT_BUCKETS].sort());
  });

  it('keeps polling only while something can still move on its own', () => {
    expect(TENANT_BUCKETS.filter(bucketIsMoving).sort()).toEqual(['settingUp', 'waiting']);
  });

  it('has a copy key for every bucket, with no two sharing one', () => {
    const keys = TENANT_BUCKETS.map((bucket) => TENANT_BUCKET_MESSAGE_KEYS[bucket]);
    expect(keys.filter(Boolean)).toHaveLength(TENANT_BUCKETS.length);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * The order.
 * ---------------------------------------------------------------------------------------------- */

describe('the order the worklist puts customers in', () => {
  it('ranks a customer waiting for the operator above one that is merely broken', () => {
    /**
     * THE OLD ORDER GOT THIS BACKWARDS. `LIFECYCLE_ATTENTION_ORDER` put `PROVISIONING_FAILED` first.
     * A broken customer needs engineering; a waiting one needs a click the operator is already
     * holding, so it is the one they can actually clear.
     */
    const ordered = sortWorklist([
      entry(row({ id: 'broken', lifecycleState: 'PROVISIONING_FAILED' })),
      entry(row({ id: 'waiting', lifecycleState: 'PENDING_APPROVAL' })),
    ]);
    expect(ordered.map((one) => one.tenant.id)).toEqual(['waiting', 'broken']);
  });

  it('puts the LONGEST-WAITING first inside a bucket, which the old order could not see at all', () => {
    // Parking leaves `lifecycleState` at `PROVISIONING`, so a customer stopped for a week sorted
    // beside one that started a second ago. The age lives on the operation, which is why the sort
    // takes the tracked row.
    const ordered = sortWorklist([
      entry(row({ id: 'recent', displayName: 'A', lifecycleState: 'PROVISIONING' }), {
        status: 'waitingOperator',
        since: ago(2 * MINUTE),
      }),
      entry(row({ id: 'ancient', displayName: 'Z', lifecycleState: 'PROVISIONING' }), {
        status: 'waitingOperator',
        since: ago(6 * DAY),
      }),
    ]);
    expect(ordered.map((one) => one.tenant.id)).toEqual(['ancient', 'recent']);
  });

  it('sorts a row with no recorded age AFTER the ones that have one, not as infinitely old', () => {
    // "We do not know when this started" is not evidence of a long wait.
    const ordered = sortWorklist([
      entry(row({ id: 'unknown', displayName: 'A', lifecycleState: 'PROVISIONING' }), {
        status: 'waitingOperator',
      }),
      entry(row({ id: 'known', displayName: 'Z', lifecycleState: 'PROVISIONING' }), {
        status: 'waitingOperator',
        since: ago(MINUTE),
      }),
    ]);
    expect(ordered.map((one) => one.tenant.id)).toEqual(['known', 'unknown']);
  });

  it('separates the stopped from the running, which the old order interleaved', () => {
    const ordered = sortWorklist([
      entry(row({ id: 'running', displayName: 'Z', lifecycleState: 'ACTIVE' })),
      entry(row({ id: 'stopped', displayName: 'A', lifecycleState: 'SUSPENDED' })),
    ]);
    expect(ordered.map((one) => one.tenant.id)).toEqual(['stopped', 'running']);
  });

  it('falls back to the name when bucket and age agree', () => {
    const ordered = sortWorklist([
      entry(row({ id: 'z', displayName: 'Zeta' })),
      entry(row({ id: 'a', displayName: 'Alpha' })),
    ]);
    expect(ordered.map((one) => one.tenant.id)).toEqual(['a', 'z']);
  });
});

describe('the chips and the search box', () => {
  const stuck = entry(row({ id: 's', displayName: 'Stuck Yard', slug: 'stuck-yard' }), {
    status: 'waitingOperator',
  });
  const running = entry(row({ id: 'r', displayName: 'Running Works', slug: 'running-works' }));

  it('keeps only the selected buckets', () => {
    expect(matchesWorklistFilter(stuck, { buckets: ['stuck'], search: '' })).toBe(true);
    expect(matchesWorklistFilter(running, { buckets: ['stuck'], search: '' })).toBe(false);
  });

  it('SHOWS EVERYTHING when no chip is selected, rather than nothing', () => {
    // "I unticked the last chip" and "I want no customers at all" are not the same intent, and a
    // table that empties itself on the last untick reads as a broken read.
    expect(matchesWorklistFilter(running, { buckets: [], search: '' })).toBe(true);
  });

  it('matches the business name or the workspace address, case-insensitively', () => {
    expect(matchesWorklistFilter(running, { buckets: [], search: 'RUNNING wo' })).toBe(true);
    expect(matchesWorklistFilter(running, { buckets: [], search: 'running-works' })).toBe(true);
    expect(matchesWorklistFilter(running, { buckets: [], search: 'stuck' })).toBe(false);
  });

  it('never matches on the internal id, which no operator knows', () => {
    expect(matchesWorklistFilter(running, { buckets: [], search: 'r' })).toBe(true); // in the name
    expect(matchesWorklistFilter(stuck, { buckets: [], search: 'tnt-' })).toBe(false);
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * Since when.
 * ---------------------------------------------------------------------------------------------- */

describe('how long a customer has been where it is', () => {
  it('takes the since off the operation the list already read, not off a new request', () => {
    const operation: PlatformOperationSummary = {
      operationId: 'op-1',
      state: 'WAITING_CONFIGURATION',
      currentStep: 'verify',
      stepResults: [
        { step: 'validate-intent', state: 'SUCCEEDED', startedAt: ago(2 * DAY) },
        { step: 'verify', state: 'RUNNING', startedAt: ago(3 * HOUR) },
      ],
    };
    const state = provisioningStateFromOperation(operation);
    expect(state.status).toBe('waitingOperator');
    expect('since' in state ? state.since : undefined).toBe(ago(3 * HOUR));
    expect(entryWaitingSince(entry(row(), state as never))).toBe(ago(3 * HOUR));
  });

  it('says nothing rather than "just now" when no timestamp was recorded', () => {
    // A fabricated zero is a claim that a customer arrived a moment ago, which is the one reading
    // that would stop an operator looking at a row that has been dead for a week.
    const state = provisioningStateFromOperation({
      operationId: 'op-1',
      state: 'FAILED',
      stepResults: [{ step: 'verify', state: 'FAILED' }],
    });
    // The KEY is absent, not present-and-undefined: an absent key is what the screen renders as an
    // em dash, and a present one carrying `undefined` would be a value that failed to arrive.
    expect('since' in state).toBe(false);
    expect(coarseAge(undefined, NOW)).toBeUndefined();
  });

  it('reads a duration coarsely, in the unit an operator can act on', () => {
    expect(coarseDuration(10_000)).toEqual({ key: 'ageJustNow', count: 0 });
    expect(coarseDuration(14 * MINUTE)).toEqual({ key: 'ageMinutes', count: 14 });
    expect(coarseDuration(3 * HOUR)).toEqual({ key: 'ageHours', count: 3 });
    expect(coarseDuration(6 * DAY)).toEqual({ key: 'ageDays', count: 6 });
  });

  it('reads a timestamp a few seconds in the future as "just now", never as a negative count', () => {
    // The owner's clock and the browser's clock are different machines. "-1 minutes" makes the
    // console look broken over ordinary skew.
    expect(coarseAge(new Date(NOW + 5_000).toISOString(), NOW)).toEqual({
      key: 'ageJustNow',
      count: 0,
    });
  });

  it('flags a slow row per bucket, and never flags one that is settled', () => {
    expect(isWaitingTooLong('settingUp', ago(31 * MINUTE), NOW)).toBe(true);
    expect(isWaitingTooLong('settingUp', ago(4 * MINUTE), NOW)).toBe(false);
    expect(isWaitingTooLong('stuck', ago(31 * MINUTE), NOW)).toBe(false);
    expect(isWaitingTooLong('stuck', ago(2 * HOUR), NOW)).toBe(true);
    // An ACTIVE customer has been active for months, and that is the desired outcome.
    expect(isWaitingTooLong('running', ago(400 * DAY), NOW)).toBe(false);
    expect(isWaitingTooLong('stopped', ago(400 * DAY), NOW)).toBe(false);
  });

  it('never calls an unknown age a long one', () => {
    expect(isWaitingTooLong('stuck', undefined, NOW)).toBe(false);
    expect(isWaitingTooLong('stuck', 'not a date', NOW)).toBe(false);
  });

  it('goes amber on its own last read past two minutes, and not before', () => {
    expect(lastCheckedIsStale(NOW - 90_000, NOW)).toBe(false);
    expect(lastCheckedIsStale(NOW - 3 * MINUTE, NOW)).toBe(true);
    // Never read at all is not stale — it is a different sentence.
    expect(lastCheckedIsStale(undefined, NOW)).toBe(false);
  });

  it('measures a step’s own duration, and treats a running one as still going', () => {
    expect(stepElapsedMs({ step: 'verify', state: 'RUNNING', startedAt: ago(HOUR) }, NOW)).toBe(
      HOUR,
    );
    expect(
      stepElapsedMs(
        { step: 'verify', state: 'SUCCEEDED', startedAt: ago(2 * HOUR), completedAt: ago(HOUR) },
        NOW,
      ),
    ).toBe(HOUR);
    // An unreadable start is no duration at all rather than an invented one.
    expect(stepElapsedMs({ step: 'verify', state: 'RUNNING' }, NOW)).toBeUndefined();
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * The status sentence.
 * ---------------------------------------------------------------------------------------------- */

describe('the one sentence in the status cell', () => {
  it('never chooses a sentence whose slot it cannot fill', () => {
    /**
     * THE BUG THIS SHAPE PREVENTS. `waitingOperatorDetail` reads `Waiting on: {detail}`. Choosing it
     * because a detail EXISTS, and only discovering at render time that this build has no sentence
     * for that particular code, leaves the slot empty — which renders as the raw placeholder.
     */
    const unmapped = progressSentence(
      read({ status: 'waitingOperator', detail: 'a_code_from_the_future' }),
    );
    expect(unmapped).toEqual({ key: 'waitingOperatorNoDetail' });

    const mapped = progressSentence(
      read({ status: 'waitingOperator', detail: 'placement_cell_not_configured' }),
    );
    expect(mapped.key).toBe('waitingOperatorDetail');
    expect(mapped.detailKey).toBe(SETUP_REASON_MESSAGE_KEYS.get('placement_cell_not_configured'));
  });

  it('names a step only when this build has a sentence for it', () => {
    expect(progressSentence(read({ status: 'inFlight', step: 'verify' }))).toEqual({
      key: 'inFlightStep',
      stepKey: 'stepVerify',
    });
    expect(progressSentence(read({ status: 'inFlight', step: 'a-step-from-the-future' }))).toEqual({
      key: 'inFlightUnnamedStep',
    });
    expect(progressSentence(read({ status: 'inFlight' }))).toEqual({ key: 'inFlight' });
  });

  it('says something on every branch, including the ones that are not a state at all', () => {
    const branches: TrackedRow[] = [
      { status: 'untracked' },
      { status: 'pending', operationId: 'op-1' },
      read({ status: 'unreadable', failures: 1 }),
      read({ status: 'unreadable', failures: 3 }),
      read({ status: 'unknown' }),
      read({ status: 'waitingApproval' }),
      read({ status: 'failed' }),
      read({ status: 'done' }),
    ];
    for (const branch of branches) {
      const sentence = progressSentence(branch);
      expect(`${branch.status}:${sentence.key.length > 0}`).toBe(`${branch.status}:true`);
    }
    // Giving up is only honest if the screen says it gave up.
    expect(progressSentence(read({ status: 'unreadable', failures: 1 })).key).toBe(
      'progressUnreadable',
    );
    expect(progressSentence(read({ status: 'unreadable', failures: 3 })).key).toBe(
      'progressReadStopped',
    );
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * The grouped cause.
 * ---------------------------------------------------------------------------------------------- */

describe('the banner that says one platform problem instead of eight rows', () => {
  const stuckOn = (id: string, detail: string): WorklistEntry =>
    entry(row({ id, lifecycleState: 'PROVISIONING' }), { status: 'waitingOperator', detail });

  it('groups two or more customers behind one cause', () => {
    expect(
      groupedCause([
        stuckOn('1', 'invitation_smtp_not_configured'),
        stuckOn('2', 'invitation_smtp_not_configured'),
        stuckOn('3', 'placement_cell_not_configured'),
      ]),
    ).toEqual({ code: 'invitation_smtp_not_configured', count: 2 });
  });

  it('says nothing about a single customer, whose own row already says it', () => {
    // One customer with a cause is a row, not a pattern, and a banner repeating it is noise above a
    // list of one.
    expect(groupedCause([stuckOn('1', 'invitation_smtp_not_configured')])).toBeUndefined();
    expect(groupedCause([])).toBeUndefined();
  });

  it('names no cause this build has no sentence for', () => {
    // "a reason this screen has no name for — 8 customers are stuck here" tells an operator nothing
    // they can act on, and buries the per-row detail under a heading.
    expect(
      groupedCause([
        stuckOn('1', 'a_code_from_the_future'),
        stuckOn('2', 'a_code_from_the_future'),
      ]),
    ).toBeUndefined();
  });

  it('breaks a tie the same way every time, so the banner does not flip on every poll', () => {
    const picked = groupedCause([
      stuckOn('1', 'placement_cell_not_configured'),
      stuckOn('2', 'placement_cell_not_configured'),
      stuckOn('3', 'invitation_smtp_not_configured'),
      stuckOn('4', 'invitation_smtp_not_configured'),
    ]);
    expect(picked).toEqual({ code: 'invitation_smtp_not_configured', count: 2 });
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * Approve as the sixth action.
 * ---------------------------------------------------------------------------------------------- */

describe('the confirmation the approval never had', () => {
  it('is one of the dialog’s actions, so it carries the whole outcome machinery', () => {
    expect(TENANT_LIFECYCLE_ACTIONS).toContain('approve');
    expect(Object.keys(platformActionBodySchemas)).toContain('approve');
    expect(Object.keys(LIFECYCLE_ACTION_COPY_KEYS)).toContain('approve');
  });

  it('is NEVER offered by tenantActionsOffered, because canApproveTenant is its gate', () => {
    /**
     * THE TWO ARE DELIBERATELY NOT MERGED. `canApproveTenant`'s notice-outranks-state rule is the fix
     * for the owner's own report — the button coming back on a customer he had just approved — and
     * answering `approve` from here as well would put it back beside itself.
     */
    for (const state of TENANT_LIFECYCLE_STATES) {
      expect(
        `${state}=${tenantActionsOffered({ lifecycleState: state }).includes('approve' as never)}`,
      ).toBe(`${state}=false`);
    }
  });

  it('sends NO body, because the route takes the approver from the session', () => {
    // A reason box whose contents the route discards would collect the audit record `reasonHint`
    // promises to keep, and nothing would keep it.
    expect(buildActionBody('approve', { reason: 'anything', idempotencyKey: 'k' })).toEqual({});
    expect(lifecycleActionTakesReason('approve')).toBe(false);
    for (const action of TENANT_LIFECYCLE_ACTIONS.filter((one) => one !== 'approve')) {
      expect(`${action}=${lifecycleActionTakesReason(action)}`).toBe(`${action}=true`);
    }
    expect(platformActionBodySchemas.approve.safeParse({}).success).toBe(true);
    expect(platformActionBodySchemas.approve.safeParse({ reason: 'x' }).success).toBe(false);
  });

  it('names the address when the record has one, and says it cannot when it has not', () => {
    expect(lifecycleConsequenceKey('approve', { adminEmail: 'owner@kgf.example' })).toBe(
      'approveConsequence',
    );
    // Every customer created before the contact contract, and every customer imported onto the cell,
    // lands here. Naming a blank would be worse than not naming.
    expect(lifecycleConsequenceKey('approve', {})).toBe('approveConsequenceNoAddress');
    expect(lifecycleConsequenceKey('approve', { adminEmail: '   ' })).toBe(
      'approveConsequenceNoAddress',
    );
    // No other action's consequence depends on the customer.
    for (const action of TENANT_LIFECYCLE_ACTIONS.filter((one) => one !== 'approve')) {
      expect(lifecycleConsequenceKey(action, {})).toBe(
        LIFECYCLE_ACTION_COPY_KEYS[action].consequence,
      );
      expect(lifecycleConsequenceKey(action, { adminEmail: 'x@y.z' })).toBe(
        LIFECYCLE_ACTION_COPY_KEYS[action].consequence,
      );
    }
  });

  it('drops the operation handle instead of faking one, and touches nothing else', () => {
    // Approve answers 200 with the TENANT; the other five answer 202 with an operation. A caller must
    // not be able to follow an operation nobody opened.
    expect(writeOutcomeWithoutOperation({ status: 'accepted', data: { id: 'tnt-1' } })).toEqual({
      status: 'accepted',
      data: null,
    });
    for (const outcome of [
      { status: 'refused' } as const,
      { status: 'hidden' } as const,
      { status: 'unavailable' } as const,
      { status: 'rejected', detail: 'nope', code: 'tenancy_invalid_request' } as const,
      { status: 'conflict', code: 'tenancy_idempotency_key_conflict' } as const,
    ]) {
      expect(writeOutcomeWithoutOperation(outcome)).toEqual(outcome);
    }
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * The timeline's vocabulary.
 * ---------------------------------------------------------------------------------------------- */

describe('the words the timeline puts on a step', () => {
  /**
   * EVERY STEP TABLE THE OWNER CAN DRIVE, read from its own source rather than restated here.
   *
   * The old gate walked `TENANT_CREATE_STEPS` alone, so it stayed green while every row of a
   * suspended customer's timeline read "a step this screen has no name for" — and it would have
   * stayed green over the deep purge's eighteen new steps too. THE SLICER IS THE RISK: an anchor
   * that stops matching narrows a table to nothing, and every loop over nothing is green.
   */
  function ownerSteps(tableName: string): string[] {
    const source = readFileSync(ENGINE, 'utf8');
    const start = source.indexOf(`export const ${tableName}`);
    const end = source.indexOf('\n];', start);
    expect(`${tableName} found=${start >= 0} bounded=${end > start}`).toBe(
      `${tableName} found=true bounded=true`,
    );
    const block = source.slice(start, end);
    expect(`${tableName} overran=${block.indexOf('export const', 1) !== -1}`).toBe(
      `${tableName} overran=false`,
    );

    const declared = [...block.matchAll(/^ {4}name: (.+),$/gm)].map((match) => match[1]);
    return declared.map((token) => {
      const literal = /^'([a-z0-9-]+)'$/.exec(token);
      if (literal) return literal[1];
      const viaConstant = new RegExp(
        `^export const ${token}(?::[^=]+)? = '([a-z0-9-]+)';$`,
        'm',
      ).exec(source);
      return viaConstant ? viaConstant[1] : `UNRESOLVED:${token}`;
    });
  }

  it('has a sentence for every step of every operation the owner can run', () => {
    const tables = [
      'TENANT_CREATE_STEPS',
      'TENANT_SUSPEND_STEPS',
      'TENANT_REACTIVATE_STEPS',
      'TENANT_DELETE_STEPS',
    ];
    let counted = 0;
    for (const table of tables) {
      const steps = ownerSteps(table);
      expect(`${table} declared=${steps.length > 0}`).toBe(`${table} declared=true`);
      expect(steps.filter((name) => name.startsWith('UNRESOLVED:'))).toEqual([]);
      for (const step of steps) {
        expect(`${step} labelled=${PROVISIONING_STEP_LABEL_KEYS.has(step)}`).toBe(
          `${step} labelled=true`,
        );
        counted += 1;
      }
    }
    // The count is what makes an empty slice red instead of green.
    expect(counted).toBeGreaterThanOrEqual(13);
  });

  it('has a sentence for every step of a deep purge, including one per owner service', () => {
    /**
     * `TENANT_PURGE_STEPS` is thirteen steps DERIVED from `TENANT_PURGE_COMMANDS` plus four literal
     * ones, so the regex above finds only the literals. The thirteen are read from the command list,
     * which is where they actually come from — the step name is `purge-${owner}`.
     *
     * A purge stops at the FIRST owner that cannot answer, so the step name is the whole diagnosis:
     * "erasing their video recordings" stalling is a different call to engineering from "erasing
     * their number-plate records" stalling.
     */
    /**
     * THE SAME `toEqual([])` THE FOUR-TABLE LOOP USES, and this branch used to `continue` past it.
     *
     * An unresolved name meant the regex could not read the step out of the source, and skipping it
     * made THAT green: rewrite `confirm-purge`'s `name:` as a token the regex cannot resolve, delete
     * its label key, and the suite stayed green while the last step of every purge rendered "a step
     * this screen has no name for" — on the step that writes the tombstone. A test that skips what it
     * cannot read reports on the subset it happened to parse.
     */
    const literalPurgeSteps = ownerSteps('TENANT_PURGE_STEPS');
    expect(literalPurgeSteps.filter((name) => name.startsWith('UNRESOLVED:'))).toEqual([]);
    // The floor the four-table loop also carries: an empty slice must be red, not vacuously green.
    // Four literal steps — freeze, retention hold, purge approval, confirm — the thirteen owner steps
    // being derived and checked against the command list below.
    expect(literalPurgeSteps.length).toBeGreaterThanOrEqual(4);
    for (const step of literalPurgeSteps) {
      expect(`${step} labelled=${PROVISIONING_STEP_LABEL_KEYS.has(step)}`).toBe(
        `${step} labelled=true`,
      );
    }

    const contracts = readFileSync(
      path.join(REPO_ROOT, 'libs', 'contracts', 'src', 'tenancy-commands.ts'),
      'utf8',
    );
    const start = contracts.indexOf('export const TENANT_PURGE_COMMANDS = [');
    const end = contracts.indexOf('\n] as const;', start);
    expect(`purge commands found=${start >= 0} bounded=${end > start}`).toBe(
      'purge commands found=true bounded=true',
    );
    const owners = [...contracts.slice(start, end).matchAll(/'([a-z-]+)\.tenant\.purge'/g)].map(
      (match) => match[1],
    );
    expect(owners.length).toBeGreaterThan(10);
    for (const owner of owners) {
      expect(`purge-${owner} labelled=${PROVISIONING_STEP_LABEL_KEYS.has(`purge-${owner}`)}`).toBe(
        `purge-${owner} labelled=true`,
      );
    }
  });

  it('names the work rather than calling every operation a setup', () => {
    // `operationType` was parsed by the schema and read by no screen, so an operator watching a
    // removal stall read "Setup failed at turning off their access".
    expect(operationWorkKey('tenant.create')).toBe('workCreate');
    expect(operationWorkKey('tenant.suspend')).toBe('workSuspend');
    expect(operationWorkKey('tenant.reactivate')).toBe('workReactivate');
    expect(operationWorkKey('tenant.delete')).toBe('workDelete');
    expect(operationWorkKey('tenant.purge')).toBe('workPurge');
    // A type this build has never heard of is "this change", which is true of anything.
    expect(operationWorkKey('tenant.something.new')).toBe('workUnknown');
    expect(operationWorkKey(undefined)).toBe('workUnknown');
    // A `Map`: a plain object would hand back `Object.prototype.toString` as a truthy match.
    expect(operationWorkKey('toString')).toBe('workUnknown');
  });

  it('labels a step’s reason as a cause or as a result, never as a bare fragment', () => {
    // Those sentences are written as narration, so nothing on the row said whether the sentence was a
    // success note or the reason a customer is stuck.
    expect(stepReasonPrefixKey('SUCCEEDED')).toBe('stepReasonResult');
    expect(stepReasonPrefixKey('FAILED')).toBe('stepReasonWhy');
    expect(stepReasonPrefixKey('RUNNING')).toBe('stepReasonWhy');
  });

  it('names the address the invitation went to, and only on the branch that sent one', () => {
    expect(invitationMessageKey('sent', 'owner@kgf.example')).toBe('invitationSentTo');
    expect(invitationMessageKey('sent', undefined)).toBe('invitationSent');
    expect(invitationMessageKey('sent', '  ')).toBe('invitationSent');
    // Nothing was mailed on these, so an address would read as a claim that something reached it.
    expect(invitationMessageKey('alreadyAccepted', 'owner@kgf.example')).toBe(
      'invitationAlreadyAccepted',
    );
    expect(invitationMessageKey('failed', 'owner@kgf.example')).toBe('invitationFailed');
    expect(invitationMessageKey('sending', 'owner@kgf.example')).toBe('invitationSending');
    expect(invitationMessageKey('notYet', 'owner@kgf.example')).toBe('invitationNotYet');
  });
});

/* ---------------------------------------------------------------------------------------------- *
 * The create form's two new boxes.
 * ---------------------------------------------------------------------------------------------- */

describe('the contact details the create form now asks for', () => {
  const form = {
    displayName: 'KGF Studio',
    slug: 'kgf-studio',
    adminEmail: 'owner@kgf.example',
  };

  it('accepts a create with neither, because tenancy does and no command adds them later', () => {
    expect(createTenantFormIssues(form)).toEqual([]);
    expect(createTenantFormIssues({ ...form, contactPhone: '', businessAddress: '' })).toEqual([]);
    expect(createTenantFormIssues({ ...form, contactPhone: '   ' })).toEqual([]);
  });

  it('accepts the shapes people actually write a phone number in', () => {
    for (const phone of [
      '+919876543210',
      '+91 98765 43210',
      '044-2345 6789',
      '(044) 2345 6789',
      '+1 555.123.4567',
    ]) {
      expect(`${phone}=${createTenantFormIssues({ ...form, contactPhone: phone }).join(',')}`).toBe(
        `${phone}=`,
      );
    }
  });

  it('refuses what is not a phone number, and names the box rather than the request', () => {
    // Tenancy refuses these too, with a generic invalid-request code — so an operator reading the
    // owner's refusal cannot tell which box was wrong.
    for (const phone of ['12345', '------', 'call the office']) {
      expect(createTenantFormIssues({ ...form, contactPhone: phone })).toEqual(['contactPhone']);
    }
    expect(
      createTenantFormIssues({ ...form, contactPhone: `+${'9'.repeat(CONTACT_PHONE_MAX_LENGTH)}` }),
    ).toEqual(['contactPhone']);
  });

  it('bounds the address to what the owner stores, and puts no grammar on it', () => {
    // An address grammar right for India, the UAE and the UK at once does not exist.
    expect(
      createTenantFormIssues({ ...form, businessAddress: '12 Residency Road\nBengaluru 560025' }),
    ).toEqual([]);
    expect(
      createTenantFormIssues({
        ...form,
        businessAddress: 'x'.repeat(BUSINESS_ADDRESS_MAX_LENGTH + 1),
      }),
    ).toEqual(['businessAddress']);
  });

  it('reports the boxes in the order they are asked for on the form', () => {
    // The first message the operator reads is the first box they can fix.
    expect(
      createTenantFormIssues({
        displayName: '',
        slug: 'kgf-studio',
        adminEmail: 'owner@kgf.example',
        contactPhone: 'nope',
        businessAddress: 'x'.repeat(BUSINESS_ADDRESS_MAX_LENGTH + 1),
      }),
    ).toEqual(['displayName', 'contactPhone', 'businessAddress']);
  });
});
