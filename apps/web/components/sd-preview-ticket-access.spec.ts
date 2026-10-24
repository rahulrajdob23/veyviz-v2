/**
 * @jest-environment jsdom
 * @jest-environment-options {"url":"https://staging.veyviz.com"}
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useSession } from 'next-auth/react';
import SDPreviewCanvas from './SDPreviewCanvas';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { fetchWsTicket } from '@/lib/ws-ticket';
import SdPlaybackSurface from './live/sd-playback-surface';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
jest.mock('next-auth/react', () => ({ useSession: jest.fn() }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: jest.fn() }));
jest.mock('@/lib/ws-ticket', () => ({ fetchWsTicket: jest.fn() }));
jest.mock('./SDPreviewCanvas', () => {
  // The actual component captures its configured WebSocket base when imported.
  const originalBase = process.env.NEXT_PUBLIC_SD_WS_BASE;
  process.env.NEXT_PUBLIC_SD_WS_BASE = '';
  try {
    return jest.requireActual('./SDPreviewCanvas');
  } finally {
    if (originalBase === undefined) delete process.env.NEXT_PUBLIC_SD_WS_BASE;
    else process.env.NEXT_PUBLIC_SD_WS_BASE = originalBase;
  }
});
jest.mock('@/components/webrtc/ConnectionModeBadge', () => ({ __esModule: true, default: () => null }));
let mockPlaybackState: ((state: 'connected' | 'connecting') => void) | undefined;
jest.mock('@/components/webrtc/WebRTCPlayer', () => ({
  __esModule: true,
  default: (props: { onPlaybackStateChange?: typeof mockPlaybackState }) => {
    mockPlaybackState = props.onPlaybackStateChange;
    return null;
  },
}));
jest.mock('@/hooks/use-sd-h264-lease', () => ({
  useSdH264Lease: () => ({ start: jest.fn(), stop: jest.fn() }),
}));

describe('SD preview exact camera admission', () => {
  let root: ReturnType<typeof createRoot>;
  let container: HTMLDivElement;
  const originalWebSocket = globalThis.WebSocket;
  const originalFetch = globalThis.fetch;
  const originalBitmap = globalThis.createImageBitmap;
  let testSequence = 0;
  let capture: (() => Promise<{ imageBase64: string } | null>) | null;
  const captureReady = (callback: typeof capture) => { capture = callback; };
  const close = jest.fn();
  const socket = jest.fn((_url: string, _protocols?: string | string[]) => ({ close }));
  const ticket = jest.mocked(fetchWsTicket);
  const admissionFetch = jest.fn();
  const response = (allowed: boolean, cameraId = 'camera-1', principalId = 'fixture') => ({
    ok: true, json: async () => ({ principalType: 'user', principalIds: [principalId], runtimeCapabilities: { sdTicket: { cameraId, allowed } } }),
  } as Response);
  const access = (loading = false, principalId = 'fixture') => {
    jest.mocked(useEffectiveAccess).mockReturnValue({ loading, error: null, access: {
      principalType: 'user', principalIds: [principalId], roles: ['viewer'], permissions: ['camera.streams.read'], scopedPermissions: [],
    } });
  };
  const session = (tenant = 'tenant-a', sessionHandle = 'fixture-session') => {
    jest.mocked(useSession).mockReturnValue({ data: { tenant, sessionHandle, expires: '' }, status: 'authenticated', update: jest.fn() });
  };
  const render = async (cameraId = 'camera-1', demandActive = true, admissionFailurePresentation: 'standalone' | 'fallback' = 'standalone') => {
    await act(async () => { root.render(React.createElement(SDPreviewCanvas, { cameraId, agentId: 'agent-1', demandActive, admissionFailurePresentation, onFrameCaptureReady: captureReady })); });
  };
  const advance = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };
  beforeEach(() => {
    jest.useFakeTimers(); jest.clearAllMocks();
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.WebSocket = socket as unknown as typeof WebSocket;
    globalThis.fetch = admissionFetch as typeof fetch;
    ticket.mockResolvedValue(undefined); admissionFetch.mockResolvedValue(response(true));
    capture = null; access(); session('tenant-a', `fixture-session-${++testSequence}`);
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); });
    jest.clearAllTimers(); jest.useRealTimers(); container.remove();
    globalThis.WebSocket = originalWebSocket; globalThis.fetch = originalFetch;
    globalThis.createImageBitmap = originalBitmap; jest.restoreAllMocks();
  });
  it('does not read admission or request tickets while permissions load or demand is inactive', async () => {
    access(true); await render(); await advance(60_000);
    expect(admissionFetch).not.toHaveBeenCalled(); expect(ticket).not.toHaveBeenCalled();
    access(); await render('camera-1', false); expect(admissionFetch).not.toHaveBeenCalled();
  });
  it('denies read-only Viewer preview honestly without requesting or retrying tickets', async () => {
    admissionFetch.mockResolvedValue(response(false)); await render(); await advance(60_000);
    expect(ticket).not.toHaveBeenCalled(); expect(socket).not.toHaveBeenCalled();
    expect(container.textContent).toContain('previewAccessDenied'); expect(container.querySelector('[role="status"]')).not.toBeNull();
  });
  it('uses exact private camera capability and rechecks it before authorized retries', async () => {
    await render(); expect(ticket).toHaveBeenCalledWith('sd', { agentId: 'agent-1', cameraId: 'camera-1' });
    expect(admissionFetch).toHaveBeenCalledWith('/web-api/iam/me?cameraId=camera-1', expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) }));
    await advance(1500); expect(ticket).toHaveBeenCalledTimes(2); expect(admissionFetch).toHaveBeenCalledTimes(2);
  });
  it('connects an admitted blank-base preview to staging with its scope in the URL and ticket only in the subprotocol', async () => {
    ticket.mockResolvedValue('fixture-ticket');
    await act(async () => {
      root.render(React.createElement(SDPreviewCanvas, {
        cameraId: 'camera-1', agentId: 'agent-1', fallbackSurface: 'camera_detail',
        fallbackPriority: 'focused', fallbackTargetFps: 2,
      }));
    });
    expect(socket).toHaveBeenCalledTimes(1);
    const [url, protocols] = socket.mock.calls[0];
    const parsed = new URL(url);
    expect(parsed.origin).toBe('wss://staging.veyviz.com');
    expect(parsed.pathname).toBe('/ws/sd');
    expect(Object.fromEntries(parsed.searchParams)).toEqual({
      cameraId: 'camera-1', agentId: 'agent-1', surface: 'camera_detail', priority: 'focused', targetFps: '2',
    });
    expect(url).not.toContain('fixture-ticket');
    expect(protocols).toEqual(['ticket.fixture-ticket']);
    expect(ticket).toHaveBeenCalledWith('sd', { agentId: 'agent-1', cameraId: 'camera-1' });
  });
  it.each(['denied', 'unavailable'])('limits a %s backup-preview warning to that connection without requesting tickets', async failure => {
    if (failure === 'denied') admissionFetch.mockResolvedValue(response(false));
    else admissionFetch.mockRejectedValue(new Error('IAM unavailable'));
    await render('camera-1', true, 'fallback'); await advance(60_000);
    expect(container.textContent).toContain('previewFallbackUnavailable');
    expect(container.textContent).not.toContain('previewAccessDenied');
    expect(ticket).not.toHaveBeenCalled(); expect(socket).not.toHaveBeenCalled();
  });
  it('removes an old admission warning when preview demand stops', async () => {
    admissionFetch.mockResolvedValue(response(false)); await render();
    expect(container.textContent).toContain('previewAccessDenied');
    await render('camera-1', false);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(ticket).not.toHaveBeenCalled(); expect(socket).not.toHaveBeenCalled();
  });
  it('keeps fallback denial separate from live playback and hides it when live video connects', async () => {
    admissionFetch.mockResolvedValue(response(false));
    await act(async () => { root.render(React.createElement(SdPlaybackSurface, { cameraId: 'camera-1', agentId: 'agent-1' })); });
    await advance(3000);
    expect(container.textContent).toContain('previewFallbackUnavailable');
    expect(container.textContent).not.toContain('previewAccessDenied');
    expect(ticket).not.toHaveBeenCalled(); expect(socket).not.toHaveBeenCalled();
    await act(async () => { mockPlaybackState?.('connected'); });
    expect(container.querySelector('[data-testid="sd-jpeg-player"]')?.classList.contains('invisible')).toBe(true);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });
  it('preserves scoped camera A admission and does not ticket denied camera B', async () => {
    admissionFetch.mockImplementation(async (url: string) => response(url.endsWith('camera-1'), url.endsWith('camera-1') ? 'camera-1' : 'camera-2'));
    await render(); expect(ticket).toHaveBeenCalledTimes(1);
    await render('camera-2'); await advance(60_000); expect(ticket).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('previewAccessDenied');
  });
  it('stops a retry when current camera grant is revoked', async () => {
    await render(); admissionFetch.mockResolvedValue(response(false)); await advance(1500); await advance(60_000);
    expect(ticket).toHaveBeenCalledTimes(1); expect(admissionFetch).toHaveBeenCalledTimes(2);
  });
  it('closes an active consumer when refreshed access returns camera denial', async () => {
    ticket.mockResolvedValue('fixture-ticket'); await render(); expect(socket).toHaveBeenCalledTimes(1);
    admissionFetch.mockResolvedValue(response(false)); access(); await render();
    expect(close).toHaveBeenCalledTimes(1); expect(ticket).toHaveBeenCalledTimes(1);
  });
  it.each(['error', 'http-error', 'wrong-camera', 'wrong-actor'])('reports %s as unavailable rather than denial or permission', async failure => {
    if (failure === 'error') admissionFetch.mockRejectedValue(new Error('IAM unavailable'));
    else if (failure === 'http-error') admissionFetch.mockResolvedValue({ ok: false, status: 503 });
    else admissionFetch.mockResolvedValue(response(true, failure === 'wrong-camera' ? 'foreign-camera' : 'camera-1', failure === 'wrong-actor' ? 'foreign-actor' : 'fixture'));
    await render(); await advance(60_000); expect(ticket).not.toHaveBeenCalled();
    expect(container.textContent).toContain('previewAccessUnavailable'); expect(container.textContent).not.toContain('previewAccessDenied');
  });
  it('aborts and ignores late camera admission after a target change', async () => {
    let resolveFirst!: (value: Response) => void;
    admissionFetch.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveFirst = resolve; }));
    await render(); const signal = admissionFetch.mock.calls[0][1].signal as AbortSignal;
    admissionFetch.mockResolvedValue(response(false, 'camera-2')); await render('camera-2'); expect(signal.aborted).toBe(true);
    await act(async () => { resolveFirst(response(true)); }); expect(ticket).not.toHaveBeenCalled();
  });
  it('aborts and ignores late admission after an actor or tenant change', async () => {
    let resolveFirst!: (value: Response) => void;
    admissionFetch.mockImplementationOnce(() => new Promise<Response>(resolve => { resolveFirst = resolve; }));
    await render(); session('tenant-b', 'new-session'); access(false, 'new-actor');
    admissionFetch.mockResolvedValue(response(false, 'camera-1', 'new-actor')); await render();
    await act(async () => { resolveFirst(response(true)); }); expect(ticket).not.toHaveBeenCalled();
  });
  it('discards a ticket resolving after demand ends', async () => {
    let resolveTicket!: (value: string) => void;
    ticket.mockReturnValue(new Promise<string>(resolve => { resolveTicket = resolve; }));
    await render(); await render('camera-1', false);
    await act(async () => { resolveTicket('fixture-ticket'); }); expect(socket).not.toHaveBeenCalled();
  });

  const bitmapSurface = () => {
    const pixels = new WeakMap<HTMLCanvasElement, string>();
    const draw = jest.fn();
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function(this: HTMLCanvasElement) {
      const canvas = this;
      return {
        drawImage: (bitmap: { marker: string }) => { pixels.set(canvas, bitmap.marker); draw(canvas, bitmap.marker); },
        getImageData: () => ({ data: new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]) }),
      } as unknown as CanvasRenderingContext2D;
    });
    const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!;
    jest.spyOn(HTMLCanvasElement.prototype, 'width', 'set').mockImplementation(function(this: HTMLCanvasElement, value: number) {
      pixels.delete(this); width.set!.call(this, value);
    });
    jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function(this: HTMLCanvasElement) {
      return `data:image/png;base64,${pixels.get(this) ?? ''}`;
    });
    const decoded = (marker: string) => ({ width: 2, height: 1, marker, close: jest.fn() });
    const decode = jest.fn().mockResolvedValue(decoded('old-frame'));
    globalThis.createImageBitmap = decode as typeof createImageBitmap;
    ticket.mockResolvedValue('fixture-ticket');
    return { pixels, draw, decode, decoded };
  };
  const sendFrame = () => {
    const consumer = socket.mock.results[socket.mock.results.length - 1].value as {
      onmessage: (event: { data: Blob }) => Promise<void>;
    };
    return consumer.onmessage({ data: new Blob(['synthetic-frame']) });
  };
  it.each(['actor', 'tenant', 'camera', 'denied'])('clears already-painted pixels and discards a pending frame across %s boundary', async boundary => {
    const surface = bitmapSurface(); await render();
    await act(async () => { await sendFrame(); });
    const oldCanvas = container.querySelector('canvas')!;
    expect(surface.pixels.get(oldCanvas)).toBe('old-frame');
    expect((await capture!())?.imageBase64).toBe('old-frame');
    let resolveBitmap!: (value: ReturnType<typeof surface.decoded>) => void;
    surface.decode.mockImplementationOnce(() => new Promise(resolve => { resolveBitmap = resolve; }));
    let pending!: Promise<void>;
    await act(async () => { pending = sendFrame(); });
    if (boundary === 'actor') { access(false, 'new-actor'); session('tenant-a', 'new-session'); }
    if (boundary === 'tenant') session('tenant-b', 'new-session');
    if (boundary === 'denied') access();
    const target = boundary === 'camera' ? 'camera-2' : 'camera-1';
    admissionFetch.mockResolvedValue(response(false, target, boundary === 'actor' ? 'new-actor' : 'fixture'));
    await render(target);
    const currentCanvas = container.querySelector('canvas')!;
    expect(currentCanvas.width).toBe(0); expect(surface.pixels.get(currentCanvas)).toBeUndefined();
    expect(await capture!()).toBeNull();
    const late = surface.decoded('late-old-frame');
    await act(async () => { resolveBitmap(late); await pending; });
    expect(late.close).toHaveBeenCalledTimes(1);
    expect(surface.draw.mock.calls.some(([, marker]) => marker === 'late-old-frame')).toBe(false);
    expect(surface.pixels.get(currentCanvas)).toBeUndefined(); expect(await capture!()).toBeNull();
    expect(container.querySelector('[data-sd-jpeg-status="empty"]')).not.toBeNull();
  });
  it('does not paint a cached frame before admission or on the inactive early-return path', async () => {
    const surface = bitmapSurface(); await render(); await act(async () => { await sendFrame(); });
    await render('camera-1', false); expect(await capture!()).toBeNull();
    expect(surface.decode).toHaveBeenCalledTimes(1);
    admissionFetch.mockImplementationOnce(() => new Promise(() => undefined)); await render();
    expect(surface.decode).toHaveBeenCalledTimes(1); expect(await capture!()).toBeNull();
    admissionFetch.mockResolvedValue(response(false)); access(); await render();
    expect(surface.decode).toHaveBeenCalledTimes(1); expect(await capture!()).toBeNull();
  });
  it('invalidates a cached deferred decode when demand ends and never restores capture', async () => {
    const surface = bitmapSurface(); await render(); await act(async () => { await sendFrame(); });
    await render('camera-1', false);
    let resolveBitmap!: (value: ReturnType<typeof surface.decoded>) => void;
    surface.decode.mockImplementationOnce(() => new Promise(resolve => { resolveBitmap = resolve; }));
    await render(); expect(surface.decode).toHaveBeenCalledTimes(2);
    await render('camera-1', false);
    const late = surface.decoded('late-cache-frame');
    await act(async () => { resolveBitmap(late); });
    expect(late.close).toHaveBeenCalledTimes(1); expect(await capture!()).toBeNull();
    expect(surface.draw.mock.calls.some(([, marker]) => marker === 'late-cache-frame')).toBe(false);
  });
});
