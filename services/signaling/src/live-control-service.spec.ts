import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LiveControlError, LiveControlService } from './live-control-service.ts';
import type {
  LiveControlLease,
  LiveControlStore,
  LiveLeaseKind,
  TranscoderTargetClaim,
} from './live-control-types.ts';

class MemoryStore implements LiveControlStore {
  leases = new Map<string, LiveControlLease>();
  idempotency = new Map<string, string>();
  cameras = new Map<string, Map<string, number>>();
  reservations = new Set<string>();
  claimSawMissingCandidate = false;
  transcoderClaims = new Map<string, TranscoderTargetClaim>();
  transcoderFences = new Map<string, number>();

  async getLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    return this.leases.get(`${kind}:${tenantId}:${leaseId}`) || null;
  }
  async setLease(lease: LiveControlLease) {
    this.leases.set(`${lease.kind}:${lease.tenantId}:${lease.leaseId}`, lease);
  }
  async refreshViewerLease(lease: LiveControlLease) {
    const current = await this.getLease('sd_viewer', lease.tenantId, lease.leaseId);
    const winner = await this.getIdempotentLeaseId('sd_viewer', lease.tenantId, lease.ownerSubject, lease.idempotencyKey);
    if (!current || winner !== lease.leaseId) return false;
    await this.setLease(lease);
    await this.addCameraLease(lease);
    return true;
  }
  async deleteLease(kind: LiveLeaseKind, tenantId: string, leaseId: string) {
    this.leases.delete(`${kind}:${tenantId}:${leaseId}`);
  }
  async getIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
  ) {
    return this.idempotency.get(`${kind}:${tenantId}:${ownerSubject}:${key}`) || null;
  }
  async claimIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    const storeKey = `${kind}:${tenantId}:${ownerSubject}:${key}`;
    if (!this.leases.has(`${kind}:${tenantId}:${leaseId}`)) {
      this.claimSawMissingCandidate = true;
    }
    const existing = this.idempotency.get(storeKey);
    if (
      existing &&
      (this.leases.has(`${kind}:${tenantId}:${existing}`) || this.reservations.has(storeKey))
    ) {
      return existing;
    }
    this.idempotency.set(storeKey, leaseId);
    this.reservations.add(storeKey);
    return leaseId;
  }
  async setIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    this.idempotency.set(`${kind}:${tenantId}:${ownerSubject}:${key}`, leaseId);
  }
  async addCameraLease(lease: LiveControlLease) {
    const key = `${lease.kind}:${lease.tenantId}:${lease.agentId}:${lease.cameraId}`;
    const camera = this.cameras.get(key) || new Map<string, number>();
    camera.set(lease.leaseId, lease.expiresAt);
    this.cameras.set(key, camera);
  }
  async removeCameraLease(lease: LiveControlLease) {
    this.cameras
      .get(`${lease.kind}:${lease.tenantId}:${lease.agentId}:${lease.cameraId}`)
      ?.delete(lease.leaseId);
  }
  async pruneCameraLeases(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    const camera = this.cameras.get(`${kind}:${tenantId}:${agentId}:${cameraId}`);
    for (const [id, expiry] of camera || []) {
      if (expiry <= nowMs) camera?.delete(id);
    }
  }
  async claimTranscoderTarget(
    targetPath: string,
    ownerId: string,
    candidateClaimId: string,
    ttlMs: number,
    nowMs: number,
  ) {
    const existing = this.transcoderClaims.get(targetPath);
    if (existing && existing.expiresAt > nowMs) {
      if (existing.ownerId !== ownerId || existing.claimId !== candidateClaimId) return null;
      const renewed = { ...existing, expiresAt: nowMs + ttlMs, acquired: false };
      this.transcoderClaims.set(targetPath, renewed);
      return renewed;
    }
    const fence = (this.transcoderFences.get(targetPath) ?? 0) + 1;
    this.transcoderFences.set(targetPath, fence);
    const claim = {
      targetPath,
      ownerId,
      claimId: candidateClaimId,
      fence,
      expiresAt: nowMs + ttlMs,
      acquired: true,
    };
    this.transcoderClaims.set(targetPath, claim);
    return claim;
  }
  async getTranscoderTargetClaim(targetPath: string) {
    return this.transcoderClaims.get(targetPath) ?? null;
  }
  async releaseTranscoderTarget(targetPath: string, ownerId: string, claimId: string) {
    const claim = this.transcoderClaims.get(targetPath);
    if (!claim || claim.ownerId !== ownerId || claim.claimId !== claimId) return false;
    this.transcoderClaims.delete(targetPath);
    return true;
  }
  async listCameraLeaseIds(
    kind: LiveLeaseKind,
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    return [...(this.cameras.get(`${kind}:${tenantId}:${agentId}:${cameraId}`) || [])]
      .filter(([, expiry]) => expiry > nowMs)
      .map(([id]) => id);
  }
}

