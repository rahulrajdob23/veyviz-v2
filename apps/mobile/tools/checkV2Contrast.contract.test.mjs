import assert from 'node:assert/strict';
import test from 'node:test';

import { findContrastFailures } from './checkV2Contrast.mjs';
import { loadServiceModule } from '../src/services/mobileMediaTestLoader.mjs';

// Black text on a white backdrop clears AA everywhere; used as a known-good
// fixture so a failing test in this file means the checker's logic is wrong,
// not that some unrelated palette value drifted.
const GOOD_THEME = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  surface2: '#FFFFFF',
  text: '#000000',
  text2: '#000000',
  text3: '#000000',
  primary: '#000000',
  primarySoft: '#FFFFFF',
  healthy: '#000000',
  healthySoft: '#FFFFFF',
  warning: '#000000',
  warningSoft: '#FFFFFF',
  danger: '#000000',
  dangerSoft: '#FFFFFF',
  dangerHigh: '#000000',
  dangerHighSoft: '#FFFFFF',
  intel: '#000000',
  intelSoft: '#FFFFFF',
};

test('a palette with black text on white backdrops has no failures', () => {
  assert.deepEqual(findContrastFailures({ light: GOOD_THEME, dark: GOOD_THEME }), []);
});

test('flags a text tone that fails contrast against a backdrop', () => {
  const bad = { ...GOOD_THEME, text3: '#EEEEEE' };
  const failures = findContrastFailures({ light: bad, dark: GOOD_THEME });
  assert.ok(
    failures.some((f) => f.theme === 'light' && f.token === 'text3' && f.backdrop === 'bg'),
  );
});

test('flags a status colour that fails contrast against a backdrop', () => {
  const bad = { ...GOOD_THEME, warning: '#FEFEFE' };
  const failures = findContrastFailures({ light: bad, dark: GOOD_THEME });
  assert.ok(
    failures.some((f) => f.theme === 'light' && f.token === 'warning' && f.backdrop === 'bg'),
  );
});

test('flags a status colour that fails contrast against its own soft fill', () => {
  const bad = { ...GOOD_THEME, warningSoft: '#000001' };
  const failures = findContrastFailures({ light: bad, dark: GOOD_THEME });
  assert.ok(
    failures.some(
      (f) => f.theme === 'light' && f.token === 'warning' && f.backdrop === 'warningSoft',
    ),
  );
});

test('the real v2 palette clears every AA check in both themes', () => {
  const module = loadServiceModule('../redesign-v2/design-system/tokens.ts');
  assert.deepEqual(findContrastFailures(module.palette), []);
});
