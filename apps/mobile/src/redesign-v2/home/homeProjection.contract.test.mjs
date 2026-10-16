// apps/mobile/src/redesign-v2/home/homeProjection.contract.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

// ponytail: loadServiceModule runs each module in its own vm.createContext, so a plain
// array/object it returns has a different realm's Array/Object prototype than one built
// in this file. assert.deepEqual (strict) treats that as not reference-equal even when
// every value matches. A JSON round trip rebuilds the value with this realm's own
// prototypes, which is all deepEqual needs.
const plain = (value) => JSON.parse(JSON.stringify(value));

const { projectHome, cameraOnlineMetric } = loadServiceModule('../redesign-v2/home/homeProjection.ts');
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/records.ts');

// Every fixture below is the shape the API really returns:
//   sites    { id: 'site-1', name: 'HQ' }                            (sites route)
//   cameras  { id, cameraId, agentId, siteId, status: 'online' }     (:187-198)
//   alerts   projectedAlertSchema, .strict()                         (contracts.ts:307-323)
// Cameras carry a STRING status enum ('online' | 'offline' | 'degraded') and no name;
// there is no boolean `online` field. Alerts carry no category, type or alertTypeKey.
const names = buildNameMaps({
  cameras: [
    { id: 'camera-1', name: 'Main Gate' },
    { id: 'camera-2', name: 'Rear Door' },
  ],
  sites: [{ id: 'site-1', name: 'Warehouse' }],
  zones: [],
});

const empty = {
  names,
  sites: [],
  cameras: [],
  alerts: [],
  alertAggregate: null,
  failed: [],
  capped: { sites: false, cameras: false, alerts: false },
};

test('authoritative complete empty inventory proves zero without promoting site health', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameraInventoryComplete: true, cameraInventoryTotal: 0, failed: ['incident totals today'], incidentsToday: null });
  for (const summary of [model, model.sites[0]]) {
    assert.equal(summary.camerasTotal, 0);
    assert.equal(summary.camerasOnline, 0);
    assert.equal(summary.camerasKnownOnline, 0);
    assert.equal(summary.camerasStatusNotReported, 0);
  }
  assert.equal(model.sites[0].tone, 'unknown');
  for (const override of [{ cameraInventoryComplete: false }, { cameraInventoryTotal: 1 },
    { failed: ['cameras'] }, { capped: { sites: false, cameras: true, alerts: false } }]) {
    const unknown = projectHome({ ...empty, cameraInventoryComplete: true, cameraInventoryTotal: 0, ...override });
    assert.equal(unknown.camerasTotal, null);
    assert.equal(unknown.camerasOnline, null);
  }
});

test('a complete attributed camera inventory proves zero at another site, incomplete attribution does not', () => {
  const input = { ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }], cameraInventoryComplete: true,
    cameraInventoryTotal: 1, cameras: [{ id: 'camera-1', siteId: 'site-2', status: 'online' }] };
  assert.equal(projectHome(input).sites[0].camerasTotal, 0);
  assert.equal(projectHome({ ...input, cameras: [{ id: 'camera-1', status: 'online' }] }).sites[0].camerasTotal, null);
  assert.equal(projectHome({ ...input, cameraInventoryTotal: 2 }).sites[0].camerasTotal, null);
});

test('the counted incident window is preserved for drilldown rather than recomputed', () => {
  const window = { from: 1760409000000, to: 1760495400000 };
  assert.deepEqual(plain(projectHome({ ...empty, incidentWindow: window }).incidentWindow), window);
});

test('grouped today headline never derives its unit, open state or urgency from raw all-time alerts', () => {
  const model = projectHome({ ...empty, alerts: Array.from({ length: 50 }, (_, index) => ({ id: `raw-${index}`, title: 'Raw detection', status: 'new', siteId: 'site-1' })),
    alertAggregate: { byStatus: [{ status: 'new', count: 54884 }], bySeverity: [{ severity: 'high', count: 3553 }] },
    capped: { sites: false, cameras: false, alerts: true }, incidentsToday: 217, openIncidentsToday: 3 });
  assert.equal(model.incidentsToday, 217);
  assert.equal(model.openIncidentsToday, 3);
  assert.equal(model.openAlerts, 54884);
  assert.equal(model.urgentCount, null);
  assert.equal(model.summary, '217 incidents today.');
  const missing = projectHome({ ...empty, incidentsToday: 217 });
  assert.equal(missing.openIncidentsToday, null);
  assert.equal(projectHome({ ...empty, incidentsToday: 0, openIncidentsToday: 0 }).openIncidentsToday, 0);
});

