import {
  RECONCILER_BATCH,
  TenantInvitationReconciler,
} from './tenant-invitation-reconciler.service';
import type { IamInvitationEntity } from '../models/iam-invitation.model';

// Cross-engine review, round 7: "Only `status()` sweeps candidates. Untouched rows receive no
// detection, notification, or repair." Every round since round 5 declared that as one missing
// reconciler covering three debts — an unsent audit event, an unreported orphan candidate, and a
// `revoking` row whose delete never landed — and then closed none of them. This is the reconciler,
// and these are the properties that make it more than a timer. A fourth debt joined them with the
// administrator binding, and it is the one whose clearing event is a DEPLOY rather than a retry.

const TENANT = 'acme-corp';

/**
 * Rows carry an `_id` because the sweep is a keyset scan over it. Sequential and zero-padded so
 * that string comparison orders them the way an ObjectId's byte comparison would, which is what the
 * fake's `$gt` and `sort` below rely on.
 */
let minted = 0;
function row(overrides: Partial<IamInvitationEntity> = {}): IamInvitationEntity & { _id: string } {
  const sentAt = new Date();
  minted += 1;
  return {
    _id: `row-${String(minted).padStart(4, '0')}`,
    tenantId: TENANT,
    email: 'first.admin@acme.example',
    role: 'admin',
    status: 'pending',
    sentAt,
    expiresAt: new Date(sentAt.getTime() + 24 * 3600 * 1000),
    resendCount: 0,
    rev: 0,
    auditPending: null,
    userId: 'kc-user-1',
    linkMailed: true,
    orphanCandidates: [],
    ...overrides,
  };
}

/**
 * The selection is modelled, not stubbed to return everything.
 *
 * `find` here evaluates the reconciler's own `$or` — `auditPending: { $ne: null }`,
 * `status: 'revoking'`, `orphanCandidates.0: { $exists: true }` — against the seeded rows. A fake
 * that handed back every row would make a selection matching NOTHING look identical to one that
 * works, and a reconciler that selects nothing fails silently, which is the worst shape a
 * background job can have.
 *
 * **IT ALSO MODELS `sort` AND THE KEYSET `_id: { $gt }`, WHICH IS WHAT THE STARVATION TEST NEEDS IT
 * TO DO.** MongoDB returns an unsorted `limit(n)` in whatever order it pleases, and a fake that
 * always handed back insertion order would make head-of-line starvation look identical to a fair
 * sweep — the page would happen to advance because the fake was tidy. So the rows come back
 * REVERSED unless the caller asks for a sort: an unsorted page is deliberately in an order the
 * service cannot rely on, which is exactly what the real driver offers.
 */
function fakeInvitations(rows: IamInvitationEntity[]) {
  const held = (row: IamInvitationEntity, path: string) =>
    path
      .split('.')
      .reduce<unknown>(
        (at, step) => (at as Record<string, unknown> | undefined)?.[step],
        row as unknown,
      );
  const matches = (row: IamInvitationEntity, clause: Record<string, unknown>) =>
    Object.entries(clause).every(([key, value]) => {
      const at = held(row, key);
      if (value && typeof value === 'object' && '$exists' in value) {
        return (value as { $exists: boolean }).$exists === (at !== undefined);
      }
      if (value && typeof value === 'object' && '$ne' in value) {
        return at !== (value as { $ne: unknown }).$ne;
      }
      if (value && typeof value === 'object' && '$gt' in value) {
        return String(at) > String((value as { $gt: unknown }).$gt);
      }
      return at === value;
    });
  return {
    find: jest.fn((filter: { $or?: Array<Record<string, unknown>>; _id?: unknown }) => {
      const { $or, ...top } = filter;
      // Reversed rather than merely unsorted: an arbitrary order the fake could not reproduce is a
      // fake that proves nothing, and insertion order would let an unsorted page pass by accident.
      const hit = [...rows]
        .reverse()
        .filter((row) => matches(row, top as Record<string, unknown>))
        .filter((row) => ($or ?? [{}]).some((one) => matches(row, one)));
      const page = (ordered: IamInvitationEntity[]) => ({
        limit: (at: number) => ({ lean: () => ({ exec: async () => ordered.slice(0, at) }) }),
      });
      return {
        ...page(hit),
        sort: (by: Record<string, number>) =>
          page(
            [...hit].sort((left, right) => {
              const [key, direction] = Object.entries(by)[0];
              const at = (row: IamInvitationEntity) =>
                String((row as unknown as Record<string, unknown>)[key]);
              return at(left) < at(right) ? -direction : at(left) > at(right) ? direction : 0;
            }),
          ),
      };
    }),
  };
}

