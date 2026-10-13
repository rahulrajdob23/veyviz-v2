import { pathToFileURL } from 'node:url';

import { loadServiceModule } from '../src/services/mobileMediaTestLoader.mjs';

const AA_NORMAL_TEXT = 4.5;

// Copied verbatim from design-system/tokens.contract.test.mjs (WCAG relative
// luminance and contrast ratio) so the enforcement gate and the unit test
// agree on the exact same maths - not a re-derivation that could drift.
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
const STATUSES = ['primary', 'healthy', 'warning', 'danger', 'intel', 'dangerHigh'];

export function findContrastFailures(palette) {
  const failures = [];
  for (const theme of Object.keys(palette)) {
    const colours = palette[theme];
    for (const token of TEXT_TOKENS) {
      for (const backdrop of BACKDROPS) {
        const ratio = contrastRatio(colours[token], colours[backdrop]);
        if (ratio < AA_NORMAL_TEXT) failures.push({ theme, token, backdrop, ratio });
      }
    }
    for (const status of STATUSES) {
      for (const backdrop of BACKDROPS) {
        const ratio = contrastRatio(colours[status], colours[backdrop]);
        if (ratio < AA_NORMAL_TEXT) failures.push({ theme, token: status, backdrop, ratio });
      }
      const softBackdrop = `${status}Soft`;
      const softRatio = contrastRatio(colours[status], colours[softBackdrop]);
      if (softRatio < AA_NORMAL_TEXT) {
        failures.push({ theme, token: status, backdrop: softBackdrop, ratio: softRatio });
      }
    }
  }
  return failures;
}

function main() {
  const module = loadServiceModule('../redesign-v2/design-system/tokens.ts');
  const failures = findContrastFailures(module.palette);
  for (const failure of failures) {
    console.error(
      `${failure.theme}.${failure.token} on ${failure.theme}.${failure.backdrop} is ` +
        `${failure.ratio.toFixed(2)}:1, below ${AA_NORMAL_TEXT}:1`,
    );
  }
  if (failures.length > 0) process.exit(1);
}

// Same cross-platform entrypoint fix as checkV2Tokens.mjs: process.argv[1] is
// a raw OS path, so it must be normalised through pathToFileURL before
// comparing to import.meta.url, or the guard never fires on Windows.
if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
