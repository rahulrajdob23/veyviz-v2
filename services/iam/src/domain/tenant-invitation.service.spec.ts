import {
  INVITATION_LIST_MAX_ROWS,
  INVITATION_MAX_LIFESPAN_SECONDS,
  INVITATION_MAX_ORPHAN_CANDIDATES,
  INVITATION_MAX_RESENDS,
  INVITATION_REASONS,
  ORPHAN_CANDIDATE_GRACE_MS,
  TenantInvitationService,
} from './tenant-invitation.service';
import { randomUUID } from 'node:crypto';
import type { IamInvitationEntity } from '../models/iam-invitation.model';

// Pack 04 WI-2/WI-3. Every security-relevant property below is pinned by a test that has been
// observed going red on a mutation of the production line, not merely observed passing.

const TENANT = 'acme-corp';
const EMAIL = 'first.admin@acme.example';
const USER_ID = 'kc-user-1';

/**
 * The one collection this service touches, in memory.
 *
 * IT CLONES ON READ AND ON WRITE, deliberately. The recorded harness trap in this programme is a
 * fake that handed out references to its stored documents, so a later write retroactively changed
 * an object an earlier reader was still holding and a concurrency proof passed by pointer aliasing
 * rather than by the mechanism it claimed. Nothing here can alias.
 *
 * IT ALSO HONOURS `$setOnInsert` AND `upsertedCount`, because the create path now depends on the
 * difference between "I inserted this row" and "somebody else had already inserted it" — a fake
 * that reported the insert either way would make the create-race guard untestable and green.
 *
 * AND IT HONOURS `$addToSet` / `$pull`, because the orphan-candidate list is the durable half of
 * the round-6 answer to a binding that commits after both counts. A fake that treated them as
 * `$set` would let a second recycle silently forget the first recycle's unresolved orphan and the
 * accumulation property would be green by accident.
 *
 * **AND ITS `$pull` IS A REAL ELEMENT QUERY, NOT A LIST MEMBERSHIP TEST, WHICH IS WHAT ROUND 7
 * NEEDED IT TO BE.** The round-6 fake understood one shape, `{ $in: [...] }` over an array of
 * strings, so it could not have expressed — let alone caught — the finding that a pull naming only
 * the UUID removes another generation's entry for the same UUID. Candidates are now
 * `(userId, recordedAt)` documents and the pull is a per-field condition over them, so the fence
 * this round adds is exercised by the same mechanism MongoDB would use: `$pull` applies its
 * condition as if each array element were a document (`$in` and `$lte` on the two fields), and an
 * element that does not satisfy every named condition SURVIVES.
 *
 * WHAT IT DOES NOT MODEL: the unique index on `(tenantId, email)`. Every write below goes through
 * `updateOne(..., {upsert:true})` on exactly that key, so a duplicate is not reachable from this
 * service — but a test that depended on the index rejecting one would be testing the fake.
 */
function fakeInvitationModel(seed: IamInvitationEntity[] = []) {
  const rows = seed.map((row) => ({ ...row }));
  /**
   * A top-level equality filter, plus the two operator forms this service uses.
   *
   * **THE DOTTED `$exists` FORM IS THE ROUND-8 BOUND AND IT HAD TO BE MODELLED, NOT ASSUMED.**
   * `orphanCandidates.<N>: { $exists: false }` is how MongoDB expresses "this array is shorter
   * than N+1" in a plain query, and it is what makes the size test and the `$push` ONE operation
   * instead of a read followed by an unconditional write. A fake that ignored the key would match
   * every row and report the atomic bound as working while the service pushed past it — the exact
   * class of kind-double failure this harness's header exists to prevent.
   */
  const matches = (row: IamInvitationEntity, filter: Record<string, unknown>) =>
    Object.entries(filter).every(([key, value]) => {
      const held = key.includes('.')
        ? key
            .split('.')
            .reduce<unknown>(
              (at, step) => (at as Record<string, unknown> | undefined)?.[step],
              row as unknown,
            )
        : (row as unknown as Record<string, unknown>)[key];
      if (value && typeof value === 'object' && '$exists' in value) {
        return (value as { $exists: boolean }).$exists === (held !== undefined);
      }
      if (value && typeof value === 'object' && '$ne' in value) {
        return held !== (value as { $ne: unknown }).$ne;
      }
      return held === value;
    });

  /** One field condition of a `$pull` element query: a literal, `{ $in: [...] }` or `{ $lte: v }`. */
  const fieldMatches = (held: unknown, condition: unknown): boolean => {
    const value = held instanceof Date ? held.getTime() : held;
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      const operators = condition as { $in?: unknown[]; $lte?: unknown };
      if (operators.$in !== undefined && !operators.$in.some((one) => fieldMatches(held, one))) {
        return false;
      }
      if (operators.$lte !== undefined) {
        const bound = operators.$lte instanceof Date ? operators.$lte.getTime() : operators.$lte;
        if (!(typeof value === 'number' && typeof bound === 'number' && value <= bound)) {
          return false;
        }
      }
      return true;
    }
    return value === (condition instanceof Date ? condition.getTime() : condition);
  };

  const elementMatches = (element: unknown, query: Record<string, unknown>) =>
    Object.entries(query).every(([field, condition]) =>
      fieldMatches((element as Record<string, unknown>)?.[field], condition),
    );

  const applyArrayOps = (
    row: IamInvitationEntity,
    update: {
      $push?: Record<string, unknown>;
      $addToSet?: Record<string, unknown>;
      $pull?: Record<string, Record<string, unknown>>;
      $pop?: Record<string, number>;
    },
  ) => {
    const target = row as unknown as Record<string, unknown[] | undefined>;
    for (const [key, value] of Object.entries(update.$push ?? {})) {
      target[key] = [...(target[key] ?? []), value];
    }
    // Kept beside `$push` rather than deleted, and it is the reason `$push` is what the service
    // uses: `$addToSet` collapses byte-identical entries, and two callers recording the same
    // destroyed UUID inside one millisecond produce exactly that. Modelled here so a future change
    // back to `$addToSet` runs against the real semantics rather than against a forgiving fake.
    for (const [key, value] of Object.entries(update.$addToSet ?? {})) {
      const held = target[key] ?? [];
      const already = held.some((one) => JSON.stringify(one) === JSON.stringify(value));
      target[key] = already ? [...held] : [...held, value];
    }
    for (const [key, query] of Object.entries(update.$pull ?? {})) {
      target[key] = (target[key] ?? []).filter((held) => !elementMatches(held, query));
    }
    // `-1` removes the FIRST element, `1` the last. Only `-1` is used — the oldest unreported
    // candidate is the one dropped to keep onboarding unblocked — and modelling only what the
    // service issues keeps the fake from claiming semantics nobody has checked.
    for (const [key, at] of Object.entries(update.$pop ?? {})) {
      const held = target[key] ?? [];
      target[key] = at === -1 ? held.slice(1) : held.slice(0, -1);
    }
  };

  return {
    rows,
    findOne(filter: Record<string, unknown>) {
      const hit = rows.find((row) => matches(row, filter));
      // Cloned one level deeper than the rest of the row so an array handed to a reader cannot be
      // mutated under it by a later `$addToSet` — the same aliasing trap this fake exists to avoid.
      const value = hit
        ? {
            ...hit,
            orphanCandidates: (hit.orphanCandidates ?? []).map((candidate) => ({ ...candidate })),
          }
        : null;
      return { lean: () => ({ exec: async () => value }) };
    },
    /**
     * The reconciler's selection, run against the same rows every other test uses.
     *
     * Modelled rather than stubbed to return everything, because "which rows are owed something"
     * IS the reconciler's whole design: a stub that handed back every row would make a selection
     * that matches nothing look identical to one that works, and the failure mode of a reconciler
     * that selects nothing is silence.
     */
    /**
     * **IT USED TO IGNORE A PLAIN FILTER, AND THAT MADE A CROSS-REALM LEAK GREEN.** The body read
     * `(filter.$or ?? [{}])`, so a query with no `$or` — which is every plain equality filter,
     * including `{ tenantId }` — fell through to `[{}]` and matched EVERY row in the fake. The
     * reconciler was the only caller and it always passes `$or`, so nothing noticed; the moment
     * `list` asked for one realm's rows, a test asserting it answered only that realm's would have
     * passed against a service that returned a customer's invitations to a staff console.
     *
     * Caught by writing that assertion, not by review. Both shapes are honoured now: the `$or`
     * branch is the reconciler's selection, the rest is a top-level `AND` of equality conditions,
     * which is what MongoDB does with the remaining keys.
     */
    find(filter: { $or?: Array<Record<string, unknown>> } & Record<string, unknown>) {
      const { $or, ...plain } = filter;
      const hit = rows.filter(
        (row) => matches(row, plain) && ($or ?? [{}]).some((one) => matches(row, one)),
      );
      const cloned = hit.map((row) => ({
        ...row,
        orphanCandidates: (row.orphanCandidates ?? []).map((candidate) => ({ ...candidate })),
      }));
      return {
        limit: (at: number) => ({ lean: () => ({ exec: async () => cloned.slice(0, at) }) }),
        lean: () => ({ exec: async () => cloned }),
        /**
         * MODELLED RATHER THAN IGNORED, because `list`'s bound depends on it. The rows it returns
         * are the NEWEST — clipping the oldest — and a fake that dropped the sort would return them
         * in insertion order, so a truncation test would pass while the service silently hid the
         * colleague invited this morning behind a year of settled rows.
         *
         * Only `{ sentAt: -1 }` is modelled: it is the one sort this service issues, and modelling
         * a sort nobody uses is claiming semantics nobody has checked.
         */
        sort: (by: Record<string, number>) => {
          const ordered =
            by.sentAt === -1
              ? [...cloned].sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())
              : cloned;
          return {
            limit: (at: number) => ({
              lean: () => ({ exec: async () => ordered.slice(0, at) }),
            }),
            lean: () => ({ exec: async () => ordered }),
          };
        },
      };
    },
    updateOne(
      filter: Record<string, unknown>,
      update: {
        $set?: Partial<IamInvitationEntity>;
        $setOnInsert?: Partial<IamInvitationEntity>;
        $unset?: Record<string, unknown>;
        $addToSet?: Record<string, unknown>;
        $pull?: Record<string, Record<string, unknown>>;
        $pop?: Record<string, number>;
      },
      options?: { upsert?: boolean },
    ) {
      return {
        exec: async () => {
          const index = rows.findIndex((row) => matches(row, filter));
          if (index >= 0) {
            // `$setOnInsert` is not applied to a document that already existed. That is the whole
            // point of the operator and it is what makes `upsertedCount` meaningful.
            rows[index] = { ...rows[index], ...(update.$set ?? {}) };
            // MODELLED AS A REAL DELETE, NOT AS `= undefined`, and the difference is the whole
            // reason the claim uses it. `$set` leaves a key it does not name, so a resend by a
            // caller with no actor would INHERIT the previous generation's `invitedBy` and the row
            // would attribute a live link to an operator who did not send it. A fake that treated
            // `$unset` as a no-op would report that inheritance as fixed.
            for (const key of Object.keys(update.$unset ?? {})) {
              delete (rows[index] as unknown as Record<string, unknown>)[key];
            }
            applyArrayOps(rows[index], update);
            return { matchedCount: 1, upsertedCount: 0 };
          }
          if (options?.upsert) {
            rows.push({
              ...filter,
              ...(update.$setOnInsert ?? {}),
              ...(update.$set ?? {}),
            } as IamInvitationEntity);
            return { matchedCount: 0, upsertedCount: 1 };
          }
          return { matchedCount: 0, upsertedCount: 0 };
        },
      };
    },
  };
}

function fakeKeycloak(overrides: Record<string, unknown> = {}) {
  return {
    createUser: jest.fn(async () => ({
      success: true as const,
      userId: USER_ID,
      created: true,
      enabled: true,
    })),
    sendActionsEmail: jest.fn(async () => ({ success: true as const })),
    readUserAccount: jest.fn(async () => ({
      success: true as const,
      found: true as const,
      enabled: true,
      requiredActions: ['UPDATE_PASSWORD'],
      // An account still carrying the action has never had a password set on it. Measured, not
      // assumed: the probe's fresh shell reads `credentials: []`.
      hasPasswordCredential: false,
      // UNMARKED BY DEFAULT, and that is the safe default rather than the convenient one: an
      // account the harness did not explicitly say this service created must not be adoptable.
      // Defaulting this to `true` would make every ownership test pass on the fake's generosity.
      ownershipMarked: false,
    })),
    disableUser: jest.fn(async () => ({ success: true as const })),
    deleteUser: jest.fn(async () => ({ success: true as const })),
    setRealmRoles: jest.fn(async () => ({ success: true as const })),
    ...overrides,
  };
}

/**
 * ONE REALM, KEYED BY EMAIL ADDRESS, SHARED BY EVERY CALLER, so that **a create against an address
 * that is already taken ADOPTS the account that is there** — what the real driver does with
 * Keycloak's 409 (`keycloak-admin.service.ts`'s `createUser`: `created: response.status !== 409`).
 *
 * **CORRECTED: THIS WAS NOT A FOURTH KIND-DOUBLE INCIDENT, and the comment that used to sit here
 * said it was.** It claimed round 3's double minted a fresh id for whoever asked next and so made
 * the duplicate-link schedule unreachable. Cross-engine review checked that at the line and it is
 * false: round 3's fake was already stateful and already adopting — B's create set the shared
 * account live and A's subsequent create adopted it. The missing ingredient was the SCHEDULE TEST
 * that drives the two callers past each other, not a kinder double. Recording the correction
 * rather than quietly deleting the sentence, because a register of harness incidents that gains
 * an entry which never happened is worth less than no register at all.
 *
 * `deleteUser` is id-scoped deliberately: deleting UUID A does not remove account B, so a caller
 * holding a stale id cannot wipe a successor's account through this fake either.
 */
