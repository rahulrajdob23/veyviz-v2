import {
  HEALTH_DEEP_COMMAND,
  HEALTH_LIVE_COMMAND,
  HEALTH_READY_COMMAND,
  HEALTH_SCHEMA_VERSION,
} from '@veyviz/contracts';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { LprHealthController } from './lpr-health.controller';

describe('LprHealthController', () => {
  const runtimeHealth = {
    readRuntimeHealth: jest.fn().mockResolvedValue({
      statusCounts: {
        pending: 3,
        claimed: 0,
        published: 7,
        failed: 1,
        unknown: 2,
      },
      duePendingCount: 2,
      projectionCount: 4,
    }),
    runSyntheticDispatcherProof: jest.fn().mockResolvedValue({
      status: 'pass',
      eventIdHash: '0123456789abcdef',
      aggregateIdHash: 'abcdef0123456789',
      createdCount: 1,
      claimedCount: 1,
      publishedCount: 1,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
    runSyntheticReadModelRebuildProof: jest.fn().mockResolvedValue({
      status: 'pass',
      projectionKeyHash: 'fedcba9876543210',
      sourceCursorHash: '1234567890abcdef',
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
    runLiveDispatcherProof: jest.fn().mockResolvedValue({
      status: 'pass',
      claimedCount: 1,
      publishedCount: 1,
      failedCount: 0,
      replayedCount: 0,
      eventIdHashes: ['0123456789abcdef'],
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
    runReplayFailedProof: jest.fn().mockResolvedValue({
      status: 'pass',
      replayedCount: 2,
      tenantHash: 'fedcba9876543210',
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
    runReadModelRebuildProof: jest.fn().mockResolvedValue({
      status: 'pass',
      sourceRowsRead: 3,
      sourceRowsDigest: '1234567890abcdef',
      upsertedCount: 1,
      matchedCount: 0,
      modifiedCount: 0,
      cleanedCount: 1,
      payloadPersistedAsDigestOnly: true,
      tenantDataExposed: false,
      secretValuesPrinted: false,
    }),
  };
  const controller = () => new LprHealthController(runtimeHealth as never);

  it('returns tenant-safe liveness without tenant data', () => {
    const response = controller().live();

    expect(response).toMatchObject({
      schemaVersion: HEALTH_SCHEMA_VERSION,
      serviceId: 'lpr',
      kind: 'live',
      status: 'pass',
      tenantSafety: {
        probeMode: 'none',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
        crossTenantVisibilityClaimed: false,
      },
      externalContractSafety: {
        externalContractsChanged: false,
        serviceClientSecretsExposed: false,
        redisCredentialsExposed: false,
        mtlsMaterialExposed: false,
        internalTokensExposed: false,
      },
    });
    expect(JSON.stringify(response)).not.toContain(['tenant', 'Id'].join(''));
  });

  it('keeps readiness and deep status healthy while preserving deferred optional warnings', () => {
    const ready = controller().ready();
    const deep = controller().deep();

    expect(ready.status).toBe('pass');
    expect(deep.status).toBe('pass');
    expect(ready.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'lpr.runtime-package-integration',
          status: 'pass',
          reasonCode: 'lpr-native-authority-active',
          metadata: expect.objectContaining({
            dependency: 'product-readiness-no-architecture-drift',
            mode: 'native-owner-rpc',
            provider: 'lpr-service',
            version: 'productionReady=true',
          }),
        }),
      ]),
    );
    expect(deep.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'lpr.legacy-analytics-compatibility',
          status: 'pass',
          reasonCode: 'legacy-analytics-command-names-preserved',
        }),
        expect.objectContaining({
          name: 'lpr.jetstream',
          status: 'warn',
          reasonCode: 'jetstream-decision-deferred',
        }),
        expect.objectContaining({
          name: 'lpr.cqrs',
          status: 'warn',
          reasonCode: 'cqrs-decision-deferred',
        }),
      ]),
    );
  });

  it('declares canonical health command names without registering handlers', () => {
    expect(LprHealthController.healthCommands).toEqual([
      HEALTH_LIVE_COMMAND,
      HEALTH_READY_COMMAND,
      HEALTH_DEEP_COMMAND,
    ]);
  });

  it('registers HTTP GET routes for private health proofs', () => {
    expect(Reflect.getMetadata(PATH_METADATA, LprHealthController.prototype.live)).toBe(
      '/health/live',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, LprHealthController.prototype.live)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, LprHealthController.prototype.ready)).toBe(
      '/health/ready',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, LprHealthController.prototype.ready)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, LprHealthController.prototype.deep)).toBe(
      '/health/deep',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, LprHealthController.prototype.deep)).toBe(
      RequestMethod.GET,
    );
  });

  it('exposes read-only outbox and projection health without tenant data or payloads', async () => {
    const response = await controller().workflow();

    expect(runtimeHealth.readRuntimeHealth).toHaveBeenCalledTimes(1);
    expect(response.status).toBe('pass');
    expect(response.tenantSafety).toMatchObject({
      probeMode: 'metadata-only',
      tenantDataExposed: false,
      tenantAuthorizationBypassed: false,
    });
    expect(response.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'lpr.outbox.dispatcher.readiness',
          status: 'pass',
          reasonCode: 'lpr-outbox-dispatcher-read-only-summary-available',
          metadata: expect.objectContaining({
            dependency: 'lpr_workflow_outbox',
            mode: 'metadata-only',
            provider: 'mongodb-read-only-counts',
            version: 'pending=3;claimed=0;published=7;failed=1;unknown=2;duePending=2',
          }),
        }),
        expect.objectContaining({
          name: 'lpr.read-model.projection.readiness',
          status: 'pass',
          reasonCode: 'lpr-read-model-projection-read-only-summary-available',
          metadata: expect.objectContaining({
            dependency: 'lpr_read_model_projections',
            mode: 'metadata-only',
            provider: 'mongodb-read-only-counts',
            version: 'projectionCount=4',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(response)).not.toMatch(
      /tenantId|"payload"|Bearer |mongodb:\/\/|redis:\/\//i,
    );
  });

  it('protects Prometheus backlog metrics and excludes payloads and tenant data', async () => {
    const previous = process.env.INTERNAL_SERVICE_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-metrics-token';
    runtimeHealth.readRuntimeHealth.mockClear();

    try {
      await expect(controller().metrics()).rejects.toThrow('metrics access denied');
      await expect(controller().metricsRpc({ internalToken: 'wrong-token' })).rejects.toThrow(
        'metrics access denied',
      );

      const metrics = await controller().metrics('test-internal-metrics-token');
      const rpcMetrics = await controller().metricsRpc({
        internalToken: 'test-internal-metrics-token',
      });

      expect(runtimeHealth.readRuntimeHealth).toHaveBeenCalledTimes(2);
      expect(metrics).toContain(
        'lpr_workflow_outbox_events{service="lpr-service",status="pending"} 3',
      );
      expect(metrics).toContain(
        'lpr_workflow_outbox_events{service="lpr-service",status="failed"} 1',
      );
      expect(metrics).toContain(
        'lpr_workflow_outbox_events{service="lpr-service",status="unknown"} 2',
      );
      expect(metrics).toContain('lpr_workflow_outbox_due_pending_events{service="lpr-service"} 2');
      expect(metrics).toContain('lpr_read_model_projection_rows{service="lpr-service"} 4');
      expect(rpcMetrics).toBe(metrics);
      expect(metrics).not.toMatch(/tenantId|payload|Bearer |mongodb:\/\/|redis:\/\//i);
    } finally {
      if (previous === undefined) delete process.env.INTERNAL_SERVICE_TOKEN;
      else process.env.INTERNAL_SERVICE_TOKEN = previous;
    }
  });
  it('keeps synthetic dispatcher proof disabled unless explicitly enabled', async () => {
    const previous = process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED;
    delete process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED;
    runtimeHealth.runSyntheticDispatcherProof.mockClear();

    try {
      const response = await controller().syntheticDispatcherProof();

      expect(runtimeHealth.runSyntheticDispatcherProof).not.toHaveBeenCalled();
      expect(response.status).toBe('fail');
      expect(response.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.outbox.dispatcher.synthetic-proof',
            status: 'fail',
            reasonCode: 'lpr-outbox-synthetic-proof-disabled',
            metadata: expect.objectContaining({
              dependency: 'lpr_workflow_outbox',
              mode: 'metadata-only',
            }),
          }),
        ]),
      );
    } finally {
      if (previous === undefined) {
        delete process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED;
      } else {
        process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED = previous;
      }
    }
  });

  it('exposes gated synthetic dispatcher claim-publish proof without payloads', async () => {
    const previous = process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED;
    process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED = 'true';
    runtimeHealth.runSyntheticDispatcherProof.mockClear();

    try {
      const response = await controller().syntheticDispatcherProof();

      expect(runtimeHealth.runSyntheticDispatcherProof).toHaveBeenCalledTimes(1);
      expect(response.status).toBe('pass');
      expect(response.tenantSafety).toMatchObject({
        probeMode: 'metadata-only',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
      });
      expect(response.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.outbox.dispatcher.synthetic-proof',
            status: 'pass',
            reasonCode: 'lpr-outbox-synthetic-claim-publish-proof-passed',
            metadata: expect.objectContaining({
              dependency: 'lpr_workflow_outbox',
              mode: 'metadata-only',
              provider: 'mongodb-synthetic-metadata-event',
              version: 'created=1;claimed=1;published=1;cleaned=1;event=0123456789abcdef',
            }),
          }),
        ]),
      );
      expect(JSON.stringify(response)).not.toMatch(
        /tenantId|"payload"|Bearer |mongodb:\/\/|redis:\/\//i,
      );
    } finally {
      if (previous === undefined) {
        delete process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED;
      } else {
        process.env.LPR_SYNTHETIC_DISPATCHER_PROOF_ENABLED = previous;
      }
    }
  });

  it('keeps synthetic read-model rebuild proof disabled unless explicitly enabled', async () => {
    const previous = process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED;
    delete process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED;
    runtimeHealth.runSyntheticReadModelRebuildProof.mockClear();

    try {
      const response = await controller().syntheticReadModelRebuildProof();

      expect(runtimeHealth.runSyntheticReadModelRebuildProof).not.toHaveBeenCalled();
      expect(response.status).toBe('fail');
      expect(response.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.read-model.rebuild.synthetic-proof',
            status: 'fail',
            reasonCode: 'lpr-read-model-synthetic-rebuild-proof-disabled',
            metadata: expect.objectContaining({
              dependency: 'lpr_read_model_projections',
              mode: 'metadata-only',
            }),
          }),
        ]),
      );
    } finally {
      if (previous === undefined) {
        delete process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED;
      } else {
        process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED = previous;
      }
    }
  });

  it('exposes gated synthetic read-model rebuild proof without payloads', async () => {
    const previous = process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED;
    process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED = 'true';
    runtimeHealth.runSyntheticReadModelRebuildProof.mockClear();

    try {
      const response = await controller().syntheticReadModelRebuildProof();

      expect(runtimeHealth.runSyntheticReadModelRebuildProof).toHaveBeenCalledTimes(1);
      expect(response.status).toBe('pass');
      expect(response.tenantSafety).toMatchObject({
        probeMode: 'metadata-only',
        tenantDataExposed: false,
        tenantAuthorizationBypassed: false,
      });
      expect(response.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.read-model.rebuild.synthetic-proof',
            status: 'pass',
            reasonCode: 'lpr-read-model-synthetic-rebuild-proof-passed',
            metadata: expect.objectContaining({
              dependency: 'lpr_read_model_projections',
              mode: 'metadata-only',
              provider: 'mongodb-synthetic-metadata-projection',
              version: 'upserted=1;matched=0;modified=0;cleaned=1;projection=fedcba9876543210',
            }),
          }),
        ]),
      );
      expect(JSON.stringify(response)).not.toMatch(
        /tenantId|"payload"|Bearer |mongodb:\/\/|redis:\/\//i,
      );
    } finally {
      if (previous === undefined) {
        delete process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED;
      } else {
        process.env.LPR_SYNTHETIC_READ_MODEL_REBUILD_PROOF_ENABLED = previous;
      }
    }
  });

  it('exposes gated live dispatcher, replay, and read-model rebuild proofs without payloads', async () => {
    const previous = { ...process.env };
    process.env.LPR_WORKFLOW_DISPATCHER_PROOF_ENABLED = 'true';
    process.env.LPR_WORKFLOW_REPLAY_FAILED_PROOF_ENABLED = 'true';
    process.env.LPR_READ_MODEL_REBUILD_PROOF_ENABLED = 'true';
    process.env.PHASE12K_PROOF_TENANT_ID = 'tenant-a';
    runtimeHealth.runLiveDispatcherProof.mockClear();
    runtimeHealth.runReplayFailedProof.mockClear();
    runtimeHealth.runReadModelRebuildProof.mockClear();

    try {
      const dispatch = await controller().liveDispatcherRunOnceProof();
      const replay = await controller().replayFailedProof();
      const rebuild = await controller().readModelRebuildProof();

      expect(runtimeHealth.runLiveDispatcherProof).toHaveBeenCalledWith({ limit: 25 });
      expect(runtimeHealth.runReplayFailedProof).toHaveBeenCalledWith({ tenantId: 'tenant-a' });
      expect(runtimeHealth.runReadModelRebuildProof).toHaveBeenCalledTimes(1);
      expect(dispatch.status).toBe('pass');
      expect(replay.status).toBe('pass');
      expect(rebuild.status).toBe('pass');
      expect(dispatch.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.outbox.dispatcher.run-once',
            reasonCode: 'lpr-outbox-dispatcher-run-once-proof-passed',
            metadata: expect.objectContaining({
              provider: 'mongodb-real-outbox-run-once',
              version: 'claimed=1;published=1;failed=0;events=0123456789abcdef',
            }),
          }),
        ]),
      );
      expect(replay.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.outbox.replay-failed',
            reasonCode: 'lpr-outbox-replay-failed-proof-passed',
            metadata: expect.objectContaining({
              provider: 'mongodb-real-outbox-replay-failed',
              version: 'replayed=2;tenant=fedcba9876543210',
            }),
          }),
        ]),
      );
      expect(rebuild.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'lpr.read-model.rebuild',
            reasonCode: 'lpr-read-model-runtime-rebuild-proof-passed',
            metadata: expect.objectContaining({
              provider: 'mongodb-accepted-source-row-rebuild',
              version:
                'sourceRows=3;upserted=1;matched=0;modified=0;cleaned=1;source=1234567890abcdef',
            }),
          }),
        ]),
      );
      expect(JSON.stringify({ dispatch, replay, rebuild })).not.toMatch(
        /tenant-a|tenantId|"payload"|Bearer |mongodb:\/\//i,
      );
    } finally {
      process.env = previous;
    }
  });
});
