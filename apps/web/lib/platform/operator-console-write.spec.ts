import {
  BUSINESS_ADDRESS_MAX_LENGTH,
  CONTACT_PHONE_MAX_LENGTH,
  CONTACT_PHONE_PATTERN,
  PLATFORM_DATA_REGIONS,
  PLATFORM_PLAN_IDS,
  WORKSPACE_ADDRESS_PATTERN,
  MAX_PROGRESS_READ_FAILURES,
  PROVISIONING_STEP_LABEL_KEYS,
  TENANT_LIFECYCLE_STATES,
  createTenantFormIssues,
  isProgressSettled,
  isSetupUnderway,
  nextWriteAttempt,
  ownEntry,
  progressAfterRead,
  platformOperationAcceptedSchema,
  platformOperationSchema,
  platformTenantCreateSchema,
  platformTenantSummarySchema,
  provisioningStateFromOperation,
  toWorkspaceAddress,
  trackedRow,
  writeOutcomeFromResponse,
  type PlatformOperationSummary,
  type TenantProvisioningState,
} from '@/lib/platform/operator-portal';
// `readProgressBatch` moved next door when every `fetch` in this area was collected into one
// client module. Same function, same behaviour — these tests were not adjusted, only re-pointed.
import {
  WRITE_TIMEOUT_MS,
  approveTenant,
  createTenant,
  readProgressBatch,
  runLifecycleAction,
} from '@/lib/platform/operator-client';

const validCreate = () => ({
  slug: 'kgf-studio',
  displayName: 'KGF Studio',
  planId: 'starter',
  adminEmail: 'owner@kgf.example',
  dataRegion: 'asia-south1',
  idempotencyKey: '4f1d6f4c-0d0a-4f7a-8a2f-6f1b3c0f9d21',
  reason: 'phone order',
});

const operation = (
  overrides: Partial<PlatformOperationSummary> = {},
): PlatformOperationSummary => ({
  operationId: 'op-1',
  state: 'RUNNING',
  stepResults: [],
  ...overrides,
});

describe('the plan and region the console offers', () => {
  it('offers exactly the two seeded plans', () => {
    // The deployed catalogue (`deploy/config/environments/veyviz-staging.json`) seeds `starter`
    // and `business` and nothing else. A third entry here would let an operator submit a plan
    // tenancy refuses at the door with a 400 nobody can act on.
    expect([...PLATFORM_PLAN_IDS]).toEqual(['starter', 'business']);
  });

  it('offers only regions the product actually has a cell in', () => {
    expect([...PLATFORM_DATA_REGIONS]).toEqual(['asia-south1']);
  });
});

describe('the workspace address the customer will sign in at', () => {
  it('derives a DNS label from the business name', () => {
    expect(toWorkspaceAddress('KGF Studio')).toBe('kgf-studio');
    expect(toWorkspaceAddress('  Acme & Co.  ')).toBe('acme-co');
    expect(toWorkspaceAddress('Pukalakkatt   Builders')).toBe('pukalakkatt-builders');
  });

  it('never derives something the owner would refuse', () => {
    // `normalizeCreateInput` refuses anything that is not a DNS label, AFTER the idempotency key
    // has been claimed on some paths. A derived default that cannot pass is worse than no default.
    for (const name of [
      'KGF Studio',
      '  Acme & Co.  ',
      '--edges--',
      'a',
      'Ünïcodé Ltd',
      '9 Lives',
    ]) {
      const derived = toWorkspaceAddress(name);
      if (derived) {
        expect(`${name}=>${WORKSPACE_ADDRESS_PATTERN.test(derived)}`).toBe(`${name}=>true`);
      }
    }
  });

  it('gives up rather than inventing a name it cannot derive', () => {
    expect(toWorkspaceAddress('...')).toBe('');
    expect(toWorkspaceAddress('   ')).toBe('');
  });

  it('stays inside the 63-character DNS label ceiling', () => {
    const derived = toWorkspaceAddress('x'.repeat(200));
    expect(derived.length).toBe(63);
    expect(WORKSPACE_ADDRESS_PATTERN.test(derived)).toBe(true);
  });
});