function fakeRealm(
  seeded: string | null = USER_ID,
  requiredActions = ['UPDATE_PASSWORD'],
  // Defaults to the REAL pairing rather than to a convenient one: measured against Keycloak
  // 24.0.4, redeeming the link clears `UPDATE_PASSWORD` and leaves a `password` credential, and a
  // fresh shell has neither. A test that wants the two decoupled — which is exactly the
  // bootstrap-hook collision — has to say so, and one below does.
  hasPasswordCredential = !requiredActions.includes('UPDATE_PASSWORD'),
  // Whether the account ALREADY at the address carries this service's ownership marker. Defaults
  // to `false` — the account the harness did not say we created must not be adoptable, and a
  // default of `true` would make every ownership assertion below pass on the fake's generosity.
  seededMarked = false,
) {
  let account: string | null = seeded;
  let marked = Boolean(seeded) && seededMarked;
  let minted = 0;
  return {
    createUser: jest.fn(async (_tenantId: string, input?: { ownershipMarker?: boolean }) => {
      if (account)
        return { success: true as const, userId: account, created: false, enabled: true };
      minted += 1;
      account = `${USER_ID}-minted-${minted}`;
      // ONLY A REAL CREATE STAMPS THE MARKER. Keycloak answers 409 on a taken address and
      // discards the whole request body, attributes included — measured, and modelled here
      // because the entire ownership proof turns on adoption NOT conferring it.
      marked = Boolean(input?.ownershipMarker);
      return { success: true as const, userId: account, created: true, enabled: true };
    }),
    deleteUser: jest.fn(async (_tenantId: string, userId: string) => {
      if (account === userId) {
        account = null;
        marked = false;
      }
      return { success: true as const };
    }),
    readUserAccount: jest.fn(async () => ({
      success: true as const,
      found: true as const,
      enabled: true,
      requiredActions,
      hasPasswordCredential,
      ownershipMarked: marked,
    })),
  };
}

/** The realm with the invited address already taken — the shape every resend really has. */
const adoptedAccount = (
  requiredActions: string[] = ['UPDATE_PASSWORD'],
  hasPasswordCredential = !requiredActions.includes('UPDATE_PASSWORD'),
) => fakeRealm(USER_ID, requiredActions, hasPasswordCredential);

/** No binding exists for the account by default; `boundPrincipals` seeds the ones that do. */
function fakeBindings(principalIds: string[] = []) {
  return {
    countDocuments: jest.fn((filter: { principalId?: string }) => ({
      exec: async () => principalIds.filter((id) => id === filter.principalId).length,
    })),
  };
}

/**
 * The permanent destroyed-principal fence, in memory.
 *
 * ONE ROW PER `(tenantId, principalId)` with an upsert, because that is what the service issues and
 * because a `revoke` re-drive records the same UUID twice — a fake that appended would report the
 * upsert as working when a duplicate-key error would have refused the second call for real.
 */
function fakeDestroyedPrincipals(seed: Array<{ tenantId: string; principalId: string }> = []) {
  const rows = seed.map((row) => ({ ...row, destroyedAt: new Date() }));
  const at = (filter: { tenantId?: string; principalId?: string }) =>
    rows.findIndex(
      (row) => row.tenantId === filter.tenantId && row.principalId === filter.principalId,
    );
  return {
    rows,
    findOne: jest.fn((filter: { tenantId?: string; principalId?: string }) => ({
      lean: () => ({ exec: async () => (at(filter) >= 0 ? rows[at(filter)] : null) }),
    })),
    updateOne: jest.fn(
      (
        filter: { tenantId: string; principalId: string },
        update: { $setOnInsert?: Record<string, unknown> },
      ) => ({
        exec: async () => {
          if (at(filter) >= 0) return { matchedCount: 1, upsertedCount: 0 };
          rows.push({
            ...filter,
            destroyedAt: new Date(),
            ...(update.$setOnInsert ?? {}),
          } as never);
          return { matchedCount: 0, upsertedCount: 1 };
        },
      }),
    ),
    deleteOne: jest.fn((filter: { tenantId: string; principalId: string }) => ({
      exec: async () => {
        const index = at(filter);
        if (index >= 0) rows.splice(index, 1);
        return { deletedCount: index >= 0 ? 1 : 0 };
      },
    })),
  };
}

/**
 * The one authorization write path, in memory.
 *
 * IT REFUSES BY DEFAULT, and that is the honest default rather than a hostile one: `upsertBinding`
 * rejects a `roleId` with no `iam_roles` row for the tenant, and no cell today writes `prod.admin`
 * for a saga-provisioned tenant, so refusal is the state of the tree. `roles` seeds the ids that do
 * exist, which is what a cell looks like after `iam.tenant.bootstrap-roles` has run.
 *
 * It records every call so a test can assert WHAT was granted, not merely that something was.
 */
function fakeIam(roles: string[] = []) {
  const calls: Array<{ input: Record<string, unknown>; tenantId: string; actorId?: string }> = [];
  return {
    calls,
    upsertBinding: jest.fn(
      async (input: Record<string, unknown>, tenantId: string, actorId?: string) => {
        calls.push({ input, tenantId, actorId });
        if (!roles.includes(String(input.roleId))) {
          throw new Error('roleId not found for tenant');
        }
        return { id: 'binding-1', ...input, tenantId };
      },
    ),
  };
}

/**
 * Constructed with all six dependencies, matching `iam.module.ts` — which provides
 * `PolicyAuditClient` as a real provider. The audit client is the ONLY optional dependency and no
 * security property hides behind it (see `record`'s header: it is best-effort by construction), so
 * an under-wired harness here cannot swallow a terminal error the way the recorded trap did.
 */
function build(
  model = fakeInvitationModel(),
  keycloak = fakeKeycloak(),
  bindings = fakeBindings(),
  destroyed = fakeDestroyedPrincipals(),
  iam = fakeIam(),
) {
  const audit = { record: jest.fn(async () => undefined) };
  const service = new TenantInvitationService(
    model as never,
    bindings as never,
    destroyed as never,
    keycloak as never,
    iam as never,
    audit as never,
  );
  return { service, model, keycloak, bindings, destroyed, iam, audit };
}

/**
 * A LIVE invitation by default — `expiresAt` in the future. It has to be relative to now rather
 * than a fixed date, because the resend bound is scoped to the window in which minted links are
 * still redeemable: a fixture whose expiry had quietly slipped into the past would reset the
 * count on every resend test and report the bound as working when it was simply never reached.
 */
function pendingRow(overrides: Partial<IamInvitationEntity> = {}): IamInvitationEntity {
  const sentAt = new Date();
  return {
    tenantId: TENANT,
    email: EMAIL,
    role: 'admin',
    status: 'pending',
    sentAt,
    expiresAt: new Date(sentAt.getTime() + 24 * 3600 * 1000),
    resendCount: 0,
    rev: 0,
    auditPending: null,
    userId: USER_ID,
    // A COMPLETED previous send, which is what a `pending` row normally is. Defaulting this to
    // `false` would make every resend test look like a crash recovery and silently lift the
    // resend bound the tests below are asserting.
    linkMailed: true,
    orphanCandidates: [],
    ...overrides,
  };
}

/**
 * A destroyed-UUID candidate `ageMs` old. Ages are relative to now rather than fixed, for the same
 * reason `pendingRow`'s expiry is: the grace is a real elapsed-time bound, and a fixture whose
 * stamp had drifted past it would retire on every read and report the grace as working when it was
 * simply never in force.
 */
function orphanCandidate(userId: string, ageMs = 0, attemptId: string = randomUUID()) {
  return { attemptId, userId, recordedAt: new Date(Date.now() - ageMs) };
}

/** Just the UUIDs, in order — what almost every assertion below actually wants to see. */
function candidateIds(row: IamInvitationEntity) {
  return (row.orphanCandidates ?? []).map((candidate) => candidate.userId);
}

