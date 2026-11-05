import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MediaReadinessService } from './media-readiness.ts';
import { LiveProjectionService } from './live-projection.ts';

describe('MediaReadinessService', () => {
  it('classifies ready MediaMTX paths into the canonical response', async () => {
    const service = new MediaReadinessService(
      async () =>
        new Response(
          JSON.stringify({
            pageCount: 1, itemCount: 3,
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
  it('scans later pages and intersects paths without leaking another tenant', async () => {
    const calls: string[] = [];
    const wanted = 'tenants/a/agents/one/cam/sd';
    const service = new MediaReadinessService(async (url) => {
      calls.push(url);
      const page = Number(new URL(url).searchParams.get('page'));
      return new Response(JSON.stringify({ pageCount: 2, itemCount: 2, items: page === 0
        ? [{ name: 'tenants/b/agents/one/cam/sd', ready: true }]
        : [{ name: wanted, ready: true, tracks: ['H264'] }] }));
    }, { apiBase: 'https://mediamtx:9997' });
    const result = await service.readiness([wanted]);
    assert.deepEqual(result.readyPaths, [wanted]);
    assert.equal(calls.length, 2);
  });

  it('does not report an incomplete scan as offline', async () => {
    const service = new MediaReadinessService(async (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      return page === 0
        ? new Response(JSON.stringify({ pageCount: 2, itemCount: 501, items: [] }))
        : new Response('unavailable', { status: 503 });
    }, { apiBase: 'https://mediamtx:9997' });
    assert.equal((await service.readiness(['missing'])).controlUnavailable, true);
  });

  it('treats a successful but truncated final page as unavailable', async () => {
    const service = new MediaReadinessService(async () =>
      new Response(JSON.stringify({ pageCount: 1, itemCount: 2, items: [{ name: 'other', ready: true }] })),
    { apiBase: 'https://mediamtx:9997' });
    assert.equal((await service.readiness(['missing'])).controlUnavailable, true);
    const projected = await new LiveProjectionService(service).project(
      { tenantId: 'tenant-a', ownerSubject: 'viewer-a', principalType: 'user' },
      [{ agentId: 'agent-a', cameraId: 'camera-a', status: 'offline' }],
    );
    assert.equal(projected[0].readinessStatus, 'unavailable');
  });

  it('treats duplicated paths across pages as an unavailable scan', async () => {
    const service = new MediaReadinessService(async () =>
      new Response(JSON.stringify({ pageCount: 2, itemCount: 2, items: [{ name: 'same', ready: true }] })),
    { apiBase: 'https://mediamtx:9997' });
    assert.equal((await service.readiness(['missing'])).controlUnavailable, true);
  });

  it('may stop early when every requested path was found', async () => {
    let calls = 0;
    const service = new MediaReadinessService(async () => {
      calls += 1;
      return new Response(JSON.stringify({ pageCount: 2, itemCount: 2, items: [{ name: 'wanted', ready: true }] }));
    }, { apiBase: 'https://mediamtx:9997' });
    const result = await service.readiness(['wanted']);
    assert.deepEqual(result.readyPaths, ['wanted']);
    assert.equal(result.controlUnavailable, false);
    assert.equal(calls, 1);
  });

  it('marks a failed or bounded scan unknown', async () => {
    let calls = 0;
    const service = new MediaReadinessService(async () => {
      calls++;
      return new Response(JSON.stringify({ pageCount: 21, itemCount: 10001, items: [] }));
    }, { apiBase: 'https://mediamtx:9997' });
    assert.equal((await service.readiness(['missing'])).controlUnavailable, true);
    assert.equal(calls, 20);
    await assert.rejects(service.readiness(undefined), { code: 'paths_invalid' });
  });

});
