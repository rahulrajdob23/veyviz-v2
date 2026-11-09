import { ClientProxyFactory } from '@nestjs/microservices';
import { NEVER, of, throwError } from 'rxjs';
import { IamAuthorizationClient } from './iam-authorization.client';

describe('IamAuthorizationClient exact site-write resolution', () => {
  const originalToken = process.env.IAM_INTERNAL_SERVICE_TOKEN;
  const originalTokenFile = process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
  const input = {
    tenantId: 'tenant-a',
    siteId: 'site-b',
    principalIds: ['admin-a'],
    sourceIp: '198.51.100.20',
  };
  let send: jest.Mock;

  beforeEach(() => {
    process.env.IAM_INTERNAL_SERVICE_TOKEN = 'test-iam-token';
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
    send = jest.fn().mockReturnValue(of({ data: [] }));
    jest
      .spyOn(ClientProxyFactory, 'create')
      .mockReturnValue({ send, close: jest.fn() } as unknown as ReturnType<
        typeof ClientProxyFactory.create
      >);
  });

  afterEach(() => {
    if (originalToken === undefined) delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    else process.env.IAM_INTERNAL_SERVICE_TOKEN = originalToken;
    if (originalTokenFile === undefined) delete process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE;
    else process.env.IAM_INTERNAL_SERVICE_TOKEN_FILE = originalTokenFile;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('resolves user principals against the exact tenant, site and source IP without any-scope fallback', async () => {
    send
      .mockReturnValueOnce(of({ data: [] }))
      .mockReturnValueOnce(of({ data: ['topology.sites.write'] }));
    await expect(
      new IamAuthorizationClient().hasSiteWritePermission({
        ...input,
        principalIds: ['admin-a', 'alias-a', 'admin-a'],
      }),
    ).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    for (const [index, principalId] of ['admin-a', 'alias-a'].entries()) {
      expect(send).toHaveBeenNthCalledWith(
        index + 1,
        { cmd: 'iam.permissions.resolve' },
        {
          tenantId: 'tenant-a',
          requestId: undefined,
          internalToken: 'test-iam-token',
          body: {
            principalType: 'user',
            principalId,
            context: { siteId: 'site-b', sourceIp: '198.51.100.20' },
          },
        },
      );
    }
  });

  it('preserves explicit new-site intent for the tenant-wide creation authorization', async () => {
    send.mockReturnValue(of({ data: ['topology.sites.write'] }));
    await expect(new IamAuthorizationClient().hasSiteWritePermission({
      ...input,
      siteUpsert: true,
    })).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith(
      { cmd: 'iam.permissions.resolve' },
      expect.objectContaining({
        tenantId: input.tenantId,
        body: expect.objectContaining({
          context: { siteId: input.siteId, sourceIp: input.sourceIp, siteUpsert: true },
        }),
      }),
    );
  });

  it('denies absent permissions and re-resolves on every write', async () => {
    const client = new IamAuthorizationClient();
    send
      .mockReturnValueOnce(of({ data: ['topology.sites.write'] }))
      .mockReturnValueOnce(of({ data: ['topology.sites.read'] }));
    await expect(client.hasSiteWritePermission(input)).resolves.toBe(true);
    await expect(client.hasSiteWritePermission(input)).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('resolves exact zone-write grants using any principal within each canonical site and rechecks revocation', async () => {
    const client = new IamAuthorizationClient();
    send.mockImplementation((_command, payload) => of({ data:
      (payload.body.context.siteId === 'site-a' && payload.body.principalId === 'admin-a') ||
      (payload.body.context.siteId === 'site-b' && payload.body.principalId === 'group-b')
        ? ['topology.zones.write'] : ['topology.sites.write'] }));
    for (const siteId of ['site-a', 'site-b'])
      await expect(client.hasZoneWritePermission({ ...input, siteId, principalIds: ['admin-a', 'group-b'] })).resolves.toBe(true);
    expect(send).toHaveBeenCalledTimes(4);
    for (const [, payload] of send.mock.calls) expect(payload.body.context).toEqual({ siteId: expect.any(String), sourceIp: input.sourceIp });
    send.mockReturnValue(of({ data: [] }));
    await expect(client.hasZoneWritePermission(input)).resolves.toBe(false);
  });

  it.each(['user', 'client', 'device'] as const)(
    'resolves empty-site read for the actual %s principal and exact context',
    async (principalType) => {
      send.mockReturnValue(of({ data: ['topology.sites.read'] }));
      await expect(
        new IamAuthorizationClient().hasSiteReadPermission({
          ...input,
          principalType,
          requestId: 'read-request',
        }),
      ).resolves.toBe(true);
      expect(send).toHaveBeenCalledWith(
        { cmd: 'iam.permissions.resolve' },
        {
          tenantId: 'tenant-a',
          requestId: 'read-request',
          internalToken: 'test-iam-token',
          body: {
            principalType,
            principalId: 'admin-a',
            context: { siteId: 'site-b', sourceIp: '198.51.100.20' },
          },
        },
      );
    },
  );

  it('does not substitute site-write for read and re-resolves a revoked read', async () => {
    const client = new IamAuthorizationClient();
    const readInput = { ...input, principalType: 'user' as const };
    send
      .mockReturnValueOnce(of({ data: ['topology.sites.write'] }))
      .mockReturnValueOnce(of({ data: ['topology.sites.read'] }))
      .mockReturnValueOnce(of({ data: [] }));
    await expect(client.hasSiteReadPermission(readInput)).resolves.toBe(false);
    await expect(client.hasSiteReadPermission(readInput)).resolves.toBe(true);
    await expect(client.hasSiteReadPermission(readInput)).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('fails closed on a malformed empty-site read response', async () => {
    send.mockReturnValue(of({ data: ['topology.sites.read', null] }));
    await expect(
      new IamAuthorizationClient().hasSiteReadPermission({ ...input, principalType: 'user' }),
    ).rejects.toThrow('Invalid IAM permission response');
  });

  it.each([null, {}, { data: 'topology.sites.write' }, { data: ['topology.sites.write', null] }])(
    'rejects malformed IAM responses: %j',
    async (response) => {
      send.mockReturnValue(of(response));
      await expect(new IamAuthorizationClient().hasSiteWritePermission(input)).rejects.toThrow(
        'Invalid IAM permission response',
      );
    },
  );

  it('fails closed if any principal resolution fails, even when another grants permission', async () => {
    send
      .mockReturnValueOnce(of({ data: ['topology.sites.write'] }))
      .mockReturnValueOnce(throwError(() => new Error('unavailable')));
    await expect(
      new IamAuthorizationClient().hasSiteWritePermission({
        ...input,
        principalIds: ['admin-a', 'alias-a'],
      }),
    ).rejects.toThrow('unavailable');
  });

  it('bounds an unresponsive IAM call to two seconds', async () => {
    jest.useFakeTimers();
    send.mockReturnValue(NEVER);
    const result = expect(
      new IamAuthorizationClient().hasSiteWritePermission(input),
    ).rejects.toThrow('Timeout');
    await jest.advanceTimersByTimeAsync(2000);
    await result;
  });

  it('refuses authorization without the caller token', async () => {
    delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
    await expect(new IamAuthorizationClient().hasSiteWritePermission(input)).rejects.toThrow(
      'IAM_INTERNAL_SERVICE_TOKEN is required',
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('uses exact camera source authority and a camera-free destination, and rechecks revocation', async () => {
    const client = new IamAuthorizationClient();
    send.mockReturnValue(of({ data: ['camera.registry.write'] }));
    await expect(client.hasCameraWritePermission({ ...input, cameraId: 'stable-a', zoneId: 'zone-a' })).resolves.toBe(true);
    expect(send).toHaveBeenLastCalledWith({ cmd: 'iam.permissions.resolve' }, expect.objectContaining({
      body: { principalType: 'user', principalId: 'admin-a', context: {
        siteId: 'site-b', zoneId: 'zone-a', cameraId: 'stable-a', sourceIp: input.sourceIp,
      } },
    }));
    await expect(client.hasCameraWritePermission({ ...input, zoneId: 'zone-b' })).resolves.toBe(true);
    expect(send.mock.calls.at(-1)![1].body.context).toEqual({ siteId: 'site-b', zoneId: 'zone-b', sourceIp: input.sourceIp });
    send.mockReturnValue(of({ data: ['topology.sites.write'] }));
    await expect(client.hasCameraWritePermission(input)).resolves.toBe(false);
  });
  it('requires the exact delete or agent permission from the current IAM response',async()=>{
    const client=new IamAuthorizationClient();
    send.mockReturnValue(of({data:['camera.registry.write','topology.agents.write']}));
    await expect(client.hasCameraDeletePermission({...input,cameraId:'stable-a'})).resolves.toBe(false);
    await expect(client.hasAgentDeletePermission(input)).resolves.toBe(false);
    await expect(client.hasAgentWritePermission(input)).resolves.toBe(true);
    send.mockReturnValue(of({data:['camera.registry.delete','topology.agents.delete']}));
    await expect(client.hasCameraDeletePermission({...input,cameraId:'stable-a'})).resolves.toBe(true);
    await expect(client.hasAgentDeletePermission(input)).resolves.toBe(true);
    await expect(client.hasAgentWritePermission(input)).resolves.toBe(false);
  });

});
