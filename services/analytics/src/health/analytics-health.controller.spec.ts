import { AnalyticsHealthController } from './analytics-health.controller';

describe('AnalyticsHealthController', () => {
  const previousEnv = { ...process.env };
  const dashboardProjectionStore = {
    runRuntimeRebuildProof: jest.fn().mockResolvedValue({
      status: 'pass',
      sourceRowsRead: 2,
      sourceRowsDigest: '0123456789abcdef',
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
  };

  afterEach(() => {
    process.env = { ...previousEnv };
  });

  it('reports pass when the private DB is configured and the projection store is wired', () => {
    process.env.ANALYTICS_MONGO_DB = 'veyviz_analytics';
    process.env.ANALYTICS_MONGO_USER = 'veyviz_analytics_app';

    const response = new AnalyticsHealthController(dashboardProjectionStore as never).deep();

    expect(response.status).toBe('pass');
    expect(response.tenantSafety.tenantAuthorizationBypassed).toBe(false);
    expect(response.externalContractSafety.internalTokensExposed).toBe(false);
    expect(response.checks.map((check) => check.reasonCode)).toEqual(
      expect.arrayContaining([
        'analytics-runtime-loaded',
        'analytics-private-db-config-present',
        'dashboard-read-model-owned-by-analytics-core',
        'analytics-owns-dashboard-heartbeat-live-read-models',
      ]),
    );
  });

  it('warns on the deep probe when the dashboard projection store is not wired', () => {
    process.env.ANALYTICS_MONGO_DB = 'veyviz_analytics';
    process.env.ANALYTICS_MONGO_USER = 'veyviz_analytics_app';

    const response = new AnalyticsHealthController().deep();

    expect(response.status).toBe('warn');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'analytics.dashboard-read-model', status: 'warn' }),
      ]),
    );
  });

  it('warns when the private DB metadata is not yet configured', () => {
    delete process.env.ANALYTICS_MONGO_DB;
    process.env.MONGO_DB = 'veyviz_analytics';
    delete process.env.ANALYTICS_MONGO_USER;

    const response = new AnalyticsHealthController().ready();

    expect(response.status).toBe('warn');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'analytics.private-db',
          status: 'warn',
        }),
      ]),
    );
  });

  it('exposes gated dashboard projection rebuild proof without payloads', async () => {
    process.env.ANALYTICS_DASHBOARD_PROJECTION_REBUILD_PROOF_ENABLED = 'true';
    dashboardProjectionStore.runRuntimeRebuildProof.mockClear();

    const response = await new AnalyticsHealthController(
      dashboardProjectionStore as never,
    ).dashboardProjectionRebuildProof();

    expect(dashboardProjectionStore.runRuntimeRebuildProof).toHaveBeenCalledTimes(1);
    expect(response.status).toBe('pass');
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'analytics.dashboard-projection.rebuild',
          status: 'pass',
          reasonCode: 'dashboard-projection-runtime-rebuild-proof-passed',
          metadata: expect.objectContaining({
            dependency: 'dashboard_read_model_projections',
            mode: 'metadata-only',
            provider: 'mongodb-dashboard-projection-runtime-rebuild',
            version:
              'sourceRows=2;upserted=1;matched=0;modified=0;cleaned=1;source=0123456789abcdef',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(/tenantId|"payload"|Bearer |mongodb:\/\//i);
  });
});