describe('the first administrator can be invited', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.IAM_INVITATION_LIFESPAN_SECONDS;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('creates the account, mails a set-password link and records the invitation as pending', async () => {
    const { service, model, keycloak } = build();

    const result = await service.invite({
      tenantId: TENANT,
      email: 'First.Admin@ACME.example',
      role: 'admin',
      createdByOperationId: 'op-1',
    });

    expect(result).toMatchObject({
      success: true,
      status: 'pending',
      email: EMAIL,
      role: 'admin',
      resendCount: 0,
      userId: USER_ID,
      createdByOperationId: 'op-1',
    });
    // The address is lower-cased once, at this boundary, so the aggregate key and the account
    // Keycloak stores cannot drift apart. And NO ROLES go in here — see the next test.
    expect(keycloak.createUser).toHaveBeenCalledWith(TENANT, {
      email: EMAIL,
      ownershipMarker: true,
    });
    expect(keycloak.setRealmRoles).toHaveBeenCalledWith(TENANT, USER_ID, ['admin']);
    expect(model.rows).toHaveLength(1);
    expect(model.rows[0].status).toBe('pending');
  });

  /**
   * NOTHING MUTATES A LIVE ACCOUNT BEFORE THIS CALLER IS ENTITLED TO. `createUser` converges realm
   * roles as part of creating or adopting an account, so passing the role in meant a resend that
   * was ABOUT TO BE REFUSED had already rewritten a working administrator's roles: their `admin`
   * stripped to `viewer` because somebody re-sent a stale `pending` row, and then the call
   * answered `invitation_already_accepted` and left the aggregate recording the old role. The
   * account's privilege moved and nothing recorded that it had.
   */
  it('does not touch a live administrator’s roles on a resend it refuses', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      // No outstanding password action: this human set their password some time ago.
      fakeKeycloak(adoptedAccount([])),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'viewer' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.alreadyAccepted });

    expect(keycloak.createUser).toHaveBeenCalledWith(TENANT, {
      email: EMAIL,
      ownershipMarker: true,
    });
    expect(keycloak.setRealmRoles).not.toHaveBeenCalled();
  });

  /**
   * THE SECURITY BOUNDARY, `pack-04:3-6`. The only action ever requested is the human choosing
   * their own password, and nothing on this path carries a credential.
   */
  it('asks Keycloak for a password action and never for a credential', async () => {
    const { service, keycloak } = build();

    await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    const [, , actions] = keycloak.sendActionsEmail.mock.calls[0] as unknown as [
      string,
      string,
      string[],
      number,
    ];
    expect(actions).toEqual(['UPDATE_PASSWORD']);
    const everyArgument = JSON.stringify([
      keycloak.createUser.mock.calls,
      keycloak.sendActionsEmail.mock.calls,
    ]);
    // The ONLY thing resembling a password anywhere in what this service hands Keycloak is the
    // name of the action asking the human to choose one.
    expect(everyArgument.match(/[A-Za-z_]*password[A-Za-z_]*/gi)).toEqual(['UPDATE_PASSWORD']);
    expect(everyArgument).not.toMatch(/credential/i);
  });

  it('holds the link TTL at or under the 72 hour ceiling whatever the environment asks for', async () => {
    process.env.IAM_INVITATION_LIFESPAN_SECONDS = String(30 * 24 * 3600);
    const { service, keycloak } = build();

    const result = await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    const [, , , lifespan] = keycloak.sendActionsEmail.mock.calls[0] as unknown as [
      string,
      string,
      string[],
      number,
    ];
    expect(lifespan).toBe(INVITATION_MAX_LIFESPAN_SECONDS);
    if (!result.success) throw new Error('invite should have succeeded');
    const ttlMs = Date.parse(result.expiresAt) - Date.parse(result.sentAt);
    expect(ttlMs).toBeLessThanOrEqual(INVITATION_MAX_LIFESPAN_SECONDS * 1000);
  });

  /**
   * ORDER, and it is the opposite of what round 1 wrote. `execute-actions-email` may have mailed
   * a live link before the response was lost, and Keycloak cannot recall or enumerate it. If the
   * row were only written on a reported success, that link would sit outside the state machine
   * entirely — `status` and `revoke` would both answer `invitation_not_found` and nothing could
   * disable the account behind it. The row goes down first so an ambiguous send is still
   * accountable; the call still reports the failure, so no caller mistakes it for delivery.
   */
  it('records the invitation before the link is mailed, so an ambiguous send cannot escape', async () => {
    const keycloak = fakeKeycloak({
      sendActionsEmail: jest.fn(async () => ({
        success: false as const,
        degraded: true,
        reason: 'keycloak_actions_email_failed_500',
      })),
    });
    const { service, model } = build(fakeInvitationModel(), keycloak);

    const result = await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(result).toMatchObject({ success: false, reason: 'keycloak_actions_email_failed_500' });
    // The possibly-mailed link is accountable: the row exists, and revoke can reach the account.
    expect(model.rows).toHaveLength(1);
    expect(model.rows[0]).toMatchObject({ status: 'pending', userId: USER_ID });
    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      status: 'revoked',
    });
  });

  it('counts a resend instead of starting over', async () => {
    const { service, model } = build(
      fakeInvitationModel([pendingRow({ resendCount: 1 })]),
      fakeKeycloak(adoptedAccount()),
    );

    const result = await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(result).toMatchObject({ success: true, resendCount: 2 });
    expect(model.rows).toHaveLength(1);
  });

  /**
   * PACK 04'S "A RESENT LINK INVALIDATES THE PREVIOUS ONE". Round 2 declared this unreachable and
   * wrote the negative test off as one that would fail; it is reachable, and this is that test.
   *
   * The property is not asserted about the token — nothing here can see a token. It is asserted
   * about the only thing the token names: a Keycloak account UUID. The old account is DELETED, so
   * every link ever minted for it resolves to a user that is not there; the row and the fresh mail
   * both name the new UUID. Measured against the pinned Keycloak 24.0.4 that the old link answers
   * 400 "Invalid username or password." after exactly this DELETE — see the service header.
   */
  it('retires the previous link on a resend by deleting the account it was minted for', async () => {
    const { service, model, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(adoptedAccount()),
    );

    const result = await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(keycloak.deleteUser).toHaveBeenCalledWith(TENANT, USER_ID);
    const recycledId = (result as { userId: string }).userId;
    expect(recycledId).not.toBe(USER_ID);
    // The row follows the account. A row still naming the deleted id would make `status` and
    // `revoke` operate on a user that is gone while the live link belongs to another one.
    expect(model.rows[0].userId).toBe(recycledId);
    // And the fresh link is minted for the NEW account, not the deleted one.
    expect(keycloak.sendActionsEmail).toHaveBeenCalledWith(
      TENANT,
      recycledId,
      ['UPDATE_PASSWORD'],
      expect.any(Number),
    );
    // THE REPLACEMENT CARRIES THE OWNERSHIP MARKER TOO, and this is not decoration: a resend that
    // rebuilt an UNMARKED account would leave the next call unable to prove the account is ours
    // if it crashed before the restamp — the row would name the destroyed id and the account
    // would carry no proof, so the invitation would refuse for ever.
    expect(keycloak.createUser).toHaveBeenNthCalledWith(2, TENANT, {
      email: EMAIL,
      ownershipMarker: true,
    });
  });

  /**
   * A first invitation must NOT delete anything. The account was created by this same call, so
   * there is no earlier link to retire, and a delete here would be a needless account churn on
   * the common path.
   */
  it('does not recycle an account it created in the same call', async () => {
    const { service, keycloak } = build();

    await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(keycloak.deleteUser).not.toHaveBeenCalled();
  });

  /**
   * THE ORDER THE RECYCLE DEPENDS ON. The delete is the one Keycloak call on this path that is
   * not safe to lose a race with, so it sits BEHIND the claim: a caller whose compare-and-set
   * misses must not have deleted an account first. Without the ordering, this caller would delete
   * the account a successor had already recycled and mailed a link for.
   */
  it('never deletes an account on a resend whose claim it lost', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    // Somebody else advances the row between this caller's read and its compare-and-set, which is
    // exactly what a concurrent resend does. The CAS filter pins the `rev` that was read, so it
    // can no longer match.
    const read = model.findOne.bind(model);
    model.findOne = ((filter: Record<string, unknown>) => ({
      lean: () => ({
        exec: async () => {
          const value = await read(filter).lean().exec();
          model.rows[0].rev += 1;
          return value;
        },
      }),
    })) as typeof model.findOne;
    const { service, keycloak } = build(model, fakeKeycloak(adoptedAccount()));

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.conflict });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    // And it did not rewrite the account's roles on its way to losing, either.
    expect(keycloak.setRealmRoles).not.toHaveBeenCalled();
  });

  /**
   * THE SCHEDULE THAT MAILED TWO LIVE LINKS FOR ONE ACCOUNT. What was missing was this test, not
   * a better double — round 3's fake already modelled Keycloak's 409 as ADOPTION, so the schedule
   * was reachable and simply had never been driven. See `fakeRealm`'s header for the correction.
   *
   * A claims rev 1 and deletes its account. B reads rev 1, finds the address free, CREATES a
   * replacement and pauses before its own compare-and-set. A's rebuild collides on the address,
   * adopts B's account, restamps and mails. Round 3's restamp did not advance `rev`, so B's filter
   * still matched, B won its claim and mailed a SECOND link — both naming the account B created,
   * both redeemable, which is precisely the property recycling exists to guarantee.
   */
  it('mails one link when a concurrent invite creates the replacement account first', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const realm = fakeRealm();
    const at = (): [Promise<void>, () => void] => {
      let open!: () => void;
      return [new Promise<void>((resolve) => (open = resolve)), open];
    };
    const [deleted, sawDelete] = at();
    const [resumeA, letARebuild] = at();
    const [created, sawCreate] = at();
    const [resumeB, letBClaim] = at();

    const rawDelete = realm.deleteUser;
    realm.deleteUser = jest.fn(async (tenantId: string, userId: string) => {
      const result = await rawDelete(tenantId, userId);
      sawDelete();
      await resumeA;
      return result;
    }) as typeof realm.deleteUser;
    const rawCreate = realm.createUser;
    realm.createUser = jest.fn(async (...args: Parameters<typeof rawCreate>) => {
      const result = await rawCreate(...args);
      // Only the caller that MINTS a replacement waits; the adopting rebuild must run through.
      if (result.created) {
        sawCreate();
        await resumeB;
      }
      return result;
    }) as typeof realm.createUser;
    const { service, keycloak } = build(model, fakeKeycloak(realm));

    const a = service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });
    await deleted;
    const b = service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });
    await created;
    letARebuild();
    const aResult = await a;
    letBClaim();
    const bResult = await b;

    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
    const [winner, loser] = [aResult, bResult].some((row) => row.success === true)
      ? [aResult, bResult].sort((left) => (left.success ? -1 : 1))
      : [aResult, bResult];
    expect(winner).toMatchObject({ success: true });
    expect(loser).toMatchObject({ success: false, reason: INVITATION_REASONS.conflict });
    // The one link that was mailed names the account the row now points at.
    expect(keycloak.sendActionsEmail).toHaveBeenCalledWith(
      TENANT,
      model.rows[0].userId,
      ['UPDATE_PASSWORD'],
      expect.any(Number),
    );
  });

  /**
   * THE DELETE IS REFUSED WHEN SOMETHING IS ALREADY AUTHORISED AGAINST THE ACCOUNT. Round 3
   * declared this unreachable, reasoning that every UUID-keyed row is written as a consequence of
   * signing in. `IamService.upsertBinding` takes any nonblank `principalId` and never checks that
   * the principal exists or ever signed in, so a binding for an account that has not been set up
   * is writable today — and recycling would leave that binding pointing at a subject that is gone.
   */
  it('refuses to recycle an account something has already been authorised against', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(adoptedAccount()),
      fakeBindings([USER_ID]),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.accountInUse });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
  });

  /**
   * HIGH: A FIRST INVITATION COULD DELETE AN ACCOUNT THIS SERVICE NEVER CREATED. `createUser`
   * adopts on Keycloak's 409 and reports `created: false`; round 4 recycled — deleted and rebuilt
   * — every `created: false` account without requiring an invitation row to exist at all. So
   * inviting an address that `iam.users.create` (or the platform bootstrap, or anything else) had
   * already given an account destroyed it and minted a new UUID under it, with no proof of
   * ownership anywhere in the path.
   *
   * An account made by `iam.users.create` is built by the SAME call with the same
   * `UPDATE_PASSWORD`, the same `emailVerified: false` and no credential, so nothing about its
   * SHAPE separates it from one of ours. What separates it is the realm-managed ownership marker
   * this service stamps on the accounts it creates and cannot stamp on one it merely adopts —
   * and the account here carries none.
   */
  it('refuses to delete an account it cannot show it created', async () => {
    const { service, keycloak, model } = build(
      fakeInvitationModel(),
      fakeKeycloak(adoptedAccount()),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.notOwned });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    // Nor did it rewrite the stranger's roles, or record a row claiming the address.
    expect(keycloak.setRealmRoles).not.toHaveBeenCalled();
    expect(model.rows).toHaveLength(0);
  });

  /** Same refusal when a row exists but names a different account than the one at the address. */
  it('refuses when the account at the address is not the one its row recorded', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(fakeRealm('kc-somebody-elses')),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.notOwned });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
  });

  /**
   * AND THE CASE THE OWNERSHIP GATE MUST NOT STRAND. A resend that deleted the old account, built
   * the replacement and then died before recording it leaves the row naming the OLD id while the
   * realm holds the new one — the exact shape the gate above refuses. The replacement carries the
   * ownership marker this service stamped when it created it, so the repair proceeds.
   */
  it('recycles the replacement it built before it crashed, on the strength of its own marker', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow({ linkMailed: false })]),
      fakeKeycloak(fakeRealm('kc-user-replacement', ['UPDATE_PASSWORD'], false, true)),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });
    expect(keycloak.deleteUser).toHaveBeenCalledWith(TENANT, 'kc-user-replacement');
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
  });

  /**
   * HIGH 1, AND THE WHOLE REASON `recyclingUserId` WAS DELETED. Round 5 proved ownership in that
   * same crash window from a stored field saying "a recycle was in flight for this address" — so
   * the gate asked about the ADDRESS and then accepted whatever account was sitting at it. The
   * interleaving cross-engine review gave: this service deletes the old account; a FOREIGN writer
   * creates one at the same address; the process retries; round 5 adopted that foreign account
   * and DELETED it.
   *
   * The fixture is that schedule exactly — a row naming the destroyed UUID, and an unmarked
   * account at the address. Round 5 passed it. It must refuse.
   */
  it('refuses the foreign account that appeared at the address while it was recycling', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow({ linkMailed: false })]),
      // A different UUID than the row's, and NOT carrying this service's marker.
      fakeKeycloak(fakeRealm('kc-foreign-writer')),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.notOwned });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
  });

  /**
   * MEDIUM 1: AN AMBIGUOUS FIRST CREATE MUST NOT STRAND ONBOARDING. Keycloak accepts the account
   * and the POST response is lost, or the process stops before the row is inserted — either way
   * the call fails with NO ownership row anywhere. Round 5 answered `invitation_account_not_owned`
   * to every retry from then on, and no automatic recovery remained: the tenant's first
   * administrator could never be invited at that address again without an operator intervening.
   *
   * The account itself carries the proof, so no row is needed to adopt it.
   */
  it('adopts the account its own lost create left behind, with no row to prove it', async () => {
    const { service, keycloak, model } = build(
      fakeInvitationModel(),
      fakeKeycloak(fakeRealm(USER_ID, ['UPDATE_PASSWORD'], false, true)),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true, status: 'pending' });
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
    expect(model.rows).toHaveLength(1);
  });

  /**
   * HIGH: the binding guard is a COUNT, not a lock, and `IamService.upsertBinding` can commit
   * between it returning zero and the delete landing. Excluding that needs a durable lease in the
   * path of this service's one security-critical authorization write, which trades a detectable
   * residue for an undetectable outage — see `assertNoAuthorizationState` for the full costing.
   *
   * What is closed instead is the SILENCE. The recount immediately after the delete names the
   * failure and NOTHING is mailed on top of an authorization picture that is already broken.
   */
  it('reports the binding that was written while it was deleting, and mails nothing', async () => {
    let counted = 0;
    const bindings = {
      countDocuments: jest.fn((_filter: { principalId?: string }) => ({
        exec: async (): Promise<number> => {
          counted += 1;
          // Zero when the guard asks, one by the time the delete has landed.
          return counted === 1 ? 0 : 1;
        },
      })),
    };
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(adoptedAccount()),
      bindings,
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({
      success: false,
      degraded: true,
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    expect(keycloak.deleteUser).toHaveBeenCalledTimes(1);
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    // The replacement is not built either: an orphaned binding is not answered with a fresh
    // account and a fresh link on top of it.
    expect(keycloak.createUser).toHaveBeenCalledTimes(1);
  });

  /**
   * HIGH 2, AND THE CLAIM ROUND 5 MADE THAT WAS FALSE. It argued the recount above covered every
   * window, because "a binding written AFTER the delete was written against an account that was
   * already gone". Cross-engine review disproved it with MongoDB's own semantics:
   * `IamService.upsertBinding` writes inside a transaction, a transaction's writes are invisible
   * to every reader until it COMMITS, and one that started while the account still existed can
   * stay uncommitted through BOTH counts and commit afterwards. Neither count can see it. So the
   * residue was neither excluded nor reported, which is exactly what round 5 claimed it was.
   *
   * The fixture is that schedule: every count during the revoke answers zero — the transaction is
   * open and invisible — and it commits only afterwards. The destroyed UUID is recorded on the
   * row before the delete and re-asked on the next read, so the orphan is reported there.
   */
  it('reports the orphan a transaction committed after every count the revoke made', async () => {
    let committed = false;
    const bindings = {
      countDocuments: jest.fn((_filter: { principalId?: string }) => ({
        // Invisible until it commits. Both of `revoke`'s counts see nothing.
        exec: async (): Promise<number> => (committed ? 1 : 0),
      })),
    };
    const model = fakeInvitationModel([pendingRow()]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()), bindings);

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      status: 'revoked',
    });
    // Reported clean, because at that instant it WAS clean as far as anything could see.
    await expect(service.revoke(TENANT, EMAIL)).resolves.not.toMatchObject({
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    // The destroyed UUID survives the call that destroyed it. Without this the orphan below is
    // unfindable, which is the whole of the round-5 defect.
    //
    // TWO ENTRIES, NOT ONE, AND THIS ASSERTION FOUND A REAL COLLISION WHILE IT WAS BEING WRITTEN.
    // The second `revoke` is a re-drive on an already-`revoked` row, so it re-enters `killAccount`
    // and records the same UUID a second time — legitimately, because it made a second attempt to
    // destroy it. Under `$addToSet` the two entries collapsed whenever both landed in the same
    // MILLISECOND, and this assertion was intermittently `[USER_ID]` and intermittently
    // `[USER_ID, USER_ID]`. A collapse is not cosmetic: one shared entry means whichever caller's
    // delete fails removes the entry the other caller is relying on. The service uses `$push`.
    expect(candidateIds(model.rows[0])).toEqual([USER_ID, USER_ID]);

    committed = true;

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      status: 'revoked',
      degraded: true,
      reason: INVITATION_REASONS.bindingOrphaned,
    });
  });

  /**
   * THE MILLISECOND COLLISION, PINNED DETERMINISTICALLY RATHER THAN LEFT TO THE HOST'S SPEED.
   *
   * `(userId, recordedAt)` is the entry identity, and a clock with millisecond resolution can hand
   * two callers the same one. Under `$addToSet` the two byte-identical documents collapse into a
   * single entry, and then the caller whose delete fails removes the entry the other caller is
   * relying on — the evidence loss this round exists to close, reached through the clock instead
   * of through the pull. `$push` is what makes each attempt its own entry.
   *
   * The clock is frozen so the collision is CERTAIN. Without that this property is a coin toss
   * against how fast two `revoke` calls complete, which is how it first showed up: intermittently.
   */
  it('records a second entry when two attempts land in the same millisecond', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(new Date('2026-08-12T00:00:00.000Z'));
    try {
      const model = fakeInvitationModel([
        pendingRow({
          sentAt: new Date('2026-08-12T00:00:00.000Z'),
          expiresAt: new Date('2026-08-13T00:00:00.000Z'),
        }),
      ]);
      const { service } = build(model, fakeKeycloak(adoptedAccount()));

      // The first settles the revocation; the second is the re-drive that re-enters `killAccount`
      // without a fresh claim, which is the reachable path that records one UUID twice.
      await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: true });
      await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: true });

      expect(candidateIds(model.rows[0])).toEqual([USER_ID, USER_ID]);
      const [first, second] = model.rows[0].orphanCandidates ?? [];
      expect(first.recordedAt.getTime()).toBe(second.recordedAt.getTime());
      // ROUND 8: THE PAIR IS IDENTICAL AND THE ATTEMPT IDS MUST NOT BE. Round 7 called
      // `(userId, recordedAt)` the entry identity while its own test proved two entries can share
      // it — which is why a `$pull` naming that pair took both. Distinctness here plus the
      // exact-pull below it are the two halves of the fence; asserting only that two entries EXIST
      // leaves them indistinguishable, which is the state round 7 shipped.
      //
      // FOUND BY MUTATION, NOT BY DESIGN: replacing `randomUUID()` with a constant reddened nothing
      // until this line existed, because every other test seeds the other attempt's id by hand and
      // so never collides with the service's own.
      expect(first.attemptId).not.toBe(second.attemptId);
    } finally {
      jest.useRealTimers();
    }
  });

  /**
   * ROUND-7 HIGH 2, AND IT REVERSES WHAT ROUND 6 ASSERTED HERE. Round 6's test asserted that the
   * FIRST later read retires a candidate it counts zero for, and cross-engine review ruled that
   * blocking: the transaction that will orphan the binding can still be open at that instant, so
   * the zero is a snapshot rather than proof, and once the candidate is gone nothing ever asks
   * again. The property this pins is the opposite one — a fresh candidate survives a clean read.
   */
  it('does not retire a destroyed id a still-open transaction could still commit against', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()));

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: true });
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);

    // Counts zero — and that is exactly the reading that must NOT be trusted yet.
    await expect(service.status(TENANT, EMAIL)).resolves.not.toMatchObject({
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);
  });

  /**
   * AND THE OTHER HALF, so the list is not an ever-growing scan: past the grace a zero count IS
   * proof, because MongoDB has aborted any transaction that had not committed by then, and the
   * candidate is retired.
   */
  it('retires a destroyed id once the grace has passed and nothing is bound to it', async () => {
    const model = fakeInvitationModel([
      pendingRow({
        status: 'revoked',
        orphanCandidates: [orphanCandidate('kc-destroyed', ORPHAN_CANDIDATE_GRACE_MS + 1_000)],
      }),
    ]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()));

    await expect(service.status(TENANT, EMAIL)).resolves.not.toMatchObject({
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    expect(candidateIds(model.rows[0])).toEqual([]);
  });

  /**
   * THE FENCE, AND IT IS WHAT ROUND 6's PULL-BY-UUID COULD NOT EXPRESS. Two entries can name the
   * same destroyed UUID — two concurrent `revoke` re-drives take that path — and a sweep that
   * retires the old one must leave the new one, or the newer generation's evidence goes with it.
   * The pull names the cutoff as well as the id, so an entry recorded after the sweep chose its
   * cutoff is out of range by construction.
   */
  it('retires only the aged entry when two generations recorded the same destroyed id', async () => {
    const model = fakeInvitationModel([
      pendingRow({
        status: 'revoked',
        orphanCandidates: [
          orphanCandidate(USER_ID, ORPHAN_CANDIDATE_GRACE_MS + 1_000),
          orphanCandidate(USER_ID, 0),
        ],
      }),
    ]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()));

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({ success: true });
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);
    expect(model.rows[0].orphanCandidates?.[0].recordedAt.getTime()).toBeGreaterThan(
      Date.now() - ORPHAN_CANDIDATE_GRACE_MS,
    );
  });

  /**
   * A DELETE THAT DID NOT LAND MUST NOT LEAVE A PHANTOM. The account is still there, so any
   * binding against it is legitimate — recording the id and walking away would make every later
   * `status` report an orphan that does not exist, and an operator chasing a phantom stops
   * believing the real ones.
   *
   * ROUND 7 NARROWED WHEN THIS IS ALLOWED TO HAPPEN: the account has to be READ BACK and found,
   * because a failed delete does not prove the delete did not land. Here it is found.
   */
  it('forgets the id it was about to destroy when the delete fails and the account survived', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_failed_500',
    })) as unknown as typeof realm.deleteUser;
    // NO seeded binding: the pre-delete guard must PASS, or this never reaches the record-then-
    // delete pair it exists to test and would be green on a refusal instead.
    const { service } = build(model, fakeKeycloak(realm), fakeBindings());

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });
    expect(realm.deleteUser).toHaveBeenCalledTimes(1);
    expect(candidateIds(model.rows[0])).toEqual([]);
  });

  /**
   * ROUND-7 HIGH 1. `deleteUser` reports failure for a lost response exactly as it does for a
   * refusal, so a failed delete is NOT proof that nothing was destroyed. Round 6 dropped the
   * candidate on that answer unconditionally, which erased the only record of a UUID that really
   * had been deleted — and a binding committing late against it was then unfindable for ever.
   *
   * The schedule here is the one that matters: the DELETE landed, the response did not come back,
   * and Keycloak now reports the account gone. The candidate must survive that.
   *
   * It stops at the evidence, deliberately: that a surviving candidate is REPORTED is already
   * pinned by "reports the orphan a transaction committed after every count the revoke made", and
   * a failed revoke leaves the row `revoking`, which `status` reports as the more urgent problem
   * (see the declared one-problem-per-read rule). Asserting the orphan reason here would be
   * asserting the priority order, not the evidence.
   */
  it('keeps the destroyed id when a failed delete turns out to have landed', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_error',
    })) as unknown as typeof realm.deleteUser;
    // The account is GONE despite the failure answer — the delete landed and the reply was lost.
    realm.readUserAccount = jest.fn(async () => ({
      success: true as const,
      found: false as const,
    })) as unknown as typeof realm.readUserAccount;
    const { service } = build(model, fakeKeycloak(realm), fakeBindings());

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });
    expect(realm.deleteUser).toHaveBeenCalledTimes(1);
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);
  });

  /**
   * AND THE UNANSWERABLE CASE, which is the third of the three and the one that decides the
   * default. A read-back that cannot be made says neither "it survived" nor "it is gone", so it
   * must not be allowed to retire the evidence: over-reporting costs an operator one look,
   * under-reporting costs them a grant that does nothing and says nothing.
   *
   * The realm answers the FIRST read — `revoke`'s own already-set-up check — and fails only the
   * second. A realm that failed both would never reach the delete at all and this would be green
   * on an early refusal instead of on the property it names.
   */
  it('keeps the destroyed id when Keycloak cannot say whether the account survived', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_error',
    })) as unknown as typeof realm.deleteUser;
    let reads = 0;
    const readable = realm.readUserAccount;
    realm.readUserAccount = jest.fn(async (...args: unknown[]) => {
      reads += 1;
      return reads === 1
        ? (readable as unknown as (...a: unknown[]) => Promise<unknown>)(...args)
        : { success: false as const, degraded: true, reason: 'keycloak_user_fetch_error' };
    }) as unknown as typeof realm.readUserAccount;
    const { service } = build(model, fakeKeycloak(realm), fakeBindings());

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });
    expect(reads).toBe(2);
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);
  });

  /**
   * THE SAME RULE ON THE RESEND PATH, and it was uncovered until a mutation said so. Both
   * destructive calls record a candidate and both can get a failure answer from a delete that
   * landed; a test that only ever drove `revoke` left `recycleAccount`'s half provable only by
   * reading it.
   */
  it('keeps the destroyed id when a resend’s failed delete turns out to have landed', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    // Marked, so the adoption gate passes and this reaches the recycle rather than refusing.
    const realm = fakeRealm(USER_ID, ['UPDATE_PASSWORD'], false, true);
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_error',
    })) as unknown as typeof realm.deleteUser;
    let reads = 0;
    realm.readUserAccount = jest.fn(async () => {
      reads += 1;
      // Read 1 is the adoption gate and must see the account. Read 2 is the drop check, and the
      // account is gone by then — the delete landed and the reply was lost.
      return reads === 1
        ? {
            success: true as const,
            found: true as const,
            enabled: true,
            requiredActions: ['UPDATE_PASSWORD'],
            hasPasswordCredential: false,
            ownershipMarked: true,
          }
        : { success: true as const, found: false as const };
    }) as unknown as typeof realm.readUserAccount;
    const { service, keycloak } = build(model, fakeKeycloak(realm), fakeBindings());

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false });
    expect(reads).toBe(2);
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);
  });

  /**
   * AND THE DROP MUST NAME ITS OWN ENTRY, NOT EVERY ENTRY FOR THE ID. An earlier generation's
   * record for the same destroyed UUID is somebody else's evidence; a pull naming only the UUID
   * takes it too, which is precisely the unfenced-pull finding.
   */
  it('leaves an earlier generation’s entry when its own failed delete drops one', async () => {
    const model = fakeInvitationModel([
      // Younger than the grace, so nothing in this test can retire it for the ordinary reason and
      // the assertion below can only be about the pull's shape.
      pendingRow({ orphanCandidates: [orphanCandidate(USER_ID, 60_000)] }),
    ]);
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_failed_500',
    })) as unknown as typeof realm.deleteUser;
    const { service } = build(model, fakeKeycloak(realm), fakeBindings());

    // The delete fails and the account is still there, so THIS call's entry is dropped.
    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });

    const held = model.rows[0].orphanCandidates ?? [];
    expect(held).toHaveLength(1);
    expect(held[0].recordedAt.getTime()).toBeLessThanOrEqual(Date.now() - 60_000);
  });

  /**
   * ROUND-8 HIGH 1b, AND IT IS THE SCHEDULE THE ROUND-7 TEST ABOVE COULD NOT REACH. That one gave
   * the other generation's entry a stamp 60 seconds older, so `(userId, recordedAt)` happened to
   * separate them. Cross-engine review's finding is the case where it does not: two attempts on one
   * destroyed UUID inside one millisecond get the SAME pair — round 7's own suite pins that
   * collision as reachable — so a `$pull` naming that pair removes BOTH entries, and the caller
   * whose delete failed erases the evidence of the caller whose delete succeeded.
   *
   * The clock is frozen so the collision is certain rather than a race against the host's speed,
   * and the seeded entry is given the frozen instant so it is byte-identical on both matched fields
   * and differs only in `attemptId`. Under round 7's pull this test finds an empty list.
   */
  it('leaves another attempt’s entry when its own failed delete drops one from the same millisecond', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    jest.setSystemTime(new Date('2026-08-12T00:00:00.000Z'));
    try {
      const model = fakeInvitationModel([
        pendingRow({
          sentAt: new Date('2026-08-12T00:00:00.000Z'),
          expiresAt: new Date('2026-08-13T00:00:00.000Z'),
          // Same UUID, same instant, different attempt — the other caller's evidence.
          orphanCandidates: [orphanCandidate(USER_ID, 0, 'attempt-other-caller')],
        }),
      ]);
      const realm = adoptedAccount();
      realm.deleteUser = jest.fn(async () => ({
        success: false as const,
        degraded: true,
        reason: 'keycloak_user_delete_failed_500',
      })) as unknown as typeof realm.deleteUser;
      const { service } = build(model, fakeKeycloak(realm), fakeBindings());

      // The delete fails and the account is still there, so THIS call drops its own entry.
      await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });

      const held = model.rows[0].orphanCandidates ?? [];
      expect(held.map((candidate) => candidate.attemptId)).toEqual(['attempt-other-caller']);
    } finally {
      jest.useRealTimers();
    }
  });

  /**
   * ROUND-8 HIGH 2 — THE ROOT CAUSE, AND IT WAS NEVER IN THIS FILE. Every grace, recount and sweep
   * above is detection AFTER the fact: `IamService.upsertBinding` took any nonblank principal id,
   * so a binding could START against a destroyed UUID at any later moment and cross-engine review
   * was right that "no finite wait proves that no future orphan write can occur".
   *
   * What this pins is the write half — the tombstone is durable BEFORE the delete, so the fence is
   * already in place when the account stops existing rather than a round trip later. The read half
   * is pinned in `iam.bindings.spec.ts`.
   */
  it('fences the destroyed id permanently, and writes the fence before the delete', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const destroyed = fakeDestroyedPrincipals();
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async (_tenantId: string, userId: string) => {
      // The fence must already be there at the instant the account stops existing. Asserted from
      // inside the delete rather than after it, because "it is there when the call returns" is
      // satisfied by writing it afterwards, which is the ordering this exists to rule out.
      expect(destroyed.rows.map((row) => row.principalId)).toContain(userId);
      return { success: true as const };
    }) as unknown as typeof realm.deleteUser;
    const { service } = build(model, fakeKeycloak(realm), fakeBindings(), destroyed);

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: true });
    expect(realm.deleteUser).toHaveBeenCalledTimes(1);
    expect(destroyed.rows).toEqual([
      expect.objectContaining({ tenantId: TENANT, principalId: USER_ID }),
    ]);
  });

  /**
   * AND THE FENCE MUST LIFT WHEN NOTHING WAS DESTROYED, which is the half that would otherwise turn
   * a transient Keycloak failure into a permanent authorization outage: a tombstone left behind for
   * an account that is still alive refuses every future binding against a working administrator.
   * The discriminator is the same one the candidate uses — the account was read back and found.
   */
  it('lifts the fence when the delete failed and the account is still there', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const destroyed = fakeDestroyedPrincipals();
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_failed_500',
    })) as unknown as typeof realm.deleteUser;
    const { service } = build(model, fakeKeycloak(realm), fakeBindings(), destroyed);

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });
    expect(destroyed.rows).toEqual([]);
  });

  /**
   * AND IT MUST NOT LIFT ON A DELETE THAT ACTUALLY LANDED. Same failure answer, but the account is
   * gone — the delete landed and the reply was lost. Lifting the fence there would re-open the id
   * for binding for ever, which is the whole finding.
   */
  it('keeps the fence when a failed delete turns out to have landed', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const destroyed = fakeDestroyedPrincipals();
    const realm = adoptedAccount();
    realm.deleteUser = jest.fn(async () => ({
      success: false as const,
      degraded: true,
      reason: 'keycloak_user_delete_error',
    })) as unknown as typeof realm.deleteUser;
    let reads = 0;
    const readable = realm.readUserAccount;
    realm.readUserAccount = jest.fn(async (...args: unknown[]) => {
      reads += 1;
      // Read 1 is `revoke`'s own already-set-up check and must see the account; read 2 is the
      // drop check, by which time it is gone.
      return reads === 1
        ? (readable as unknown as (...a: unknown[]) => Promise<unknown>)(...args)
        : { success: true as const, found: false as const };
    }) as unknown as typeof realm.readUserAccount;
    const { service } = build(model, fakeKeycloak(realm), fakeBindings(), destroyed);

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({ success: false });
    expect(destroyed.rows.map((row) => row.principalId)).toEqual([USER_ID]);
  });

  /**
   * AND THE PULL MUST NAME THE UNBOUND IDS, NOT ONLY THE STAMPS IT OBSERVED. Two entries can share
   * a stamp — that is the same-millisecond collision `$push` exists for — and one of them can be a
   * CONFIRMED orphan while the other is settled. Retiring by stamp alone would take the confirmed
   * one with it, which is the worst possible loss: evidence somebody has already proved.
   *
   * The two entries are seeded with one shared `Date` so the collision is certain rather than hoped
   * for, and `kc-bound` is the one with a binding against it.
   */
  it('retires the settled entry and keeps the bound one when both share a stamp', async () => {
    const stamp = new Date(Date.now() - ORPHAN_CANDIDATE_GRACE_MS - 1_000);
    const model = fakeInvitationModel([
      pendingRow({
        status: 'revoked',
        orphanCandidates: [
          { attemptId: 'attempt-settled', userId: 'kc-settled', recordedAt: stamp },
          { attemptId: 'attempt-bound', userId: 'kc-bound', recordedAt: stamp },
        ],
      }),
    ]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()), fakeBindings(['kc-bound']));

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      degraded: true,
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    expect(candidateIds(model.rows[0])).toEqual(['kc-bound']);
  });

  /**
   * A BINDING COUNT THAT CANNOT BE MADE IS NOT EVIDENCE OF NO ORPHAN, and the sweep's half of that
   * rule was uncovered — `assertNoAuthorizationState`'s fail-closed limb had a test, the sweep's
   * did not, so reading an unanswerable count as zero reddened nothing. Reading it as zero is the
   * worse direction: it both hides the orphan and retires the only record of it.
   */
  it('reports an orphan it could not count, and keeps the candidate', async () => {
    const model = fakeInvitationModel([
      pendingRow({
        status: 'revoked',
        orphanCandidates: [orphanCandidate('kc-destroyed', ORPHAN_CANDIDATE_GRACE_MS + 1_000)],
      }),
    ]);
    const bindings = {
      countDocuments: jest.fn((_filter: { principalId?: string }) => ({
        exec: async (): Promise<number> => {
          throw new Error('bindings unavailable');
        },
      })),
    };
    const { service } = build(model, fakeKeycloak(adoptedAccount()), bindings);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      degraded: true,
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    expect(candidateIds(model.rows[0])).toEqual(['kc-destroyed']);
  });

  /**
   * ROUND-8 MEDIUM, AND IT REVERSES WHAT ROUNDS 6 AND 7 ASSERTED HERE. Their test pinned that a
   * full backlog REFUSES the next destructive call, on the ground that dropping an entry throws
   * away evidence. Cross-engine review measured what that costs: at the bound a resend refuses AND
   * a revoke refuses, nothing in this service can clear the list, and the invitation frozen that
   * way is the tenant's FIRST administrator. A tenant that cannot be set up is worse than a stale
   * diagnostic entry, and the entry is no longer the protection anyway — the destroyed UUID is
   * fenced permanently in `iam_destroyed_principals`, so a dropped entry costs the report and not
   * the refusal that stops the orphan.
   *
   * The assertion is deliberately in four parts, because "it proceeded" alone would be satisfied by
   * a bound that had simply stopped working: the list is still AT the bound, the oldest entry is
   * the one that went, this call's entry took its place, and the id it destroyed is still fenced.
   */
  it('drops the oldest candidate rather than stranding onboarding at a full backlog', async () => {
    const model = fakeInvitationModel([
      pendingRow({
        // All bound, so none of them is settled and none can be pruned. Aged past the grace so the
        // outcome cannot be an artifact of the grace holding them.
        orphanCandidates: Array.from({ length: INVITATION_MAX_ORPHAN_CANDIDATES }, (_unused, at) =>
          orphanCandidate(`kc-orphan-${at}`, ORPHAN_CANDIDATE_GRACE_MS + 1_000),
        ),
      }),
    ]);
    // Marked, so the adoption gate passes and this reaches the recycle rather than refusing.
    const realm = fakeRealm(USER_ID, ['UPDATE_PASSWORD'], false, true);
    const destroyed = fakeDestroyedPrincipals();
    const { service, keycloak } = build(
      model,
      fakeKeycloak(realm),
      // Every recorded orphan still has a binding; the account being recycled has none, so the
      // pre-delete guard passes and this reaches the backlog check rather than stopping short.
      fakeBindings(
        Array.from(
          { length: INVITATION_MAX_ORPHAN_CANDIDATES },
          (_unused, at) => `kc-orphan-${at}`,
        ),
      ),
      destroyed,
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
    // Still bounded: the oldest went, this call's entry took its place, and the list did not grow.
    const held = candidateIds(model.rows[0]);
    expect(held).toHaveLength(INVITATION_MAX_ORPHAN_CANDIDATES);
    expect(held).not.toContain('kc-orphan-0');
    expect(held[held.length - 1]).toBe(USER_ID);
    // AND THE DESTROYED ID IS STILL FENCED, which is the only reason dropping a report is
    // acceptable. A binding written against it is still refused by `IamService.upsertBinding`.
    expect(destroyed.rows.map((row) => row.principalId)).toContain(USER_ID);
  });

  /**
   * ROUND-8 MEDIUM, THE OTHER HALF. Round 7 read the count, checked it against the bound, and then
   * pushed UNCONDITIONALLY, so concurrent callers could all observe seven and all push past eight —
   * cross-engine review's exact finding, and it is right that a check followed by an unconditional
   * write is not a bound. The size test is now inside the `$push` filter
   * (`orphanCandidates.<MAX-1>: { $exists: false }`), so the two are one document operation.
   *
   * The fixture is that schedule made deterministic: the row is seeded one short of the bound and
   * TWO recycles are driven through it. Under a read-then-write bound both observe room and both
   * append, taking the list to MAX+1.
   */
  it('cannot be pushed past the bound by a second caller that observed room', async () => {
    const model = fakeInvitationModel([
      pendingRow({
        orphanCandidates: Array.from(
          { length: INVITATION_MAX_ORPHAN_CANDIDATES - 1 },
          (_unused, at) => orphanCandidate(`kc-orphan-${at}`, ORPHAN_CANDIDATE_GRACE_MS + 1_000),
        ),
      }),
    ]);
    const bound = Array.from(
      { length: INVITATION_MAX_ORPHAN_CANDIDATES - 1 },
      (_unused, at) => `kc-orphan-${at}`,
    );
    const { service } = build(
      model,
      fakeKeycloak(fakeRealm(USER_ID, ['UPDATE_PASSWORD'], false, true)),
      fakeBindings(bound),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });
    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });

    expect(model.rows[0].orphanCandidates ?? []).toHaveLength(INVITATION_MAX_ORPHAN_CANDIDATES);
  });

  /**
   * AND THE BOUND MUST NOT BITE ON EVIDENCE THAT IS ALREADY SETTLED. Candidates past their grace
   * with nothing bound to them are pruned before the backlog is counted, so a busy address does
   * not accumulate its way into a permanent refusal.
   */
  it('prunes settled candidates before deciding the backlog is full', async () => {
    const model = fakeInvitationModel([
      pendingRow({
        orphanCandidates: Array.from({ length: INVITATION_MAX_ORPHAN_CANDIDATES }, (_unused, at) =>
          orphanCandidate(`kc-settled-${at}`, ORPHAN_CANDIDATE_GRACE_MS + 1_000),
        ),
      }),
    ]);
    const { service, keycloak } = build(model, fakeKeycloak(adoptedAccount()), fakeBindings());

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
    // The eight settled ones are gone and only the id this call destroyed is left.
    expect(candidateIds(model.rows[0])).toEqual([USER_ID]);
  });

  /**
   * MEDIUM: the throttle stranded the invitation at the cap. Recovery used to be recognised only
   * when `createUser` reported `created: true`, so a resend that built the replacement and then
   * died before mailing was adopted by the next call as `created: false`, counted as one more
   * resend, and refused — a permanent dead end reached without a single extra link having been
   * mailed. The bound counts links that WERE mailed; this generation mailed none.
   */
  it('repairs a generation that never mailed, even sitting at the resend bound', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow({ resendCount: INVITATION_MAX_RESENDS, linkMailed: false })]),
      fakeKeycloak(adoptedAccount()),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
  });

  /** And the throttle still bites when the previous generation really did mail its link. */
  it('still refuses at the bound when the last generation mailed', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow({ resendCount: INVITATION_MAX_RESENDS, linkMailed: true })]),
      fakeKeycloak(adoptedAccount()),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.resendLimit });
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
  });

  /**
   * RECOVERY IS NOT A RESEND. A send at the bound that claimed the row, deleted the account and
   * then failed to rebuild it leaves a row naming an account that is gone. Round 3 checked the
   * bound before it looked at Keycloak, so the next call refused on the count and the tenant was
   * stranded with no administrator until the invitation expired.
   */
  it('rebuilds an invitation whose account is missing even at the resend bound', async () => {
    const { service, keycloak, model } = build(
      fakeInvitationModel([pendingRow({ resendCount: INVITATION_MAX_RESENDS })]),
      // The address is free: the crash between the delete and the create left it that way.
      fakeKeycloak(fakeRealm(null)),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true });
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
    // Nothing was recycled — there was nothing there to retire.
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    expect(model.rows[0].userId).not.toBe(USER_ID);
  });

  /**
   * DECLARED RESIDUE, pinned so it stays the shape that is declared rather than drifting into a
   * worse one. If Keycloak dies between the delete and the create, the row names an account that
   * is gone and NOTHING has been mailed — the send is downstream of both. The failure is returned,
   * not swallowed.
   */
  it('reports the failure and mails nothing when the account cannot be rebuilt', async () => {
    const adopted = adoptedAccount();
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak({
        ...adopted,
        createUser: jest
          .fn()
          .mockImplementationOnce(adopted.createUser)
          .mockResolvedValue({
            success: false as const,
            degraded: true,
            reason: 'keycloak_user_create_failed_503',
          }),
      }),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: 'keycloak_user_create_failed_503' });
    expect(keycloak.deleteUser).toHaveBeenCalledTimes(1);
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
  });

  /**
   * THE WORST THING THIS SERVICE COULD DO, and the stored row cannot rule it out. Acceptance is
   * observed on read, so a row stays `pending` after the human has already set their password.
   * Round 1 consulted only that row, so a retry or an operator resend mailed a fresh
   * `UPDATE_PASSWORD` link to a WORKING ADMINISTRATOR — a password reset nobody asked for.
   */
  it('refuses to mail another password link to an administrator who has already set one up', async () => {
    const { service, model, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(adoptedAccount([])),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.alreadyAccepted });
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    // AND IT MUST NOT DELETE THEM EITHER. This guard was round 2's protection against mailing a
    // working administrator a password reset; it is now also the only thing standing between a
    // resend and deleting that administrator's account. Both consequences are pinned here.
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    // And the aggregate stops lying the moment it is caught out.
    expect(model.rows[0].status).toBe('accepted');
  });

  /** Fails closed: a read that could not be made is not evidence the account is untouched. */
  it('will not mail a link on a Keycloak read it could not make', async () => {
    const { service, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak({
        ...adoptedAccount(),
        readUserAccount: jest.fn(async () => ({
          success: false as const,
          degraded: true,
          reason: 'keycloak_user_fetch_error',
        })),
      }),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: 'keycloak_user_fetch_error' });
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
  });

  /** The account this service just created provably still carries the action it just asked for. */
  it('does not re-read an account it created in the same call', async () => {
    const { service, keycloak } = build();

    await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(keycloak.readUserAccount).not.toHaveBeenCalled();
    expect(keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
  });

  /**
   * A THROTTLE, and the test says so because the constant now does. Recycling means one link is
   * redeemable however many sends happen, so this bounds mail volume at a human's inbox and at
   * the realm's relay — not the number of live credentials. It still clears with the window
   * rather than becoming a dead end.
   */
  it('stops minting links at the resend bound, and the bound clears when they all expire', async () => {
    const capped = build(
      fakeInvitationModel([pendingRow({ resendCount: INVITATION_MAX_RESENDS })]),
      fakeKeycloak(adoptedAccount()),
    );
    await expect(
      capped.service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.resendLimit });
    expect(capped.keycloak.sendActionsEmail).not.toHaveBeenCalled();

    const elapsed = build(
      fakeInvitationModel([
        pendingRow({
          resendCount: INVITATION_MAX_RESENDS,
          expiresAt: new Date(Date.now() - 1000),
        }),
      ]),
      fakeKeycloak(adoptedAccount()),
    );
    await expect(
      elapsed.service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: true, resendCount: 0 });
    expect(elapsed.keycloak.sendActionsEmail).toHaveBeenCalledTimes(1);
  });

  it('refuses an email or a role it cannot put in a realm URL', async () => {
    const { service, keycloak } = build();

    await expect(
      service.invite({ tenantId: TENANT, email: 'not-an-email', role: 'admin' }),
    ).resolves.toMatchObject({ reason: INVITATION_REASONS.invalidEmail });
    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: '../../master' }),
    ).resolves.toMatchObject({ reason: INVITATION_REASONS.invalidRole });
    expect(keycloak.createUser).not.toHaveBeenCalled();
  });
});

