// apps/mobile/src/redesign-v2/live/cameraDetailProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/live/cameraDetailProjection.ts');

// ux-audit finding: a bare "-" in the Status card reads as a rendering glitch,
// not a fact. Owner must see a sentence, not a mark to decode.
test('cameraHealthLabel prints an honest sentence, not a bare dash, when health is unknown', () => {
  assert.equal(m.cameraHealthLabel(null), 'Status not reported');
  assert.equal(m.cameraHealthLabel('online'), 'Live · healthy');
});

function baseInput(overrides) {
  return {
    cameraId: 'cam-1',
    camera: { id: 'cam-1', name: 'Front Door' },
    names: { site: new Map(), zone: new Map() },
    business: null,
    alerts: [],
    alertsCapped: false,
    recordings: [],
    recordingsCapped: false,
    unavailable: [],
    ...overrides,
  };
}

// The Live tree already resolved this camera's health from a different endpoint
// before the owner opened this screen. If the detail endpoint's own row is silent,
// the screen must not contradict the tree it was just opened from.
test('projectCameraDetail falls back to the live row health when the detail row has none', () => {
  const model = m.projectCameraDetail(baseInput({ liveHealth: 'online' }));
  assert.equal(model.health, 'online');
});

// The detail endpoint's own status is ground truth for this screen when present -
// the live row is only a fallback, never an override of a real answer.
test('projectCameraDetail prefers the detail row health over the live row when both are present', () => {
  const model = m.projectCameraDetail(
    baseInput({
      camera: { id: 'cam-1', name: 'Front Door', status: 'offline' },
      liveHealth: 'online',
    }),
  );
  assert.equal(model.health, 'offline');
});

// No live row was passed at all (liveHealth omitted) - health must stay null, never
// a fabricated third value.
test('projectCameraDetail stays null when neither the detail row nor a live row has a status', () => {
  const model = m.projectCameraDetail(baseInput());
  assert.equal(model.health, null);
});
