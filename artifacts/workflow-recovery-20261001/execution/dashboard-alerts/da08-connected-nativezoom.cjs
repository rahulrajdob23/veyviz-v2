'use strict';
// DA08 focused connected workflow. Accepted DA02 runner remains immutable.
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const assert = require('node:assert/strict'), { randomUUID, createHash } = require('node:crypto');
const { spawn } = require('node:child_process'), mongoose = require('mongoose');
const { Module } = require('@nestjs/common'), { NestFactory, Reflector } = require('@nestjs/core');
const { I18nModule, I18nJsonLoader } = require('nestjs-i18n');
const { freePort, tcpOwner, deadline, safeError } = require('../ai-sync/runtime.cjs');
const root = path.resolve(__dirname, '../../../..'), resumeId = process.env.DA08_RESUME_ID, id = resumeId || randomUUID(), tenantId = `da08-${id}`;
const dbName = `workflow_da08_${id.replaceAll('-', '')}`;
const prefix = path.join(__dirname, `da08-connected-${new Date().toISOString().replaceAll(':', '-')}-${id}`);
const cleanup = [], pins = [], sha = bytes => createHash('sha256').update(bytes).digest('hex');
const proof = { id, tenantId, dbName, stage: 'preflight', completed: false, businessWrites: 0, limits: [
  'Actual compiled Web/BFF, Gateway controllers/guards/filter, Topology/Alerts/Analytics TCP, authenticated native Runtime Config policy HTTP read and owned Mongo models. No fulfilled product replies.',
  'Native local E2E human session and controlled scoped Gateway/Topology IAM leaves; no Keycloak, native IAM, machine identity or deployed staging proof.',
  'Twenty-six retained DA02 fixture rows remain unchanged; one DA08 focused alert and its recording are created through actual native Alert/Recordings owner ingest contracts in this isolated database.',
  'The focused recording reuses the accepted decoded F06/V04 MP4 bytes; a JPEG snapshot is decoded from that same MP4. Local object fixtures do not imply external storage authorization.',
  'Analytics infrastructure reads native Mongo and merges actual Alerts owner stats. The explicit link chooses detection-event-time incidents; no aggregate/list count or window-equivalence claim.',
  'Browser blocks non-read business API requests. No provider, live media, publication, external message, deployment or other-tenant data mutation. Native Date is unchanged.',
] };
function product(owner, file) {
  const source = path.join(root, 'services', owner, 'src', `${file}.ts`), dist = path.join(root, 'services', owner, 'dist', `${file}.js`);
  assert(fs.statSync(dist).mtimeMs >= fs.statSync(source).mtimeMs, `stale:${owner}/${file}`);
  pins.push({ source: path.relative(root, source), dist: path.relative(root, dist), sourceSha: sha(fs.readFileSync(source)), distSha: sha(fs.readFileSync(dist)) });
  return require(dist);
}
function unused(name) { return new Proxy({}, { get(_target, key) { if (key === 'then' || typeof key === 'symbol' || /^onModule|^onApplication|^beforeApplication/.test(key)) return undefined; return () => { throw Error(`unused_fixture_leaf:${name}:${String(key)}`); }; } }); }
async function assertFree(port) { const server = net.createServer(); await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); }); await new Promise(ok => server.close(ok)); }
function exit(child) { return new Promise((ok, no) => { if (child.exitCode !== null || child.signalCode !== null) return ok(child.exitCode); child.once('error', no); child.once('exit', ok); }); }
function child(args, env, log) { const fd = fs.openSync(log, 'wx'); cleanup.push(() => fs.closeSync(fd)); const proc = spawn(process.execPath, args, { cwd: path.join(root, 'apps/web'), env, windowsHide: true, stdio: ['ignore', fd, fd] }); proc.on('error', e => proc.fixtureError = safeError(e)); cleanup.push(async () => { if (proc.exitCode === null && proc.signalCode === null) { const done = exit(proc); proc.kill(); await deadline(done, 'child_stop', 5000); } }); return proc; }
function checkpoint(name, phase, observed) { proof.progress = { name, phase, observed }; fs.writeFileSync(prefix + '-progress.json', JSON.stringify(proof, null, 2)); }
async function main() { try {
  if (process.env.DA08_NATIVE_ONLY !== '1') { await assertFree(3001); await assertFree(3100); await assertFree(4012); }
  const build = path.join(root, 'apps/web/.next/BUILD_ID'); proof.buildId = fs.readFileSync(build, 'utf8').trim();
  assert(process.env.DA08_EXPECTED_BUILD_ID, 'Set the reviewed compiled Web BUILD_ID explicitly');
  assert.equal(proof.buildId, process.env.DA08_EXPECTED_BUILD_ID);
  const webFiles = ['app/[locale]/alerts/page.tsx', 'app/[locale]/recordings/page.tsx', 'app/[locale]/live/page.tsx', 'app/[locale]/admin/tools/drawing/page.tsx', 'i18n/messages/ar.json'];
  for (const file of webFiles) assert(fs.statSync(build).mtimeMs >= fs.statSync(path.join(root, 'apps/web', file)).mtimeMs, `stale_web:${file}`);
  proof.hashes = { runner: sha(fs.readFileSync(__filename)), browser: sha(fs.readFileSync(path.join(__dirname, 'da08-connected-nativezoom-browser.cjs'))), browserTail: sha(fs.readFileSync(path.join(__dirname, 'da08-connected-nativezoom-browser-tail.cjs'))), web: Object.fromEntries(webFiles.map(file => [file, sha(fs.readFileSync(path.join(root, 'apps/web', file)))])) };
  for (const key of Object.keys(process.env)) if (/^(INTERNAL_SERVICE|TOPOLOGY|ANALYTICS_SERVICE|ALERTS_SERVICE)/.test(key) && /TOKEN|TLS|CERT|KEY/.test(key)) delete process.env[key];
  Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: randomUUID(), INTERNAL_SERVICE_TLS_ENABLED: 'false', TOPOLOGY_SERVICE_HOST: '127.0.0.1', TOPOLOGY_SERVICE_TLS_ENABLED: 'false', ANALYTICS_SERVICE_HOST: '127.0.0.1', ANALYTICS_SERVICE_TLS_ENABLED: 'false', ALERTS_SERVICE_HOST: '127.0.0.1', ALERTS_SERVICE_TLS_ENABLED: 'false' });
  const connection = await deadline(mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 5000, maxPoolSize: 5 }).asPromise(), 'mongo'); cleanup.push(() => connection.close());
  if (process.env.DA08_NATIVE_ONLY !== '1') {
    const { MongoRuntimeConfigAuthorityStore } = product('runtime-config-controller', 'authority-store');
    const { RuntimeConfigController } = product('runtime-config-controller', 'controller');
    const { createHealthServer } = product('runtime-config-controller', 'health');
    const runtimeAuthority = new MongoRuntimeConfigAuthorityStore(connection.db); await runtimeAuthority.initialize();
    const runtimeController = new RuntimeConfigController(unused('Kubernetes mutation'), unused('Runtime topology mutation'), {}, undefined, runtimeAuthority);
    const runtimeToken = randomUUID(); process.env.RUNTIME_CONFIG_INTERNAL_TOKEN = runtimeToken; delete process.env.RUNTIME_CONFIG_INTERNAL_TOKEN_FILE;
    process.env.RUNTIME_CONFIG_OWNER_BASE_URL = 'http://runtime-config-controller:4012';
    const runtime = createHealthServer({ startedAt: new Date().toISOString(), lastStatus: null, controller: runtimeController, internalToken: runtimeToken });
    await deadline(new Promise((ok, no) => { runtime.once('error', no); runtime.listen(4012, '127.0.0.1', ok); }), 'runtime_policy_owner'); cleanup.push(() => new Promise(ok => runtime.close(ok)));
    const dns = require('node:dns'), originalLookup = dns.lookup, originalPromiseLookup = dns.promises.lookup;
    dns.lookup = function (hostname, options, callback) { if (hostname !== 'runtime-config-controller') return originalLookup.apply(this, arguments); if (typeof options === 'function') { callback = options; options = {}; } queueMicrotask(() => options?.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4)); };
    dns.promises.lookup = async (hostname, options) => hostname === 'runtime-config-controller' ? options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 } : originalPromiseLookup.call(dns.promises, hostname, options);
    cleanup.push(() => { dns.lookup = originalLookup; dns.promises.lookup = originalPromiseLookup; });
  }
  const model = (owner, file, entity, name = `${owner}_${entity}`) => connection.model(name, product(owner, `models/${file}`)[entity.replace(/Entity$/, 'Schema')]);
  const m = {};
  for (const [key, file, entity] of [['sites', 'site.model', 'SiteEntity'], ['cameras', 'camera.model', 'CameraEntity'], ['agents', 'agent.model', 'AgentEntity'], ['zones', 'zone.model', 'ZoneEntity']]) m[key] = model('topology', file, entity);
  m.alerts = model('alerts', 'alert.model', 'AlertEntity'); m.incidents = model('alerts', 'alert-incident.model', 'AlertIncidentEntity'); m.types = model('alerts', 'alert-type.model', 'AlertTypeEntity');
  m.recordings = model('recordings', 'recording.model', 'RecordingEntity', 'da08_recordings');
  await Promise.all(Object.values(m).map(value => value.init()));
  const siteId = 'navigation-site', siteName = 'Owned navigation site', floorId = 'navigation-floor', floorName = 'Owned navigation floor', cameraId = 'navigation-video', registryId = 'navigation-registry', zoneId = 'navigation-zone';
  const type = 'navigation_owned_threshold', now = Number(process.env.DA08_FIXED_NOW || Date.now());
  if (!resumeId) {
    await m.sites.create({ tenantId, id: siteId, name: siteName });
    await m.agents.create({ tenantId, id: floorId, siteId, name: floorName, lastSeen: now });
    await m.zones.create({ tenantId, id: zoneId, floorId, name: 'Owned navigation zone', bounds: { x: 0, y: 0, width: 1, height: 1 } });
    await m.cameras.create({ tenantId, id: registryId, cameraId, siteId, agentId: floorId, zoneId, name: 'Owned navigation camera', rtspUrl: 'rtsp://127.0.0.1/owned-synthetic' });
    await m.types.create({ tenantId, key: type, label: 'Owned navigation threshold', category: 'operational', defaultSeverity: 'high', enabled: true });
    const rows = Array.from({ length: 26 }, (_, n) => ({ id: `owned-navigation-${n}`, tenantId, type, category: 'operational', severity: 'high', cameraId, cameraName: 'Owned navigation camera', siteId, floorId, floorName, zoneId, zoneName: 'Owned navigation zone', ts: now - 10000 - n, incidentId: `owned-navigation-incident-${n}`, dedupeKey: `navigation-${n}`, status: 'new', payloadShort: 'Owned navigation threshold', payload: {} }));
    await m.alerts.insertMany(rows);
    await m.incidents.insertMany(rows.map(row => ({ id: row.incidentId, tenantId, activeMatchKey: row.incidentId, lifecycle: 'rule_episode', episodeId: row.incidentId, ruleId: `owned-rule-${row.id}`, ruleName: 'Owned navigation rule', status: 'active', severity: row.severity, severityRank: 4, type, category: row.category, cameraId, cameraName: row.cameraName, siteId, floorId, floorName, zoneId, zoneName: row.zoneName, firstSeenAt: row.ts, lastSeenAt: row.ts, detectionCount: 1, latestEventId: row.id, latestEventAt: row.ts, sourceEventIds: [row.id], summary: row.payloadShort })));
  }
  const plain = value => JSON.parse(JSON.stringify(value));
  let before = plain({ alerts: await m.alerts.find({ tenantId }).sort({ id: 1 }).lean(), incidents: await m.incidents.find({ tenantId }).sort({ id: 1 }).lean(), recordings: await m.recordings.find({ tenantId }).sort({ id: 1 }).lean() });
  let beforeBytes = Buffer.from(JSON.stringify(before)); proof.fixtureBefore = { alerts: before.alerts.length, incidents: before.incidents.length, recordings: before.recordings.length, sha256: sha(beforeBytes) };
  fs.writeFileSync(prefix + '-fixture-before.json', beforeBytes, { flag: 'wx' }); checkpoint('whole owned fixture', 'before-browser', proof.fixtureBefore);
  const { TopologyDomainService } = product('topology', 'domains/topology/topology.service'), { TopologyDomainController } = product('topology', 'domains/topology/topology.controller'), { HttpRpcExceptionFilter } = product('topology', 'http-rpc-exception.filter');
  const { CamerasService } = product('topology', 'services/cameras.service'), { SitesService } = product('topology', 'services/sites.service'), { AgentsService } = product('topology', 'services/agents.service'), { ZonesService } = product('topology', 'services/zones.service');
  const topologyIam = { resolveAllowedCameraIdsForPermission: async input => new Set(input.tenantId === tenantId && input.principalIds.includes('local-admin') ? [registryId, cameraId] : []) };
  const topology = new TopologyDomainService(new AgentsService(m.agents, m.cameras, m.zones), new CamerasService(m.cameras), new SitesService(m.sites), new ZonesService(m.zones, m.cameras, unused('zone mutations')), undefined, undefined, undefined, topologyIam);
  const topoPort = await freePort(); process.env.TOPOLOGY_SERVICE_PORT = String(topoPort); const topo = await tcpOwner([TopologyDomainController], [{ provide: TopologyDomainService, useValue: topology }], topoPort, new HttpRpcExceptionFilter()); cleanup.push(() => topo.close());
  const { AppService } = product('alerts', 'app.service'), { AlertTypesService: NativeTypes } = product('alerts', 'services/alert-types.service'), { AlertsDomainService } = product('alerts', 'domains/alerts/alerts.service'), { AlertsDomainController } = product('alerts', 'domains/alerts/alerts.controller');
  const nativeTypes = new NativeTypes(m.types);
  // This isolated proof may persist its owned synthetic alert, but must never dispatch a real notification.
  const notificationSink = { notify: async () => { proof.notificationSink ??= { policy: 'suppressed-no-real-send', calls: 0 }; proof.notificationSink.calls += 1; return undefined; } };
  const alertOwner = new AppService(m.alerts, m.cameras, m.zones, m.agents, nativeTypes, { isEnabled: () => false }, notificationSink, unused('watchlist'), undefined, m.incidents);
  cleanup.push(() => alertOwner.topologyClient.close());
  const mediaBucket = 'da08-local-media';
  Object.assign(process.env, { GCS_PROJECT_ID: 'da08-local', GCS_ALERTS_BUCKET: mediaBucket, GCS_RECORDINGS_BUCKET: mediaBucket, GCS_PUBLIC_READ: 'false' });
  const { StorageService } = product('recordings', 'services/storage.service'), storage = new StorageService();
  const { AlertsMediaOwnerService } = product('alerts', 'services/media-owner.service');
  const { RecordingsMediaOwnerService } = product('recordings', 'services/media-owner.service');
  const { RecordingsService: NativeRecordings } = product('recordings', 'services/recordings.service');
  const { RecordingSchema } = product('recordings', 'models/recording.model');
  const nativeRecordings = new NativeRecordings(m.recordings, undefined, storage, new RecordingsMediaOwnerService(storage));
  const alerts = new AlertsDomainService(alertOwner, nativeTypes, unused('taxonomy mutations'), unused('routing mutations'), unused('delivery mutations'), new AlertsMediaOwnerService(storage), undefined, m.alerts, m.types);
  const clipPath = path.join(root, 'artifacts/workflow-recovery-20261001/execution/fixtures/synthetic-people-vehicles.mp4');
  const snapshotPath = path.join(__dirname, 'fixtures/da08-owned-snapshot.jpg');
  const clipBytes = fs.readFileSync(clipPath), snapshotBytes = fs.readFileSync(snapshotPath);
  assert.equal(sha(clipBytes), 'bfd684df43fb5997bc52dbcdfb9706578048cf6e252f8bcce6bc3a48b6290f5f');
  assert.equal(sha(snapshotBytes), '3f41245aaa403c1ee8b11b0ab600dd1570254c5bb1ba3e4fec23df0b2d752f8c');
  const alertId = `owned-da08-${id}`, recordingId = `owned-da08-recording-${id}`, eventTime = Number(process.env.DA08_EVENT_TIME || now - 30000);
  const recordingObjectKey = `tenants/${tenantId}/recordings/${cameraId}/${recordingId}/clip.mp4`;
  let recordingAck, alertAck;
  if (!resumeId) {
    checkpoint('native recording owner ingest', 'before', { recordingId, tenantId, cameraId, siteId, objectKey: recordingObjectKey, clipSha256: sha(clipBytes), clipBytes: clipBytes.length });
    recordingAck = await nativeRecordings.ingest({ recordingId, camera: { id: cameraId, name: 'Owned navigation camera' }, site: { id: siteId, name: siteName }, floor: { id: floorId, name: floorName }, zone: { id: zoneId, name: 'Owned navigation zone' }, time: { start: eventTime - 8200, end: eventTime + 8267 }, media: { bucket: mediaBucket, objectKey: recordingObjectKey, sizeBytes: clipBytes.length, durationSeconds: 16.466667 }, metadata: { fixtureFamily: 'DA08', inputClipSha256: sha(clipBytes), decodedByAcceptedV04: true } }, tenantId);
    checkpoint('native recording owner ingest', 'after', { recordingAck });
  } else {
    const existingRecording = await m.recordings.findOne({ id: recordingId, tenantId }).lean();
    const existingAlert = await m.alerts.findOne({ id: alertId, tenantId }).lean();
    assert(existingRecording && existingAlert, 'resume requires existing owned alert and recording');
    assert.equal(existingRecording.identityVersion, 1); assert.equal(existingRecording.vaultKey, recordingObjectKey); assert.equal(existingAlert.payload?.aiRule?.ruleId, 'owned-rule-da08');
    recordingAck = { id: existingRecording.id, resumedExisting: true }; alertAck = { id: existingAlert.id, resumedExisting: true };
    proof.resumeExisting = { noSeedOrIngest: true, recordingId: existingRecording.id, alertId: existingAlert.id }; checkpoint('existing owner rows validated without writes', 'resume-before-browser', proof.resumeExisting);
    if (process.env.DA08_REBIND_RECORDING === '1') {
      assert.equal(existingRecording.cameraId, cameraId, 'only the known malformed alias fixture may be corrected');
      assert.equal(existingRecording.siteId, siteId); assert.equal(existingRecording.sizeBytes, clipBytes.length);
      assert.equal(existingRecording.durationSeconds, 16.466667); assert.equal(existingRecording.meta.inputClipSha256, sha(clipBytes));
      checkpoint('canonical recording camera correction', 'before-native-owner-update', { recordingId, previousCameraId: existingRecording.cameraId, canonicalCameraId: registryId, inputBytes: clipBytes.length, inputClipSha256: sha(clipBytes), decodedByAcceptedV04: true });
      const rebindBefore = plain({ alerts: await m.alerts.find({ tenantId }).sort({ id: 1 }).lean(), incidents: await m.incidents.find({ tenantId }).sort({ id: 1 }).lean(), recordings: await m.recordings.find({ tenantId }).sort({ id: 1 }).lean() });
      fs.writeFileSync(prefix + '-recording-rebind-before.json', JSON.stringify(rebindBefore, null, 2), { flag: 'wx' });
      recordingAck = await nativeRecordings.ingest({ recordingId, camera: { id: registryId, name: 'Owned navigation camera' }, site: { id: siteId, name: siteName }, floor: { id: floorId, name: floorName }, zone: { id: zoneId, name: 'Owned navigation zone' }, time: { start: eventTime - 8200, end: eventTime + 8267 }, media: { bucket: mediaBucket, objectKey: recordingObjectKey, sizeBytes: clipBytes.length, durationSeconds: 16.466667 }, metadata: { fixtureFamily: 'DA08', inputClipSha256: sha(clipBytes), decodedByAcceptedV04: true } }, tenantId);
      const rebindAfter = plain({ alerts: await m.alerts.find({ tenantId }).sort({ id: 1 }).lean(), incidents: await m.incidents.find({ tenantId }).sort({ id: 1 }).lean(), recordings: await m.recordings.find({ tenantId }).sort({ id: 1 }).lean() });
      const expected = structuredClone(rebindBefore), target = expected.recordings.find(row => row.id === recordingId);
      assert(target, 'existing owned recording located in whole-fixture snapshot'); target.cameraId = registryId;
      assert.deepEqual(rebindAfter, expected, 'canonical correction may change only the focused recording cameraId');
      fs.writeFileSync(prefix + '-recording-rebind-after.json', JSON.stringify(rebindAfter, null, 2), { flag: 'wx' });
      before = rebindAfter;
      const correctedBytes = Buffer.from(JSON.stringify(before));
      beforeBytes = correctedBytes;
      proof.fixtureBefore = { alerts: before.alerts.length, incidents: before.incidents.length, recordings: before.recordings.length, sha256: sha(correctedBytes), baseline: 'post-canonical-cameraId-correction' };
      fs.writeFileSync(prefix + '-fixture-before-browser.json', JSON.stringify(before, null, 2), { flag: 'wx' });
      proof.recordingFixtureCorrection = { ownerMethod: 'RecordingsService.ingest', sameRecordingId: recordingId, changedPaths: [`recordings[id=${recordingId}].cameraId`], previousCameraId: cameraId, cameraId: registryId, alertReingest: false, newRecordCreated: false, expectedFixtureOnly: true, inputClipSha256: sha(clipBytes), inputClipBytes: clipBytes.length, beforeSnapshot: path.basename(prefix + '-recording-rebind-before.json'), afterSnapshot: path.basename(prefix + '-recording-rebind-after.json') };
      checkpoint('canonical recording camera correction', 'after-exact-fixture-diff', proof.recordingFixtureCorrection);
    }
  }
  const recordingOwnerRead = await nativeRecordings.getById(recordingId, tenantId, [registryId]); const recordingStored = await m.recordings.findOne({ id: recordingId, tenantId }).lean(); assert.equal(recordingOwnerRead.id, recordingId); assert.equal(recordingOwnerRead.cameraId, registryId); assert.equal(recordingStored.identityVersion, 1); assert.equal(recordingStored.cameraId, registryId); assert.equal(recordingStored.vaultKey, recordingObjectKey); assert.equal(recordingStored.sizeBytes, clipBytes.length); assert.equal(recordingStored.meta.inputClipSha256, sha(clipBytes));
  const recordingList = await nativeRecordings.list({ page: 1, limit: 50, cameraResourceId: registryId, siteId, from: eventTime - 90000, to: eventTime + 90000 }, tenantId);
  assert(recordingList.data.some(row => row.id === recordingId), 'canonical native list returns same owned recording');
  proof.recordingAuthorityRead = { getById: { ownerMethod: 'RecordingsService.getById', recordingId: recordingOwnerRead.id, cameraId: recordingOwnerRead.cameraId, identityVersion: recordingStored.identityVersion, siteId: recordingStored.siteId, start: recordingStored.tStart, end: recordingStored.tEnd, bucket: recordingStored.storageBucket, objectKey: recordingStored.vaultKey, sizeBytes: recordingStored.sizeBytes, durationSeconds: recordingStored.durationSeconds, inputClipSha256: recordingStored.meta.inputClipSha256 }, list: { ownerMethod: 'RecordingsService.list', query: { cameraResourceId: registryId, siteId, from: eventTime - 90000, to: eventTime + 90000 }, returnedIds: recordingList.data.map(row => row.id), ownedRecordingReturned: true } }; checkpoint('native canonical recording get and list', 'after', proof.recordingAuthorityRead);
  const snapshotObjectKey = `tenants/${tenantId}/alerts/${alertId}/snapshot.jpg`;
  if (!resumeId) {
    checkpoint('native alert owner ingest', 'before', { alertId, eventTime, snapshotObjectKey, snapshotSha256: sha(snapshotBytes), ruleId: 'owned-rule-da08' });
    alertAck = await alerts.alertsIngest({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, body: { alertId, type, severity: 'high', category: 'operational', timestamp: eventTime, camera: { id: cameraId, name: 'Owned navigation camera' }, floor: { id: floorId, name: floorName }, zone: { id: zoneId, name: 'Owned navigation zone' }, snapshot: { bucket: mediaBucket, objectKey: snapshotObjectKey, sizeBytes: snapshotBytes.length }, alertRecording: { bucket: mediaBucket, objectKey: recordingObjectKey, sizeBytes: clipBytes.length, durationSeconds: 16.466667 }, metadata: { siteId, aiRule: { ruleId: 'owned-rule-da08', ruleName: 'Owned DA08 navigation rule', intent: 'queue_zone', metrics: { queueDepth: 3 } } } } });
    checkpoint('native alert owner ingest', 'after', { alertAck });
  }
  const focusedAlertRow = await m.alerts.findOne({ tenantId, id: alertId }).lean(); assert(focusedAlertRow, 'native_alert_owner_persisted'); assert.equal(focusedAlertRow.alertRecordingBucket, mediaBucket); assert.equal(focusedAlertRow.alertRecordingObjectKey, recordingObjectKey); assert.equal(focusedAlertRow.payload?.aiRule?.ruleId, 'owned-rule-da08'); proof.alertAuthorityRead = { id: focusedAlertRow.id, tenantId: focusedAlertRow.tenantId, cameraId: focusedAlertRow.cameraId, siteId: focusedAlertRow.siteId, eventTime: focusedAlertRow.ts, recordingBucket: focusedAlertRow.alertRecordingBucket, recordingObjectKey: focusedAlertRow.alertRecordingObjectKey, aiRule: focusedAlertRow.payload.aiRule }; checkpoint('native alert fresh persisted owner read with scoped rule and recording', 'after', proof.alertAuthorityRead);
  proof.nativeIngest = { alertId, recordingId, eventTime, recordingAck, alertAck, recordingObjectKey, snapshotObjectKey, clipSha256: sha(clipBytes), clipBytes: clipBytes.length, snapshotSha256: sha(snapshotBytes), snapshotBytes: snapshotBytes.length };
  if (process.env.DA08_NATIVE_ONLY === '1') {
    for (const pin of pins) { assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceSha); assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distSha); }
    proof.nativeAdmissionOnly = true; proof.completed = true; return;
  }
  const alertPort = await freePort(); process.env.ALERTS_SERVICE_PORT = String(alertPort); const alertApp = await tcpOwner([AlertsDomainController], [{ provide: AlertsDomainService, useValue: alerts }], alertPort, new HttpRpcExceptionFilter()); cleanup.push(() => alertApp.close());
  const { RecordingsDomainService } = product('recordings', 'domains/recordings/recordings.service');
  const { RecordingsDomainController } = product('recordings', 'domains/recordings/recordings.controller');
  const recordingsDomain = new RecordingsDomainService(nativeRecordings);
  cleanup.push(() => recordingsDomain.topologyClient.close());
  const recordingsPort = await freePort(); process.env.RECORDINGS_SERVICE_PORT = String(recordingsPort); process.env.RECORDINGS_SERVICE_HOST = '127.0.0.1'; process.env.RECORDINGS_SERVICE_TLS_ENABLED = 'false';
  const recordingsApp = await tcpOwner([RecordingsDomainController], [{ provide: RecordingsDomainService, useValue: recordingsDomain }], recordingsPort, new HttpRpcExceptionFilter()); cleanup.push(() => recordingsApp.close());
  const a = {}; for (const [key, file, entity] of [['cameras', 'camera.model', 'CameraEntity'], ['agents', 'agent.model', 'AgentEntity'], ['heartbeats', 'heartbeat.model', 'HeartbeatEntity'], ['live', 'live-state.model', 'LiveStateEntity'], ['perimeters', 'perimeter.model', 'PerimeterEntity'], ['events', 'perimeter-event.model', 'PerimeterEventEntity'], ['lnpr', 'lnpr-event.model', 'LnprEventEntity'], ['visits', 'lpr-visit-session.model', 'LprVisitSessionEntity'], ['policies', 'lpr-vehicle-policy.model', 'LprVehiclePolicyEntity'], ['purposes', 'lpr-purpose.model', 'LprPurposeEntity']]) a[key] = model('analytics', file, entity);
  const { OperationalTelemetryService } = product('analytics', 'services/operational-telemetry.service'), { AnalyticsQueriesService } = product('analytics', 'services/analytics-queries.service'), { AnalyticsDomainService } = product('analytics', 'domains/analytics/analytics.service'), { AnalyticsCoreController } = product('analytics', 'domains/analytics-core/analytics-core.controller');
  const telemetry = new OperationalTelemetryService(a.cameras, a.agents, a.heartbeats, a.live, a.perimeters, a.events); cleanup.push(() => telemetry.topologyClient.close());
  const queries = new AnalyticsQueriesService(a.perimeters, a.events, m.alerts, m.agents, a.cameras, a.lnpr, a.visits, a.policies, a.purposes, unused('analytics mutations'));
  const analytics = new AnalyticsDomainService(queries, undefined, undefined, new (product('analytics', 'services/dashboard-read-model.service').DashboardReadModelService)(telemetry), telemetry);
  const analyticsPort = await freePort(); process.env.ANALYTICS_SERVICE_PORT = String(analyticsPort); const analyticsApp = await tcpOwner([AnalyticsCoreController], [{ provide: AnalyticsDomainService, useValue: analytics }], analyticsPort, new HttpRpcExceptionFilter()); cleanup.push(() => analyticsApp.close());
  const { PermissionsResolverService } = product('api-gateway', 'auth/permissions-resolver.service'), { RolesGuard } = product('api-gateway', 'auth/roles.guard'), { PermissionsGuard } = product('api-gateway', 'auth/permissions.guard');
  const permissions = ['dashboard.snapshots.read', 'dashboard.history.read', 'dashboard.events.read', 'alerts.alerts.read', 'alerts.stats.read', 'analytics.infrastructure.read', 'camera.streams.read', 'camera.registry.read', 'recording.files.read', 'topology.agents.read', 'topology.zones.read', 'topology.sites.read'];
  const grants = { resolvePermissions: async (tenant, kind, principal) => tenant === tenantId && kind === 'user' && principal === 'local-admin' ? permissions : [], resolveAllowedCameraIds: async (tenant, kind, principals) => tenant === tenantId && kind === 'user' && principals.includes('local-admin') ? [registryId, cameraId] : [], hasAnyScopedPermission: async () => false, recordPolicyDecision: async () => {} };
  const controllers = [], providers = [];
  for (const [file, name] of [['api/dashboard/dashboard', 'Dashboard'], ['api/alerts/alerts', 'Alerts'], ['api/analytics/analytics', 'Analytics'], ['api/agents/agents', 'Agents'], ['api/zones/zones', 'Zones'], ['api/sites/sites', 'Sites'], ['api/cameras/cameras', 'Cameras'], ['api/recordings/recordings', 'Recordings']]) { controllers.push(product('api-gateway', `${file}.controller`)[`${name}Controller`]); providers.push(product('api-gateway', `${file}.service`)[`${name}Service`]); }
  const cameraController = controllers.find(controller => controller.name === 'CamerasController');
  for (const type of Reflect.getMetadata('design:paramtypes', cameraController).slice(1)) providers.push({ provide: type, useValue: unused(type.name) });
  const { AlertTypesService } = product('api-gateway', 'services/alert-types.service'); providers.push(AlertTypesService);
  const { LprAuthorityRoutingService } = product('api-gateway', 'api/lpr/lpr-authority-routing.service'); providers.push({ provide: LprAuthorityRoutingService, useValue: unused('LPR not permitted') });
  const { LiveService } = product('api-gateway', 'api/live/live.service'), { LiveController } = product('api-gateway', 'api/live/live.controller');
  const live = new LiveService(unused('RTSP auth'), grants); controllers.push(LiveController); providers.push({ provide: LiveService, useValue: live });
  for (const type of Reflect.getMetadata('design:paramtypes', LiveController).slice(1)) providers.push({ provide: type, useValue: unused(type.name) });
  for (const key of ['alertsClient', 'incidentsClient', 'topologyClient']) cleanup.push(() => live[key].close());
  const { AppI18nService } = product('api-gateway', 'i18n/app-i18n.service'), { RequestLanguageResolver } = product('api-gateway', 'i18n/request-language.resolver'), { ProblemDetailsFilter } = product('api-gateway', 'common/problem.filter');
  class FixtureGateway {} Module({ imports: [I18nModule.forRoot({ fallbackLanguage: 'en', loader: I18nJsonLoader, loaderOptions: { path: path.join(root, 'services/api-gateway/src/i18n'), watch: false }, resolvers: [RequestLanguageResolver] })], controllers, providers: [...providers, AppI18nService, { provide: PermissionsResolverService, useValue: grants }] })(FixtureGateway);
  const gateway = await NestFactory.create(FixtureGateway, { logger: false, abortOnError: false }); cleanup.push(() => gateway.close());
  for (const provider of providers.filter(value => typeof value === 'function')) { const value = gateway.get(provider); for (const key of ['alertsClient', 'alertsAuthorityClient', 'topologyClient', 'analyticsClient', 'dashboardClient']) if (value[key]?.close) cleanup.push(() => value[key].close()); }
  gateway.use((req, res, next) => { if (req.headers.authorization === 'Bearer local-e2e-access-token-admin') req.user = { sub: 'local-admin', tenantId, principalType: 'user', principalIds: ['local-admin'], roles: ['admin'], permissions: [], raw: {} }; if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) { proof.businessWrites++; return res.status(405).end(); } next(); });
  gateway.useGlobalGuards(new RolesGuard(new Reflector()), new PermissionsGuard(new Reflector(), grants));
  const problemFilter = new ProblemDetailsFilter(gateway.get(AppI18nService));
  gateway.useGlobalFilters({ catch(error, host) { (proof.gatewayErrors ??= []).push({ ...safeError(error), frames: String(error.stack ?? '').split('\n').filter(line => /\bat\s/.test(line)).slice(0, 5) }); return problemFilter.catch(error, host); } });
  await deadline(gateway.listen(3001, '127.0.0.1'), 'gateway'); const gatewayUrl = 'http://127.0.0.1:3001', webUrl = 'http://127.0.0.1:3100';
  for (const route of ['/api/sites', '/api/agents', '/api/zones', '/api/cameras/registry', '/api/live/cameras', '/api/alerts/taxonomy', '/api/alerts?view=incidents&limit=25', `/api/alerts?view=events&limit=50&cameraId=${registryId}&siteId=${siteId}&from=${eventTime - 90000}&to=${eventTime + 90000}`, '/api/alerts/stats', `/api/recordings?cameraId=${registryId}&siteId=${siteId}&from=${eventTime - 90000}&to=${eventTime + 90000}`, '/api/analytics/infrastructure', '/api/dashboard/snapshot']) { const response = await fetch(gatewayUrl + route, { headers: { authorization: 'Bearer local-e2e-access-token-admin' }, signal: AbortSignal.timeout(10000) }); const body = response.status === 200 ? await response.json() : undefined; const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []; (proof.preflight ??= []).push({ route, status: response.status, ownerIds: route.includes('recordings') || route.includes('view=events') ? rows.map(row => row.id) : undefined }); assert.equal(response.status, 200, `preflight:${route}`); if (route.startsWith('/api/recordings')) assert(rows.some(row => row.id === recordingId), 'actual_recordings_owner_read'); if (route.includes('view=events')) { const focused = rows.find(row => row.id === alertId); assert(focused, 'actual_alert_owner_read'); assert.equal(focused.payload?.aiRule?.ruleId, 'owned-rule-da08', 'alert_rule_handoff_identity'); proof.focusedAlertOwnerRead = { id: focused.id, cameraId: focused.cameraId, siteId: focused.siteId, ruleId: focused.payload.aiRule.ruleId }; } }
  const dnsLeaf = path.join(__dirname, '../notifications-ui/local-upstreams.cjs'); proof.hashes.dnsLeaf = sha(fs.readFileSync(dnsLeaf));
  const env = { ...process.env, NODE_ENV: 'production', API_BASE_CORE: gatewayUrl, API_BASE_ALERTS: 'http://api-gateway-alerts:3001', API_BASE_TOPOLOGY: 'http://api-gateway-core:3001', API_BASE_REPORTS: 'http://api-gateway-core:3001', APP_HOST: '127.0.0.1', E2E_AUTH_MODE: 'local', E2E_DEFAULT_TENANT: tenantId, KEYCLOAK_ALLOWED_TENANTS: tenantId, NEXTAUTH_SECRET: 'playwright-smoke-secret-2026', NEXTAUTH_URL: webUrl, E2E_WEB_BASE_URL: webUrl };
  const web = child(['--require', dnsLeaf, require.resolve('next/dist/bin/next', { paths: [path.join(root, 'apps/web')] }), 'start', '-p', '3100', '-H', '127.0.0.1'], env, prefix + '-web.log');
  let ready = false; const until = Date.now() + 45000; while (Date.now() < until) { if (web.fixtureError || web.exitCode !== null) throw Error('web_startup_failed'); try { if ((await fetch(webUrl + '/en/alerts', { signal: AbortSignal.timeout(1000) })).status < 500) { ready = true; break; } } catch {} await new Promise(ok => setTimeout(ok, 250)); } assert(ready, 'web_startup_deadline');
  Object.assign(process.env, env);
  proof.stage = 'actual_browser'; const browserRunner = process.env.DA08_BROWSER_TAIL === '1' ? './da08-connected-nativezoom-browser-tail.cjs' : './da08-connected-nativezoom-browser.cjs'; proof.browserMode = process.env.DA08_BROWSER_TAIL === '1' ? 'missing-recording-and-drawing-handoffs-only; focus/live retained from prior receipt' : 'full'; await deadline(require(browserRunner).run({ root, prefix, proof, tenantId, siteId, siteName, floorId, floorName, cameraId, registryId, type, now, webUrl, alertId, recordingId, eventTime, cleanup }), 'browser', 180000);
  const cold = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 5000, autoIndex: false, autoCreate: false }).asPromise();
  try {
    const after = plain({ alerts: await cold.collection(m.alerts.collection.name).find({ tenantId }).sort({ id: 1 }).toArray(), incidents: await cold.collection(m.incidents.collection.name).find({ tenantId }).sort({ id: 1 }).toArray(), recordings: await cold.collection(m.recordings.collection.name).find({ tenantId }).sort({ id: 1 }).toArray() });
    assert.deepEqual(after.alerts, before.alerts); assert.deepEqual(after.incidents, before.incidents); assert.deepEqual(after.recordings, before.recordings);
    const afterBytes = Buffer.from(JSON.stringify(after)); proof.fixtureAfter = { alerts: after.alerts.length, incidents: after.incidents.length, recordings: after.recordings.length, sha256: sha(afterBytes), exactEqual: sha(afterBytes) === sha(beforeBytes) };
    fs.writeFileSync(prefix + '-fixture-after.json', afterBytes, { flag: 'wx' }); checkpoint('whole owned fixture', 'after-independent-cold', proof.fixtureAfter);
  } finally { await cold.close(); }
  for (const pin of pins) { assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceSha); assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distSha); }
  assert.equal(proof.businessWrites, 0); proof.completed = true;
} catch (error) { proof.error = safeError(error); process.exitCode = 1; } finally { for (const close of cleanup.reverse()) try { await deadline(Promise.resolve().then(close), 'cleanup', 10000); } catch (error) { (proof.cleanupErrors ??= []).push(safeError(error)); proof.completed = false; process.exitCode = 1; } proof.pins = pins; fs.writeFileSync(prefix + '.json', JSON.stringify(proof, null, 2), { flag: 'wx' }); console.log(JSON.stringify({ receipt: path.basename(prefix + '.json'), completed: proof.completed, stage: proof.stage, error: proof.error })); } }
main().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