describe('the invitation lifecycle the saga reads', () => {
  it('reports accepted once the outstanding password action is gone and a password exists', async () => {
    const keycloak = fakeKeycloak({
      readUserAccount: jest.fn(async () => ({
        success: true as const,
        found: true as const,
        enabled: true,
        requiredActions: [],
        hasPasswordCredential: true,
      })),
    });
    const { service, model } = build(fakeInvitationModel([pendingRow()]), keycloak);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      status: 'accepted',
    });
    expect(model.rows[0].status).toBe('accepted');
  });

  /**
   * HIGH: THE SEEDED-ADDRESS COLLISION, and the previous round wrote it off as a thing L2 could
   * not defend against. It can.
   *
   * The chart's Keycloak bootstrap Job is a post-UPGRADE hook, so it can land at any moment inside
   * a pending invitation's life, and it PUTs `enabled: true, requiredActions: []` over any account
   * whose username or email matches one it seeds. Round 4 derived acceptance from that action
   * being gone and nothing else, so a deploy manufactured the one state the saga treats as "this
   * tenant has a working administrator" — with nobody having opened the link.
   *
   * MEASURED against the pinned Keycloak 24.0.4 (`.review-scratch/l2inv-r5/ownership-probe.txt`),
   * the two are separable by exactly one fact, and it is NOT the obvious one:
   *
   *   redeeming the link         requiredActions []   emailVerified true   credentials ['password']
   *   the hook's PUT             requiredActions []   emailVerified true   credentials []
   *
   * So `emailVerified` discriminates nothing and the credential discriminates completely.
   */
  it('will not call a hook-cleared action an acceptance, because no password was ever set', async () => {
    const keycloak = fakeKeycloak({
      readUserAccount: jest.fn(async () => ({
        success: true as const,
        found: true as const,
        enabled: true,
        // Exactly what the bootstrap hook's PUT leaves behind.
        requiredActions: [],
        emailVerified: true,
        hasPasswordCredential: false,
      })),
    });
    const { service, model } = build(fakeInvitationModel([pendingRow()]), keycloak);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'pending',
      degraded: true,
      reason: INVITATION_REASONS.tampered,
    });
    // And nothing was written: an outage or a deploy may not settle an invitation.
    expect(model.rows[0].status).toBe('pending');
  });

  /** The same discrimination on the two write paths, so neither can be talked into acting on it. */
  it('refuses to resend onto, or revoke, an account whose action something else cleared', async () => {
    const tampered = () => adoptedAccount([], false);
    const resend = build(fakeInvitationModel([pendingRow()]), fakeKeycloak(tampered()));
    await expect(
      resend.service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.tampered });
    expect(resend.keycloak.deleteUser).not.toHaveBeenCalled();
    expect(resend.keycloak.sendActionsEmail).not.toHaveBeenCalled();
    expect(resend.model.rows[0].status).toBe('pending');

    const revoke = build(fakeInvitationModel([pendingRow()]), fakeKeycloak(tampered()));
    await expect(revoke.service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: false,
      reason: INVITATION_REASONS.tampered,
    });
    expect(revoke.keycloak.deleteUser).not.toHaveBeenCalled();
    expect(revoke.model.rows[0].status).toBe('pending');
  });

  it('reports expired once the recorded expiry has passed and the action is still outstanding', async () => {
    const stale = pendingRow({ expiresAt: new Date(Date.now() - 1000) });
    const { service, model } = build(fakeInvitationModel([stale]));

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({ status: 'expired' });
    expect(model.rows[0].status).toBe('expired');
  });

  /**
   * FAIL-CLOSED. A Keycloak outage is not evidence of anything. The previous status is returned
   * marked degraded and NOTHING is persisted — an outage that could write `accepted` would hand a
   * tenant an administrator nobody ever proved exists, and one that could write `expired` would
   * burn a live invitation.
   */
  it('does not decide anything from a Keycloak read it could not make', async () => {
    const keycloak = fakeKeycloak({
      readUserAccount: jest.fn(async () => ({
        success: false as const,
        degraded: true,
        reason: 'keycloak_user_fetch_error',
      })),
    });
    const stale = pendingRow({ expiresAt: new Date(Date.now() - 1000) });
    const { service, model } = build(fakeInvitationModel([stale]), keycloak);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'pending',
      degraded: true,
      reason: 'keycloak_user_fetch_error',
    });
    expect(model.rows[0].status).toBe('pending');
  });

  it('says so rather than guessing when the account has been deleted', async () => {
    const keycloak = fakeKeycloak({
      readUserAccount: jest.fn(async () => ({ success: true as const, found: false as const })),
    });
    const { service, model } = build(fakeInvitationModel([pendingRow()]), keycloak);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'pending',
      degraded: true,
      reason: 'invitation_account_missing',
    });
    expect(model.rows[0].status).toBe('pending');
  });

  it('refuses a status read for an address nobody invited', async () => {
    const { service } = build();

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      success: false,
      reason: INVITATION_REASONS.notFound,
    });
  });
});

