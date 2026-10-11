import { formatTimestamp } from './watchlist-utils';

it.each(['Never', 'لم يحدث بعد'])('uses the supplied missing-time label %s', (fallback) => {
  expect(formatTimestamp(undefined, fallback)).toBe(fallback);
  expect(formatTimestamp('', fallback)).toBe(fallback);
});

it('preserves valid date formatting and invalid source values', () => {
  const timestamp = '2026-10-12T10:00:00.000Z';
  expect(formatTimestamp(timestamp, 'لم يحدث بعد')).toBe(new Date(timestamp).toLocaleString());
  expect(formatTimestamp('source timestamp unavailable', 'لم يحدث بعد')).toBe('source timestamp unavailable');
});
