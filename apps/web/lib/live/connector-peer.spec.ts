import { openConnectorPeer, presentConnectorFrame } from './connector-peer';

describe('browser connector media session', () => {
  it('keeps handover pending until a displayed frame and restores the old stream on timeout', async () => {
    jest.useFakeTimers();
    const previous = {} as MediaStream;
    const next = {} as MediaStream;
    let frame: (() => void) | undefined;
    const video = {
      srcObject: previous,
      play: jest.fn(async () => {}),
      requestVideoFrameCallback: jest.fn((callback) => {
        frame = callback;
        return 1;
      }),
      cancelVideoFrameCallback: jest.fn(),
    } as unknown as HTMLVideoElement;
    let displayed = false;
    const pending = presentConnectorFrame(video, next, new AbortController().signal).then(() => {
      displayed = true;
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(displayed).toBe(false);
    frame?.();
    await pending;
    expect(displayed).toBe(true);
    video.srcObject = previous;
    const failed = presentConnectorFrame(video, next, new AbortController().signal);
    const rejection = expect(failed).rejects.toThrow('Displayed frame unavailable');
    await jest.advanceTimersByTimeAsync(1000);
    await rejection;
    expect(video.srcObject).toBe(previous);
  });
  const originals = {
    document: global.document,
    peer: global.RTCPeerConnection,
    fetch: global.fetch,
    crypto: global.crypto,
  };
  afterEach(() => {
    Object.assign(global, {
      document: originals.document,
      RTCPeerConnection: originals.peer,
      fetch: originals.fetch,
    });
    Object.defineProperty(global, 'crypto', { value: originals.crypto, configurable: true });
    jest.useRealTimers();
  });

  it('uses canonical ticket target, waits for advancing frames, renews without another offer, and closes', async () => {
    jest.useFakeTimers();
    let frames = 0;
    const stream = { id: 'local-media-handle' };
    class Peer {
      iceGatheringState = 'complete';
      localDescription = { sdp: 'v=0\r\na=candidate:complete\r\n' };
      ontrack?: (event: { streams: unknown[] }) => void;
      addTransceiver() {}
      createOffer = async () => this.localDescription;
      setLocalDescription = async () => {};
      setRemoteDescription = async () => {
        this.ontrack?.({ streams: [stream] });
      };
      getStats = async () =>
        new Map([['v', { type: 'inbound-rtp', kind: 'video', framesDecoded: (frames += 2) }]]);
      close = jest.fn();
    }
    Object.assign(global, {
      RTCPeerConnection: Peer,
      document: { createElement: () => ({ play: async () => {}, srcObject: null }) },
    });
    Object.defineProperty(global, 'crypto', {
      value: { randomUUID: () => 'session-uuid' },
      configurable: true,
    });
    const calls: Array<{ path: string; body: Record<string, unknown>; scope?: string }> = [];
    global.fetch = jest.fn(async (path, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push({ path: String(path), body, scope: (init?.headers as Record<string, string>)?.['x-veyviz-auth-scope'] });
      if (String(path).endsWith('connector-access'))
        return Response.json({
          data: {
            ticket: 'scoped-ticket',
            target: { agentId: 'box', cameraId: 'cam-05', resourceId: 'box-cam-05' },
          },
        });
      if (String(path).endsWith('/offer')) return Response.json({ answer: { sdp: 'v=0\r\n' } });
      return Response.json({ ok: true });
    });
    const opened = openConnectorPeer({
      expectedScope: 'tenant:viewer:session',
      agentId: 'box',
      cameraId: 'cam-05',
      iceServers: [{ urls: 'stun:turn.example' }],
      signal: new AbortController().signal,
      startupDeadline: performance.now() + 15000,
      onFailure: jest.fn(),
    });
    await jest.advanceTimersByTimeAsync(100);
    const candidate = await opened;
    expect(candidate.stream).toBe(stream);
    expect(calls.find((call) => call.path.endsWith('/offer'))?.body.resourceId).toBe('box-cam-05');
    await jest.advanceTimersByTimeAsync(10000);
    expect(calls.filter((call) => call.path.endsWith('/offer'))).toHaveLength(1);
    expect(calls.some((call) => call.body.action === 'renew')).toBe(true);
    candidate.close();
    await jest.advanceTimersByTimeAsync(0);
    expect(calls.some((call) => call.body.action === 'close')).toBe(true);
    expect(candidate.peer.close).toHaveBeenCalledTimes(1);
    expect(calls.every((call) => call.scope === 'tenant:viewer:session')).toBe(true);
  });

  function setup(options: {
    iceMs?: number;
    authMs?: number;
    answerMs?: number;
    offerUnavailable?: string;
    frames?: 'none' | 'frozen' | 'pending';
    ignoreAbort?: boolean;
    cookieScope?: string;
  } = {}) {
    jest.useFakeTimers();
    let frames = 0;
    let session = 0;
    const stream = {} as MediaStream;
    const peers: Peer[] = [];
    class Peer {
      iceGatheringState = options.iceMs ? 'gathering' : 'complete';
      localDescription = { sdp: 'v=0\r\n' };
      ontrack?: (event: { streams: MediaStream[] }) => void;
      addTransceiver() {}
      createOffer = async () => this.localDescription;
      setLocalDescription = async () => {};
      setRemoteDescription = jest.fn(async () => {
        this.ontrack?.({ streams: [stream] });
      });
      getStats = async () => {
        if (options.frames === 'pending') return new Promise<RTCStatsReport>(() => {});
        return new Map([['v', {
          type: 'inbound-rtp', kind: 'video',
          framesDecoded: options.frames === 'none' ? 0 : options.frames === 'frozen' ? 5 : (frames += 2),
        }]]) as RTCStatsReport;
      };
      close = jest.fn();
      constructor() {
        peers.push(this);
        if (options.iceMs) setTimeout(() => { this.iceGatheringState = 'complete'; }, options.iceMs);
      }
    }
    Object.assign(global, {
      RTCPeerConnection: Peer,
      document: { createElement: () => ({ play: async () => {}, srcObject: null }) },
    });
    Object.defineProperty(global, 'crypto', {
      value: { randomUUID: () => `00000000-0000-4000-8000-${String(++session).padStart(12, '0')}` }, configurable: true,
    });
    const calls: Array<{ path: string; body: Record<string, unknown>; scope?: string }> = [];
    global.fetch = jest.fn(async (path, init) => {
      const body = JSON.parse(String(init?.body));
      const scope = (init?.headers as Record<string, string>)?.['x-veyviz-auth-scope'];
      calls.push({ path: String(path), body, scope });
      if (options.cookieScope && scope !== options.cookieScope) {
        return Response.json({ message: 'Authenticated lifetime changed' }, { status: 409 });
      }
      const offer = String(path).endsWith('/offer');
      const delay = offer ? options.answerMs : String(path).endsWith('connector-access') ? options.authMs : 0;
      if (delay) await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        const abort = () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        if (!options.ignoreAbort) {
          if (init?.signal?.aborted) abort();
          else init?.signal?.addEventListener('abort', abort, { once: true });
        }
      });
      if (offer && options.offerUnavailable)
        return Response.json({ error: options.offerUnavailable }, { status: 503 });
      return Response.json(offer ? { answer: { sdp: 'v=0\r\n' } } : {
        data: { ticket: 'ticket', target: { agentId: 'box', cameraId: 'cam', resourceId: 'box-cam' } },
      });
    });
    const controller = new AbortController();
    const open = (startupDeadline = 15000, signal = controller.signal) => openConnectorPeer({
      expectedScope: 'tenant:viewer:session',
      agentId: 'box', cameraId: 'cam', iceServers: [{ urls: 'stun:turn.example' }],
      signal, startupDeadline, onFailure: jest.fn(),
    });
    return { calls, peers, controller, open, stream };
  }

  it('rejects a different cookie lifetime before opening connector transport', async () => {
    const fixture = setup({ cookieScope: 'tenant:other-viewer:new-session' });
    await expect(fixture.open()).rejects.toThrow('Connector request failed');
    expect(fixture.calls).toHaveLength(1);
    expect(fixture.calls[0].path).toBe('/web-api/live/connector-access');
    expect(fixture.calls[0].scope).toBe('tenant:viewer:session');
    expect(fixture.peers[0].close).toHaveBeenCalledTimes(1);
  });

  function video(previous = {} as MediaStream, play = jest.fn(async () => {})) {
    let frame: (() => void) | undefined;
    const element = {
      srcObject: previous, play,
      requestVideoFrameCallback: jest.fn((callback) => { frame = callback; return 1; }),
      cancelVideoFrameCallback: jest.fn(),
    } as unknown as HTMLVideoElement;
    return { element, previous, frame: () => frame?.() };
  }

  it.each([
    [0, 0, 0, 10000],
    [0, 1500, 2000, 9000],
  ])('accepts an 8.5s answer after %sms credentials, %sms ICE and %sms authorization', async (prepMs, iceMs, authMs, allowance) => {
    const fixture = setup({ iceMs, authMs, answerMs: 8500 });
    await jest.advanceTimersByTimeAsync(prepMs);
    const pending = fixture.open();
    await jest.advanceTimersByTimeAsync(iceMs + authMs + 8600);
    const candidate = await pending;
    const display = video();
    const shown = presentConnectorFrame(display.element, candidate.stream, fixture.controller.signal, 15000);
    await jest.advanceTimersByTimeAsync(100);
    display.frame();
    await shown;
    expect(performance.now()).toBeLessThan(15000);
    expect(fixture.calls.find((call) => call.path.endsWith('/offer'))?.body.offerTimeoutMs).toBe(allowance);
    candidate.close();
  });

  it('does not reset the caller budget after eight seconds of preparation', async () => {
    const fixture = setup({ answerMs: 8500 });
    await jest.advanceTimersByTimeAsync(8000);
    const pending = fixture.open();
    const rejection = expect(pending).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(6000);
    await rejection;
    expect(performance.now()).toBe(14000);
    expect(fixture.calls.find((call) => call.path.endsWith('/offer'))?.body.offerTimeoutMs).toBe(4500);
    expect(fixture.peers[0].close).toHaveBeenCalledTimes(1);
  });

  it.each([[2499, 10000], [2500, 10000], [2501, 9999]])(
    'clamps the signaling allowance after %sms preparation to %sms', async (prepMs, allowance) => {
      const fixture = setup();
      await jest.advanceTimersByTimeAsync(prepMs);
      const pending = fixture.open();
      await jest.advanceTimersByTimeAsync(100);
      const candidate = await pending;
      expect(fixture.calls.find((call) => call.path.endsWith('/offer'))?.body.offerTimeoutMs).toBe(allowance);
      candidate.close();
    },
  );

  it('ends an unanswered offer within the same startup budget', async () => {
    const fixture = setup({ answerMs: 60000 });
    const pending = fixture.open();
    const rejection = expect(pending).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(11500);
    await rejection;
    expect(fixture.peers[0].close).toHaveBeenCalledTimes(1);
    expect(performance.now()).toBeLessThanOrEqual(15000);
  });

  it.each([
    ['connector_not_ready', false],
    ['service_unavailable', true],
  ] as const)('handles a %s offer refusal and closes only a possibly opened session', async (offerUnavailable, close) => {
    const fixture = setup({ offerUnavailable });
    await expect(fixture.open()).rejects.toThrow('Connector request failed');
    await jest.advanceTimersByTimeAsync(0);
    expect(fixture.peers[0].close).toHaveBeenCalledTimes(1);
    expect(fixture.calls.some((call) => call.body.action === 'close')).toBe(close);
  });

  it.each(['none', 'frozen', 'pending'] as const)('rejects SDP without advancing frames (%s) at the original deadline', async (frames) => {
    const fixture = setup({ frames });
    const pending = fixture.open();
    const rejection = expect(pending).rejects.toThrow('Connector startup timed out');
    await jest.advanceTimersByTimeAsync(15000);
    await rejection;
    expect(fixture.peers[0].close).toHaveBeenCalledTimes(1);
  });

  it('cancels once and ignores a late answer without applying it to a closed peer', async () => {
    const fixture = setup({ answerMs: 8500, ignoreAbort: true });
    const pending = fixture.open();
    const rejection = expect(pending).rejects.toThrow('Cancelled');
    await jest.advanceTimersByTimeAsync(100);
    fixture.controller.abort();
    await rejection;
    await jest.advanceTimersByTimeAsync(9000);
    expect(fixture.peers[0].setRemoteDescription).not.toHaveBeenCalled();
    expect(fixture.peers[0].close).toHaveBeenCalledTimes(1);
    expect(fixture.calls.filter((call) => call.body.action === 'close')).toHaveLength(1);
  });

  it('sends one signed close for the cancelled session while a late old answer leaves its replacement untouched', async () => {
    const fixture = setup({ answerMs: 8500, ignoreAbort: true });
    const previous = fixture.open();
    const rejected = expect(previous).rejects.toThrow('Cancelled');
    await jest.advanceTimersByTimeAsync(100);
    const oldSession = fixture.calls.find((call) => call.path.endsWith('/offer'))?.body.sessionId;
    fixture.controller.abort();
    await rejected;
    const replacement = fixture.open(15000, new AbortController().signal);
    await jest.advanceTimersByTimeAsync(9000);
    const candidate = await replacement;
    const displayed = video(candidate.stream);
    expect(fixture.peers[0].setRemoteDescription).not.toHaveBeenCalled();
    expect(fixture.peers[1].setRemoteDescription).toHaveBeenCalledTimes(1);
    expect(fixture.peers[1].close).not.toHaveBeenCalled();
    expect(displayed.element.srcObject).toBe(candidate.stream);
    expect(fixture.calls.filter((call) => call.body.action === 'close').map((call) => call.body)).toEqual([
      expect.objectContaining({ sessionId: oldSession, ticket: 'ticket', resourceId: 'box-cam' }),
    ]);
    expect(fixture.calls.filter((call) => call.path.endsWith('/offer'))).toHaveLength(2);
    candidate.close();
  });

  it.each(['timeout', 'cancel'] as const)('rolls back a hanging play on %s even after the frame callback fires', async (reason) => {
    jest.useFakeTimers();
    const controller = new AbortController();
    const display = video(undefined, jest.fn(() => new Promise<void>(() => {})));
    const pending = presentConnectorFrame(display.element, {} as MediaStream, controller.signal, 15000);
    const rejection = expect(pending).rejects.toThrow(reason === 'cancel' ? 'Cancelled' : 'Displayed frame unavailable');
    display.frame();
    if (reason === 'cancel') controller.abort();
    else await jest.advanceTimersByTimeAsync(1000);
    await rejection;
    expect(display.element.srcObject).toBe(display.previous);
    expect(display.element.cancelVideoFrameCallback).toHaveBeenCalledWith(1);
    display.frame();
    expect(display.element.srcObject).toBe(display.previous);
  });

  it.each([14999, 15000, 15001])('uses the absolute presentation deadline at %sms', async (at) => {
    jest.useFakeTimers();
    await jest.advanceTimersByTimeAsync(14500);
    const display = video();
    const pending = presentConnectorFrame(display.element, {} as MediaStream, new AbortController().signal, 15000);
    const result = pending.then(() => 'shown', () => 'expired');
    await jest.advanceTimersByTimeAsync(at - 14500);
    display.frame();
    expect(await result).toBe(at < 15000 ? 'shown' : 'expired');
    if (at >= 15000) expect(display.element.srcObject).toBe(display.previous);
  });

  it('does not restore an obsolete stream over a newer handover', async () => {
    jest.useFakeTimers();
    const controller = new AbortController();
    const display = video();
    const pending = presentConnectorFrame(display.element, {} as MediaStream, controller.signal);
    const rejection = expect(pending).rejects.toThrow('Cancelled');
    const newest = {} as MediaStream;
    display.element.srcObject = newest;
    controller.abort();
    await rejection;
    expect(display.element.srcObject).toBe(newest);
  });
});
