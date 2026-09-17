import { WatchlistTenantPurgeService } from './tenant-purge.service';

/**
 * The five collections this contract owns. Restated here for the same reason the iam spec restates
 * its own list: ADDING a delete to the service without adding it here goes red, which is the
 * direction that matters — a collection silently dropped from the purge while the reply still says
 * `ok`.
 */
const OWNED_KEYS = [
  'watchlists',
  'watchlistPeople',
  'watchlistChanges',
  'watchlistMatches',
  'watchlistSyncConfig',
];

/** The page size `tenant-purge.service.ts` uses. A page smaller than this ends the walk. */
const PAGE_SIZE = 250;

function execResult<T>(value: T) {
  return { exec: jest.fn().mockResolvedValue(value) };
}

/** `find(...).limit(n).lean().exec()` — the chain the paged people walk actually calls. */
function findResult<T>(rows: T[]) {
  return {
    limit: jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(rows) }),
    }),
  };
}

/** One page's worth of people, so the walk sees a FULL page and asks for another. */
function fullPage(faces?: unknown[]) {
  return Array.from({ length: PAGE_SIZE }, (unused, index) => ({
    _id: `p-${index}`,
    faces: faces ?? [],
  }));
}

function buildService(
  options: { deletedCount?: number; faceRows?: unknown[]; facePages?: unknown[][] } = {},
) {
  const deletedCount = options.deletedCount ?? 2;
  // `facePages` drives one `find` per entry, so a multi-page walk can be exercised without a
  // database; `faceRows` is the single-page shorthand the older tests use.
  const pages = options.facePages ?? [options.faceRows ?? []];
  let page = 0;
  const people = {
    deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })),
    find: jest.fn().mockImplementation(() => findResult(pages[Math.min(page++, pages.length - 1)])),
  };
  const matches = { deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })) };
  const policies = { deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })) };
  const subscribers = { deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })) };
  const syncConfigs = { deleteMany: jest.fn().mockReturnValue(execResult({ deletedCount })) };
  const storage = { deleteObject: jest.fn().mockResolvedValue(undefined) };

  const service = new WatchlistTenantPurgeService(
    people as never,
    matches as never,
    policies as never,
    subscribers as never,
    syncConfigs as never,
    storage as never,
  );
  return { service, people, matches, policies, subscribers, syncConfigs, storage };
}

