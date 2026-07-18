import { createHash, createHmac } from 'node:crypto';
import {
  AuthorizationSnapshotSigner,
  parseAuthorizationSnapshotContext,
} from './authorization-snapshot-signer';

const secret = '0123456789abcdef0123456789abcdef';
const envKeys = [
  'IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED',
  'IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET',
  'IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET_FILE',
  'IAM_LIVE_READER_SECURITY_SIGNING_SECRET',
  'IAM_LIVE_READER_SECURITY_SIGNING_SECRET_FILE',
] as const;

describe('AuthorizationSnapshotSigner', () => {
  const originalEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of envKeys) {
      const value = originalEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('stays disabled by default and returns no cache material', () => {
    delete process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED;
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET = secret;
    const response = { data: ['alerts.alerts.read'] };

    expect(new AuthorizationSnapshotSigner().attach(response, binding())).toBe(response);
  });

  it('signs a short-lived opaque snapshot bound to tenant, principal, session, and scope', () => {
    process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'true';
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET = secret;
    jest.spyOn(Date, 'now').mockReturnValue(1_721_193_600_000);

    const result = new AuthorizationSnapshotSigner().attach(
      { data: [' reports.reports.read ', 'alerts.alerts.read', 'alerts.alerts.read'] },
      binding({ scopes: ['camera-b', 'camera-a', 'camera-a'] }),
    );
    const snapshot = result.authorizationSnapshot as Record<string, unknown>;
    const { signature, ...unsigned } = snapshot;

    expect(snapshot).toEqual(expect.objectContaining({
      tenantHash: opaqueHash('tenant-a'),
      principalHash: opaqueHash('user-a'),
      sessionHash: opaqueHash('session-a'),
      permissions: ['alerts.alerts.read', 'reports.reports.read'],
      scopes: ['camera-a', 'camera-b'],
      sessionVersion: 4,
      issuedAt: 1_721_193_600_000,
      expiresAt: 1_721_193_615_000,
    }));
    expect(signature).toBe(createHmac('sha256', secret)
      .update(JSON.stringify(unsigned), 'utf8').digest('base64url'));
    expect(JSON.stringify(snapshot)).not.toMatch(/tenant-a|user-a|session-a/);
  });

  it('fails closed for weak secrets, invalid principal kinds, and invalid session contexts', () => {
    process.env.IAM_AUTHORIZATION_SNAPSHOT_CACHE_ENABLED = 'true';
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET = 'too-short';
    const signer = new AuthorizationSnapshotSigner();

    expect(() => signer.attach({ data: [] }, binding())).toThrow(
      'IAM authorization snapshot signing is unavailable',
    );
    process.env.IAM_AUTHORIZATION_SNAPSHOT_SIGNING_SECRET = secret;
    expect(() => signer.attach({ data: [] }, binding({ principalType: 'admin' }))).toThrow(
      'IAM authorization snapshot binding is unsafe',
    );
    expect(parseAuthorizationSnapshotContext({
      sessionId: ' session-a ', sessionKind: 'jti', sessionVersion: 0,
    })).toEqual({ sessionId: 'session-a', sessionKind: 'jti', sessionVersion: 0 });
    expect(parseAuthorizationSnapshotContext({
      sessionId: 'a', sessionKind: 'sid', sessionVersion: -1,
    })).toBeUndefined();
  });
});

function binding(overrides: Record<string, unknown> = {}) {
  return {
    tenantId: 'tenant-a', principalType: 'user' as const, principalId: 'user-a',
    scopes: ['camera-a'], sessionId: 'session-a', sessionKind: 'sid' as const,
    sessionVersion: 4, ...overrides,
  };
}

function opaqueHash(value: string) {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`;
}
