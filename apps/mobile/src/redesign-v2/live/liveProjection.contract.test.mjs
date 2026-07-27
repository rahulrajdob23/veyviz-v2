import assert from 'node:assert/strict';
import test from 'node:test';

import { loadServiceModule } from '../../services/mobileMediaTestLoader.mjs';

// ponytail: loadServiceModule runs each module in its own vm.createContext, so a plain
// object/array it returns has a different realm's Object/Array prototype than one built
// in this file. assert.deepEqual (strict) treats that as "same structure but not
// reference-equal" even when every value matches. A JSON round trip rebuilds the value
// with this realm's own prototypes, which is all deepEqual needs.
const plain = (value) => JSON.parse(JSON.stringify(value));

const m = loadServiceModule('../redesign-v2/live/liveProjection.ts');
// ponytail: buildNameMaps lives in the local live/records.ts substitute for the missing
// state/nameResolution.ts - see liveProjection.ts's own header comment.
const { buildNameMaps } = loadServiceModule('../redesign-v2/live/records.ts');

// The live-cameras row as mobile-live.service.ts:92-111 builds it: it DOES carry name,
// it carries zoneLabel (not zoneName), health is the string status, and there is no
// boolean online, no siteName, no resourceId and no timestamp of any kind.
// Every fixture below starts from this shape.
const LIVE_ROW = {
  id: 'camera-1',
  cameraId: 'cam-01',
  agentId: 'agent-1',
  name: 'Main Gate',
  siteId: 'site-1',
  status: 'online',
};

// The same row from a camera the operator never named: mobile-live.service.ts:97 sends
// `name: camera.name?.trim() || cameraId`, so the id arrives in the name field.
const UNNAMED_ROW = { ...LIVE_ROW, name: 'cam-01' };

// getCameras rows (veyvizPorts.contract.test.mjs:175-178) and listSites rows.
const maps = buildNameMaps({
  cameras: [{ id: 'camera-1', cameraId: 'cam-01', siteId: 'site-1', name: 'Main Gate' }],
  sites: [{ id: 'site-1', name: 'HQ' }],
  zones: [{ id: 'zone-1', name: 'Entrance' }],
});

const noNames = buildNameMaps({ cameras: [], sites: [], zones: [] });

test('the real live-cameras row survives projection', () => {
  // This is the regression that emptied the Live tab: dropping a row whose name could
  // not be resolved took out every camera and the grid always read "No cameras here".
  const cameras = m.projectLiveCameras([LIVE_ROW], maps);
  assert.equal(cameras.length, 1);
  assert.equal(cameras[0].cameraId, 'cam-01');
  assert.equal(cameras[0].agentId, 'agent-1');
  assert.equal(cameras[0].streamable, true);
});

test('the name on the row is used directly, because the row carries one', () => {
  // The whole point of HIGH-7: implementing the old prose over this code discarded
  // every operator's camera name.
  const [camera] = m.projectLiveCameras([LIVE_ROW], noNames);
  assert.equal(camera.name, 'Main Gate');
});

test('a row whose name is really its id falls back to the name maps', () => {
  const [camera] = m.projectLiveCameras([UNNAMED_ROW], maps);
  assert.equal(camera.name, 'Main Gate');
});

test('a name that is really the id is rejected, not rendered', () => {
  const [camera] = m.projectLiveCameras([UNNAMED_ROW], noNames);
  assert.equal(camera.name, 'Unnamed camera');
  for (const id of ['camera-1', 'cam-01', 'agent-1', 'site-1']) {
    assert.equal(camera.name.includes(id), false, id);
  }
});

test('a row whose name equals its own id field is also rejected', () => {
  const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, name: 'camera-1' }], noNames);
  assert.equal(camera.name, 'Unnamed camera');
});

test('health is the three-state string status, and degraded is a fault, not unknown', () => {
  // contracts.ts:303 is z.enum(['online','offline','degraded']) and projection.ts:65-74
  // funnels every unrecognised value into 'degraded'. Collapsing it to a boolean is how
  // a genuinely degraded camera ends up rendered as "Status unknown".
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].health, 'online');
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, status: 'offline' }], maps)[0].health,
    'offline',
  );
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, status: 'degraded' }], maps)[0].health,
    'degraded',
  );
  // Only a missing status is unknown.
  const { status, ...withoutStatus } = LIVE_ROW;
  assert.equal(m.projectLiveCameras([{ ...withoutStatus, online: true }], maps)[0].health, null);
});

