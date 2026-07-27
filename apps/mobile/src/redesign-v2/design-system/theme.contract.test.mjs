import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const theme = loadServiceModule('../redesign-v2/design-system/theme.ts');
const motion = loadServiceModule('../redesign-v2/design-system/motion.ts');

test('both schemes resolve a complete colour set', () => {
  const light = theme.buildTheme('light');
  const dark = theme.buildTheme('dark');
  assert.equal(light.scheme, 'light');
  assert.equal(dark.scheme, 'dark');
  assert.deepEqual(Object.keys(light.color).sort(), Object.keys(dark.color).sort());
  assert.notEqual(light.color.bg, dark.color.bg);
});

test('reduced motion collapses every duration to zero', () => {
  assert.equal(motion.resolveDuration(motion.duration.base, false), motion.duration.base);
  assert.equal(motion.resolveDuration(motion.duration.base, true), 0);
  assert.equal(motion.resolveDuration(motion.duration.slow, true), 0);
});

test('a theme carries the scale tokens screens need, not just colour', () => {
  const built = theme.buildTheme('light');
  assert.equal(built.touch.minimum, 44);
  assert.equal(built.spacing.md, 16);
  assert.equal(built.radius.pill, 999);
  assert.equal(built.fontSize.body, 15);
  assert.equal(built.lineHeight.body, 22);
  assert.equal(built.fontWeight.semibold, '600');
});

test('buildTheme hands out a private colour copy per call', () => {
  // Screens receive the theme object directly. If they shared one palette
  // reference, a stray mutation on one screen would repaint every other.
  const first = theme.buildTheme('dark');
  const second = theme.buildTheme('dark');
  assert.notEqual(first.color, second.color);
  first.color.bg = '#FF0000';
  assert.notEqual(second.color.bg, '#FF0000');
});
