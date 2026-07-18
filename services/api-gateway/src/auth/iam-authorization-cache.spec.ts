import { createHmac } from 'node:crypto';
import {
  AUTHORIZATION_SNAPSHOT_VERSION,
  AuthorizationSnapshotCache,
  AuthorizationSnapshotRejectedError,
  IamCircuitBreaker,
  canonicalAuthorizationRevocation,
  canonicalAuthorizationSnapshot,
  opaqueAuthorizationHash,
  type AuthorizationSnapshotBinding,
  type SignedAuthorizationRevocation,
  type SignedAuthorizationSnapshot,
} from './iam-authorization-cache';

describe('AuthorizationSnapshotCache', () => {
  const secret = 'authorization-snapshot-test-secret-32-bytes-minimum';
  let now = 1_800_000_000_000;
  const binding: AuthorizationSnapshotBinding = {
    command: 'iam.permissions.resolve',
    tenantId: 'tenant-a',
    principalType: 'user',
    principalId: 'user-a',
    sessionId: 'session-a',
    sessionKind: 'sid',
    sessionVersion: 7,
    scopes: ['camera:cam-01'],
  };

  const signedSnapshot = (
    overrides: Partial<SignedAuthorizationSnapshot> = {},
  ): SignedAuthorizationSnapshot => {
    const unsigned: Omit<SignedAuthorizationSnapshot, 'signature'> = {
      version: AUTHORIZATION_SNAPSHOT_VERSION,
      algorithm: 'HS256',
      tenantHash: opaqueAuthorizationHash(binding.tenantId),
      principalType: binding.principalType,
      principalHash: opaqueAuthorizationHash(binding.principalId),
      sessionKind: 'sid',
      sessionHash: opaqueAuthorizationHash(binding.sessionId!),
      permissions: ['cameras.stream'],
      scopes: ['camera:cam-01'],
      authorizationVersion: 9,
      sessionVersion: 7,
      issuedAt: now,
      expiresAt: now + 15_000,
      ...overrides,
    };
    return {
      ...unsigned,
      signature: createHmac('sha256', secret)
        .update(canonicalAuthorizationSnapshot(unsigned), 'utf8')
        .digest('base64url'),
    };
  };

  const signedRevocation = (
    overrides: Partial<SignedAuthorizationRevocation> = {},
  ): SignedAuthorizationRevocation => {
    const unsigned: Omit<SignedAuthorizationRevocation, 'signature'> = {
      eventId: 'event-1',
      type: 'iam.live-reader.session-revoked.v1',
      tenantId: binding.tenantId,
      issuedAt: now,
      authzVersion: 9,
      sidHash: opaqueAuthorizationHash(binding.sessionId!),
      reason: 'logout',
      ...overrides,
    };
    return {
      ...unsigned,
      signature: createHmac('sha256', secret)
        .update(canonicalAuthorizationRevocation(unsigned), 'utf8')
        .digest('base64url'),
    };
  };

  beforeEach(() => {
    now = 1_800_000_000_000;
  });

  it('is off by default and cannot accept snapshots while disabled', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: false,
      signingSecret: secret,
      now: () => now,
    });
    expect(cache.lookup(binding)).toEqual({ status: 'miss' });
    expect(() =>
      cache.verifyAndStore(
        {
          data: ['cameras.stream'],
          authorizationSnapshot: signedSnapshot(),
        },
        binding,
      ),
    ).toThrow(new AuthorizationSnapshotRejectedError('cache_disabled'));
  });

  it('serves a signed snapshot for 15 seconds and stale for only 15 more', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);
    expect(
      cache.verifyAndStore(
        {
          data: ['cameras.stream'],
          authorizationSnapshot: signedSnapshot(),
        },
        binding,
      ),
    ).toEqual(['cameras.stream']);
    expect(cache.lookup(binding)).toEqual({
      status: 'hit',
      permissions: ['cameras.stream'],
    });

    now += 15_001;
    expect(cache.lookup(binding)).toEqual({ status: 'miss' });
    expect(cache.lookup(binding, true)).toEqual({
      status: 'stale',
      permissions: ['cameras.stream'],
    });

    now += 15_000;
    expect(cache.lookup(binding, true)).toEqual({ status: 'miss' });
  });

  it('rejects a bad signature and an unsafe session binding', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);
    expect(() =>
      cache.verifyAndStore(
        {
          data: ['cameras.stream'],
          authorizationSnapshot: {
            ...signedSnapshot(),
            signature: 'invalid',
          },
        },
        binding,
      ),
    ).toThrow('snapshot_signature_invalid');
    expect(cache.lookup({ ...binding, sessionId: undefined })).toEqual({
      status: 'reject',
      reason: 'binding_unsafe',
    });
  });

  it('allows a rejected replacement snapshot to evict an older allow', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);
    cache.verifyAndStore(
      {
        data: ['cameras.stream'],
        authorizationSnapshot: signedSnapshot(),
      },
      binding,
    );
    expect(cache.lookup(binding)).toMatchObject({ status: 'hit' });

    expect(() =>
      cache.verifyAndStore(
        {
          data: ['cameras.stream'],
          authorizationSnapshot: {
            ...signedSnapshot(),
            signature: 'invalid',
          },
        },
        binding,
      ),
    ).toThrow('snapshot_signature_invalid');
    expect(cache.evict(binding)).toBe(true);
    expect(cache.lookup(binding, true)).toEqual({ status: 'miss' });
  });

  it('rejects unknown snapshot contract versions before caching them', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);

    expect(() =>
      cache.verifyAndStore(
        {
          data: ['cameras.stream'],
          authorizationSnapshot: {
            ...signedSnapshot(),
            version: 2,
          },
        },
        binding,
      ),
    ).toThrow('snapshot_version_unknown');
    expect(cache.lookup(binding)).toEqual({ status: 'miss' });
  });

  it('invalidates a session immediately and rejects replayed authorization versions', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);
    cache.verifyAndStore(
      {
        data: ['cameras.stream'],
        authorizationSnapshot: signedSnapshot(),
      },
      binding,
    );
    expect(cache.applySignedRevocation(signedRevocation())).toBe(true);
    expect(cache.lookup(binding)).toEqual({ status: 'miss' });
    expect(() =>
      cache.verifyAndStore(
        {
          data: ['cameras.stream'],
          authorizationSnapshot: signedSnapshot(),
        },
        binding,
      ),
    ).toThrow('snapshot_version_revoked');
  });

  it('clears entries when the revocation stream becomes unhealthy', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);
    cache.verifyAndStore(
      {
        data: ['cameras.stream'],
        authorizationSnapshot: signedSnapshot(),
      },
      binding,
    );
    cache.setRevocationStreamHealthy(false);
    expect(cache.lookup(binding, true)).toEqual({
      status: 'reject',
      reason: 'revocation_stream_unhealthy',
    });
  });

  it('rejects cross-tenant and cross-session snapshot replay', () => {
    const cache = new AuthorizationSnapshotCache({
      enabled: true,
      signingSecret: secret,
      now: () => now,
    });
    cache.setRevocationStreamHealthy(true);
    const response = {
      data: ['cameras.stream'],
      authorizationSnapshot: signedSnapshot(),
    };
    expect(() =>
      cache.verifyAndStore(response, { ...binding, tenantId: 'tenant-b' }),
    ).toThrow('snapshot_binding_mismatch');
    expect(() =>
      cache.verifyAndStore(response, { ...binding, sessionId: 'session-b' }),
    ).toThrow('snapshot_binding_mismatch');
  });
});

describe('IamCircuitBreaker', () => {
  it('opens after the configured failures and permits a half-open retry', () => {
    let now = 100;
    const breaker = new IamCircuitBreaker(2, 2_000, () => now);
    breaker.recordFailure();
    expect(breaker.canRequest()).toBe(true);
    breaker.recordFailure();
    expect(breaker.isOpen()).toBe(true);
    now += 2_000;
    expect(breaker.canRequest()).toBe(true);
    breaker.recordSuccess();
    expect(breaker.isOpen()).toBe(false);
  });
});
