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

test('a camera the server itself reports offline reads as unavailable', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'unavailable', true);
  assert.equal(label.label, 'Camera unavailable');
  assert.equal(label.tone, 'danger');
});

test('our own video connection failing never accuses the camera of being down', () => {
  // The camera is fine; this phone could not build a session to it. Telling an owner
  // their camera is down when it is not is a false alarm in a security product, and
  // it is what this branch used to do for every transport failure.
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'unavailable');
  assert.notEqual(label.label, 'Camera unavailable');
  assert.notEqual(label.tone, 'danger');
  assert.equal(label.label, 'Unable to connect right now');
});

test('no failure copy leaks a machine term at the owner', () => {
  // Never WHEP/SDP/ICE/TURN/STUN/RTSP or a codec name - the owner sees plain English.
  // `relay` is on the list for the same reason as the rest: it is our word for
  // our plumbing. An owner who is told their "relay time" is up has been handed
  // an internal cost decision to interpret.
  const forbidden = /whep|sdp|\bice\b|turn|stun|rtsp|h264|codec|websocket|socket|relay/i;
  for (const known of [true, false]) {
    for (const status of ['idle', 'connecting', 'live', 'stale', 'unavailable', 'relay-time-up']) {
      const label = previewStatusLabel({ active: true, reason: 'streaming' }, status, known);
      assert.equal(forbidden.test(label.label), false, label.label);
    }
  }
});

test('the two states the hook actually starts in read as connecting, not as failure', () => {
  // A feed starts at 'idle' and passes through 'connecting'. A mapping that treats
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
  // The union is six members, not three.
  for (const status of ['idle', 'connecting', 'live', 'stale', 'unavailable', 'relay-time-up']) {
    const label = previewStatusLabel({ active: true, reason: 'streaming' }, status);
    assert.ok(label.label.length > 0, status);
  }
});

// A viewing that used up its allowed time is the one ending that is neither a
// failure nor a pause the owner chose. Told as a failure it sends them looking
// for a fault that is not there; told as a pause it blames them for a limit they
// were never offered a say in.
test('a viewing that reached its time limit is neither a failure nor a pause', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'relay-time-up');
  assert.equal(label.label, 'Viewing time is up');
  assert.equal(label.tone, 'neutral');
  assert.notEqual(label.label, 'Unable to connect right now');
  assert.notEqual(label.label, 'Live view paused');
  assert.notEqual(label.label, 'Reconnecting');
});

// The camera is fine, so it must not be accused - this is the same false-alarm
// trap the 'unavailable' branch already guards, on the one status where the
// session ended on purpose.
test('a viewing that reached its time limit never blames the camera', () => {
  const label = previewStatusLabel({ active: true, reason: 'streaming' }, 'relay-time-up', true);
  assert.notEqual(label.label, 'Camera unavailable');
  assert.notEqual(label.tone, 'danger');
});

// The phone runs six live streams at once. A seventh camera in front of the owner is
// not broken and was never even dialled, so neither of the two strings the tile used to
// reach for is true: "Unable to connect right now" is a false alarm, and "Live view
// paused" reads as a choice the owner made about a card they can plainly see.
test('a camera queueing for one of the six streams says so, and is never called paused', () => {
  const decision = decidePreview({ ...watching, visible: false, overBudget: true });
  assert.equal(decision.active, false);
  assert.equal(decision.reason, 'over-budget');

  const label = previewStatusLabel(decision, 'idle');
  assert.equal(label.label, 'Waiting its turn');
  assert.equal(label.tone, 'neutral');
});

// Order matters: the queue verdict has to beat 'offscreen', because the caller marks a
// camera over budget only while it is on screen. Reversing these two would send every
// queueing tile back to "Live view paused".
test('queueing beats offscreen, but a camera with no agent still says so first', () => {
  assert.equal(decidePreview({ ...watching, visible: false }).reason, 'offscreen');
  assert.equal(
    decidePreview({ ...watching, visible: false, overBudget: true, streamable: false }).reason,
    'no-agent',
  );
});
