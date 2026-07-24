import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const module = loadServiceModule('mobileReactNativeWebRtcAdapter.ts');
const { detectNativeVideoPlaybackCapabilities, detectNegotiatedNativeVideoPlaybackCapabilities } =
  module;

test('reports codecs from the installed native receiver without handset or tenant rules', () => {
  const capabilities = detectNativeVideoPlaybackCapabilities(() => ({
    RTCRtpReceiver: {
      getCapabilities: (kind) => {
        assert.equal(kind, 'video');
        return {
          codecs: [
            { mimeType: 'video/H265' },
            { mimeType: 'video/H264' },
            { mimeType: 'video/H265' },
            { mimeType: 'video/rtx' },
          ],
        };
      },
    },
  }));

  assert.deepEqual(JSON.parse(JSON.stringify(capabilities)), {
    transport: 'webrtc',
    videoCodecs: ['h265', 'h264'],
    adaptiveDecoderFallback: true,
  });
  assert.equal(
    detectNativeVideoPlaybackCapabilities(() => ({})),
    undefined,
  );
});

test('reports H265 only when the installed PeerConnection puts H265 in its real offer', async () => {
  class CapabilityPeer {
    addTransceiver(kind, init) {
      assert.equal(kind, 'video');
      assert.equal(init.direction, 'recvonly');
    }
    async createOffer() {
      return {
        type: 'offer',
        sdp: [
          'v=0',
          'm=video 9 UDP/TLS/RTP/SAVPF 96 97',
          'a=rtpmap:96 H265/90000',
          'a=rtpmap:97 H264/90000',
          '',
        ].join('\r\n'),
      };
    }
    close() {}
  }
  const capabilities = await detectNegotiatedNativeVideoPlaybackCapabilities({
    webRtcModuleLoader: () => ({
      RTCPeerConnection: CapabilityPeer,
      RTCRtpReceiver: {
        getCapabilities: () => ({ codecs: [{ mimeType: 'video/H264' }] }),
      },
    }),
    nativeModuleLoader: () => ({
      NativeModules: {
        VeyvizMediaCapabilities: {
          getVideoDecoderCapabilities: async () => ({
            hardwareVideoCodecs: ['h265', 'h264'],
            softwareVideoCodecs: ['h265', 'h264'],
            maxDecodeWidth: 4096,
            maxDecodeHeight: 2160,
          }),
        },
      },
    }),
  });

  assert.deepEqual(JSON.parse(JSON.stringify(capabilities)), {
    transport: 'webrtc',
    videoCodecs: ['h265', 'h264'],
    adaptiveDecoderFallback: true,
    hardwareVideoCodecs: ['h265', 'h264'],
    softwareVideoCodecs: ['h265', 'h264'],
    maxDecodeWidth: 4096,
    maxDecodeHeight: 2160,
  });
});

test('does not claim direct H265 when Android can decode it but WebRTC cannot negotiate it', async () => {
  class H264OnlyPeer {
    addTransceiver() {}
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\na=rtpmap:96 H264/90000\r\n' };
    }
    close() {}
  }
  const capabilities = await detectNegotiatedNativeVideoPlaybackCapabilities({
    webRtcModuleLoader: () => ({ RTCPeerConnection: H264OnlyPeer }),
    nativeModuleLoader: () => ({
      NativeModules: {
        VeyvizMediaCapabilities: {
          getVideoDecoderCapabilities: async () => ({
            hardwareVideoCodecs: ['h265', 'h264'],
          }),
        },
      },
    }),
  });

  assert.equal(JSON.stringify(capabilities?.videoCodecs), JSON.stringify(['h264']));
  assert.equal(JSON.stringify(capabilities?.hardwareVideoCodecs), JSON.stringify(['h265', 'h264']));
});

function fakeWebRtcModule() {
  const peers = [];
  class FakeSessionDescription {
    constructor(value) {
      Object.assign(this, value);
    }
  }
  class FakePeerConnection {
    constructor(configuration) {
      this.configuration = configuration;
      this.listeners = new Map();
      this.closed = false;
      this.iceGatheringState = 'new';
      this.iceConnectionState = 'new';
      this.connectionState = 'new';
      this.stats = [];
      peers.push(this);
    }
    addTransceiver(kind, init) {
      this.transceiver = { kind, init };
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0\r\n' };
    }
    async setLocalDescription(value) {
      this.local = value;
    }
    async setRemoteDescription(value) {
      this.remote = value;
    }
    async getStats() {
      return this.stats;
    }
    addEventListener(type, listener) {
      this.listeners.set(type, listener);
    }
    removeEventListener(type, listener) {
      if (this.listeners.get(type) === listener) this.listeners.delete(type);
    }
    emitTrack(stream) {
      this.listeners.get('track')?.({ streams: [stream] });
    }
    emitConnectionState(state) {
      this.connectionState = state;
      this.iceConnectionState = state;
      this.listeners.get('connectionstatechange')?.({});
      this.listeners.get('iceconnectionstatechange')?.({});
    }
    completeIce(sdp) {
      this.localDescription = { type: 'offer', sdp };
      this.iceGatheringState = 'complete';
      this.listeners.get('icegatheringstatechange')?.({});
    }
    close() {
      this.closed = true;
    }
  }
  return {
    peers,
    module: {
      RTCPeerConnection: FakePeerConnection,
      RTCSessionDescription: FakeSessionDescription,
    },
  };
}

