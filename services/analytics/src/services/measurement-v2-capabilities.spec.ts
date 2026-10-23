import { MeasurementV2Service } from './measurement-v2.service';

describe('tenant-scoped measurement capabilities', () => {
  const keys = ['MEASUREMENT_V2_INGEST_ENABLED', 'MEASUREMENT_V2_RULE_ENGINE_MODE', 'MEASUREMENT_V2_TENANT_ALLOWLIST'];
  const previous = keys.map(key => [key, process.env[key]] as const);
  const service = new MeasurementV2Service({} as never);
  afterEach(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  it('admits only the explicitly enabled tenant and returns a typed denial for other tenants', () => {
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'gated-community';
    expect(service.capabilities('gated-community').data.available).toBe(true);
    expect(service.capabilities('foreign').data).toMatchObject({ schemaVersion: 2, tenantId: 'foreign', available: false });
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = '';
    expect(service.capabilities('gated-community').data.available).toBe(false);
  });
  it.each(['off', 'shadow'])('denies execution in %s mode', mode => {
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = mode;
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'gated-community';
    expect(service.capabilities('gated-community').data.available).toBe(false);
  });
});
