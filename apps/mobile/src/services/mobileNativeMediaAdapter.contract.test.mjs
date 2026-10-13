import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const module = loadServiceModule('mobileNativeMediaAdapter.ts');

test('global native WHEP peer creation remains disabled even when a browser peer exists', () => {
  globalThis.RTCPeerConnection = class { constructor() { throw new Error('must not construct'); } };
  try {
    assert.equal(module.createGlobalWhepPeerAdapter(), null);
  } finally {
    delete globalThis.RTCPeerConnection;
  }
});
