import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

// ponytail: loadServiceModule runs each module in its own vm.createContext, so a
// plain object/array it returns has a different realm's Object/Array prototype than
// one built in this file. assert.deepEqual (strict) treats that as "same structure
// but not reference-equal" even when every value matches. A JSON round trip
// rebuilds the value with this realm's own prototypes, which is all deepEqual needs.
const plain = (value) => JSON.parse(JSON.stringify(value));

const m = loadServiceModule('../redesign-v2/alerts/alertProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/alerts/records.ts');

// The real getAlerts row as projectedAlertSchema (contracts.ts:307-323) emits it,
// .strict(): exactly fifteen fields, and cameraName arrives directly.
const ALERT_ROW = {
  id: 'alert-1',
  title: 'Perimeter breach',
  typeKey: 'motion_detected',
  severity: 'critical',
  status: 'open',
  cameraId: 'cam-01',
  cameraName: 'Main Gate',
  siteId: 'site-1',
  zoneId: 'zone-1',
  occurredAt: '2026-07-26T21:04:37.000Z',
  hasPreview: true,
  hasClip: false,
};

const maps = buildNameMaps({
  cameras: [{ cameraId: 'cam-01', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Entrance' }],
});

const noNames = buildNameMaps({ cameras: [], sites: [], zones: [] });

test('the real getAlerts row survives projection with every field it actually carries', () => {
  const alert = m.projectAlert(ALERT_ROW, maps);
  assert.equal(alert.id, 'alert-1');
  assert.equal(alert.title, 'Perimeter breach');
  assert.equal(alert.severity, 'critical');
  assert.equal(alert.status, 'open');
  assert.equal(alert.cameraName, 'Main Gate');
  assert.equal(alert.location, 'HQ \u00B7 Entrance');
  assert.equal(alert.occurredAt, '2026-07-26T21:04:37.000Z');
  assert.equal(alert.hasPreview, true);
  assert.equal(alert.hasClip, false);
});

test('there is no type, alertTypeKey, category, payload, similarity, similarityThreshold or watchlistPersonId - none of them are read even when present', () => {
  const poisoned = {
    ...ALERT_ROW,
    type: 'INTRUSION',
    alertTypeKey: 'intrusion',
    category: 'security',
    payload: { foo: 'bar' },
    similarity: 0.97,
    similarityThreshold: 0.8,
    watchlistPersonId: 'person-9',
  };
  const alert = m.projectAlert(poisoned, maps);
  const serialised = JSON.stringify(alert);
  for (const forbidden of [
    'similarity',
    'INTRUSION',
    'intrusion',
    'security',
    'person-9',
    '0.97',
    '0.8',
  ]) {
    assert.equal(serialised.includes(forbidden), false, forbidden);
  }
});

test('typeKey is the only machine-readable type, and watchlist detection is exactly watchlist_match', () => {
  assert.equal(m.projectAlert(ALERT_ROW, maps).isWatchlistMatch, false);
  assert.equal(
    m.projectAlert({ ...ALERT_ROW, typeKey: 'watchlist_match' }, maps).isWatchlistMatch,
    true,
  );
  // typeKey itself is never rendered - it does not appear anywhere in the model.
  assert.equal(JSON.stringify(m.projectAlert(ALERT_ROW, maps)).includes('motion_detected'), false);
});

test('watchlistPersonName crosses the boundary and tells the owner who was seen', () => {
  const alert = m.projectAlert(
    { ...ALERT_ROW, typeKey: 'watchlist_match', watchlistPersonName: 'Jordan Casey' },
    maps,
  );
  assert.equal(alert.isWatchlistMatch, true);
  assert.equal(alert.watchlistPersonName, 'Jordan Casey');
});

test('a row with no id cannot be opened and is dropped, not shown unopenable', () => {
  const { id, ...withoutId } = ALERT_ROW;
  assert.equal(m.projectAlert(withoutId, maps), null);
  assert.deepEqual(plain(m.projectAlerts([withoutId, ALERT_ROW], maps).map((a) => a.id)), [
    'alert-1',
  ]);
});

test('cameraName on the row is used directly; the camera map is only the fallback', () => {
  const [alert] = m.projectAlerts([ALERT_ROW], noNames);
  assert.equal(alert.cameraName, 'Main Gate');
  const { cameraName, ...withoutCameraName } = ALERT_ROW;
  const [fallback] = m.projectAlerts([withoutCameraName], maps);
  assert.equal(fallback.cameraName, 'Main Gate');
});

test('the location chain omits what it cannot name, never a raw identifier', () => {
  assert.equal(m.projectAlert(ALERT_ROW, noNames).location, '');
  const noZoneName = m.projectAlert({ ...ALERT_ROW, zoneId: 'zone-nope' }, maps);
  assert.equal(noZoneName.location, 'HQ');
  for (const id of ['site-1', 'zone-1', 'zone-nope', 'cam-01']) {
    assert.equal(noZoneName.location.includes(id), false, id);
  }
});

test('a missing severity or status is null, never a fabricated value', () => {
  const { severity, status, ...withoutBoth } = ALERT_ROW;
  const alert = m.projectAlert(withoutBoth, maps);
  assert.equal(alert.severity, null);
  assert.equal(alert.status, null);
});

test('hasPreview/hasClip default to false, never true, when unreadable', () => {
  const { hasPreview, hasClip, ...withoutBooleans } = ALERT_ROW;
  const alert = m.projectAlert(withoutBooleans, maps);
  assert.equal(alert.hasPreview, false);
  assert.equal(alert.hasClip, false);
});

test('evidence state: a clip outranks a still, and neither means evidence is being prepared', () => {
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: false, hasClip: true }), 'clip');
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: true, hasClip: true }), 'clip');
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: true, hasClip: false }), 'still');
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: false, hasClip: false }), 'preparing');
});

test('an unparseable or missing occurredAt formats to a stated unknown, never blank', () => {
  assert.equal(m.formatOccurredAt(null), 'Time unknown');
  assert.equal(m.formatOccurredAt('not-a-date'), 'Time unknown');
  assert.equal(typeof m.formatOccurredAt('2026-07-26T21:04:37.000Z'), 'string');
});
