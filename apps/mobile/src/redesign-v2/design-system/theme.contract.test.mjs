import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const theme = loadServiceModule('../redesign-v2/design-system/theme.ts');
const motion = loadServiceModule('../redesign-v2/design-system/motion.ts');

test('the default theme is light, as the design declares - never the phone scheme', () => {
  // 'Veyviz Mobile v2.dc.html' line 1071 declares defaultTheme: 'light'. The app
  // used to call useColorScheme(), so it went dark whenever the phone was.
  assert.equal(theme.DEFAULT_SCHEME, 'light');
});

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

// One family, per DESIGN_SYSTEM.md "Type": Inter everywhere, plus a monospace
// entry for plate numbers. Every weight name must match what RedesignV2App
// requests from useFonts(), or the family silently falls back to the system
// font with no error.
test('the type scale is Inter, one family, every weight named for useFonts', () => {
  const built = theme.buildTheme('light');
  // Spread into a plain object first: built.fontFamily is a value from the
  // sandboxed vm realm the loader executes theme.ts in, so its prototype
  // differs from a literal declared here and fails deepEqual's reference
  // check on the prototype even when every key and value already matches.
  assert.deepEqual(
    { ...built.fontFamily },
    {
      regular: 'Inter_400Regular',
      medium: 'Inter_500Medium',
      semibold: 'Inter_600SemiBold',
      bold: 'Inter_700Bold',
      heavy: 'Inter_800ExtraBold',
      mono: 'monospace',
    },
  );
});

// The design's own type scale table: Display 34/40 w800, Title 22/28 w700,
// Section 17/24 w700, Body 15/22 w400-500, Label 13/18 w500, Caption 11/16 w600.
test('the full type scale matches the design system table', () => {
  const built = theme.buildTheme('light');
  assert.deepEqual(
    {
      size: built.fontSize.display,
      line: built.lineHeight.display,
      weight: built.fontWeight.heavy,
    },
    { size: 34, line: 40, weight: '800' },
  );
  assert.deepEqual(
    { size: built.fontSize.title, line: built.lineHeight.title, weight: built.fontWeight.bold },
    { size: 22, line: 28, weight: '700' },
  );
  assert.deepEqual(
    { size: built.fontSize.section, line: built.lineHeight.section, weight: built.fontWeight.bold },
    { size: 17, line: 24, weight: '700' },
  );
  assert.deepEqual(
    { size: built.fontSize.body, line: built.lineHeight.body },
    { size: 15, line: 22 },
  );
  assert.deepEqual(
    { size: built.fontSize.label, line: built.lineHeight.label, weight: built.fontWeight.medium },
    { size: 13, line: 18, weight: '500' },
  );
  assert.deepEqual(
    {
      size: built.fontSize.caption,
      line: built.lineHeight.caption,
      weight: built.fontWeight.semibold,
    },
    { size: 11, line: 16, weight: '600' },
  );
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

test('Arabic delegates shaping to platform system fonts while English retains packaged Inter', () => {
  assert.equal(theme.resolveFontFamily('en').regular, 'Inter_400Regular');
  for (const family of Object.values(theme.resolveFontFamily('ar'))) assert.equal(family, undefined);
  assert.deepEqual(Object.keys(theme.resolveFontFamily('en')).sort(), Object.keys(theme.resolveFontFamily('ar')).sort());
});
