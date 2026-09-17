import { ClientProxyFactory } from '@nestjs/microservices';
import { createHash } from 'node:crypto';
import { of, throwError } from 'rxjs';

import {
  CATALOG_CACHE_TTL_MS,
  TenantReportCatalogReader,
  createTenantReportCatalogReader,
  mongoTenantCatalogFloorStore,
  type TenantCatalogFloor,
  type TenantCatalogFloorStore,
} from './tenant-report-catalog.reader';

const CATALOG_ENV = {
  REPORT_TENANT_CATALOG_SOURCE: 'catalog',
  TENANCY_SERVICE_HOST: 'tenancy-service',
  TENANCY_SERVICE_PORT: '7015',
  INTERNAL_SERVICE_TLS_ENABLED: 'false',
  INTERNAL_SERVICE_TOKEN: 'mesh-token',
  // The cell's deployed tenant list, which under `catalog` is also the inventory the served catalog
  // has to cover. `catalogDocument()` below serves exactly this tenant, so parity holds by default
  // and each test that cares about parity states its own baseline.
  REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-9': { siteName: 'Nine Mall' } }),
} as NodeJS.ProcessEnv;

function envWithDeployed(tenantIds: string[]) {
  return {
    ...CATALOG_ENV,
    REPORT_TENANT_CATALOG_JSON: JSON.stringify(Object.fromEntries(tenantIds.map((id) => [id, {}]))),
  } as NodeJS.ProcessEnv;
}

/** Every surface of a schema-valid document, for exactly the tenants named. */
function catalogFor(realms: string[], overrides: Record<string, unknown> = {}) {
  const byRealm = <T>(value: (realm: string) => T) =>
    Object.fromEntries(realms.map((realm) => [realm, value(realm)]));
  return catalogDocument({
    discovery: {
      tenants: realms.map((realm) => ({
        realm,
        displayName: realm,
        emails: [],
        emailDomains: [],
      })),
    },
    workspaceCatalog: byRealm((realm) => ({ displayName: realm })),
    reportCatalog: byRealm(() => ({})),
    operationsLedgerConfig: byRealm(() => ({ enabled: false })),
    lifecycle: byRealm(() => 'ACTIVE'),
    ...overrides,
  });
}

/** A whole, schema-valid catalog document. Every test below starts from this and breaks one thing. */
function catalogDocument(overrides: Record<string, unknown> = {}) {
  return {
    revision: 4,
    generatedAt: '2026-08-12T00:00:00.000Z',
    discovery: {
      tenants: [{ realm: 'tenant-9', displayName: 'Tenant Nine', emails: [], emailDomains: [] }],
    },
    workspaceCatalog: { 'tenant-9': { displayName: 'Tenant Nine' } },
    reportCatalog: { 'tenant-9': { siteName: 'Nine Mall', preparedFor: 'Nine Ops' } },
    operationsLedgerConfig: { 'tenant-9': { enabled: false } },
    allowlists: {
      keycloakAllowedTenants: [],
      mobileApiV1AllowedTenants: [],
      mobileNativeCredentialLoginAllowedTenants: [],
    },
    lifecycle: { 'tenant-9': 'ACTIVE' },
    ...overrides,
  };
}

/**
 * The transport seam, and it is the REAL one: `ClientProxyFactory.create` is what the reader calls,
 * so the payload asserted below is the payload that would go on the wire. A hand-written double of
 * the reader's own `send` would prove nothing about what tenancy receives.
 */
function stubTransport(results: unknown[], mode: 'value' | 'error' = 'value') {
  const send = jest.fn(() => {
    const next = results.length > 1 ? results.shift() : results[0];
    return mode === 'value' ? of(next) : throwError(() => next);
  });
  jest.spyOn(ClientProxyFactory, 'create').mockReturnValue({ send, close: jest.fn() } as never);
  return send;
}

function silentReader(env: NodeJS.ProcessEnv = CATALOG_ENV, store?: TenantCatalogFloorStore) {
  const reader = new TenantReportCatalogReader(env, store);
  const warn = jest.fn();
  (reader as unknown as { logger: { warn: jest.Mock } }).logger = { warn } as never;
  return { reader, warn };
}

/**
 * The durable floor, in memory, so a "restart" in a test is a second reader over the same rows.
 *
 * IT MIRRORS THE REAL COMPARE-AND-SET, ALL THREE CONDITIONS OF IT, and a double that is more
 * permissive than production is a double that lets tests pass over holes production closes:
 *
 *  - forwards only, so a rewind is dropped rather than stored (`revision: { $lt }`);
 *  - one revision means one document, so a same-revision write carrying a different digest is
 *    dropped rather than overwriting the stored one (the `$or`'s second clause);
 *  - never over a tombstone the row already holds for a realm this floor serves (`$nin`), which is
 *    what stops a writer that never saw a deletion putting the erased realm back into `served`.
 *
 * AND IT UNIONS `tombstoned` LIKE THE REAL ONE. The mongo store writes that field with `$addToSet`
 * rather than `$set`, so no writer can shorten it; a double that replaced the array would be more
 * destructive than production and would make a test of the sticky-tombstone rule pass or fail for
 * the wrong reason. `served` is replaced in both, because it is a function of the accepted document.
 *
 * A DROPPED WRITE IS SILENT HERE EXACTLY AS IT IS IN MONGO — no throw, nothing returned. That is the
 * point: the reader is not allowed to learn what happened from `save`, only from reading back.
 */
function memoryStore(seed: TenantCatalogFloor | null = null) {
  let held = seed;
  return {
    store: {
      load: jest.fn(async () => held),
      save: jest.fn(async (floor: TenantCatalogFloor) => {
        if (held) {
          const behind = floor.revision < held.revision;
          const conflicting = floor.revision === held.revision && floor.digest !== held.digest;
          const resurrecting = held.tombstoned.some((id) => floor.served.includes(id));
          if (behind || conflicting || resurrecting) return;
        }
        held = {
          ...floor,
          tombstoned: [...new Set([...(held?.tombstoned ?? []), ...floor.tombstoned])].sort(),
        };
      }),
    } satisfies TenantCatalogFloorStore,
    get held() {
      return held;
    },
  };
}

/** The digest the reader stores for a document, computed the way the reader computes it. */
function digestOf(document: unknown): string {
  const sortDeep = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sortDeep);
    if (value === null || typeof value !== 'object') return value;
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const name of Object.keys(source).sort()) sorted[name] = sortDeep(source[name]);
    return sorted;
  };
  return createHash('sha256')
    .update(JSON.stringify(sortDeep(document)))
    .digest('hex');
}

