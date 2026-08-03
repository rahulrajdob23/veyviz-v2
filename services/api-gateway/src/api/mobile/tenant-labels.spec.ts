import { Logger } from '@nestjs/common';
import { configuredTenantLabels, tenantDisplayName } from './tenant-labels';

describe('configuredTenantLabels', () => {
  const original = process.env.TENANT_DISCOVERY_CONFIG_JSON;

  afterEach(() => {
    jest.restoreAllMocks();
    if (original === undefined) delete process.env.TENANT_DISCOVERY_CONFIG_JSON;
    else process.env.TENANT_DISCOVERY_CONFIG_JSON = original;
  });

  it('reads configured display names', () => {
    process.env.TENANT_DISCOVERY_CONFIG_JSON = JSON.stringify({
      tenants: [{ realm: 'kgf-studio', displayName: 'KGF Studio' }],
    });

    expect(tenantDisplayName('kgf-studio')).toBe('KGF Studio');
  });

  // A broken document and a deployment with no labels configured both produce an
  // empty map, so without this the two are indistinguishable - and the visible
  // symptom is only that every business name disappears from every phone.
  it('reports an unreadable config instead of silently returning no labels', () => {
    const reported = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    process.env.TENANT_DISCOVERY_CONFIG_JSON = '{"tenants": [ not json';

    expect(configuredTenantLabels().size).toBe(0);
    expect(reported).toHaveBeenCalledTimes(1);
    expect(reported.mock.calls[0][0]).toContain(
      'tenant_discovery_config_unreadable',
    );

    // Read on every mobile request; one line per bad document, not per request.
    expect(configuredTenantLabels().size).toBe(0);
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it('reports a config whose tenants field is not a list', () => {
    const reported = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    process.env.TENANT_DISCOVERY_CONFIG_JSON = JSON.stringify({
      tenants: { 'kgf-studio': 'KGF Studio' },
    });

    expect(configuredTenantLabels().size).toBe(0);
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it('stays silent when nothing is configured at all', () => {
    const reported = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    delete process.env.TENANT_DISCOVERY_CONFIG_JSON;

    expect(configuredTenantLabels().size).toBe(0);
    expect(reported).not.toHaveBeenCalled();
  });
});