function build(rows: IamInvitationEntity[]) {
  const invitationService = {
    status: jest.fn(async () => ({ success: true as const })),
    revoke: jest.fn(async () => ({ success: true as const })),
  };
  const invitations = fakeInvitations(rows);
  const reconciler = new TenantInvitationReconciler(
    invitations as never,
    invitationService as never,
  );
  return { reconciler, invitationService, invitations };
}

describe('the invitation reconciler converges rows nobody reads again', () => {
  /**
   * THE SELECTION IS THE WHOLE DESIGN, AND THIS TEST USED TO ASSERT THE OPPOSITE OF WHAT IT NOW
   * DOES. Its rationale read: "A healthy `pending` invitation is simply waiting for a human;
   * converging it would put a Keycloak read on every cycle for every tenant and buy nothing." It
   * bought the one thing the whole file exists for. Nothing else in the deployed customer path calls
   * `status`, so nothing ever observed the human accepting, so `adminBindingPending` was never set,
   * so the binding clause never matched — measured live on tenant `manga`, where the administrator
   * had set their password and `iam_principal_bindings` held zero rows. `settled@acme.example` was
   * the row that proved the bug and was named as proof of correctness.
   *
   * `expired` is the control that keeps the new clause honest: it is settled, it is not `pending`,
   * and it must not be swept. Without it, `{ status: 'pending' }` and "any row at all" would look
   * identical here.
   *
   * **THE `viewer` AND UNMAILED ROWS ARE HERE BECAUSE THIS TEST WAS FIXTURE-BLIND WITHOUT THEM.** A
   * review named the mutation: narrow the new clause to `{ status: 'pending', role: 'admin' }`, or to
   * `{ status: 'pending', linkMailed: true }`, and every row minted by the helper still matches — so
   * the suite stayed green while every viewer invitation, and every invitation whose send failed after
   * the row was claimed, was excluded from ever being observed. Both shapes are ordinary: `invite`
   * writes `linkMailed: false` at the claim and only the send flips it, and `ADMIN_BINDING_ROLE_IDS`
   * binds `viewer` to `prod.viewer`. The clause is about whether anybody has LOOKED at a row, which
   * has nothing to do with the role on it or with whether the mail left.
   */
  it('touches rows that owe an audit, a revocation, an orphan report, a binding or an unobserved acceptance', async () => {
    const { reconciler, invitationService } = build([
      // Unaccepted, and nobody has looked. This is the row the reconciler exists to reach.
      row({ email: 'unobserved@acme.example' }),
      // Same debt, a different role. A viewer's acceptance is observed by the same call.
      row({ email: 'viewer.unobserved@acme.example', role: 'viewer' }),
      // Claimed but never mailed — the row `invite` leaves behind when the send fails. Still the only
      // record of a Keycloak account that exists, so it must not fall out of the sweep.
      row({ email: 'unmailed@acme.example', linkMailed: false }),
      row({ email: 'owes-audit@acme.example', auditPending: 'revoked' }),
      row({ email: 'unfinished@acme.example', status: 'revoking' }),
      row({
        email: 'orphaned@acme.example',
        orphanCandidates: [{ attemptId: 'a-1', userId: 'kc-gone', recordedAt: new Date() }],
      }),
      // Accepted, and the human cannot use the product until the binding lands. NOTHING else reads
      // a settled invitation, so without this clause they stay locked out for ever.
      row({
        email: 'unauthorised@acme.example',
        status: 'accepted',
        adminBindingPending: true,
      }),
      // Accepted AND bound. Owed nothing, so it must not be converged on every cycle for ever.
      row({
        email: 'working@acme.example',
        status: 'accepted',
        adminBindingPending: false,
      }),
      // Dead and settled. The link can never be redeemed, so there is no acceptance left to observe.
      row({ email: 'lapsed@acme.example', status: 'expired' }),
    ]);

    await expect(reconciler.reconcileOnce()).resolves.toBe(true);

    const seen = [
      ...invitationService.status.mock.calls,
      ...invitationService.revoke.mock.calls,
    ].map((call) => (call as unknown[])[1]);
    expect(seen).toContain('unobserved@acme.example');
    expect(seen).toContain('viewer.unobserved@acme.example');
    expect(seen).toContain('unmailed@acme.example');
    expect(seen).toContain('unauthorised@acme.example');
    // Neither settled row is touched by either path.
    expect(seen).not.toContain('working@acme.example');
    expect(seen).not.toContain('lapsed@acme.example');
    expect(seen).toHaveLength(7);
  });

  /**
   * **THE LOOP HAD NO ENTRANCE, AND THIS IS THE TEST FOR THE ENTRANCE.** A row that has never been
   * observed carries `status: 'pending'` and `adminBindingPending` unset — the exact shape measured
   * on staging for tenant `manga`, whose administrator had already set their password. `status` is
   * what discovers that, records `accepted`, and converges the binding, all in one call; so the
   * property is that this row reaches `status` from a cold row with no marker on it.
   *
   * Separate from the selection test above because that one asserts a SET and this one asserts the
   * repair of an ALREADY-BROKEN row: it seeds nothing but the broken shape, so it cannot pass by
   * happening to sweep something else in the same page.
   *
   * **IT REPORTS IDLE WHILE DOING THE REPAIR, AND THAT PAIR IS THE ASSERTION.** Round 1 returned
   * `true` here, which pinned the poller to five seconds for the entire 24-hour lifespan of every
   * unredeemed invitation. The row is still converged on this very cycle — `status` was called — so
   * what the `false` costs is one idle interval of latency for somebody who has been locked out for
   * days, and what it buys is that an unredeemed invitation stops being a reason to keep polling.
   */
  it('repairs an administrator whose acceptance nobody ever looked for without holding the poller', async () => {
    const { reconciler, invitationService } = build([
      row({ email: 'locked.out@acme.example', status: 'pending', adminBindingPending: undefined }),
    ]);

    await expect(reconciler.reconcileOnce()).resolves.toBe(false);

    expect(invitationService.status).toHaveBeenCalledWith(TENANT, 'locked.out@acme.example');
    expect(invitationService.revoke).not.toHaveBeenCalled();
  });

  /**
   * **A RETRY DEBT ON A `pending` ROW STILL COUNTS, AND THIS IS THE TEST FOR THE HALF THE REVIEW'S
   * NAMED FIX WOULD HAVE LOST.** The fix as specified was `owed.some((row) => row.status !==
   * 'pending')`, and that reads false for the row below — which is the shape `invite` writes on EVERY
   * new invitation: `status: 'pending'` with `auditPending: 'sent'` until the audit flush lands
   * (`tenant-invitation.service.ts`'s `record`). Trunk polled that retry at five seconds, and slowing
   * it to sixty would have been a regression smuggled in as a cost fix. So the debts are named
   * individually rather than collapsed into the status test.
   *
   * The orphan row is the second such shape and is asserted in the same test on purpose: one `it` per
   * clause would be two tests that redden together, which this programme has ruled is one control
   * wearing two names.
   */
  it('still reports work for a retry debt that sits on a pending row', async () => {
    const { reconciler } = build([
      row({ email: 'fresh.invite@acme.example', status: 'pending', auditPending: 'sent' }),
    ]);
    await expect(reconciler.reconcileOnce()).resolves.toBe(true);

    const orphaned = build([
      row({
        email: 'orphaned@acme.example',
        status: 'pending',
        orphanCandidates: [{ attemptId: 'a-1', userId: 'kc-gone', recordedAt: new Date() }],
      }),
    ]);
    await expect(orphaned.reconciler.reconcileOnce()).resolves.toBe(true);
  });

  /**
   * `revoke` FOR A CLAIMED REVOCATION, `status` FOR EVERYTHING ELSE, and the distinction is not
   * cosmetic. `status` REPORTS an unfinished revocation (`invitation_revocation_incomplete`) and
   * does not enforce it — only `revoke` re-drives the Keycloak delete and settles the row. A
   * reconciler that called `status` on a `revoking` row would log the problem for ever and never
   * fix it, which is the shape of a reconciler that looks like it works.
   */
  it('re-drives the delete for a revoking row rather than only reporting it', async () => {
    const { reconciler, invitationService } = build([
      row({ email: 'unfinished@acme.example', status: 'revoking' }),
    ]);

    await reconciler.reconcileOnce();

    expect(invitationService.revoke).toHaveBeenCalledWith(TENANT, 'unfinished@acme.example');
    expect(invitationService.status).not.toHaveBeenCalled();
  });

  /**
   * An idle cycle must report idle, or the adaptive poller never backs off its interval.
   *
   * The idle row is a WORKING administrator — accepted and bound — because that is now the only
   * shape that owes nothing. It used to be a bare `pending` row, which is what made this suite agree
   * that the defect was the intended behaviour.
   */
  it('reports no work when nothing is owed', async () => {
    const { reconciler, invitationService } = build([
      row({ status: 'accepted', adminBindingPending: false }),
    ]);

    await expect(reconciler.reconcileOnce()).resolves.toBe(false);
    expect(invitationService.status).not.toHaveBeenCalled();
  });

  /**
   * ONE FAILING ROW MUST NOT STOP THE CYCLE. A Keycloak outage on one tenant's invitation would
   * otherwise leave every row behind it unconverged for as long as it lasted — and the row that
   * throws is the row most likely to keep throwing.
   */
  it('converges the rest of the batch when one row throws', async () => {
    const { reconciler, invitationService } = build([
      row({ email: 'broken@acme.example', auditPending: 'sent' }),
      row({ email: 'fine@acme.example', auditPending: 'sent' }),
    ]);
    invitationService.status.mockImplementationOnce(async () => {
      throw new Error('keycloak unreachable');
    });

    await expect(reconciler.reconcileOnce()).resolves.toBe(true);
    expect(invitationService.status).toHaveBeenCalledTimes(2);
  });

  /**
   * A FAILED READ IS IDLE, NOT A CRASH. `startAdaptivePoller` treats a throwing tick as idle and
   * backs off; this returns the same answer for a query that could not be made, so a broken Mongo
   * is backed away from rather than hammered every five seconds. Nothing is lost — the rows still
   * owe what they owed and the next cycle re-reads.
   */
  it('backs off instead of throwing when the query cannot be made', async () => {
    const { reconciler, invitations } = build([]);
    invitations.find.mockImplementationOnce(() => {
      throw new Error('mongo unavailable');
    });

    await expect(reconciler.reconcileOnce()).resolves.toBe(false);
  });

  /**
   * **HEAD-OF-LINE STARVATION, AND IT IS THE NORMAL CASE AT ROLLOUT RATHER THAN AN EDGE CASE.**
   *
   * `upsertBinding` refuses a `roleId` with no `iam_roles` row, and `iam.tenant.bootstrap-roles` is
   * inert until something provides `ENTITLEMENT_SNAPSHOT_READER` — so on every cell today EVERY owed
   * row is unsatisfiable and stays owed for ever. An unsorted `limit(25)` re-reads whichever page
   * the driver felt like handing back, so the twenty-sixth customer's administrator is never
   * converged even after the role appears.
   *
   * The property is not "the page is sorted" — a sorted page that never advances starves in exactly
   * the same way, and oldest-first alone would. It is that **every owed row is visited inside
   * `ceil(owed / RECONCILER_BATCH)` cycles, whatever the rows ahead of it do.** So: seed one page
   * plus one, converge nothing, and assert the extra row is reached.
   */
  it('reaches every owed row even when none of them can ever be satisfied', async () => {
    const owed = Array.from({ length: RECONCILER_BATCH + 1 }, (_, at) =>
      row({ email: `owed-${String(at).padStart(3, '0')}@acme.example`, auditPending: 'sent' }),
    );
    const { reconciler, invitationService } = build(owed);

    // Two cycles is `ceil(26 / 25)`. Nothing is converged away between them — the fake's rows are
    // untouched — so a reconciler that re-read its first page would see the same 25 twice.
    await expect(reconciler.reconcileOnce()).resolves.toBe(true);
    await expect(reconciler.reconcileOnce()).resolves.toBe(true);

    const seen = new Set(invitationService.status.mock.calls.map((call) => (call as unknown[])[1]));
    expect(seen.size).toBe(RECONCILER_BATCH + 1);
    for (const one of owed) expect(seen).toContain(one.email);
  });

  /**
   * THE CURSOR RESETS AT THE END, or the sweep pages off past the last row and reports idle for ever
   * while the head of the queue still owes something. A page shorter than the batch is the end.
   */
  it('returns to the head of the queue after it has swept to the end', async () => {
    const owed = Array.from({ length: RECONCILER_BATCH + 1 }, (_, at) =>
      row({ email: `owed-${String(at).padStart(3, '0')}@acme.example`, auditPending: 'sent' }),
    );
    const { reconciler, invitationService } = build(owed);

    await reconciler.reconcileOnce();
    await reconciler.reconcileOnce();
    invitationService.status.mockClear();
    // Third cycle: the sweep is past the end, so it must start again rather than page off into
    // nothing and report idle.
    await expect(reconciler.reconcileOnce()).resolves.toBe(true);

    expect(invitationService.status).toHaveBeenCalledTimes(RECONCILER_BATCH);
  });

  /**
   * A CYCLE CANNOT OVERLAP ITSELF. The poller is a `setTimeout` chain so it will not re-enter, but
   * `reconcileOnce` is public and the module hook is not the only caller; a second cycle entering
   * while the first is still awaiting Keycloak would double every call it makes.
   */
  it('refuses to start a second cycle while one is running', async () => {
    const { reconciler, invitationService } = build([row({ auditPending: 'sent' })]);
    let release = () => {};
    invitationService.status.mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          release = () => resolve({ success: true as const });
        }) as never,
    );

    const first = reconciler.reconcileOnce();
    await expect(reconciler.reconcileOnce()).resolves.toBe(false);
    release();
    await first;
    expect(invitationService.status).toHaveBeenCalledTimes(1);
  });
});
