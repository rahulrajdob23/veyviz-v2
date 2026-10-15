import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { localizedNumber, localizedClock } = loadServiceModule('../redesign-v2/state/localizedFormatting.ts');

test('shared numeric and clock formatting use Arabic digits across base and regional Arabic locales', () => {
  for (const locale of ['ar', 'ar-EG', 'ar-SA']) {
    assert.equal(localizedNumber(123, locale), '١٢٣');
    assert.equal(localizedClock(new Date('2026-07-26T11:56:00.000Z'), { locale, timeZone: 'UTC' }), '١١:٥٦');
  }
});

test('explicit locale numbering preferences stay authoritative without changing numeric values', () => {
  assert.equal(localizedNumber(123, 'ar-u-nu-latn'), '123');
  assert.equal(localizedNumber(123, 'en-US'), '123');
  assert.equal(localizedNumber(null, 'ar'), '—');
});
