import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));

test('wraps a native peer and forwards only retained remote streams', async () => {
  let instance;
  class FakePeerConnection {
    constructor() {
      instance = this;
    }
    listeners = new Map();
    closed = false;
    async createOffer() { return { type: 'offer', sdp: 'offer' }; }
    async setLocalDescription() {}
    async setRemoteDescription() {}
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    removeEventListener(name, listener) {
      if (this.listeners.get(name) === listener) this.listeners.delete(name);
    }
    close() { this.closed = true; }
  }

  const sourcePath = path.join(currentDir, 'mobileNativeMediaAdapter.ts');
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName: sourcePath,
  }).outputText;
  const module = { exports: {} };
  vm.runInContext(
    compiled,
    vm.createContext({ module, exports: module.exports, require: () => ({}), RTCPeerConnection: FakePeerConnection }),
    { filename: sourcePath },
  );

  const adapter = module.exports.createGlobalWhepPeerAdapter();
  assert.ok(adapter);
  assert.deepEqual(JSON.parse(JSON.stringify(await adapter.createOffer())), { type: 'offer', sdp: 'offer' });
  const streams = [];
  const unsubscribe = adapter.subscribeToRemoteStream((stream) => streams.push(stream));
  instance.listeners.get('track')({ streams: [{ id: 'remote-1' }] });
  instance.listeners.get('track')({ streams: [] });
  assert.deepEqual(streams, [{ id: 'remote-1' }]);
  unsubscribe();
  assert.equal(instance.listeners.has('track'), false);
  adapter.close();
  assert.equal(instance.closed, true);
});