test('complete mixed health preserves confirmed online and unreported counts including unnamed cameras', () => {
  const cameras = Array.from({ length: 14 }, (_, index) => ({
    id: `camera-${index}`, siteId: 'site-1', status: index < 5 ? 'online' : 'unknown',
  }));
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }], cameras });
  for (const summary of [model, model.sites[0]]) {
    assert.equal(summary.camerasOnline, null);
    assert.equal(summary.camerasKnownOnline, 5);
    assert.equal(summary.camerasStatusNotReported, 9);
    assert.equal(summary.camerasTotal, 14);
    assert.deepEqual(plain(cameraOnlineMetric(summary)), { label: 'Known online', value: 5, caption: 'of 14 · 9 statuses not reported' });
  }
  assert.equal(model.sites[0].cameras.length, 0);
});

test('all known health retains exact online including zero, while all unknown is confirmed rather than exact zero', () => {
  for (const online of [5, 0]) {
    const cameras = Array.from({ length: 14 }, (_, index) => ({ id: `camera-${index}`, siteId: 'site-1', status: index < online ? 'online' : (index % 2 ? 'offline' : 'degraded') }));
    const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }], cameras });
    for (const summary of [model, model.sites[0]]) {
      assert.equal(summary.camerasOnline, online);
      assert.equal(summary.camerasStatusNotReported, 0);
      assert.deepEqual(plain(cameraOnlineMetric(summary)), { label: 'Cameras online', value: online, caption: 'of 14' });
    }
  }
  const unknown = projectHome({ ...empty, cameras: Array.from({ length: 14 }, (_, index) => ({ id: `camera-${index}` })) });
  assert.equal(unknown.camerasOnline, null);
  assert.deepEqual(plain(cameraOnlineMetric(unknown)), { label: 'Confirmed online', value: 0, caption: 'of 14 · 14 statuses not reported' });
});

test('capped inventory or failed current lookup cannot promote carried camera health into current online counts', () => {
  const cameras = Array.from({ length: 14 }, (_, index) => ({ id: `camera-${index}`, siteId: 'site-1', status: 'online' }));
  for (const guards of [{ capped: { sites: false, cameras: true, alerts: false } }, { failed: ['camera status'] }, { failed: ['cameras'] }]) {
    const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }], cameras, ...guards });
    for (const summary of [model, model.sites[0]]) {
      assert.equal(summary.camerasOnline, null);
      assert.equal(summary.camerasKnownOnline, null);
      assert.equal(summary.camerasStatusNotReported, null);
      assert.equal(cameraOnlineMetric(summary).value, null);
    }
  }
});

test('known online and unreported health are scoped to each site inventory', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2', name: 'Depot' }], cameras: [
    { id: 'a', siteId: 'site-1', status: 'online' }, { id: 'b', siteId: 'site-1', status: 'unknown' },
    { id: 'c', siteId: 'site-2', status: 'offline' }, { id: 'd', siteId: 'site-2', status: 'unknown' },
  ] });
  assert.equal(model.sites[0].camerasKnownOnline, 1);
  assert.equal(model.sites[1].camerasKnownOnline, 0);
  assert.equal(model.sites[0].camerasStatusNotReported, 1);
  assert.equal(model.sites[1].camerasStatusNotReported, 1);
});

// The rollup production really returns for kgf-studio: 78 unresolved alerts, of which
// 77 are high severity. The alerts LIST alongside it can only carry fifty.
const ROLLUP_78 = {
  byStatus: [
    { status: 'new', count: 77 },
    { status: 'ack', count: 1 },
  ],
  bySeverity: [
    { severity: 'high', count: 77 },
    { severity: 'medium', count: 1 },
  ],
};

const alertPage = (count, siteId) =>
  Array.from({ length: count }, (_unused, index) => ({
    id: `alert-${index}`,
    title: 'Crowd threshold exceeded',
    severity: 'high',
    status: 'new',
    siteId,
  }));

test('a bounded alert preview cannot turn one affected site into an exact portfolio count', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2', name: 'Showroom' }],
    alerts: alertPage(200, 'site-1'),
    capped: { sites: false, cameras: false, alerts: true },
  });
  assert.equal(model.sites[0].tone, 'danger');
  assert.equal(model.sites[1].tone, 'unknown');
  assert.equal(model.sitesNeedingAttention, null);
});

