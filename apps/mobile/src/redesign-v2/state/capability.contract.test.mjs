import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resolveCapabilities } = loadServiceModule('../redesign-v2/state/capability.ts');

test('capabilities are off unless explicitly granted, so the UI fails closed', () => {
  const caps = resolveCapabilities({ granted: [] });
  assert.equal(caps.live, false);
  assert.equal(caps.lnpr, false);
  assert.equal(caps.reports, false);
});

test('granted capabilities switch on', () => {
  const caps = resolveCapabilities({ granted: ['live', 'recordings'] });
  assert.equal(caps.live, true);
  assert.equal(caps.recordings, true);
  assert.equal(caps.analytics, false);
});

test('a denied or unavailable route removes the capability even when granted', () => {
  assert.equal(resolveCapabilities({ granted: ['live'], failed: { live: 'denied' } }).live, false);
  assert.equal(
    resolveCapabilities({ granted: ['lnpr'], failed: { lnpr: 'unavailable' } }).lnpr,
    false,
  );
});

test('a transient error does not hide a capability the user really has', () => {
  assert.equal(resolveCapabilities({ granted: ['live'], failed: { live: 'error' } }).live, true);
});