test('React Native WebRTC adapter creates a receive-only peer and emits only ephemeral render handles', async () => {
  const emitted = [];
  const native = fakeWebRtcModule();
  const adapter = module.createReactNativeWebRtcVideoAdapter({
    onRemoteStreamUrl: (value) => emitted.push(value),
    moduleLoader: () => native.module,
  });

  const peer = adapter.createPeerConnection([
    {
      urls: ['turn:turn.veyviz.com:3478?transport=tcp', 'https://invalid.example'],
      username: 'ephemeral-user',
      credential: 'ephemeral-credential',
    },
  ]);
  assert.ok(peer);
  assert.deepEqual(JSON.parse(JSON.stringify(native.peers[0].configuration.iceServers)), [
    {
      urls: ['turn:turn.veyviz.com:3478?transport=tcp'],
      username: 'ephemeral-user',
      credential: 'ephemeral-credential',
    },
  ]);
  assert.equal(native.peers[0].transceiver.kind, 'video');
  assert.equal(native.peers[0].transceiver.init.direction, 'recvonly');
  const offer = await peer.createOffer();
  assert.equal(offer.type, 'offer');
  assert.equal(offer.sdp, 'v=0\r\n');
  await peer.setLocalDescription({ type: 'offer', sdp: 'v=0' });
  const gathered = peer.waitForIceGatheringComplete(500);
  native.peers[0].completeIce('v=0\r\na=candidate:gathered\r\n');
  await gathered;
  assert.match(peer.getLocalDescription().sdp, /candidate:gathered/);
  await peer.setRemoteDescription({ type: 'answer', sdp: 'v=0' });
  assert.equal(native.peers[0].local.constructor.name, 'FakeSessionDescription');
  assert.equal(native.peers[0].remote.constructor.name, 'FakeSessionDescription');

  const unsubscribe = peer.subscribeToRemoteStream((stream) => {
    void adapter.videoPlayback.attachRemoteStream(stream);
  });
  native.peers[0].emitTrack({ toURL: () => 'native-stream-handle' });
  native.peers[0].stats = [
    { type: 'inbound-rtp', kind: 'video', framesDecoded: 1, bytesReceived: 4096 },
  ];
  await peer.waitForRenderableMedia(500);
  assert.deepEqual(emitted, ['native-stream-handle']);
  unsubscribe();
  native.peers[0].emitTrack({ toURL: () => 'stale-stream-handle' });
  await peer.close();
  await adapter.videoPlayback.detachRemoteStream();
  assert.equal(native.peers[0].closed, true);
  assert.deepEqual(emitted, ['native-stream-handle', undefined]);
});

test('React Native WebRTC adapter requires media stats and surfaces failed peer state', async () => {
  const native = fakeWebRtcModule();
  const adapter = module.createReactNativeWebRtcVideoAdapter({
    onRemoteStreamUrl: () => {},
    moduleLoader: () => native.module,
  });
  const peer = adapter.createPeerConnection();
  assert.ok(peer);

  native.peers[0].stats = [{ type: 'inbound-rtp', kind: 'video', bytesReceived: 100 }];
  setTimeout(() => {
    native.peers[0].stats = [{ type: 'inbound-rtp', kind: 'video', bytesReceived: 200 }];
  }, 20);
  await peer.waitForRenderableMedia(500);

  const failures = [];
  const unsubscribe = peer.subscribeToConnectionFailure((state) => failures.push(state));
  native.peers[0].emitConnectionState('disconnected');
  assert.deepEqual(
    failures,
    [],
    'transient ICE disconnects must not tear down a startup that can still recover',
  );
  native.peers[0].stats = [
    { type: 'inbound-rtp', kind: 'video', framesDecoded: 1, bytesReceived: 300 },
  ];
  await peer.waitForRenderableMedia(100);

  native.peers[0].emitConnectionState('failed');
  assert.deepEqual(failures, ['failed']);
  await assert.rejects(peer.waitForRenderableMedia(100), /failed/i);
  unsubscribe();
});

test('React Native WebRTC adapter does not treat track attachment as first-frame proof', async () => {
  const native = fakeWebRtcModule();
  const adapter = module.createReactNativeWebRtcVideoAdapter({
    onRemoteStreamUrl: () => {},
    moduleLoader: () => native.module,
  });
  const peer = adapter.createPeerConnection();
  assert.ok(peer);
  const unsubscribe = peer.subscribeToRemoteStream(() => {});
  native.peers[0].emitTrack({ toURL: () => 'track-without-media' });
  native.peers[0].stats = [
    {
      type: 'inbound-rtp',
      kind: 'video',
      framesDecoded: 0,
      framesReceived: 1,
      bytesReceived: 4096,
    },
  ];
  await assert.rejects(peer.waitForRenderableMedia(20), /timed out/i);
  unsubscribe();
});

test('React Native WebRTC adapter fails closed when the native module or stream is unavailable', async () => {
  const emitted = [];
  const adapter = module.createReactNativeWebRtcVideoAdapter({
    onRemoteStreamUrl: (value) => emitted.push(value),
    moduleLoader: () => {
      throw new Error('native module missing');
    },
  });

  assert.equal(adapter.createPeerConnection(), null);
  assert.throws(() => adapter.videoPlayback.attachRemoteStream({}), /unavailable/i);
  await adapter.videoPlayback.detachRemoteStream();
  assert.deepEqual(emitted, [undefined]);
});