test('a capped or omitted site inventory cannot establish how many sites need attention', () => {
  for (const omitted of [false, true]) {
    const model = projectHome({
      ...empty,
      sites: omitted
        ? [{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2' }]
        : [{ id: 'site-1', name: 'Warehouse' }],
      alerts: alertPage(1, 'site-1'),
      capped: { sites: !omitted, cameras: false, alerts: false },
    });
    assert.equal(model.sites[0].tone, 'danger');
    assert.equal(model.sitesNeedingAttention, null);
  }
});

test('an incomplete inventory keeps exact attention unknown when no affected site is known', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2', name: 'Showroom' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1' }],
    capped: { sites: true, cameras: false, alerts: false },
  });
  assert.equal(model.sites.every((site) => site.tone === 'unknown'), true);
  assert.equal(model.sitesNeedingAttention, null);
});

test('a complete site inventory with every site visibly affected has an exact count despite bounded alerts', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2', name: 'Showroom' }],
    alerts: [...alertPage(1, 'site-1'), ...alertPage(1, 'site-2')],
    capped: { sites: false, cameras: false, alerts: true },
  });
  assert.equal(model.sitesNeedingAttention, 2);
});

test('an empty portfolio reports unknown counts, never zeros', () => {
  const model = projectHome(empty);
  assert.equal(model.camerasTotal, null);
  assert.equal(model.camerasOnline, null);
  assert.equal(model.openAlerts, null);
});

test('camera health is read from the status string, and unknown is not zero', () => {
  const model = projectHome({
    ...empty,
    cameras: [
      { id: 'camera-1', status: 'online' },
      { id: 'camera-2', status: 'offline' },
      { id: 'camera-3', status: 'degraded' },
    ],
  });
  assert.equal(model.camerasTotal, 3);
  assert.equal(model.camerasOnline, 1);
});

test('cameras of wholly unknown health report unknown online, never zero online', () => {
  // The defect: readBoolean(camera, 'online') read a field the API never sends, so
  // 21 healthy cameras rendered as "0 of 21 cameras online".
  const model = projectHome({
    ...empty,
    cameras: [{ id: 'camera-1' }, { id: 'camera-2', online: true }],
  });
  assert.equal(model.camerasTotal, 2);
  assert.equal(model.camerasOnline, null);
});

// The status vocabulary is 'new' | 'ack' | 'closed' (libs/shared/src/domain/alert.ts:48).
// Production's all-time rollup for kgf-studio, captured 2026-07-28, is exactly
// `new: 77, ack: 1` with no 'open' bucket - which is why looking one up returned
// undefined and Home reported no open alerts against 78 real ones.
test('open alerts come from the server rollup, not from the capped first page', () => {
  const model = projectHome({
    ...empty,
    alerts: [{ id: 'alert-1', status: 'new' }],
    alertAggregate: {
      byStatus: [
        { status: 'new', count: 77 },
        { status: 'ack', count: 1 },
      ],
    },
  });
  assert.equal(model.openAlerts, 78);
});

test('a closed alert is not counted as needing attention', () => {
  const model = projectHome({
    ...empty,
    alerts: [{ id: 'alert-1', status: 'closed' }],
    alertAggregate: {
      byStatus: [
        { status: 'new', count: 3 },
        { status: 'closed', count: 40 },
      ],
    },
  });
  assert.equal(model.openAlerts, 3);
});

test('an empty rollup is unknown, not a rollup that counted zero', () => {
  const model = projectHome({ ...empty, alertAggregate: { byStatus: [] } });
  assert.equal(model.openAlerts, null);
});

// The three defects below were all read off the device on 2026-07-28, on the real
// kgf-studio portfolio, after the alert-status fix let alerts reach Home's attention feed
// for the first time. Home rendered:
//
//   50 things need your attention.        <- the alerts page limit, not the portfolio
//   Needs your attention      50 urgent   <- likewise
//   URGENT / 2 days ago
//   crowd_threshold_exceeded              <- a machine key, as the card's headline
//   cam-03 - KGF Studio Vennala - Reception   <- a camera identifier, as a camera name
//
// The Alerts tab, reading the very same rows, showed "Crowd threshold exceeded" and no
// identifier - because it routes through humanizeAlertTitle and resolveDisplayCameraName
// and Home did not.
test('a machine key in the title is turned back into words, never printed raw', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: [
      {
        id: 'alert-1',
        title: 'crowd_threshold_exceeded',
        severity: 'high',
        status: 'new',
        siteId: 'site-1',
      },
    ],
  });
  assert.equal(model.attention.length, 1);
  assert.equal(model.attention[0].title, 'Crowd threshold exceeded');
  assert.equal(model.attention[0].title.includes('_'), false);
});

