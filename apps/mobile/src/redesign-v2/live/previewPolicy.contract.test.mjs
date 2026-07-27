import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const { decidePreview, previewStatusLabel } = loadServiceModule(
  '../redesign-v2/live/previewPolicy.ts',
);

const watching = {
  visible: true,
  screenFocused: true,
  appActive: true,
  liveEnabled: true,
  streamable: true,
};

test('a tile streams only while it is genuinely being watched', () => {
  // decidePreview runs in the loader's separate vm realm, so its return value's
  // prototype differs from this file's object literal even when structurally equal.
  // Round-trip through JSON first, matching the other contract tests in this repo.
  assert.deepEqual(JSON.parse(JSON.stringify(decidePreview(watching))), {
    active: true,
    reason: 'streaming',
  });
});

test('every way of not watching stops the stream', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).active, false);
  assert.equal(decidePreview({ ...watching, screenFocused: false }).active, false);
  assert.equal(decidePreview({ ...watching, appActive: false }).active, false);
  assert.equal(decidePreview({ ...watching, liveEnabled: false }).active, false);
  assert.equal(decidePreview({ ...watching, streamable: false }).active, false);
});

test('the reason distinguishes offscreen from backgrounded, so the label can be honest', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).reason, 'offscreen');
  assert.equal(decidePreview({ ...watching, screenFocused: false }).reason, 'screen-inactive');
  assert.equal(decidePreview({ ...watching, appActive: false }).reason, 'app-background');
  assert.equal(decidePreview({ ...watching, liveEnabled: false }).reason, 'not-permitted');
  assert.equal(decidePreview({ ...watching, streamable: false }).reason, 'no-agent');
});

test('a stopped preview reads as paused and never as offline', () => {
  const label = previewStatusLabel({ active: false, reason: 'offscreen' }, 'unavailable');
  assert.equal(label.label, 'Live view paused');
  assert.notEqual(label.tone, 'danger');
});

test('a camera this client cannot stream says so, and does not blame the camera', () => {
  const label = previewStatusLabel({ active: false, reason: 'no-agent' }, 'idle');
  assert.equal(label.label, 'Live view not available');
  assert.notEqual(label.tone, 'danger');
  assert.notEqual(label.label, 'Live view paused');
});

test('a genuinely failed camera reads as unavailable', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'unavailable');
  assert.equal(label.label, 'Camera unavailable');
  assert.equal(label.tone, 'danger');
});

test('the two states the hook actually starts in read as connecting, not as failure', () => {
  // useNativeSdPreview.ts:31 initialises to { status: 'idle' }. A mapping that treats
  // anything it does not recognise as failure paints every tile red on first frame.
  for (const status of ['idle', 'connecting']) {
    const label = previewStatusLabel({ active: true, reason: 'streaming' }, status);
    assert.equal(label.label, 'Connecting', status);
    assert.notEqual(label.tone, 'danger', status);
  }
});

test('a running preview that has lost its frames reads as reconnecting', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'stale');
  assert.equal(label.label, 'Reconnecting');
  assert.equal(label.tone, 'warning');
});

test('a healthy running preview reads as live', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'live');
  assert.equal(label.label, 'Live');
  assert.equal(label.tone, 'healthy');
});

test('every member of the real status union has a label, so none can fall through', () => {
  // The union is five members (useNativeSdPreview.ts:7), not three.
  for (const status of ['idle', 'connecting', 'live', 'stale', 'unavailable']) {
    const label = previewStatusLabel({ active: true, reason: 'streaming' }, status);
    assert.ok(label.label.length > 0, status);
  }
});
