import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { ViewerReaderAuthority, type WebRtcReaderControl } from './viewer-reader-authority.ts';
import type {
  ViewerCapacityLimits,
  RegisterViewerSessionInput,
  ViewerSecurityEvent,
  ViewerSessionRecord,
  ViewerSessionSelector,
  ViewerSessionStore,
} from './viewer-session-types.ts';

const NOW = 1_800_000_000_000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;

class MemoryStore implements ViewerSessionStore {
  records = new Map<string, ViewerSessionRecord>();
  grants = new Map<string, string>();
  locks = new Map<string, string>();
  events = new Set<string>();
  versions = new Map<string, number>();
  firstSeen = new Map<string, { at: number; passes: number }>();
  failRegister = false;
  failRenewCount = 0;
  renewAttempts = 0;

  async register(record: ViewerSessionRecord, limits: ViewerCapacityLimits) {
    if (this.failRegister) throw new Error('redis unavailable');
    const grantOwner = this.grants.get(record.grantJtiHash);
    if (grantOwner && grantOwner !== record.mediaSessionId) throw owned('viewer_grant_replayed');
    const existing = this.records.get(record.mediaSessionId);
    if (existing) {
      if (
        existing.state === 'active' &&
        existing.tenantId === record.tenantId &&
        existing.path === record.path &&
        existing.grantJtiHash === record.grantJtiHash
      )
        return 'idempotent' as const;
      if (grantOwner) throw owned('viewer_grant_replayed');
      throw owned('viewer_session_conflict');
    }
    if (grantOwner) throw owned('viewer_grant_replayed');
    const active = [...this.records.values()].filter((row) => row.state !== 'terminated');
    const capacity = limits[record.leaseClass];
    if (
      active.filter(
        (row) => row.tenantId === record.tenantId && row.leaseClass === record.leaseClass,
      ).length >= capacity.perTenant
    )
      throw owned('tenant_limit');
    if (
      active
        .filter((row) => row.tenantId === record.tenantId && row.subjectHash === record.subjectHash)
        .filter((row) => row.leaseClass === record.leaseClass).length >= capacity.perSubject
    )
      throw owned('subject_limit');
    const surfaceLimit = Math.min(
      limits.surfaces[record.clientSurface].perSubject,
      record.readerQuota ?? Number.MAX_SAFE_INTEGER,
    );
    if (
      active.filter(
        (row) =>
          row.tenantId === record.tenantId &&
          row.subjectHash === record.subjectHash &&
          row.clientSurface === record.clientSurface,
      ).length >= surfaceLimit
    ) {
      throw owned('surface_limit');
    }
    this.grants.set(record.grantJtiHash, record.mediaSessionId);
    this.records.set(record.mediaSessionId, structuredClone(record));
    return 'created' as const;
  }

  async get(mediaSessionId: string) {
    return this.records.get(mediaSessionId) ?? null;
  }

  async renew(
    mediaSessionId: string,
    tenantId: string,
    subjectHash: string,
    expiresAt: number,
    now: number,
  ) {
    this.renewAttempts += 1;
    if (this.failRenewCount > 0) {
      this.failRenewCount -= 1;
      throw new Error('redis renewal unavailable');
    }
    const row = this.records.get(mediaSessionId);
    if (
      !row ||
      row.tenantId !== tenantId ||
      row.subjectHash !== subjectHash ||
      row.state !== 'active'
    )
      return null;
    row.expiresAt = expiresAt;
    row.updatedAt = now;
    row.renewedAt = now;
    row.renewalCount += 1;
    return row;
  }
  async listActive(limit: number) {
    return [...this.records.values()].filter((row) => row.state !== 'terminated').slice(0, limit);
  }

  async list(selector: ViewerSessionSelector, limit: number) {
    return [...this.records.values()]
      .filter((row) => {
        if (row.state === 'terminated' || row.tenantId !== selector.tenantId) return false;
        if (selector.kind === 'tenant') return true;
        if (selector.kind === 'sid') return row.sidHash === selector.hash;
        if (selector.kind === 'jti') return row.jtiHash === selector.hash;
        if (selector.kind === 'subject-camera') {
          return row.subjectHash === selector.hash && row.cameraId === selector.cameraId;
        }
        return row.subjectHash === selector.hash;
      })
      .slice(0, limit);
  }