test('a camera identifier sitting in the name field never reaches an attention card', () => {
  // The server emits `name || cameraId`, so an unnamed camera arrives with its own id in
  // the name field. cam-03 is not in the registry above, so nothing can name it - and a
  // row that cannot be named is shown without a camera, never with an identifier.
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: [
      {
        id: 'alert-1',
        title: 'Crowd threshold exceeded',
        severity: 'high',
        status: 'new',
        siteId: 'site-1',
        cameraId: 'cam-03',
        cameraName: 'cam-03',
      },
    ],
  });
  assert.equal(model.attention.length, 1);
  assert.equal(model.attention[0].detail.includes('cam-03'), false);
});

test('the summary counts the portfolio from the rollup, not the page it was handed', () => {
  // Fifty rows in hand, seventy-eight in the rollup. Announcing fifty would restate the
  // page limit as a fact about the business.
  const page = Array.from({ length: 50 }, (_unused, index) => ({
    id: `alert-${index}`,
    title: 'Crowd threshold exceeded',
    severity: 'high',
    status: 'new',
    siteId: 'site-1',
  }));
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: page,
    alertAggregate: {
      byStatus: [
        { status: 'new', count: 77 },
        { status: 'ack', count: 1 },
      ],
      bySeverity: [
        { severity: 'high', count: 77 },
        { severity: 'medium', count: 1 },
      ],
    },
  });
  assert.equal(model.attention.length, 50);
  assert.equal(model.summary, '78 things need your attention.');
  assert.equal(model.summary.includes('50'), false);
  // 77 high, and high is urgent. Not 50, which is how many happened to be fetched.
  assert.equal(model.urgentCount, 77);
});

test('the urgent badge is withheld when the rollup cannot establish it', () => {
  // bySeverity has no status dimension, so once anything is closed it counts alerts that
  // no longer need attention. Withheld beats guessed high: an inflated urgent badge is the
  // section header crying wolf, and an owner learns to ignore it.
  const withClosed = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alertAggregate: {
      byStatus: [
        { status: 'new', count: 3 },
        { status: 'closed', count: 40 },
      ],
      bySeverity: [{ severity: 'high', count: 43 }],
    },
  });
  assert.equal(withClosed.urgentCount, null);

  // And with no rollup at all there is nothing to count from.
  assert.equal(projectHome({ ...empty }).urgentCount, null);

  // A rollup that omits bySeverity entirely is also unknown, not zero.
  const noSeverity = projectHome({
    ...empty,
    alertAggregate: { byStatus: [{ status: 'new', count: 5 }] },
  });
  assert.equal(noSeverity.urgentCount, null);
});

test('without the rollup the open-alert count is unknown rather than a page count', () => {
  const model = projectHome({
    ...empty,
    alerts: [{ id: 'alert-1', status: 'new' }],
    failed: ['alert totals'],
  });
  assert.equal(model.openAlerts, null);
});

test('sites are listed by human name and never by identifier', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }] });
  assert.equal(model.sites.length, 1);
  assert.equal(model.sites[0].name, 'Warehouse');
  assert.notEqual(model.sites[0].name, 'site-1');
});

test('a site with no readable name is dropped, and the portfolio admits it is short', () => {
  // A 6-site tenant with 2 unnamed sites must not report "All 4 sites look normal."
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
      { id: 'site-3', name: 'Depot' },
      { id: 'site-4', name: 'Yard' },
      { id: 'site-5' },
      { id: 'site-6' },
    ],
  });
  assert.equal(model.sites.length, 4);
  assert.ok(model.unavailable.includes('sites'));
  assert.ok(!model.summary.includes('All 4 sites'));
});

test('a site tone is unknown when nothing about it could be read', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }] });
  assert.equal(model.sites[0].tone, 'unknown');
});

