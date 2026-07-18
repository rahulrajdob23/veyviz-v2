import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MediaReadinessService } from './media-readiness.ts';

describe('MediaReadinessService', () => {
  it('classifies ready MediaMTX paths into the canonical response', async () => {
    const service = new MediaReadinessService(
      async () =>
        new Response(
          JSON.stringify({
            items: [
              { name: '/tenants/a/agents/one/cam/sd', ready: true, tracks: ['H265'] },
              { name: 'tenants/a/agents/one/cam/sd_h264', ready: true, tracks: ['H264'] },
              { name: 'tenants/a/agents/one/cam/hd_hevc', ready: false, tracks: ['H265'] },
            ],
          }),
          { status: 200 },
        ),
      { apiBase: 'http://mediamtx:9997' },
    );

    assert.deepEqual(
      await service.readiness(['tenants/a/agents/one/cam/sd', 'tenants/a/agents/one/cam/sd_h264']),
      {
        readyPaths: ['tenants/a/agents/one/cam/sd', 'tenants/a/agents/one/cam/sd_h264'],
        detailsByPath: {
          'tenants/a/agents/one/cam/sd': {
            tracks: ['H265'],
            codec: 'h265',
            browserPlayable: false,
          },
          'tenants/a/agents/one/cam/sd_h264': {
            tracks: ['H264'],
            codec: 'h264',
            browserPlayable: true,
          },
        },
        controlUnavailable: false,
      },
    );
  });

  it('owns MediaMTX availability classification', async () => {
    const service = new MediaReadinessService(
      async () => {
        throw new Error('offline');
      },
      { apiBase: 'https://mediamtx:9997', timeoutMs: 10 },
    );

    assert.deepEqual(await service.readiness([]), {
      readyPaths: [],
      detailsByPath: {},
      controlUnavailable: true,
    });
  });
});