describe('watchlist.tenant.purge', () => {
  // The deadline test spies on `Date.now`, which Nest's logger also reads. Restored here rather
  // than at the end of that test so a failing assertion cannot leak a frozen clock into the next.
  afterEach(() => jest.restoreAllMocks());

  // COVERAGE: the reply must cover at least every key TENANT_PURGE_OWNED_COLLECTIONS names for
  // 'watchlist.tenant.purge' — extra keys (the two real collections the contract doesn't name) are
  // allowed, missing ones are not, per the contract's own rule.
  it('reports every owned key, including the two with no backing collection', async () => {
    const { service } = buildService();

    const result = await service.purgeTenant('acme-corp');

    expect(result.ok).toBe(true);
    const keys = Object.keys((result as { deleted: Record<string, number> }).deleted);
    for (const owned of OWNED_KEYS) expect(keys).toContain(owned);
    const deleted = (result as { deleted: Record<string, number> }).deleted;
    expect(deleted.watchlists).toBe(0);
    expect(deleted.watchlistChanges).toBe(0);
  });

  // MUTATION PROOF: widen any of the five `deleteMany` filters from `{ tenantId }` to `{}` (or drop
  // the filter) and this goes red — every model asserts the exact scoped filter it was called with,
  // so a purge that could ever touch another tenant's rows is caught here. The people delete
  // additionally carries this page's ids; `_id` can only NARROW the tenant term, never widen it,
  // and the tenant term is asserted present regardless of what the id list holds.
  it('scopes every delete to the tenant, and only the tenant', async () => {
    const { service, people, matches, policies, subscribers, syncConfigs } = buildService({
      faceRows: [{ _id: 'p-1', faces: [] }],
    });

    await service.purgeTenant('acme-corp');

    expect(people.deleteMany).toHaveBeenCalledWith({
      tenantId: 'acme-corp',
      _id: { $in: ['p-1'] },
    });
    expect(matches.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
    expect(policies.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
    expect(subscribers.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
    expect(syncConfigs.deleteMany).toHaveBeenCalledWith({ tenantId: 'acme-corp' });
    expect(people.find).toHaveBeenCalledWith({ tenantId: 'acme-corp' }, { faces: 1 });
  });

  it("does not touch another tenant's rows", async () => {
    // The filter under test is what a real Mongo `deleteMany` would use to decide which documents
    // match. Asserting the exact filter object (above) is the proof; this restates the property in
    // plain terms — a filter carrying `tenantId: 'acme-corp'` cannot match a document whose
    // `tenantId` is `'other-tenant'`, by definition of how Mongo equality filters work.
    const { service, matches } = buildService();

    await service.purgeTenant('acme-corp');

    const call = matches.deleteMany.mock.calls[0][0];
    expect(call).toEqual({ tenantId: 'acme-corp' });
    expect(call.tenantId).not.toBe('other-tenant');
  });

  // A BLANK TENANT IS REFUSED HERE, NOT ONLY AT THE CALLER. `watchlist.service.ts` already refuses
  // one, so this is defence in depth — but it is the exact place where Mongoose's undefined-key
  // stripping would turn `deleteMany({ tenantId })` into `deleteMany({})`, which is every tenant's
  // watchlist. MUTATION PROOF: drop the guard and this goes red on the store having been touched.
  it.each(['', '   ', undefined])(
    'refuses the tenantId %p before touching the store',
    async (tenantId) => {
      const { service, people, matches } = buildService();

      const result = await service.purgeTenant(tenantId as never);

      expect(result).toEqual({ ok: false, reason: 'watchlist_purge_tenant_required' });
      expect(people.find).not.toHaveBeenCalled();
      expect(people.deleteMany).not.toHaveBeenCalled();
      expect(matches.deleteMany).not.toHaveBeenCalled();
    },
  );

  it('deletes face objects for every person found, then the rows', async () => {
    const faceRows = [
      {
        _id: 'p-1',
        faces: [{ storageKey: 'tenant/acme-corp/watchlist/p-1/k1', storageBucket: 'b1' }],
      },
      { _id: 'p-2', faces: [{ storageKey: 'tenant/acme-corp/watchlist/p-2/k2' }] },
    ];
    const { service, storage } = buildService({ faceRows });
    process.env.GCS_WATCHLIST_BUCKET = 'default-bucket';

    await service.purgeTenant('acme-corp');

    expect(storage.deleteObject).toHaveBeenCalledWith('b1', 'tenant/acme-corp/watchlist/p-1/k1');
    expect(storage.deleteObject).toHaveBeenCalledWith(
      'default-bucket',
      'tenant/acme-corp/watchlist/p-2/k2',
    );
    delete process.env.GCS_WATCHLIST_BUCKET;
  });

  it('skips a face with no resolvable bucket rather than throwing', async () => {
    const { service, storage } = buildService({
      faceRows: [{ _id: 'p-1', faces: [{ storageKey: 'tenant/acme-corp/watchlist/p-1/k1' }] }],
    });
    delete process.env.GCS_WATCHLIST_BUCKET;

    const result = await service.purgeTenant('acme-corp');

    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(result.ok).toBe(true);
  });

  // THE STORED KEY IS RE-ASSERTED, NOT TRUSTED. `watchlist.store.ts` enforces the
  // `tenant/<id>/watchlist/` prefix when a face is WRITTEN, so no key this service persisted can
  // fail here — but a purge turns a stored string straight into a delete, and a legacy or
  // hand-written row would otherwise let a purge for one tenant erase another tenant's object.
  // MUTATION PROOF: delete the startsWith guard and this goes red. The ROW still deletes: a
  // suspicious object must not make the tenant's own data un-purgeable.
  it("refuses a stored key outside the tenant's own prefix, and still deletes the row", async () => {
    const { service, storage, people } = buildService({
      faceRows: [
        {
          _id: 'p-1',
          faces: [{ storageKey: 'tenant/other-tenant/watchlist/p-9/k1', storageBucket: 'b1' }],
        },
      ],
    });

    const result = await service.purgeTenant('acme-corp');

    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(people.deleteMany).toHaveBeenCalledWith({
      tenantId: 'acme-corp',
      _id: { $in: ['p-1'] },
    });
    expect(result.ok).toBe(true);
  });

  // PROGRESS PROOF: a FULL page is not the end of the walk. The old shape read every person in one
  // unbounded find, deleted every face one at a time and only then issued the deleteMany, so a
  // tenant with thousands of enrolled faces timed out having deleted NOTHING and repeated the same
  // scan on all eight attempts. MUTATION PROOF: drop the loop (one find, one delete) and the second
  // page is never asked for.
  it('keeps paging while a full page comes back, deleting each page as it goes', async () => {
    const { service, people } = buildService({
      facePages: [fullPage(), [{ _id: 'tail-1', faces: [] }]],
    });

    const result = await service.purgeTenant('acme-corp');

    expect(people.find).toHaveBeenCalledTimes(2);
    expect(people.deleteMany).toHaveBeenCalledTimes(2);
    expect(people.deleteMany.mock.calls[1][0]).toEqual({
      tenantId: 'acme-corp',
      _id: { $in: ['tail-1'] },
    });
    expect(result.ok).toBe(true);
  });

  // THE DEADLINE BRANCH, AND WHY IT MUST NOT ANSWER ok. `ok` means this owner holds nothing more
  // for the tenant and the driver advances the whole fan-out on it — so a run that stopped early
  // reporting ok is a customer's enrolled faces surviving a deletion the console called complete.
  // Retryable is the honest answer AND a cheap one, because the rows already deleted stay deleted.
  // MUTATION PROOF: return `{ok: true}` on an incomplete run and this goes red.
  it('answers a retryable refusal, never ok, when it runs out of time with rows left', async () => {
    const { service, matches } = buildService({ facePages: [fullPage()] });
    // The deadline is read once at the start and once after each page; the second reading is past
    // it. Anchored on the real clock rather than 0/MAX_SAFE_INTEGER, because Nest's own logger
    // formats a timestamp off the same `Date.now` and an unrepresentable date throws there instead
    // of failing the assertion under test.
    const realNow = Date.now();
    jest
      .spyOn(Date, 'now')
      .mockReturnValueOnce(realNow)
      .mockReturnValue(realNow + 60_000);

    const result = await service.purgeTenant('acme-corp');

    expect(result).toEqual({
      ok: false,
      reason: 'watchlist_purge_incomplete',
      retryable: true,
    });
    // The other four collections are NOT swept on an incomplete run — a partial purge must not
    // look more complete than it is.
    expect(matches.deleteMany).not.toHaveBeenCalled();
  });

  // IDEMPOTENCY: a re-drive after everything is already gone reports honest zeros, which is success.
  it('is idempotent: a second call with nothing left reports ok with all zeros', async () => {
    const { service } = buildService({ deletedCount: 0 });

    const result = await service.purgeTenant('acme-corp');

    expect(result).toEqual({
      ok: true,
      deleted: {
        watchlists: 0,
        watchlistPeople: 0,
        watchlistChanges: 0,
        watchlistMatches: 0,
        watchlistSyncConfig: 0,
        watchlistPolicies: 0,
        watchlistSubscribers: 0,
      },
    });
  });

  // MUTATION PROOF: catch-and-return `{ok: true, deleted: {}}` on a store failure and this goes red —
  // a database this service cannot reach must never be reported as a successful purge.
  it('a store failure is a terminal refusal, not a fake success', async () => {
    const { service, matches } = buildService();
    matches.deleteMany = jest
      .fn()
      .mockReturnValue({ exec: jest.fn().mockRejectedValue(new Error('connection lost')) });

    const result = await service.purgeTenant('acme-corp');

    expect(result).toEqual({ ok: false, reason: 'watchlist_purge_store_unavailable' });
  });
});
