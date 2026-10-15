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
const { buildNameMaps } = loadServiceModule('../redesign-v2/state/records.ts');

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

test('the status production sends for an unmonitored camera reads as unknown, not degraded', () => {
  // `GET /api/mobile/v1/cameras` - the endpoint Camera Detail reads - returns the literal
  // string 'unknown' for all five of kgf-studio's cameras, captured 2026-07-28. Funnelling
  // unrecognised values into 'degraded' turned that admission of ignorance into a reported
  // fault on healthy cameras.
  assert.equal(m.projectLiveCameras([{ ...LIVE_ROW, status: 'unknown' }], maps)[0].health, null);
  assert.equal(
    m.projectLiveCameras([{ ...LIVE_ROW, status: 'provisioning' }], maps)[0].health,
    null,
  );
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
  // Falling back to cameraId would send a camera id where the gateway expects a
  // resource id. There is no resourceId key on the row, so none is read.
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

const zoned = buildNameMaps({
  cameras: [
    { cameraId: 'cam-01', name: 'Main Gate' },
    { cameraId: 'cam-02', name: 'Bay 1' },
    { cameraId: 'cam-03', name: 'Bay 2' },
  ],
  sites: [
    { id: 'site-1', name: 'HQ' },
    { id: 'site-2', name: 'Apex Warehouse' },
  ],
  zones: [
    { id: 'zone-1', name: 'Entrance' },
    { id: 'zone-2', name: 'Loading' },
  ],
});

const tree = (rows, names = zoned) => m.buildLiveTree(m.projectLiveCameras(rows, names));

test('the tree is site over zone over cameras, each level named, never an identifier', () => {
  const sites = tree([
    { ...LIVE_ROW, cameraId: 'cam-01', zoneId: 'zone-1' },
    { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', zoneId: 'zone-2' },
    { ...LIVE_ROW, id: 'camera-3', cameraId: 'cam-03', zoneId: 'zone-2', siteId: 'site-2' },
  ]);
  assert.deepEqual(
    plain(sites.map((site) => site.name)),
    ['Apex Warehouse', 'HQ'],
    'sites read as business names in alphabetical order',
  );
  const hq = sites.find((site) => site.name === 'HQ');
  // One floor bucket, because no floor can be named - see the floor test below.
  assert.equal(hq.floors.length, 1);
  assert.equal(hq.floors[0].name, null);
  assert.deepEqual(plain(hq.floors[0].zones.map((zone) => zone.name)), ['Entrance', 'Loading']);
  assert.equal(hq.cameraCount, 2);
  // No id from any level leaks into a key that could reach a heading.
  assert.equal(JSON.stringify(plain(sites)).includes('site-1'), false);
});

test('a camera whose site cannot be named is kept, under a plain heading, never an id', () => {
  const sites = tree([LIVE_ROW], buildNameMaps({ cameras: [], sites: [], zones: [] }));
  assert.equal(sites.length, 1);
  assert.equal(sites[0].name, 'Other cameras');
  assert.equal(sites[0].cameraCount, 1);
});

test('the floor level stays out of the tree while only an identifier is available', () => {
  // The gateway packs either a label or an id into floorId, and there is no floors
  // endpoint to tell them apart, so an id must never become a heading.
  const [onlyId] = m.projectLiveCameras([{ ...LIVE_ROW, floorId: 'flr_9a3c' }], zoned);
  assert.equal(onlyId.floor, null);
  // The day the row carries a real label, the middle level appears with no code change.
  const [labelled] = m.projectLiveCameras(
    [{ ...LIVE_ROW, floorId: 'flr_9a3c', floorLabel: 'Ground floor' }],
    zoned,
  );
  assert.equal(labelled.floor, 'Ground floor');
  const sites = tree([{ ...LIVE_ROW, floorLabel: 'Ground floor', zoneId: 'zone-1' }]);
  assert.equal(sites[0].floors[0].name, 'Ground floor');
  assert.equal(sites[0].floors[0].zoneCount, 1);
});

test('the site verdict counts only offline: recovering is not a place the owner lost', () => {
  const sites = tree([
    { ...LIVE_ROW, cameraId: 'cam-01', status: 'degraded' },
    { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', status: 'online' },
  ]);
  assert.equal(sites[0].offlineCount, 0);
  assert.equal(sites[0].healthKnown, true);
  const withOffline = tree([
    { ...LIVE_ROW, cameraId: 'cam-01', status: 'offline' },
    { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', status: 'online' },
  ]);
  assert.equal(withOffline[0].offlineCount, 1);
});

test('a site whose cameras are all malfunctioning is counted, not called all online', () => {
  // Degraded hit neither the offline branch nor the unknown branch, so a site whose
  // every camera was broken carried offlineCount 0 and healthKnown true - and the
  // verdict line read "all online" directly under a header that said otherwise.
  const sites = tree([
    { ...LIVE_ROW, cameraId: 'cam-01', status: 'degraded' },
    { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', status: 'degraded' },
  ]);
  assert.equal(sites[0].degradedCount, 2);
  assert.equal(sites[0].offlineCount, 0);
  const healthy = tree([{ ...LIVE_ROW, cameraId: 'cam-01', status: 'online' }]);
  assert.equal(healthy[0].degradedCount, 0);
});

test('a site with any unreadable status cannot be reported as all online', () => {
  const sites = tree([
    { ...LIVE_ROW, cameraId: 'cam-01', status: 'online' },
    { ...LIVE_ROW, id: 'camera-2', cameraId: 'cam-02', status: undefined },
  ]);
  assert.equal(sites[0].healthKnown, false);
  assert.equal(sites[0].offlineCount, 0);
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

// The shape production actually sends, captured from `GET /api/mobile/v1/live/cameras`
// on 2026-07-28 through the running app's own network layer on a real device.
//
// This test exists because its absence cost a whole tab. Every prior fixture in this
// file is FLAT (`cameraId`, `name`, `status`), the wire is NESTED, and nothing here
// ever checked the difference - so `projectLiveCameras` dropped all five real cameras
// on its "no addressable id" guard while eighteen tests stayed green and the Live tab
// told the owner "No cameras yet".
//
// If the payload shape changes again, change this fixture only by re-capturing from a
// device. Do not hand-edit it to match the code.
const WIRE_ROW = {
  identity: {
    resourceId: 'cam-resource-0000000000000000001',
    cameraId: 'cam-04',
    agentId: 'agent-00000000000000000001',
    siteId: 'kgf-studio',
    zoneId: 'zone-000000000000000000000000000001',
  },
  location: { cameraName: 'Corridor' },
  sourceStatus: 'online',
  availability: 'available',
  capabilities: {
    live: true,
    qualitySelection: false,
    snapshot: false,
    recordings: false,
    audio: false,
    diagnostics: false,
    reboot: false,
  },
  freshness: { generatedAt: '2026-07-28T05:18:15.412Z', completeness: 'complete' },
};

test('projects the nested wire row the gateway actually sends, rather than dropping it', () => {
  const cameras = m.projectLiveCameras([WIRE_ROW], maps);

  assert.equal(cameras.length, 1, 'the row must not be dropped for want of a flat id');

  const camera = cameras[0];
  assert.equal(camera.cameraId, 'cam-04');
  assert.equal(camera.resourceId, 'cam-resource-0000000000000000001');
  assert.equal(camera.agentId, 'agent-00000000000000000001');
  // No agent id means no preview socket, so a real agent id must survive the projection.
  assert.equal(camera.streamable, true);
  // The human name lives at location.cameraName, not at a top-level `name`.
  assert.equal(camera.name, 'Corridor');
  // sourceStatus is the wire's name for what readCameraHealth calls `status`. Reading
  // the wrong key sent every online camera through the unrecognised branch and reported
  // it degraded - which is what put "Camera not working properly" on five good cameras.
  assert.equal(camera.health, 'online');
});

test('a nested row still yields no identifier as a display name', () => {
  const unnamed = {
    ...WIRE_ROW,
    identity: { ...WIRE_ROW.identity, cameraId: 'cam-09' },
    location: {},
  };
  const [camera] = m.projectLiveCameras([unnamed], maps);
  assert.ok(camera, 'a nameless camera is still addressable and must be kept');
  assert.notEqual(camera.name, 'cam-09', 'an identifier must never become a label');
  assert.notEqual(camera.name, camera.resourceId);
});

test('a camera the server says does not offer live view is not offered as playable', () => {
  // capabilities.live rides on every wire row and nothing read it, so the client's
  // only test of playability was "does it have an agent id" - which would put a tile
  // on screen that says "Connecting" and can never succeed.
  const refused = { ...WIRE_ROW, capabilities: { ...WIRE_ROW.capabilities, live: false } };
  assert.equal(m.projectLiveCameras([refused], maps)[0].streamable, false);
  assert.equal(m.projectLiveCameras([WIRE_ROW], maps)[0].streamable, true);
  // A gateway that sends no capabilities at all must not have every camera silently
  // turned unplayable - the agent id still decides.
  assert.equal(m.projectLiveCameras([LIVE_ROW], maps)[0].streamable, true);
});

test('an unreadable source status is not reported as a healthy camera', () => {
  const odd = { ...WIRE_ROW, sourceStatus: undefined };
  const [camera] = m.projectLiveCameras([odd], maps);
  assert.notEqual(camera.health, 'online', 'unknown must never read as online');
});

test('six-state health preserves online idle playback eligibility and rejects unknown labels', () => {
  const records = loadServiceModule('../redesign-v2/live/records.ts');
  const maps = buildNameMaps({ cameras: [], sites: [], zones: [] });
  const [idle] = m.projectLiveCameras([{ ...LIVE_ROW, healthState: 'idle' }], maps);
  assert.equal(idle.health, 'online');
  assert.equal(idle.healthState, 'idle');
  assert.equal(idle.streamable, true);
  assert.equal(records.streamingHealthLabel('idle'), 'Online · Idle');
  assert.equal(records.streamingHealthLabel('starting'), 'Starting');
  assert.equal(records.streamingHealthLabel('streaming'), 'Streaming');
  assert.equal(records.streamingHealthLabel('stream_fault'), 'Stream fault');
  assert.equal(records.streamingHealthLabel('offline'), 'Offline');
  assert.equal(records.streamingHealthLabel('status_unavailable'), 'Streaming status unavailable');
  assert.equal(records.readStreamingHealth({healthState:'invented'}), undefined);
});

test('frame receipt preserves canonical UTC independently of source health in both row shapes', () => {
  const receipt = '2026-10-14T07:00:00.123Z';
  for (const status of ['online', 'offline', 'degraded']) {
    const [flat] = m.projectLiveCameras([{ ...LIVE_ROW, status, lastFrameAt: receipt }], maps);
    const [nested] = m.projectLiveCameras([{ identity: { resourceId: 'camera-1', cameraId: 'cam-01' },
      sourceStatus: status, lastFrameAt: receipt }], maps);
    assert.equal(flat.lastFrameAt, receipt);
    assert.equal(nested.lastFrameAt, receipt);
    assert.equal(nested.resourceId, 'camera-1');
    assert.equal(nested.cameraId, 'cam-01');
    assert.equal(nested.health, status);
  }
});

test('absent and malformed receipt never reuse status, metadata or generated time', () => {
  for (const lastFrameAt of [undefined, null, '', 'invalid', 123, '2026-02-30T00:00:00.000Z',
    '2026-10-15T07:00:00Z', '2026-10-15T08:00:00.000+01:00', '1970-01-01T00:00:00.000Z']) {
    const [camera] = m.projectLiveCameras([{ ...LIVE_ROW, lastFrameAt,
      updatedAt: '2026-10-15T07:01:00.000Z', freshness: { generatedAt: '2026-10-15T07:02:00.000Z' } }], maps);
    assert.equal(camera.lastFrameAt, null);
  }
});