describe('revoking an invitation', () => {
  /**
   * REVOKED MEANS THE LINK IS DEAD, UNCONDITIONALLY. Round 3 revoked by setting `enabled: false`,
   * which depends on a flag another process rewrites: the chart's Keycloak bootstrap Job is a
   * post-upgrade hook that PUTs `enabled: true, requiredActions: []` over the accounts it seeds,
   * so a deploy inside the link's remaining lifespan made a revoked link redeemable again.
   * Deleting the account removes the UUID the action token names, and no deploy re-creates a UUID.
   */
  it('kills the link by deleting the account, so no later deploy can bring it back', async () => {
    const { service, model, keycloak } = build(fakeInvitationModel([pendingRow()]));

    await expect(service.revoke(TENANT, EMAIL, 'operator-1')).resolves.toMatchObject({
      success: true,
      status: 'revoked',
    });
    expect(keycloak.deleteUser).toHaveBeenCalledWith(TENANT, USER_ID);
    expect(keycloak.disableUser).not.toHaveBeenCalled();
    expect(model.rows[0].status).toBe('revoked');
  });

  /**
   * A FAILED DELETE MUST NOT LEAVE THE AGGREGATE SAYING `revoked`, and round 4's did. The row is
   * still claimed BEFORE the delete — a caller that lost the fence must not already have destroyed
   * an account — but it is claimed as `revoking`, an in-flight state, and only settles once the
   * delete has answered. Round 4 recorded `revoked` first, so a failed delete produced an operator
   * looking at a settled revocation over a link that still worked, and `status` short-circuited on
   * that stored value and repeated it.
   */
  it('does not claim revoked while the delete that enforces it has failed', async () => {
    const keycloak = fakeKeycloak({
      deleteUser: jest.fn(async () => ({
        success: false as const,
        degraded: true,
        reason: 'keycloak_user_delete_failed_503',
      })),
    });
    const { service, model } = build(fakeInvitationModel([pendingRow()]), keycloak);

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: false,
      reason: 'keycloak_user_delete_failed_503',
    });
    expect(model.rows[0].status).toBe('revoking');
    // And the read path says so too, rather than reporting a settled revocation.
    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'revoking',
      degraded: true,
      reason: INVITATION_REASONS.revocationIncomplete,
    });

    keycloak.deleteUser.mockResolvedValue({ success: true } as never);
    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      status: 'revoked',
    });
    expect(keycloak.deleteUser).toHaveBeenCalledTimes(2);
    expect(model.rows[0].status).toBe('revoked');
  });

  /**
   * Revoke now RE-READS Keycloak instead of trusting the stored status, because acceptance is
   * observed on read: a row sits at `pending` after the human has set their password. Round 3
   * disabled that account, which was reversible; deleting it would not be, so the read is the
   * thing that keeps `revoke` off a working administrator.
   */
  it('will not delete an administrator whose row is still pending but who has already set up', async () => {
    const { service, model, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(adoptedAccount([])),
    );

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: false,
      reason: INVITATION_REASONS.alreadyAccepted,
    });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    expect(model.rows[0].status).toBe('accepted');
  });

  /** Same guard as the recycle: revoke must not orphan a binding either. */
  it('refuses to delete an account something has already been authorised against', async () => {
    const { service, model, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(),
      fakeBindings([USER_ID]),
    );

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: false,
      reason: INVITATION_REASONS.accountInUse,
    });
    expect(keycloak.deleteUser).not.toHaveBeenCalled();
    // Unfinished, not settled: nothing was deleted, so nothing may claim the link is dead.
    expect(model.rows[0].status).toBe('revoking');
  });

  /**
   * The same lost race as the recycle's, but the answer differs and deliberately so: here the
   * delete IS the operator's intent, so a binding that landed in the window does not undo the
   * revocation. Telling them the revoke failed when the account is provably gone would send them
   * hunting a live link that does not exist. It settles AND names the orphan.
   */
  it('settles the revocation and still names a binding written while it was deleting', async () => {
    let counted = 0;
    const bindings = {
      countDocuments: jest.fn((_filter: { principalId?: string }) => ({
        exec: async (): Promise<number> => {
          counted += 1;
          return counted === 1 ? 0 : 1;
        },
      })),
    };
    const { service, model, keycloak } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(),
      bindings,
    );

    await expect(service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      success: true,
      status: 'revoked',
      degraded: true,
      reason: INVITATION_REASONS.bindingOrphaned,
    });
    expect(keycloak.deleteUser).toHaveBeenCalledTimes(1);
    expect(model.rows[0].status).toBe('revoked');
  });

  /**
   * A revoke whose delete has not landed must not be racked by a resend rebuilding the account
   * underneath it. `revoking` refuses on the same reason as `revoked`, because the operator's
   * decision has already been taken and claimed — re-inviting stays an explicit act on both.
   */
  it('will not resend onto an invitation whose revocation is still in flight', async () => {
    const { service, keycloak } = build(fakeInvitationModel([pendingRow({ status: 'revoking' })]));
    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.revoked });
    expect(keycloak.createUser).not.toHaveBeenCalled();
  });

  it('will not re-invite a revoked address, and will not revoke a working administrator', async () => {
    const revoked = build(fakeInvitationModel([pendingRow({ status: 'revoked' })]));
    await expect(
      revoked.service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ reason: INVITATION_REASONS.revoked });
    expect(revoked.keycloak.createUser).not.toHaveBeenCalled();

    const accepted = build(fakeInvitationModel([pendingRow({ status: 'accepted' })]));
    await expect(accepted.service.revoke(TENANT, EMAIL)).resolves.toMatchObject({
      reason: INVITATION_REASONS.alreadyAccepted,
    });
    expect(accepted.keycloak.deleteUser).not.toHaveBeenCalled();
  });

  it('audits every transition it makes', async () => {
    const { service, audit } = build(fakeInvitationModel([pendingRow()]));

    await service.revoke(TENANT, EMAIL, 'operator-1');

    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        actorId: 'operator-1',
        action: 'iam.invitation.revoked',
        decision: 'allow',
      }),
    );
    // The recipient's address is personal data and a policy-audit row is read cross-tenant.
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(EMAIL);
  });
});