class StaleWinnerStore extends MemoryStore {
  private firstClaim = true;

  override async claimIdempotentLeaseId(
    kind: LiveLeaseKind,
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    if (this.firstClaim) {
      this.firstClaim = false;
      return 'dead-winner';
    }
    return await super.claimIdempotentLeaseId(kind, tenantId, ownerSubject, key, leaseId);
  }
}

const identity = {
  tenantId: 'tenant-a',
  ownerSubject: 'viewer-a',
  principalType: 'user' as const,
};

describe('signaling live-control authority', () => {
  it('makes HD create retries idempotent and publishes connector demand once', async () => {
    const store = new MemoryStore();
    const published: unknown[] = [];
    const service = new LiveControlService(
      store,
      async (message) => {
        published.push(message);
      },
      () => 1_000,
    );
    const input = {
      agentId: 'agent-a',
      cameraId: 'cam-a',
      idempotencyKey: 'retry-1',
      ttlSec: 120,
    };

    const first = await service.createHd(input, identity);
    const retry = await service.createHd(input, identity);

    assert.equal(retry.leaseId, first.leaseId);
    assert.equal(retry.activeLeaseCount, 1);
    assert.equal(published.length, 1);
  });

  it('keeps concurrent HD creates idempotent and publishes once', async () => {
    const store = new MemoryStore();
    const published: unknown[] = [];
    const service = new LiveControlService(
      store,
      async (message) => published.push(message),
      () => 1_000,
    );
    const input = {
      agentId: 'agent-a',
      cameraId: 'cam-a',
      idempotencyKey: 'concurrent-retry',
    };

    const [first, second] = await Promise.all([
      service.createHd(input, identity),
      service.createHd(input, identity),
    ]);

    assert.equal(second.leaseId, first.leaseId);
    assert.equal(store.leases.size, 1);
    assert.equal(published.length, 1);
    assert.equal(store.claimSawMissingCandidate, false);
  });

  it('reclaims a dead in-flight HD winner within the startup budget', async () => {
    const store = new StaleWinnerStore();
    const published: unknown[] = [];
    const service = new LiveControlService(
      store,
      async (message) => published.push(message),
      () => 1_000,
    );

    const lease = await service.createHd(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'dead-winner-retry' },
      identity,
    );

    assert.match(lease.leaseId, /^vhd_[0-9a-f]+$/);
    assert.equal(store.leases.size, 1);
    assert.equal(published.length, 1);
  });

  it('enforces owner subject and does not reveal cross-tenant leases', async () => {
    const service = new LiveControlService(
      new MemoryStore(),
      async () => undefined,
      () => 1_000,
    );
    const lease = await service.createHd({ agentId: 'agent-a', cameraId: 'cam-a' }, identity);

    await assert.rejects(
      () => service.renewHd(lease.leaseId, {}, { ...identity, ownerSubject: 'viewer-b' }),
      (error: unknown) =>
        error instanceof LiveControlError && error.code === 'lease_owner_mismatch',
    );
    const crossTenant = await service.leaseContext('hd', 'tenant-b', lease.leaseId, 'viewer-a');
    assert.equal(crossTenant.state, 'missing');
  });

  it('keeps connector demand until the last HD lease is released', async () => {
    const published: Array<{ payload: { hd_forward: boolean } }> = [];
    const service = new LiveControlService(
      new MemoryStore(),
      async (message) => published.push(message),
      () => 1_000,
    );
    const first = await service.createHd(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'one' },
      identity,
    );
    const second = await service.createHd(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'two' },
      identity,
    );
    const releasedFirst = await service.releaseHd(first.leaseId, {}, identity);
    const releasedSecond = await service.releaseHd(second.leaseId, {}, identity);

    assert.equal(releasedFirst.connectorDesired, true);
    assert.equal(releasedFirst.controlSent, false);
    assert.equal(releasedSecond.connectorDesired, false);
    assert.equal(releasedSecond.controlSent, true);
    assert.equal(published.at(-1)?.payload.hd_forward, false);
  });

  it('grants only one transcoder owner and preserves its fencing token on renewal', async () => {
    let now = 1_000;
    const service = new LiveControlService(
      new MemoryStore(),
      async () => undefined,
      () => now,
    );
    const targetPath = 'tenants/tenant-a/agents/agent-a/cam-a/sd_h264';

    const first = await service.claimTranscoderTargets({
      ownerId: 'worker-a',
      targetPaths: [targetPath],
      previousClaims: [],
      ttlMs: 15_000,
      totalLimit: 2,
      sdH264Limit: 2,
    });
    const competing = await service.claimTranscoderTargets({
      ownerId: 'worker-b',
      targetPaths: [targetPath],
      previousClaims: [],
      ttlMs: 15_000,
      totalLimit: 2,
      sdH264Limit: 2,
    });
    const renewed = await service.claimTranscoderTargets({
      ownerId: 'worker-a',
      targetPaths: [targetPath],
      previousClaims: first.claims,
      ttlMs: 15_000,
      totalLimit: 2,
      sdH264Limit: 2,
    });

    assert.equal(first.claims.length, 1);
    assert.equal(first.claims[0]?.fence, 1);
    assert.equal(competing.claims.length, 0);
    assert.equal(renewed.claims[0]?.claimId, first.claims[0]?.claimId);
    assert.equal(renewed.claims[0]?.fence, first.claims[0]?.fence);
    assert.equal(renewed.claims[0]?.acquired, false);

    now = 17_000;
    const takeover = await service.claimTranscoderTargets({
      ownerId: 'worker-b',
      targetPaths: [targetPath],
      previousClaims: [],
      ttlMs: 15_000,
      totalLimit: 2,
      sdH264Limit: 2,
    });
    assert.equal(takeover.claims[0]?.fence, 2);
    await assert.rejects(
      () =>
        service.assertTranscoderTargetClaim({
          targetPath,
          ownerId: 'worker-a',
          claimId: first.claims[0]?.claimId,
          fence: first.claims[0]?.fence,
        }),
      (error: unknown) =>
        error instanceof LiveControlError && error.code === 'transcoder_claim_stale',
    );
  });

  it('releases previous claims when the scheduler reports no demanded paths', async () => {
    const store = new MemoryStore();
    const service = new LiveControlService(
      store,
      async () => undefined,
      () => 1_000,
    );
    const targetPath = 'tenants/tenant-a/agents/agent-a/cam-a/hd_hevc';
    const first = await service.claimTranscoderTargets({
      ownerId: 'worker-a',
      targetPaths: [targetPath],
      previousClaims: [],
      ttlMs: 15_000,
      totalLimit: 1,
      sdH264Limit: 1,
    });

    const released = await service.claimTranscoderTargets({
      ownerId: 'worker-a',
      targetPaths: [],
      previousClaims: first.claims,
      ttlMs: 15_000,
      totalLimit: 1,
      sdH264Limit: 1,
    });

    assert.deepEqual(released.claims, []);
    assert.equal(await store.getTranscoderTargetClaim(targetPath), null);
  });

  it('prunes expired SD demand and keeps retry create idempotent', async () => {
    let now = 1_000;
    const service = new LiveControlService(
      new MemoryStore(),
      async () => undefined,
      () => now,
    );
    const input = {
      agentId: 'agent-a',
      cameraId: 'cam-a',
      idempotencyKey: 'sd-retry',
      ttlSec: 2,
    };
    const first = await service.createSd(input, identity);
    const retry = await service.createSd(input, identity);
    assert.equal(retry.leaseId, first.leaseId);
    assert.deepEqual(
      await service.demandSourcePaths('sd_h264', [
        {
          tenantId: 'tenant-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          sourcePath: 'tenants/tenant-a/agents/agent-a/cam-a/sd',
        },
      ]),
      ['tenants/tenant-a/agents/agent-a/cam-a/sd'],
    );

    now = 4_000;
    assert.deepEqual(
      await service.demandSourcePaths('sd_h264', [
        {
          tenantId: 'tenant-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          sourcePath: 'tenants/tenant-a/agents/agent-a/cam-a/sd',
        },
      ]),
      [],
    );
  });
});

