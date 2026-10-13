import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/more/recordingProjection.ts');

// ponytail: loadServiceModule runs the module in its own vm.createContext, so a plain
// object it returns has a different realm's Object prototype than one built in this
// file. assert.deepEqual (strict) treats that as not reference-equal even when every
// value matches. A JSON round trip rebuilds the value with this realm's prototypes.
const plain = (value) => JSON.parse(JSON.stringify(value));

test('a well formed row projects every field from the strict schema', () => {
  const item = m.projectRecording({
    id: 'rec-1',
    cameraId: 'camera-1',
    cameraName: 'Main Gate',
    startedAt: '2026-07-26T11:00:00.000Z',
    endedAt: '2026-07-26T11:05:00.000Z',
    durationSeconds: 305,
    status: 'ready',
    hasClip: true,
  });
  assert.deepEqual(plain(item), {
    id: 'rec-1',
    cameraName: 'Main Gate',
    startedAt: '2026-07-26T11:00:00.000Z',
    durationSeconds: 305,
    hasClip: true,
  });
  // `status` is deliberately absent from the model: it is free text on the wire
  // and the list row used to print it to the owner verbatim, which the language
  // rule forbids.
  assert.equal('status' in plain(item), false);
});

test('a row with no id is dropped rather than shown unopenable', () => {
  assert.equal(m.projectRecording({ cameraName: 'Main Gate' }), null);
  assert.equal(m.projectRecording(null), null);
  assert.equal(m.projectRecording('not-a-row'), null);
});

test('an unreadable camera name is null, never a fabricated placeholder string', () => {
  const item = m.projectRecording({ id: 'rec-2' });
  assert.equal(item.cameraName, null);
  assert.equal(item.startedAt, null);
  assert.equal(item.durationSeconds, null);
});

test('the availability pill answers "can I press play", in words not in a status key', () => {
  const row = { id: 'rec-9', cameraName: null, startedAt: null, durationSeconds: null };

  const ready = m.recordingAvailability({ ...row, hasClip: true });
  assert.equal(ready.label, 'Ready');
  assert.equal(ready.tone, 'healthy');

  // hasClip false cannot tell the design's "Preparing" from its "Expired", so
  // it claims neither rather than guessing one.
  const notReady = m.recordingAvailability({ ...row, hasClip: false });
  assert.equal(notReady.label, 'Not ready');
  assert.equal(notReady.tone, 'neutral');
});

test('hasClip missing defaults to false, hiding the play affordance rather than offering a clip that may not exist', () => {
  const item = m.projectRecording({ id: 'rec-3' });
  assert.equal(item.hasClip, false);
});

test('projectRecordings drops unusable rows and keeps the rest in order', () => {
  const items = m.projectRecordings([{ id: 'rec-1' }, { bad: true }, { id: 'rec-2' }]);
  assert.deepEqual(
    items.map((i) => i.id),
    ['rec-1', 'rec-2'],
  );
});

test('formatDuration renders minutes and seconds, and never fabricates a duration', () => {
  assert.equal(m.formatDuration(305), '5:05');
  assert.equal(m.formatDuration(9), '0:09');
  assert.equal(m.formatDuration(null), '\u2014');
});

test('formatDuration never goes negative even on a bad value', () => {
  assert.equal(m.formatDuration(-30), '0:00');
});

test('formatStartedAt falls back to an honest label rather than "Invalid Date"', () => {
  assert.equal(m.formatStartedAt(null), 'Time unknown');
  assert.equal(m.formatStartedAt('not-a-date'), 'Time unknown');
  assert.equal(typeof m.formatStartedAt('2026-07-26T11:00:00.000Z'), 'string');
  assert.ok(!m.formatStartedAt('2026-07-26T11:00:00.000Z').includes('Invalid'));
});

test("formatStartedAt is day-relative with no seconds, matching every other screen's timestamp", () => {
  const now = new Date(2026, 6, 28, 12, 0, 0);
  const startedAt = new Date(2026, 6, 28, 9, 41, 0);
  const yesterday = new Date(2026, 6, 27, 21, 4, 0);
  assert.equal(m.formatStartedAt(startedAt.toISOString(), now), 'Today · 09:41');
  assert.equal(m.formatStartedAt(yesterday.toISOString(), now), 'Yesterday · 21:04');
});

test('formatStartedAt names the year for a clip from an earlier year, so two clips a year apart do not read identically', () => {
  const now = new Date(2026, 6, 28, 12, 0, 0);
  const thisJuly = new Date(2026, 6, 20, 21, 4, 0);
  const lastJuly = new Date(2025, 6, 20, 21, 4, 0);
  assert.equal(m.formatStartedAt(thisJuly.toISOString(), now), '20 Jul · 21:04');
  assert.equal(m.formatStartedAt(lastJuly.toISOString(), now), '20 Jul 2025 · 21:04');
});

test('formatStartedAt crosses the New Year without mixing a relative-day word with a bare year', () => {
  const now = new Date(2026, 0, 1, 10, 0, 0);
  const yesterday = new Date(2025, 11, 31, 21, 4, 0);
  const earlierInDecember = new Date(2025, 11, 29, 21, 4, 0);
  // 'Yesterday' already says which day this is - stapling '2025' onto it reads
  // as a garbled date, not extra information, so the year is dropped here.
  assert.equal(m.formatStartedAt(yesterday.toISOString(), now), 'Yesterday · 21:04');
  // Anything further back still gets the plain 'DD Mon' form, and it is from
  // an earlier calendar year than 'now', so the year is still named.
  assert.equal(m.formatStartedAt(earlierInDecember.toISOString(), now), '29 Dec 2025 · 21:04');
});
