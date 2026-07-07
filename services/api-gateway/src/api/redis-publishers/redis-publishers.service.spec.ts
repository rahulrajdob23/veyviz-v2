jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));
jest.mock('../../common/production-observability', () => ({
  recordApiGatewayDownstreamCommandFailure: jest.fn(),
  recordProviderCanaryFailure: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { recordProviderCanaryFailure } from '../../common/production-observability';
import { RedisPublishersService } from './redis-publishers.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('RedisPublishersService', () => {
  const originalEnv = process.env;
  const topologyClient = {
    send: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'test-internal-token',
    };
    mockedCreateInternalTcpClient.mockReturnValue(topologyClient as never);
    topologyClient.send.mockReturnValue(of({ data: { ok: true } }));
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('bridges Redis publisher lifecycle commands through topology', async () => {
    const service = new RedisPublishersService();

    await service.list('demo');
    await service.create(
      'demo',
      {
        publisherId: 'vendor-ai',
        displayName: 'Vendor AI',
        allowedStreams: ['img:stream'],
      },
      'admin-user',
    );
    await service.get('demo', 'vendor-ai');
    await service.rotatePassword('demo', 'vendor-ai', 'admin-user');
    await service.revoke('demo', 'vendor-ai', 'admin-user');
    await service.reactivate('demo', 'vendor-ai', 'admin-user');
    await service.delete('demo', 'vendor-ai', 'admin-user');
    await service.handoff('demo', 'vendor-ai');
    await service.runtimeStatus('demo');
    await service.runtimeStatus('demo', 'vendor-ai');
    await service.canary('demo', 'vendor-ai', {
      redisUrl: 'rediss://redis_vendor_ai_writer:secret@example.test:16379/0',
    });
    await service.aclFragment('demo');
    await service.caCertificate('demo');

    expect(topologyClient.send).toHaveBeenNthCalledWith(
      1,
      { cmd: 'redis-publisher-access.list' },
      expect.objectContaining({
        tenantId: 'demo',
        internalToken: 'test-internal-token',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      2,
      { cmd: 'redis-publisher-access.create' },
      expect.objectContaining({
        tenantId: 'demo',
        actorId: 'admin-user',
        body: expect.objectContaining({ publisherId: 'vendor-ai' }),
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      12,
      { cmd: 'redis-publisher-access.acl-fragment' },
      expect.objectContaining({
        tenantId: 'demo',
        internalToken: 'test-internal-token',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      13,
      { cmd: 'redis-publisher-access.ca-certificate' },
      expect.objectContaining({
        tenantId: 'demo',
        internalToken: 'test-internal-token',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      11,
      { cmd: 'redis-publisher-access.canary' },
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        body: expect.objectContaining({
          redisUrl:
            'rediss://redis_vendor_ai_writer:secret@example.test:16379/0',
        }),
        internalToken: 'test-internal-token',
      }),
    );
    expect(topologyClient.send).toHaveBeenNthCalledWith(
      7,
      { cmd: 'redis-publisher-access.delete' },
      expect.objectContaining({
        tenantId: 'demo',
        publisherId: 'vendor-ai',
        actorId: 'admin-user',
        internalToken: 'test-internal-token',
      }),
    );
  });

  it('records provider canary failures with tenant-safe labels', async () => {
    topologyClient.send.mockReturnValueOnce(
      throwError(() => ({ statusCode: 503, message: 'redis auth failed' })),
    );
    const service = new RedisPublishersService();

    await expect(service.canary('demo', 'vendor-ai')).rejects.toThrow(
      'redis auth failed',
    );

    expect(recordProviderCanaryFailure).toHaveBeenCalledWith({
      provider: 'redis_publisher',
      surface: 'redis-publisher-access.canary',
      error: expect.objectContaining({
        message: 'redis auth failed',
      }),
    });
  });
});
