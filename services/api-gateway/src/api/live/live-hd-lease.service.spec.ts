import {
  BadGatewayException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { LiveHdLeaseService } from './live-hd-lease.service';
import type {
  LiveHdLease,
  LiveHdLeaseCreateInput,
  LiveHdLeaseStore,
} from './live-hd-lease.types';

function baseUser(input?: Partial<RequestUser>): RequestUser {
  return {
    sub: input?.sub ?? 'real-user',
    principalType: input?.principalType ?? 'user',
    tenantId: input?.tenantId ?? 'demo',
    roles: input?.roles ?? ['viewer'],
    permissions: input?.permissions ?? ['camera.streams.read'],
    principalIds: input?.principalIds,
    email: input?.email,
    sid: input?.sid,
    jti: input?.jti,
    raw: input?.raw ?? {},
  };
}

function cameraKey(tenantId: string, agentId: string, cameraId: string) {
  return `${tenantId}:${agentId}:${cameraId}`;
}

function leaseKey(tenantId: string, leaseId: string) {
  return `${tenantId}:${leaseId}`;
}

function idempotencyKey(tenantId: string, ownerSubject: string, key: string) {
  return `${tenantId}:${ownerSubject}:${key}`;
}

class MemoryLiveHdLeaseStore implements LiveHdLeaseStore {
  readonly leases = new Map<string, LiveHdLease>();
  private readonly cameraLeases = new Map<string, Map<string, number>>();
  private readonly idempotency = new Map<string, string>();

  async getLease(tenantId: string, leaseId: string) {
    return this.leases.get(leaseKey(tenantId, leaseId)) ?? null;
  }

  async setLease(lease: LiveHdLease) {
    this.leases.set(leaseKey(lease.tenantId, lease.leaseId), lease);
  }

  async deleteLease(tenantId: string, leaseId: string) {
    this.leases.delete(leaseKey(tenantId, leaseId));
  }

  async getIdempotentLeaseId(
    tenantId: string,
    ownerSubject: string,
    key: string,
  ) {
    return (
      this.idempotency.get(idempotencyKey(tenantId, ownerSubject, key)) ?? null
    );
  }

  async setIdempotentLeaseId(
    tenantId: string,
    ownerSubject: string,
    key: string,
    leaseId: string,
  ) {
    this.idempotency.set(idempotencyKey(tenantId, ownerSubject, key), leaseId);
  }

  async addCameraLease(lease: LiveHdLease) {
    const key = cameraKey(lease.tenantId, lease.agentId, lease.cameraId);
    const leases = this.cameraLeases.get(key) ?? new Map<string, number>();
    leases.set(lease.leaseId, lease.expiresAt);
    this.cameraLeases.set(key, leases);
  }

  async removeCameraLease(
    tenantId: string,
    agentId: string,
    cameraId: string,
    leaseId: string,
  ) {
    this.cameraLeases
      .get(cameraKey(tenantId, agentId, cameraId))
      ?.delete(leaseId);
  }

  async pruneCameraLeases(
    tenantId: string,
    agentId: string,
    cameraId: string,
    nowMs: number,
  ) {
    const leases = this.cameraLeases.get(
      cameraKey(tenantId, agentId, cameraId),
    );
    if (!leases) return;
    for (const [leaseId, expiresAt] of leases.entries()) {
      if (expiresAt <= nowMs) {
        leases.delete(leaseId);
        this.leases.delete(leaseKey(tenantId, leaseId));
      }
    }
  }

  async listCameraLeaseIds(
    tenantId: string,
    agentId: string,
    cameraId: string,
  ) {
    return Array.from(
      this.cameraLeases.get(cameraKey(tenantId, agentId, cameraId))?.keys() ??
        [],
    );
  }
}

class FailingLiveHdLeaseStore extends MemoryLiveHdLeaseStore {
  override async getIdempotentLeaseId(): Promise<string | null> {
    throw new Error('redis unavailable');
  }
}

function createHarness() {
  let now = Date.parse('2026-05-03T12:00:00.000Z');
  const store = new MemoryLiveHdLeaseStore();
  const liveService = {
    authorizeStreamAccess: jest.fn().mockResolvedValue({}),
    requestHdForward: jest
      .fn()
      .mockResolvedValue({ ok: true, topic: 'agents/a/c/control' }),
  };
  const service = new LiveHdLeaseService(
    liveService as never,
    store,
    () => now,
  );
  const advance = (ms: number) => {
    now += ms;
  };
  return { service, store, liveService, advance };
}

function createInput(
  input?: Partial<LiveHdLeaseCreateInput>,
): LiveHdLeaseCreateInput {
  return {
    agentId: input?.agentId ?? 'agent-1',
    cameraId: input?.cameraId ?? 'camera-1',
    ttlSec: input?.ttlSec ?? 120,
    surfaceId: input?.surfaceId ?? 'card:camera-1',
    tabId: input?.tabId ?? 'tab-1',
    idempotencyKey: input?.idempotencyKey ?? 'tab-1:card:camera-1:hd',
    purpose: input?.purpose ?? 'active_playback',
    targetWarmLevel: input?.targetWarmLevel ?? 'hevc',
    reason: input?.reason ?? 'user_selected_hd',
  };
}

describe('LiveHdLeaseService lease aggregation', () => {
  it('sends hdForward=true exactly once for the first active lease', async () => {
    const { service, liveService } = createHarness();

    const result = await service.createLease(createInput(), 'demo', baseUser());

    expect(result.leaseId).toMatch(/^vhd_/);
    expect(result.activeLeaseCount).toBe(1);
    expect(result.connectorDesired).toBe(true);
    expect(result.controlSent).toBe(true);
    expect(liveService.requestHdForward).toHaveBeenCalledTimes(1);
    expect(liveService.requestHdForward).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        cameraId: 'camera-1',
        hdForward: true,
        ttlSec: 120,
        reason: 'user_selected_hd',
      }),
      'demo',
    );
  });

  it('checks per-camera authorization before creating a lease', async () => {
    const { service, liveService } = createHarness();

    await service.createLease(createInput(), 'demo', baseUser(), '203.0.113.5');

    expect(liveService.authorizeStreamAccess).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ sub: 'real-user' }),
      '203.0.113.5',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
  });

  it('checks per-camera authorization before returning HD status', async () => {
    const { service, liveService } = createHarness();

    await service.status(
      'demo',
      'agent-1',
      'camera-1',
      baseUser(),
      '203.0.113.5',
    );

    expect(liveService.authorizeStreamAccess).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ sub: 'real-user' }),
      '203.0.113.5',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
  });

  it('does not send a duplicate toggle for a second lease on the same camera', async () => {
    const { service, liveService } = createHarness();

    await service.createLease(
      createInput({ idempotencyKey: 'tab-1:card:camera-1:hd' }),
      'demo',
      baseUser(),
    );
    await service.createLease(
      createInput({
        surfaceId: 'fullscreen:camera-1',
        tabId: 'tab-1',
        idempotencyKey: 'tab-1:fullscreen:camera-1:hd',
        purpose: 'warm_fullscreen',
      }),
      'demo',
      baseUser(),
    );

    expect(liveService.requestHdForward).toHaveBeenCalledTimes(1);
    expect(liveService.requestHdForward).toHaveBeenCalledWith(
      expect.objectContaining({ hdForward: true }),
      'demo',
    );
  });

  it('refreshes connector TTL when a later overlapping lease outlives the current connector window', async () => {
    const { service, liveService, advance } = createHarness();

    await service.createLease(createInput({ ttlSec: 120 }), 'demo', baseUser());
    advance(115_000);
    await service.createLease(
      createInput({
        surfaceId: 'fullscreen:camera-1',
        idempotencyKey: 'tab-1:fullscreen:camera-1:hd',
        ttlSec: 120,
      }),
      'demo',
      baseUser(),
    );

    const trueCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === true,
    );
    const falseCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === false,
    );
    expect(trueCalls).toHaveLength(2);
    expect(falseCalls).toHaveLength(0);
    expect(trueCalls[1][0]).toMatchObject({
      hdForward: true,
      ttlSec: 120,
      activeLeaseCount: 2,
      targetWarmLevel: 'hevc',
    });
  });

  it('does not shorten connector TTL when a later lease expires before an existing longer lease', async () => {
    const { service, liveService, advance } = createHarness();

    await service.createLease(createInput({ ttlSec: 120 }), 'demo', baseUser());
    advance(100_000);
    await service.createLease(
      createInput({
        surfaceId: 'fullscreen:camera-1',
        idempotencyKey: 'tab-1:fullscreen:camera-1:hd',
        ttlSec: 300,
      }),
      'demo',
      baseUser(),
    );
    advance(10_000);
    await service.createLease(
      createInput({
        surfaceId: 'inspector:camera-1',
        idempotencyKey: 'tab-1:inspector:camera-1:hd',
        ttlSec: 30,
      }),
      'demo',
      baseUser(),
    );

    const trueCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === true,
    );
    expect(trueCalls).toHaveLength(2);
    expect(trueCalls[1][0]).toMatchObject({
      hdForward: true,
      ttlSec: 300,
      activeLeaseCount: 2,
    });
  });

  it('refreshes connector warm level when an HEVC lease upgrades a source warm lease', async () => {
    const { service, liveService } = createHarness();

    await service.createLease(
      createInput({
        purpose: 'warm_visible',
        targetWarmLevel: 'source',
        idempotencyKey: 'tab-1:warm-source:camera-1',
      }),
      'demo',
      baseUser(),
    );
    await service.createLease(
      createInput({
        purpose: 'active_playback',
        targetWarmLevel: 'hevc',
        idempotencyKey: 'tab-1:active-hevc:camera-1',
      }),
      'demo',
      baseUser(),
    );

    const trueCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === true,
    );
    expect(trueCalls).toHaveLength(2);
    expect(trueCalls[0][0]).toMatchObject({ targetWarmLevel: 'source' });
    expect(trueCalls[1][0]).toMatchObject({
      activeLeaseCount: 1,
      warmLeaseCount: 1,
      targetWarmLevel: 'hevc',
    });
  });

  it('does not send hdForward=false when releasing one of two active leases', async () => {
    const { service, liveService } = createHarness();
    const first = await service.createLease(
      createInput({ idempotencyKey: 'tab-1:card:camera-1:hd' }),
      'demo',
      baseUser(),
    );
    await service.createLease(
      createInput({
        surfaceId: 'fullscreen:camera-1',
        idempotencyKey: 'tab-1:fullscreen:camera-1:hd',
      }),
      'demo',
      baseUser(),
    );

    const result = await service.releaseLease(
      first.leaseId,
      { reason: 'user_selected_sd' },
      'demo',
      baseUser(),
    );

    expect(result.activeLeaseCount).toBe(1);
    expect(result.controlSent).toBe(false);
    expect(liveService.requestHdForward).toHaveBeenCalledTimes(1);
    expect(liveService.requestHdForward).not.toHaveBeenCalledWith(
      expect.objectContaining({ hdForward: false }),
      expect.any(String),
    );
  });

  it('rejects renewing an HD lease after access to the stored camera is revoked', async () => {
    const { service, store, liveService } = createHarness();
    const lease = await service.createLease(
      createInput({ ttlSec: 60 }),
      'demo',
      baseUser(),
    );
    liveService.requestHdForward.mockClear();
    liveService.authorizeStreamAccess.mockReset();
    liveService.authorizeStreamAccess.mockRejectedValueOnce(
      new ForbiddenException('camera stream access denied'),
    );

    await expect(
      service.renewLease(
        lease.leaseId,
        { ttlSec: 120 },
        'demo',
        baseUser(),
        '203.0.113.10',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(liveService.authorizeStreamAccess).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ sub: 'real-user' }),
      '203.0.113.10',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
    expect(await store.getLease('demo', lease.leaseId)).toMatchObject({
      expiresAt: Date.parse(lease.expiresAt),
    });
    expect(liveService.requestHdForward).not.toHaveBeenCalled();
  });

  it('rejects releasing an HD lease after access to the stored camera is revoked', async () => {
    const { service, store, liveService } = createHarness();
    const lease = await service.createLease(createInput(), 'demo', baseUser());
    liveService.requestHdForward.mockClear();
    liveService.authorizeStreamAccess.mockReset();
    liveService.authorizeStreamAccess.mockRejectedValueOnce(
      new ForbiddenException('camera stream access denied'),
    );

    await expect(
      service.releaseLease(
        lease.leaseId,
        { reason: 'route_changed' },
        'demo',
        baseUser(),
        '203.0.113.11',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(liveService.authorizeStreamAccess).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ sub: 'real-user' }),
      '203.0.113.11',
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
    expect(await store.getLease('demo', lease.leaseId)).not.toBeNull();
    expect(liveService.requestHdForward).not.toHaveBeenCalled();
  });

  it('does not report stored-camera reauthorization failures as lease-store outages', async () => {
    const { service, liveService } = createHarness();
    const lease = await service.createLease(createInput(), 'demo', baseUser());
    const authError = new Error('topology permission resolver unavailable');
    liveService.authorizeStreamAccess.mockReset();
    liveService.authorizeStreamAccess.mockRejectedValueOnce(authError);

    await expect(
      service.renewLease(lease.leaseId, {}, 'demo', baseUser()),
    ).rejects.toBe(authError);
  });

  it('sends hdForward=false exactly once when the last lease is released', async () => {
    const { service, liveService } = createHarness();
    const first = await service.createLease(
      createInput({ idempotencyKey: 'tab-1:card:camera-1:hd' }),
      'demo',
      baseUser(),
    );
    const second = await service.createLease(
      createInput({
        surfaceId: 'fullscreen:camera-1',
        idempotencyKey: 'tab-1:fullscreen:camera-1:hd',
      }),
      'demo',
      baseUser(),
    );

    await service.releaseLease(
      first.leaseId,
      { reason: 'user_selected_sd' },
      'demo',
      baseUser(),
    );
    const result = await service.releaseLease(
      second.leaseId,
      { reason: 'fullscreen_closed' },
      'demo',
      baseUser(),
    );

    expect(result.activeLeaseCount).toBe(0);
    const falseCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === false,
    );
    expect(falseCalls).toHaveLength(1);
    expect(falseCalls[0][0]).toMatchObject({
      agentId: 'agent-1',
      cameraId: 'camera-1',
      hdForward: false,
      ttlSec: 0,
      reason: 'fullscreen_closed',
    });
  });

  it('preserves playback_failed when HD playback cannot start', async () => {
    const { service, liveService } = createHarness();
    const lease = await service.createLease(
      createInput({ idempotencyKey: 'tab-1:card:camera-1:hd' }),
      'demo',
      baseUser(),
    );

    const result = await service.releaseLease(
      lease.leaseId,
      { reason: 'playback_failed' },
      'demo',
      baseUser(),
    );

    expect(result.activeLeaseCount).toBe(0);
    const falseCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === false,
    );
    expect(falseCalls).toHaveLength(1);
    expect(falseCalls[0][0]).toMatchObject({
      hdForward: false,
      reason: 'playback_failed',
    });
  });

  it('treats an unknown stale release as no-op and does not send false', async () => {
    const { service, liveService } = createHarness();

    const result = await service.releaseLease(
      'vhd_missing',
      { reason: 'route_changed' },
      'demo',
      baseUser(),
    );

    expect(result.state).toBe('missing');
    expect(result.controlSent).toBe(false);
    expect(liveService.requestHdForward).not.toHaveBeenCalled();
  });

  it('cleans expired leases before deciding whether connector control is needed', async () => {
    const { service, liveService, advance } = createHarness();

    await service.createLease(createInput({ ttlSec: 1 }), 'demo', baseUser());
    advance(2_000);

    const status = await service.status(
      'demo',
      'agent-1',
      'camera-1',
      baseUser(),
    );
    expect(status.viewerHd.activeLeaseCount).toBe(0);
    expect(status.viewerHd.connectorDesired).toBe(false);

    await service.createLease(
      createInput({
        surfaceId: 'card:camera-1:again',
        idempotencyKey: 'tab-1:again:camera-1:hd',
      }),
      'demo',
      baseUser(),
    );

    const trueCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === true,
    );
    expect(trueCalls).toHaveLength(2);
  });

  it('reports transcoder demand only for cameras with active HEVC viewer leases', async () => {
    const { service } = createHarness();

    await service.createLease(
      createInput({
        agentId: 'agent-1',
        cameraId: 'camera-1',
        targetWarmLevel: 'hevc',
      }),
      'demo',
      baseUser(),
    );
    await service.createLease(
      createInput({
        agentId: 'agent-1',
        cameraId: 'camera-2',
        targetWarmLevel: 'source',
        idempotencyKey: 'tab-1:warm-source:camera-2',
      }),
      'demo',
      baseUser(),
    );

    const demand = await service.transcoderDemandSourcePaths([
      {
        tenantId: 'demo',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        sourcePath: '/tenants/demo/agents/agent-1/camera-1/hd_source',
      },
      {
        tenantId: 'demo',
        agentId: 'agent-1',
        cameraId: 'camera-2',
        sourcePath: 'tenants/demo/agents/agent-1/camera-2/hd_source',
      },
      {
        tenantId: 'demo',
        agentId: 'agent-1',
        cameraId: 'camera-3',
        sourcePath: 'tenants/demo/agents/agent-1/camera-3/hd_source',
      },
    ]);

    expect(Array.from(demand)).toEqual([
      'tenants/demo/agents/agent-1/camera-1/hd_source',
    ]);
  });

  it('does not let a demanded camera authorize a different HD source path', async () => {
    const { service } = createHarness();

    await service.createLease(
      createInput({
        agentId: 'agent-1',
        cameraId: 'camera-1',
        targetWarmLevel: 'hevc',
      }),
      'demo',
      baseUser(),
    );

    const demand = await service.transcoderDemandSourcePaths([
      {
        tenantId: 'demo',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        sourcePath: 'tenants/demo/agents/agent-1/camera-2/hd_source',
      },
    ]);

    expect(demand.size).toBe(0);
  });

  it('does not report expired viewer-HD leases as transcoder demand', async () => {
    const { service, advance } = createHarness();

    await service.createLease(createInput({ ttlSec: 1 }), 'demo', baseUser());
    advance(2_000);

    const demand = await service.transcoderDemandSourcePaths([
      {
        tenantId: 'demo',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        sourcePath: 'tenants/demo/agents/agent-1/camera-1/hd_source',
      },
    ]);

    expect(demand.size).toBe(0);
  });

  it('returns the same lease for an idempotency key and renews expiry', async () => {
    const { service, liveService, advance } = createHarness();
    const first = await service.createLease(
      createInput({ ttlSec: 60 }),
      'demo',
      baseUser(),
    );
    advance(10_000);

    const second = await service.createLease(
      createInput({ ttlSec: 120 }),
      'demo',
      baseUser(),
    );

    expect(second.leaseId).toBe(first.leaseId);
    expect(Date.parse(second.expiresAt)).toBeGreaterThan(
      Date.parse(first.expiresAt),
    );
    expect(liveService.requestHdForward).toHaveBeenCalledTimes(2);
    expect(liveService.requestHdForward).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hdForward: true,
        ttlSec: 120,
      }),
      'demo',
    );
  });

  it('creates a synthetic legacy lease for legacy hdForward=true', async () => {
    const { service, store, liveService } = createHarness();

    const result = await service.legacyHdControl(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        hdForward: true,
        ttlSec: 120,
        reason: 'viewer_live',
      },
      'demo',
      baseUser(),
    );

    expect(result.leaseId).toMatch(/^vhd_/);
    expect(result.activeLeaseCount).toBe(1);
    expect(Array.from(store.leases.values())[0]).toMatchObject({
      purpose: 'legacy',
      idempotencyKey: 'legacy:real-user:agent-1:camera-1',
      ownerSubject: 'real-user',
    });
    expect(liveService.requestHdForward).toHaveBeenCalledWith(
      expect.objectContaining({ hdForward: true, reason: 'viewer_live' }),
      'demo',
    );
  });

  it('legacy hdForward=false releases only the synthetic legacy lease', async () => {
    const { service, liveService } = createHarness();
    const user = baseUser();

    await service.legacyHdControl(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        hdForward: true,
        ttlSec: 120,
      },
      'demo',
      user,
    );
    const result = await service.legacyHdControl(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        hdForward: false,
        reason: 'viewer_live',
      },
      'demo',
      user,
    );

    expect(result.activeLeaseCount).toBe(0);
    const falseCalls = liveService.requestHdForward.mock.calls.filter(
      ([body]) => body.hdForward === false,
    );
    expect(falseCalls).toHaveLength(1);
  });

  it('does not report legacy release reauthorization failures as lease-store outages', async () => {
    const { service, liveService } = createHarness();
    const user = baseUser();
    await service.legacyHdControl(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        hdForward: true,
        ttlSec: 120,
      },
      'demo',
      user,
    );
    const authError = new Error('topology permission resolver unavailable');
    liveService.authorizeStreamAccess.mockReset();
    liveService.authorizeStreamAccess.mockRejectedValueOnce(authError);

    await expect(
      service.legacyHdControl(
        {
          agentId: 'agent-1',
          cameraId: 'camera-1',
          hdForward: false,
          reason: 'viewer_live',
        },
        'demo',
        user,
      ),
    ).rejects.toBe(authError);
  });

  it('legacy hdForward=false cannot kill a real active lease', async () => {
    const { service, liveService } = createHarness();
    const user = baseUser();

    await service.createLease(createInput(), 'demo', user);
    const result = await service.legacyHdControl(
      {
        agentId: 'agent-1',
        cameraId: 'camera-1',
        hdForward: false,
        reason: 'viewer_live',
      },
      'demo',
      user,
    );

    expect(result.activeLeaseCount).toBe(1);
    expect(result.controlSent).toBe(false);
    expect(liveService.requestHdForward).toHaveBeenCalledTimes(1);
    expect(liveService.requestHdForward).not.toHaveBeenCalledWith(
      expect.objectContaining({ hdForward: false }),
      expect.any(String),
    );
  });

  it('ignores client-supplied tenant and owner spoof fields', async () => {
    const { service, store } = createHarness();

    await service.createLease(
      {
        ...createInput(),
        tenantId: 'evil-tenant',
        ownerSubject: 'evil-user',
        principalType: 'client',
      } as LiveHdLeaseCreateInput,
      'demo',
      baseUser({ sub: 'real-user', principalType: 'user' }),
    );

    expect(Array.from(store.leases.values())[0]).toMatchObject({
      tenantId: 'demo',
      ownerSubject: 'real-user',
      principalType: 'user',
    });
  });

  it('returns a controlled ServiceUnavailableException when Redis lease store fails', async () => {
    const liveService = {
      authorizeStreamAccess: jest.fn().mockResolvedValue({}),
      requestHdForward: jest.fn(),
    };
    const service = new LiveHdLeaseService(
      liveService as never,
      new FailingLiveHdLeaseStore(),
      () => Date.parse('2026-05-03T12:00:00.000Z'),
    );

    await expect(
      service.createLease(createInput(), 'demo', baseUser()),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(liveService.requestHdForward).not.toHaveBeenCalled();
  });

  it('returns BadGatewayException when mqtt-bridge control fails and does not claim success', async () => {
    const store = new MemoryLiveHdLeaseStore();
    const liveService = {
      authorizeStreamAccess: jest.fn().mockResolvedValue({}),
      requestHdForward: jest
        .fn()
        .mockRejectedValue(new BadGatewayException('mqtt down')),
    };
    const service = new LiveHdLeaseService(liveService as never, store, () =>
      Date.parse('2026-05-03T12:00:00.000Z'),
    );

    await expect(
      service.createLease(createInput(), 'demo', baseUser()),
    ).rejects.toBeInstanceOf(BadGatewayException);
    expect(store.leases.size).toBe(0);
  });
});
