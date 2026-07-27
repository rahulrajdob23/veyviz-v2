import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const module = loadServiceModule('../redesign-v2/design-system/tokens.ts');

test('spacing is restricted to the eight-point scale', () => {
  assert.deepEqual(Object.values(module.spacing), [4, 8, 12, 16, 24, 32, 48, 64]);
});

test('tap targets never fall below the accessibility floor', () => {
  assert.equal(module.touch.minimum, 44);
});

test('every status colour exists in both themes', () => {
  for (const status of ['healthy', 'warning', 'danger', 'intel', 'primary']) {
    assert.equal(typeof module.palette.light[status], 'string', `light.${status}`);
    assert.equal(typeof module.palette.dark[status], 'string', `dark.${status}`);
    assert.equal(typeof module.palette.light[`${status}Soft`], 'string', `light.${status}Soft`);
    assert.equal(typeof module.palette.dark[`${status}Soft`], 'string', `dark.${status}Soft`);
  }
});

test('the light and dark palettes expose an identical token set', () => {
  assert.deepEqual(
    Object.keys(module.palette.light).sort(),
    Object.keys(module.palette.dark).sort(),
  );
});

test('type scale stays within four sizes plus display and caption', () => {
  assert.deepEqual(Object.keys(module.fontSize), [
    'caption',
    'label',
    'body',
    'section',
    'title',
    'display',
  ]);
});

// The design gate is "light and dark themes pass contrast checks". Asserting it
// here is what makes that a gate rather than a claim: the palette above was
// measured, not estimated, and three values had to move to clear this.

const AA_NORMAL_TEXT = 4.5;

function relativeLuminance(hex) {
  const raw = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => parseInt(raw.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const BACKDROPS = ['bg', 'surface', 'surface2'];
const TEXT_TOKENS = ['text', 'text2', 'text3'];
const STATUSES = ['primary', 'healthy', 'warning', 'danger', 'intel'];

test('the contrast helper agrees with the WCAG reference values', () => {
  // Black on white is exactly 21:1; identical colours are exactly 1:1.
  assert.equal(Math.round(contrastRatio('#000000', '#FFFFFF') * 100) / 100, 21);
  assert.equal(contrastRatio('#5A6472', '#5A6472'), 1);
});

for (const theme of ['light', 'dark']) {
  test(`${theme}: every text tone clears AA on every backdrop`, () => {
    const colours = module.palette[theme];
    for (const token of TEXT_TOKENS) {
      for (const backdrop of BACKDROPS) {
        const ratio = contrastRatio(colours[token], colours[backdrop]);
        assert.ok(
          ratio >= AA_NORMAL_TEXT,
          `${theme}.${token} on ${theme}.${backdrop} is ${ratio.toFixed(2)}:1, below ${AA_NORMAL_TEXT}:1`,
        );
      }
    }
  });

  test(`${theme}: every status colour clears AA on every backdrop`, () => {
    const colours = module.palette[theme];
    for (const status of STATUSES) {
      for (const backdrop of BACKDROPS) {
        const ratio = contrastRatio(colours[status], colours[backdrop]);
        assert.ok(
          ratio >= AA_NORMAL_TEXT,
          `${theme}.${status} on ${theme}.${backdrop} is ${ratio.toFixed(2)}:1, below ${AA_NORMAL_TEXT}:1`,
        );
      }
    }
  });

  test(`${theme}: every status pill clears AA against its own soft fill`, () => {
    const colours = module.palette[theme];
    for (const status of STATUSES) {
      const ratio = contrastRatio(colours[status], colours[`${status}Soft`]);
      assert.ok(
        ratio >= AA_NORMAL_TEXT,
        `${theme}.${status} on ${theme}.${status}Soft is ${ratio.toFixed(2)}:1, below ${AA_NORMAL_TEXT}:1`,
      );
    }
  });
}

test('scrim is the only non-hex colour token, and exists in both themes', () => {
  for (const theme of ['light', 'dark']) {
    for (const [token, value] of Object.entries(module.palette[theme])) {
      if (token === 'scrim') {
        assert.match(value, /^rgba\(/, `${theme}.scrim`);
      } else {
        assert.match(value, /^#[0-9A-F]{6}$/, `${theme}.${token} must be an uppercase 6-digit hex`);
      }
    }
  }
});
