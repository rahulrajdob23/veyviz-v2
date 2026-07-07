import { BadRequestException } from '@nestjs/common';
import { IntegrationSubscriptionsService } from './integration-subscriptions.service';

function createModelMock() {
  const findOne = jest.fn().mockReturnValue({
    lean: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(null),
    }),
  });
  const findOneAndUpdate = jest.fn().mockReturnValue({
    lean: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue({
        tenantId: 'kgf-studio',
        clientId: 'kgf-ai',
        domain: 'watchlist',
        enabled: true,
        webhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
        signingSecretRef: 'env:WATCHLIST_SECRET',
        subscribedEvents: ['watchlist.person.upsert'],
        replayWindowSeconds: 300,
        updatedAt: new Date('2026-06-26T00:00:00Z'),
      }),
    }),
  });
  return {
    findOne,
    findOneAndUpdate,
    distinct: jest.fn(),
  };
}

describe('IntegrationSubscriptionsService webhook target policy', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://kgfaiservices.veyviz.com',
      WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://kgfaiservices.veyviz.com',
      TOPOLOGY_SYNC_ALLOWED_WEBHOOK_BASE_URLS: 'https://kgfaiservices.veyviz.com',
      FORENSICS_ALLOWED_PROCESSOR_BASE_URLS: 'https://kgfaiservices.veyviz.com',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('rejects unsafe webhook allowlist base URLs before saving sync config', async () => {
    process.env.INTEGRATION_SYNC_ALLOWED_WEBHOOK_BASE_URLS =
      'https://localhost:8443, https://kgfaiservices.veyviz.com';
    process.env.WATCHLIST_SYNC_ALLOWED_WEBHOOK_BASE_URLS = 'https://127.0.0.1';
    const model = createModelMock();
    const service = new IntegrationSubscriptionsService(model as never);

    await expect(
      service.upsert('kgf-studio', 'kgf-ai', 'watchlist', {
        enabled: true,
        webhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
        signingSecretRef: 'env:WATCHLIST_SECRET',
      }),
    ).rejects.toThrow(BadRequestException);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('accepts an external HTTPS webhook target under a safe allowlisted base', async () => {
    const model = createModelMock();
    const service = new IntegrationSubscriptionsService(model as never);

    const result = await service.upsert('kgf-studio', 'kgf-ai', 'watchlist', {
      enabled: true,
      webhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
      signingSecretRef: 'env:WATCHLIST_SECRET',
    });

    expect(result.data).toEqual(
      expect.objectContaining({
        clientId: 'kgf-ai',
        domain: 'watchlist',
        webhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
      }),
    );
    expect(model.findOneAndUpdate).toHaveBeenCalled();
  });

  it('overrides unsafe watchlist signing input with the platform dispatcher signing reference', async () => {
    const model = createModelMock();
    const service = new IntegrationSubscriptionsService(model as never);

    await service.upsert('kgf-studio', 'kgf-ai', 'watchlist', {
      enabled: true,
      webhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
      signingSecret: 'plain-text-secret-that-operators-must-not-control',
      signingSecretRef: 'env:UNAPPROVED_VENDOR_SECRET',
      subscribedEvents: ['watchlist.person.upsert'],
    });

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
        }),
      }),
      expect.any(Object),
    );
  });

  it('overrides unsafe topology signing input with the platform dispatcher signing reference', async () => {
    const model = createModelMock();
    const service = new IntegrationSubscriptionsService(model as never);

    await service.upsert('kgf-studio', 'kgf-ai', 'topology', {
      enabled: true,
      webhookUrl: 'https://kgfaiservices.veyviz.com/api/topology/webhook',
      signingSecretRef: 'env:UNAPPROVED_TOPOLOGY_SECRET',
      subscribedEvents: ['topology.camera.upsert'],
    });

    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({
        $set: expect.objectContaining({
          signingSecretRef: 'env:DISPATCHER_SIGNING_SECRET',
        }),
      }),
      expect.any(Object),
    );
  });

  it('rejects cross-domain events instead of silently falling back to defaults', async () => {
    const model = createModelMock();
    const service = new IntegrationSubscriptionsService(model as never);

    await expect(
      service.upsert('kgf-studio', 'kgf-ai', 'watchlist', {
        enabled: true,
        webhookUrl: 'https://kgfaiservices.veyviz.com/api/watchlist/webhook',
        signingSecretRef: 'env:WATCHLIST_SECRET',
        subscribedEvents: ['topology.camera.upsert'],
      }),
    ).rejects.toThrow(/watchlist sync accepts only watchlist events/i);

    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('accepts an allowlisted forensics processor endpoint and stores it as processorEndpointUrl', async () => {
    const model = createModelMock();
    model.findOneAndUpdate.mockReturnValueOnce({
      lean: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue({
          tenantId: 'kgf-studio',
          clientId: 'kgf-ai',
          domain: 'forensics',
          enabled: true,
          webhookUrl: 'https://kgfaiservices.veyviz.com/api/forensics/process',
          signingSecretRef: 'env:FORENSICS_SECRET',
          subscribedEvents: ['forensics.search.requested'],
          replayWindowSeconds: 300,
          updatedAt: new Date('2026-06-26T00:00:00Z'),
        }),
      }),
    });
    const service = new IntegrationSubscriptionsService(model as never);

    const result = await service.upsert('kgf-studio', 'kgf-ai', 'forensics', {
      enabled: true,
      processorEndpointUrl: 'https://kgfaiservices.veyviz.com/api/forensics/process',
      signingSecretRef: 'env:FORENSICS_SECRET',
      subscribedEvents: ['forensics.search.requested'],
    });

    expect(result.data).toEqual(
      expect.objectContaining({
        clientId: 'kgf-ai',
        domain: 'forensics',
        webhookUrl: 'https://kgfaiservices.veyviz.com/api/forensics/process',
        processorEndpointUrl: 'https://kgfaiservices.veyviz.com/api/forensics/process',
      }),
    );
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'kgf-studio',
        clientId: 'kgf-ai',
        domain: 'forensics',
      }),
      expect.objectContaining({
        $set: expect.objectContaining({
          webhookUrl: 'https://kgfaiservices.veyviz.com/api/forensics/process',
        }),
      }),
      expect.any(Object),
    );
  });
});
