// apps/mobile/src/redesign-v2/live/cameraDetailProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

const m = loadServiceModule('../redesign-v2/live/cameraDetailProjection.ts');

test('source and stream labels stay independent', () => {
  assert.equal(m.cameraHealthLabel(null), 'Not reported');
  assert.equal(m.cameraHealthLabel('online'), 'Online');
  assert.equal(m.cameraHealthLabel('offline'), 'Offline');
  assert.equal(m.cameraHealthLabel('degraded'), 'Degraded');
  assert.equal(m.cameraStreamPresentation('status_unavailable').label, 'Unavailable');
  assert.equal(m.cameraStreamPresentation('streaming').label, 'Streaming');
  assert.equal(m.cameraStreamPresentation(null).label, 'Not reported');
});

// The alert list under a camera called both Critical and High "Urgent" in the
// same red pill, so a camera holding a dozen routine High alerts read exactly
// like one holding a genuine Critical. Severity is the only classification that
// crosses the boundary onto this row, so the word is what has to separate them -
// the colour cannot, being the one signal colour blindness removes.
test('projectCameraAlert separates High from Critical instead of calling both Urgent', () => {
  const critical = m.projectCameraAlert({ id: 'a', severity: 'critical' });
  const high = m.projectCameraAlert({ id: 'b', severity: 'high' });

  assert.equal(critical.toneLabel, 'Urgent');
  assert.equal(critical.tone, 'danger');
  assert.equal(high.toneLabel, 'High priority');
  assert.equal(high.tone, 'dangerHigh');

  // Everything below the top two is unchanged.
  assert.equal(m.projectCameraAlert({ id: 'c', severity: 'medium' }).toneLabel, 'Attention');
  assert.equal(m.projectCameraAlert({ id: 'd', severity: 'low' }).toneLabel, 'Attention');
  assert.equal(
    m.projectCameraAlert({ id: 'e', severity: 'something-new' }).toneLabel,
    'Needs review',
  );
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

test('English camera detail preserves configured names even when they equal the resource reference', () => {
  for (const name of ['cam-1', '  cam-1  ', 'operator_code_01']) {
    const model = m.projectCameraDetail(baseInput({ camera: { id: 'cam-1', name } }));
    assert.equal(model.name, name);
    assert.equal(model.unnamed, false);
  }
});

test('camera alert history preserves reported workflow independently of current camera health', () => {
  const acknowledgedAt = '2026-10-14T10:15:00Z';
  const cases = [
    { status: 'open', expected: 'New' },
    { status: 'acknowledged', expected: 'Acknowledged' },
    { status: 'resolved', expected: 'Closed' },
    { status: 'new', expected: 'New' },
    { status: 'ack', expected: 'Acknowledged' },
    { status: 'closed', expected: 'Closed' },
    { status: 'open', acknowledgedAt, expected: 'Acknowledged' },
    { status: 'resolved', acknowledgedAt, expected: 'Closed' },
    { status: 'closed', acknowledgedAt, expected: 'Closed' },
    { status: null, expected: 'Status not reported' },
    { status: 'under_review', expected: 'Status not reported' },
  ];
  for (const { expected, ...metadata } of cases) {
    const model = m.projectCameraDetail(baseInput({
      liveHealth: 'online',
      streamHealth: 'streaming',
      alerts: [{ id: 'offline-event', title: 'Cameras Offline', occurredAt: '2026-10-13T10:00:00Z', ...metadata }],
    }));
    assert.equal(model.alerts[0].statusLabel, expected);
    assert.equal(model.alerts[0].status, metadata.status);
    assert.equal(model.alerts[0].acknowledgedAt, metadata.acknowledgedAt ?? null);
    assert.equal(model.alerts[0].id, 'offline-event');
    assert.equal(model.health, 'online');
    assert.equal(model.streamHealth, 'streaming');
    assert.equal(model.lastFrameAt, null);
  }
});

// A read that failed is not an empty result. useCameraDetail turns a failed
// recordings or alerts read into [] and names the source in `unavailable`, so
// without consulting that list the screen answered "No recordings for this
// camera yet." about footage it never managed to ask for - on the one screen an
// owner opens looking for evidence of an incident.
test('cameraSectionMessage says a source could not be read instead of claiming there is none', () => {
  assert.equal(
    m.cameraSectionMessage('recordings', ['recordings']),
    'Recordings could not be loaded. Pull down to try again.',
  );
  assert.equal(
    m.cameraSectionMessage('alerts', ['alerts']),
    'Recent alerts could not be loaded. Pull down to try again.',
  );

  // A source that answered, with nothing to report, still says so plainly - and
  // one source failing never silences the other.
  assert.equal(m.cameraSectionMessage('recordings', []), 'No recordings for this camera yet.');
  assert.equal(m.cameraSectionMessage('alerts', []), 'No recent alerts for this camera.');
  assert.equal(
    m.cameraSectionMessage('alerts', ['recordings', 'site names']),
    'No recent alerts for this camera.',
  );
});

// The Live tree already resolved this camera's health from a different endpoint
// before the owner opened this screen. If the detail endpoint's own row is silent,
// the screen must not contradict the tree it was just opened from.
test('projectCameraDetail falls back to the live row health when the detail row has none', () => {
  const model = m.projectCameraDetail(baseInput({ liveHealth: 'online' }));
  assert.equal(model.health, 'online');
});

// The registry answer can be stale while the live endpoint is reporting current
// source health. The Live answer must win when both are available.
test('projectCameraDetail prefers live source health over registry status', () => {
  const model = m.projectCameraDetail(
    baseInput({
      camera: { id: 'cam-1', name: 'Front Door', status: 'offline' },
      liveHealth: 'online',
    }),
  );
  assert.equal(model.health, 'online');
});

test('a fresh unknown live answer does not resurrect registry online status', () => {
  const model = m.projectCameraDetail(
    baseInput({ camera: { id: 'camera-1', status: 'online' }, liveHealth: null }),
  );
  assert.equal(model.health, null);
});

test('camera detail preserves stream health separately from source health', () => {
  const model = m.projectCameraDetail(
    baseInput({ liveHealth: 'online', streamHealth: 'status_unavailable' }),
  );
  assert.equal(model.health, 'online');
  assert.equal(model.streamHealth, 'status_unavailable');
  assert.equal(model.lastFrameAt, null);
});

// No live row was passed at all (liveHealth omitted) - health must stay null, never
// a fabricated third value.
test('projectCameraDetail stays null when neither the detail row nor a live row has a status', () => {
  const model = m.projectCameraDetail(baseInput());
  assert.equal(model.health, null);
});

test('recordings query uses the canonical registry resource ID, not the Live source ID', () => {
  assert.equal(m.recordingResourceId({ id: 'camera-1', cameraId: 'cam-01' }, 'cam-01'), 'camera-1');
  assert.equal(m.recordingResourceId({ cameraId: 'cam-01' }, 'cam-01'), 'cam-01');
});

test('camera metadata updatedAt is not presented as a last frame timestamp', () => {
  const model = m.projectCameraDetail(
    baseInput({ camera: { id: 'camera-1', updatedAt: '2026-10-13T10:00:00Z' } }),
  );
  assert.equal(model.lastFrameAt, null);
});

test('detail keeps an aged offline Hub receipt and rejects fabricated registry time', () => {
  const receipt = '2026-10-10T07:00:00.123Z';
  const model = m.projectCameraDetail(baseInput({ liveHealth: 'offline', lastFrameAt: receipt }));
  assert.equal(model.lastFrameAt, receipt);
  assert.equal(model.health, 'offline');
  for (const lastFrameAt of [undefined, null, 'invalid', '2026-02-30T00:00:00.000Z']) {
    assert.equal(m.projectCameraDetail(baseInput({ lastFrameAt,
      camera: { id: 'cam-1', updatedAt: receipt, lastFrameAt: receipt } })).lastFrameAt, null);
  }
});
