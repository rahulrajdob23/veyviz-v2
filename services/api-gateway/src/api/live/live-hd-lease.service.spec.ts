import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../auth/types';
import { LiveHdLeaseService } from './live-hd-lease.service';

const user: RequestUser = {
  sub: 'viewer-a',
  principalType: 'user',
  tenantId: 'tenant-a',
  roles: ['viewer'],
  permissions: ['camera.streams.read'],
  raw: {},
};

function harness() {
  const live = { authorizeStreamAccess: jest.fn().mockResolvedValue({}) };
  const owner = {
    identity: jest.fn().mockReturnValue({
      tenantId: 'tenant-a',
      ownerSubject: 'viewer-a',
      principalType: 'user',
    }),
    createHd: jest.fn().mockResolvedValue({ leaseId: 'vhd_1' }),
    renewHd: jest.fn().mockResolvedValue({ leaseId: 'vhd_1' }),
    releaseHd: jest.fn().mockResolvedValue({ leaseId: 'vhd_1' }),
    legacyHd: jest.fn().mockResolvedValue({ leaseId: 'legacy' }),
    hdStatus: jest.fn().mockResolvedValue({ viewerHd: { state: 'cold' } }),
    leaseContext: jest.fn().mockResolvedValue({
      leaseId: 'vhd_1',
      state: 'active',
      agentId: 'agent-a',
      cameraId: 'cam-a',
    }),
    demand: jest.fn().mockResolvedValue({ paths: ['path-a'] }),
  };
  return {
    service: new LiveHdLeaseService(live as never, owner as never),
    live,
    owner,
  };
}

describe('LiveHdLeaseService signaling owner adapter', () => {
  it('authorizes the exact camera before delegating create to signaling', async () => {
    const { service, live, owner } = harness();
    await service.createLease(
      { agentId: 'agent-a', cameraId: 'cam-a', idempotencyKey: 'retry-1' },
      'tenant-a',
      user,
      '203.0.113.1',
    );
    expect(live.authorizeStreamAccess).toHaveBeenCalledWith(
      'tenant-a',
      user,
      '203.0.113.1',
      { agentId: 'agent-a', cameraId: 'cam-a' },
    );
    expect(owner.createHd).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        ownerSubject: 'viewer-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
      }),
    );
  });

  it('resolves the owner-scoped lease target before renewal authorization', async () => {
    const { service, live, owner } = harness();
    await service.renewLease('vhd_1', { ttlSec: 90 }, 'tenant-a', user);
    expect(owner.leaseContext).toHaveBeenCalledWith(
      'hd',
      'tenant-a',
      'vhd_1',
      'viewer-a',
    );
    expect(live.authorizeStreamAccess).toHaveBeenCalledWith(
      'tenant-a',
      user,
      undefined,
      { agentId: 'agent-a', cameraId: 'cam-a' },
    );
  });

  it('fails closed when signaling rejects a different lease owner', async () => {
    const { service, live, owner } = harness();
    owner.leaseContext.mockRejectedValueOnce(
      new ForbiddenException('lease owner mismatch'),
    );
    await expect(
      service.releaseLease('vhd_1', {}, 'tenant-a', user),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(live.authorizeStreamAccess).not.toHaveBeenCalled();
    expect(owner.releaseHd).not.toHaveBeenCalled();
  });

  it('delegates transcoder demand aggregation to signaling', async () => {
    const { service, owner } = harness();
    const entries = [
      {
        tenantId: 'tenant-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
        sourcePath: 'path-a',
      },
    ];
    await expect(service.transcoderDemandSourcePaths(entries)).resolves.toEqual(
      new Set(['path-a']),
    );
    expect(owner.demand).toHaveBeenCalledWith('hd', entries);
  });
});
