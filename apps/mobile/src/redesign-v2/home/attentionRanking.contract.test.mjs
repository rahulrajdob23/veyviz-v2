import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

// ponytail: loadServiceModule runs each module in its own vm.createContext, so a plain
// object/array it returns has a different realm's Object/Array prototype than one built
// in this file. assert.deepEqual (strict) treats that as "same structure but not
// reference-equal" even when every value matches. A JSON round trip rebuilds the value
// with this realm's own prototypes, which is all deepEqual needs.
const plain = (value) => JSON.parse(JSON.stringify(value));

const m = loadServiceModule('../redesign-v2/home/attentionRanking.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/records.ts');

// Fixtures below are the shapes the API really returns, not the shapes a projection
// would like to receive. Sites: veyvizPorts.contract.test.mjs sites route.
// Cameras: :187-198 - { id, cameraId, agentId, siteId, status } and no name field.
// Alerts: projectedAlertSchema (contracts.ts:307-323) is .strict(), so the only fields
// that can arrive are id, title, severity, status, cameraId, cameraName, siteId,
// floorId, zoneId, occurredAt, acknowledgedAt, hasPreview, hasClip, typeKey and
// watchlistPersonName. No category, no type, no alertTypeKey, no payload.
const names = buildNameMaps({
  cameras: [{ cameraId: 'cam-01', id: 'camera-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Loading Bay' }],
});

test('an alert becomes an attention item with a destination that shows evidence', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-1',
    cameraId: 'camera-1',
    siteId: 'site-1',
    severity: 'critical',
    status: 'open',
    title: 'Perimeter breach',
    typeKey: 'perimeter_breach',
    occurredAt: '2026-07-26T11:00:00.000Z',
    hasPreview: true,
    hasClip: false,
  });
  assert.equal(item.kind, 'urgent-alert');
  // The title is the row's own title. There is no category to look one up from.
  assert.equal(item.title, 'Perimeter breach');
  assert.deepEqual(plain(item.target), { screen: 'AlertDetail', alertId: 'alert-1' });
  assert.equal(item.occurredAt, '2026-07-26T11:00:00.000Z');
});

test('an alert with no title falls back rather than printing a key', () => {
  // title is optional on projectedAlertSchema, and typeKey is a machine key that is
  // never shown to the user.
  const item = m.attentionFromAlert(names, {
    id: 'alert-3',
    severity: 'high',
    status: 'open',
    typeKey: 'perimeter_breach',
    hasPreview: false,
    hasClip: false,
  });
  assert.equal(item.title, 'Something needs review');
  assert.ok(!item.title.includes('_'));
});

test('an alert is located by resolved names, never by the ids it actually carries', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-1',
    cameraId: 'camera-1',
    siteId: 'site-1',
    zoneId: 'zone-1',
    severity: 'critical',
    occurredAt: '2026-07-26T11:00:00.000Z',
  });
  // Site, then zone, then camera - the design's own order, so the place name always
  // sits in the same spot whether the row came from Home, Notifications or Alerts.
  assert.equal(item.detail, 'HQ \u00B7 Loading Bay \u00B7 Main Gate');
  assert.ok(!item.detail.includes('site-1'));
  assert.ok(!item.detail.includes('camera-1'));
});

test('an unresolvable location is omitted rather than shown as an identifier', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-9',
    cameraId: 'camera-unknown',
    siteId: 'site-unknown',
    severity: 'high',
  });
  assert.equal(item.detail, '');
});

test('a watchlist match is recognised as a person match, not a vehicle one', () => {
  const item = m.attentionFromAlert(names, {
    id: 'alert-2',
    severity: 'high',
    status: 'open',
    title: 'Watchlist person seen',
    // typeKey is the ONLY classification field on the row, and watchlist_match is the
    // only value this plan branches on.
    typeKey: 'watchlist_match',
    watchlistPersonName: 'A. Person',
    occurredAt: '2026-07-26T11:00:00.000Z',
    hasPreview: true,
    hasClip: true,
  });
  assert.equal(item.kind, 'watchlist-match');
  assert.equal(item.title, 'Watchlist person seen');
});

test('an alert without an identifier is dropped rather than shown unopenable', () => {
  assert.equal(m.attentionFromAlert(names, { severity: 'critical' }), null);
  assert.equal(m.attentionFromAlert(names, null), null);
});

test('an offline camera becomes an attention item, read from the status string', () => {
  const item = m.attentionFromCameraFault(names, {
    id: 'camera-1',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    siteId: 'site-1',
    status: 'offline',
  });
  assert.equal(item.kind, 'camera-fault');
  assert.equal(item.title, 'Camera unavailable');
  assert.deepEqual(plain(item.target), { screen: 'CameraDetail', cameraId: 'camera-1' });
  // Site before camera, matching the design's site \u00B7 zone \u00B7 camera order.
  assert.equal(item.detail, 'HQ \u00B7 Main Gate');
});

test('a degraded camera is a fault, not an unknown state', () => {
  // contracts.ts:303 is z.enum(['online','offline','degraded']) and projection.ts:65-74
  // funnels every value the server did not recognise into 'degraded'. Dropping it here
  // is how a genuinely broken camera disappeared behind "Status unknown".
  const item = m.attentionFromCameraFault(names, { id: 'camera-1', status: 'degraded' });
  assert.equal(item.kind, 'camera-fault');
  assert.equal(item.title, 'Camera not working properly');
  assert.deepEqual(plain(item.target), { screen: 'CameraDetail', cameraId: 'camera-1' });
});

