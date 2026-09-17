import {
  buildEffectiveAccessScope,
  clearEffectiveAccessCache,
  EFFECTIVE_ACCESS_CACHE_TTL_MS,
  EFFECTIVE_ACCESS_IAM_MUTATION_EVENT,
  EFFECTIVE_ACCESS_MAX_STALE_MS,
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

  it('serves the last good summary while a failed refresh is inside the staleness ceiling', async () => {
    // Last-known-good is the right answer for a transient failure. `fetchedAt` must NOT advance,
    // or a run of failures walks the ceiling forward and the bound never arrives.
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000);
    const paying = {
      principalType: 'user' as const,
      principalIds: ['u1'],
      roles: ['admin'],
      permissions: ['iam.permissions.read'],
    };
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce(paying)
      .mockRejectedValue(new Error('network down'));

    try {
      await resolveEffectiveAccessSummary('tenant-a|scope', fetcher);
      nowSpy.mockReturnValue(1_000 + EFFECTIVE_ACCESS_MAX_STALE_MS);

      await expect(resolveEffectiveAccessSummary('tenant-a|scope', fetcher)).rejects.toThrow(
        'network down',
      );

      expect(peekEffectiveAccessCache('tenant-a|scope')?.access).toEqual(paying);
      expect(peekEffectiveAccessCache('tenant-a|scope')?.fetchedAt).toBe(1_000);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('stops serving a summary a failed refresh has held past the staleness ceiling', async () => {
    // The MEDIUM from round 3: without a ceiling this entry is served for as long as the fetch
    // keeps failing, so a customer who lapsed keeps their pre-lapse permissions indefinitely.
    // Dropping the entry is the fail-closed side — access-denied, not a screen they no longer buy.
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000);
    const fetcher = jest
      .fn()
      .mockResolvedValueOnce({
        principalType: 'user' as const,
        principalIds: ['u1'],
        roles: ['admin'],
        permissions: ['iam.permissions.read'],
      })
      .mockRejectedValue(new Error('network down'));

    try {
      await resolveEffectiveAccessSummary('tenant-a|scope', fetcher);
      nowSpy.mockReturnValue(1_000 + EFFECTIVE_ACCESS_MAX_STALE_MS + 1);

      await expect(resolveEffectiveAccessSummary('tenant-a|scope', fetcher)).rejects.toThrow(
        'network down',
      );

      expect(peekEffectiveAccessCache('tenant-a|scope')).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('bounds the ceiling to a stated multiple of the TTL', () => {
    // A ceiling that is not larger than the TTL would delete the entry on the first failed
    // refresh, which is a lockout on one dropped packet rather than a bound on staleness.
    expect(EFFECTIVE_ACCESS_MAX_STALE_MS).toBe(5 * EFFECTIVE_ACCESS_CACHE_TTL_MS);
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
