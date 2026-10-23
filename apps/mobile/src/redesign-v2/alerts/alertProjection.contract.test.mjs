import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

// ponytail: loadServiceModule runs each module in its own vm.createContext, so a
// plain object/array it returns has a different realm's Object/Array prototype than
// one built in this file. assert.deepEqual (strict) treats that as "same structure
// but not reference-equal" even when every value matches. A JSON round trip
// rebuilds the value with this realm's own prototypes, which is all deepEqual needs.
const plain = (value) => JSON.parse(JSON.stringify(value));

const m = loadServiceModule('../redesign-v2/alerts/alertProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/records.ts');
test('machine alert labels use human titles and preserve supplied prose', () => {
  assert.equal(m.humanizeAlertTitle('ai_rule_restricted_presence'), 'Restricted zone presence');
  assert.equal(m.humanizeAlertTitle('ai_rule_custom'), 'Alert type unavailable');
  assert.equal(m.humanizeAlertTitle('Loading bay camera offline'), 'Loading bay camera offline');
});

// The real getAlerts row as projectedAlertSchema (contracts.ts:307-323) emits it,
// .strict(): exactly fifteen fields, and cameraName arrives directly.
//
// `status` is one of `new | ack | closed` - the vocabulary captured off the wire
// for tenant kgf-studio, not a fixture's guess. This fixture said `open`, a value
// the server has never sent, which is exactly the class of mistake this repo's
// evidence rule exists to stop.
const ALERT_ROW = {
  id: 'alert-1',
  title: 'Perimeter breach',
  typeKey: 'motion_detected',
  severity: 'critical',
  status: 'new',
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
  assert.equal(alert.status, 'new');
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

test('the camera registry names the camera; missing current identity does not revive an event name', () => {
  const { cameraName, ...withoutCameraName } = ALERT_ROW;
  const [fromRegistry] = m.projectAlerts([withoutCameraName], maps);
  assert.equal(fromRegistry.cameraName, 'Main Gate');
  const [fromRow] = m.projectAlerts([ALERT_ROW], noNames);
  assert.equal(fromRow.cameraName, null);
});

test('English current camera naming blocks event fallbacks for denied, unnamed, ambiguous and unavailable inventory', () => {
  const cameras = [
    { id: 'denied', name: 'Private camera', permitted: false },
    { id: 'unnamed' },
    { id: 'a', cameraId: 'shared', name: 'North gate' },
    { id: 'b', cameraId: 'shared', name: 'South gate' },
    { id: 'code', name: '  camera_code-01  ' },
  ];
  const names = buildNameMaps({ cameras, sites: [], zones: [] });
  for (const cameraId of ['denied', 'unnamed', 'shared', 'deleted']) {
    assert.equal(m.resolveDisplayCameraName({ cameraId, cameraName: 'Old gate' }, names), null);
  }
  assert.equal(m.resolveDisplayCameraName({ cameraId: 'code', cameraName: 'Old gate' }, names), '  camera_code-01  ');
  const unavailable = buildNameMaps({ cameras: [], sites: [], zones: [], cameraInventoryAvailable: false });
  assert.equal(unavailable.cameraInventoryAvailable, false);
  assert.equal(m.resolveDisplayCameraName({ cameraId: 'denied', cameraName: 'Old gate' }, unavailable), null);
});

test('a camera identifier in the name field never reaches the user', () => {
  // Observed on the device: an alert row rendered `cam-03`. The row carried the
  // identifier in its own cameraName field and the old order preferred it, so
  // the registry - which Home reads and gets right - was never consulted.
  const leaking = { ...ALERT_ROW, cameraId: 'cam-01', cameraName: 'cam-03' };
  assert.equal(m.projectAlert(leaking, maps).cameraName, 'Main Gate');

  // With nothing in the registry there is no human name to show, so the field is
  // empty. A card with no camera line is honest; `cam-03` is not.
  assert.equal(m.projectAlert(leaking, noNames).cameraName, null);
  assert.equal(m.projectAlert({ ...ALERT_ROW, cameraName: 'cam-01' }, noNames).cameraName, null);
});

test('a scoped registry without the camera never presents an old event name as current', () => {
  for (const name of ['Loading Dock', 'Gate-2', 'Cold Storage', 'Bay 1']) {
    assert.equal(m.projectAlert({ ...ALERT_ROW, cameraName: name }, noNames).cameraName, null);
  }
});

test('a raw type key in the title is turned back into words, never shown as a key', () => {
  // Observed on the device alongside `cam-03`: `crowd_threshold_exceeded`.
  assert.equal(
    m.projectAlert({ ...ALERT_ROW, title: 'crowd_threshold_exceeded' }, maps).title,
    'Crowd threshold exceeded',
  );
  assert.equal(
    m.projectAlert({ ...ALERT_ROW, title: 'watchlist_match' }, maps).title,
    'Watchlist match',
  );
  // A sentence a person wrote is left exactly as it is.
  assert.equal(m.projectAlert(ALERT_ROW, maps).title, 'Perimeter breach');
  const { title, ...untitled } = ALERT_ROW;
  assert.equal(m.projectAlert(untitled, maps).title, 'Something needs review');
});

test('nothing an Alerts card renders contains an underscore-joined key or a camera id', () => {
  // The whole-card guard: whatever the server sends, no projected field may
  // carry a raw key or resource id. DESIGN_SYSTEM.md forbids both outright.
  const hostile = {
    ...ALERT_ROW,
    title: 'crowd_threshold_exceeded',
    cameraName: 'cam-03',
    cameraId: 'cam-99',
  };
  const alert = m.projectAlert(hostile, noNames);
  for (const value of [alert.title, alert.cameraName, alert.location]) {
    if (typeof value !== 'string') continue;
    assert.equal(/_/.test(value), false, value);
    assert.equal(value.includes('cam-'), false, value);
  }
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

test('evidence state: a clip outranks a still, and neither means no evidence available', () => {
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: false, hasClip: true }), 'clip');
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: true, hasClip: true }), 'clip');
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: true, hasClip: false }), 'still');
  assert.equal(m.resolveAlertEvidenceState({ hasPreview: false, hasClip: false }), 'unavailable');
});

