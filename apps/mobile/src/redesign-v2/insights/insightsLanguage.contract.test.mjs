import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const projection = loadServiceModule('../redesign-v2/insights/operatorFactsProjection.ts');

test('Arabic language tags select the existing Arabic catalog independently of layout direction', () => {
  for (const locale of ['ar', 'ar-EG', 'ar-SA-u-nu-latn', 'ar-Arab-AE', 'AR-EG']) {
    assert.equal(projection.resolveInsightsLanguage(locale, false), 'ar');
    assert.equal(projection.resolveInsightsLanguage(locale, true), 'ar');
  }
});

test('unsupported RTL languages use the English fallback rather than unrelated Arabic copy', () => {
  for (const locale of ['he-IL', 'fa-IR', 'ur-PK', 'en-US', 'fr-FR', '', 'arn-CL', 'arbitrary']) {
    assert.equal(projection.resolveInsightsLanguage(locale, true), 'en');
    assert.equal(projection.resolveInsightsLanguage(locale, false), 'en');
  }
});

test('a missing locale uses the actual resolved device language rather than RTL alone', () => {
  for (const [locale, expected] of [['ar-EG', 'ar'], ['he-IL', 'en'], ['fa-IR', 'en'], ['en-US', 'en']]) {
    const device = loadServiceModule('../redesign-v2/insights/operatorFactsProjection.ts', {
      globals: {
        Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ locale }) }) },
      },
    });
    assert.equal(device.resolveInsightsLanguage(undefined, true), expected);
    assert.equal(device.resolveInsightsLanguage(), expected);
  }
});

test('an explicit locale keeps precedence over the resolved device locale', () => {
  const device = loadServiceModule('../redesign-v2/insights/operatorFactsProjection.ts', {
    globals: {
      Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ locale: 'ar-EG' }) }) },
    },
  });
  assert.equal(device.resolveInsightsLanguage('en-GB', true), 'en');
  assert.equal(device.resolveInsightsLanguage('he-IL', true), 'en');
  assert.equal(device.resolveInsightsLanguage('ar-SA', false), 'ar');
});
