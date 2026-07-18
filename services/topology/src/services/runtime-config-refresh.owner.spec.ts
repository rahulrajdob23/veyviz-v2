import { RuntimeConfigRefreshOwnerBackend } from './runtime-config-refresh.owner';

describe('RuntimeConfigRefreshOwnerBackend', () => {
  const originalFetch = global.fetch;
  const originalRuntimeToken = process.env.RUNTIME_CONFIG_INTERNAL_TOKEN;
  const originalGenericToken = process.env.INTERNAL_SERVICE_TOKEN;

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.RUNTIME_CONFIG_INTERNAL_TOKEN = originalRuntimeToken;
    process.env.INTERNAL_SERVICE_TOKEN = originalGenericToken;
  });

  it('fails closed before network access when internal auth is missing', async () => {
    global.fetch = jest.fn() as never;
    const backend = new RuntimeConfigRefreshOwnerBackend({ internalToken: '' });

    await expect(backend.requestRefresh(['acl'], 'device.enroll')).rejects.toThrow(
      'internal token is not configured',
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('sends authenticated idempotent owner requests', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 202,
      text: async () =>
        JSON.stringify({
          ok: true,
          request: {
            generation: 4,
            targets: ['acl'],
            requestedAt: '2026-07-10T00:00:00.000Z',
            requestedByActions: ['device.enroll'],
            mode: 'enforce',
          },
          status: { observedGeneration: 4, appliedGeneration: 4, targets: {} },
        }),
    }) as never;
    const backend = new RuntimeConfigRefreshOwnerBackend({
      baseUrl: 'http://runtime-config-owner:4012',
      internalToken: 'test-internal-token',
    });

    await backend.requestRefresh(['acl'], 'device.enroll');

    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(new Headers(init.headers).get('x-veyviz-internal-token')).toBe('test-internal-token');
    const body = JSON.parse(init.body);
    expect(body.requestId).toEqual(expect.any(String));
    expect(body.targets).toEqual(['acl']);
  });

  it('preserves a caller event id as the owner idempotency key', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 202,
      text: async () =>
        JSON.stringify({
          ok: true,
          request: {
            generation: 4,
            targets: ['acl'],
            requestedAt: '2026-07-10T00:00:00.000Z',
            requestedByActions: ['device_identity.runtime_projection_requested.v1'],
            mode: 'enforce',
          },
          status: { observedGeneration: 4, appliedGeneration: 4, targets: {} },
        }),
    }) as never;
    const backend = new RuntimeConfigRefreshOwnerBackend({
      baseUrl: 'http://runtime-config-owner:4012',
      internalToken: 'test-internal-token',
    });

    await backend.requestRefresh(
      ['acl'],
      'device_identity.runtime_projection_requested.v1',
      'event-a',
    );

    const [, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(JSON.parse(init.body).requestId).toBe('event-a');
  });

  it('does not use the generic internal service token as owner authority', async () => {
    delete process.env.RUNTIME_CONFIG_INTERNAL_TOKEN;
    process.env.INTERNAL_SERVICE_TOKEN = 'generic-token-must-not-authorize-runtime-config';
    global.fetch = jest.fn() as never;
    const backend = new RuntimeConfigRefreshOwnerBackend();

    await expect(backend.requestRefresh(['acl'], 'device.enroll')).rejects.toThrow(
      'internal token is not configured',
    );
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