test('the card names the workflow state in the words the design uses, never a clipped machine one', () => {
  const evidence = { hasPreview: false, hasClip: false };
  // The whole vocabulary the server actually sends. `ack` is the one that read
  // "Ack" on the card - a clipped machine word in front of the owner.
  assert.equal(
    m.formatAlertStatusLine({ status: 'new', acknowledgedAt: null, ...evidence }),
    'New · no evidence available',
  );
  assert.equal(
    m.formatAlertStatusLine({ status: 'ack', acknowledgedAt: null, ...evidence }),
    'Acknowledged · no evidence available',
  );
  assert.equal(
    m.formatAlertStatusLine({ status: 'closed', acknowledgedAt: null, ...evidence }),
    'Closed · no evidence available',
  );
  // An unknown workflow code has no inferred display meaning.
  assert.equal(
    m.formatAlertStatusLine({ status: 'under_review', acknowledgedAt: null, ...evidence }),
    'Status unavailable · no evidence available',
  );
  // An acknowledgement that has actually happened outranks whatever status says.
  assert.equal(
    m.formatAlertStatusLine({
      status: 'new',
      acknowledgedAt: '2026-07-26T21:10:00.000Z',
      hasPreview: true,
      hasClip: true,
    }),
    'Acknowledged · video + still',
  );
});

test('an unparseable or missing occurredAt formats to a stated unknown, never blank', () => {
  assert.equal(m.formatOccurredAt(null), 'Time unknown');
  assert.equal(m.formatOccurredAt('not-a-date'), 'Time unknown');
  assert.equal(typeof m.formatOccurredAt('2026-07-26T21:04:37.000Z'), 'string');
});


test('classification search expands every displayed English/Arabic heading and code without rewriting authored queries', () => {
  const catalog = loadServiceModule('../redesign-v2/i18n/catalogs/alerts.ts');
  assert.equal(Object.keys(m.TITLE_KEYS).length, 25);
  for (const [code, key] of Object.entries(m.TITLE_KEYS)) {
    for (const query of [catalog.en[key], catalog.ar[key]]) {
      assert.ok(m.resolveAlertSearchTypeAliases(query)?.includes(code), `${code}: ${query}`);
    }
  }
  assert.ok(m.resolveAlertSearchTypeAliases('تَسَـلُّل')?.includes('intrusion'));
  assert.equal(m.resolveAlertSearchTypeAliases('Bay manager 712'), undefined);
  assert.equal(m.resolveAlertSearchTypeAliases('[gate].*'), undefined);
  assert.equal(m.resolveAlertSearchTypeAliases('motion_detected'), undefined, 'canonical code queries retain original server behavior');
  assert.equal(m.resolveAlertSearchTypeAliases('   '), undefined);
  assert.equal(m.resolveAlertSearchTypeAliases('e')?.length, 23, 'a broad displayed-heading query keeps every matched classification without truncation');
});


test('canonical search allowlist stays aligned with the existing mobile semantic title registry', () => {
  const require = createRequire(import.meta.url);
  const { ALERT_SEARCH_TYPE_CODES } = require('../../../../../libs/contracts/dist/alert-search.js');
  assert.deepEqual([...ALERT_SEARCH_TYPE_CODES].sort(), Object.keys(m.TITLE_KEYS).sort());
});

test('configured labels remain exact and replay is retained from positive evidence', () => {
  for (const typeLabel of ['Loading bay safety', 'custom_zone_12', 'fire']) {
    const projected = m.projectAlert({ ...ALERT_ROW, typeLabel, testReplay: true }, maps);
    assert.equal(projected.title, `TEST REPLAY — ${typeLabel}`);
    assert.equal(projected.titleKey, undefined);
  }
  assert.equal(m.projectAlert({ ...ALERT_ROW, cameraName: 'TEST REPLAY camera' }, noNames).title.startsWith('TEST REPLAY'), false);
});
