import { APP_GUARD } from '@nestjs/core';

/**
 * The APP_GUARD chain is security-ordered, and nothing else asserted that order: deleting the
 * PlatformRealmGuard registration, or moving it after PermissionsGuard, left every other test in
 * this service green while the operator console lost its realm gate.
 *
 * This reads the real `providers` metadata off `AppModule`, so it fails on a reorder or a removal
 * in `app.module.ts` itself, not on a copy of the list.
 */
describe('AppModule guard chain', () => {
  const originalRouteGroups = process.env.API_GATEWAY_ROUTE_GROUPS;
  const originalWsTicketSecret = process.env.WS_TICKET_SECRET;

  afterEach(() => {
    if (originalRouteGroups === undefined) {
      delete process.env.API_GATEWAY_ROUTE_GROUPS;
    } else {
      process.env.API_GATEWAY_ROUTE_GROUPS = originalRouteGroups;
    }
    if (originalWsTicketSecret === undefined) {
      delete process.env.WS_TICKET_SECRET;
    } else {
      process.env.WS_TICKET_SECRET = originalWsTicketSecret;
    }
    jest.resetModules();
  });

  // Imported once, asserted many times. Importing AppModule pulls in every controller and service
  // module in the gateway, so doing it per-test measurably slowed the whole worker pool and pushed
  // unrelated suites over their jest timeouts.
  async function guardChain(): Promise<string[]> {
    process.env.API_GATEWAY_ROUTE_GROUPS = 'core';
    process.env.WS_TICKET_SECRET = 'test-secret-with-enough-length';
    const { AppModule } = await import('./app.module');
    const providers =
      (Reflect.getMetadata('providers', AppModule) as unknown[]) ?? [];

    return providers
      .filter(
        (
          provider,
        ): provider is { provide: unknown; useClass: { name: string } } =>
          typeof provider === 'object' &&
          provider !== null &&
          (provider as { provide?: unknown }).provide === APP_GUARD,
      )
      .map((provider) => provider.useClass.name);
  }

  it('runs the platform realm gate after authentication and before permissions', async () => {
    const chain = await guardChain();

    // Exact order, not "contains": PlatformRealmGuard needs req.user, which only OidcGuard sets,
    // and it must refuse before PermissionsGuard evaluates anything — otherwise a refused caller
    // still produces an `allow` policy-audit record for a request that did not happen.
    expect(chain).toEqual([
      'OidcGuard',
      'PlatformRealmGuard',
      'LegalAcceptanceGuard',
      'RolesGuard',
      'PermissionsGuard',
    ]);

    // The same claim as an ordering invariant, so the reason survives a deliberate future change
    // to the middle of the chain rather than being re-pasted as a new literal list.
    expect(chain.indexOf('OidcGuard')).toBe(0);
    expect(chain.indexOf('PlatformRealmGuard')).toBeGreaterThan(
      chain.indexOf('OidcGuard'),
    );
    expect(chain.indexOf('PlatformRealmGuard')).toBeLessThan(
      chain.indexOf('PermissionsGuard'),
    );
  });
});
