import { AnalyticsHealthController } from './analytics-health.controller';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AnalyticsService } from '../services/analytics.service';
import { DashboardProjectionStore } from '../services/dashboard-projection.store';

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

  beforeEach(() => {
    process.env.ANALYTICS_EXACT_CROSSING_ENABLED = 'false';
  });

  afterEach(() => {
    process.env = { ...previousEnv };
    jest.restoreAllMocks();
  });

  it('exposes only a stable scalar telemetry version in deep health without masking readiness errors', () => {
    const runtime = {
      getExactCrossingStatus: jest
        .fn()
        .mockReturnValue({ enabled: true, ready: false, state: 'unavailable' }),
    };
    const controller = new AnalyticsHealthController(
      dashboardProjectionStore as never,
      runtime as never,
    );
    const deep = controller.deep();
    expect(deep.status).toBe('fail');
    const metadata = deep.checks.find(
      (check) => check.name === 'analytics.operational-telemetry',
    )?.metadata;
    expect(metadata).toEqual({
      dependency: 'analytics-heartbeats-live-states-dashboard-projections',
      mode: 'metadata-only',
      version: 'veyviz.analytics.exact-crossing-metrics.v1',
    });
    expect(
      Object.values(metadata ?? {}).every((value) =>
        ['string', 'number', 'boolean'].includes(typeof value),
      ),
    ).toBe(true);
    expect(JSON.stringify(deep)).not.toMatch(/acceptedDeliveryAttempts|tenantDelaySpread|timings/);
    expect(JSON.stringify(controller.ready())).not.toContain('acceptedDeliveryAttempts');
    expect(JSON.stringify(controller.live())).not.toContain('acceptedDeliveryAttempts');
    runtime.getExactCrossingStatus.mockReturnValue({
      enabled: false,
      ready: true,
      state: 'disabled',
    });
    expect(
      controller.deep().checks.find((check) => check.name === 'analytics.operational-telemetry')
        ?.metadata,
    ).toEqual({
      dependency: 'analytics-heartbeats-live-states-dashboard-projections',
      mode: 'metadata-only',
    });
  });

  it('fails closed when exact ingestion is enabled but the runtime is missing', () => {
    process.env.ANALYTICS_EXACT_CROSSING_ENABLED = 'true';
    const controller = new AnalyticsHealthController();
    for (const result of [controller.ready(), controller.deep()]) {
      expect(result.status).toBe('fail');
      expect(result.checks).toContainEqual(
        expect.objectContaining({
          name: 'analytics.exact-crossing-consumer',
          criticality: 'required',
          status: 'fail',
          reasonCode: 'exact-crossing-unavailable',
        }),
      );
    }
    expect(controller.live().status).toBe('pass');
  });

  it('returns HTTP 503 for starting/failed exact ingestion, then HTTP 200 on recovery or disabled mode', async () => {
    process.env.ANALYTICS_MONGO_DB = 'veyviz_analytics';
    process.env.ANALYTICS_MONGO_USER = 'veyviz_analytics_app';
    const runtime = { getExactCrossingStatus: jest.fn() };
    const module = await Test.createTestingModule({
      controllers: [AnalyticsHealthController],
      providers: [
        { provide: AnalyticsService, useValue: runtime },
        { provide: DashboardProjectionStore, useValue: dashboardProjectionStore },
      ],
    }).compile();
    const app = module.createNestApplication();
    await app.init();
    try {
      for (const state of [
        'starting',
        'unavailable',
        'ready',
        'unavailable',
        'ready',
        'disabled',
      ]) {
        const ready = state === 'ready' || state === 'disabled';
        runtime.getExactCrossingStatus.mockReturnValue({
          enabled: state !== 'disabled',
          ready,
          state,
        });
        for (const endpoint of ['ready', 'deep']) {
          const result = await request(app.getHttpServer())
            .get(`/health/${endpoint}`)
            .expect(ready ? 200 : 503);
          expect(result.body.status).toBe(ready ? 'pass' : 'fail');
          expect(result.body.checks).toContainEqual(
            expect.objectContaining({
              name: 'analytics.exact-crossing-consumer',
              criticality: 'required',
              reasonCode: `exact-crossing-${state}`,
              status: ready ? 'pass' : 'fail',
            }),
          );
          expect(JSON.stringify(result.body)).not.toMatch(
            /tenantId|publisherId|sourceMessageId|Bearer |redis:\/\//i,
          );
        }
        await request(app.getHttpServer()).get('/health/live').expect(200);
      }
    } finally {
      await app.close();
    }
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
