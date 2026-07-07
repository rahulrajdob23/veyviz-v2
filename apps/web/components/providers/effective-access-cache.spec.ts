import {
  buildEffectiveAccessScope,
  clearEffectiveAccessCache,
  EFFECTIVE_ACCESS_CACHE_TTL_MS,
  EFFECTIVE_ACCESS_IAM_MUTATION_EVENT,
  invalidateEffectiveAccessCache,
  invalidateEffectiveAccessAfterIamMutation,
  peekEffectiveAccessCache,
  resolveEffectiveAccessSummary,
} from './effective-access-cache';

describe('effective access cache', () => {
  beforeEach(() => {
    clearEffectiveAccessCache();
  });

  it('builds a session-scoped cache key from tenant and auth identity hints', () => {
    const baseSession = {
      tenant: 'tenant-a',
      sessionHandle: 'handle-a',
      accessTokenIssuedAt: 123,
      authMode: 'oidc',
      user: { email: 'Admin@Example.com' },
    } as never;

    const nextSession = {
      tenant: 'tenant-b',
      sessionHandle: 'handle-b',
      accessTokenIssuedAt: 456,
      authMode: 'oidc',
      user: { email: 'Admin@Example.com' },
    } as never;

    expect(buildEffectiveAccessScope(baseSession)).not.toEqual(
      buildEffectiveAccessScope(nextSession),
    );
  });

  it('deduplicates concurrent access fetches for the same scope', async () => {
    const summary = {
      principalType: 'user' as const,
      principalIds: ['u1'],
      roles: ['admin'],
      permissions: ['dashboard.snapshots.read'],
      scopedPermissions: ['camera.streams.read'],
    };
    const fetcher = jest.fn(async () => summary);

    const first = resolveEffectiveAccessSummary('tenant-a|scope', fetcher);
    const second = resolveEffectiveAccessSummary('tenant-a|scope', fetcher);

    await expect(first).resolves.toEqual(summary);
    await expect(second).resolves.toEqual(summary);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(peekEffectiveAccessCache('tenant-a|scope')?.access).toEqual(summary);
  });

  it('invalidates a single scope without touching others', async () => {
    const summary = {
      principalType: 'user' as const,
      principalIds: ['u1'],
      roles: ['admin'],
      permissions: ['dashboard.snapshots.read'],
    };
    const fetcher = jest.fn(async () => summary);

    await resolveEffectiveAccessSummary('tenant-a|scope', fetcher);
    await resolveEffectiveAccessSummary('tenant-b|scope', fetcher);

    invalidateEffectiveAccessCache('tenant-a|scope');

    expect(peekEffectiveAccessCache('tenant-a|scope')).toBeNull();
    expect(peekEffectiveAccessCache('tenant-b|scope')?.access).toEqual(summary);
  });

  it('clears cached access after an IAM mutation invalidation', async () => {
    const summary = {
      principalType: 'user' as const,
      principalIds: ['u1'],
      roles: ['admin'],
      permissions: ['iam.bindings.read'],
    };

    await resolveEffectiveAccessSummary(
      'tenant-a|scope',
      jest.fn(async () => summary),
    );

    invalidateEffectiveAccessAfterIamMutation();

    expect(peekEffectiveAccessCache('tenant-a|scope')).toBeNull();
  });

  it('refreshes cached access after the cache TTL expires', async () => {
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000);
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        principalType: 'user' as const,
        principalIds: ['u1'],
        roles: ['viewer'],
        permissions: ['dashboard.snapshots.read'],
      })
      .mockResolvedValueOnce({
        principalType: 'user' as const,
        principalIds: ['u1'],
        roles: ['viewer'],
        permissions: [],
      });

    try {
      await resolveEffectiveAccessSummary('tenant-a|scope', fetcher);
      nowSpy.mockReturnValue(1_000 + EFFECTIVE_ACCESS_CACHE_TTL_MS + 1);

      const access = await resolveEffectiveAccessSummary('tenant-a|scope', fetcher);

      expect(access.permissions).toEqual([]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('dispatches an IAM mutation event for the active provider to refresh', () => {
    const dispatchEvent = jest.fn();
    const originalWindow = globalThis.window;
    const originalCustomEvent = globalThis.CustomEvent;

    class TestCustomEvent<TDetail> {
      type: string;
      detail?: TDetail;

      constructor(type: string, init?: { detail?: TDetail }) {
        this.type = type;
        this.detail = init?.detail;
      }
    }

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { dispatchEvent },
    });
    Object.defineProperty(globalThis, 'CustomEvent', {
      configurable: true,
      value: TestCustomEvent,
    });

    try {
      invalidateEffectiveAccessAfterIamMutation('tenant-a|scope');

      expect(dispatchEvent).toHaveBeenCalledTimes(1);
      expect(dispatchEvent.mock.calls[0][0]).toMatchObject({
        type: EFFECTIVE_ACCESS_IAM_MUTATION_EVENT,
        detail: { scope: 'tenant-a|scope' },
      });
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: originalWindow,
      });
      Object.defineProperty(globalThis, 'CustomEvent', {
        configurable: true,
        value: originalCustomEvent,
      });
    }
  });
});
