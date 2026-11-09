import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { historicalIceServers } from './historical-transport-ice.js';
import type { HistoricalTransportRequest } from './historical-transport.js';

const request = (route: 'direct' | 'turn') => ({ route, command: { sessionId: 'session-a', expiresAt: 130000, leaseExpiresAt: 130000 } }) as HistoricalTransportRequest;
test('direct historical ICE uses configured STUN only and has no external fallback or TURN password', () => {
  assert.deepEqual(historicalIceServers(request('direct'), { stuns: [], turns: ['turn:relay.example:3478'], turnSecret: 'secret' }, 100000), []);
  assert.deepEqual(historicalIceServers(request('direct'), { stuns: ['stun:configured.example:3478'], turns: [], turnSecret: 'secret' }, 100000), [{ urls: ['stun:configured.example:3478'] }]);
});
test('TURN credentials are HMAC-derived and expire no later than the signed historical lease', () => {
  const [ice] = historicalIceServers(request('turn'), { stuns: [], turns: ['turn:relay.example:3478?transport=udp'], turnSecret: 'synthetic-secret' }, 100000);
  assert.equal(ice.username, '130:historical:session-a');
  assert.equal(ice.credential, createHmac('sha1', 'synthetic-secret').update(ice.username!).digest('base64'));
  assert.notEqual(ice.credential, 'synthetic-secret');
});
test('missing TURN authority, malformed URLs and expired grants fail closed', () => {
  assert.throws(() => historicalIceServers(request('turn'), { stuns: [], turns: ['turn:relay.example:3478'] }, 100000));
  assert.throws(() => historicalIceServers(request('turn'), { stuns: [], turns: ['https://attacker.example'], turnSecret: 'secret' }, 100000));
  assert.throws(() => historicalIceServers(request('turn'), { stuns: [], turns: ['turn:relay.example:3478'], turnSecret: 'secret' }, 130000));
});
