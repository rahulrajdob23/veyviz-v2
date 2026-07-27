import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { formatFreshness } = loadServiceModule('../redesign-v2/state/freshness.ts');

const now = new Date('2026-07-26T12:00:00.000Z');

test('freshness reads in owner language, never as a timestamp', () => {
  assert.equal(formatFreshness('2026-07-26T11:59:30.000Z', now), 'Just now');
  assert.equal(formatFreshness('2026-07-26T11:56:00.000Z', now), 'Last seen 4 minutes ago');
  assert.equal(formatFreshness('2026-07-26T11:00:00.000Z', now), 'Last seen 1 hour ago');
  assert.equal(formatFreshness('2026-07-24T12:00:00.000Z', now), 'Last seen 2 days ago');
});

test('an unknown observation time is never rendered as now', () => {
  assert.equal(formatFreshness(null, now), 'Last seen \u2014 unknown');
  assert.equal(formatFreshness(undefined, now), 'Last seen \u2014 unknown');
  assert.equal(formatFreshness('not-a-date', now), 'Last seen \u2014 unknown');
});
