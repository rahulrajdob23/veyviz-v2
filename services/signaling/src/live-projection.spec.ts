import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LiveProjectionService } from './live-projection.ts';
import { MediaReadinessService } from './media-readiness.ts';

const identity = {
  tenantId: 'tenant-a',
  ownerSubject: 'viewer-a',
  principalType: 'user' as const,
};

describe('LiveProjectionService', () => {
  it('owns live status, stream readiness, and browser playback capability policy', async () => {
    const sdPath = 'tenants/tenant-a/agents/agent-a/cam-a/sd';
    const sdH264Path = 'tenants/tenant-a/agents/agent-a/cam-a/sd_h264';
    const service = new LiveProjectionService({
      readiness: async (paths: unknown) => {
        assert.deepEqual(paths, [
          sdPath,
          sdH264Path,
          'tenants/tenant-a/agents/agent-a/cam-a/hd_hevc',
        ]);
        return {
          readyPaths: [sdPath, sdH264Path],
          detailsByPath: {
            [sdPath]: { tracks: ['H265'], codec: 'h265', browserPlayable: false },
            [sdH264Path]: { tracks: ['H264'], codec: 'h264', browserPlayable: true },
          },
          controlUnavailable: false,
        };
      },
    } as never);

    assert.deepEqual(
      await service.project(identity, [
        {
          id: 'agent-a-cam-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          status: 'offline',
          streams: { sd: 'stale-sd', hd: 'stale-hd' },
          streamCapabilities: { vendor: { retained: true } },
        },
      ]),
      [
        {
          id: 'agent-a-cam-a',
          agentId: 'agent-a',
          cameraId: 'cam-a',
          status: 'online',
          streams: { sd: sdPath, hd: '', sdH264: sdH264Path },
          streamCapabilities: {
            vendor: { retained: true },
            sd: {
              codec: 'h265',
              ready: true,
              browserPlayable: false,
              preferredPlayback: 'whep',
              fallbackPlayback: 'mqtt_jpeg',
              requiresPlaybackProbe: true,
            },
            sdH264: {
              codec: 'h264',
              ready: true,
              browserPlayable: true,
              preferredPlayback: 'whep',
            },
          },
        },
      ],
    );
  });

  it('keeps inventory visible and classifies owner control unavailability', async () => {
    const service = new LiveProjectionService({
      readiness: async () => ({
        readyPaths: [],
        detailsByPath: {},
        controlUnavailable: true,
      }),
    } as never);
    const inventory = [{ agentId: 'agent-a', cameraId: 'cam-a', status: 'offline' }];

    assert.deepEqual(await service.project(identity, inventory), [
      { ...inventory[0], readinessStatus: 'unavailable' },
    ]);
  });

  it('can check a complete 1,000-camera inventory without raising the raw path-request limit', async () => {
    let requests = 0;
    const media = new MediaReadinessService(async () => {
      requests += 1;
      return new Response(JSON.stringify({items: [], pageCount: 1, itemCount: 0}), {status: 200});
    });
    const cameras = Array.from({length: 1000}, (_, index) => ({agentId: 'a', cameraId: 'c' + index}));
    const service = new LiveProjectionService(media);
    for (const count of [333, 334, 1000]) {
      assert.equal((await service.project(identity, cameras.slice(0, count))).length, count);
    }
    await assert.rejects(media.readiness(Array.from({length: 1001}, (_, i) => 'p' + i)), {code: 'paths_invalid'});
    await assert.rejects(service.project(identity, [...cameras, cameras[0]]), {code: 'inventory_invalid'});
    assert.equal(requests, 3);
  });

  it('rejects missing identity before querying readiness', async () => {
    let queried = false;
    const service = new LiveProjectionService({
      readiness: async () => {
        queried = true;
        throw new Error('unexpected');
      },
    } as never);

    await assert.rejects(service.project({ ...identity, tenantId: '' }, []), {
      status: 400,
      code: 'tenantId_invalid',
    });
    assert.equal(queried, false);
  });
});
