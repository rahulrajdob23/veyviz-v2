import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from './mobileMediaTestLoader.mjs';

const { resolveWhepRoute } = loadServiceModule('mobileWhepRouteTelemetry.ts');

function statsReport(entries) {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

test('a relayed session is reported as relayed', () => {
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'relay' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'host' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'relay');
});

test('a same-network session is reported as host', () => {
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'host' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'host' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'host');
});

test('a hole-punched session is reported as srflx', () => {
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'succeeded',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'srflx' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'srflx' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'srflx');
});

test('an unfinished negotiation is unknown, never guessed as direct', () => {
  // Reporting an in-progress pair as "host" would make the change look like it
  // worked on every session that had not yet settled.
  const stats = statsReport([
    {
      id: 'pair-1',
      type: 'candidate-pair',
      state: 'in-progress',
      localCandidateId: 'l1',
      remoteCandidateId: 'r1',
    },
    { id: 'l1', type: 'local-candidate', candidateType: 'host' },
    { id: 'r1', type: 'remote-candidate', candidateType: 'host' },
  ]);

  assert.equal(resolveWhepRoute(stats).kind, 'unknown');
});

test('an empty report is unknown', () => {
  assert.equal(resolveWhepRoute(statsReport([])).kind, 'unknown');
});