test('a degraded camera raises the site tone and is never folded into all clear', () => {
  // contracts.ts:303 admits exactly online | offline | degraded, and projection.ts:65-74
  // funnels everything else into 'degraded'. It is a known fault, so it can be neither
  // "Status unknown" nor "All clear".
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [
      { id: 'camera-1', siteId: 'site-1', status: 'online' },
      { id: 'camera-2', siteId: 'site-1', status: 'degraded' },
    ],
  });
  assert.equal(model.sites[0].tone, 'warning');
  assert.equal(model.sites[0].camerasOnline, 1);
  assert.equal(model.sites[0].camerasTotal, 2);
  assert.equal(model.sitesNeedingAttention, 1);
  assert.equal(model.attention.length, 1);
  assert.equal(model.attention[0].kind, 'camera-fault');
});

test('a status the client does not recognise is unknown, never a fault', () => {
  // The opposite of what this test used to assert. It was written on the belief that the
  // server had already mapped anything unclassifiable to 'degraded', so any unfamiliar
  // value must be a fault. Production disproves it: `GET /api/mobile/v1/cameras` sends
  // `status: "unknown"` for every camera in kgf-studio while the live endpoint reports
  // the same five as online. Treating that as a fault put "Camera not working properly"
  // on five healthy cameras.
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'provisioning' }],
  });
  assert.equal(model.sites[0].tone, 'unknown');
  assert.notEqual(model.sites[0].tone, 'warning');
});

test('the literal status production sends for an unmonitored camera is not a fault', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'KGF Studio Vennala' }],
    cameras: [
      { id: 'camera-1', siteId: 'site-1', status: 'unknown' },
      { id: 'camera-2', siteId: 'site-1', status: 'unknown' },
    ],
  });
  assert.equal(model.sites[0].tone, 'unknown');
  // No invented fault reaches the attention feed, which is what listed five healthy
  // cameras as "Camera not working properly" under "5 things need your attention".
  assert.equal(model.attention.length, 0);
  // And no online count is claimed either: nothing readable said online.
  assert.equal(model.camerasOnline, null);
});

test('a site with every camera offline is never reported as all clear', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [
      { id: 'camera-1', siteId: 'site-1', status: 'offline' },
      { id: 'camera-2', siteId: 'site-1', status: 'offline' },
    ],
  });
  assert.equal(model.sites[0].tone, 'warning');
  assert.equal(model.sites[0].camerasOnline, 0);
});

test('a site with an open critical alert reads as danger', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: [{ id: 'alert-1', siteId: 'site-1', status: 'open', severity: 'critical' }],
  });
  assert.equal(model.sites[0].tone, 'danger');
  assert.equal(model.sites[0].openAlerts, 1);
});

test('a site with every camera online and no alerts reads as healthy', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'online' }],
  });
  assert.equal(model.sites[0].tone, 'healthy');
});

test('no site claims health while a source is missing', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'online' }],
    failed: ['alerts'],
  });
  assert.equal(model.sites[0].tone, 'unknown');
});

test('sites needing attention is unknown, not zero, when no site health is known', () => {
  // Every source failing makes every tone 'unknown', which used to count zero sites
  // needing attention and render a confident "0" over a portfolio nobody could see.
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
    ],
    failed: ['cameras', 'alerts'],
  });
  assert.equal(model.sites[0].tone, 'unknown');
  assert.equal(model.sitesNeedingAttention, null);
  assert.notEqual(model.sitesNeedingAttention, 0);
});

test('a capped camera page reports a floor, never a confident total', () => {
  const cameras = Array.from({ length: 50 }, (_, index) => ({
    id: `camera-${index}`,
    siteId: 'site-1',
    status: 'online',
  }));
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras,
    capped: { sites: false, cameras: true, alerts: false },
  });
  assert.equal(model.camerasPartial, true);
  assert.equal(model.camerasTotal, 50);
  // Per-site counts are withheld: 50 rows spread across a portfolio understate every
  // site, and "12 of 14" would be a total the payload does not support.
  assert.equal(model.sites[0].camerasTotal, null);
  assert.equal(model.sites[0].camerasOnline, null);
  assert.equal(model.sites[0].tone, 'unknown');
});

test('a capped site page never claims how many sites the tenant has', () => {
  const sites = Array.from({ length: 50 }, (_, index) => ({
    id: `site-${index}`,
    name: `Site ${index}`,
  }));
  const model = projectHome({
    ...empty,
    sites,
    capped: { sites: true, cameras: false, alerts: false },
  });
  assert.ok(!model.summary.includes('50'));
  assert.ok(!model.summary.includes('look normal'));
  // And the business page's own "Sites" tile has nothing to state either.
  assert.equal(model.siteCount, null);
});

