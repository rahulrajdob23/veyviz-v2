import { NotFoundException, type ExecutionContext } from '@nestjs/common';
import { tenantState } from '../../auth/tenant-state';
import { MobileAvailabilityGuard } from './mobile-availability.guard';

function context(request: Record<string, unknown>): ExecutionContext {
  // Express always populates `req.path` (`parseurl(req).pathname`), so a fixture carrying only
  // `url` is a shape the wire never produces. Derived here, once.
  if (typeof request.path !== 'string') {
    request.path = new URL(
      String(request.url ?? '/'),
      'http://localhost',
    ).pathname;
  }
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('MobileAvailabilityGuard', () => {
  const original = {
    api: process.env.MOBILE_API_V1_ENABLED,
    tenants: process.env.MOBILE_API_V1_ALLOWED_TENANTS,
    stream: process.env.MOBILE_STREAM_TOKEN_ENABLED,
    exports: process.env.MOBILE_RECORDING_EXPORT_ENABLED,
    lpr: process.env.MOBILE_LNPR_ENABLED,
    push: process.env.MOBILE_PUSH_ENABLED,
  };

  // Stubbed for every test, `undefined` by default: an unreadable catalog contributes NOTHING, so
  // the cases below that predate the catalog assert exactly the env-list behaviour they always did.
  let realms: jest.SpyInstance;

  beforeEach(() => {
    realms = jest
      .spyOn(tenantState, 'catalogRealms')
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.MOBILE_API_V1_ENABLED = original.api;
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = original.tenants;
    process.env.MOBILE_STREAM_TOKEN_ENABLED = original.stream;
    process.env.MOBILE_RECORDING_EXPORT_ENABLED = original.exports;
    process.env.MOBILE_LNPR_ENABLED = original.lpr;
    process.env.MOBILE_PUSH_ENABLED = original.push;
  });

  function enableBase() {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf,pukalakkatt';
  }

  it('fails closed when the API flag is absent', async () => {
    delete process.env.MOBILE_API_V1_ENABLED;
    process.env.MOBILE_API_V1_ALLOWED_TENANTS = 'kgf';
    const guard = new MobileAvailabilityGuard();

    await expect(
      guard.canActivate(
        context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'kgf' } }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('fails closed when the tenant allowlist is empty or does not match', async () => {
    process.env.MOBILE_API_V1_ENABLED = 'true';
    const guard = new MobileAvailabilityGuard();

    for (const tenants of ['', 'pukalakkatt']) {
      process.env.MOBILE_API_V1_ALLOWED_TENANTS = tenants;
      await expect(
        guard.canActivate(
          context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'kgf' } }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
  });

  it('allows a base route only for an enabled allowlisted tenant', async () => {
    enableBase();
    const guard = new MobileAvailabilityGuard();

    await expect(
      guard.canActivate(
        context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'KGF' } }),
      ),
    ).resolves.toBe(true);
  });

  it('resolves the public auth tenant from query or body', async () => {
    enableBase();
    const guard = new MobileAvailabilityGuard();

    await expect(
      guard.canActivate(
        context({
          url: '/api/mobile/v1/auth/config?tenantId=kgf',
          query: { tenantId: 'kgf' },
        }),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        context({
          url: '/api/mobile/v1/auth/login',
          body: { tenantId: 'pukalakkatt' },
        }),
      ),
    ).resolves.toBe(true);
  });

  it.each([
    ['/api/mobile/v1/live/sessions', 'MOBILE_STREAM_TOKEN_ENABLED'],
    [
      '/api/mobile/v1/recordings/recording-1/exports',
      'MOBILE_RECORDING_EXPORT_ENABLED',
    ],
    [
      '/api/mobile/v1/recording-exports/job-1',
      'MOBILE_RECORDING_EXPORT_ENABLED',
    ],
    ['/api/mobile/v1/lpr/visits', 'MOBILE_LNPR_ENABLED'],
    ['/api/mobile/v1/devices', 'MOBILE_PUSH_ENABLED'],
  ])('requires its capability flag for %s', async (url, flag) => {
    enableBase();
    const guard = new MobileAvailabilityGuard();
    const request = context({ url, user: { tenantId: 'kgf' } });

    delete process.env[flag];
    await expect(guard.canActivate(request)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    process.env[flag] = 'true';
    await expect(guard.canActivate(request)).resolves.toBe(true);
  });

  /**
   * WALL 1, THE ONE THAT MADE EVERY OTHER MOBILE DOOR UNREACHABLE.
   *
   * Owner decision 2026-08-19: the phone works for every ACTIVE catalog customer with no
   * per-customer list edit. Every case here uses a realm that is NOT in the fixture's
   * `'kgf,pukalakkatt'`, so each one is 404 `mobile_api_unavailable` on the build that shipped —
   * the phone could not fetch a sign-in configuration for a workspace whose realm existed.
   */
  describe('a realm the deploy list never named but the catalog publishes', () => {
    const CATALOG_REALM = 'manga';

    it('admits a catalog realm the deploy list never named', async () => {
      enableBase();
      realms.mockResolvedValue([CATALOG_REALM, 'kgf']);
      // An ACTIVE customer is in BOTH catalog rosters. Stubbed here so this case stays green under
      // the mutation that swaps the door onto the ACTIVE-only roster, leaving the SUSPENDED case
      // below as the one that reddens — two controls that always redden together are one control.
      jest
        .spyOn(tenantState, 'catalogDiscoveryTenants')
        .mockResolvedValue([
          { realm: CATALOG_REALM, displayName: 'Manga Retail' },
        ]);
      const guard = new MobileAvailabilityGuard();

      await expect(
        guard.canActivate(
          context({
            url: '/api/mobile/v1/auth/login',
            body: { tenantId: CATALOG_REALM },
          }),
        ),
      ).resolves.toBe(true);
    });

    it('admits a SUSPENDED catalog customer, so the suspension reaches them instead of a 404', async () => {
      enableBase();
      // `catalogRealms()` is the lifecycle KEY set — every state, not the ACTIVE-only roster. Keyed
      // on ACTIVE this guard would answer 404 `mobile_api_unavailable`, a sentence about the
      // product that reads as our misconfiguration; admitted here, `verdictFor` downstream answers
      // the stable 403 `tenant_suspended` the app branches on. The guard cannot tell the two apart
      // and must not try: lifecycle is the single authority.
      //
      // A SUSPENDED customer is in the lifecycle keys and NOT in the ACTIVE-only roster — the exact
      // difference between the two accessors, stubbed here so this case alone reddens if the door
      // is ever moved onto the roster.
      realms.mockResolvedValue([CATALOG_REALM]);
      jest.spyOn(tenantState, 'catalogDiscoveryTenants').mockResolvedValue([]);
      const guard = new MobileAvailabilityGuard();

      await expect(
        guard.canActivate(
          context({
            url: '/api/mobile/v1/auth/login',
            body: { tenantId: CATALOG_REALM },
          }),
        ),
      ).resolves.toBe(true);
    });

    it('refuses when the catalog cannot be read, so an outage cannot open the phone door', async () => {
      enableBase();
      // A cold pod, an unreachable tenancy and a malformed document all land on `undefined`.
      realms.mockResolvedValue(undefined);
      const guard = new MobileAvailabilityGuard();

      await expect(
        guard.canActivate(
          context({
            url: '/api/mobile/v1/auth/login',
            body: { tenantId: CATALOG_REALM },
          }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('still refuses an unsafe realm name, and matches the catalog exactly rather than case-folded', async () => {
      enableBase();
      realms.mockResolvedValue(['../master', CATALOG_REALM]);
      const guard = new MobileAvailabilityGuard();

      // `lifecycle` is a raw string map whose KEYS are never validated upstream, so an unsafe realm
      // published there must not reach a Keycloak URL this pod builds.
      await expect(
        guard.canActivate(
          context({
            url: '/api/mobile/v1/auth/login',
            body: { tenantId: '../master' },
          }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      // Case-folding the catalog half would let a realm named `Manga` be admitted as `manga` and
      // then refused one layer down with a worse message. Realm names are case-sensitive; the env
      // half stays case-insensitive because that is what it already did.
      await expect(
        guard.canActivate(
          context({
            url: '/api/mobile/v1/auth/login',
            body: { tenantId: 'MANGA' },
          }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('never consults the catalog for a realm the deploy list already admits', async () => {
      enableBase();
      realms.mockResolvedValue(undefined);
      const guard = new MobileAvailabilityGuard();

      // Additive by construction: the env list is checked first and short-circuits, so a catalog
      // outage leaves the four hand-written customers working exactly as before.
      await expect(
        guard.canActivate(
          context({ url: '/api/mobile/v1/cameras', user: { tenantId: 'kgf' } }),
        ),
      ).resolves.toBe(true);
      expect(realms).not.toHaveBeenCalled();
    });
  });
});
