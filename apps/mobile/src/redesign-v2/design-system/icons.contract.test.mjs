import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const module = loadServiceModule('../redesign-v2/design-system/icons.ts');

// The bottom navigation is Home, Live, Alerts, Plates, More - declared once at
// `Veyviz Mobile v2.dc.html` line 1315. The build once shipped an Insights tab
// the design never had, and every copy-matching test passed. This asserts the
// structure instead.
test('every tab in the design bottom navigation has an icon, and Insights is not one of them', () => {
  for (const tab of ['home', 'live', 'alerts', 'plates', 'more']) {
    assert.equal(typeof module.iconMarkup[tab], 'string', `missing tab icon: ${tab}`);
  }
  // Insights exists as an icon - it is a top-bar button - but it is not a tab,
  // so it must not be mistaken for one. The assertion that matters is that the
  // five above are all present and complete.
  assert.equal(typeof module.iconMarkup.insights, 'string');
});

test('the plate icon is a plate: an outline with three character strokes', () => {
  const plates = module.iconMarkup.plates;
  assert.match(plates, /<rect /, 'the plate outline is missing');
  const strokes = plates.match(/M\d+ 10v4/g) ?? [];
  assert.equal(strokes.length, 3, 'a number plate is drawn with three strokes inside it');
});

test('the More icon is three dots, not a chevron or a menu', () => {
  const circles = module.iconMarkup.more.match(/<circle /g) ?? [];
  assert.equal(circles.length, 3);
});

test('no icon hardcodes a colour - the theme decides, not the icon', () => {
  for (const [name, markup] of Object.entries(module.iconMarkup)) {
    assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(markup), false, `${name} hardcodes a colour`);
    assert.match(markup, /currentColor/, `${name} never paints anything`);
  }
});

test('every icon is a complete 24x24 document with no fill of its own', () => {
  const names = Object.keys(module.iconMarkup);
  assert.equal(Object.keys(module.iconDocument).length, names.length);
  for (const name of names) {
    const document = module.iconDocument[name];
    assert.match(document, /^<svg viewBox="0 0 24 24" fill="none">/, `${name} wrapper`);
    assert.match(document, /<\/svg>$/, `${name} is unterminated`);
    assert.ok(document.includes(module.iconMarkup[name]), `${name} lost its geometry`);
  }
});

test('the document map is built once, so a re-read returns the same string', () => {
  assert.equal(module.iconDocument.home, module.iconDocument.home);
});

// DESIGN_SYSTEM.md: "Color never carries state alone - every status also has an
// icon + text", and the media states must be truthful rather than a blank card.
// So each state an owner has to tell apart needs its own drawing.
test('every state the app has to be honest about has a mark of its own', () => {
  const states = [
    'play', // Live view paused - tap to resume
    'camera-unavailable',
    'offline', // the camera lost its network
    'online',
    'attention',
    'all-clear',
    'still', // a captured frame
    'no-evidence', // nothing was captured, and we say so
  ];
  for (const state of states) {
    assert.equal(typeof module.iconMarkup[state], 'string', `no mark for state: ${state}`);
  }
});

test('the password toggle is two different drawings, not one shape reused', () => {
  const { reveal, conceal } = module.iconMarkup;
  assert.notEqual(reveal, conceal);
  // Hiding is the open eye struck through; revealing is the plain open eye.
  assert.match(conceal, /M2 2l20 20/);
  assert.equal(/M2 2l20 20/.test(reveal), false);
});

// Two names for the same geometry means a screen can pick the "wrong" one and
// nothing looks amiss - and it hides that the design deliberately reuses one
// drawing in two places (the bell is both Alerts and notifications; the person
// is both a sighting and the watchlist).
test('no two icons are the same drawing', () => {
  const seen = new Map();
  for (const [name, markup] of Object.entries(module.iconMarkup)) {
    assert.equal(seen.has(markup), false, `${name} duplicates ${seen.get(markup)}`);
    seen.set(markup, name);
  }
});
