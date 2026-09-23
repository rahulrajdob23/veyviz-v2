import { CamerasController } from './cameras.controller';
describe('camera policy history', () => {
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