test('the site count includes the sites that could not be named', () => {
  // The list below it can only show the four it can name, but the business does have
  // six, and a tile reading "Sites 4" is a fact about the app, not about the business.
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
      { id: 'site-3', name: 'Depot' },
      { id: 'site-4', name: 'Yard' },
      { id: 'site-5' },
      { id: 'site-6' },
    ],
  });
  assert.equal(model.sites.length, 4);
  assert.equal(model.siteCount, 6);
});

// The blocker: the alerts list is one page of fifty against a tenant total of 78, and
// nothing marked the page as capped. Every site card printed whatever share of those
// fifty rows carried its id and called it that site's total - "12 need attention" over
// a site with thirty. There is no per-site rollup to read, so the honest answer is to
// withhold the number, not to restate a page count.
test('a capped alerts page never states a site’s alert count as its total', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: alertPage(50, 'site-1'),
    alertAggregate: ROLLUP_78,
    capped: { sites: false, cameras: false, alerts: true },
  });
  assert.equal(model.sites[0].openAlerts, null);
  assert.notEqual(model.sites[0].openAlerts, 50);
  // The site is still plainly in trouble; only the size of the trouble is unknown.
  assert.equal(model.sites[0].tone, 'danger');
  // And the portfolio figure, which does have a rollup behind it, is still the truth.
  assert.equal(model.openAlerts, 78);
});

test('an uncapped alerts page still counts a site’s open alerts', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: alertPage(3, 'site-1'),
    alertAggregate: { byStatus: [{ status: 'new', count: 3 }] },
  });
  assert.equal(model.sites[0].openAlerts, 3);
});

// The major finding fixed here: "Open alerts" read a dash for every site, always, even
// though this tenant has 78 live alerts, because the field required `> 0` to say
// anything - a genuinely clean site and a site whose count could not be established
// rendered the same dash. Once the whole open set has been read, zero is a real answer.
test('a genuinely clean site reports zero open alerts, not the same dash as unknown', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    alerts: alertPage(3, 'site-2'),
    alertAggregate: { byStatus: [{ status: 'new', count: 3 }] },
  });
  assert.equal(model.sites[0].openAlerts, 0);
  assert.notEqual(model.sites[0].openAlerts, null);
});

test('a failed alerts fetch withholds the per-site count even when the page was not capped', () => {
  // An empty array from a failed fetch is not the same as an empty array because the
  // site truly has nothing open - `capped.alerts` alone could not tell those apart.
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    failed: ['alerts'],
    capped: { sites: false, cameras: false, alerts: false },
  });
  assert.equal(model.sites[0].openAlerts, null);
});

test('a capped alerts page cannot call a quiet site all clear', () => {
  // Fifty rows arrived and every one of them belongs to another site. That does not
  // make this site clear - it makes it a site whose alerts never fitted on the page.
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
    ],
    cameras: [{ id: 'camera-1', siteId: 'site-1', status: 'online' }],
    alerts: alertPage(50, 'site-2'),
    alertAggregate: ROLLUP_78,
    capped: { sites: false, cameras: false, alerts: true },
  });
  assert.equal(model.sites[0].tone, 'unknown');
  assert.notEqual(model.sites[0].tone, 'healthy');
});

test('a site carries its own cameras, by name, and never one it cannot name', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }],
    cameras: [
      { id: 'camera-1', siteId: 'site-1', name: 'Main Gate', status: 'online' },
      // No name anywhere on the row, so there is nothing to show but an identifier.
      { id: 'camera-9', siteId: 'site-1', status: 'offline' },
      // Another site's camera must not appear under this one.
      { id: 'camera-2', siteId: 'site-2', name: 'Rear Door', status: 'online' },
    ],
  });
  assert.deepEqual(plain(model.sites[0].cameras), [
    { id: 'camera-1', name: 'Main Gate', health: 'online' },
  ]);
});

test('a camera the server calls unknown is listed with an unknown status, not a fault', () => {
  const model = projectHome({
    ...empty,
    sites: [{ id: 'site-1', name: 'KGF Studio Vennala' }],
    cameras: [{ id: 'camera-1', siteId: 'site-1', name: 'Reception', status: 'unknown' }],
  });
  assert.deepEqual(plain(model.sites[0].cameras), [
    { id: 'camera-1', name: 'Reception', health: null },
  ]);
});

