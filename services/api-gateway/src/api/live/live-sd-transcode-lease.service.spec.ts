import type { RequestUser } from '../../auth/types';
import { LiveSdTranscodeLeaseService } from './live-sd-transcode-lease.service';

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
    createSd: jest.fn().mockResolvedValue({ leaseId: 'sdh_1' }),
    renewSd: jest.fn().mockResolvedValue({ leaseId: 'sdh_1' }),
    releaseSd: jest.fn().mockResolvedValue({ leaseId: 'sdh_1' }),
    leaseContext: jest.fn().mockResolvedValue({
      leaseId: 'sdh_1',
      state: 'active',
      agentId: 'agent-a',
      cameraId: 'cam-a',
    }),
    demand: jest.fn().mockResolvedValue({ paths: ['sd-path'] }),
    readiness: jest.fn().mockResolvedValue({
      readyPaths: ['sd-h264-path'],
      controlUnavailable: false,
    }),
  };
  return {
    service: new LiveSdTranscodeLeaseService(live as never, owner as never),
    live,
    owner,
  };
}

describe('LiveSdTranscodeLeaseService signaling owner adapter', () => {
  it('authorizes the exact camera before delegating create', async () => {
    const { service, live, owner } = harness();
    await service.createLease(
      { agentId: 'agent-a', cameraId: 'cam-a' },
      'tenant-a',
      user,
    );
    expect(live.authorizeStreamAccess).toHaveBeenCalledWith(
      'tenant-a',
      user,
      undefined,
      { agentId: 'agent-a', cameraId: 'cam-a' },
      'live',
    );
    expect(owner.createSd).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        ownerSubject: 'viewer-a',
      }),
    );
  });

  it('keeps the lease lookup tenant and owner scoped for release', async () => {
    const { service, owner } = harness();
    await service.releaseLease('sdh_1', {}, 'tenant-a', user);
    expect(owner.leaseContext).toHaveBeenCalledWith(
      'sd_h264',
      'tenant-a',
      'sdh_1',
      'viewer-a',
    );
    expect(owner.releaseSd).toHaveBeenCalledWith(
      'sdh_1',
      expect.objectContaining({
        tenantId: 'tenant-a',
        ownerSubject: 'viewer-a',
      }),
    );
  });

  it('delegates SD transcoder demand aggregation to signaling', async () => {
    const { service, owner } = harness();
    const entries = [
      {
        tenantId: 'tenant-a',
        agentId: 'agent-a',
        cameraId: 'cam-a',
        sourcePath: 'sd-path',
      },
    ];
    await expect(service.transcoderDemandSourcePaths(entries)).resolves.toEqual(
      new Set(['sd-path']),
    );
    expect(owner.demand).toHaveBeenCalledWith('sd_h264', entries);
  });

  it('waits for signaling to report the compatible target ready', async () => {
    const { service, owner } = harness();
    await expect(
      service.waitForPlaybackReady('sd-h264-path'),
    ).resolves.toBeUndefined();
    expect(owner.readiness).toHaveBeenCalledWith(['sd-h264-path']);
  });
});

describe('general SD demand authorization', () => {
  it('authorizes pre-media demand and keeps renewal in the separate viewer namespace', async () => {
    const { service, live, owner } = harness();
    await service.createLease({ agentId:'agent-a',cameraId:'cam-a' }, 'tenant-a', user, undefined, true);
    expect(live.authorizeStreamAccess).toHaveBeenNthCalledWith(
      1, 'tenant-a', user, undefined, { agentId: 'agent-a', cameraId: 'cam-a' }, 'registry',
    );
    expect(owner.createSd).toHaveBeenCalledWith(expect.objectContaining({cameraId:'cam-a'}), true);
    await service.renewLease('viewer-1', {}, 'tenant-a', user, undefined, true);
    expect(owner.leaseContext).toHaveBeenCalledWith('sd_viewer','tenant-a','viewer-1','viewer-a');
    expect(live.authorizeStreamAccess).toHaveBeenNthCalledWith(
      2, 'tenant-a', user, undefined, { agentId: 'agent-a', cameraId: 'cam-a' }, 'registry',
    );
    expect(owner.renewSd).toHaveBeenCalledWith('viewer-1',expect.any(Object),true);
  });
  it('never creates viewer demand when camera authorization fails', async () => {
    const { service, live, owner } = harness();
    live.authorizeStreamAccess.mockRejectedValue(new Error('camera denied'));
    await expect(service.createLease({agentId:'agent-a',cameraId:'cam-a'},'tenant-a',user,undefined,true)).rejects.toThrow('camera denied');
    expect(owner.createSd).not.toHaveBeenCalled();
  });
});
