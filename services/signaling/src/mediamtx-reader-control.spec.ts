import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MediaMtxReaderControl } from './mediamtx-reader-control.ts';

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;

describe('MediaMtxReaderControl', () => {
  it('defaults to the declared in-cluster HTTP control API', async () => {
    const previous = process.env.MEDIA_MTX_CONTROL_API_BASE;
    delete process.env.MEDIA_MTX_CONTROL_API_BASE;
    const calls: string[] = [];
    try {
      const control = new MediaMtxReaderControl({
        fetch: async (input) => {
          calls.push(String(input));
          return new Response(JSON.stringify({ items: [], itemCount: 0, pageCount: 1 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        },
      });
      await control.listAll();
    } finally {
      if (previous === undefined) delete process.env.MEDIA_MTX_CONTROL_API_BASE;
      else process.env.MEDIA_MTX_CONTROL_API_BASE = previous;
    }
    assert.equal(calls.length, 3);
    assert.equal(
      calls.every((url) => url.startsWith('http://mediamtx:9997/')),
      true,
    );
  });
  it('uses only exact UUID get and kick endpoints and confirms absence', async () => {
    const calls: string[] = [];
    let kickCount = 0;
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      retryDelaysMs: [0],
      sleep: async () => undefined,
      fetch: async (input, init) => {
        const url = String(input);
        calls.push(`${init?.method}:${url}`);
        if (url.includes('/kick/')) {
          kickCount += 1;
          return new Response('', { status: kickCount === 1 ? 503 : 200 });
        }
        if (url.includes('/get/')) return new Response('', { status: 404 });
        throw new Error('unexpected request');
      },
    });

    const result = await control.terminateExact(id(1));
    assert.deepEqual(result, { confirmedAbsent: true, attempts: 2 });
    assert.equal(
      calls.some((call) => call.endsWith(`/v3/webrtcsessions/kick/${id(1)}`)),
      true,
    );
    assert.equal(
      calls.some((call) => call.includes('/rtspsessions/')),
      false,
    );
  });

  it('terminates RTSP readers by their authenticated connection UUID', async () => {
    const calls: string[] = [];
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      fetch: async (input, init) => {
        const url = String(input);
        calls.push(`${init?.method}:${url}`);
        if (url.includes('/kick/')) return new Response('', { status: 200 });
        if (url.includes('/get/')) return new Response('', { status: 404 });
        throw new Error('unexpected request');
      },
    });

    const result = await control.terminateExact(id(7), 'rtsp');
    assert.deepEqual(result, { confirmedAbsent: true, attempts: 1 });
    assert.equal(
      calls.some((call) => call.endsWith(`/v3/rtspconns/kick/${id(7)}`)),
      true,
    );
    assert.equal(
      calls.some((call) => call.endsWith(`/v3/rtspconns/get/${id(7)}`)),
      true,
    );
    assert.equal(
      calls.some((call) => call.includes('/rtspsessions/kick/')),
      false,
    );
  });

  it('rejects non-UUID reader identities before any control request', async () => {
    let requests = 0;
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      fetch: async () => {
        requests += 1;
        return new Response('', { status: 200 });
      },
    });
    await assert.rejects(control.terminateExact('camera-path'), {
      code: 'viewer_session_id_invalid',
    });
    assert.equal(requests, 0);
  });

  it('reads every MediaMTX page beyond 100 sessions without path correlation', async () => {
    const pageCalls: number[] = [];
    const sessions = Array.from({ length: 150 }, (_, index) => ({
      id: id(index + 1),
      path: `tenants/a/agents/x/cam-${index + 1}/sd`,
    }));
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      pageSize: 100,
      fetch: async (input) => {
        const url = new URL(String(input));
        const page = Number(url.searchParams.get('page'));
        pageCalls.push(page);
        return new Response(
          JSON.stringify({
            itemCount: sessions.length,
            pageCount: 2,
            items: sessions.slice(page * 100, page * 100 + 100),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      },
    });

    const result = await control.listAll();
    assert.equal(result.length, 150);
    assert.deepEqual(pageCalls, [0, 1, 0, 1, 0, 1]);
    assert.equal(result[149]?.id, id(150));
  });

  it('joins RTSP reader sessions to authenticated connection identities and excludes publishers', async () => {
    const readerSessionId = id(201);
    const publisherSessionId = id(202);
    const readerConnectionId = id(301);
    const publisherConnectionId = id(302);
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      fetch: async (input) => {
        const url = String(input);
        if (url.includes('/webrtcsessions/list')) {
          return new Response(JSON.stringify({ items: [], itemCount: 0, pageCount: 1 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (url.includes('/rtspsessions/list')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: readerSessionId,
                  state: 'read',
                  path: 'tenants/a/agents/x/cam-1/sd',
                },
                {
                  id: publisherSessionId,
                  state: 'publish',
                  path: 'tenants/a/agents/x/cam-1/sd_h264',
                },
              ],
              itemCount: 2,
              pageCount: 1,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.includes('/rtspconns/list')) {
          return new Response(
            JSON.stringify({
              items: [
                { id: readerConnectionId, session: readerSessionId },
                { id: publisherConnectionId, session: publisherSessionId },
              ],
              itemCount: 2,
              pageCount: 1,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        throw new Error(`unexpected request: ${url}`);
      },
    });

    const result = await control.listAll();
    assert.deepEqual(result, [
      {
        id: readerConnectionId,
        protocol: 'rtsp',
        path: 'tenants/a/agents/x/cam-1/sd',
      },
    ]);
  });

  it('fails when MediaMTX returns a different identity for an exact get', async () => {
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      fetch: async () =>
        new Response(JSON.stringify({ id: id(2), path: 'tenants/a/agents/x/cam/sd' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });
    await assert.rejects(control.getExact(id(1)), { code: 'mediamtx_reader_identity_mismatch' });
  });

  it('fails closed when termination remains present after bounded retries', async () => {
    const control = new MediaMtxReaderControl({
      baseUrl: 'https://mediamtx:9997',
      retryDelaysMs: [0, 0],
      sleep: async () => undefined,
      fetch: async (input) => {
        const url = String(input);
        if (url.includes('/kick/')) return new Response('', { status: 200 });
        return new Response(JSON.stringify({ id: id(1) }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    await assert.rejects(control.terminateExact(id(1)), { code: 'viewer_termination_unconfirmed' });
  });
});
