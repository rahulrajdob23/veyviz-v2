import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { calendarDay, localizedNumber, localizedClock, localizedCalendarDate } =
  loadServiceModule('../redesign-v2/state/localizedFormatting.ts');

test('calendar comparison uses Gregorian civil days independently of clock offsets and locale digits', () => {
  const before = new Date('2026-03-28T23:30:00.000Z');
  const after = new Date('2026-03-29T22:30:00.000Z');
  assert.equal(calendarDay(after, 'Europe/London') - calendarDay(before, 'Europe/London'), 1);
  const instant = new Date('2026-12-31T20:00:00.000Z');
  assert.equal(calendarDay(instant, 'Asia/Kolkata') - calendarDay(instant, 'UTC'), 1);
  assert.equal(calendarDay(new Date('invalid'), 'UTC'), null);
  assert.equal(calendarDay(instant, 'Mars/Olympus'), null);
});

test('display helpers keep minutes and requested region without silently replacing an invalid zone', () => {
  const date = new Date('2026-07-24T12:04:37.000Z');
  assert.equal(localizedClock(date, { locale: 'en-US', timeZone: 'UTC' }), '12:04');
  assert.equal(localizedCalendarDate(date, { locale: 'en-GB', timeZone: 'UTC' }), '24 Jul');
  assert.equal(localizedCalendarDate(date, { locale: 'en-US', timeZone: 'UTC' }), 'Jul 24');
  assert.equal(localizedClock(date, { timeZone: 'Mars/Olympus' }), null);
  assert.equal(localizedClock(new Date('invalid')), null);
  assert.equal(localizedCalendarDate(new Date('invalid')), null);
});

test('unknown and malformed locale values preserve data meaning and cannot crash count labels', () => {
  assert.equal(localizedNumber(null, 'ar-EG'), '\u2014');
  assert.equal(localizedNumber(undefined), '\u2014');
  assert.equal(localizedNumber(Infinity), '\u2014');
  assert.equal(localizedNumber(12345, 'bad--locale'), new Intl.NumberFormat(undefined, { useGrouping: true, maximumSignificantDigits: 21 }).format(12345));
  assert.equal(localizedNumber(12.3456, 'en-US'), '12.3456');
  assert.notEqual(localizedNumber(1e-30, 'en-US'), '0');
});