test('a healthy or unreadable camera raises nothing', () => {
  // A missing status is unknown, and unknown is never a fault.
  assert.equal(m.attentionFromCameraFault(names, { id: 'camera-1', siteId: 'site-1' }), null);
  assert.equal(m.attentionFromCameraFault(names, { id: 'camera-1', status: 'online' }), null);
});

test('a boolean online field is not how this API reports health', () => {
  // Guards the exact defect four reviews found: readBoolean(camera, 'online') reads a
  // field the API never sends, so every real camera looked healthy.
  assert.equal(m.attentionFromCameraFault(names, { id: 'camera-1', online: false }), null);
});

test('a camera fault carries the time the wire really sends', () => {
  // Every camera-fault card read "Time unknown" because this asked for `lastSeenAt` and
  // `observedAt`, neither of which is on projectedCameraSchema. `updatedAt` is the one
  // time field a camera row carries, and it was on the wire the whole time.
  const item = m.attentionFromCameraFault(names, {
    id: 'camera-1',
    status: 'offline',
    updatedAt: '2026-07-28T09:15:00.000Z',
  });
  assert.equal(item.occurredAt, '2026-07-28T09:15:00.000Z');
  const now = new Date('2026-07-28T09:19:00.000Z');
  assert.equal(m.formatIncidentAge(item.occurredAt, now), '4 min ago');

  // And a row that genuinely carries no time still says so rather than guessing one.
  const untimed = m.attentionFromCameraFault(names, { id: 'camera-1', status: 'offline' });
  assert.equal(untimed.occurredAt, null);
  assert.equal(m.formatIncidentAge(untimed.occurredAt), 'Time unknown');
});

test('a camera with no resolvable name is still reported, without a name', () => {
  const item = m.attentionFromCameraFault(names, { id: 'camera-77', status: 'offline' });
  assert.equal(item.title, 'Camera unavailable');
  assert.equal(item.detail, '');
});

test('severity outranks recency, and recency breaks ties', () => {
  const older = {
    id: 'a',
    kind: 'urgent-alert',
    title: 'a',
    detail: '',
    severityRank: 0,
    occurredAt: '2026-07-26T10:00:00.000Z',
    target: null,
  };
  const newer = { ...older, id: 'b', occurredAt: '2026-07-26T11:00:00.000Z' };
  const lesser = { ...older, id: 'c', severityRank: 3, occurredAt: '2026-07-26T12:00:00.000Z' };

  assert.deepEqual(plain(m.rankAttention([lesser, older, newer]).map((i) => i.id)), [
    'b',
    'a',
    'c',
  ]);
});

test('an item with no time sorts last within its severity, never first', () => {
  const timed = {
    id: 'timed',
    kind: 'urgent-alert',
    title: 't',
    detail: '',
    severityRank: 0,
    occurredAt: '2026-07-26T10:00:00.000Z',
    target: null,
  };
  const untimed = { ...timed, id: 'untimed', occurredAt: null };
  assert.deepEqual(plain(m.rankAttention([untimed, timed]).map((i) => i.id)), ['timed', 'untimed']);
});

test('the summary reassures only when every source answered', () => {
  assert.equal(m.summariseAttention([], 4, []), 'All 4 sites look normal.');
  assert.equal(m.summariseAttention([], 1, []), 'Your site looks normal.');
});

test('a failed source suppresses reassurance and says so', () => {
  // The defect this test exists to prevent: an alerts request that errored rendered
  // "All 4 sites look normal." with a green tick. The app told a worried owner that
  // nothing was wrong at the exact moment it did not know.
  assert.equal(
    m.summariseAttention([], 4, ['alerts']),
    'Some information could not be loaded, so this is not the full picture.',
  );
  assert.ok(!m.summariseAttention([], 4, ['alerts']).includes('normal'));
  assert.ok(!m.summariseAttention([], 1, ['cameras']).includes('normal'));
});

test('the summary counts what needs attention', () => {
  const item = {
    id: 'a',
    kind: 'urgent-alert',
    title: 'a',
    detail: '',
    severityRank: 0,
    occurredAt: null,
    target: null,
  };
  assert.equal(m.summariseAttention([item], 4, []), '1 thing needs your attention.');
  assert.equal(
    m.summariseAttention([item, { ...item, id: 'b' }], 4, []),
    '2 things need your attention.',
  );
});

test('a count that is known to be incomplete says so alongside the count', () => {
  const item = {
    id: 'a',
    kind: 'urgent-alert',
    title: 'a',
    detail: '',
    severityRank: 0,
    occurredAt: null,
    target: null,
  };
  assert.equal(
    m.summariseAttention([item], 4, ['cameras']),
    '1 thing needs your attention. Some information could not be loaded, so this is not the full picture.',
  );
});

test('an unknown site count is never rendered as a number', () => {
  assert.equal(m.summariseAttention([], null, []), 'Nothing needs your attention.');
});

test('a page of items is never printed as the portfolio total when the rollup explicitly could not confirm one', () => {
  const item = {
    id: 'a',
    kind: 'urgent-alert',
    title: 'a',
    detail: '',
    severityRank: 0,
    occurredAt: null,
    target: null,
  };
  // Home passes `null` here, not omits the argument, once it has a rollup mechanism
  // that came back unable to say. `items` may be a capped page of 50 against a real
  // total of 78 - printing "50 things need your attention" would state the page
  // limit as fact.
  assert.equal(
    m.summariseAttention([item, item], 4, [], null),
    'Something needs your attention, but the number could not be confirmed.',
  );
  // A caller with no rollup at all (the 3-argument legacy shape) is unaffected -
  // it still counts what is in hand.
  assert.equal(m.summariseAttention([item, item], 4, []), '2 things need your attention.');
});
