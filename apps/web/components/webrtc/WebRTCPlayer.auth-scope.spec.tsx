/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import WebRTCPlayer, { type CapturedVideoFrame } from './WebRTCPlayer';
import { resetLiveMedia } from '@/lib/live/media-cache';
import { AUTHENTICATED_SCOPE_CHANGED_EVENT } from '@/lib/authenticated-scope';

jest.mock('react', () =>
  jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })),
);
jest.mock('react/jsx-runtime', () =>
  jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })),
);
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
let mockScope: string | null = 'tenant:user-a:session-a';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/live/connector-peer', () => ({ openConnectorPeer: jest.fn(), presentConnectorFrame: jest.fn() }));

describe('authenticated media lifetime', () => {
  let container: HTMLDivElement;
  let root: Root;
  const originalFetch = global.fetch;
  const originalTimeout = Object.getOwnPropertyDescriptor(AbortSignal, 'timeout');
  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockScope = 'tenant:user-a:session-a';
    jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    global.fetch = jest.fn();
    Object.defineProperty(AbortSignal, 'timeout', { configurable: true,
      value: () => new AbortController().signal });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    resetLiveMedia();
    sessionStorage.clear();
    global.fetch = originalFetch;
    if (originalTimeout) Object.defineProperty(AbortSignal, 'timeout', originalTimeout);
    else Reflect.deleteProperty(AbortSignal, 'timeout');
    jest.restoreAllMocks();
  });

  it.each(['other-tenant:user-a:session-a', 'tenant:user-b:session-a', 'tenant:user-a:session-b', null])(
    'removes old media, stops tracks and invalidates held captures when authority becomes %s', async (nextScope) => {
      let capture: (() => Promise<CapturedVideoFrame | null>) | null = null;
      const onFrameCaptureReady = (value: typeof capture) => { capture = value; };
      const props = { cameraId: 'camera', agentId: 'agent', demandActive: false,
        posterImageUrl: 'data:image/jpeg;base64,OLD', onFrameCaptureReady };
      await act(async () => root.render(<WebRTCPlayer {...props} />));
      const heldCapture = capture as unknown as () => Promise<CapturedVideoFrame | null>;
      const oldVideo = container.querySelector('video')!;
      const stop = jest.fn();
      oldVideo.srcObject = { getTracks: () => [{ stop }] } as unknown as MediaStream;
      expect(container.querySelector('img')?.getAttribute('src')).toBe(props.posterImageUrl);
      mockScope = nextScope;
      await act(async () => root.render(<WebRTCPlayer {...props} />));
      expect(stop).toHaveBeenCalledTimes(1);
      expect(oldVideo.srcObject).toBeNull();
      expect(container.querySelector('video')).not.toBe(oldVideo);
      expect(container.querySelector('img')).toBeNull();
      expect(await heldCapture()).toBeNull();
      expect(global.fetch).not.toHaveBeenCalled();
      if (nextScope) {
        await act(async () => root.render(<WebRTCPlayer {...props} posterImageUrl="data:image/jpeg;base64,NEW" />));
        expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,NEW');
      }
    },
  );

  it.each(['logout', 'server-scope-change'])('removes media immediately on %s while the authenticated hook still has the old scope', async (reason) => {
    await act(async () => root.render(<WebRTCPlayer cameraId="camera" demandActive={false} posterImageUrl="data:image/jpeg;base64,OLD" />));
    expect(container.querySelector('video')).not.toBeNull();
    await act(async () => {
      if (reason === 'logout') resetLiveMedia();
      else window.dispatchEvent(new Event(AUTHENTICATED_SCOPE_CHANGED_EVENT));
    });
    expect(container.querySelector('video')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(mockScope).toBe('tenant:user-a:session-a');
  });

  it('discards a delayed previous-login credential response before starting media or notifying callers', async () => {
    let resolveCredentials!: (response: Response) => void;
    global.fetch = jest.fn(() => new Promise<Response>((resolve) => { resolveCredentials = resolve; }));
    const onConnected = jest.fn();
    await act(async () => root.render(<WebRTCPlayer cameraId="camera" agentId="agent" onConnected={onConnected} />));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    mockScope = null;
    await act(async () => root.render(<WebRTCPlayer cameraId="camera" agentId="agent" onConnected={onConnected} />));
    await act(async () => resolveCredentials({ ok: true, json: async () => ({ iceServers: [{ urls: 'turn:example.invalid' }] }) } as Response));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(onConnected).not.toHaveBeenCalled();
    expect(container.querySelector('video')).toBeNull();
  });

  it('does not call a retired parent demand callback after its pending startup resolves', async () => {
    let resolveDemand!: () => void;
    const onCloudDemand = jest.fn(() => new Promise<void>((resolve) => { resolveDemand = resolve; }));
    await act(async () => root.render(<WebRTCPlayer cameraId="camera" agentId="agent" onCloudDemand={onCloudDemand} />));
    mockScope = null;
    await act(async () => root.render(<WebRTCPlayer cameraId="camera" agentId="agent" onCloudDemand={onCloudDemand} />));
    await act(async () => resolveDemand());
    expect(onCloudDemand.mock.calls).toEqual([[true]]);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('cannot consume another login\'s credentials while the client hook still has the prior scope', async () => {
    const cookieScope = 'tenant:user-b:session-b';
    global.fetch = jest.fn(async (_path, init) => {
      const expectedScope = (init?.headers as Record<string, string>)?.['x-veyviz-auth-scope'];
      return { ok: expectedScope === cookieScope, status: expectedScope === cookieScope ? 200 : 409,
        headers: { get: (_name: string): string | null => 'changed' },
        json: async () => ({ iceServers: [{ urls: 'turn:example.invalid' }] }) } as Response;
    });
    const onConnected = jest.fn();
    await act(async () => root.render(<WebRTCPlayer cameraId="camera" agentId="agent" onConnected={onConnected} />));
    expect(global.fetch).toHaveBeenCalledWith('/web-api/live/credentials', expect.objectContaining({
      headers: expect.objectContaining({ 'x-veyviz-auth-scope': mockScope }),
    }));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(container.querySelector('video')?.srcObject).toBeFalsy();
    expect(onConnected).not.toHaveBeenCalledWith(true, expect.anything());
  });
});