/**
 * THE AGGREGATE IS FENCED, and `rev` is the fence rather than `status`.
 *
 * Every one of these is an ordinary two-caller race, not an exotic one, and round 1 lost all of
 * them: it issued unconditional writes and discarded the compare-and-set result. The pattern each
 * test uses is the same — a Keycloak call that the service awaits BETWEEN reading the row and
 * writing it is where the competing writer lands, which is exactly where a real one would.
 */
describe('two callers racing the same invitation', () => {
  /**
   * The counterexample sol supplied. Status reads a row whose recorded expiry has passed and
   * decides `expired`; a resend lands first and gives the row a FRESH link and a new expiry.
   * Filtering the write on `status: 'pending'` still matched — so the database said `expired`
   * while a live link was in the recipient's inbox and nothing would ever mail another.
   */
  it('does not bury a resend that won the race under a stale expiry decision', async () => {
    const model = fakeInvitationModel([
      pendingRow({ expiresAt: new Date(Date.now() - 1000), rev: 0 }),
    ]);
    const keycloak = fakeKeycloak({
      readUserAccount: jest.fn(async () => {
        // The competing resend commits here: new link, new expiry, fence advanced.
        model.rows[0] = {
          ...model.rows[0],
          rev: 1,
          resendCount: 1,
          expiresAt: new Date(Date.now() + 3600 * 1000),
        };
        return {
          success: true as const,
          found: true as const,
          enabled: true,
          requiredActions: ['UPDATE_PASSWORD'],
        };
      }),
    });
    const { service, audit } = build(model, keycloak);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      degraded: true,
      reason: INVITATION_REASONS.conflict,
    });
    expect(model.rows[0].status).toBe('pending');
    // And it audited nothing, because nothing happened. Round 1 would have written the trail.
    expect(audit.record).not.toHaveBeenCalled();
  });

  /**
   * Acceptance versus revoke. Status observes the password action gone and decides `accepted`;
   * a revoke commits first. Unfenced, status overwrote a revocation and audited an acceptance
   * that never happened — the audit trail and the aggregate disagreeing about the same instant.
   */
  it('does not audit an acceptance that a revoke had already beaten', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const keycloak = fakeKeycloak({
      readUserAccount: jest.fn(async () => {
        model.rows[0] = { ...model.rows[0], rev: 1, status: 'revoked' };
        return {
          success: true as const,
          found: true as const,
          enabled: true,
          requiredActions: [],
          hasPasswordCredential: true,
        };
      }),
    });
    const { service, audit } = build(model, keycloak);

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      reason: INVITATION_REASONS.conflict,
    });
    expect(model.rows[0].status).toBe('revoked');
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('iam.invitation.accepted');
  });

  /**
   * Revoke versus resend, and this is why the row is written BEFORE the mail. A resend that lost
   * the fence refuses at the write, so the losing caller never reaches `sendActionsEmail` — no
   * link is minted for an invitation somebody else has just revoked.
   */
  it('refuses a resend that lost the race instead of mailing on it', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const adopted = adoptedAccount();
    const keycloak = fakeKeycloak({
      ...adopted,
      readUserAccount: jest.fn(async () => {
        model.rows[0] = { ...model.rows[0], rev: 1, status: 'revoked' };
        return {
          success: true as const,
          found: true as const,
          enabled: true,
          requiredActions: ['UPDATE_PASSWORD'],
        };
      }),
    });
    const { service } = build(model, keycloak);

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.conflict });
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    expect(model.rows[0].status).toBe('revoked');
  });

  /** Two first invitations for the same address: one inserts, the other refuses without mailing. */
  it('lets only one of two simultaneous first invitations mint a link', async () => {
    const model = fakeInvitationModel();
    const keycloak = fakeKeycloak({
      createUser: jest.fn(async () => {
        model.rows.push(pendingRow({ rev: 7 }));
        return { success: true as const, userId: USER_ID, created: true, enabled: true };
      }),
    });
    const { service } = build(model, keycloak);

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ success: false, reason: INVITATION_REASONS.conflict });
    expect(keycloak.sendActionsEmail).not.toHaveBeenCalled();
    expect(model.rows).toHaveLength(1);
    expect(model.rows[0].rev).toBe(7);
  });

  /**
   * `pack-04` requires every transition audited, and audit and aggregate live in two places with
   * no transaction between them. The debt is written in the SAME conditional update as the status
   * change, so a transition can never be durable without it, and the next read pays it.
   */
  it('records the audit it owes when the trail is down, and pays it on the next read', async () => {
    const model = fakeInvitationModel([pendingRow()]);
    const audit = { record: jest.fn(async () => Promise.reject(new Error('policy-audit down'))) };
    const service = new TenantInvitationService(
      model as never,
      fakeBindings() as never,
      fakeDestroyedPrincipals() as never,
      fakeKeycloak() as never,
      fakeIam() as never,
      audit as never,
    );

    await expect(service.revoke(TENANT, EMAIL, 'operator-1')).resolves.toMatchObject({
      status: 'revoked',
    });
    // The transition is durable and the row says out loud that its audit never landed.
    expect(model.rows[0]).toMatchObject({ status: 'revoked', auditPending: 'revoked' });

    audit.record.mockImplementation(async () => undefined as never);
    await service.status(TENANT, EMAIL);

    expect(audit.record).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'iam.invitation.revoked' }),
    );
    expect(model.rows[0].auditPending).toBeNull();
  });
});