test('attention merges alerts and camera faults, most severe first', () => {
  const model = projectHome({
    ...empty,
    alerts: [
      {
        id: 'alert-1',
        status: 'open',
        severity: 'critical',
        title: 'Perimeter breach',
        typeKey: 'perimeter_breach',
        hasPreview: false,
        hasClip: false,
      },
    ],
    cameras: [{ id: 'camera-2', status: 'offline' }],
  });
  assert.equal(model.attention.length, 2);
  assert.equal(model.attention[0].kind, 'urgent-alert');
  assert.equal(model.attention[1].kind, 'camera-fault');
  assert.equal(model.attention[1].detail, 'Rear Door');
});

test('a failed alerts fetch never produces a reassuring summary', () => {
  // The defect four reviews found: useHomeModel did `alerts.ok ? alerts.data : []`,
  // so an errored alerts request rendered "All 4 sites look normal." with a tick.
  const model = projectHome({
    ...empty,
    sites: [
      { id: 'site-1', name: 'Warehouse' },
      { id: 'site-2', name: 'Showroom' },
      { id: 'site-3', name: 'Depot' },
      { id: 'site-4', name: 'Yard' },
    ],
    failed: ['alerts'],
  });
  assert.deepEqual(plain(model.unavailable), ['alerts']);
  assert.ok(!model.summary.includes('normal'));
  assert.equal(
    model.summary,
    'Some information could not be loaded, so this is not the full picture.',
  );
});

test('the summary reflects what was actually found when every source answered', () => {
  assert.equal(
    projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }] }).summary,
    'Your site looks normal.',
  );
});

test('today count retains failed versus incomplete truth and only confirmed zero is empty', () => {
  const failed = projectHome({ ...empty, incidentsToday: null, incidentCountState: 'error', incidentCountRetryable: true });
  assert.equal(failed.summary, 'We couldn’t load today’s incident count');
  assert.equal(failed.incidentCountState, 'error');
  assert.equal(failed.incidentCountRetryable, true);
  const incomplete = projectHome({ ...empty, incidentsToday: null, incidentCountState: 'incomplete' });
  assert.equal(incomplete.summary, 'Today’s incident count is incomplete');
  assert.equal(incomplete.incidentCountRetryable, false);
  assert.equal(incomplete.incidentsToday, null);
  assert.equal(projectHome({ ...empty, incidentsToday: 0, openIncidentsToday: 0, incidentCountState: 'complete' }).summary, 'No incidents today');
});

const { loadActiveIncidentPages } = loadServiceModule('../redesign-v2/home/activeIncidents.ts');
const activeRow = (index) => ({ id: `group-${index}`, incidentId: `group-${index}`, latestEventId: `event-${index}`,
  incidentStatus: 'active', status: 'closed', summary: 'Incident still active', severity: 'high', siteId: 'site-1' });