  async listDue(nowMs: number, limit: number) {
    return [...this.records.values()]
      .filter((row) => row.state !== 'terminated' && row.expiresAt <= nowMs)
      .slice(0, limit);
  }

  async markTerminationPending(idValue: string, tenant: string, reason: string, now: number) {
    const row = this.records.get(idValue);
    if (!row || row.tenantId !== tenant) return null;
    row.state = 'termination_pending';
    row.terminationReason = reason;
    row.updatedAt = now;
    return row;
  }

  async markTerminated(idValue: string, tenant: string, reason: string, now: number) {
    const row = this.records.get(idValue);
    if (!row || row.tenantId !== tenant) return;
    row.state = 'terminated';
    row.terminationReason = reason;
    row.terminatedAt = now;
    row.updatedAt = now;
  }

  async acquireKickLock(idValue: string, owner: string) {
    if (this.locks.has(idValue)) return false;
    this.locks.set(idValue, owner);
    return true;
  }

  async releaseKickLock(idValue: string, owner: string) {
    if (this.locks.get(idValue) === owner) this.locks.delete(idValue);
  }

  async claimSecurityEvent(event: ViewerSecurityEvent) {
    if (this.events.has(event.eventId)) return 'duplicate' as const;
    this.events.add(event.eventId);
    const target = event.principalIdHash ?? event.sidHash ?? event.jtiHash ?? 'tenant';
    const key = `${event.tenantId}:${event.type}:${target}`;
    const version = event.authzVersion ?? 0;
    const current = this.versions.get(key) ?? 0;
    if (version && version < current) return 'stale' as const;
    if (version > current) this.versions.set(key, version);
    return 'claimed' as const;
  }

  async noteUntrackedSession(idValue: string, now: number, grace: number, requiredPasses: number) {
    const first = this.firstSeen.get(idValue);
    if (first === undefined) {
      this.firstSeen.set(idValue, { at: now, passes: 1 });
      return false;
    }
    first.passes += 1;
    return now - first.at >= grace && first.passes >= requiredPasses;
  }
}

class MemoryMediaMtx implements WebRtcReaderControl {
  sessions = new Map<
    string,
    { id: string; protocol?: 'rtsp' | 'webrtc'; path?: string; createdAt?: number }
  >();
  kicks: string[] = [];
  listOmissions = new Set<string>();
  fail = false;

  async terminateExact(idValue: string) {
    if (this.fail) throw new Error('control unavailable');
    this.kicks.push(idValue);
    this.sessions.delete(idValue);
    return { confirmedAbsent: true as const, attempts: 1 };
  }

  async listAll() {
    return [...this.sessions.values()].filter((row) => !this.listOmissions.has(row.id));
  }

  async getExact(idValue: string, protocol: 'rtsp' | 'webrtc' = 'webrtc') {
    if (this.fail) throw new Error('control unavailable');
    const row = this.sessions.get(idValue);
    if (!row || (row.protocol ?? 'webrtc') !== protocol) return null;
    return row;
  }
}

function registration(reader: number, overrides: Partial<RegisterViewerSessionInput> = {}) {
  return {
    tenantId: 'tenant-a',
    subjectHash: hash('user-a'),
    principalType: 'user' as const,
    parentSidHash: hash('sid-a'),
    parentJtiHash: hash('jti-a'),
    authorizationRevision: 1,
    grantJti: id(10_000 + reader),
    expiresAt: NOW + 60_000,
    agentId: 'agent-a',
    cameraId: 'camera-a',
    variant: 'sd',
    path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    protocol: 'webrtc' as const,
    clientSurface: 'web' as const,
    readerId: id(reader),
    ...overrides,
  };
}

function event(eventId: string, overrides: Partial<ViewerSecurityEvent> = {}): ViewerSecurityEvent {
  return {
    eventId,
    type: 'iam.live-reader.session-revoked.v1',
    tenantId: 'tenant-a',
    issuedAt: NOW,
    authzVersion: 1,
    sidHash: `sha256:${hash('sid-a')}`,
    reason: 'logout',
    signature: 'signed-by-consumer-test-boundary',
    ...overrides,
  };
}