/**
 * PACK 04's OWN OUTCOME — "the user lands in their workspace" — AND THE ONE STEP THAT WAS MISSING.
 *
 * Redeeming the link ends with a Keycloak account holding a realm role. A realm role is not a
 * product permission anywhere in this platform: `oidc.guard.ts` reads `realm_access.roles` into
 * `req.user.roles` and reads permissions from a `permissions` claim that no protocol mapper here
 * emits, and `permissions.guard.ts` grants on token permissions plus the ones IAM resolves from
 * `iam_principal_bindings`. So before this lane the invited administrator authenticated and was
 * then refused on every protected route.
 */
describe('the administrator binding that makes an accepted invitation usable', () => {
  /** The realm as it looks the instant a human finishes setting their password. */
  const redeemed = () =>
    fakeKeycloak({
      readUserAccount: jest.fn(async () => ({
        success: true as const,
        found: true as const,
        enabled: true,
        requiredActions: [],
        hasPasswordCredential: true,
      })),
    });

  it('binds the accepted administrator to the tenant admin role, globally, and to nothing else', async () => {
    const iam = fakeIam(['prod.admin']);
    const { service, model } = build(
      fakeInvitationModel([pendingRow()]),
      redeemed(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'accepted',
      adminBindingPending: false,
    });

    // The WHOLE call, not a subset: WHAT is granted is as much the point as that something was. A
    // permission list here would be the grant nobody authorised — the role's content is decided by
    // `iam.tenant.bootstrap-roles` from the tenant's entitlement, and this names the role only.
    expect(iam.calls).toEqual([
      {
        input: {
          principalType: 'user',
          principalId: USER_ID,
          roleId: 'prod.admin',
          scope: 'global',
        },
        tenantId: TENANT,
        actorId: 'tenant-invitation-acceptance',
      },
    ]);
    expect(model.rows[0].adminBindingPending).toBe(false);
  });

  it('grants a viewer invitation the viewer role, not the administrator one', async () => {
    const iam = fakeIam(['prod.admin', 'prod.viewer']);
    const { service } = build(
      fakeInvitationModel([pendingRow({ role: 'viewer' })]),
      redeemed(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await service.status(TENANT, EMAIL);

    expect(iam.calls).toHaveLength(1);
    expect(iam.calls[0].input.roleId).toBe('prod.viewer');
  });

  /**
   * The state of every cell today: `iam.tenant.bootstrap-roles` is inert until something provides
   * `ENTITLEMENT_SNAPSHOT_READER` (`contract-requests/l2-2.md`), so no saga-provisioned tenant has
   * a `prod.admin` row and `IamService.upsertBinding` refuses. NOTHING is invented in its place —
   * the debt survives and the reply says the administrator cannot use the product yet.
   */
  it('grants nothing when the tenant has no admin role, and says so on the reply', async () => {
    const iam = fakeIam();
    const { service, model } = build(
      fakeInvitationModel([pendingRow()]),
      redeemed(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'accepted',
      adminBindingPending: true,
    });
    expect(model.rows[0].adminBindingPending).toBe(true);
    // Refused, not skipped. Whether the role exists is IAM's answer to give; a caller that decided
    // it for itself would be a second copy of that rule.
    expect(iam.upsertBinding).toHaveBeenCalledTimes(1);
  });

  /**
   * THE REASON THE DEBT IS DURABLE AT ALL. The event that unblocks it is a DEPLOY or a saga step,
   * not a retry a second later, and nothing reads a settled invitation again on its own — which is
   * why `TenantInvitationReconciler` selects on this marker.
   */
  it('completes the binding by itself the first time the role exists', async () => {
    const roles: string[] = [];
    const iam = fakeIam(roles);
    const { service, model } = build(
      fakeInvitationModel([pendingRow()]),
      redeemed(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      adminBindingPending: true,
    });

    roles.push('prod.admin');
    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'accepted',
      adminBindingPending: false,
    });
    expect(model.rows[0].adminBindingPending).toBe(false);

    // And it stops asking once the debt is paid, so a settled row is not a permanent write loop.
    await service.status(TENANT, EMAIL);
    expect(iam.upsertBinding).toHaveBeenCalledTimes(2);
  });

  /**
   * `invite` validates the role against `REALM_ROLE_NAME_PATTERN`, not against an enum, so a realm
   * role outside the two the platform provisions is reachable. Inventing a tenant role for it is
   * the grant nobody authorised in its purest form.
   */
  it('grants nothing for a realm role that names no tenant role', async () => {
    const iam = fakeIam(['prod.admin', 'prod.viewer']);
    const { service, model } = build(
      fakeInvitationModel([pendingRow({ role: 'auditor' })]),
      redeemed(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      adminBindingPending: true,
    });
    expect(iam.upsertBinding).not.toHaveBeenCalled();
    expect(model.rows[0].adminBindingPending).toBe(true);
  });

  /**
   * The account a `pending` invitation names is disposable — every resend deletes it and recreates
   * it with a fresh UUID — so a binding written before acceptance is orphaned by the next resend,
   * and it hands authorization to an account nobody has proved they control.
   */
  it('writes no binding for an invitation nobody has accepted', async () => {
    const iam = fakeIam(['prod.admin']);
    const { service } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({ status: 'pending' });
    await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(iam.upsertBinding).not.toHaveBeenCalled();
  });

  /**
   * **THE PRIVILEGE ESCALATION, DRIVEN AS A SCHEDULE RATHER THAN ASSERTED AS A RULE.**
   *
   * Cross-engine review measured it and ruled the lane `block` on it. The row's `role` is the sole
   * authority `convergeAdminBinding` reads, and `invite` used to rewrite it to the newly requested
   * role AT THE CLAIM — before `recycleAccount` deletes the account whose link is in somebody's
   * inbox, which is the only thing that retires that link.
   *
   * So: a `viewer` invitation is live. An operator resends asking for `admin`. The resend claims the
   * row and stops just short of the delete — here, inside the binding count `assertNoAuthorizationState`
   * makes, which is after the claim and strictly before anything destructive. The invited human, who
   * has had the viewer link all along, opens it and sets a password. `status` observes a redemption,
   * records `accepted`, and binds them to whatever the row says.
   *
   * WHAT MUST BE TRUE: they redeemed a viewer link, so they get `prod.viewer`. Nothing about that
   * schedule requires two operators, a crash, or an unusual deployment — one resend and one human
   * opening the mail they already had is the whole of it.
   */
  it('binds the role the live link was issued under, not one a paused resend asked for', async () => {
    const iam = fakeIam(['prod.admin', 'prod.viewer']);
    let redeemed = false;
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const keycloak = fakeKeycloak({
      // The address is taken, so the resend ADOPTS and must recycle. This is the only branch in
      // which a link minted under the old role can still be alive.
      createUser: jest.fn(async () => ({
        success: true as const,
        userId: USER_ID,
        created: false,
        enabled: true,
      })),
      readUserAccount: jest.fn(async () => ({
        success: true as const,
        found: true as const,
        enabled: true,
        requiredActions: redeemed ? [] : ['UPDATE_PASSWORD'],
        hasPasswordCredential: redeemed,
        // Ours to recycle, so the resend gets past `assertOwnsAdoptedAccount` and the schedule is
        // reachable rather than refused for an unrelated reason.
        ownershipMarked: true,
      })),
    });
    const bindings = fakeBindings();
    // THE PAUSE POINT, and it is chosen rather than convenient: `assertNoAuthorizationState` runs
    // after the claim has already rewritten the row and before `recycleAccount` issues its DELETE,
    // so the viewer link is provably still redeemable for the whole of the window this holds open.
    bindings.countDocuments.mockImplementationOnce(() => ({
      exec: async () => {
        await held;
        return 0;
      },
    }));
    const { service, model } = build(
      fakeInvitationModel([pendingRow({ role: 'viewer' })]),
      keycloak,
      bindings,
      fakeDestroyedPrincipals(),
      iam,
    );

    const resend = service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });
    while (!bindings.countDocuments.mock.calls.length) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    redeemed = true;
    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({ status: 'accepted' });

    expect(iam.calls.map((call) => call.input.roleId)).toEqual(['prod.viewer']);
    expect(model.rows[0].role).toBe('viewer');

    // The resend then loses its fence to the acceptance and mails nothing, which is the existing
    // behaviour and not what this test is about — awaited so the run leaves nothing in flight.
    release();
    await expect(resend).resolves.toMatchObject({ reason: INVITATION_REASONS.conflict });
  });

  /**
   * THE OTHER HALF, AND WITHOUT IT THE FIX ABOVE COULD BE "NEVER CHANGE THE ROLE". A resend that
   * completes DOES change it: the restamp that re-points `userId` at the rebuilt account carries the
   * new role, because that is the first instant at which no link issued under the old one survives.
   */
  it('adopts the newly requested role once the recycle has retired the old link', async () => {
    const { service, model, keycloak } = build(
      fakeInvitationModel([pendingRow({ role: 'viewer' })]),
      fakeKeycloak(fakeRealm(USER_ID, ['UPDATE_PASSWORD'], false, true)),
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ role: 'admin' });

    expect(model.rows[0].role).toBe('admin');
    // The realm role converges to the same value, so the row and Keycloak agree about the account
    // the new link is mailed for.
    expect(keycloak.setRealmRoles).toHaveBeenCalledWith(TENANT, model.rows[0].userId, ['admin']);
    expect(model.rows[0].userId).not.toBe(USER_ID);
  });

  /**
   * A row that reached `accepted` through the RESEND path — the account was already set up when an
   * operator pressed resend — owes the same binding as one that reached it through a read. The
   * marker is written by `transition`, so all three callers get it without any of them knowing.
   */
  it('owes the binding however the invitation reached accepted', async () => {
    const iam = fakeIam(['prod.admin']);
    const { service, model } = build(
      fakeInvitationModel([pendingRow()]),
      fakeKeycloak({
        createUser: jest.fn(async () => ({
          success: true as const,
          userId: USER_ID,
          created: false,
          enabled: true,
        })),
        readUserAccount: jest.fn(async () => ({
          success: true as const,
          found: true as const,
          enabled: true,
          requiredActions: [],
          hasPasswordCredential: true,
          ownershipMarked: true,
        })),
      }),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' }),
    ).resolves.toMatchObject({ reason: INVITATION_REASONS.alreadyAccepted });
    expect(model.rows[0]).toMatchObject({ status: 'accepted', adminBindingPending: true });
  });
});

