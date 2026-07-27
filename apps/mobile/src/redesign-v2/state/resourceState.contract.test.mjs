import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveResourceState, formatCountLabel } = loadServiceModule(
  '../redesign-v2/state/resourceState.ts',
);

const failure = (code, status, retryable = false) => ({
  ok: false,
  error: { code, message: 'failed', retryable, status },
});

test('a pending request is loading and never renders as empty', () => {
  const state = resolveResourceState({ result: null });
  assert.equal(state.status, 'loading');
  assert.equal(state.data, null);
});

test('offline outranks any error so the user is told the real reason', () => {
  const state = resolveResourceState({ result: failure('network', undefined), isOffline: true });
  assert.equal(state.status, 'offline');
});

test('an expired session asks to sign in again, not "denied"', () => {
  // R5 correction: a 401 means the session ended, not that access was refused.
  // Collapsing it into "denied" strands the user with no way back in.
  const state = resolveResourceState({ result: failure('unauthorized', 401) });
  assert.equal(state.status, 'reauthenticate');
});

test('permission failures are denied, not generic errors, and stay distinct from a 401', () => {
  assert.equal(resolveResourceState({ result: failure('forbidden', 403) }).status, 'denied');
});

test('absent capabilities are unavailable, not empty and not degraded', () => {
  assert.equal(resolveResourceState({ result: failure('not_found', 404) }).status, 'unavailable');
  assert.equal(resolveResourceState({ result: failure('unsupported', 501) }).status, 'unavailable');
});

test('a service failure is an error and is never presented as no data', () => {
  const state = resolveResourceState({ result: failure('upstream', 500, true) });
  assert.equal(state.status, 'error');
  assert.equal(state.data, null);
  assert.equal(state.error.retryable, true);
});

test('emptiness is only claimed when the caller proves the payload is empty', () => {
  const empty = resolveResourceState({
    result: { ok: true, data: [] },
    isEmpty: (d) => d.length === 0,
  });
  assert.equal(empty.status, 'empty');
  const ready = resolveResourceState({
    result: { ok: true, data: [1] },
    isEmpty: (d) => d.length === 0,
  });
  assert.equal(ready.status, 'ready');
});

test('a capped list reports as partial and carries what it actually showed', () => {
  const state = resolveResourceState({
    result: { ok: true, data: [1, 2, 3] },
    truncation: { shown: 3, capped: true },
  });
  assert.equal(state.status, 'partial');
  // state.truncated is built inside the vm realm the module loader runs in, so
  // its plain-object prototype differs from this file's; JSON round-trip strips
  // that before comparing, matching the idiom used by the other contract tests
  // in src/services/*.contract.test.mjs that compare vm-constructed objects.
  assert.deepEqual(JSON.parse(JSON.stringify(state.truncated)), { shown: 3 });
});

test('stale data still renders but says so', () => {
  const state = resolveResourceState({ result: { ok: true, data: [1] }, isStale: true });
  assert.equal(state.status, 'stale');
  assert.deepEqual(state.data, [1]);
});

test('unknown never renders as zero', () => {
  assert.equal(formatCountLabel(null), '\u2014');
  assert.equal(formatCountLabel(undefined), '\u2014');
  assert.equal(formatCountLabel(0), '0');
  assert.equal(formatCountLabel(12), '12');
});
