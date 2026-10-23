import assert from 'node:assert/strict';
import test from 'node:test';
import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { resources } = loadServiceModule('../redesign-v2/i18n/resources.ts');
const { t, i18n, changeAppLanguage, isolateData } = loadServiceModule('../redesign-v2/i18n/translate.ts');

function leaves(value, prefix = '') {
  return Object.entries(value).flatMap(([key, content]) => typeof content === 'string'
    ? [[`${prefix}${key}`, content]] : leaves(content, `${prefix}${key}.`));
}
const base = (key) => key.replace(/_(zero|one|two|few|many|other)$/, '');
const interpolation = (text) => [...text.matchAll(/{{-?\s*([^}, ]+)/g)].map((match) => match[1]).sort();

test('every feature has equivalent English/Arabic keys and interpolation values', () => {
  assert.deepEqual(Object.keys(resources.en).sort(), Object.keys(resources.ar).sort());
  for (const namespace of Object.keys(resources.en)) {
    const en = leaves(resources.en[namespace]);
    const ar = leaves(resources.ar[namespace]);
    assert.deepEqual([...new Set(en.map(([key]) => base(key)))].sort(), [...new Set(ar.map(([key]) => base(key)))].sort(), namespace);
    for (const [key, text] of ar) {
      assert.ok(text.trim(), `${namespace}:${key} is empty`);
      const original = en.find(([candidate]) => candidate === key)
        ?? en.find(([candidate]) => candidate === `${base(key)}_other`)
        ?? en.find(([candidate]) => base(candidate) === base(key));
      // Arabic dual/singular forms can omit the numeric interpolation they spell out.
      const actual = interpolation(text);
      const expected = interpolation(original[1]);
      for (const variable of actual) assert.ok(expected.includes(variable), `${namespace}:${key} adds ${variable}`);
      for (const variable of expected) {
        if (/_(zero|one|two)$/.test(key) && ['count', 'value', 'number', 'countLabel'].includes(variable)) continue;
        assert.ok(actual.includes(variable), `${namespace}:${key} drops ${variable}`);
      }
    }
  }
});

test('Arabic relative units use all six plural categories and natural dual forms', () => {
  for (const unit of ['minuteAgo', 'hourAgo', 'dayAgo']) {
    for (const suffix of ['zero', 'one', 'two', 'few', 'many', 'other']) assert.equal(typeof resources.ar.common[`${unit}_${suffix}`], 'string');
  }
  assert.equal(t('minuteAgo', { lng: 'ar', count: 2, value: '٢' }), 'قبل دقيقتين');
  assert.equal(t('minuteAgo', { lng: 'ar', count: 3, value: '٣' }), 'قبل ٣ دقائق');
  assert.equal(t('minuteAgo', { lng: 'ar', count: 11, value: '١١' }), 'قبل ١١ دقيقة');
  assert.equal(t('minuteAgo', { lng: 'en', count: 1, value: '1' }), '1 minute ago');
});

test('language changes update pure projections instead of freezing module-load copy', async () => {
  await changeAppLanguage('ar', 'ar-EG');
  assert.equal(t('timeUnknown'), 'الوقت غير معروف');
  await changeAppLanguage('en', 'en-GB');
  assert.equal(t('timeUnknown'), 'Time unknown');
  assert.equal(i18n.t('loading', { lng: 'unsupported' }), 'Loading');
  assert.equal(isolateData('CAM-12@site'), '\u2068CAM-12@site\u2069');
});

test('the real shared formatter localizes Arabic plural counts while keeping numeric inputs unchanged', async () => {
  await changeAppLanguage('en', 'en-US');
  const tx = i18n.getFixedT('ar', 'insights');
  const requests = [3, 11, 100].map((count) => Object.freeze({ count }));
  assert.deepEqual(requests.map((request) => tx('plates.uniqueCount', request)), ['٣ لوحات فريدة', '١١ لوحة فريدة', '١٠٠ لوحة فريدة']);
  assert.deepEqual(requests.map(({ count }) => count), [3, 11, 100]);
});

test('number interpolation follows current regional locale without stale caches and honors explicit numbering', async () => {
  const format = (number, language) => i18n.services.formatter.format(number, 'number', language);
  await changeAppLanguage('en', 'en-IN');
  assert.equal(format(1234567, 'en'), '12,34,567');
  await changeAppLanguage('en', 'en-US');
  assert.equal(format(1234567, 'en'), '1,234,567');
  assert.equal(format(3, 'ar'), '٣');
  assert.equal(format(3, 'ar-u-nu-latn'), '3');
  await changeAppLanguage('ar', 'ar-EG');
  assert.equal(format(1234, 'en-US'), '1,234');
  await changeAppLanguage('en', 'en-US');
});
