jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));
jest.mock('../../common/production-observability', () => ({
  recordApiGatewayDownstreamCommandFailure: jest.fn(),
  recordProviderCanaryFailure: jest.fn(),
}));

import { createHash } from 'node:crypto';
import { Observable, of, throwError } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { recordProviderCanaryFailure } from '../../common/production-observability';
import { RedisPublishersService } from './redis-publishers.service';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('RedisPublishersService', () => {
  it('requires a fresh IAM permission for the verified human even when token roles claim admin',async()=>{
    const resolvePermissions=jest.fn().mockResolvedValue([]);
    const service=new RedisPublishersService({resolvePermissions} as never);
    const intent={version:1,nonce:'1a2b3c4d-0000-4000-8000-000000000000',operation:'attach',tenantId:'tenant',publisherId:'publisher',
      producerGeneration:'gen_1',serviceClientId:'client',bodyHash:'a'.repeat(64)};
    const user={sub:'person',tenantId:'tenant',principalType:'user',roles:['admin'],permissions:['topology.service_identity.configure']} as never;
    await expect(service.mappingAuthorization(intent,'tenant',user)).rejects.toThrow();
    resolvePermissions.mockResolvedValueOnce(['topology.service_identity.configure']);
    await expect(service.mappingAuthorization(intent,'tenant',user)).resolves.toMatchObject({intent,actorId:'person',runtimeAvailable:false});
    expect(resolvePermissions).toHaveBeenCalledWith('tenant','user','person');
    await expect(service.mappingAuthorization(intent,'other',user)).rejects.toThrow();
    await expect(service.mappingAuthorization(intent,'tenant',{sub:'machine',tenantId:'tenant',principalType:'client'} as never)).rejects.toThrow();
  });
  const originalEnv = process.env;
  const topologyClient = {
    send: jest.fn(),
    close: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      INTERNAL_SERVICE_TOKEN: 'test-internal-token',
      REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN: 'test-internal-token',
    };
    mockedCreateInternalTcpClient.mockReturnValue(topologyClient as never);
    topologyClient.send.mockReturnValue(of({ data: { ok: true } }));
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('requires an admin role and the live service-identity permission for an expiry intent', async () => {
    const resolvePermissions = jest.fn().mockResolvedValue(['topology.service_identity.configure']);
    const service = new RedisPublishersService({ resolvePermissions } as never);
    const intent = {
      version: 1, nonce: '1a2b3c4d-0000-4000-8000-000000000000', operation: 'renew-expiry',
      tenantId: 'tenant', publisherId: 'broker', producerGeneration: 'gen_1', bodyHash: 'a'.repeat(64),
    };
    const user = { sub: 'person', tenantId: 'tenant', principalType: 'user' as const, roles: ['admin'] };
    await expect(service.mappingAuthorization(intent, 'tenant', { ...user, roles: ['viewer'] } as never))
      .rejects.toMatchObject({ status: 403 });
    resolvePermissions.mockResolvedValueOnce([]);
    await expect(service.mappingAuthorization(intent, 'tenant', user as never)).rejects.toMatchObject({ status: 403 });
    await expect(service.mappingAuthorization(intent, 'tenant', user as never)).resolves.toMatchObject({ intent, actorId: 'person' });
  });

  it('uses TLS for a bound renewal request and preserves the stale-write conflict', async () => {
    const service = new RedisPublishersService();
    const body = {
      expectedGeneration: 'gen_1', expectedExpiresAt: '2026-11-20T12:00:00.000Z',
      expiresAt: '2026-11-21T13:20:00.000Z',
    };
    topologyClient.send.mockReturnValueOnce(throwError(() => ({ statusCode: 409, message: 'stale' })));
    await expect(service.renewExpiry('tenant', 'broker', body, 'admin-user', 'fixture')).rejects.toMatchObject({ status: 409 });
    expect(mockedCreateInternalTcpClient).toHaveBeenLastCalledWith(expect.objectContaining({ tlsRequired: true }));
    expect(topologyClient.send).toHaveBeenCalledWith({ cmd: 'redis-publisher-access.renew-expiry.v1' }, {
      tenantId: 'tenant', publisherId: 'broker', actorId: 'admin-user', body, humanBearer: 'fixture',
      humanBodyHash: createHash('sha256').update(JSON.stringify(body)).digest('hex'), internalToken: 'test-internal-token',
    });
    expect(topologyClient.close).toHaveBeenCalledTimes(1);
  });

  it('times out and closes a renewal call when the lifecycle owner never replies', async () => {
    jest.useFakeTimers();
    try {
      const service = new RedisPublishersService();
      const unsubscribe = jest.fn();
      topologyClient.send.mockReturnValueOnce(new Observable(() => unsubscribe));
      const result = expect(service.renewExpiry('tenant', 'broker', {
        expectedGeneration: 'gen_1', expectedExpiresAt: '2026-11-20T12:00:00.000Z',
        expiresAt: '2026-11-21T13:20:00.000Z',
      }, 'admin-user', 'fixture')).rejects.toMatchObject({ status: 503, message: 'Redis publisher renewal timed out' });
      await jest.advanceTimersByTimeAsync(10_000);
      await result;
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(topologyClient.close).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('bridges Redis publisher lifecycle commands through the lifecycle owner', async () => {
    const service = new RedisPublishersService();

    expect(mockedCreateInternalTcpClient).toHaveBeenCalledWith({
      hostEnvKeys: [
        'REDIS_PUBLISHER_LIFECYCLE_SERVICE_HOST',
        'REDIS_PUBLISHER_LIFECYCLE_HOST',
      ],
      portEnvKeys: [
        'REDIS_PUBLISHER_LIFECYCLE_SERVICE_PORT',
        'REDIS_PUBLISHER_LIFECYCLE_PORT',
      ],
      defaultHost: 'redis-publisher-lifecycle-service',
      defaultPort: 7013,
    });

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

  it('returns a conflict when the lifecycle owner reports an existing publisher', async () => {
    topologyClient.send.mockReturnValueOnce(
      throwError(() => 'redis publisher already exists'),
    );
    const service = new RedisPublishersService();

    await expect(
      service.create(
        'demo',
        {
          publisherId: 'vendor-ai',
          displayName: 'Vendor AI',
          allowedStreams: ['img:stream'],
        },
        'admin-user',
      ),
    ).rejects.toThrow('redis publisher already exists');
  });

  it('returns a service-unavailable response when the lifecycle transport closes', async () => {
    topologyClient.send.mockReturnValueOnce(
      throwError(() => new Error('Connection closed')),
    );
    const service = new RedisPublishersService();

    await expect(
      service.rotatePassword('demo', 'vendor-ai', 'admin-user'),
    ).rejects.toThrow(
      'Redis publisher lifecycle service is temporarily unavailable',
    );
  });

  it('closes its lifecycle owner RPC client during module shutdown', async () => {
    topologyClient.close.mockResolvedValueOnce(undefined);
    const service = new RedisPublishersService();

    await service.onModuleDestroy();

    expect(topologyClient.close).toHaveBeenCalledTimes(1);
  });
});
