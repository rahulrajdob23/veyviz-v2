import { TENANT_PURGE_UNCONFIGURED_MARKER } from '@veyviz/contracts';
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

  it.each([
    ['pending', [{ id: 'camera-a', streamPolicy: { sdEnabled: false, aiHdEnabled: false, publication: { status: 'pending' } } }], false],
    ['still enabled', [{ id: 'camera-a', streamPolicy: { sdEnabled: false, aiHdEnabled: true, publication: { status: 'published' } } }], false],
    ['absent', [], false],
    ['missing policy', [{ id: 'camera-a' }], false],
    ['foreign camera', [{ id: 'camera-b', streamPolicy: { sdEnabled: false, aiHdEnabled: false, publication: { status: 'published' } } }], false],
    ['obsolete flat receipt', [{ cameraRecordId: 'camera-a', sdEnabled: false, aiHdEnabled: false, publication: { status: 'published' } }], false],
    ['duplicate', Array(2).fill({ id: 'camera-a', streamPolicy: { sdEnabled: false, aiHdEnabled: false, publication: { status: 'published' } } }), false],
    ['acknowledged', [{ id: 'camera-a', streamPolicy: { sdEnabled: false, aiHdEnabled: false, publication: { status: 'published' } } }], true],
  ])('classifies %s camera withdrawal from the owner receipt', async (_label, result, expected) => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, result }) }) as never;
    const backend = new RuntimeConfigRefreshOwnerBackend({ baseUrl: 'http://runtime-config-owner:4012', internalToken: 'test-internal-token' });
    await expect(backend.confirmCameraWithdrawal('tenant-a', ['camera-a'])).resolves.toBe(expected);
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('http://runtime-config-owner:4012/runtime-config/camera-stream-policies/query');
    expect(JSON.parse(init.body)).toEqual({ tenantId: 'tenant-a' });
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
    // EVERY call to this owner carries a deadline. Without one, an owner that accepts the connection
    // and never answers holds the caller open indefinitely — and on the purge path that is a step
    // which neither completes nor fails while the operation's 30 s re-drive tries to start another.
    expect(init.signal).toBeInstanceOf(AbortSignal);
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

  // F3(a) — THE PURGE PATH REFUSES WHERE EVERY OTHER PATH THROWS, and the difference is the whole
  // point. A thrown fault reaches the tenancy engine as `purgeOwnerUnreachable`, which is retryable
  // and spends one of eight attempts per re-drive; an unset token is deploy-shaped and no retry
  // mounts a secret, so eight attempts later the tenant is terminal in PURGING with twelve owners'
  // data already destroyed. The marker is what turns that into a park.
  it('refuses a purge with the park marker when the internal token is unset, without a request', async () => {
    global.fetch = jest.fn() as never;
    const backend = new RuntimeConfigRefreshOwnerBackend({ internalToken: '' });

    const result = await backend.purgeTenant('acme-corp');

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toContain(TENANT_PURGE_UNCONFIGURED_MARKER);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  // The other direction, so the marker cannot be handed out for every fault: a CONFIGURED backend
  // whose far side refuses relays that refusal unmarked, and it spends an attempt as it should.
  it("does not mark a configured owner's own refusal as unconfigured", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          ok: true,
          result: { ok: false, reason: 'runtime_config_purge_tenant_id_required' },
        }),
    }) as never;
    const backend = new RuntimeConfigRefreshOwnerBackend({
      baseUrl: 'http://runtime-config-owner:4012',
      internalToken: 'test-internal-token',
    });

    const result = await backend.purgeTenant('acme-corp');

    expect(result).toEqual({ ok: false, reason: 'runtime_config_purge_tenant_id_required' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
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