describe('ViewerReaderAuthority', () => {
  it('registers exact canonical WebRTC identity and returns the exact reader id', async () => {
    const store = new MemoryStore();
    const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), { now: () => NOW });
    const result = await authority.register(registration(1));
    assert.deepEqual(result, {
      registered: true,
      readerId: id(1),
      idempotent: false,
      expiresAt: NOW + 900_000,
      admissionExpiresAt: NOW + 60_000,
      leaseExpiresAt: NOW + 900_000,
      leaseClass: 'human',
      renewAfterMs: 300_000,
      state: 'active',
    });
    assert.equal(store.records.get(id(1))?.subjectHash, hash('user-a'));
    assert.equal(store.records.get(id(1))?.grantJtiHash, hash(id(10_001)));
  });

  it('makes retry idempotent but rejects replaying one grant for another reader', async () => {
    const store = new MemoryStore();
    const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), { now: () => NOW });
    assert.equal((await authority.register(registration(1))).idempotent, false);
    assert.equal((await authority.register(registration(1))).idempotent, true);
    await assert.rejects(
      authority.register(registration(2, { grantJti: id(10_001) })),
      (error: Error & { code?: string }) => error.code === 'viewer_grant_replayed',
    );
  });

  it('rejects replaying a terminated grant instead of resurrecting its reader', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    await authority.applySecurityEvent(event('evt-terminated'));
    await assert.rejects(authority.register(registration(1)), {
      code: 'viewer_grant_replayed',
    });
  });

  it('rejects malformed ids, unsupported protocols, and cross-tenant paths', async () => {
    const authority = new ViewerReaderAuthority(new MemoryStore(), new MemoryMediaMtx(), {
      now: () => NOW,
    });
    await assert.rejects(authority.register(registration(1, { readerId: 'not-a-uuid' })), {
      code: 'viewer_session_id_invalid',
    });
    await assert.rejects(authority.register(registration(1, { protocol: 'srt' as never })), {
      code: 'viewer_protocol_invalid',
    });
    await assert.rejects(
      authority.register(registration(1, { path: 'tenants/tenant-b/agents/agent-a/camera-a/sd' })),
      { code: 'viewer_path_mismatch' },
    );
  });

  it('fails closed when Redis cannot atomically register the reader', async () => {
    const store = new MemoryStore();
    store.failRegister = true;
    const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), { now: () => NOW });
    await assert.rejects(authority.register(registration(1)), /redis unavailable/);
    assert.equal(store.records.size, 0);
  });

  it('terminates only the exact tenant reader and preserves an unrelated same-camera reader', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    await authority.register(
      registration(2, {
        tenantId: 'tenant-b',
        subjectHash: hash('user-b'),
        parentSidHash: hash('sid-b'),
        parentJtiHash: hash('jti-b'),
        path: 'tenants/tenant-b/agents/agent-a/camera-a/sd',
      }),
    );
    const result = await authority.applySecurityEvent(event('evt-1'));
    assert.equal(result.terminated, 1);
    assert.deepEqual(media.kicks, [id(1)]);
    assert.equal(store.records.get(id(1))?.state, 'terminated');
    assert.equal(store.records.get(id(2))?.state, 'active');
  });

  it('deduplicates and ignores stale authorization events', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    const authz = event('evt-new', {
      type: 'iam.live-reader.principal-authorization-invalidated.v1',
      sidHash: undefined,
      principalIdHash: `sha256:${hash('user-a')}`,
      authzVersion: 5,
    });
    assert.equal((await authority.applySecurityEvent(authz)).terminated, 1);
    assert.equal((await authority.applySecurityEvent(authz)).outcome, 'duplicate');
    await authority.register(registration(2, { grantJti: id(20_002) }));
    const stale = await authority.applySecurityEvent({
      ...authz,
      eventId: 'evt-old',
      authzVersion: 4,
    });
    assert.equal(stale.outcome, 'stale');
    assert.equal(store.records.get(id(2))?.state, 'active');
  });

  it('terminates only cameras named by a permission-reduction event', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    await authority.register(
      registration(2, {
        grantJti: id(20_002),
        cameraId: 'camera-b',
        path: 'tenants/tenant-a/agents/agent-a/camera-b/sd',
      }),
    );
    const result = await authority.applySecurityEvent(
      event('evt-camera-reduction', {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        sidHash: undefined,
        principalIdHash: `sha256:${hash('user-a')}`,
        cameraIds: ['camera-a'],
        authzVersion: 2,
      }),
    );
    assert.equal(result.terminated, 1);
    assert.equal(store.records.get(id(1))?.state, 'terminated');
    assert.equal(store.records.get(id(2))?.state, 'active');
  });

  it('applies two distinct same-version permission reductions without dropping either event', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    await authority.register(
      registration(2, {
        grantJti: id(20_002),
        cameraId: 'camera-b',
        path: 'tenants/tenant-a/agents/agent-a/camera-b/sd',
      }),
    );
    const first = await authority.applySecurityEvent(
      event('evt-same-version-a', {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        sidHash: undefined,
        principalIdHash: `sha256:${hash('user-a')}`,
        cameraIds: ['camera-a'],
        authzVersion: 42,
      }),
    );
    const second = await authority.applySecurityEvent(
      event('evt-same-version-b', {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        sidHash: undefined,
        principalIdHash: `sha256:${hash('user-a')}`,
        cameraIds: ['camera-b'],
        authzVersion: 42,
      }),
    );
    assert.equal(first.outcome, 'claimed');
    assert.equal(second.outcome, 'claimed');
    assert.equal(first.terminated, 1);
    assert.equal(second.terminated, 1);
    assert.equal(store.records.get(id(1))?.state, 'terminated');
    assert.equal(store.records.get(id(2))?.state, 'terminated');
  });

  it('records a permission expansion without disconnecting any camera', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    const result = await authority.applySecurityEvent(
      event('evt-camera-expansion', {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        sidHash: undefined,
        principalIdHash: `sha256:${hash('user-a')}`,
        authorizationChange: 'expansion',
        cameraIds: ['camera-b'],
        authzVersion: 2,
      }),
    );
    assert.equal(result.terminated, 0);
    assert.equal(store.records.get(id(1))?.state, 'active');
    assert.deepEqual(media.kicks, []);
  });

  it('uses the distributed kick lock to make concurrent duplicate delivery exact-once', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    const securityEvent = event('evt-race');
    const results = await Promise.allSettled([
      authority.applySecurityEvent(securityEvent),
      authority.applySecurityEvent(securityEvent),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
    assert.deepEqual(media.kicks, [id(1)]);
    assert.equal(store.records.get(id(1))?.state, 'terminated');
  });

  it('renews a human lease without disrupting MediaMTX and closes it explicitly', async () => {
    let now = NOW;
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, {
      now: () => now,
      humanLeaseTtlMs: 60_000,
    });
    authority.setSecurityEventStreamHealthy(true);
    await authority.register(registration(1));
    now += 30_000;
    const renewed = await authority.renew({
      tenantId: 'tenant-a',
      subjectHash: hash('user-a'),
      readerId: id(1),
    });
    assert.equal(renewed.leaseExpiresAt, NOW + 90_000);
    assert.equal(renewed.renewalCount, 1);
    assert.deepEqual(media.kicks, []);
    const closed = await authority.close({
      tenantId: 'tenant-a',
      subjectHash: hash('user-a'),
      readerId: id(1),
    });
    assert.equal(closed.state, 'terminated');
    assert.equal(store.records.get(id(1))?.terminationReason, 'client_closed');
  });

  it('frees only the ephemeral lease on close and permits the same principal to reconnect', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, {
      now: () => NOW,
      humanPerSubjectLimit: 1,
    });
    await authority.register(registration(1));
    await authority.close({
      tenantId: 'tenant-a',
      subjectHash: hash('user-a'),
      readerId: id(1),
    });
    const reconnected = await authority.register(
      registration(2, {
        grantJti: id(20_002),
      }),
    );
    assert.equal(reconnected.registered, true);
    assert.equal(store.records.get(id(1))?.state, 'terminated');
    assert.equal(store.records.get(id(2))?.state, 'active');
  });

  it('refuses lease renewal while the security event stream is unhealthy', async () => {
    const store = new MemoryStore();
    const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), { now: () => NOW });
    await authority.register(registration(1));
    await assert.rejects(
      authority.renew({
        tenantId: 'tenant-a',
        subjectHash: hash('user-a'),
        readerId: id(1),
      }),
      { status: 503, code: 'viewer_security_event_stream_unavailable' },
    );
    assert.equal(store.renewAttempts, 0);
  });

  it('retries one transient lease renewal with bounded injected jitter', async () => {
    const waits: number[] = [];
    const store = new MemoryStore();
    const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), {
      now: () => NOW,
      renewalRetryJitterMs: 100,
      random: () => 0.5,
      sleep: async (milliseconds) => {
        waits.push(milliseconds);
      },
    });
    authority.setSecurityEventStreamHealthy(true);
    await authority.register(registration(1));
    store.failRenewCount = 1;
    const renewed = await authority.renew({
      tenantId: 'tenant-a',
      subjectHash: hash('user-a'),
      readerId: id(1),
    });
    assert.equal(renewed.renewalCount, 1);
    assert.equal(store.renewAttempts, 2);
    assert.deepEqual(waits, [50]);
  });

  it('enforces the combined human subject quota across web and mobile surfaces', async () => {
    const store = new MemoryStore();
    const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), {
      now: () => NOW,
      humanPerSubjectLimit: 1,
      webPerSubjectLimit: 32,
      mobilePerSubjectLimit: 8,
    });
    await authority.register(registration(1, { clientSurface: 'web' }));
    await assert.rejects(
      authority.register(
        registration(2, {
          clientSurface: 'mobile',
          grantJti: id(20_002),
        }),
      ),
      { status: 429, code: 'subject_limit' },
    );
  });

  it('reserves HD_AI reader ownership for machine principals with a 60 minute lease', async () => {
    const authority = new ViewerReaderAuthority(new MemoryStore(), new MemoryMediaMtx(), {
      now: () => NOW,
    });
    await assert.rejects(
      authority.register(
        registration(1, {
          variant: 'hd_ai',
          path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
        }),
      ),
      { code: 'viewer_hd_ai_machine_only' },
    );
    const machine = await authority.register(
      registration(2, {
        principalType: 'client',
        clientSurface: 'machine',
        variant: 'hd_ai',
        path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
      }),
    );
    assert.equal(machine.leaseClass, 'machine');
    assert.equal(machine.leaseExpiresAt, NOW + 3_600_000);
  });

  for (const [surface, configuredLimit, enrollmentQuota] of [
    ['web', 1, undefined],
    ['web', 2, undefined],
    ['web', 4, undefined],
    ['mobile', 8, undefined],
    ['web', 16, undefined],
    ['machine', 25, 25],
    ['web', 32, undefined],
    ['machine', 50, 50],
  ] as const) {
    it(`enforces the ${configuredLimit} ${surface} reader quota`, async () => {
      const store = new MemoryStore();
      const options = {
        now: () => NOW,
        humanPerSubjectLimit: surface === 'machine' ? undefined : configuredLimit,
        webPerSubjectLimit: surface === 'web' ? configuredLimit : undefined,
        mobilePerSubjectLimit: surface === 'mobile' ? configuredLimit : undefined,
        machinePerSubjectLimit: surface === 'machine' ? configuredLimit : undefined,
      };
      const authority = new ViewerReaderAuthority(store, new MemoryMediaMtx(), options);
      for (let reader = 1; reader <= configuredLimit; reader += 1) {
        await authority.register(
          registration(reader, {
            principalType: surface === 'machine' ? 'client' : 'user',
            clientSurface: surface,
            ...(enrollmentQuota === undefined ? {} : { readerQuota: enrollmentQuota }),
          } as Partial<RegisterViewerSessionInput>),
        );
      }
      await assert.rejects(
        authority.register(
          registration(configuredLimit + 1, {
            principalType: surface === 'machine' ? 'client' : 'user',
            clientSurface: surface,
            ...(enrollmentQuota === undefined ? {} : { readerQuota: enrollmentQuota }),
          } as Partial<RegisterViewerSessionInput>),
        ),
        (error: Error & { status?: number }) => error.status === 429,
      );
    });
  }

  for (const surface of ['web', 'mobile'] as const) {
    it(`defaults ${surface} human capacity to the agreed 16 readers`, async () => {
      const authority = new ViewerReaderAuthority(new MemoryStore(), new MemoryMediaMtx(), {
        now: () => NOW,
      });
      for (let reader = 1; reader <= 16; reader += 1) {
        await authority.register(
          registration(reader, {
            clientSurface: surface,
            grantJti: id(10_000 + reader),
          }),
        );
      }
      await assert.rejects(
        authority.register(
          registration(17, {
            clientSurface: surface,
            grantJti: id(20_017),
          }),
        ),
        { status: 429 },
      );
    });
  }

  it('keeps 50 machine reader leases active through a virtual two-hour rolling renewal', async () => {
    let now = NOW;
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, {
      now: () => now,
      machinePerTenantLimit: 50,
      machinePerSubjectLimit: 50,
      recoveryLimit: 50,
    });
    authority.setSecurityEventStreamHealthy(true);

    for (let reader = 1; reader <= 50; reader += 1) {
      await authority.register(
        registration(reader, {
          principalType: 'client',
          clientSurface: 'machine',
          readerQuota: 50,
          variant: 'hd_ai',
          path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
        }),
      );
      media.sessions.set(id(reader), {
        id: id(reader),
        protocol: 'webrtc',
        path: 'tenants/tenant-a/agents/agent-a/camera-a/hd_ai',
      });
    }

    for (let renewal = 1; renewal <= 8; renewal += 1) {
      now += 900_001;
      const result = await authority.reconcile();
      assert.deepEqual(result, {
        discovered: 50,
        cleanedRegistry: 0,
        selected: 0,
        terminated: 0,
        renewed: 50,
      });
      assert.equal(
        [...store.records.values()].every(
          (record) =>
            record.state === 'active' &&
            record.renewalCount === renewal &&
            record.expiresAt === now + 3_600_000,
        ),
        true,
      );
      assert.deepEqual(media.kicks, []);
    }

    assert.equal(now - NOW > 2 * 60 * 60 * 1_000, true);
    assert.equal(store.renewAttempts, 400);
  });

  it('enforces expiry without a client DELETE', async () => {
    let now = NOW;
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, {
      now: () => now,
      humanLeaseTtlMs: 60_000,
    });
    await authority.register(registration(1, { expiresAt: NOW + 1_000 }));
    now = NOW + 60_001;
    assert.deepEqual(await authority.drainExpired(), { selected: 1, terminated: 1 });
    assert.equal(store.records.get(id(1))?.terminationReason, 'lease_expired');
  });

  it('leaves termination pending when control fails so another drain can retry', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(registration(1));
    media.fail = true;
    await assert.rejects(authority.applySecurityEvent(event('evt-fail')));
    assert.equal(store.records.get(id(1))?.state, 'termination_pending');
    assert.equal(store.locks.size, 0);
  });

  it('does not reconcile-renew a present session until the security stream is healthy', async () => {
    let now = NOW;
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, {
      now: () => now,
      humanLeaseTtlMs: 60_000,
    });
    await authority.register(registration(1));
    media.sessions.set(id(1), {
      id: id(1),
      protocol: 'webrtc',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    });
    const initialExpiry = store.records.get(id(1))?.expiresAt;
    now += 300_001;
    const unhealthy = await authority.reconcile();
    assert.equal(unhealthy.renewed, 0);
    assert.equal(store.records.get(id(1))?.expiresAt, initialExpiry);
    assert.equal(store.renewAttempts, 0);

    authority.setSecurityEventStreamHealthy(true);
    const healthy = await authority.reconcile();
    assert.equal(healthy.renewed, 1);
    assert.equal(store.records.get(id(1))?.expiresAt, now + 60_000);
    assert.equal(store.renewAttempts, 1);
  });

  it('confirms exact RTSP presence before cleaning a registry entry missed by a non-atomic catalogue snapshot', async () => {
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    const authority = new ViewerReaderAuthority(store, media, { now: () => NOW });
    await authority.register(
      registration(1, {
        protocol: 'rtsp',
        clientSurface: 'machine',
        principalType: 'client',
      }),
    );
    media.sessions.set(id(1), {
      id: id(1),
      protocol: 'rtsp',
      path: 'tenants/tenant-a/agents/agent-a/camera-a/sd',
    });
    media.listOmissions.add(id(1));

    const result = await authority.reconcile();

    assert.deepEqual(result, {
      discovered: 1,
      cleanedRegistry: 0,
      selected: 0,
      terminated: 0,
      renewed: 0,
    });
    assert.equal(store.records.get(id(1))?.state, 'active');
  });

  it('reconciles untracked exact UUIDs only after creation grace', async () => {
    let now = NOW;
    const store = new MemoryStore();
    const media = new MemoryMediaMtx();
    media.sessions.set(id(99), { id: id(99) });
    const authority = new ViewerReaderAuthority(store, media, {
      now: () => now,
      recoveryGraceMs: 60_000,
      rolloutObservationMs: 0,
      unknownRequiredPasses: 2,
    });
    assert.equal((await authority.reconcile()).terminated, 0);
    now += 60_001;
    assert.equal((await authority.reconcile()).terminated, 1);
    assert.deepEqual(media.kicks, [id(99)]);
  });
});

function owned(code: string) {
  return Object.assign(new Error(code), { status: code.includes('limit') ? 429 : 409, code });
}