describe('what the operator is told before a request is spent', () => {
  it('accepts a well formed customer', () => {
    expect(
      createTenantFormIssues({
        displayName: 'KGF Studio',
        slug: 'kgf-studio',
        adminEmail: 'owner@kgf.example',
      }),
    ).toEqual([]);
  });

  it('names every field that would be refused, not just the first', () => {
    expect(
      createTenantFormIssues({ displayName: '  ', slug: 'KGF Studio', adminEmail: 'owner' }),
    ).toEqual(['displayName', 'slug', 'adminEmail']);
  });

  it('refuses the reserved platform address, which the owner refuses after claiming the key', () => {
    // `normalizeCreateInput` refuses `platform` — but only after a DRAFT and an operation may
    // already exist on other paths. Refusing it in the browser costs nothing and strands nothing.
    expect(
      createTenantFormIssues({
        displayName: 'Platform',
        slug: 'platform',
        adminEmail: 'owner@kgf.example',
      }),
    ).toEqual(['slug']);
  });

  it('holds the owner bounds, so an over-long value never claims an idempotency key', () => {
    expect(
      createTenantFormIssues({
        displayName: 'x'.repeat(201),
        slug: 'kgf-studio',
        adminEmail: 'owner@kgf.example',
      }),
    ).toEqual(['displayName']);
    expect(
      createTenantFormIssues({
        displayName: 'KGF Studio',
        slug: 'kgf-studio',
        adminEmail: `${'x'.repeat(250)}@kgf.example`,
      }),
    ).toEqual(['adminEmail']);
  });
});

