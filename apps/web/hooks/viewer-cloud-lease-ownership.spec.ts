/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useViewerHdLease } from './use-viewer-hd-lease';
import { useSdH264Lease } from './use-sd-h264-lease';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));

describe.each([
  { name: 'HD', useLease: useViewerHdLease },
  { name: 'SD compatibility', useLease: useSdH264Lease },
])('$name attempt ownership', ({ useLease }) => {
  const originalFetch = global.fetch;
  const originalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let api: ReturnType<typeof useViewerHdLease> | ReturnType<typeof useSdH264Lease>;
  let resolveCreate: (value: Response) => void;
  let fetcher: jest.Mock;
  const response = (leaseId: string) => ({ ok: true, json: async () => ({ leaseId, state: 'active' }) } as Response);
  const target = { agentId: 'agent', cameraId: 'camera', surfaceId: 'surface' };
  function Harness() { api = useLease(); return null; }

  beforeEach(async () => {
    Object.defineProperty(AbortSignal, 'timeout', { configurable: true, value: () => new AbortController().signal });
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    let creates = 0;
    fetcher = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST' && creates++ === 0)
        return new Promise<Response>((resolve) => { resolveCreate = resolve; });
      return response('new-lease');
    });
    global.fetch = fetcher;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => { root.render(React.createElement(Harness)); });
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    global.fetch = originalFetch;
    if (originalTimeout) Object.defineProperty(AbortSignal, 'timeout', originalTimeout);
    else Reflect.deleteProperty(AbortSignal, 'timeout');
    jest.restoreAllMocks();
  });

  it('releases the cancelled acquisition before replacement, and ignores its late owner-specific stop', async () => {
    const oldOwner = {};
    const newOwner = {};
    const oldSignal = new AbortController();
    let oldStart!: Promise<boolean>;
    await act(async () => {
      oldStart = api.start(target, 'user_selected_hd', { owner: oldOwner, signal: oldSignal.signal });
      await Promise.resolve();
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    oldSignal.abort();
    const queuedStop = api.stop('route_changed', target, oldOwner);
    const nextStart = api.start(target, 'user_selected_hd', { owner: newOwner, signal: new AbortController().signal });
    const lateStop = oldStart.then(() => api.stop('route_changed', target, oldOwner));
    await act(async () => {
      resolveCreate(response('old-lease'));
      expect(await oldStart).toBe(false);
      await queuedStop;
      expect(await nextStart).toBe(true);
      await lateStop;
    });
    const deletions = fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE');
    expect(deletions.map(([url]) => String(url))).toEqual([expect.stringContaining('/old-lease')]);
    await act(async () => { await api.stop('route_changed', target, newOwner); });
    expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => String(url)))
      .toEqual([expect.stringContaining('/old-lease'), expect.stringContaining('/new-lease')]);
  });
});
