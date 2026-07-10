import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

function loadFactory() {
  const sourcePath = path.join(currentDir, 'mobileReactNativeWebRtcAdapter.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInContext(compiled, vm.createContext({ module, exports: module.exports, require: () => ({}) }), {
    filename: sourcePath,
  });
  return module.exports.createReactNativeWebRtcVideoAdapter;
}

test('creates a native peer and exposes only an opaque stream handle to native state', async () => {
  const createAdapter = loadFactory();
  let peer;
  class FakePeer {
    constructor() { peer = this; }
    listeners = new Map();
    calls = [];
    async createOffer() { return { type: 'offer', sdp: 'offer-sdp' }; }
    async setLocalDescription(value) { this.calls.push(['local', value]); }
    async setRemoteDescription(value) { this.calls.push(['remote', value]); }
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    removeEventListener(name, listener) { if (this.listeners.get(name) === listener) this.listeners.delete(name); }
    close() { this.calls.push(['close']); }
  }
  const urls = [];
  const adapter = createAdapter({
    moduleLoader: () => ({ RTCPeerConnection: FakePeer }),
    onRemoteStreamUrl: (value) => urls.push(value),
  });
  const wrapped = adapter.createPeerConnection();
  assert.ok(wrapped);
  const unsubscribe = wrapped.subscribeToRemoteStream((stream) => adapter.videoPlayback.attachRemoteStream(stream));
  peer.listeners.get('track')({ streams: [{ toURL: () => 'stream-opaque-1' }] });
  assert.deepEqual(urls, ['stream-opaque-1']);
  await adapter.videoPlayback.detachRemoteStream();
  assert.deepEqual(urls, ['stream-opaque-1', undefined]);
  unsubscribe();
  wrapped.close();
  assert.equal(peer.listeners.size, 0);
});

test('fails closed when a remote stream has no opaque native handle', () => {
  const createAdapter = loadFactory();
  const adapter = createAdapter({
    moduleLoader: () => ({ RTCPeerConnection: class {} }),
    onRemoteStreamUrl: () => undefined,
  });
  assert.throws(() => adapter.videoPlayback.attachRemoteStream({}), /stream handle is unavailable/);
});