describe('the create request that crosses the BFF', () => {
  it('accepts the fields the merged command declares', () => {
    expect(platformTenantCreateSchema.safeParse(validCreate()).success).toBe(true);
  });

  it('requires the first administrator, because a tenant nobody can sign in to is not a tenant', () => {
    const withoutAdmin: Record<string, unknown> = validCreate();
    delete withoutAdmin.adminEmail;
    expect(platformTenantCreateSchema.safeParse(withoutAdmin).success).toBe(false);
  });

  it('requires a caller-supplied idempotency key', () => {
    const withoutKey: Record<string, unknown> = validCreate();
    delete withoutKey.idempotencyKey;
    expect(platformTenantCreateSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('takes the two contact fields, and takes a create without them', () => {
    // OPTIONAL, and that is the compatibility claim rather than a preference: tenancy has never
    // stored a phone number or a postal address, so every create this console sends today omits
    // both — `validCreate()` has neither and must still parse.
    //
    // MUTATION PROOF: drop `.optional()` from either field and the first assertion goes red.
    expect(platformTenantCreateSchema.safeParse(validCreate()).success).toBe(true);

    const parsed = platformTenantCreateSchema.parse({
      ...validCreate(),
      contactPhone: '  +91 98765 43210  ',
      businessAddress: '  12 MG Road, Bengaluru 560001  ',
    });
    expect(parsed.contactPhone).toBe('+91 98765 43210');
    expect(parsed.businessAddress).toBe('12 MG Road, Bengaluru 560001');

    // The owner's bounds, refused here where it costs nothing. The GRAMMAR is deliberately not
    // restated in this schema — `CONTACT_PHONE_PATTERN` is the form's check and tenancy's is the
    // authority, and a bracketed number an operator really types must not be refused on the wire.
    //
    // MUTATION PROOF: raise either `.max()` and the two refusals go red.
    expect(
      platformTenantCreateSchema.safeParse({
        ...validCreate(),
        contactPhone: `+${'1'.repeat(32)}`,
      }).success,
    ).toBe(false);
    expect(
      platformTenantCreateSchema.safeParse({
        ...validCreate(),
        businessAddress: 'a'.repeat(501),
      }).success,
    ).toBe(false);
    expect(
      platformTenantCreateSchema.safeParse({
        ...validCreate(),
        contactPhone: '(044) 2345 6789',
      }).success,
    ).toBe(true);
  });

  it('publishes the phone grammar the create form must refuse against', () => {
    // Exported because the form lives in `create-tenant-dialog.tsx`, which this lane does not own.
    // Without a shared constant that lane invents a second grammar, and the one it would refuse is
    // a real number an operator typed. Restated from `services/tenancy`'s
    // `TENANT_CONTACT_PHONE_PATTERN`; if the two disagree, tenancy wins and this is the bug.
    //
    // MUTATION PROOF: tighten `CONTACT_PHONE_PATTERN` to E.164 (`/^\+[1-9][0-9]{7,14}$/`) and the
    // last four accepted spellings go red.
    for (const accepted of [
      '+919876543210',
      '+91 98765 43210',
      '044-2345 6789',
      '(044) 2345 6789',
      '+1 555.123.4567',
    ]) {
      expect(`${accepted}=${CONTACT_PHONE_PATTERN.test(accepted)}`).toBe(`${accepted}=true`);
    }
    for (const refused of ['call the office', '12345', '------', '']) {
      expect(`${refused}=${CONTACT_PHONE_PATTERN.test(refused)}`).toBe(`${refused}=false`);
    }
    expect(CONTACT_PHONE_MAX_LENGTH).toBe(32);
    expect(BUSINESS_ADDRESS_MAX_LENGTH).toBe(500);
  });

  it('refuses a body that names the acting operator or the platform scope', () => {
    // `.strict()`, matching the gateway's own schema: a caller that believed it set the creating
    // operator and was quietly overridden is the defect class this repo keeps paying for.
    for (const smuggled of [
      { actorId: 'operator-7' },
      { tenantId: 'platform' },
      { role: 'admin' },
    ]) {
      const parsed = platformTenantCreateSchema.safeParse({ ...validCreate(), ...smuggled });
      expect(`${Object.keys(smuggled)[0]}=${parsed.success}`).toBe(
        `${Object.keys(smuggled)[0]}=false`,
      );
    }
  });

  it('leaves the plan and region grammar to the owner, and only bounds them', () => {
    // Deliberately NOT an enum here. The catalogue is deployment data; a cell that seeds a third
    // plan must not be refused by a web bundle that shipped before it. The dialog offers the two
    // it knows; tenancy answers 400 for anything it does not have.
    const parsed = platformTenantCreateSchema.safeParse({
      ...validCreate(),
      planId: 'enterprise',
      dataRegion: 'europe-west1',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('what the console does with a write answer', () => {
  const accepted = { tenantId: 'tnt-1', operationId: 'op-1', state: 'PENDING' };
  const opts = { okStatus: 202, schema: platformOperationAcceptedSchema };

  it('takes a 202 that matches the contract as accepted', () => {
    expect(writeOutcomeFromResponse(202, accepted, opts)).toEqual({
      status: 'accepted',
      data: accepted,
    });
  });

  it('refuses to read a different success status as the answer it asked for', () => {
    // A create that answered 200 did not accept an operation, and an approve that answered 202
    // has not approved anything. Both used to be `ok`.
    expect(writeOutcomeFromResponse(200, accepted, opts).status).toBe('unavailable');
    expect(
      writeOutcomeFromResponse(202, accepted, {
        okStatus: 200,
        schema: platformTenantSummarySchema,
      }).status,
    ).toBe('unavailable');
  });

  it('never turns a body it cannot read into a success', () => {
    for (const body of [null, {}, { operationId: 'op-1' }, 'not json', []]) {
      expect(`${JSON.stringify(body)}=${writeOutcomeFromResponse(202, body, opts).status}`).toBe(
        `${JSON.stringify(body)}=unavailable`,
      );
    }
  });

  it('hides the whole area from a customer-realm session', () => {
    expect(writeOutcomeFromResponse(404, { title: 'Not Found' }, opts)).toEqual({
      status: 'hidden',
    });
  });

  it('tells an operator who lacks the permission that they were refused', () => {
    expect(writeOutcomeFromResponse(403, {}, opts)).toEqual({ status: 'refused' });
    expect(writeOutcomeFromResponse(401, {}, opts)).toEqual({ status: 'refused' });
  });

  it('separates "correct your request" from "that name is already taken"', () => {
    expect(
      writeOutcomeFromResponse(
        400,
        { detail: "plan 'gold' is not defined in this deployment's plan catalogue" },
        opts,
      ),
    ).toEqual({
      status: 'rejected',
      detail: "plan 'gold' is not defined in this deployment's plan catalogue",
    });
    expect(writeOutcomeFromResponse(409, { detail: 'slug kgf-studio is taken' }, opts)).toEqual({
      status: 'conflict',
      detail: 'slug kgf-studio is taken',
    });
  });

  it('carries no detail when the owner sent none', () => {
    expect(writeOutcomeFromResponse(400, {}, opts)).toEqual({ status: 'rejected' });
    expect(writeOutcomeFromResponse(409, { detail: '   ' }, opts)).toEqual({ status: 'conflict' });
  });

  it('never relays a 5xx detail, which is scrubbed prose about our own internals', () => {
    for (const status of [500, 502, 503, 504]) {
      expect(
        `${status}:${JSON.stringify(writeOutcomeFromResponse(status, { detail: 'ECONNREFUSED mongo:27017' }, opts))}`,
      ).toBe(`${status}:${JSON.stringify({ status: 'unavailable' })}`);
    }
  });

  it('bounds a relayed detail rather than painting an unbounded upstream string', () => {
    const outcome = writeOutcomeFromResponse(400, { detail: 'x'.repeat(5000) }, opts);
    expect(outcome.status).toBe('rejected');
    expect(outcome.status === 'rejected' && (outcome.detail?.length ?? 0) <= 400).toBe(true);
  });
});

describe('the step an operator is shown', () => {
  it('has a sentence for every step the create saga runs, in its order, first', () => {
    /**
     * `TENANT_CREATE_STEPS` in `services/tenancy/src/tenant-operation.engine.ts`, in its order.
     * `apps/web` cannot import a service, so this is the restatement.
     *
     * A PREFIX RATHER THAN THE WHOLE MAP, and the change is the point. This used to be exact
     * equality, which meant the map could only ever hold the create saga — and suspend, reactivate,
     * delete and the deep purge have all been driveable for as long as their buttons have existed,
     * so every row of a suspended customer's timeline read "a step this screen has no name for".
     * The map now covers all five tables; this asserts the create half is present and in order, and
     * `operator-worklist.spec.ts` reads all five tables out of the owner's own source, which is a
     * stronger check than a restatement.
     */
    expect([...PROVISIONING_STEP_LABEL_KEYS.keys()].slice(0, 9)).toEqual([
      'validate-intent',
      'await-approval',
      'reserve-placement',
      'provision-identity',
      'bootstrap-iam-roles',
      'dispatch-invitation',
      'project-catalog',
      'verify',
      'activate',
    ]);
  });

  it('has no sentence for a step it has never heard of', () => {
    // The screen must fall back to translated words. `undefined` here is what routes it there.
    //
    // `toString` and `constructor` are in this list because the step arrives from upstream and a
    // plain object would answer both off `Object.prototype` — a truthy "key" that is a function,
    // handed to a translate call. That is why this map is a `Map`.
    for (const unknown of ['await-payment', 'BOOTSTRAP-IAM-ROLES', '', 'toString', 'constructor']) {
      expect(`${unknown}=${PROVISIONING_STEP_LABEL_KEYS.get(unknown) ?? 'none'}`).toBe(
        `${unknown}=none`,
      );
    }
  });
});

describe('a poll that gives up rather than asking a dead BFF for ever', () => {
  it('counts a failed read instead of forgetting it', () => {
    expect(progressAfterRead(undefined, null)).toEqual({ status: 'unreadable', failures: 1 });
    expect(progressAfterRead({ status: 'unreadable', failures: 1 }, null)).toEqual({
      status: 'unreadable',
      failures: 2,
    });
  });

  it('stops asking after the ceiling, so a tab left open stops making load', () => {
    let tracked = progressAfterRead(undefined, null);
    for (let attempt = 1; attempt < MAX_PROGRESS_READ_FAILURES; attempt += 1) {
      // Still being polled: one bad read is a blip, and the operator does not want a button for it.
      expect(`after ${attempt}: settled=${isProgressSettled(tracked)}`).toBe(
        `after ${attempt}: settled=false`,
      );
      tracked = progressAfterRead(tracked, null);
    }
    expect(`after ${MAX_PROGRESS_READ_FAILURES}: settled=${isProgressSettled(tracked)}`).toBe(
      `after ${MAX_PROGRESS_READ_FAILURES}: settled=true`,
    );
  });

  it('follows the customer again the moment one read succeeds', () => {
    // The count resets, so an operation that was briefly unreachable resumes with no operator
    // action. Otherwise a single BFF restart would strand every row this console was following.
    const recovered = progressAfterRead(
      { status: 'unreadable', failures: 2 },
      {
        status: 'inFlight',
        step: 'reserve-placement',
      },
    );
    expect(recovered).toEqual({ status: 'inFlight', step: 'reserve-placement' });
    expect(isProgressSettled(recovered)).toBe(false);
    expect(progressAfterRead(recovered, null)).toEqual({ status: 'unreadable', failures: 1 });
  });

  it('keeps polling a live operation and stops on a settled one', () => {
    for (const live of [
      { status: 'inFlight' },
      { status: 'waitingApproval' },
      { status: 'waitingOperator' },
      { status: 'unknown' },
    ] as const) {
      // `waitingOperator` is polled ON PURPOSE: the engine re-drives a parked operation every 30s,
      // so a screen that stopped would show "waiting" for ever after the blocker was deployed.
      expect(`${live.status}=${isProgressSettled(live)}`).toBe(`${live.status}=false`);
    }
    for (const done of [{ status: 'done' }, { status: 'failed' }] as const) {
      expect(`${done.status}=${isProgressSettled(done)}`).toBe(`${done.status}=true`);
    }
    expect(isProgressSettled(undefined)).toBe(false);
  });
});

describe('what this console knows about one customer', () => {
  it('separates "not followed" from "followed, and the first read has not come back"', () => {
    // Collapsing the two told an operator, about the customer they had created seconds earlier on
    // this very screen, that only customers created in this session are followed.
    expect(trackedRow('tenant-1', {}, {})).toEqual({ status: 'untracked' });
    expect(trackedRow('tenant-1', { 'tenant-1': 'op-1' }, {})).toEqual({
      status: 'pending',
      operationId: 'op-1',
    });
    expect(
      trackedRow('tenant-1', { 'tenant-1': 'op-1' }, { 'tenant-1': { status: 'done' } }),
    ).toEqual({ status: 'read', operationId: 'op-1', progress: { status: 'done' } });
  });

  it('never lets a tenant id borrowed from Object.prototype read as a finished setup', () => {
    // A tenant id is any bounded non-blank string, so `toString` is a legal one. Read with
    // `record[id]`, both maps hand back a truthy FUNCTION: the row renders "Setup finished" and the
    // retry issues an operation read against `function toString() { [native code] }`.
    for (const inherited of ['toString', 'constructor', 'valueOf', 'hasOwnProperty']) {
      expect(`${inherited}=${JSON.stringify(trackedRow(inherited, {}, {}))}`).toBe(
        `${inherited}={"status":"untracked"}`,
      );
      expect(`${inherited} own=${String(ownEntry({} as Record<string, string>, inherited))}`).toBe(
        `${inherited} own=undefined`,
      );
    }
    // And a real entry under one of those names is still read, so the guard is not a denylist.
    expect(trackedRow('toString', { toString: 'op-9' }, {})).toEqual({
      status: 'pending',
      operationId: 'op-9',
    });
  });
});

describe('one batch of progress reads at a time', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const okBody = (state = 'RUNNING') =>
    new Response(JSON.stringify({ operationId: 'op-1', state, stepResults: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });

  const collect = () => {
    const applied: Array<[string, string]> = [];
    return {
      applied,
      apply: (tenantId: string, read: TenantProvisioningState | null) =>
        applied.push([tenantId, read ? read.status : 'null']),
    };
  };

  it('refuses to start a second batch while one is still out', async () => {
    // THE DEFECT THIS CLOSES: the gate lived inside the poll's own callback, so the first read, the
    // refresh after an approval and every "Check again" click walked straight past it. A worried
    // operator pressing the button was the console amplifying the outage it was reporting.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const urls: string[] = [];
    global.fetch = jest.fn(async (url: unknown) => {
      urls.push(String(url));
      await held;
      return okBody();
    }) as unknown as typeof fetch;

    const inFlight = { current: false };
    const first = collect();
    const second = collect();

    // NOT awaited before the count is read, deliberately. Awaiting a call the gate is supposed to
    // drop makes a missing gate hang instead of fail, and "Exceeded timeout of 5000 ms" is not this
    // test's finding. The `fetch` stub records its url synchronously, so the count is already true.
    const running = readProgressBatch([['tenant-1', 'op-1']], inFlight, first.apply);
    const overlapping = readProgressBatch([['tenant-2', 'op-2']], inFlight, second.apply);

    expect(`requests while one batch is out=${urls.length}`).toBe(
      'requests while one batch is out=1',
    );
    expect(second.applied).toEqual([]);

    release();
    await Promise.all([running, overlapping]);

    expect(inFlight.current).toBe(false);
    expect(first.applied).toEqual([['tenant-1', 'inFlight']]);
  });

  it('lets the next batch start once the one before it has finished', async () => {
    global.fetch = jest.fn(async () => okBody('SUCCEEDED')) as unknown as typeof fetch;
    const inFlight = { current: false };
    const reads = collect();

    await readProgressBatch([['tenant-1', 'op-1']], inFlight, reads.apply);
    await readProgressBatch([['tenant-2', 'op-2']], inFlight, reads.apply);

    expect(reads.applied).toEqual([
      ['tenant-1', 'done'],
      ['tenant-2', 'done'],
    ]);
  });

  it('gives up on a read that never answers, so one hung request cannot freeze every row', async () => {
    // Without the deadline a hung read never fails, so it never counts towards the ceiling, never
    // reaches "Check again", and holds the gate above shut for as long as the tab is open.
    const signals: Array<AbortSignal | undefined> = [];
    global.fetch = jest.fn(
      (_url: unknown, init: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signals.push(init.signal);
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    ) as unknown as typeof fetch;

    const inFlight = { current: false };
    const reads = collect();
    // Raced rather than awaited, so a read with no deadline says so instead of dying on jest's
    // own timeout — "Exceeded timeout of 5000 ms" names the harness, not the defect.
    const settled = await Promise.race([
      readProgressBatch([['tenant-1', 'op-1']], inFlight, reads.apply, 5).then(
        () => 'the read settled',
      ),
      new Promise((resolve) => setTimeout(() => resolve('the read never settled'), 250)),
    ]);

    expect(settled).toBe('the read settled');
    expect(reads.applied).toEqual([['tenant-1', 'null']]);
    expect(`aborted=${signals[0]?.aborted}`).toBe('aborted=true');
    expect(inFlight.current).toBe(false);
  });

  it('reads an answer it cannot use as a FAILED read, never as a finished setup', async () => {
    const answers: Array<[string, Response | Error]> = [
      ['network error', new Error('ECONNREFUSED')],
      ['bff 502', new Response(JSON.stringify({ error: 'no' }), { status: 502 })],
      ['unparseable body', new Response('not json', { status: 200 })],
      [
        'no step timeline',
        new Response(JSON.stringify({ operationId: 'op-1', state: 'RUNNING' }), { status: 200 }),
      ],
    ];

    for (const [label, answer] of answers) {
      global.fetch = jest.fn(() =>
        answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer),
      ) as unknown as typeof fetch;

      const reads = collect();
      await readProgressBatch([['tenant-1', 'op-1']], { current: false }, reads.apply);

      expect(`${label}=${JSON.stringify(reads.applied)}`).toBe(`${label}=[["tenant-1","null"]]`);
    }
  });

  it('asks for nothing when there is nothing to ask about', async () => {
    global.fetch = jest.fn(async () => okBody()) as unknown as typeof fetch;
    const inFlight = { current: false };

    await readProgressBatch([], inFlight, () => undefined);

    expect(global.fetch).not.toHaveBeenCalled();
    expect(inFlight.current).toBe(false);
  });
});

describe('the rows where a badge on its own is not an answer', () => {
  it('names every state a park can hide inside', () => {
    // `park()` updates the OPERATION record and leaves `lifecycleState` alone, so a customer stuck
    // on a missing deployment setting still reads PROVISIONING. On these rows the console must say
    // that it cannot read the progress rather than let the badge imply healthy work.
    expect(TENANT_LIFECYCLE_STATES.filter(isSetupUnderway)).toEqual([
      'VALIDATING',
      'PROVISIONING',
      'VERIFYING',
      'SUSPENDING',
      'REACTIVATING',
      'MIGRATING',
    ]);
  });

  it('leaves alone the rows that already say what they are waiting for', () => {
    // PENDING_APPROVAL names its own blocker and carries the button that clears it; a settled
    // tenant has no setup to be silent about. A notice on these is noise, and noise is how an
    // operator learns to skip the column.
    for (const state of ['DRAFT', 'PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'DELETED']) {
      expect(`${state}=${isSetupUnderway(state)}`).toBe(`${state}=false`);
    }
  });
});

describe('what the console does with the request after the answer', () => {
  it('keeps the SAME request when the outcome is unknown, so a retry cannot double-create', () => {
    // `services/tenancy` persists the aggregate and claims the key before it replies. An answer
    // this console could not classify is therefore not "nothing happened": minting a new key and
    // resending would be a second customer at a second workspace address.
    expect(nextWriteAttempt('unavailable')).toBe('sameRequest');
  });

  it('starts a NEW request after the owner has looked and refused', () => {
    // A 400 or a 409 has already spent the caller's key. Keeping it would refuse the corrected
    // request as an idempotency-fingerprint conflict — the console refusing the operator for doing
    // exactly what the console just told them to do.
    expect(nextWriteAttempt('rejected')).toBe('newRequest');
    expect(nextWriteAttempt('conflict')).toBe('newRequest');
  });

  it('starts a new request when the console was refused or hidden from', () => {
    // Neither reached tenancy, so neither spent a key and neither leaves anything to retry
    // unchanged.
    expect(nextWriteAttempt('refused')).toBe('newRequest');
    expect(nextWriteAttempt('hidden')).toBe('newRequest');
  });

  it('answers for every status a write can produce, so a new one cannot fall through silently', () => {
    for (const status of [
      'accepted',
      'hidden',
      'refused',
      'rejected',
      'conflict',
      'unavailable',
    ] as const) {
      expect(`${status}=${['sameRequest', 'newRequest'].includes(nextWriteAttempt(status))}`).toBe(
        `${status}=true`,
      );
    }
  });
});

describe('a parked tenant is a state, never a spinner', () => {
  it('knows nothing about a tenant whose operation it cannot see', () => {
    expect(provisioningStateFromOperation(undefined)).toEqual({ status: 'unknown' });
  });

  it('reads a live attempt as in flight, and names the step', () => {
    expect(
      provisioningStateFromOperation(
        operation({ state: 'RUNNING', currentStep: 'bootstrap-iam-roles' }),
      ),
    ).toEqual({ status: 'inFlight', step: 'bootstrap-iam-roles' });
    expect(provisioningStateFromOperation(operation({ state: 'PENDING' }))).toEqual({
      status: 'inFlight',
    });
  });

  it('separates waiting for an operator to APPROVE from waiting on this deployment', () => {
    expect(provisioningStateFromOperation(operation({ state: 'WAITING_APPROVAL' }))).toEqual({
      status: 'waitingApproval',
    });
  });

  it('reads a configuration park as its own state and carries the reason', () => {
    // `park()` unsets `failureCode`/`failureDetailSafe` and leaves the blocker on the step result,
    // so reading only the failure fields would show a parked tenant as a nameless spinner.
    expect(
      provisioningStateFromOperation(
        operation({
          state: 'WAITING_CONFIGURATION',
          currentStep: 'reserve-placement',
          stepResults: [
            { step: 'validate-intent', state: 'SUCCEEDED' },
            {
              step: 'reserve-placement',
              state: 'RUNNING',
              detailSafe: 'this deployment has no cell identifier configured',
            },
          ],
        }),
      ),
    ).toEqual({
      status: 'waitingOperator',
      // THE STEP IS CARRIED, and it is load-bearing rather than extra detail: the owner accepts a
      // verification only for an operation parked at `verify` and refuses one parked anywhere else, so a
      // console that knew only "parked" would have to offer that acceptance on every park and let most of
      // them be refused. This park is at `reserve-placement`, which is one the acceptance must NOT be
      // offered for — see `tenantActionsOffered`.
      step: 'reserve-placement',
      detail: 'this deployment has no cell identifier configured',
    });
  });

  it('still reports the park when no step said why', () => {
    expect(provisioningStateFromOperation(operation({ state: 'WAITING_CONFIGURATION' }))).toEqual({
      status: 'waitingOperator',
    });
  });

  it('prefers the failure detail on a real failure', () => {
    expect(
      provisioningStateFromOperation(
        operation({
          state: 'FAILED',
          failureDetailSafe: 'the realm could not be created',
          stepResults: [{ step: 'provision-identity', state: 'FAILED', detailSafe: 'older note' }],
        }),
      ),
    ).toEqual({ status: 'failed', detail: 'the realm could not be created' });
  });

  it('reads a finished operation as done', () => {
    expect(provisioningStateFromOperation(operation({ state: 'SUCCEEDED' }))).toEqual({
      status: 'done',
    });
  });

  it('does not guess at an operation state it has never seen', () => {
    expect(provisioningStateFromOperation(operation({ state: 'COMPENSATING' }))).toEqual({
      status: 'unknown',
    });
  });
});

describe('the operation payload that reaches the browser', () => {
  it('keeps the operator-safe timeline', () => {
    const parsed = platformOperationSchema.safeParse({
      operationId: 'op-1',
      state: 'WAITING_CONFIGURATION',
      currentStep: 'reserve-placement',
      stepResults: [{ step: 'reserve-placement', state: 'RUNNING', detailSafe: 'no cell id' }],
    });
    expect(parsed.success).toBe(true);
  });

  it('drops everything the operator console has no business relaying', () => {
    const parsed = platformOperationSchema.safeParse({
      operationId: 'op-1',
      state: 'RUNNING',
      stepResults: [
        {
          step: 'dispatch-invitation',
          state: 'RUNNING',
          detailSafe: 'queued',
          evidenceRefs: ['gs://bucket/secret-object'],
        },
      ],
      actorId: 'operator-7',
      idempotencyKey: 'key-1',
      traceId: 'trace-1',
      evidenceRefs: ['gs://bucket/secret-object'],
    });

    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.success && parsed.data)).not.toContain('operator-7');
    expect(JSON.stringify(parsed.success && parsed.data)).not.toContain('gs://bucket');
    expect(JSON.stringify(parsed.success && parsed.data)).not.toContain('trace-1');
  });

  it('refuses an operation with no timeline at all, which is a failed read', () => {
    expect(
      platformOperationSchema.safeParse({ operationId: 'op-1', state: 'RUNNING' }).success,
    ).toBe(false);
  });
});

describe('a write that never answers', () => {
  /**
   * EVERY WRITE CARRIES A DEADLINE, and it is the unknown-outcome protection that depends on it.
   *
   * The dialogs' whole safety story is one branch: the request rejected, so the outcome is stated
   * as UNKNOWN, the reason is locked, the idempotency key is kept, and the operator is told that
   * pressing again sends the SAME request. That branch is only reachable from a `fetch` that
   * REJECTS — and a connection left open and silent never does. Without a deadline the dialog sat
   * on "Suspending…" for as long as the tab was open, with its submit disabled and nothing on
   * screen saying anything was wrong, and the operator's only way out was to close it.
   *
   * The rule was already written next door for the progress read and simply not applied here.
   */
  const deadlineOf = async (send: () => Promise<unknown>): Promise<AbortSignal | undefined> => {
    let captured: AbortSignal | undefined;
    global.fetch = jest.fn((_url: unknown, init: { signal?: AbortSignal }) => {
      captured = init.signal;
      return Promise.resolve(new Response(JSON.stringify({ error: 'no' }), { status: 502 }));
    }) as unknown as typeof fetch;
    await send();
    return captured;
  };

  it('is a number of seconds rather than for ever', () => {
    expect(Number.isFinite(WRITE_TIMEOUT_MS)).toBe(true);
    expect(WRITE_TIMEOUT_MS).toBeGreaterThan(0);
  });

  it.each([
    ['create', () => createTenant(validCreate())],
    ['approve', () => approveTenant('9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70')],
    [
      'suspend',
      () =>
        runLifecycleAction('suspend', '9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70', {
          reason: 'unpaid',
          idempotencyKey: 'k-1',
        }),
    ],
    [
      'reactivate',
      () =>
        runLifecycleAction('reactivate', '9f1c2b3a-4d5e-4f60-8a71-2b3c4d5e6f70', {
          reason: 'paid',
          idempotencyKey: 'k-2',
        }),
    ],
  ])('gives %s a deadline, so a hung request becomes an unknown outcome', async (_name, send) => {
    const signal = await deadlineOf(send);
    expect(`${_name} has a deadline=${signal instanceof AbortSignal}`).toBe(
      `${_name} has a deadline=true`,
    );
    // Not already spent: a signal handed over aborted would fail every write immediately.
    expect(`${_name} already aborted=${signal?.aborted}`).toBe(`${_name} already aborted=false`);
  });
});
