import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RedisViewerSessionStore } from './viewer-session-store.ts';
import type { ViewerSessionRecord } from './viewer-session-types.ts';

const id = '00000000-0000-4000-8000-000000000001';
const digest = (char: string) => char.repeat(64);

function record(): ViewerSessionRecord {
  return {
    mediaSessionId: id,
    tenantId: 'tenant-a',
    subjectHash: digest('a'),
    principalType: 'user',
    sidHash: digest('b'),
    jtiHash: digest('c'),
    grantJtiHash: digest('d'),
    admissionExpiresAt: Date.now() + 60_000,
    leaseClass: 'human',
    clientSurface: 'web',
    protocol: 'webrtc',
    renewalCount: 0,
    authorizationRevision: 3,
    agentId: 'agent-a',
    cameraId: 'camera-a',
    variant: 'sd',
    path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    state: 'active',
    expiresAt: Date.now() + 60_000,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

describe('RedisViewerSessionStore', () => {
  it('atomically registers the session, one-time grant, expiry, and exact indexes', async () => {
    const calls: unknown[][] = [];
    const redis = {
      eval: async (...args: unknown[]) => {
        calls.push(args);
        return 'created';
      },
    };
    const store = new RedisViewerSessionStore(() => redis as never);
    assert.equal(
      await store.register(record(), {
        human: { perTenant: 1_000, perSubject: 16 },
        machine: { perTenant: 500, perSubject: 64 },
        surfaces: {
          web: { perSubject: 32 },
          mobile: { perSubject: 8 },
          machine: { perSubject: 64 },
        },
        tombstoneTtlMs: 300_000,
      }),
      'created',
    );
    const args = calls[0]!;
    assert.equal(args[1], 12);
    assert.equal(String(args[2]).endsWith(`:session:${id}`), true);
    assert.equal(String(args[3]).endsWith(`:grant:${digest('d')}`), true);
    assert.equal(String(args[5]).endsWith(':tenant:tenant-a'), true);
    assert.equal(String(args[6]).endsWith(`:subject:tenant-a:${digest('a')}`), true);
    assert.equal(String(args[7]).endsWith(`:sid:tenant-a:${digest('b')}`), true);
    assert.equal(String(args[8]).endsWith(`:jti:tenant-a:${digest('c')}`), true);
    assert.equal(String(args[9]).endsWith(':camera:tenant-a:agent-a:camera-a'), true);
    assert.equal(String(args[10]).endsWith(':active'), true);
    assert.equal(JSON.stringify(args).includes('raw-user-subject'), false);
    assert.equal(String(args[11]).endsWith(':quota:human:tenant:tenant-a'), true);
    assert.equal(String(args[12]).endsWith(`:quota:human:subject:tenant-a:${digest('a')}`), true);
    assert.equal(
      String(args[13]).endsWith(`:quota:surface:web:subject:tenant-a:${digest('a')}`),
      true,
    );
    assert.match(String(args[0]), /PTTL/);
    assert.match(String(args[0]), /ttl < requested/);
  });

  it('removes every active index in the same terminated tombstone transition', async () => {
    const row = record();
    const calls: unknown[][] = [];
    const redis = {
      get: async () => JSON.stringify(row),
      eval: async (...args: unknown[]) => {
        calls.push(args);
        return 1;
      },
    };
    const store = new RedisViewerSessionStore(() => redis as never);
    await store.markTerminated(id, 'tenant-a', 'logout', Date.now(), 300_000);
    const args = calls[0]!;
    assert.equal(args[1], 12);
    assert.equal(String(args[10]).endsWith(':active'), true);
    assert.equal(String(args[11]).endsWith(':quota:human:tenant:tenant-a'), true);
    assert.equal(String(args[12]).endsWith(`:quota:human:subject:tenant-a:${digest('a')}`), true);
    assert.equal(
      String(args[13]).endsWith(`:quota:surface:web:subject:tenant-a:${digest('a')}`),
      true,
    );
    assert.equal(args[14], 'tenant-a');
    assert.equal(args[18], id);
  });

  it('returns duplicate and stale durable-event claims without inventing a success', async () => {
    const outcomes = ['duplicate', 'stale'] as const;
    const redis = { eval: async () => outcomes.shift() };
    const store = new RedisViewerSessionStore(() => redis as never);
    const event = {
      eventId: 'event-a',
      type: 'iam.live-reader.principal-authorization-invalidated.v1' as const,
      tenantId: 'tenant-a',
      issuedAt: Date.now(),
      authzVersion: 5,
      principalIdHash: digest('a'),
      reason: 'binding_removed',
      signature: 'signed',
    };
    assert.equal(await store.claimSecurityEvent(event, 86_400_000), 'duplicate');
    assert.equal(
      await store.claimSecurityEvent({ ...event, eventId: 'event-b', authzVersion: 4 }, 86_400_000),
      'stale',
    );
  });

  it('accepts a distinct event at the current authorization version while rejecting older versions', async () => {
    let script = '';
    const redis = {
      eval: async (...args: unknown[]) => {
        script = String(args[0]);
        return 'claimed';
      },
    };
    const store = new RedisViewerSessionStore(() => redis as never);
    await store.claimSecurityEvent(
      {
        eventId: 'event-c',
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        issuedAt: Date.now(),
        authzVersion: 5,
        principalIdHash: digest('a'),
        reason: 'binding_removed',
        signature: 'signed',
      },
      86_400_000,
    );
    assert.match(script, /version < current/);
    assert.doesNotMatch(script, /version <= current/);
  });

  it('backfills legacy active rows without extending their original deadline', async () => {
    const legacy = record() as Record<string, unknown>;
    legacy.expiresAt = 123_456;
    delete legacy.admissionExpiresAt;
    delete legacy.leaseClass;
    delete legacy.clientSurface;
    delete legacy.protocol;
    delete legacy.renewalCount;
    const redis = {
      smembers: async () => [id],
      mget: async () => [JSON.stringify(legacy)],
      sadd: async () => 1,
      pttl: async () => -2,
      pexpire: async () => 1,
    };
    const rows = await new RedisViewerSessionStore(() => redis as never).listActive(10);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.expiresAt, 123_456);
    assert.equal(rows[0]?.admissionExpiresAt, 123_456);
    assert.equal(rows[0]?.clientSurface, 'web');
    assert.equal(rows[0]?.protocol, 'webrtc');
  });

  it('uses cursor pagination for exhaustive subject-camera revocation', async () => {
    const row = record();
    const redis = {
      sscan: async (...args: unknown[]) => {
        assert.equal(String(args[0]).endsWith(`:subject:tenant-a:${digest('a')}`), true);
        return ['0', [id]];
      },
      mget: async () => [JSON.stringify(row)],
      sadd: async () => 1,
      pttl: async () => -2,
      pexpire: async () => 1,
    };
    const page = await new RedisViewerSessionStore(() => redis as never).listPage?.(
      { kind: 'subject-camera', tenantId: 'tenant-a', hash: digest('a'), cameraId: 'camera-a' },
      undefined,
      100,
    );
    assert.equal(page?.cursor, undefined);
    assert.equal(page?.records.length, 1);
  });

  it('strict listPage refuses an unreadable row but still treats an expired one as gone', async () => {
    // Revocation must keep terminating what it can read; a viewer COUNT must
    // not read "one row I cannot parse" as "one fewer viewer", because that is
    // how a watched camera reaches zero and goes dark.
    const second = '00000000-0000-4000-8000-000000000002';
    const redis = (values: (string | null)[]) => ({
      sscan: async () => ['0', [id, second]],
      mget: async () => values,
      sadd: async () => 1,
      pttl: async () => -2,
      pexpire: async () => 1,
    });
    const store = (values: (string | null)[]) =>
      new RedisViewerSessionStore(() => redis(values) as never);
    const selector = { kind: 'tenant', tenantId: 'tenant-a' } as const;

    const lenient = await store([JSON.stringify(record()), '{ not json']).listPage?.(
      selector,
      undefined,
      100,
    );
    assert.equal(lenient?.records.length, 1, 'revocation behaviour is unchanged');

    await assert.rejects(
      store([JSON.stringify(record()), '{ not json']).listPage?.(selector, undefined, 100, {
        strict: true,
      }) as Promise<unknown>,
      /viewer session record could not be read/,
    );

    const expired = await store([JSON.stringify(record()), null]).listPage?.(
      selector,
      undefined,
      100,
      { strict: true },
    );
    assert.equal(
      expired?.records.length,
      1,
      'an index member whose session key has expired is the ordinary way a viewer leaves',
    );
  });

  it('does not shorten a shared index owned by a longer machine lease', async () => {
    const long = record();
    long.leaseClass = 'machine';
    long.clientSurface = 'machine';
    long.expiresAt = Date.now() + 3_600_000;
    const pexpire = async () => {
      throw new Error('shared TTL must not be shortened');
    };
    const redis = {
      smembers: async () => [id],
      mget: async () => [JSON.stringify(long)],
      sadd: async () => 1,
      pttl: async () => 4_000_000,
      pexpire,
    };
    const rows = await new RedisViewerSessionStore(() => redis as never).listActive(10);
    assert.equal(rows.length, 1);
  });
});
