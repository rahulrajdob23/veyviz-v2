import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveResourceState, formatCountLabel, statusForError } = loadServiceModule(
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
  assert.equal(state.stale, true);
  assert.deepEqual(state.data, [1]);
});

test('a capped list can admit it is out of date as well as incomplete', () => {
  // The single status can only say one of the two, and 'partial' wins, so a
  // capped list had no way at all to tell the owner its numbers were old.
  const state = resolveResourceState({
    result: { ok: true, data: [1, 2, 3] },
    truncation: { shown: 3, capped: true },
    isStale: true,
  });
  assert.equal(state.status, 'partial');
  assert.equal(state.stale, true);
  assert.deepEqual(JSON.parse(JSON.stringify(state.truncated)), { shown: 3 });
});

test('a fresh capped list is not marked out of date', () => {
  const state = resolveResourceState({
    result: { ok: true, data: [1] },
    truncation: { shown: 1, capped: true },
  });
  assert.equal(state.stale, false);
});

test('an expired session outranks keeping data, a server hiccup does not', () => {
  // useResource asks this classifier whether a failed refresh may keep the rows
  // already on screen. Only a plain 'error' may; anything that needs the owner
  // to act - sign in again, no permission, not switched on - has to take over.
  const classify = (status) =>
    statusForError({ code: 'x', message: 'failed', retryable: true, status });
  assert.equal(classify(401), 'reauthenticate');
  assert.equal(classify(403), 'denied');
  assert.equal(classify(500), 'error');
  assert.equal(statusForError({ code: 'request_failed', message: 'm', retryable: true }), 'error');
});

test('updated terms are their own answer, not a server fault the owner cannot act on', () => {
  // Classed as 'error' this was two lies at once: it blamed Veyviz for a hold
  // the owner can lift themselves, and - because only 'error' may keep the last
  // rows (see useResource keepLastGood) - it left the previous numbers on
  // screen looking current while the account was actually gated.
  const byStatus = statusForError({ code: 'x', message: 'failed', retryable: false, status: 428 });
  assert.equal(byStatus, 'terms');
  // Payloads that carry the reason but no HTTP status classify the same way.
  assert.equal(
    statusForError({ code: 'LEGAL_ACCEPTANCE_REQUIRED', message: 'm', retryable: false }),
    'terms',
  );
});

test('unknown never renders as zero', () => {
  assert.equal(formatCountLabel(null), '\u2014');
  assert.equal(formatCountLabel(undefined), '\u2014');
  assert.equal(formatCountLabel(0), '0');
  assert.equal(formatCountLabel(12), '12');
});

test('count labels use the requested locale without changing the count or its unavailable state', () => {
  assert.equal(formatCountLabel(1234567, 'en-IN'), '12,34,567');
  assert.equal(formatCountLabel(1234567, 'en-US'), '1,234,567');
  assert.equal(formatCountLabel(12345, 'ar-EG'), '\u0661\u0662\u066c\u0663\u0664\u0665');
  assert.equal(formatCountLabel(12345, 'ar-EG-u-nu-latn'), '12,345');
  assert.equal(formatCountLabel(0, 'en-IN'), '0');
  assert.equal(formatCountLabel(-0, 'en-US'), '0');
  assert.equal(formatCountLabel(null, 'ar-EG'), '\u2014');
  assert.equal(formatCountLabel(Number.NaN, 'en-IN'), '\u2014');
  assert.equal(formatCountLabel(Number.POSITIVE_INFINITY, 'en-US'), '\u2014');
  assert.equal(formatCountLabel(12.3456, 'en-US'), '12.3456');
  assert.notEqual(formatCountLabel(1e-30, 'en-US'), '0');
});
