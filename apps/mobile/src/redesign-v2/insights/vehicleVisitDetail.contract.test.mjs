// apps/mobile/src/redesign-v2/insights/vehicleVisitDetail.contract.test.mjs
//
// Source-level, like ../live/liveNavigator.contract.test.mjs: what is under test
// is which sentence a screen is allowed to print, and the render suite that could
// mount it needs native modules this gate does not have.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function source(name) {
  return readFileSync(new URL(name, import.meta.url), 'utf8');
}

// The repeat defect this whole track exists to catch, found here on the page an
// owner opens to see where else a plate has been seen. A failed history read
// arrived as an empty array and the screen answered "No other visits are
// recorded for this vehicle yet." - a fact the app did not have. Same shape and
// same fix as ../live/cameraDetailProjection.ts's `unavailable`.
test('a failed visit-history read is carried to the screen, not flattened into []', () => {
  const hook = source('./useVehicleVisitDetail.ts');
  assert.match(hook, /historyUnavailable: boolean;/);
  assert.match(hook, /historyUnavailable: !historyResult\.ok,/);
});

test('the "no other visits" sentence is only printed when the read succeeded', () => {
  const screen = source('./VehicleVisitDetailScreen.tsx');
  assert.match(
    screen,
    /model\.historyUnavailable\s*\?[\s\S]{0,120}could not be loaded[\s\S]{0,120}:\s*'No other visits are recorded/,
  );
});
