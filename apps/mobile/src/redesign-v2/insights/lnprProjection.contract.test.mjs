// apps/mobile/src/redesign-v2/insights/lnprProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/insights/lnprProjection.ts');

// F6's detail header and screen-reader label keep the full date-and-time string -
// this is the one place on screen with room for it and a single already-opened visit.
test('formatLnprOccurredAt still prints the full local date-and-time for the detail header', () => {
  const iso = '2026-07-28T15:04:12.000Z';
  const printed = m.formatLnprOccurredAt(iso);
  assert.equal(printed, new Date(iso).toLocaleString());
  assert.equal(m.formatLnprOccurredAt(null), 'Time unknown');
  assert.equal(m.formatLnprOccurredAt('not-a-date'), 'Time unknown');
});

// F5's list row and F6's entry/exit history rows must not repeat the same twenty
// character date on every row - they get the same compact age token Alerts already
// shows ("34m", "1h", "2d"), read at a glance rather than parsed.
test('formatLnprVisitAge prints the compact Alerts-style age token, not a full date', () => {
  const now = new Date('2026-07-28T15:34:12.000Z');
  assert.equal(m.formatLnprVisitAge('2026-07-28T15:00:12.000Z', now), '34m');
  assert.equal(m.formatLnprVisitAge('2026-07-28T13:00:12.000Z', now), '2h');
  assert.equal(m.formatLnprVisitAge('2026-07-26T15:00:12.000Z', now), '2d');
});

// A visit with no parseable occurredAt must never print a blank or invented age -
// same "unknown stays unknown" rule as everywhere else in this file.
test('formatLnprVisitAge never invents an age for a missing or unparseable time', () => {
  const now = new Date('2026-07-28T15:34:12.000Z');
  assert.equal(m.formatLnprVisitAge(null, now), '—');
  assert.equal(m.formatLnprVisitAge('not-a-date', now), '—');
});
