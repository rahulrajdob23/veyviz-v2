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
    location: { siteName: 'Aluva Distribution Centre' },
    startedAt: '2026-07-26T11:00:00.000Z',
    endedAt: '2026-07-26T11:05:00.000Z',
    durationSeconds: 305,
    status: 'ready',
    hasClip: true,
  });
  assert.deepEqual(plain(item), {
    id: 'rec-1',
    cameraName: 'Main Gate',
    siteName: 'Aluva Distribution Centre',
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
  assert.equal(item.siteName, null);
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

test('recording labels and duration use the requested language without changing clip availability', () => {
  const translate = (key) => ({ ready: 'جاهز', notReady: 'غير جاهز' })[key];
  assert.equal(m.recordingAvailability({ hasClip: true }, translate).label, 'جاهز');
  assert.equal(m.recordingAvailability({ hasClip: false }, translate).label, 'غير جاهز');
  assert.equal(m.recordingAvailability({ hasClip: false }, translate).tone, 'neutral');
  assert.equal(m.formatDuration(65, 'ar-EG'), '١:٠٥');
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
  const regionalDate = (date, includeYear) => new Intl.DateTimeFormat(undefined, {
    calendar: 'gregory', day: 'numeric', month: 'short', ...(includeYear ? { year: 'numeric' } : {}),
  }).format(date);
  assert.equal(m.formatStartedAt(thisJuly.toISOString(), now), `${regionalDate(thisJuly, false)} \u00b7 21:04`);
  assert.equal(m.formatStartedAt(lastJuly.toISOString(), now), `${regionalDate(lastJuly, true)} \u00b7 21:04`);
  assert.notEqual(m.formatStartedAt(thisJuly.toISOString(), now), m.formatStartedAt(lastJuly.toISOString(), now));
});

test('formatStartedAt crosses the New Year without mixing a relative-day word with a bare year', () => {
  const now = new Date(2026, 0, 1, 10, 0, 0);
  const yesterday = new Date(2025, 11, 31, 21, 4, 0);
  const earlierInDecember = new Date(2025, 11, 29, 21, 4, 0);
  // 'Yesterday' already says which day this is - stapling '2025' onto it reads
  // as a garbled date, not extra information, so the year is dropped here.
  assert.equal(m.formatStartedAt(yesterday.toISOString(), now), 'Yesterday · 21:04');
  // Anything further back still names the year through the regional date formatter.
  const earlierDate = new Intl.DateTimeFormat(undefined, {
    calendar: 'gregory', day: 'numeric', month: 'short', year: 'numeric',
  }).format(earlierInDecember);
  assert.equal(m.formatStartedAt(earlierInDecember.toISOString(), now), `${earlierDate} \u00b7 21:04`);
});

test('prior-year recording dates preserve regional order, separators and localized year digits', () => {
  const observed = '2025-07-20T21:04:37.000Z';
  const now = new Date('2026-07-28T12:00:00.000Z');
  assert.equal(m.formatStartedAt(observed, now, { locale: 'en-GB', timeZone: 'UTC' }), '20 Jul 2025 \u00b7 21:04');
  assert.equal(m.formatStartedAt(observed, now, { locale: 'en-US', timeZone: 'UTC' }), 'Jul 20, 2025 \u00b7 21:04');
  const arabic = m.formatStartedAt(observed, now, { locale: 'ar-EG', timeZone: 'UTC' });
  const expectedDate = new Intl.DateTimeFormat('ar-EG', {
    calendar: 'gregory', timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(observed));
  const expectedTime = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(observed));
  assert.equal(arabic, `${expectedDate} \u00b7 ${expectedTime}`);
  assert.match(arabic, /\u0662\u0660\u0662\u0665/);
  assert.doesNotMatch(arabic, /2025|Jul|:\d{2}:\d{2}/);
});

test('year disambiguation and relative labels use the same explicit display timezone', () => {
  const observed = '2026-01-01T01:00:00.000Z';
  const now = new Date('2026-01-02T12:00:00.000Z');
  assert.equal(m.formatStartedAt(observed, now, { locale: 'en-GB', timeZone: 'UTC' }), 'Yesterday \u00b7 01:00');
  assert.equal(m.formatStartedAt(observed, now, { locale: 'en-GB', timeZone: 'America/Los_Angeles' }), '31 Dec 2025 \u00b7 17:00');
  assert.equal(m.formatStartedAt(observed, now, { timeZone: 'Mars/Olympus' }), 'Time unknown');
  assert.equal(m.formatStartedAt(observed, new Date('invalid')), 'Time unknown');
});
