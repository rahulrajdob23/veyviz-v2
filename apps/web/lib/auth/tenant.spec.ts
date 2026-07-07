import { resolveStaticTenant, resolveTenantFromRequestState } from '@/lib/auth/tenant';

describe('tenant resolution', () => {
  it('prefers the static tenant environment over request state', () => {
    expect(
      resolveTenantFromRequestState(
        {
          queryTenant: 'query-tenant',
          cookieTenant: 'cookie-tenant',
        },
        { KEYCLOAK_REALM: 'env-tenant' },
      ),
    ).toBe('env-tenant');
  });

  it('allows an explicitly allowlisted request tenant to override the static default', () => {
    expect(
      resolveTenantFromRequestState(
        {
          queryTenant: 'tenant-b',
          cookieTenant: 'tenant-c',
        },
        {
          NEXT_PUBLIC_DEFAULT_TENANT: 'tenant-a',
          KEYCLOAK_ALLOWED_TENANTS: 'tenant-a, tenant-b',
        },
      ),
    ).toBe('tenant-b');

    expect(
      resolveTenantFromRequestState(
        {
          queryTenant: 'tenant-x',
          cookieTenant: 'tenant-b',
        },
        {
          NEXT_PUBLIC_DEFAULT_TENANT: 'tenant-a',
          KEYCLOAK_ALLOWED_TENANTS: 'tenant-a, tenant-b',
        },
      ),
    ).toBe('tenant-a');
  });

  it('prefers explicit query tenant before cookie and edge header fallbacks', () => {
    expect(
      resolveTenantFromRequestState(
        {
          headerTenant: 'edge-tenant',
          queryTenant: 'query-tenant',
          cookieTenant: 'cookie-tenant',
        },
        {},
      ),
    ).toBe('query-tenant');

    expect(
      resolveTenantFromRequestState(
        { cookieTenant: 'cookie-tenant', headerTenant: 'edge-tenant' },
        {},
      ),
    ).toBe('cookie-tenant');

    expect(
      resolveTenantFromRequestState({ queryTenant: '   ', headerTenant: 'edge-tenant' }, {}),
    ).toBe('edge-tenant');

    expect(resolveTenantFromRequestState({}, {})).toBe('master');
  });

  it('returns the first configured static tenant candidate', () => {
    expect(resolveStaticTenant({ NEXT_PUBLIC_DEFAULT_TENANT: 'tenant-a' })).toBe('tenant-a');
    expect(resolveStaticTenant({ KEYCLOAK_DEFAULT_TENANT: 'tenant-b' })).toBe('tenant-b');
    expect(resolveStaticTenant({ KEYCLOAK_REALM: 'tenant-c' })).toBe('tenant-c');
    expect(resolveStaticTenant({})).toBeNull();
  });
});
