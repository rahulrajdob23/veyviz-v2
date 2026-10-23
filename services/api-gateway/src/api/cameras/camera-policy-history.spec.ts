import { CamerasController } from './cameras.controller';
describe('camera policy history', () => {
  it('passes the authenticated request user and transport IP to registration independently of body claims', async () => {
    const upsert = jest.fn().mockResolvedValue({ id: 'stable-a' });
    const controller = new CamerasController({ upsert } as never,
      { resolveUserDisplayName: jest.fn().mockResolvedValue('Actor') } as never, {} as never);
    const user = { sub: 'actor-a', principalType: 'user' };
    const body = { id: 'stable-a', authContext: { principalIds: ['forged'] } };
    await controller.register(body as never, 'tenant-a', { user, ip: '203.0.113.4', headers: {} } as never);
    expect(upsert).toHaveBeenCalledWith(body, 'tenant-a', 'actor-a', 'Actor', expect.any(Object), user, '203.0.113.4');
  });
  it.each([
    ['10.1.2.3', '203.0.113.10'],
    ['198.51.100.22', '198.51.100.22'],
  ])('uses the guard auth-mode IP for direct peer %s and ignores untrusted forwarded claims', async (peer, expectedIp) => {
    const original = process.env.API_TRUSTED_PROXY_CIDRS;
    process.env.API_TRUSTED_PROXY_CIDRS = '10.0.0.0/8';
    try {
      const upsert = jest.fn().mockResolvedValue({ id: 'stable-a' });
      const controller = new CamerasController({ upsert } as never,
        { resolveUserDisplayName: jest.fn().mockResolvedValue('Actor') } as never, {} as never);
      const user = { sub: 'actor-a', principalType: 'user' };
      const body = { id: 'stable-a' };
      await controller.register(body as never, 'tenant-a', { user, ip: peer, socket: { remoteAddress: peer },
        headers: { 'x-forwarded-for': '203.0.113.10', 'x-real-ip': '203.0.113.11' } } as never);
      expect(upsert).toHaveBeenCalledWith(body, 'tenant-a', 'actor-a', 'Actor', expect.any(Object), user, expectedIp);
    } finally {
      if (original === undefined) delete process.env.API_TRUSTED_PROXY_CIDRS;
      else process.env.API_TRUSTED_PROXY_CIDRS = original;
    }
  });
  const fixture = () => {
    const calls: string[] = [];
    const cameras = {
      registry: jest.fn(async () => ({ items: [{ id: 'box-cam' }] })),
      setStreamPolicy: jest.fn(async () => {
        calls.push('write');
        return { version: 2 };
      }),
    };
    const iam = {
      recordCameraStreamPolicyAudit: jest.fn(async (_t, _c, _a, outcome) => {
        calls.push(outcome);
      }),
      listCameraStreamPolicyAudit: jest.fn(async () => ({
        data: [
          {
            id: '1',
            actorId: 'admin',
            reason: 'saved',
            context: { sdMode: 'on_demand' },
            sourceIp: 'private',
          },
        ],
      })),
    };
    const access = { validateSave: jest.fn(async () => {}) };
    return {
      calls,
      cameras,
      iam,
      controller: new CamerasController(
        cameras as never,
        iam as never,
        access as never,
      ),
    };
  };
  it('records intent before mutation and saved only after owner success', async () => {
    const f = fixture();
    await f.controller.streamPolicy(
      'box-cam',
      { aiHdEnabled: false, sdMode: 'on_demand' },
      'tenant',
      { user: { sub: 'admin' } } as never,
    );
    expect(f.calls).toEqual(['requested', 'write', 'saved']);
  });
  it('does not report saved when policy write fails', async () => {
    const f = fixture();
    f.cameras.setStreamPolicy.mockRejectedValueOnce(
      new Error('owner unavailable') as never,
    );
    await expect(
      f.controller.streamPolicy(
        'box-cam',
        { aiHdEnabled: false },
        'tenant',
        {} as never,
      ),
    ).rejects.toThrow('owner unavailable');
    expect(f.calls).toEqual(['requested']);
  });
  it('does not mutate if audit intent cannot be persisted', async () => {
    const f = fixture();
    f.iam.recordCameraStreamPolicyAudit.mockRejectedValueOnce(
      new Error('audit unavailable') as never,
    );
    await expect(
      f.controller.streamPolicy(
        'box-cam',
        { aiHdEnabled: false },
        'tenant',
        {} as never,
      ),
    ).rejects.toThrow('audit unavailable');
    expect(f.cameras.setStreamPolicy).not.toHaveBeenCalled();
  });
  it('checks camera scope before reading and omits unrelated audit metadata', async () => {
    const f = fixture();
    await expect(
      f.controller.streamPolicyHistory('wrong-camera', 'tenant', {} as never),
    ).rejects.toThrow('Camera unavailable');
    expect(f.iam.listCameraStreamPolicyAudit).not.toHaveBeenCalled();
    const result = await f.controller.streamPolicyHistory(
      'box-cam',
      'tenant',
      {} as never,
    );
    expect(result.items[0]).not.toHaveProperty('sourceIp');
    expect(result.items[0].outcome).toBe('saved');
  });
});
