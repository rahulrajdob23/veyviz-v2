// apps/mobile/src/redesign-v2/home/records.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/home/records.ts');

// The two endpoints disagree about the same cameras: GET /cameras sends
// status: "unknown" for all five of this tenant's cameras, GET /live/cameras sends
// sourceStatus: "online" for the same five. Whichever row a caller merges the live
// answer onto, readCameraHealth must prefer the fresher sourceStatus field over the
// stale status field - this is the fix for "Home's cameras tile reads dash while Live
// reports all five online".
test('a merged row prefers the live sourceStatus over a stale status field', () => {
  assert.equal(m.readCameraHealth({ status: 'unknown', sourceStatus: 'online' }), 'online');
});

// A row that never got the live answer merged in - what HomeNavigator sends today -
// still falls back to status exactly as before, so this is not a regression for the
// case that has not been fixed yet on the caller's side.
test('a row with only the stale status field still reads through status', () => {
  assert.equal(m.readCameraHealth({ status: 'offline' }), 'offline');
});

// "unknown" is the server explicitly saying it does not know, never a fault - this must
// stay null, not be invented as 'degraded'.
test('an unrecognised status with no live answer to fall back on reads as unknown, not a fault', () => {
  assert.equal(m.readCameraHealth({ status: 'unknown' }), null);
});
