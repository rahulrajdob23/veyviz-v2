import { MeasurementV2Service } from './measurement-v2.service';

describe('tenant-scoped measurement capabilities', () => {
  const keys = ['MEASUREMENT_V2_INGEST_ENABLED', 'MEASUREMENT_V2_RULE_ENGINE_MODE', 'MEASUREMENT_V2_TENANT_ALLOWLIST', 'MEASUREMENT_V2_COUNT_ONLY_ENABLED'];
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
  it('advertises only counts for the commissioned camera while preserving the existing active evaluator', () => {
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'gated-community';
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'false';
    const scope = { registryId: 'assigned-camera', boundaryIds: ['assigned-line'] };
    const scoped = service.capabilities('rameez', true, scope).data;
    expect(scoped).toMatchObject({
      available: false, ruleEvaluationAvailable: false, acquisitionAvailable: true,
      supportedPredicates: [], supportedMeasurementKinds: ['line_crossing'], exactCrossingScope: scope,
    });
    expect(service.capabilities('rameez', true).data.acquisitionAvailable).toBe(false);
    expect(service.capabilities('gated-community').data).toMatchObject({ acquisitionAvailable: true, ruleEvaluationAvailable: true });
  });

  it('adds crossing only for admitted acquisition and never as a predicate', () => {
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
    process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'off';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'gated-community';
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'false';
    expect(service.capabilities('gated-community', true).data.supportedMeasurementKinds).not.toContain('line_crossing');
    process.env.MEASUREMENT_V2_COUNT_ONLY_ENABLED = 'true';
    const countOnly = service.capabilities('gated-community', true).data;
    expect(countOnly).toMatchObject({available:false, acquisitionAvailable:true, ruleEvaluationAvailable:false});
    expect(countOnly.supportedMeasurementKinds).toContain('line_crossing');
    expect(countOnly.supportedPredicates).not.toContain('line_crossing');
    expect(service.capabilities('gated-community', false).data.supportedMeasurementKinds).not.toContain('line_crossing');
    expect(service.capabilities('foreign', true).data.supportedMeasurementKinds).not.toContain('line_crossing');
  });
});
