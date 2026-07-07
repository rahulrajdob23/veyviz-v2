jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { BadRequestException, ConflictException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ServiceClientsService } from './service-clients.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('ServiceClientsService integration sync bridge', () => {
  const originalEnv = process.env;
  const topologyClient = {
    send: jest.fn(),
  };
  const watchlistClient = {
    send: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'test-internal-token',
      INGEST_API_BASE: 'https://app.veyviz.com/ingest-api',
      INGEST_BOOTSTRAP_BASE: 'https://app.veyviz.com/ingest-bootstrap',
    };
    mockedCreateInternalTcpClient
      .mockReturnValueOnce(topologyClient as never)
      .mockReturnValueOnce(watchlistClient as never);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('returns topology snapshot and delta endpoints in bootstrap responses', async () => {
    topologyClient.send.mockReturnValue(
      of({
        data: {
          clientId: 'sync-reader',
          tenantId: 'demo',
        },
      }),
    );

    const service = new ServiceClientsService();
    const result = await service.issueBootstrapToken(
      'demo',
      { clientId: 'sync-reader' },
      'admin-user',
    );

    expect(topologyClient.send).toHaveBeenCalledWith(
      { cmd: 'service-client.bootstrap-token.issue' },
      expect.objectContaining({
        tenantId: 'demo',
        actorId: 'admin-user',
        body: { clientId: 'sync-reader' },
        internalToken: 'test-internal-token',
      }),
    );
    expect(result.data).toEqual(
      expect.objectContaining({
        topologySnapshotEndpoint:
          'https://app.veyviz.com/ingest-api/api/topology/snapshot',
        topologyChangesEndpoint:
          'https://app.veyviz.com/ingest-api/api/topology/changes',
        alertMediaUploadUrlEndpoint:
          'https://app.veyviz.com/ingest-api/api/media/alerts/upload-url',
        recordingMediaUploadUrlEndpoint:
          'https://app.veyviz.com/ingest-api/api/media/recordings/upload-url',
        aiRuleMeasurementsIngestEndpoint:
          'https://app.veyviz.com/ingest-api/api/topology/ai-rule-measurements',
      }),
    );
  });

  it('uses an explicit control-plane bootstrap certificate endpoint when strict ingest mTLS is enabled', async () => {
    process.env.SERVICE_CLIENT_BOOTSTRAP_CERT_ENDPOINT =
      'https://hub.veyviz.com/api/service-clients/bootstrap-cert';
    topologyClient.send.mockReturnValue(
      of({
        data: {
          clientId: 'sync-reader',
          tenantId: 'demo',
        },
      }),
    );

    const service = new ServiceClientsService();
    const result = await service.issueBootstrapToken(
      'demo',
      { clientId: 'sync-reader' },
      'admin-user',
    );

    expect(result.data.bootstrapEndpoint).toBe(
      'https://hub.veyviz.com/api/service-clients/bootstrap-cert',
    );
    expect(result.data.rotateEndpoint).toBe(
      'https://app.veyviz.com/ingest-api/api/service-clients/rotate-cert',
    );
  });

  it('stores watchlist sync config through the shared topology integration plane', async () => {
    topologyClient.send.mockReturnValue(
      of({
        data: {
          clientId: 'sync-reader',
          domain: 'watchlist',
          enabled: true,
        },
      }),
    );

    const service = new ServiceClientsService();
    await service.updateWatchlistSyncConfig('demo', 'sync-reader', {
      enabled: true,
      webhookUrl: 'https://receiver.example.test/watchlist',
      signingSecretRef: 'env:WATCHLIST_SYNC_SECRET',
      subscribedEvents: ['watchlist.person.upsert'],
    });

    expect(topologyClient.send).toHaveBeenCalledWith(
      { cmd: 'integration.subscription.upsert' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'sync-reader',
        domain: 'watchlist',
        body: expect.objectContaining({
          webhookUrl: 'https://receiver.example.test/watchlist',
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
        }),
      }),
    );
    expect(watchlistClient.send).not.toHaveBeenCalled();
  });

  it('sends the platform dispatcher signing reference for watchlist and topology sync config', async () => {
    topologyClient.send.mockReturnValue(
      of({
        data: {
          clientId: 'sync-reader',
          enabled: true,
        },
      }),
    );

    const service = new ServiceClientsService();
    await service.updateWatchlistSyncConfig('demo', 'sync-reader', {
      enabled: true,
      webhookUrl: 'https://receiver.example.test/watchlist',
      signingSecretRef: 'env:UNAPPROVED_VENDOR_SECRET',
      subscribedEvents: ['watchlist.person.upsert'],
    });
    await service.updateTopologySyncConfig('demo', 'sync-reader', {
      enabled: true,
      webhookUrl: 'https://receiver.example.test/topology',
      signingSecret: 'raw-secret-that-must-not-pass-through',
      subscribedEvents: ['topology.camera.upsert'],
    });

    expect(topologyClient.send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'integration.subscription.upsert' },
      expect.objectContaining({
        domain: 'watchlist',
        body: expect.objectContaining({
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
        }),
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'integration.subscription.upsert' },
      expect.objectContaining({
        domain: 'topology',
        body: expect.objectContaining({
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
        }),
      }),
    );
  });

  it('rejects generic integration sync updates with events outside the requested domain', async () => {
    const service = new ServiceClientsService();

    await expect(
      service.updateIntegrationSyncConfig('demo', 'sync-reader', 'watchlist', {
        enabled: true,
        webhookUrl: 'https://receiver.example.test/watchlist',
        subscribedEvents: ['topology.camera.upsert'],
      }),
    ).rejects.toThrow(BadRequestException);

    expect(topologyClient.send).not.toHaveBeenCalled();
  });

  it('stores forensics processor config through the shared topology integration plane', async () => {
    topologyClient.send.mockReturnValue(
      of({
        data: {
          clientId: 'sync-reader',
          domain: 'forensics',
          enabled: true,
        },
      }),
    );

    const service = new ServiceClientsService();
    await service.updateForensicsProcessorConfig('demo', 'sync-reader', {
      enabled: true,
      processorEndpointUrl:
        'https://kgfaiservices.veyviz.com/api/forensics/process',
      signingSecretRef: 'env:FORENSICS_PROCESSOR_WEBHOOK_SECRET',
      subscribedEvents: ['forensics.search.requested'],
    });

    expect(topologyClient.send).toHaveBeenCalledWith(
      { cmd: 'integration.subscription.upsert' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'sync-reader',
        domain: 'forensics',
        body: expect.objectContaining({
          processorEndpointUrl:
            'https://kgfaiservices.veyviz.com/api/forensics/process',
          signingSecretRef: 'env:FORENSICS_PROCESSOR_WEBHOOK_SECRET',
        }),
      }),
    );
    expect(watchlistClient.send).not.toHaveBeenCalled();
  });

  it('bridges service-client registry CRUD and lifecycle commands through topology', async () => {
    topologyClient.send.mockImplementation((pattern: { cmd: string }) =>
      of({
        data: {
          cmd: pattern.cmd,
        },
      }),
    );

    const service = new ServiceClientsService();
    await service.listServiceClients('demo');
    await service.createServiceClient(
      'demo',
      {
        clientId: 'vendor-face-ai-prod',
        displayName: 'Vendor Face AI Prod',
      },
      'admin-user',
    );
    await service.getServiceClient('demo', 'vendor-face-ai-prod');
    await service.updateServiceClient(
      'demo',
      'vendor-face-ai-prod',
      {
        displayName: 'Vendor Face AI Prod 2',
      },
      'admin-user',
    );
    await service.listServiceClientCertificates('demo', 'vendor-face-ai-prod');
    await service.revokeServiceClientActiveCertificate(
      'demo',
      'vendor-face-ai-prod',
      'admin-user',
    );

    expect(topologyClient.send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'service-client.registry.list' },
      expect.objectContaining({
        tenantId: 'demo',
        internalToken: 'test-internal-token',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'service-client.registry.create' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        actorId: 'admin-user',
        body: expect.objectContaining({
          clientId: 'vendor-face-ai-prod',
          displayName: 'Vendor Face AI Prod',
        }),
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      3,
      { cmd: 'service-client.registry.get' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      4,
      { cmd: 'service-client.registry.update' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        actorId: 'admin-user',
        body: expect.objectContaining({
          displayName: 'Vendor Face AI Prod 2',
        }),
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      5,
      { cmd: 'service-client.certificates.list' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      6,
      { cmd: 'service-client.certificate.revoke-active' },
      expect.objectContaining({
        tenantId: 'demo',
        clientId: 'vendor-face-ai-prod',
        actorId: 'admin-user',
      }),
    );
  });

  it('returns only safe service-client principal selector fields for IAM binding UI', async () => {
    topologyClient.send.mockReturnValue(
      of({
        data: [
          {
            clientId: 'kgf-ai-vendor',
            displayName: 'KGF AI Vendor',
            vendorName: 'Acme AI',
            owner: 'Operations',
            environment: 'prod',
            adminStatus: 'active',
            onboardingState: 'certificate_active',
            contactEmail: 'private@example.test',
            bootstrapToken: 'secret-bootstrap-token',
            certificatePem: 'secret-cert',
            watchlistSync: {
              webhookUrl: 'https://vendor.example.test/hook',
              signingSecretRef: 'env:SECRET',
            },
          },
        ],
      }),
    );

    const service = new ServiceClientsService();
    const result = await service.listServiceClientPrincipalOptions('demo');

    expect(topologyClient.send).toHaveBeenCalledWith(
      { cmd: 'service-client.registry.list' },
      expect.objectContaining({
        tenantId: 'demo',
        internalToken: 'test-internal-token',
      }),
    );
    expect(result).toEqual({
      data: [
        {
          clientId: 'kgf-ai-vendor',
          displayName: 'KGF AI Vendor',
          vendor: 'Acme AI',
          owner: 'Operations',
          environment: 'prod',
          adminStatus: 'active',
          onboardingState: 'certificate_active',
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('secret-bootstrap-token');
    expect(JSON.stringify(result)).not.toContain('private@example.test');
    expect(JSON.stringify(result)).not.toContain('webhookUrl');
    expect(JSON.stringify(result)).not.toContain('signingSecretRef');
  });

  it('maps topology conflicts to HTTP 409 errors', async () => {
    topologyClient.send.mockReturnValue(
      throwError(
        () =>
          ({
            statusCode: 409,
            message: 'service client already exists',
          }) as never,
      ),
    );

    const service = new ServiceClientsService();
    await expect(
      service.createServiceClient(
        'demo',
        {
          clientId: 'vendor-face-ai-prod',
          displayName: 'Vendor Face AI Prod',
        },
        'admin-user',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('retries one transient topology TCP reset for service-client writes', async () => {
    topologyClient.send
      .mockReturnValueOnce(
        throwError(() =>
          Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
        ),
      )
      .mockReturnValueOnce(
        of({
          data: {
            clientId: 'vendor-face-ai-prod',
          },
        }),
      );

    const service = new ServiceClientsService();

    await expect(
      service.createServiceClient(
        'demo',
        {
          clientId: 'vendor-face-ai-prod',
          displayName: 'Vendor Face AI Prod',
        },
        'admin-user',
      ),
    ).resolves.toEqual({
      data: {
        clientId: 'vendor-face-ai-prod',
      },
    });
    expect(topologyClient.send).toHaveBeenCalledTimes(2);
  });

  it('reports webhook policy readiness from runtime allowlist configuration', () => {
    process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
      'https://kgfaiservices.veyviz.com';
    process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
      'https://kgfaiservices.veyviz.com/watchlist, https://kgfaiservices.veyviz.com/hooks';
    process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
      'https://kgfaiservices.veyviz.com/topology';
    process.env.FORENSICS_PROCESSOR_ENABLED = 'true';
    process.env.FORENSICS_PROCESSOR_BASE_URL =
      'https://kgfaiservices.veyviz.com/forensics/process';
    process.env.FORENSICS_ALLOWED_PROCESSOR_BASE_URLS =
      'https://kgfaiservices.veyviz.com/forensics';
    process.env.FORENSICS_PROCESSOR_CALLBACK_BASE_URL =
      'https://ingest.veyviz.com';
    process.env.FORENSICS_CALLBACK_ROUTE_REF =
      '/ingest-api/api/forensics/callbacks/search-results';

    const service = new ServiceClientsService();

    expect(service.getWebhookPolicy()).toEqual({
      data: {
        integrationAllowlistConfigured: true,
        watchlistAllowlistConfigured: true,
        topologyAllowlistConfigured: true,
        dispatcherAllowlistConfigured: true,
        integrationAllowedWebhookBaseUrls: ['https://kgfaiservices.veyviz.com'],
        watchlistAllowedWebhookBaseUrls: [
          'https://kgfaiservices.veyviz.com/watchlist',
          'https://kgfaiservices.veyviz.com/hooks',
        ],
        topologyAllowedWebhookBaseUrls: [
          'https://kgfaiservices.veyviz.com/topology',
        ],
        forensicsProcessorEnabled: true,
        forensicsProcessorConfigured: true,
        forensicsProcessorAllowlistConfigured: true,
        forensicsProcessorCallbackConfigured: true,
        forensicsAllowedProcessorBaseUrls: [
          'https://kgfaiservices.veyviz.com/forensics',
        ],
        forensicsProcessorBaseUrl:
          'https://kgfaiservices.veyviz.com/forensics/process',
        forensicsProcessorCallbackBaseUrl: 'https://ingest.veyviz.com',
        forensicsCallbackRouteRef:
          '/ingest-api/api/forensics/callbacks/search-results',
      },
    });
  });

  it('reports dispatcher webhook policy as not ready when the shared allowlist is blank', () => {
    process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS = ' ';
    process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
      'https://kgfaiservices.veyviz.com/watchlist';
    process.env.TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
      'https://kgfaiservices.veyviz.com/topology';

    const service = new ServiceClientsService();

    expect(service.getWebhookPolicy()).toEqual({
      data: expect.objectContaining({
        integrationAllowlistConfigured: false,
        watchlistAllowlistConfigured: true,
        topologyAllowlistConfigured: true,
        dispatcherAllowlistConfigured: false,
      }),
    });
  });
});