function groupedPage(page, total, rows = Array.from({ length: Math.min(50, Math.max(0, total - (page - 1) * 50)) }, (_, i) => activeRow((page - 1) * 50 + i))) {
  return { ok: true, data: rows, meta: { page, limit: 50, total, completeness: page * 50 < total ? 'partial' : 'complete' } };
}
test('active incident pages certify more than fifty groups and complete zero without raw aggregates', async () => {
  const calls = [];
  const result = await loadActiveIncidentPages(async page => { calls.push(page); return groupedPage(page, 78); });
  assert.deepEqual(plain(calls), [1, 2]);
  assert.equal(result.total, 78); assert.equal(result.rows.length, 78); assert.equal(result.complete, true); assert.equal(result.failed, false);
  const zero = await loadActiveIncidentPages(async page => groupedPage(page, 0));
  assert.equal(zero.total, 0); assert.equal(zero.complete, true); assert.equal(zero.rows.length, 0);
});
test('active incident cap retains the owner total and useful rows without claiming exact site counts', async () => {
  const calls = [];
  const result = await loadActiveIncidentPages(async page => { calls.push(page); return groupedPage(page, 201); });
  assert.deepEqual(plain(calls), [1, 2, 3, 4]);
  assert.equal(result.rows.length, 200); assert.equal(result.total, 201); assert.equal(result.complete, false); assert.equal(result.failed, false);
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }], activeIncidents: result.rows,
    activeIncidentTotal: result.total, activeIncidentsComplete: result.complete, capped: { ...empty.capped, alerts: true } });
  assert.equal(model.sites[0].openAlerts, null); assert.equal(model.urgentCount, null); assert.equal(model.attention.length, 200);
});
test('active incident collection refuses missing invalid changed metadata, failed later pages and duplicate deficits', async () => {
  for (const bad of [undefined, -1, NaN, 1.5, '78']) {
    const result = await loadActiveIncidentPages(async page => ({ ...groupedPage(page, 78), meta: { ...groupedPage(page, 78).meta, total: bad } }));
    assert.equal(result.total, null); assert.equal(result.complete, false); assert.equal(result.failed, true);
  }
  for (const change of ['total', 'failure', 'duplicate', 'page', 'limit', 'completeness']) {
    const result = await loadActiveIncidentPages(async page => {
      const value = groupedPage(page, 78);
      if (page === 2) {
        if (change === 'failure') return { ok: false, error: { status: 502, message: 'Unavailable', retryable: true } };
        if (change === 'duplicate') value.data[0] = activeRow(0);
        if (change === 'total') value.meta.total = 79;
        if (change === 'page') value.meta.page = 1;
        if (change === 'limit') value.meta.limit = 25;
        if (change === 'completeness') value.meta.completeness = 'unknown';
      }
      return value;
    });
    assert.equal(result.total, null, change); assert.equal(result.complete, false, change); assert.equal(result.failed, true, change);
  }
});
test('grouped lifecycle ignores a closed latest event and opens the incident identity alongside camera faults', () => {
  const model = projectHome({ ...empty, sites: [{ id: 'site-1', name: 'Warehouse' }],
    activeIncidents: [activeRow(1)], activeIncidentTotal: 1, activeIncidentsComplete: true,
    cameras: [{ id: 'camera-1', name: 'Main Gate', siteId: 'site-1', status: 'offline' }],
    cameraInventoryComplete: true, cameraInventoryTotal: 1 });
  assert.equal(model.activeIncidentTotal, 1); assert.equal(model.sites[0].openAlerts, 1); assert.equal(model.urgentCount, 1);
  assert.equal(model.attention.length, 2);
  assert.deepEqual(plain(model.attention[0].target), { screen: 'IncidentDetail', incidentId: 'group-1' });
  assert.deepEqual(plain(model.attention[1].target), { screen: 'CameraDetail', cameraId: 'camera-1' });
  assert.equal(model.sites[0].tone, 'danger');
  const incomplete = projectHome({ ...empty, activeIncidents: [], activeIncidentTotal: null, activeIncidentsComplete: false, failed: ['active incidents'] });
  assert.equal(incomplete.activeIncidentTotal, null); assert.equal(incomplete.urgentCount, null);
  assert.ok(incomplete.unavailable.includes('active incidents'));
});

test('a later incident page authorization failure outranks an earlier transient page failure', async () => {
  const result = await loadActiveIncidentPages(async page => page === 1 ? groupedPage(page, 101)
    : { ok: false, error: { status: page === 2 ? 502 : 403, message: 'Unavailable', retryable: false } });
  assert.equal(result.error.status, 403); assert.equal(result.total, null); assert.equal(result.complete, false);
});

test('complete grouped counts retain exact site attribution while unknown camera health withholds an all-site health total', () => {
  const model = projectHome({ ...empty,
    sites: [{ id: 'site-1', name: 'Warehouse' }, { id: 'site-2', name: 'Depot' }, { id: 'site-3', name: 'Studio' }],
    activeIncidents: [activeRow(0)], activeIncidentTotal: 1, activeIncidentsComplete: true,
    cameras: [{ id: 'cam-a', siteId: 'site-1', status: 'online' }, { id: 'cam-b', siteId: 'site-2', status: 'offline' }, { id: 'cam-c', siteId: 'site-3' }],
    cameraInventoryComplete: true, cameraInventoryTotal: 3 });
  assert.deepEqual(plain(model.sites.map(site => [site.id, site.openAlerts, site.tone])), [
    ['site-1', 1, 'danger'], ['site-2', 0, 'warning'], ['site-3', 0, 'unknown'],
  ]);
  assert.equal(model.sitesNeedingAttention, null);
  assert.equal(model.attention.filter(item => item.kind === 'camera-fault').length, 1);
  assert.equal(model.camerasKnownOnline, 1); assert.equal(model.camerasStatusNotReported, 1);
});