describe('createTenantReportCatalogReader', () => {
  afterEach(() => jest.restoreAllMocks());

  // The flag defaults to the behaviour that is already deployed. A consumer migration that changed
  // where a value comes from the moment it merged would be a deploy nobody chose.
  //
  // MUTATION PROOF: default `source` to 'catalog' and this goes red on `toBeUndefined`.
  it('is absent unless this deployment has explicitly asked for the catalog', () => {
    expect(createTenantReportCatalogReader({})).toBeUndefined();
    expect(
      createTenantReportCatalogReader({ REPORT_TENANT_CATALOG_SOURCE: 'env' }),
    ).toBeUndefined();
    expect(createTenantReportCatalogReader({ REPORT_TENANT_CATALOG_SOURCE: '  ' })).toBeUndefined();
  });

  it('exists once this deployment asks for the catalog and says where tenancy is', () => {
    expect(createTenantReportCatalogReader(CATALOG_ENV)).toBeInstanceOf(TenantReportCatalogReader);
  });

  // A TYPO MUST NOT MEAN "env". Silently treating an unrecognised value as the default makes the
  // flag a decoy: the operator flips it, nothing changes, and there is no message anywhere saying
  // why. Refusing at construction is a crash-loop with the reason in it.
  //
  // MUTATION PROOF: replace the throw with `return undefined` and this goes red with
  // 'Received function did not throw'.
  it('refuses a value it does not recognise instead of quietly meaning env', () => {
    expect(() =>
      createTenantReportCatalogReader({ REPORT_TENANT_CATALOG_SOURCE: 'Catalogue' }),
    ).toThrow(/REPORT_TENANT_CATALOG_SOURCE must be 'env' or 'catalog'/);
  });

  // "Read the catalog" and "here is where the catalog lives" have to arrive together, or the pod
  // comes up believing it migrated while every read fails and it serves the deploy-time fallback
  // for ever — the one outcome indistinguishable from the flag being off.
  //
  // MUTATION PROOF: drop the host check and this goes red with 'Received function did not throw'.
  it('refuses to read the catalog from a cell that has not been told where tenancy is', () => {
    expect(() =>
      createTenantReportCatalogReader({ REPORT_TENANT_CATALOG_SOURCE: 'catalog' }),
    ).toThrow(/TENANCY_SERVICE_HOST/);
  });

  // The deployed list is not merely "kept" under `catalog`, it is REQUIRED: it is the inventory the
  // served catalog is checked against, so a cell that dropped it on the way to flipping the flag
  // would have disarmed the parity gate and never know.
  //
  // MUTATION PROOF: drop this check and it goes red with 'Received function did not throw'.
  it('refuses the catalog source on a cell with no deployed tenant list to check against', () => {
    const withoutBaseline = { ...CATALOG_ENV, REPORT_TENANT_CATALOG_JSON: undefined };
    expect(() => createTenantReportCatalogReader(withoutBaseline)).toThrow(
      /REPORT_TENANT_CATALOG_JSON/,
    );
    expect(() =>
      createTenantReportCatalogReader({ ...CATALOG_ENV, REPORT_TENANT_CATALOG_JSON: 'not json' }),
    ).toThrow(/REPORT_TENANT_CATALOG_JSON/);
    expect(() =>
      createTenantReportCatalogReader({ ...CATALOG_ENV, REPORT_TENANT_CATALOG_JSON: '["a"]' }),
    ).toThrow(/REPORT_TENANT_CATALOG_JSON/);
  });

  // AN EMPTY INVENTORY IS THE ONE THAT PARSES, AND IT USED TO SAIL THROUGH BOTH CHECKS. `{}` and an
  // object whose keys are all blank produce an empty `Set`, and an empty `Set` is TRUTHY — so the
  // construction check passed, `parityGap` then found no missing tenant in any catalog whatsoever,
  // and a runtime catalog holding one of four tenants would have been adopted with the other three
  // dropped silently. A gate that is present and vacuous is worse than an absent one.
  //
  // MUTATION PROOF: restore `return new Set(Object.keys(parsed).map(trim).filter(Boolean))` in
  // `deployedTenantIds` and all four go red with 'Received function did not throw'.
  it('refuses an inventory that parses but names no tenant to check against', () => {
    for (const value of ['{}', '  {  }  ', '{"":{}}', '{"   ":{},"":{}}']) {
      expect(() =>
        createTenantReportCatalogReader({ ...CATALOG_ENV, REPORT_TENANT_CATALOG_JSON: value }),
      ).toThrow(/REPORT_TENANT_CATALOG_JSON/);
    }
  });

  // A blank key refuses the WHOLE inventory instead of being dropped from it. Dropping it shrinks
  // the list the runtime catalog has to cover, which disarms the gate one entry at a time.
  //
  // MUTATION PROOF: change the blank-key refusal to `.filter(Boolean)` and this goes red with
  // 'Received function did not throw'.
  it('refuses an inventory carrying a blank key beside real ones', () => {
    expect(() =>
      createTenantReportCatalogReader({
        ...CATALOG_ENV,
        REPORT_TENANT_CATALOG_JSON: JSON.stringify({ 'tenant-9': {}, '  ': {} }),
      }),
    ).toThrow(/REPORT_TENANT_CATALOG_JSON/);
  });
});

