import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RedisPublisherAccessDomainController } from './redis-publisher-access.controller';

describe('RedisPublisherAccessDomainController', () => {
  const originalToken = process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN;

  afterAll(() => {
    if (originalToken === undefined)
      delete process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN;
    else process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('passes the authenticated tenant only to lifecycle persistence', async () => {
    process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN = 'owner-token';
    const lifecycle = { get: jest.fn().mockResolvedValue({ data: {} }) };
    const controller = new RedisPublisherAccessDomainController(lifecycle as never);

    await controller.get({
      tenantId: 'tenant-a',
      publisherId: 'publisher-a',
      internalToken: 'owner-token',
    });

    expect(lifecycle.get).toHaveBeenCalledWith('tenant-a', 'publisher-a');
  });

  it('rejects missing auth, tenant, and publisher identity before persistence', () => {
    process.env.REDIS_PUBLISHER_LIFECYCLE_INTERNAL_SERVICE_TOKEN = 'owner-token';
    const lifecycle = { get: jest.fn() };
    const controller = new RedisPublisherAccessDomainController(lifecycle as never);

    expect(() => controller.get({ tenantId: 'tenant-a', publisherId: 'publisher-a' })).toThrow(
      ForbiddenException,
    );
    expect(() =>
      controller.get({ publisherId: 'publisher-a', internalToken: 'owner-token' }),
    ).toThrow(BadRequestException);
    expect(() => controller.get({ tenantId: 'tenant-a', internalToken: 'owner-token' })).toThrow(
      BadRequestException,
    );
    expect(lifecycle.get).not.toHaveBeenCalled();
  });
});
