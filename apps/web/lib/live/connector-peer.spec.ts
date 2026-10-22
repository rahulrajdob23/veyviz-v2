import { connectorIceConfiguration, openConnectorPeer, presentConnectorFrame } from './connector-peer';

describe('browser connector media session', () => {
  it('never offers TURN candidates for P2P and requires relay candidates for TURN', () => {
    const servers = [{ urls: ['stun:media.example', 'turn:media.example'], username: 'u', credential: 'c' }];
    expect(connectorIceConfiguration(servers, 'p2p')).toEqual({ iceServers: [{ urls: ['stun:media.example'] }], iceTransportPolicy: 'all' });
    expect(connectorIceConfiguration(servers, 'turn')).toEqual({ iceServers: servers, iceTransportPolicy: 'relay' });
  });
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

  it.each([
    { variant: 'sd', route: 'p2p', policyRevision: 1 },
    { variant: 'hd_source', route: 'turn', policyRevision: 1 },
    { variant: 'hd_source', route: 'p2p', policyRevision: 2 },
  ])('rejects a ticket that switches the authorized target: %j', async (changed) => {
    class Peer {
      iceGatheringState = 'complete';
      localDescription = { sdp: 'v=0\r\n' };
      addTransceiver() {}
      createOffer = async () => this.localDescription;
      setLocalDescription = async () => {};
      close = jest.fn();
    }
    Object.assign(global, {
      RTCPeerConnection: Peer,
      document: { createElement: () => ({ play: async () => {}, srcObject: null }) },
    });
    Object.defineProperty(global, 'crypto', { value: { randomUUID: () => 'session' }, configurable: true });
    global.fetch = jest.fn(async () => Response.json({ data: { ticket: 'ticket', target: {
      agentId: 'box', cameraId: 'cam', resourceId: 'box-cam', ...changed,
    } } }));
    await expect(openConnectorPeer({
      agentId: 'box', cameraId: 'cam', variant: 'hd_source', route: 'p2p', policyRevision: 1,
      iceServers: [], signal: new AbortController().signal, onFailure: jest.fn(),
    })).rejects.toThrow('Connector ticket target changed');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('does not send an empty or direct-only offer for a TURN attempt', async () => {
    class Peer {
      iceGatheringState = 'complete';
      localDescription = { sdp: 'v=0\r\na=candidate:1 1 udp 1 192.0.2.1 5000 typ host\r\n' };
      addTransceiver() {}
      createOffer = async () => this.localDescription;
      setLocalDescription = async () => {};
      close = jest.fn();
    }
    Object.assign(global, {
      RTCPeerConnection: Peer,
      document: { createElement: () => ({ play: async () => {}, srcObject: null }) },
      fetch: jest.fn(),
    });
    Object.defineProperty(global, 'crypto', { value: { randomUUID: () => 'session' }, configurable: true });
    await expect(openConnectorPeer({
      agentId: 'box', cameraId: 'cam', variant: 'hd_source', route: 'turn', policyRevision: 1,
      iceServers: [{ urls: 'turn:media.example' }], signal: new AbortController().signal, onFailure: jest.fn(),
    })).rejects.toThrow('Relay candidate unavailable');
    expect(global.fetch).not.toHaveBeenCalled();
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
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    global.fetch = jest.fn(async (path, init) => {
      const body = JSON.parse(String(init?.body));
      calls.push({ path: String(path), body });
      if (String(path).endsWith('connector-access'))
        return Response.json({
          data: {
            ticket: 'scoped-ticket',
            target: { agentId: 'box', cameraId: 'cam-05', resourceId: 'box-cam-05', variant: 'hd_source', route: 'p2p', policyRevision: 1 },
          },
        });
      if (String(path).endsWith('/offer')) return Response.json({ answer: { sdp: 'v=0\r\n' } });
      return Response.json({ ok: true });
    });
    const opened = openConnectorPeer({
      agentId: 'box',
      cameraId: 'cam-05',
      variant: 'hd_source',
      route: 'p2p',
      policyRevision: 1,
      iceServers: [{ urls: 'stun:turn.example' }],
      signal: new AbortController().signal,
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
    for (const call of calls) {
      expect(call.body).toMatchObject({ variant: 'hd_source', route: 'p2p', policyRevision: 1 });
    }
    expect(candidate.peer.close).toHaveBeenCalledTimes(1);
  });
});
