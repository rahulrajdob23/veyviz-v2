// apps/mobile/src/redesign-v2/live/liveNavigator.contract.test.mjs
//
// Source-level, like src/native/App.contract.test.mjs: what is under test is
// which controls a screen draws, and the render suite that could mount it needs
// native modules this gate does not have.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function source(name) {
  return readFileSync(new URL(name, import.meta.url), 'utf8');
}

// The More tab registers its Recordings and RecordingPlayer screens only when
// the account actually has recordings. The fullscreen player offered a
// "Recordings" action to everyone regardless, so on an account without them the
// button jumped at a route that was never mounted: pressed, and nothing at all
// happened. BASELINE-001 settled this shape - an unsupported control is removed,
// never left on screen to be pressed.
test('the fullscreen Recordings action is only drawn when the destination exists', () => {
  const screen = source('./FullscreenLiveScreen.tsx');
  assert.match(screen, /onOpenRecordings\?: \(\) => void;/);
  assert.match(screen, /\{onOpenRecordings \? \(/);

  const navigator = source('./LiveNavigator.tsx');
  assert.match(navigator, /useCapability\('recordings'\)/);
  assert.match(navigator, /onOpenRecordings=\{\s*recordingsEnabled/);
  assert.match(navigator, /:\s*undefined\s*\}/);
});

// The other half of the same fact, asserted where it is decided: if More ever
// starts registering Recordings unconditionally, the gate above becomes
// unnecessary rather than wrong, and this test is what says so.
test('the More tab still registers Recordings only behind the capability', () => {
  const more = source('../more/MoreNavigator.tsx');
  assert.match(more, /const hasRecordings = useCapability\('recordings'\);/);
  assert.match(more, /\{hasRecordings \? \(/);
});
