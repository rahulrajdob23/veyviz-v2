import {
  discoverTenantForEmail,
  listTenantDiscoveryCandidates,
  parseTenantDiscoveryConfig,
  type TenantDiscoveryConfig,
} from '@/lib/auth/tenant-discovery';

describe('tenant discovery', () => {
  const config: TenantDiscoveryConfig = {
    tenants: [
      {
        realm: 'tenant-a',
        displayName: 'Tenant A',
        emails: ['Admin@Veyviz.com'],
        emailDomains: ['veyviz.com'],
      },
      {
        realm: 'tenant-b',
        displayName: 'Tenant B',
        emails: ['viewer-b@veyviz.com'],
        emailDomains: ['branch.veyviz.com'],
      },
      {
        realm: 'tenant-c',
        displayName: 'Tenant C',
        emails: [],
        emailDomains: ['branch.veyviz.com'],
      },
    ],
  };

  it('normalizes email and prefers exact email matches before domain matches', () => {
    expect(discoverTenantForEmail(' Admin@VEYVIZ.com ', config, 'tenant-a,tenant-b')).toEqual({
      status: 'single',
      tenant: {
        realm: 'tenant-a',
        displayName: 'Tenant A',
      },
    });
  });

  it('returns a picker when an email domain maps to more than one allowed tenant', () => {
    expect(
      discoverTenantForEmail('operator@branch.veyviz.com', config, 'tenant-a,tenant-b,tenant-c'),
    ).toEqual({
      status: 'multiple',
      tenants: [
        { realm: 'tenant-b', displayName: 'Tenant B' },
        { realm: 'tenant-c', displayName: 'Tenant C' },
      ],
    });
  });

  it('filters unsafe and non-allowlisted realms before returning a match', () => {
    const unsafeConfig: TenantDiscoveryConfig = {
      tenants: [
        {
          realm: '../master',
          displayName: 'Unsafe',
          emails: ['admin@unsafe.test'],
          emailDomains: [],
        },
        {
          realm: 'tenant-safe',
          displayName: 'Safe',
          emails: ['admin@safe.test'],
          emailDomains: [],
        },
      ],
    };

    expect(
      discoverTenantForEmail('admin@unsafe.test', unsafeConfig, '../master,tenant-safe'),
    ).toEqual({
      status: 'none',
    });
    expect(discoverTenantForEmail('admin@safe.test', unsafeConfig, 'tenant-other')).toEqual({
      status: 'none',
    });
  });

  it('parses malformed discovery JSON as an empty closed config', () => {
    expect(parseTenantDiscoveryConfig('{not-json')).toEqual({ tenants: [] });
    expect(parseTenantDiscoveryConfig('[]')).toEqual({ tenants: [] });
  });

  it('lists safe allowed tenants for Keycloak-backed discovery fallback', () => {
    expect(listTenantDiscoveryCandidates(config, 'tenant-a,tenant-c')).toEqual([
      { realm: 'tenant-a', displayName: 'Tenant A' },
      { realm: 'tenant-c', displayName: 'Tenant C' },
    ]);
  });
});