describe('TenantReportCatalogReader', () => {
  afterEach(() => jest.restoreAllMocks());

  it('asks tenancy for the catalog with platform scope and the mesh token, and serves what comes back', async () => {
    const send = stubTransport([catalogDocument()]);
    const { reader } = silentReader();

    expect(reader.current()).toBeUndefined();
    await reader.refresh();

    expect(send).toHaveBeenCalledWith(
      { cmd: 'tenancy.catalog.get' },
      { tenantId: 'platform', internalToken: 'mesh-token' },
    );
    expect(reader.current()).toEqual({
      'tenant-9': { siteName: 'Nine Mall', preparedFor: 'Nine Ops' },
    });
    expect(reader.status()).toEqual({ revision: 4, ageSeconds: 0 });
  });

  // A rollout check needs to tell "reading the catalog" apart from "read one once, days ago", and
  // the reports readiness probe is a tcpSocket probe that cannot tell them apart at all.
  //
  // MUTATION PROOF: return a fixed `ageSeconds: 0` and this goes red on 90.
  it('reports the revision it serves and how old that read is', async () => {
    stubTransport([catalogDocument()]);
    const { reader } = silentReader();

    expect(reader.status(1_000)).toBeUndefined();
    await reader.refresh(1_000);

    expect(reader.status(1_000)).toEqual({ revision: 4, ageSeconds: 0 });
    expect(reader.status(91_000)).toEqual({ revision: 4, ageSeconds: 90 });
  });

  // THE l1-8 REFUSAL, MOVED TO THE SIDE THAT CAN ACT ON IT. The `tenants` collection is empty on
  // every cell today, so a served catalog can legitimately answer "zero tenants" — and adopting
  // that answer deletes every live tenant from the reports scheduler, which is this service's ONLY
  // tenant source. A cell with genuinely no tenants runs no reports either way, so refusing an
  // empty catalog costs nothing real and closes the one failure that mattered.
  //
  // MUTATION PROOF: delete the empty-catalogue guard and this goes red — `current()` becomes `{}`
  // and the deployed fallback is gone.
  it('refuses a catalog with no tenants in it and keeps the deployed fallback', async () => {
    stubTransport([
      catalogDocument({
        discovery: { tenants: [] },
        reportCatalog: {},
        workspaceCatalog: {},
        operationsLedgerConfig: {},
        lifecycle: {},
      }),
    ]);
    const { reader, warn } = silentReader();

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('carries no tenants'));
  });

  /* -----------------------------------------------------------------------------------------
   * PARITY WITH THE DEPLOYED INVENTORY — the "three of four" case.
   *
   * The empty-catalogue guard above only ever caught "zero of four". The transitional shape is a
   * catalog holding SOME of the cell's tenants, because tenancy's `tenants` collection is filled by
   * pack 01 WI-2's import and the live tenants exist in Helm values until it has run. A tenant left
   * out of the served catalog raises nothing anywhere: the scheduler enumerates the keys it is
   * given, so that customer never reaches settings lookup, tick claim, generation or delivery, and
   * the first person to notice is the customer whose reports stopped.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF (the one the review asked for by name): serve THREE of four tenants and this
  // goes red — without the parity gate `current()` adopts the partial catalog and the fourth
  // customer is silently dropped from the schedule.
  it('refuses a catalog that is missing a tenant the deployed list still names', async () => {
    stubTransport([catalogFor(['t1', 't2', 't3'])]);
    const { reader, warn } = silentReader(envWithDeployed(['t1', 't2', 't3', 't4']));

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('missing 1 tenant(s)'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('t4'));
  });

  // The gate is COVERAGE, not equality: a customer the saga created ten minutes ago is in the
  // runtime catalog and not in the ConfigMap, and that is the entire point of T1-1.
  it('adopts a catalog that covers the deployed list and adds tenants beyond it', async () => {
    stubTransport([
      catalogFor(['tenant-9', 'tenant-new'], {
        reportCatalog: { 'tenant-9': { siteName: 'Nine Mall' }, 'tenant-new': {} },
      }),
    ]);
    const { reader } = silentReader();

    await reader.refresh();

    expect(Object.keys(reader.current() ?? {})).toEqual(['tenant-9', 'tenant-new']);
  });

  /* -----------------------------------------------------------------------------------------
   * A REVISION MAY ONLY GO FORWARDS, AND ONE NUMBER MAY MEAN ONE DOCUMENT.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: drop the `<` comparison and this goes red — the restored authority's older
  // catalog is adopted and the tenant only the newer revision knew about disappears.
  it('keeps the newer revision when the authority answers with an older one', async () => {
    const newer = catalogDocument({
      revision: 9,
      reportCatalog: { 'tenant-9': { siteName: 'Nine Mall' } },
    });
    const restored = catalogDocument({ revision: 2 });
    const send = stubTransport([newer]);
    const { reader, warn } = silentReader();
    await reader.refresh(0);

    send.mockImplementation(() => of(restored));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(reader.status()?.revision).toBe(9);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('older than the revision 9'));
  });

  // MUTATION PROOF: drop the content comparison and this goes red — revision 4 is replaced by a
  // different revision-4 document and the tenant the first one carried is gone.
  it('refuses the same revision carrying different content', async () => {
    const send = stubTransport([catalogDocument()]);
    const { reader, warn } = silentReader();
    await reader.refresh(0);

    send.mockImplementation(() =>
      of(catalogDocument({ reportCatalog: { 'tenant-9': { siteName: 'Rewritten Mall' } } })),
    );
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(reader.current()).toEqual({
      'tenant-9': { siteName: 'Nine Mall', preparedFor: 'Nine Ops' },
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('one revision cannot mean two'));
  });

  // The guard must refuse a CONFLICT, not a repeat: re-reading the same revision unchanged is the
  // normal case every 30 seconds and has to keep the read fresh.
  it('re-adopts the same revision when the document is identical', async () => {
    const send = stubTransport([catalogDocument()]);
    const { reader, warn } = silentReader();
    await reader.refresh(0);

    send.mockImplementation(() => of(catalogDocument()));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(reader.status(CATALOG_CACHE_TTL_MS)).toEqual({ revision: 4, ageSeconds: 0 });
    expect(warn).not.toHaveBeenCalled();
  });

  /* -----------------------------------------------------------------------------------------
   * ACTIVATION. A pod on `catalog` that has never read one is not "degraded", it is scheduling
   * from a list the operator was just told is no longer authoritative — and nothing about that is
   * visible, because the reports readiness probe is a tcpSocket probe.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: make `onModuleInit` return instead of throwing and this goes red with
  // 'Received function did not throw'.
  it('refuses to start when the first read produces no usable catalog', async () => {
    stubTransport([new Error('ECONNREFUSED tenancy-service:7015')], 'error');
    const { reader } = silentReader();

    await expect(reader.onModuleInit()).rejects.toThrow(
      /could not read a usable runtime tenant catalog at startup/,
    );
  });

  // The refusal has to name WHICH refusal, or an operator reads "no catalog" and goes hunting a
  // network problem when the real answer is that this cell's tenants were never imported.
  it('names the reason it refused rather than only the symptom', async () => {
    stubTransport([catalogDocument()]);
    const { reader } = silentReader(envWithDeployed(['tenant-9', 'tenant-missing']));

    await expect(reader.onModuleInit()).rejects.toThrow(/tenant-missing/);
  });

  it('starts once one good read has landed', async () => {
    stubTransport([catalogDocument()]);
    const { reader } = silentReader();

    await expect(reader.onModuleInit()).resolves.toBeUndefined();
    expect(reader.status()?.revision).toBe(4);
  });

  // "Nothing has ever been published here" is a different fact from "the catalog is empty", and the
  // wire carries it as `null`. Both leave the fallback in place, but only one of them is a cell
  // whose saga has never run.
  it('treats a cell that has never published as no answer at all', async () => {
    stubTransport([null]);
    const { reader, warn } = silentReader();

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('has never been published'));
  });

  // MUTATION PROOF: skip the schema parse and adopt the reply as-is, and this goes red — the
  // malformed document is served and `current()` returns its `reportCatalog`.
  it('refuses a document that does not validate rather than serving half a catalog', async () => {
    const broken = catalogDocument();
    delete (broken as Record<string, unknown>).lifecycle;
    stubTransport([broken]);
    const { reader, warn } = silentReader();

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('did not validate'));
  });

  // D2's fallback discipline, and the half that is easy to get wrong: a FAILED refresh serves the
  // last good revision. It must NOT drop back to the environment, or a stale deploy-time value
  // would silently shadow a tenant the catalog already knows about.
  //
  // MUTATION PROOF: clear `lastGood` in the catch and this goes red — `current()` is undefined and
  // the caller falls back to the deploy-time JSON.
  it('serves the last good catalog through an outage instead of forgetting it', async () => {
    const send = stubTransport([catalogDocument()]);
    const { reader, warn } = silentReader();
    await reader.refresh(0);

    send.mockImplementation(() => throwError(() => new Error('ECONNREFUSED')));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(reader.current()).toEqual({
      'tenant-9': { siteName: 'Nine Mall', preparedFor: 'Nine Ops' },
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ECONNREFUSED'));
  });

  // The cache is what stops a per-minute scheduler and every on-demand report turning into an RPC
  // storm against the control plane.
  //
  // THE BOUNDARY TIMES ARE LITERALS ON PURPOSE. Deriving them from `CATALOG_CACHE_TTL_MS` made this
  // a test that could not fail: widening the window to five minutes moved the assertion with the
  // code and stayed green, while pack 03 D2's requirement is a specific number of seconds, not
  // "whatever the constant happens to say".
  //
  // MUTATION PROOF: remove the TTL check and this goes red with 3 calls instead of 2. Change the
  // window to 300_000 and it goes red on the pinned constant AND on the call count at 30_000.
  it('reads at most once per 30 second cache window, and again exactly on the boundary', async () => {
    expect(CATALOG_CACHE_TTL_MS).toBe(30_000);
    const send = stubTransport([catalogDocument()]);
    const { reader } = silentReader();

    await reader.refresh(0);
    await reader.refresh(29_999);
    expect(send).toHaveBeenCalledTimes(1);

    await reader.refresh(30_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  // A failed read must not pin the cache shut for the whole window either — but it must not spin
  // per call. The window is taken before the call, so a failure retries on the next window and not
  // on the next report.
  it('does not retry a failed read before the next cache window', async () => {
    const send = stubTransport([new Error('down')], 'error');
    const { reader } = silentReader();

    await reader.refresh(0);
    await reader.refresh(29_999);
    expect(send).toHaveBeenCalledTimes(1);

    await reader.refresh(30_000);
    expect(send).toHaveBeenCalledTimes(2);
  });

  // THE VACUOUS-GATE REPRODUCTION, ON THE READER RATHER THAN THE FACTORY. The construction check
  // and the parity check read the same inventory, so both have to refuse an inventory that names
  // nobody — otherwise a cell that reaches the reader another way (a hand-built provider, a future
  // caller) adopts any partial catalog at all.
  //
  // MUTATION PROOF: restore the `.filter(Boolean)` form of `deployedTenantIds` and this goes red —
  // the three-tenant catalog is adopted against an inventory that checks nothing, and `current()`
  // returns its three tenants instead of `undefined`.
  it('refuses to adopt anything when the inventory names no tenant to cover', async () => {
    stubTransport([catalogFor(['t1', 't2', 't3'])]);
    const { reader, warn } = silentReader({ ...CATALOG_ENV, REPORT_TENANT_CATALOG_JSON: '{}' });

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('names no tenant'));
  });

  /* -----------------------------------------------------------------------------------------
   * DECOMMISSIONING. Tenancy drops a `DELETED` tenant from every serving surface, so without a
   * tombstone the runtime catalog looks "missing a tenant the deployed list names" until somebody
   * separately edits the Helm JSON — and in that window a running pod keeps scheduling reports for
   * the decommissioned customer, while a pod that restarts refuses to boot and stops reports for
   * EVERY customer, because reports runs one replica.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: drop the `DELETED` branch from `parityGap` and this goes red — `current()` is
  // undefined, the catalog is refused, and a decommission needs two systems changed in one step.
  it('accepts a catalog that omits a tenant the authority says is DELETED', async () => {
    stubTransport([
      catalogFor(['t1', 't2'], {
        lifecycle: { t1: 'ACTIVE', t2: 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);
    const { reader, warn } = silentReader(envWithDeployed(['t1', 't2', 'gone-ltd']));

    await reader.refresh();

    expect(Object.keys(reader.current() ?? {})).toEqual(['t1', 't2']);
    expect(warn).not.toHaveBeenCalled();
  });

  // The tombstone is `DELETED` and nothing else. A suspended or mid-deletion tenant is still a
  // customer whose reports should be arriving, so its absence from the catalog is still a defect.
  //
  // MUTATION PROOF: widen the branch to any lifecycle entry and this goes red on the refusal.
  it('does not treat any other lifecycle state as permission to drop a tenant', async () => {
    stubTransport([
      catalogFor(['t1'], {
        lifecycle: { t1: 'ACTIVE', 'paused-ltd': 'SUSPENDED' },
      }),
    ]);
    const { reader, warn } = silentReader(envWithDeployed(['t1', 'paused-ltd']));

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('paused-ltd'));
  });

  /* -----------------------------------------------------------------------------------------
   * FORWARDS IS NOT THE SAME AS COMPLETE.
   *
   * The revision checks refuse a catalog that goes BACKWARDS. They say nothing about one that goes
   * forwards carrying fewer tenants — revision N+1 holding only tenant A replaces an N that held A
   * and B, every check passes, and B's scheduled reports stop with nothing going red. Parity cannot
   * see it either, because parity only knows the tenants the DEPLOYED list names and the tenant at
   * risk is the one the saga created after the last deploy: `l1-18.md` §4 conceded exactly this in
   * prose, and prose is not a control.
   * ----------------------------------------------------------------------------------------- */

  // `tenant-new` is deliberately NOT in the deployed inventory, so the parity gate is blind to it
  // and only the previous document's own tenant list can refuse this.
  //
  // MUTATION PROOF: delete the `dropped.length` refusal and this goes red — the partial revision 5
  // is adopted and `tenant-new` is silently gone from the schedule.
  it('refuses a higher revision that drops a tenant it was serving and says nothing about it', async () => {
    const send = stubTransport([catalogFor(['tenant-9', 'tenant-new'], { revision: 4 })]);
    const { reader, warn } = silentReader(envWithDeployed(['tenant-9']));
    await reader.refresh(0);
    expect(Object.keys(reader.current() ?? {})).toEqual(['tenant-9', 'tenant-new']);

    send.mockImplementation(() => of(catalogFor(['tenant-9'], { revision: 5 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(Object.keys(reader.current() ?? {})).toEqual(['tenant-9', 'tenant-new']);
    expect(reader.status()?.revision).toBe(4);
    expect(reader.status()?.lastRefusal).toBe('shrunk');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('tenant-new'));
  });

  // The refusal is about SILENCE, not about shrinking. A decommission shrinks the catalog and says
  // so, and that has to keep working or the guard turns every deletion into an outage.
  it('accepts a higher revision that drops a tenant the authority tombstones', async () => {
    const send = stubTransport([catalogFor(['tenant-9', 'tenant-new'], { revision: 4 })]);
    const { reader, warn } = silentReader(envWithDeployed(['tenant-9']));
    await reader.refresh(0);

    send.mockImplementation(() =>
      of(
        catalogFor(['tenant-9'], {
          revision: 5,
          lifecycle: { 'tenant-9': 'ACTIVE', 'tenant-new': 'DELETED' },
        }),
      ),
    );
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(Object.keys(reader.current() ?? {})).toEqual(['tenant-9']);
    expect(warn).not.toHaveBeenCalled();
  });

  // MUTATION PROOF: stop writing `served` onto the floor (or read it back as `[]`) and this goes
  // red — the new process has nothing to compare against, adopts the shrunken revision 5, and boots.
  it('refuses a shrunken catalog after a restart, using the tenant list it wrote before', async () => {
    const memory = memoryStore();
    const first = silentReader(envWithDeployed(['tenant-9']), memory.store);
    stubTransport([catalogFor(['tenant-9', 'tenant-new'], { revision: 4 })]);
    await first.reader.onModuleInit();

    // A NEW PROCESS over the same durable rows. Revision 5 is forwards, covers the deployed
    // inventory, and drops the customer the saga created after the last deploy.
    stubTransport([catalogFor(['tenant-9'], { revision: 5 })]);
    const second = silentReader(envWithDeployed(['tenant-9']), memory.store);

    await expect(second.reader.onModuleInit()).rejects.toThrow(
      /could not read a usable runtime tenant catalog at startup/,
    );
    expect(second.reader.current()).toBeUndefined();
    expect(second.warn).toHaveBeenCalledWith(expect.stringContaining('tenant-new'));
  });

  /* -----------------------------------------------------------------------------------------
   * AND A TOMBSTONE IS STICKY. The same defect read the other way round: an authority restored from
   * a backup taken before a deletion answers with a HIGHER revision — its counter moves on for
   * reasons of its own — listing the erased customer as an ordinary tenant again. Nothing else here
   * can tell that from a legitimate tenant, so the accumulated tombstones are what refuse it.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: delete the `resurrected.length` refusal and this goes red — `gone-ltd` is back
  // in `current()` and an erased customer's reports start being generated again.
  it('refuses to resurrect a tenant it has already accepted a tombstone for', async () => {
    const send = stubTransport([
      catalogFor(['tenant-9'], {
        revision: 5,
        lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);
    const { reader, warn } = silentReader(envWithDeployed(['tenant-9']));
    await reader.refresh(0);

    send.mockImplementation(() => of(catalogFor(['tenant-9', 'gone-ltd'], { revision: 6 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(Object.keys(reader.current() ?? {})).toEqual(['tenant-9']);
    expect(reader.status()?.revision).toBe(5);
    expect(reader.status()?.lastRefusal).toBe('resurrected');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('gone-ltd'));
  });

  // A DOCUMENT THAT CONTRADICTS ITSELF IS REFUSED, AND THE FIRST ADOPTION IS WHERE IT GETS IN.
  //
  // The schema validates each surface on its own, so "serving `gone-ltd`" and "`gone-ltd` is
  // DELETED" are both well-formed and the pair is not rejected anywhere. On a FIRST adoption the two
  // rules above are satisfied by the same contradiction — `gone-ltd` is present, so nothing shrank,
  // and this pod has accepted no tombstone for it yet, so nothing resurrected. It would be served
  // AND written into both durable lists, poisoning the baseline every later check runs on.
  //
  // Refused rather than resolved: "the tombstone wins" ends a live customer's reports over a
  // publisher bug and "the entry wins" restarts an erased customer's over the same bug.
  //
  // MUTATION PROOF: delete the `contradicted.length` refusal and this goes red — the reader boots
  // serving a realm it has simultaneously recorded as deleted.
  it('refuses a document that both serves and tombstones one realm', async () => {
    const memory = memoryStore();
    const { reader, warn } = silentReader(envWithDeployed(['tenant-9']), memory.store);
    stubTransport([
      catalogFor(['tenant-9', 'gone-ltd'], {
        revision: 5,
        lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);

    await expect(reader.onModuleInit()).rejects.toThrow(/could not read a usable runtime/);
    expect(reader.current()).toBeUndefined();
    expect(memory.held).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('gone-ltd'));
  });

  // THE ONE THAT PROVES THE PERSISTENCE RATHER THAN THE RULE. A restart is precisely when a restored
  // authority answers, so a tombstone this pod only remembers in a field is a tombstone that is
  // forgotten at the moment it is needed.
  //
  // MUTATION PROOF: stop writing `tombstoned` onto the floor (or read it back as `[]`) and this
  // goes red — the new process boots and serves `gone-ltd` again.
  it('remembers a tombstone across a restart, so a restored authority cannot undo a deletion', async () => {
    const memory = memoryStore();
    const first = silentReader(envWithDeployed(['tenant-9']), memory.store);
    stubTransport([
      catalogFor(['tenant-9'], {
        revision: 5,
        lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);
    await first.reader.onModuleInit();
    expect(memory.held?.tombstoned).toEqual(['gone-ltd']);

    stubTransport([catalogFor(['tenant-9', 'gone-ltd'], { revision: 6 })]);
    const second = silentReader(envWithDeployed(['tenant-9']), memory.store);

    await expect(second.reader.onModuleInit()).rejects.toThrow(
      /could not read a usable runtime tenant catalog at startup/,
    );
    expect(second.reader.current()).toBeUndefined();
    expect(second.warn).toHaveBeenCalledWith(expect.stringContaining('gone-ltd'));
  });

  // The tombstone list ACCUMULATES rather than mirroring the newest document. A tenancy restored
  // from a backup taken before the deletion drops the tombstone from `lifecycle` entirely, so a
  // floor that only ever held the latest document's tombstones would forget it in the same read
  // that needs it.
  //
  // MUTATION PROOF: replace the union with `tombstoned` alone and this goes red — revision 6 has no
  // tombstones at all, so the floor forgets `gone-ltd` and revision 7 resurrects it.
  it('keeps every tombstone it has ever accepted, not only the newest document', async () => {
    const send = stubTransport([
      catalogFor(['tenant-9'], {
        revision: 5,
        lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);
    const { reader } = silentReader(envWithDeployed(['tenant-9']));
    await reader.refresh(0);

    // A later revision that simply stops mentioning the deleted customer at all.
    send.mockImplementation(() => of(catalogFor(['tenant-9'], { revision: 6 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS);
    expect(reader.status()?.revision).toBe(6);

    send.mockImplementation(() => of(catalogFor(['tenant-9', 'gone-ltd'], { revision: 7 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS * 2);

    expect(Object.keys(reader.current() ?? {})).toEqual(['tenant-9']);
    expect(reader.status()?.lastRefusal).toBe('resurrected');
  });

  /* -----------------------------------------------------------------------------------------
   * THE FLOOR SURVIVES A RESTART. Every backwards check used to live in a field, so the first read
   * after a restart had nothing to be older than — and a restart is exactly when a regressed
   * catalog is most likely, because both a restore and a rollout produce one.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: make `restore` a no-op and this goes red — with nothing to be older than, the
  // restored authority's revision 2 is adopted and `tenant-new`, which exists only in the catalog
  // and not in the ConfigMap, is silently gone from the schedule.
  it('refuses a restored authority after a restart, using the floor it wrote before', async () => {
    const covered = catalogFor(['tenant-9', 'tenant-new'], {
      revision: 9,
      reportCatalog: { 'tenant-9': { siteName: 'Nine Mall' }, 'tenant-new': {} },
    });
    const memory = memoryStore();

    const first = silentReader(CATALOG_ENV, memory.store);
    stubTransport([covered]);
    await first.reader.onModuleInit();
    expect(memory.held).toEqual({
      revision: 9,
      digest: digestOf(covered),
      served: ['tenant-9', 'tenant-new'],
      tombstoned: [],
    });

    // A NEW PROCESS, over the same durable rows, against a tenancy restored from an older backup.
    // Its answer passes parity on its own — the deployed inventory only names `tenant-9` — so the
    // floor is the only thing that can refuse it. And because a refused read leaves this pod with
    // nothing it has read live, the refusal is a boot refusal rather than a quiet downgrade.
    stubTransport([catalogFor(['tenant-9'], { revision: 2 })]);
    const second = silentReader(CATALOG_ENV, memory.store);

    await expect(second.reader.onModuleInit()).rejects.toThrow(
      /could not read a usable runtime tenant catalog at startup/,
    );
    expect(second.reader.current()).toBeUndefined();
    expect(second.warn).toHaveBeenCalledWith(expect.stringContaining('older than the revision 9'));
    expect(memory.held?.revision).toBe(9);
  });

  /* -----------------------------------------------------------------------------------------
   * A RESTART MUST NOT RESURRECT A DECOMMISSIONED CUSTOMER, AND THAT COSTS AVAILABILITY.
   *
   * The durable row used to carry the catalog DOCUMENT so this single-replica service could come up
   * while tenancy was down instead of crash-looping. But a document accepted before the pod went
   * down still names a tenant deleted since, and it passes the parity gate for the WRONG reason —
   * its `reportCatalog` entry covers the deployed id, so the gate reads "covered" where the truth
   * is "gone". Serving it restarts an erased customer's reports and nothing anywhere says so.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: restore the `this.lastGood = stored` assignment in `restore` (and the document
  // on the floor) and this goes red on both assertions — the pod boots and serves `gone-ltd`.
  it('will not re-serve a pre-deletion catalog when tenancy is unreachable at boot', async () => {
    const memory = memoryStore();
    const beforeDeletion = catalogFor(['tenant-9', 'gone-ltd'], { revision: 9 });

    const first = silentReader(envWithDeployed(['tenant-9', 'gone-ltd']), memory.store);
    stubTransport([beforeDeletion]);
    await first.reader.onModuleInit();
    expect(Object.keys(first.reader.current() ?? {})).toEqual(['tenant-9', 'gone-ltd']);

    // `gone-ltd` is decommissioned while this pod is down, and tenancy is still unreachable when it
    // comes back. Nothing the pod holds can tell it that, so it holds nothing.
    stubTransport([new Error('ECONNREFUSED tenancy-service:7015')], 'error');
    const second = silentReader(envWithDeployed(['tenant-9', 'gone-ltd']), memory.store);

    await expect(second.reader.onModuleInit()).rejects.toThrow(
      /could not read a usable runtime tenant catalog at startup/,
    );
    expect(second.reader.current()).toBeUndefined();
  });

  // And the recovery is the ordinary one: once tenancy answers, the tombstoned tenant is gone from
  // the served list and every other customer keeps their reports.
  it('drops a tombstoned tenant as soon as the authority can be reached again', async () => {
    const memory = memoryStore();
    const first = silentReader(envWithDeployed(['tenant-9', 'gone-ltd']), memory.store);
    stubTransport([catalogFor(['tenant-9', 'gone-ltd'], { revision: 9 })]);
    await first.reader.onModuleInit();

    stubTransport([
      catalogFor(['tenant-9'], {
        revision: 10,
        lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);
    const second = silentReader(envWithDeployed(['tenant-9', 'gone-ltd']), memory.store);

    await expect(second.reader.onModuleInit()).resolves.toBeUndefined();
    expect(Object.keys(second.reader.current() ?? {})).toEqual(['tenant-9']);
    expect(second.warn).not.toHaveBeenCalled();
  });

  /* -----------------------------------------------------------------------------------------
   * THE LAST CUSTOMER ON A CELL CAN ALSO BE DECOMMISSIONED.
   * ----------------------------------------------------------------------------------------- */

  // The empty-catalogue guard used to run first and unconditionally, so the one catalog that says
  // "every customer here has been decommissioned" — empty serving surfaces plus explicit tombstones
  // — was refused, and the pod kept scheduling the deleted customer's reports for ever.
  //
  // MUTATION PROOF: move the empty-catalogue refusal back above the parity check, or drop its
  // `missing.length` condition, and this goes red — `current()` is undefined and the deployed
  // fallback keeps `gone-ltd` on the schedule.
  it('accepts a catalog whose every tenant is tombstoned, and then serves nobody', async () => {
    stubTransport([
      catalogDocument({
        discovery: { tenants: [] },
        reportCatalog: {},
        workspaceCatalog: {},
        operationsLedgerConfig: {},
        lifecycle: { 'gone-ltd': 'DELETED' },
      }),
    ]);
    const { reader, warn } = silentReader(envWithDeployed(['gone-ltd']));

    await reader.refresh();

    expect(reader.current()).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  // And the l1-8 case it must still catch: zero tenants with NO tombstone accounting for them is a
  // cell whose tenants were never imported, and adopting it deletes every live customer from the
  // only tenant source this service has.
  it('still refuses an empty catalog that accounts for nobody', async () => {
    stubTransport([
      catalogDocument({
        discovery: { tenants: [] },
        reportCatalog: {},
        workspaceCatalog: {},
        operationsLedgerConfig: {},
        lifecycle: {},
      }),
    ]);
    const { reader, warn } = silentReader(envWithDeployed(['t1', 't2']));

    await reader.refresh();

    expect(reader.current()).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('carries no tenants'));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('t1'));
  });

  // "I cannot prove what I last accepted" is the state in which every backwards check is disarmed,
  // and this pod already refuses to boot rather than schedule from a list it was told is not
  // authoritative.
  //
  // MUTATION PROOF: swallow the load error in `restore` and this goes red with 'Received promise
  // resolved instead of rejected'.
  it('refuses to boot when its durable floor cannot be read', async () => {
    stubTransport([catalogDocument()]);
    const { reader } = silentReader(CATALOG_ENV, {
      load: jest.fn(async () => {
        throw new Error('MongoNetworkError');
      }),
      save: jest.fn(async () => undefined),
    });

    await expect(reader.onModuleInit()).rejects.toThrow(/MongoNetworkError/);
  });

  // THE DURABLE WRITE IS THE COMMIT POINT, AND THIS RULE REPLACED ITS OPPOSITE.
  //
  // Until this commit a failed write was a warning and the catalog was adopted anyway, on the
  // argument that a stale floor can only be OLDER and an older floor can never accept something the
  // reader would refuse. That is true of one read and false across a restart — see the test below,
  // which is the sequence it left open.
  //
  // A failed write still never throws: `refresh` runs in front of report generation and must cost
  // freshness, not a report. It refuses instead, keeps the last good catalog, and says so.
  //
  // MUTATION PROOF: adopt before persisting (or ignore `persist`'s answer) and the last three
  // assertions go red — the reader serves a revision it could not record.
  it('refuses a catalog it could not record durably, and keeps the one it can prove', async () => {
    const send = stubTransport([catalogDocument()]);
    const failing = {
      load: jest.fn(async () => null),
      save: jest.fn(async () => {
        throw new Error('MongoWriteConcernError');
      }),
    };
    const { reader, warn } = silentReader(CATALOG_ENV, failing);
    await reader.refresh(0);

    send.mockImplementation(() => of(catalogDocument({ revision: 5 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be recorded durably'));
    expect(reader.status()).toBeUndefined();
    expect(reader.current()).toBeUndefined();
    expect(reader.status(0)?.revision).toBeUndefined();
  });

  // THE SAME RULE STATED AS THE INVARIANT IT EXISTS FOR: what this pod SERVES and what its durable
  // row SAYS may never disagree.
  //
  // The sequence the old rule left open, in full. Revision 4 serving t1 and t2 is read while the
  // write is failing. The in-memory floor advanced to "served t1, t2" and the row still said
  // revision 3 serving only t1 — so t2's reports started. The pod then restarts (a rollout, an OOM,
  // a node drain), revision 5 arrives serving only t1, and the shrink check compares against the
  // STORED list, which never learned about t2. t2 is not "dropped", the revision is adopted, and
  // that customer's scheduled reports stop with nothing going red anywhere.
  //
  // A pod that never started serving t2 cannot silently stop serving it, which is why the fix is the
  // ordering and not a louder log line.
  //
  // MUTATION PROOF: adopt before persisting (or ignore `persist`'s answer) and all three assertions
  // go red — the reader boots serving t1 and t2 over a row that still says t1 alone.
  it('never serves a catalog whose floor it could not record', async () => {
    const env = envWithDeployed(['t1']);
    const rows = memoryStore({
      revision: 3,
      digest: digestOf(catalogFor(['t1'], { revision: 3 })),
      served: ['t1'],
      tombstoned: [],
    });
    // The row READS fine; only the write fails, which is the whole shape of the finding — a
    // load failure is already a boot refusal (`restore`).
    const { reader } = silentReader(env, {
      load: rows.store.load,
      save: jest.fn(async () => {
        throw new Error('MongoWriteConcernError');
      }),
    });
    stubTransport([catalogFor(['t1', 't2'], { revision: 4 })]);

    await expect(reader.onModuleInit()).rejects.toThrow(/could not read a usable runtime/);
    expect(reader.current()).toBeUndefined();
    expect(rows.held?.served).toEqual(['t1']);
  });

  /* -----------------------------------------------------------------------------------------
   * AND THE ROW IS SHARED, SO A WRITE THAT DID NOT THROW IS STILL NOT A WRITE THAT LANDED.
   *
   * `reports` runs one replica, but a rolling update runs the old pod and the new one over the same
   * collection — a second writer on every deploy. The write is a compare-and-set, so losing it is
   * the guard working and must not throw; and because it must not throw, "no exception" carried no
   * information at all. The reader used to advance its memory on exactly that, which is the round-1
   * defect (memory ahead of disk) reached by a second path.
   * ----------------------------------------------------------------------------------------- */

  // THE REVIEWER'S REPRODUCTION, IN FULL. Readers A and B both hold revision 4 with `gone-ltd`
  // alive. A accepts revision 5 tombstoning it. B, still holding revision 4, is then handed revision
  // 6 serving `gone-ltd` again — a restored authority answering the pod that has not caught up. Not
  // one of B's own checks can see the deletion: it is in A's write, not in B's floor.
  //
  // Two things have to be true afterwards and both are asserted. B must not serve the erased
  // customer, and B must not have written `gone-ltd` back into the row's `served` beside the
  // `$addToSet`-preserved tombstone — a row that says both things about one realm refuses every
  // later catalog as `resurrected` or `shrunk` until one arrives that both omits the realm and still
  // carries its `DELETED` tombstone. That document clears the row (the test below this one is it),
  // so the wedge is not permanent by construction; what `$nin` buys is that the corruption never
  // lands, rather than landing and waiting for a specific later publish that may never come.
  //
  // MUTATION PROOF: drop the read-back tombstone check in `adopt` and the first three assertions go
  // red — B serves `gone-ltd`. Drop `memoryStore`'s `resurrecting` clause — the double's mirror of
  // the store's `$nin` — and the last two go red: the row ends up at revision 6 serving a realm it
  // also tombstones. It has to be the DOUBLE here, and saying "the store's filter" was sloppy: this
  // test runs against `memoryStore`, so mutating the real `$nin` leaves it green. The production
  // clause is pinned by the two `mongoTenantCatalogFloorStore` filter tests below, and both go red
  // when it is removed.
  it('refuses a realm tombstoned by another writer', async () => {
    const env = envWithDeployed(['tenant-9']);
    const rows = memoryStore();
    const atFour = catalogFor(['tenant-9', 'gone-ltd'], { revision: 4 });

    const sendA = stubTransport([atFour]);
    const a = silentReader(env, rows.store);
    await a.reader.refresh(0);

    // B reads the same revision, so its floor is revision 4 and knows no tombstone. Its client is
    // created here, which is why it keeps answering from `sendB` after `sendA` is re-pointed.
    const sendB = stubTransport([atFour]);
    const b = silentReader(env, rows.store);
    await b.reader.refresh(0);

    // A accepts the deletion.
    sendA.mockImplementation(() =>
      of(
        catalogFor(['tenant-9'], {
          revision: 5,
          lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
        }),
      ),
    );
    await a.reader.refresh(CATALOG_CACHE_TTL_MS);
    expect(rows.held?.tombstoned).toEqual(['gone-ltd']);

    // And B is handed a higher revision that serves it again.
    sendB.mockImplementation(() => of(catalogFor(['tenant-9', 'gone-ltd'], { revision: 6 })));
    await b.reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(b.reader.status()?.revision).toBe(4);
    expect(b.reader.status()?.lastRefusal).toBe('resurrected');
    expect(b.warn).toHaveBeenCalledWith(expect.stringContaining('another writer'));
    expect(rows.held?.revision).toBe(5);
    expect(rows.held?.served).toEqual(['tenant-9']);
  });

  // WHAT A CONTRADICTORY ROW ACTUALLY COSTS, MEASURED RATHER THAN ASSERTED — and it is less than
  // this lane claimed. The `$nin` clause was justified as preventing a PERMANENT wedge that only an
  // operator editing the collection could clear. It is not intrinsically permanent: a canonical
  // catalog that omits the realm and still carries its `DELETED` tombstone passes the shrink check
  // (the realm is tombstoned, so it is not "dropped"), unions the tombstone, `$set`s the realm out of
  // `served`, and the row is clean again — as this test shows, starting from exactly the row the
  // previous test proves `$nin` prevents.
  //
  // The clause is still right and stays: it stops the corruption landing at all, instead of landing
  // and depending on that one shape of later document to clear it. And the dependence is real —
  // once tenancy stops carrying the `DELETED` entry for an old deletion, a later catalog that merely
  // omits the realm is refused as `shrunk`, and then there is no exit but an operator edit.
  it('clears a contradictory row when a later catalog omits the realm and still marks it DELETED', async () => {
    const env = envWithDeployed(['tenant-9']);
    // The row `$nin` exists to prevent: `gone-ltd` served AND tombstoned at once.
    const rows = memoryStore({
      revision: 6,
      digest: 'b'.repeat(64),
      served: ['gone-ltd', 'tenant-9'],
      tombstoned: ['gone-ltd'],
    });
    stubTransport([
      catalogFor(['tenant-9'], {
        revision: 7,
        lifecycle: { 'tenant-9': 'ACTIVE', 'gone-ltd': 'DELETED' },
      }),
    ]);

    const { reader } = silentReader(env, rows.store);
    await reader.onModuleInit();

    expect(reader.status()?.revision).toBe(7);
    expect(reader.status()?.lastRefusal).toBeUndefined();
    expect(rows.held?.served).toEqual(['tenant-9']);
    expect(rows.held?.tombstoned).toEqual(['gone-ltd']);
  });

  // THE SAME RULE WITHOUT A TOMBSTONE IN IT: the row this pod did not win. B's floor is revision 4,
  // so B's own "one revision cannot mean two catalogs" check has nothing to fire against when it is
  // handed a revision 5 that differs from the revision 5 A already stored. Under the old `$lte`
  // filter B simply overwrote A's `digest` and `served` and served its own copy, and the two pods
  // disagreed about the customer list with the row backing whichever wrote last.
  //
  // MUTATION PROOF: restore the `revision: { $lte }` filter and the last two assertions go red — B
  // overwrites the row and adopts. Ignore the read-back revision/digest comparison in `adopt` and
  // the first three go red — B serves a revision the row does not describe.
  it('refuses a catalog whose floor another reader superseded', async () => {
    const env = envWithDeployed(['tenant-9']);
    const rows = memoryStore();
    const atFour = catalogFor(['tenant-9'], { revision: 4 });
    const aFive = catalogFor(['tenant-9'], { revision: 5 });
    // Same revision, different content: the shape a regressed or half-published authority answers
    // with, and the one the digest exists to catch.
    const bFive = catalogFor(['tenant-9'], {
      revision: 5,
      generatedAt: '2026-08-12T00:00:01.000Z',
    });

    const sendA = stubTransport([atFour]);
    const a = silentReader(env, rows.store);
    await a.reader.refresh(0);

    const sendB = stubTransport([atFour]);
    const b = silentReader(env, rows.store);
    await b.reader.refresh(0);

    sendA.mockImplementation(() => of(aFive));
    await a.reader.refresh(CATALOG_CACHE_TTL_MS);

    sendB.mockImplementation(() => of(bFive));
    await b.reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(b.reader.status()?.revision).toBe(4);
    expect(b.reader.status()?.lastRefusal).toBe('floor-superseded');
    expect(b.warn).toHaveBeenCalledWith(expect.stringContaining('the row holds revision 5'));
    expect(rows.held?.digest).toBe(digestOf(aFive));
    expect(a.warn).not.toHaveBeenCalled();
  });

  /* -----------------------------------------------------------------------------------------
   * WHAT `health.deep` IS ALLOWED TO SEE. The refusal messages name missing tenant ids; the code
   * does not, and the code is the half that leaves this process.
   * ----------------------------------------------------------------------------------------- */

  // MUTATION PROOF: stop clearing `lastRefusalCode` on a successful adopt and the second assertion
  // goes red — a pod that recovered still reports the refusal it recovered from, for ever.
  it('reports which kind of refusal is ongoing, and forgets it once a read lands', async () => {
    const send = stubTransport([catalogDocument()]);
    const { reader } = silentReader();
    await reader.refresh(0);
    expect(reader.status(0)?.lastRefusal).toBeUndefined();

    send.mockImplementation(() => throwError(() => new Error('ECONNREFUSED')));
    await reader.refresh(CATALOG_CACHE_TTL_MS);
    expect(reader.status(CATALOG_CACHE_TTL_MS)?.lastRefusal).toBe('unreachable');

    send.mockImplementation(() => of(catalogDocument({ revision: 5 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS * 2);
    expect(reader.status(CATALOG_CACHE_TTL_MS * 2)?.lastRefusal).toBeUndefined();
  });

  // HOW LONG THE REFUSALS HAVE BEEN RUNNING IS A SEPARATE FACT FROM HOW OLD THE CATALOG IS, and it
  // is the one `health.deep` turns into a failure. A pod nobody has asked for a report simply gets
  // old; a pod turning down every answer it is given has a frozen customer list.
  //
  // MUTATION PROOF: set `refusingSince` on every refusal instead of `??=` and the third assertion
  // goes red — the streak restarts on each refusal and can never reach the bound that fails it.
  // Stop clearing it on a successful adopt and the last assertion goes red.
  it('measures the current refusal run from its first refusal, and forgets it once a read lands', async () => {
    const send = stubTransport([catalogDocument()]);
    const { reader } = silentReader();
    await reader.refresh(0);
    expect(reader.status(0)?.refusedForSeconds).toBeUndefined();

    send.mockImplementation(() => throwError(() => new Error('ECONNREFUSED')));
    await reader.refresh(CATALOG_CACHE_TTL_MS);
    await reader.refresh(CATALOG_CACHE_TTL_MS * 20);

    // Measured from the FIRST refusal (30 s in), not the latest one (600 s in).
    expect(reader.status(CATALOG_CACHE_TTL_MS * 21)?.refusedForSeconds).toBe(600);

    send.mockImplementation(() => of(catalogDocument({ revision: 5 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS * 22);
    expect(reader.status(CATALOG_CACHE_TTL_MS * 23)?.refusedForSeconds).toBeUndefined();
  });

  it('names the refusal by kind rather than by message', async () => {
    const send = stubTransport([catalogFor(['t1', 't2'])]);
    const { reader } = silentReader(envWithDeployed(['t1', 't2']));
    await reader.refresh(0);

    // The inventory grew under a running pod — the ordinary way the parity gate fires — so this is
    // a refusal reported by a pod that is still serving, which is the only state the health surface
    // can report a refusal KIND from at all.
    send.mockImplementation(() => of(catalogFor(['t1'], { revision: 5 })));
    await reader.refresh(CATALOG_CACHE_TTL_MS);

    expect(reader.status()?.lastRefusal).toBe('not-covering');
    expect(Object.keys(reader.current() ?? {})).toEqual(['t1', 't2']);
  });
});

describe('mongoTenantCatalogFloorStore', () => {
  const DIGEST = 'a'.repeat(64);
  const FLOOR = { revision: 8, digest: DIGEST, served: ['t1'], tombstoned: ['gone-ltd'] };

  function fakeModel(row: unknown, updateError?: unknown, indexError?: unknown) {
    const createIndexes = jest.fn(async () => {
      if (indexError) throw indexError;
    });
    const updateOne = jest.fn(() => ({
      exec: jest.fn(async () => {
        if (updateError) throw updateError;
        return undefined;
      }),
    }));
    const findOne = jest.fn(() => ({ lean: () => ({ exec: jest.fn(async () => row) }) }));
    return {
      model: { findOne, updateOne, createIndexes } as never,
      findOne,
      updateOne,
      createIndexes,
    };
  }

  const duplicateKey = (message: string) => Object.assign(new Error(message), { code: 11000 });

  /**
   * A FRESH COLLECTION WITH THE INDEX BUILD IN FLIGHT — the state the reviewer's two-writer race
   * needs, and the only state in which it exists.
   *
   * It models the two facts that matter and nothing else. The index build is not instant, so a write
   * issued without waiting for it runs while `indexed` is still false. And an upsert whose filter
   * misses falls through to an insert, which SUCCEEDS on an unindexed collection and is a
   * duplicate-key error once the index is there. Every filter misses here because the collection
   * starts empty, which is exactly the case under test — no filter matching is modelled, because on
   * an empty collection there is nothing to match.
   */
  function freshCollection(seed: unknown[] = []) {
    const rows = [...seed];
    let indexed = false;
    const createIndexes = jest.fn(async () => {
      await new Promise((resolve) => setImmediate(resolve));
      if (rows.length > 1) throw duplicateKey('E11000 report_tenant_catalog_state_key_unique');
      indexed = true;
    });
    const updateOne = jest.fn((_filter: unknown, update: { $set: unknown }) => ({
      exec: async () => {
        if (indexed && rows.length) throw duplicateKey('E11000 duplicate key');
        rows.push({ ...(update.$set as object), tombstoned: [] });
      },
    }));
    const findOne = jest.fn(() => ({ lean: () => ({ exec: jest.fn(async () => rows[0]) }) }));
    return {
      model: { findOne, updateOne, createIndexes } as never,
      createIndexes,
      updateOne,
      findOne,
      rows,
    };
  }

  it('reports no floor when nothing has ever been stored', async () => {
    const { model } = fakeModel(null);

    await expect(mongoTenantCatalogFloorStore(model).load()).resolves.toBeNull();
  });

  // A ROW IT CANNOT TRUST IS NOT "NO ROW". Returning `null` for a malformed row said "this pod has
  // never accepted a catalog", which disarms every backwards check — the exact state the durable
  // floor exists to prevent — and it did so silently. And the revision was believed on its own,
  // while only the document was validated, so a row whose revision did not describe its content
  // could sit arbitrarily high and refuse every legitimate catalog for ever.
  //
  // AND AN ABSENT TENANT LIST IS ALSO A ROW IT CANNOT TRUST, not an empty one. A floor that has
  // forgotten which tenants it accepted is a floor with the shrink and resurrection refusals
  // disarmed; reading it as `[]` disarms them silently, which is the same failure as reading a
  // malformed row as "no floor".
  //
  // MUTATION PROOF: replace the throw with `return null` and all eight go red with 'Received
  // promise resolved instead of rejected'. Default `served`/`tombstoned` to `[]` instead of
  // refusing, and the last four go red the same way.
  it('refuses to boot on a stored floor it cannot trust, rather than reading it as no floor', async () => {
    const bad = [
      { revision: 9 },
      { revision: 0, digest: DIGEST, served: [], tombstoned: [] },
      { revision: 1.5, digest: DIGEST, served: [], tombstoned: [] },
      { revision: 9, digest: 'not-a-digest', served: [], tombstoned: [] },
      { revision: 9, digest: DIGEST, tombstoned: [] },
      { revision: 9, digest: DIGEST, served: [] },
      { revision: 9, digest: DIGEST, served: ['t1', '  '], tombstoned: [] },
      { revision: 9, digest: DIGEST, served: [], tombstoned: 'gone-ltd' },
    ];

    for (const row of bad) {
      const { model } = fakeModel(row);
      await expect(mongoTenantCatalogFloorStore(model).load()).rejects.toThrow(
        /not a floor this pod can trust/,
      );
    }
  });

  it('round-trips the revision, the digest and both tenant lists', async () => {
    const { model } = fakeModel({ key: 'report-tenant-catalog', ...FLOOR, revision: 7 });

    await expect(mongoTenantCatalogFloorStore(model).load()).resolves.toEqual({
      revision: 7,
      digest: DIGEST,
      served: ['t1'],
      tombstoned: ['gone-ltd'],
    });
  });

  // THE WRITE IS A COMPARE-AND-SET, NOT AN OVERWRITE, AND IT HAS THREE CONDITIONS RATHER THAN ONE.
  //
  // An unconditional upsert let a stalled pod's late write walk the floor BACKWARDS, which re-opens
  // the regressed-authority window the floor exists to close. `revision: { $lte }` closed that half
  // and left two more open, both of which need a SECOND writer to see — one replica today, but a
  // rolling update runs the old pod and the new one over the same row on every deploy:
  //
  //  - a pod holding a DIFFERENT document at the same revision overwrote the stored `digest` and
  //    `served`. `adopt` refuses that, but only against its own floor, so a pod whose floor is older
  //    never reaches the check and "one revision cannot mean two catalogs" held per pod, not per
  //    cell. The `$or`'s second clause makes the equal-revision case require an equal digest.
  //  - a pod that never saw a deletion wrote the erased realm back into `served`, beside the
  //    `$addToSet`-preserved tombstone, leaving a row that says both things about one realm and from
  //    which every later catalog is refused. `$nin` makes that write miss the row entirely.
  //
  // MUTATION PROOF: drop either clause and the matching assertion below goes red on the filter
  // comparison; the reader-level tests that turn on them are `refuses a catalog whose floor another
  // reader superseded` and `refuses a realm tombstoned by another writer`.
  it('writes the floor forwards only, at one digest per revision, and never over a tombstone', async () => {
    const { model, updateOne } = fakeModel(null);

    await mongoTenantCatalogFloorStore(model).save(FLOOR);

    expect(updateOne).toHaveBeenCalledWith(
      {
        key: 'report-tenant-catalog',
        $or: [{ revision: { $lt: 8 } }, { revision: 8, digest: DIGEST }],
        tombstoned: { $nin: ['t1'] },
      },
      expect.objectContaining({
        $set: {
          key: 'report-tenant-catalog',
          revision: 8,
          digest: DIGEST,
          served: ['t1'],
        },
      }),
      { upsert: true },
    );
  });

  // THE TOMBSTONE LIST IS UNIONED BY THE DATABASE, NOT REPLACED BY THE WRITER, and a writer at the
  // SAME revision carrying the SAME document still matches, so the union still has to happen.
  //
  // `tombstoned` is the one field that is a function of this pod's HISTORY rather than of the
  // document it just read, so two readers legitimately hold different values for it at one revision:
  // a pod that restarted after a deletion was published, or one that simply never saw that document,
  // holds a shorter list. Under `$set` its next write erased the longer one, and a tombstone a
  // racing write can delete is not sticky — the resurrection refusal it feeds is disarmed with no
  // error anywhere. `$addToSet` makes the union the database's job, so there is no read-modify-write
  // window to lose it in.
  //
  // `served` stays a whole-array `$set` deliberately, and the assertion above pins that: it is a
  // pure function of the accepted document, `adopt` refuses an equal revision carrying different
  // content, and it MUST be able to shrink when a tenant is tombstoned.
  //
  // MUTATION PROOF: write `tombstoned` with `$set` alongside the others and this goes red on both
  // assertions — a stale writer's shorter list becomes the stored one.
  it('unions the tombstone list rather than letting a writer replace it', async () => {
    const { model, updateOne } = fakeModel(null);

    await mongoTenantCatalogFloorStore(model).save({
      ...FLOOR,
      tombstoned: ['gone-ltd', 'shut-co'],
    });

    // Whole-shape equality, so `tombstoned` reappearing inside `$set` fails here rather than being
    // tolerated beside the `$addToSet` that would then be decorative.
    expect(updateOne).toHaveBeenCalledWith(
      {
        key: 'report-tenant-catalog',
        $or: [{ revision: { $lt: 8 } }, { revision: 8, digest: DIGEST }],
        tombstoned: { $nin: ['t1'] },
      },
      {
        $set: { key: 'report-tenant-catalog', revision: 8, digest: DIGEST, served: ['t1'] },
        $addToSet: { tombstoned: { $each: ['gone-ltd', 'shut-co'] } },
      },
      { upsert: true },
    );
  });

  // A LOSING COMPARE-AND-SET IS NOT AN ERROR AND IT IS NOT A SUCCESS. THE RULE THIS TEST CARRIES
  // CHANGED, AND THIS IS WHY.
  //
  // It used to read "treats a losing compare-and-set as success", and the store's behaviour has not
  // changed: a missed filter falls through to an insert, the unique key index turns that into
  // 11000, and 11000 means the guard refused rather than the database failed — so it is still
  // swallowed, and any other write error is still a real failure that goes up to `persist`.
  //
  // What was wrong was calling that SUCCESS, because the caller acted on it. `save` returns nothing
  // either way, so "it did not throw" was indistinguishable from "it stored this floor" — and the
  // one case where they differ is exactly the case here, where another writer owns the row. The
  // reader then advanced its in-memory floor over a row it had not written and served a catalog the
  // durable row did not support: the round-1 defect, reached by a different path.
  //
  // So the rule is now that the store REPORTS NOTHING about what it stored, and the second half of
  // this test is what makes that usable: after the losing write, `load` still answers with the
  // winner's row, which is what `persist` reads back and `adopt` compares against.
  //
  // MUTATION PROOF: swallow every error and the last third goes red with 'Received promise resolved
  // instead of rejected'.
  it('loses a compare-and-set without throwing, and still reads back the winner', async () => {
    const winner = { key: 'report-tenant-catalog', ...FLOOR, revision: 9 };
    const duplicate = fakeModel(
      winner,
      Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
      }),
    );
    const store = mongoTenantCatalogFloorStore(duplicate.model);

    await expect(store.save({ ...FLOOR, revision: 2 })).resolves.toBeUndefined();

    // The half that makes the swallow safe: nothing about the losing write reached the row, and the
    // caller can tell — which it could not do from `save` alone.
    await expect(store.load()).resolves.toEqual({
      revision: 9,
      digest: DIGEST,
      served: ['t1'],
      tombstoned: ['gone-ltd'],
    });

    const broken = fakeModel(null, new Error('MongoWriteConcernError'));
    await expect(
      mongoTenantCatalogFloorStore(broken.model).save({ ...FLOOR, revision: 2 }),
    ).rejects.toThrow(/MongoWriteConcernError/);
  });

  /* -----------------------------------------------------------------------------------------
   * AND A DECLARED UNIQUE INDEX IS NOT AN INDEX THAT EXISTS YET.
   *
   * Every rule above is enforced by one thing: an upsert whose filter misses becomes an insert, and
   * the insert loses on the unique key. Mongoose builds that index in the background and does not
   * wait for it, and mongo enforces nothing until the build completes — so on a fresh collection the
   * whole compare-and-set was decorative for as long as the build took. The write path now awaits
   * it, exactly as the scheduled-tick lock does (`ReportsService.ensureScheduledTickIndexes`).
   * ----------------------------------------------------------------------------------------- */

  // THE REVIEWER'S REPRODUCTION: two writers, no index. A rolling update runs the old pod and the
  // new one over this collection, and on a cell that has never written it the first two writes can
  // both arrive before the build finishes. Both filters miss (there is no row), both fall through to
  // an insert, and without the index both inserts SUCCEED — two rival singleton rows, after which
  // `$nin` cannot see a tombstone that lives in the other row, `findOne` returns whichever the driver
  // hands back, and nothing in this file ever removes the duplicate.
  //
  // MUTATION PROOF: drop `await ensureIndexes()` from `save` and this goes red with two rows. Call
  // it without awaiting and it goes red the same way. Build the index per write instead of once per
  // process and the last assertion goes red.
  it('cannot leave two rival rows on a collection whose index is still building', async () => {
    const collection = freshCollection();
    const store = mongoTenantCatalogFloorStore(collection.model);

    await Promise.all([
      store.save({ ...FLOOR, revision: 8 }),
      store.save({ ...FLOOR, revision: 9, digest: 'b'.repeat(64) }),
    ]);

    // One row, because the loser's insert was a duplicate key — which `save` swallows, since a lost
    // compare-and-set is the guard working.
    expect(collection.rows).toHaveLength(1);
    expect(collection.createIndexes).toHaveBeenCalledTimes(1);
  });

  // AND THE BUILD IS ALSO THE ONLY DETECTOR OF RIVAL ROWS THAT ARE ALREADY THERE. Nothing in this
  // store deletes a duplicate, so a collection corrupted before the wait existed cannot be repaired
  // from here — but it can be refused instead of read. A unique index cannot be built over duplicate
  // keys, so the build fails, `load` throws, and `restore` turns that into a boot refusal naming the
  // collection. The alternative is `findOne` returning an arbitrary one of the rivals for ever.
  //
  // MUTATION PROOF: drop `await ensureIndexes()` from `load` and both assertions go red — it
  // resolves with whichever row came back first.
  it('refuses to read a collection an earlier build left with rival rows', async () => {
    const rival = { key: 'report-tenant-catalog', ...FLOOR };
    const collection = freshCollection([rival, { ...rival, revision: 3 }]);

    await expect(mongoTenantCatalogFloorStore(collection.model).load()).rejects.toThrow(/E11000/);
    expect(collection.findOne).not.toHaveBeenCalled();
  });

  // A FAILED INDEX BUILD IS A WRITE FAILURE, NOT A LOST RACE, and the two are told apart by where
  // the wait sits rather than by inspecting the error. Both surface as 11000 — the build fails that
  // way over duplicate keys — and 11000 inside `save`'s catch means "the compare-and-set lost",
  // which is deliberately swallowed. Awaiting the build OUTSIDE the try is what stops a corrupt
  // collection being reported as a race the caller may carry on from.
  //
  // MUTATION PROOF: move `await ensureIndexes()` inside the `try` and this goes red with 'Received
  // promise resolved instead of rejected' — `persist` would then read back an arbitrary row and
  // adopt over it.
  it('reports a failed index build as a write failure rather than a lost compare-and-set', async () => {
    const { model, updateOne } = fakeModel(
      null,
      undefined,
      duplicateKey('E11000 index build failed'),
    );

    await expect(mongoTenantCatalogFloorStore(model).save(FLOOR)).rejects.toThrow(/index build/);
    expect(updateOne).not.toHaveBeenCalled();
  });

  // AND ONE BLIP MUST NOT WEDGE THE POD FOR ITS WHOLE LIFE. The build is memoised so it runs once
  // per process rather than once per write. Memoising the FAILURE too would not let anything write
  // unguarded -- `save` awaits the memoised promise BEFORE `updateOne`, so a cached rejection blocks
  // every write rather than admitting one. An earlier draft of this comment said the opposite and
  // then contradicted itself one line later; the reset is about AVAILABILITY, not about guarding.
  // What it actually costs is a pod that met one network error at boot and can never serve again
  // until it is restarted, while the database beside it is healthy.
  //
  // MUTATION PROOF: drop the `indexesReady = undefined` reset from the catch and the second save
  // goes red -- the pod never retries the build, so it never writes again.
  it('retries the index build after a failure instead of caching it', async () => {
    let attempts = 0;
    const updateOne = jest.fn(() => ({ exec: jest.fn(async () => undefined) }));
    const model = {
      findOne: jest.fn(() => ({ lean: () => ({ exec: jest.fn(async () => null) }) })),
      updateOne,
      createIndexes: jest.fn(async () => {
        attempts += 1;
        if (attempts === 1) throw new Error('MongoNetworkError');
      }),
    } as never;
    const store = mongoTenantCatalogFloorStore(model);

    await expect(store.save(FLOOR)).rejects.toThrow(/MongoNetworkError/);
    await expect(store.save(FLOOR)).resolves.toBeUndefined();
    expect(attempts).toBe(2);
    expect(updateOne).toHaveBeenCalledTimes(1);
  });
});
