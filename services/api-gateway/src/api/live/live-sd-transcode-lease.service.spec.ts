import type { RequestUser } from '../../auth/types';
import { LiveSdTranscodeLeaseService } from './live-sd-transcode-lease.service';
import type {
  LiveSdTranscodeLease,
  LiveSdTranscodeLeaseCreateInput,
  LiveSdTranscodeLeaseStore,
} from './live-sd-transcode-lease.types';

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

function leaseKey(tenantId: string, leaseId: string) {
  return `${tenantId}:${leaseId}`;
}

function cameraKey(tenantId: string, agentId: string, cameraId: string) {
  return `${tenantId}:${agentId}:${cameraId}`;
}

function idempotencyKey(tenantId: string, ownerSubject: string, key: string) {
  return `${tenantId}:${ownerSubject}:${key}`;
}

class MemoryLiveSdTranscodeLeaseStore implements LiveSdTranscodeLeaseStore {
  readonly leases = new Map<string, LiveSdTranscodeLease>();
  private readonly cameraLeases = new Map<string, Map<string, number>>();
  private readonly idempotency = new Map<string, string>();

  async getLease(tenantId: string, leaseId: string) {
    return this.leases.get(leaseKey(tenantId, leaseId)) ?? null;
  }

  async setLease(lease: LiveSdTranscodeLease) {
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

  async addCameraLease(lease: LiveSdTranscodeLease) {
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

function createInput(
  input?: Partial<LiveSdTranscodeLeaseCreateInput>,
): LiveSdTranscodeLeaseCreateInput {
  return {
    agentId: input?.agentId ?? 'agent-1',
    cameraId: input?.cameraId ?? 'camera-1',
    ttlSec: input?.ttlSec ?? 90,
    surfaceId: input?.surfaceId ?? 'card:camera-1',
    tabId: input?.tabId ?? 'tab-1',
    idempotencyKey: input?.idempotencyKey ?? 'tab-1:card:camera-1:sd_h264',
    reason: input?.reason ?? 'browser_lacks_h265_webrtc_offer',
  };
}

function createHarness() {
  let now = Date.parse('2026-05-10T08:00:00.000Z');
  const store = new MemoryLiveSdTranscodeLeaseStore();
  const liveService = {
    authorizeStreamAccess: jest.fn().mockResolvedValue({}),
    requestHdForward: jest.fn(),
  };
  const service = new LiveSdTranscodeLeaseService(
    liveService as never,
    store,
    () => now,
  );
  const advance = (ms: number) => {
    now += ms;
  };
  return { service, store, liveService, advance };
}

describe('LiveSdTranscodeLeaseService', () => {
  it('creates an SD H264 demand lease without toggling HD controls', async () => {
    const { service, liveService } = createHarness();

    const result = await service.createLease(createInput(), 'demo', baseUser());

    expect(result.leaseId).toMatch(/^sdh_/);
    expect(result.activeLeaseCount).toBe(1);
    expect(result.playback).toEqual({
      sourceVariant: 'sd',
      targetVariant: 'sd_h264',
      sourcePath: 'tenants/demo/agents/agent-1/camera-1/sd',
      targetPath: 'tenants/demo/agents/agent-1/camera-1/sd_h264',
    });
    expect(liveService.authorizeStreamAccess).toHaveBeenCalledWith(
      'demo',
      expect.objectContaining({ sub: 'real-user' }),
      undefined,
      { agentId: 'agent-1', cameraId: 'camera-1' },
    );
    expect(liveService.requestHdForward).not.toHaveBeenCalled();
  });

  it('reports transcoder demand only while a lease is active', async () => {
    const { service, advance } = createHarness();

    await service.createLease(createInput({ ttlSec: 30 }), 'demo', baseUser());
    await expect(
      service.transcoderDemandSourcePaths([
        {
          tenantId: 'demo',
          agentId: 'agent-1',
          cameraId: 'camera-1',
          sourcePath: 'tenants/demo/agents/agent-1/camera-1/sd',
        },
      ]),
    ).resolves.toEqual(new Set(['tenants/demo/agents/agent-1/camera-1/sd']));

    advance(31_000);
    await expect(
      service.transcoderDemandSourcePaths([
        {
          tenantId: 'demo',
          agentId: 'agent-1',
          cameraId: 'camera-1',
          sourcePath: 'tenants/demo/agents/agent-1/camera-1/sd',
        },
      ]),
    ).resolves.toEqual(new Set());
  });

  it('shares one demand output across duplicate idempotent starts', async () => {
    const { service } = createHarness();

    const first = await service.createLease(createInput(), 'demo', baseUser());
    const second = await service.createLease(createInput(), 'demo', baseUser());

    expect(second.leaseId).toBe(first.leaseId);
    expect(second.activeLeaseCount).toBe(1);
  });
});
