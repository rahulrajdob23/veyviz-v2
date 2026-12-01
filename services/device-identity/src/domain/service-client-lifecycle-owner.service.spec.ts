import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { ServiceClientLifecycleOwnerService } from './service-client-lifecycle-owner.service';

const originalEnv = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    INGEST_API_BASE: 'https://hubingest.veyviz.com/ingest-api',
    INGEST_BOOTSTRAP_BASE: 'https://hubingest.veyviz.com/ingest-bootstrap',
    SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT:
      'https://hub.veyviz.com/api/service-clients/bootstrap-cert',
  };
});

afterEach(() => {
  process.env = originalEnv;
});

test('builds the stable service-client runtime bundle owner-side', async () => {
  const authority = {
    issueServiceClientBootstrapToken: async () => ({
      data: { tenantId: 'tenant-a', clientId: 'processor-a', bootstrapToken: 'token' },
    }),
  };
  const service = new ServiceClientLifecycleOwnerService(authority as never, {} as never);

  const result = await service.issueBootstrapToken(
    'tenant-a',
    { clientId: 'processor-a' },
    'admin-a',
  );

  assert.equal(result.data.tenantId, 'tenant-a');
  assert.equal(
    result.data.bootstrapEndpoint,
    'https://hub.veyviz.com/api/service-clients/bootstrap-cert',
  );
  assert.equal(
    result.data.topologySnapshotEndpoint,
    'https://hubingest.veyviz.com/ingest-api/api/topology/snapshot',
  );
  assert.equal(
    result.data.recordingMediaUploadUrlEndpoint,
    'https://hubingest.veyviz.com/ingest-api/api/media/recordings/upload-url',
  );
  assert.equal(
    result.data.watchlistRecognitionsIngestEndpoint,
    'https://hubingest.veyviz.com/ingest-api/api/watchlist/recognitions',
  );
  assert.equal(result.data.forensicsEvidenceUploadUrlEndpoint,
    'https://hubingest.veyviz.com/ingest-api/api/forensics/evidence/upload-url');
  assert.equal(result.data.forensicsEvidenceUploadCompleteEndpoint,
    'https://hubingest.veyviz.com/ingest-api/api/forensics/evidence/upload-complete');
});

test('ingest endpoints fall back to the ingest host, never the browser host, when the env is unset', async () => {
  // Regression for the APP_HOST fallback: with no INGEST_* env set, an operator's
  // browser-host APP_HOST must not leak into a machine ingest URL. The resolver has
  // to fall back to hubingest, not hub.
  delete process.env.INGEST_API_BASE;
  delete process.env.INGEST_BOOTSTRAP_BASE;
  delete process.env.SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT;
  process.env.APP_HOST = 'https://hub.veyviz.com';

  const authority = {
    issueServiceClientBootstrapToken: async () => ({
      data: { tenantId: 'tenant-a', clientId: 'processor-a', bootstrapToken: 'token' },
    }),
  };
  const service = new ServiceClientLifecycleOwnerService(authority as never, {} as never);

  const result = await service.issueBootstrapToken(
    'tenant-a',
    { clientId: 'processor-a' },
    'admin-a',
  );

  assert.equal(
    result.data.topologySnapshotEndpoint,
    'https://hubingest.veyviz.com/ingest-api/api/topology/snapshot',
  );
  assert.equal(
    result.data.bootstrapEndpoint,
    'https://hubingest.veyviz.com/ingest-bootstrap/api/service-clients/bootstrap-cert',
  );
  assert.ok(
    !JSON.stringify(result.data).includes('hub.veyviz.com/ingest'),
    'no machine ingest URL may sit on the browser host',
  );
});

test('owns provider readiness projection and allowed-base selection truth', () => {
  process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://receiver.example';
  process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
    'https://receiver.example/watchlist, https://receiver.example/hooks';
  process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://receiver.example/topology';
  process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS = 'https://processor.example/forensics';
  process.env.FORENSICS_PROCESSOR_ENABLED = 'true';
  process.env.FORENSICS_PROCESSOR_BASE_URL = 'https://processor.example/forensics/searches';
  process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL = 'https://hubingest.veyviz.com';
  process.env.FORENSICS_CALLBACK_ROUTE_REF = '/ingest-api/api/forensics/callbacks/search-results';
  const service = new ServiceClientLifecycleOwnerService({} as never, {} as never);

  assert.deepEqual(service.getWebhookPolicy(), {
    data: {
      integrationAllowlistConfigured: true,
      watchlistAllowlistConfigured: true,
      topologyAllowlistConfigured: true,
      dispatcherAllowlistConfigured: true,
      forensicsProcessorEnabled: true,
      forensicsProcessorConfigured: true,
      forensicsProcessorAllowlistConfigured: true,
      forensicsProcessorCallbackConfigured: true,
      integrationAllowedWebhookBaseUrls: ['https://receiver.example'],
      watchlistAllowedWebhookBaseUrls: [
        'https://receiver.example/watchlist',
        'https://receiver.example/hooks',
      ],
      topologyAllowedWebhookBaseUrls: ['https://receiver.example/topology'],
      forensicsAllowedProcessorBaseUrls: ['https://processor.example/forensics'],
      forensicsProcessorBaseUrl: 'https://processor.example/forensics/searches',
      forensicsProcessorCallbackBaseUrl: 'https://hubingest.veyviz.com',
      forensicsCallbackRouteRef: '/ingest-api/api/forensics/callbacks/search-results',
    },
  });
});

test('rejects event-domain mismatches before calling the integration owner', async () => {
  let called = false;
  const integrations = {
    upsert: async () => {
      called = true;
      return { data: {} };
    },
  };
  const service = new ServiceClientLifecycleOwnerService({} as never, integrations as never);

  await assert.rejects(
    async () =>
      service.upsertIntegrationSubscription('tenant-a', 'processor-a', 'watchlist', {
        subscribedEvents: ['topology.camera.upsert'],
      }),
    (error: unknown) =>
      error instanceof BadRequestException && /watchlist events/i.test(error.message),
  );
  assert.equal(called, false);
});

test('preserves tenant scope while delegating signing-secret policy to the local owner', async () => {
  const calls: unknown[][] = [];
  const integrations = {
    upsert: async (...args: unknown[]) => {
      calls.push(args);
      return {
        data: {
          tenantId: 'tenant-a',
          clientId: 'processor-a',
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
        },
      };
    },
  };
  const service = new ServiceClientLifecycleOwnerService({} as never, integrations as never);
  const body = {
    subscribedEvents: ['topology.camera.upsert'],
    signingSecret: 'plaintext-input-topology-must-replace',
  };

  const result = await service.upsertIntegrationSubscription(
    'tenant-a',
    'processor-a',
    'topology',
    body,
  );

  assert.deepEqual(calls, [['tenant-a', 'processor-a', 'topology', body]]);
  assert.equal(result.data.signingSecretRef, 'env:DISPATCHER_SIGNING_SECRET');
});