describe('general SD viewer leases', () => {
  it('uses a separate namespace, 30 second expiry, 10 second renew and no transcoder demand', async () => {
    const store = new MemoryStore();
    let now = 1000;
    const service = new LiveControlService(
      store,
      async () => {
        throw new Error('no HD publish');
      },
      () => now,
      { sdEnabled: false },
    );
    const lease = await service.createSd(
      { agentId: 'agent-a', cameraId: 'cam-a', ttlSec: 600 },
      identity,
      'sd_viewer',
    );
    assert.equal(Date.parse(lease.expiresAt), 31_000);
    assert.equal(lease.renewAfterMs, 10_000);
    assert.equal(await store.getLease('sd_h264', identity.tenantId, lease.leaseId), null);
    assert.ok(await store.getLease('sd_viewer', identity.tenantId, lease.leaseId));
    assert.deepEqual(
      await service.demandSourcePaths('sd_h264', [
        {
          ...identity,
          agentId: 'agent-a',
          cameraId: 'cam-a',
          sourcePath: 'tenants/tenant-a/agents/agent-a/cam-a/sd',
        },
      ]),
      [],
    );
    now = 11_000;
    assert.equal(
      Date.parse((await service.renewSd(lease.leaseId, {}, identity, 'sd_viewer')).expiresAt),
      41_000,
    );
    await assert.rejects(
      service.renewSd(lease.leaseId, {}, { ...identity, ownerSubject: 'other' }, 'sd_viewer'),
    );
    await service.releaseSd(lease.leaseId, {}, identity, 'sd_viewer');
    assert.equal(await store.getLease('sd_viewer', identity.tenantId, lease.leaseId), null);
  });
  it('refuses machine demand and expires a crashed viewer', async () => {
    const store = new MemoryStore();
    let now = 1000;
    const service = new LiveControlService(
      store,
      async () => {},
      () => now,
    );
    await assert.rejects(
      service.createSd(
        { agentId: 'agent-a', cameraId: 'cam-a' },
        { ...identity, principalType: 'client' },
        'sd_viewer',
      ),
    );
    const lease = await service.createSd(
      { agentId: 'agent-a', cameraId: 'cam-a' },
      identity,
      'sd_viewer',
    );
    now = 31_001;
    assert.equal(
      (await service.renewSd(lease.leaseId, {}, identity, 'sd_viewer')).state,
      'missing',
    );
  });
});