test('the location chain is resolved from ids and omits what it cannot name', () => {
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].location, 'HQ');
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, zoneId: 'zone-1' }], maps)[0].location,
    'HQ \u00B7 Entrance',
  );
  assert.equal(m.projectLiveCameras([LIVE_ROW], noNames)[0].location, '');
});

test('no identifier ever reaches a rendered field', () => {
  const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, zoneId: 'zone-nope' }], noNames);
  for (const field of [camera.name, camera.location, camera.zone ?? '']) {
    for (const id of ['camera-1', 'cam-01', 'agent-1', 'site-1', 'zone-nope']) {
      assert.equal(field.includes(id), false, `${field} / ${id}`);
    }
  }
});

test('resourceId comes from the row id, because the payload has none', () => {
  // NativeApp.tsx:633 passes camera.id to the pool as resourceId. Falling back to
  // cameraId would send a camera id where the gateway expects a resource id. There is
  // no resourceId key on the row, so none is read.
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].resourceId, 'camera-1');
});

test('a camera with no agent id is kept but marked unstreamable', () => {
  // gridKey returns undefined without an agentId (nativeLiveGridPlaybackPool.ts:154-160)
  // and requestSdPreviewTicket throws on a blank one. The camera still belongs in the
  // list; it simply cannot be played, and the tile must say so rather than fail silently.
  const { agentId, ...withoutAgent } = LIVE_ROW;
  const [camera] = m.projectLiveCameras([withoutAgent], maps);
  assert.equal(camera.agentId, null);
  assert.equal(camera.streamable, false);
});

test('a camera without a camera identifier is unaddressable and is dropped', () => {
  const { cameraId, ...withoutCameraId } = LIVE_ROW;
  assert.deepEqual(plain(m.projectLiveCameras([{ ...withoutCameraId, id: undefined }], maps)), []);
});

test('the zone name comes off the row, because the endpoint sends zoneLabel', () => {
  // mobile-live.service.ts:92-111 emits zoneLabel. Reading a non-existent zoneName
  // instead sent every camera into the "Other cameras" catch-all while the correct
  // zone name sat unread on the row.
  const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, zoneLabel: 'Entrance' }], noNames);
  assert.equal(camera.zone, 'Entrance');
  // The zone map is the fallback, not the first choice.
  assert.equal(m.projectLiveCameras([{ ...LIVE_ROW, zoneId: 'zone-1' }], maps)[0].zone, 'Entrance');
});

test('cameras group under their resolved zone, not an identifier', () => {
  const zoned = buildNameMaps({
    cameras: [
      { cameraId: 'cam-01', name: 'Main Gate' },
      { cameraId: 'cam-02', name: 'Bay 1' },
      { cameraId: 'cam-03', name: 'Bay 2' },
    ],
    sites: [{ id: 'site-1', name: 'HQ' }],
    zones: [
      { id: 'zone-1', name: 'Entrance' },
      { id: 'zone-2', name: 'Loading' },
    ],
  });
  const groups = m.groupLiveCameras(
    m.projectLiveCameras(
      [
        { ...LIVE_ROW, cameraId: 'cam-01', zoneId: 'zone-1' },
        { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', zoneId: 'zone-2' },
        { ...LIVE_ROW, id: 'camera-3', cameraId: 'cam-03', zoneId: 'zone-2' },
      ],
      zoned,
    ),
  );
  assert.deepEqual(plain(groups.map((g) => g.title)), ['Entrance', 'Loading']);
  assert.equal(groups[1].cameras.length, 2);
});

test('cameras with no resolvable zone fall into a named catch-all, never a blank heading', () => {
  const groups = m.groupLiveCameras(m.projectLiveCameras([LIVE_ROW], maps));
  assert.equal(groups[0].title, 'Other cameras');
});

test('search matches camera name and location, case-insensitively', () => {
  const searchable = buildNameMaps({
    cameras: [
      { cameraId: 'cam-01', name: 'Main Gate' },
      { cameraId: 'cam-02', name: 'Bay 1' },
    ],
    sites: [
      { id: 'site-1', name: 'HQ' },
      { id: 'site-2', name: 'Showroom' },
    ],
    zones: [],
  });
  const cameras = m.projectLiveCameras(
    [
      { ...LIVE_ROW, cameraId: 'cam-01' },
      { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', name: 'Bay 1', siteId: 'site-2' },
    ],
    searchable,
  );
  assert.deepEqual(plain(m.filterLiveCameras(cameras, 'main').map((c) => c.cameraId)), ['cam-01']);
  assert.deepEqual(plain(m.filterLiveCameras(cameras, 'SHOWROOM').map((c) => c.cameraId)), [
    'cam-02',
  ]);
  assert.equal(m.filterLiveCameras(cameras, '').length, 2);
});