/**
 * `linkMailed` HAS ALWAYS BEEN PERSISTED AND WAS NEVER REPORTED, WHICH MADE ONE CRASH PERMANENT.
 *
 * `invite` writes `false` at the claim and `true` after the send, and reads it back to decide
 * whether a repair is a repair or a resend. Nothing outside this class could ask. So a caller
 * reading `status` saw `pending` for a row whose link is in somebody's inbox AND for a row whose
 * send never happened, and any converge that treated `pending` as settled — the operator realm
 * bootstrap did — reported success for ever over an invitation nobody was ever mailed.
 *
 * Two directions, and the second is the one an absent field must fall into.
 */
describe('the invitation view says whether a link was actually mailed', () => {
  it('reports a completed send as mailed', async () => {
    const { service } = build(
      fakeInvitationModel([pendingRow({ linkMailed: true })]),
      fakeKeycloak(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      fakeIam(['prod.admin']),
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'pending',
      linkMailed: true,
    });
  });

  it('reports a claimed-but-unsent row as NOT mailed, which is what makes it repairable', async () => {
    const { service } = build(
      fakeInvitationModel([pendingRow({ linkMailed: false })]),
      fakeKeycloak(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      fakeIam(['prod.admin']),
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({
      status: 'pending',
      linkMailed: false,
    });
  });
});

/**
 * THE MARKER IS A BOOLEAN, AND A BOOLEAN IS NOT A PROOF OF ANYTHING. Only the accepted transition
 * writes it, so this row is not reachable through the state machine — but it is reachable through a
 * partial write, a restore or a hand edit, and the reconciler selects on the marker alone. The
 * answer to "has a human proved they control this account" comes from `status`, never from the flag.
 */
describe('the administrator binding refuses a state it did not observe', () => {
  it('grants nothing to a row that carries the debt without ever being accepted', async () => {
    const iam = fakeIam(['prod.admin']);
    const { service } = build(
      fakeInvitationModel([pendingRow({ adminBindingPending: true })]),
      fakeKeycloak(),
      fakeBindings(),
      fakeDestroyedPrincipals(),
      iam,
    );

    await expect(service.status(TENANT, EMAIL)).resolves.toMatchObject({ status: 'pending' });

    expect(iam.upsertBinding).not.toHaveBeenCalled();
  });
});

/**
 * WHO SENT THE LINK, and the staff list that reads it.
 *
 * `invitedBy` is the accountability half of "invite a second member of staff": the purge two-person
 * rule needs two distinct operator accounts, so a console that cannot say who added whom cannot
 * report on the rule it depends on. `actorId` has always arrived at `invite` and was only ever spent
 * on one audit event; these pin that it is now durable, and — the part that is easy to get wrong —
 * that it is re-established by every generation rather than inherited from the last one.
 */
describe('the invitation records the operator who sent this generation of it', () => {
  it('stores the acting operator on a first invite', async () => {
    const { service, model } = build();

    await expect(
      service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin', actorId: 'operator-1' }),
    ).resolves.toMatchObject({ success: true, invitedBy: 'operator-1' });
    expect(model.rows[0].invitedBy).toBe('operator-1');
  });

  it('records the operator who RESENT, not the one who first invited', async () => {
    // The whole reason the field is written by the claim rather than only on insert: a resend puts
    // a NEW live link in somebody's inbox, and that is the act an audit is asking about.
    const model = fakeInvitationModel([pendingRow({ invitedBy: 'operator-1' })]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()));

    await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin', actorId: 'operator-2' });

    expect(model.rows[0].invitedBy).toBe('operator-2');
  });

  it('leaves it ABSENT when no human sent it, rather than an empty string a screen would render', async () => {
    // The operator-realm bootstrap Job's own invite has no human in the request at all. Absent is
    // the true answer and the console has a sentence for it; `''` would be a nameless person.
    const { service, model } = build();

    const sent = await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(sent).not.toHaveProperty('invitedBy');
    expect(model.rows[0].invitedBy).toBeUndefined();
  });

  it('CLEARS a previous operator when the resend has none, rather than inheriting the attribution', async () => {
    // `$set` leaves a key it does not name. Without the `$unset` beside it, the bootstrap Job
    // re-driving this address would leave the row saying operator-1 mailed a link operator-1 did
    // not mail — a stale attribution, which is worse than none.
    const model = fakeInvitationModel([pendingRow({ invitedBy: 'operator-1' })]);
    const { service } = build(model, fakeKeycloak(adoptedAccount()));

    await service.invite({ tenantId: TENANT, email: EMAIL, role: 'admin' });

    expect(model.rows[0].invitedBy).toBeUndefined();
  });
});

describe('listing a realm’s invitations converges every row rather than projecting stored state', () => {
  it('reports a human who has already accepted as accepted, not as the stored pending', async () => {
    // THE WHOLE REASON THE LIST GOES THROUGH `status`. Acceptance is observed, never notified, so a
    // stored `pending` says nothing about whether the colleague signed in yesterday. A cheaper list
    // that projected the stored rows would show `pending` beside a working operator.
    const model = fakeInvitationModel([pendingRow()]);
    // Redeemed: the action is gone and a password exists — the pairing measured against Keycloak.
    const { service } = build(model, fakeKeycloak(adoptedAccount([])));

    const listed = await service.list(TENANT);

    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ email: EMAIL, status: 'accepted' });
    // The converge is durable, not a display-time guess.
    expect(model.rows[0].status).toBe('accepted');
  });

  /**
   * A ROW THAT CONVERGED AND IS DEGRADED — NOT one whose converge could not be made, and the name
   * says so now because it used not to.
   *
   * It was called "keeps a row whose converge could not be made", and a mutation that DROPPED every
   * failed converge left it green: an unreachable Keycloak read still yields `success: true` with a
   * degraded flag, so this fixture never produced the member it claimed to cover. The failed-converge
   * case is the test below, which that mutation does redden. Both members of `InvitationListItem`
   * therefore have a control, and neither control is the other one wearing a second name.
   */
  it('keeps a converged-but-degraded row on its answer, carrying the warning alongside', async () => {
    // Dropping it would delete a colleague from the staff screen because one Keycloak read was
    // unavailable — the worst possible way to answer "who is on staff".
    const model = fakeInvitationModel([pendingRow()]);
    const { service } = build(
      model,
      fakeKeycloak({
        readUserAccount: jest.fn(async () => ({
          success: false as const,
          degraded: true,
          reason: 'keycloak_unreachable',
        })),
      }),
    );

    const listed = await service.list(TENANT);

    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({ success: true, email: EMAIL, degraded: true });
  });

  it('keeps a row whose converge FAILED, and restates the address onto it', async () => {
    // TWO FACTS, AND THE FIRST IS THE ONE WITH TEETH. Dropping a failed converge would delete a
    // colleague from the staff screen because one read did not work — so the length is asserted
    // before the shape. Then: `status` refuses with no email on it, because its caller already named
    // the address; `list` names none, so a refusal that crossed unchanged is a row nothing can title.
    const model = fakeInvitationModel([pendingRow({ email: 'not-an-address' })]);
    const { service } = build(model);

    const listed = await service.list(TENANT);

    expect(listed.items).toHaveLength(1);
    expect(listed.items[0]).toMatchObject({
      success: false,
      email: 'not-an-address',
      reason: INVITATION_REASONS.invalidEmail,
    });
  });

  it('answers only this realm’s rows', async () => {
    const model = fakeInvitationModel([
      pendingRow(),
      pendingRow({ tenantId: 'some-customer', email: 'admin@customer.example' }),
    ]);
    const { service } = build(model);

    const listed = await service.list(TENANT);

    expect(listed.items.map((item) => item.email)).toEqual([EMAIL]);
  });

  it('says so when it clipped the list, and keeps the NEWEST rows', async () => {
    // A clipped list that looks complete is the same false-completeness defect as an empty list
    // that was really a failed read. The query asks for one row more than it returns, so "there are
    // more" is measured rather than inferred from a page that happens to be exactly full.
    const now = Date.now();
    const rows = Array.from({ length: INVITATION_LIST_MAX_ROWS + 1 }, (_, at) =>
      pendingRow({
        email: `staff-${at}@veyviz.example`,
        sentAt: new Date(now - at * 1000),
        expiresAt: new Date(now + 24 * 3600 * 1000),
      }),
    );
    const { service } = build(fakeInvitationModel(rows));

    const listed = await service.list(TENANT);

    expect(listed.truncated).toBe(true);
    expect(listed.items).toHaveLength(INVITATION_LIST_MAX_ROWS);
    // The oldest is the one dropped — `staff-0` is the newest and must survive.
    expect(listed.items[0].email).toBe('staff-0@veyviz.example');
    expect(listed.items.map((item) => item.email)).not.toContain(
      `staff-${INVITATION_LIST_MAX_ROWS}@veyviz.example`,
    );
  });

  it('does not claim truncation on an exactly-full page', async () => {
    const now = Date.now();
    const rows = Array.from({ length: INVITATION_LIST_MAX_ROWS }, (_, at) =>
      pendingRow({
        email: `staff-${at}@veyviz.example`,
        sentAt: new Date(now - at * 1000),
        expiresAt: new Date(now + 24 * 3600 * 1000),
      }),
    );
    const { service } = build(fakeInvitationModel(rows));

    await expect(service.list(TENANT)).resolves.toMatchObject({ truncated: false });
  });

  it('answers a realm nobody was invited to with an empty list rather than throwing', async () => {
    await expect(build().service.list('a-realm-with-nobody')).resolves.toEqual({
      items: [],
      truncated: false,
    });
  });
});
