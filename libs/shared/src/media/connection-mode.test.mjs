import assert from 'node:assert/strict';
import test from 'node:test';
import { connectionMode, selectedIceRoute } from '../../dist/media/connection-mode.js';

function stats(local = 'host', remote = 'host') {
  return [
    { id: 'transport', type: 'transport', selectedCandidatePairId: 'active' },
    {
      id: 'active',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'local',
      remoteCandidateId: 'remote',
    },
    { id: 'local', type: 'local-candidate', candidateType: local },
    { id: 'remote', type: 'remote-candidate', candidateType: remote },
    // A succeeded alternative listed last is NOT the selected route.
    {
      id: 'unused',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'relay',
      remoteCandidateId: 'remote',
    },
    { id: 'relay', type: 'local-candidate', candidateType: 'relay' },
  ];
}

test('origin and selected pair together determine all four video labels', () => {
  assert.equal(connectionMode('connector', stats()), 'P2P · Direct');
  assert.equal(connectionMode('connector', stats('host', 'relay')), 'P2P · TURN relay');
  assert.equal(connectionMode('cloud', stats('srflx')), 'Cloud relay');
  assert.equal(connectionMode('cloud', stats('relay')), 'Cloud relay · TURN');
});

test('selected peer-reflexive candidate derived from TURN remains a relay', () => {
  const routed = stats('prflx', 'host');
  routed.find((entry) => entry.id === 'local').relayProtocol = 'tcp';
  routed.find((entry) => entry.id === 'local').url = 'turn:relay.example:3478?transport=tcp';
  assert.equal(connectionMode('cloud', routed), 'Cloud relay · TURN');
  assert.equal(connectionMode('connector', routed), 'P2P · TURN relay');
  routed.find((entry) => entry.id === 'local').url = 'stun:relay.example:3478';
  assert.equal(selectedIceRoute(routed), 'direct');
});

test('missing selection, missing candidates, and stale selected references remain unknown', () => {
  assert.equal(selectedIceRoute(stats().slice(1)), 'unknown');
  assert.equal(selectedIceRoute(stats().filter((entry) => entry.id !== 'remote')), 'unknown');
  const stale = stats();
  stale[0].selectedCandidatePairId = 'gone';
  stale[1].nominated = true;
  assert.equal(selectedIceRoute(stale), 'unknown');
  assert.equal(connectionMode('cloud', undefined), 'Connection mode unknown');
});

test('native nominated pair is accepted only when unambiguous and succeeded', () => {
  const native = stats().slice(1);
  native[0].nominated = true;
  assert.equal(selectedIceRoute(native), 'direct');
  native.find((entry) => entry.id === 'unused').nominated = true;
  assert.equal(selectedIceRoute(native), 'unknown');
});

test('route changes and loss of statistics replace the preceding label', () => {
  const active = stats();
  assert.equal(
    connectionMode('connector', new Map(active.map((entry) => [entry.id, entry]))),
    'P2P · Direct',
  );
  active[0].selectedCandidatePairId = 'unused';
  assert.equal(connectionMode('connector', active), 'P2P · TURN relay');
  assert.equal(connectionMode('connector', []), 'Connection mode unknown');
});
