import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { formatFreshness, age, whenExact } = loadServiceModule('../redesign-v2/state/freshness.ts');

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

test('age() is the compact card form, not a sentence', () => {
  assert.equal(age('2026-07-26T11:59:30.000Z', now), 'now');
  assert.equal(age('2026-07-26T11:56:00.000Z', now), '4m');
  assert.equal(age('2026-07-26T11:00:00.000Z', now), '1h');
  assert.equal(age('2026-07-24T12:00:00.000Z', now), '2d');
});

test('age() never prints a negative number for a clock ahead of the server', () => {
  assert.equal(age('2026-07-26T12:00:30.000Z', now), 'now');
});

test('age() has one word for a missing or unparseable time', () => {
  assert.equal(age(null, now), 'Time unknown');
  assert.equal(age(undefined, now), 'Time unknown');
  assert.equal(age('not-a-date', now), 'Time unknown');
});

// Built from local-time components (not a UTC "Z" string) so the day
// boundary this test checks does not depend on the machine's timezone.
test('whenExact() names today and yesterday before it falls back to a date', () => {
  const local = new Date(2026, 6, 26, 21, 4, 37);
  const sameDay = new Date(2026, 6, 26, 9, 0);
  const dayBefore = new Date(2026, 6, 25, 21, 4);
  const twoDaysBefore = new Date(2026, 6, 24, 21, 4);

  assert.equal(whenExact(sameDay.toISOString(), local), `Today \u00b7 ${pad(sameDay)}`);
  assert.equal(whenExact(dayBefore.toISOString(), local), `Yesterday \u00b7 ${pad(dayBefore)}`);
  assert.equal(
    whenExact(twoDaysBefore.toISOString(), local),
    `24 Jul \u00b7 ${pad(twoDaysBefore)}`,
  );
});

test('whenExact() never shows seconds and has one word for a missing time', () => {
  const local = new Date(2026, 6, 26, 21, 4, 37);
  assert.doesNotMatch(whenExact(local.toISOString(), local), /:\d{2}:\d{2}/);
  assert.equal(whenExact(null, local), 'Time unknown');
  assert.equal(whenExact(undefined, local), 'Time unknown');
  assert.equal(whenExact('not-a-date', local), 'Time unknown');
});

function pad(d) {
  const two = (n) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}
