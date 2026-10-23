import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Consumer as CoreConsumer, controlledFrame, effectiveConfiguration, inside, validateTlsMaterials } from './consumer.mjs';

const time = '2026-10-13T00:00:00.000Z', hash = `sha256:${'a'.repeat(64)}`;
class Consumer extends CoreConsumer {
  constructor(m, http, path, write, clock = () => Date.parse(time) + 1) { super(m, http, path, write, clock); }
}
function sample(extra = {}) { return { sampleId: 'sample-test', sampleSequence: 0, occurredAt: time, registryId: 'registry-test', sourceFrameId: 'frame-test', positions: [{ x: 0.1, y: 0.1 }], ...extra }; }
function manifest() {
  return { ownerConfirmed: true, tenantId: 'tenant-test', serviceClientId: 'client-test', connectorDeviceId: 'device-test', connectorAgentId: 'agent-test', installationRef: 'install-test', sessionEpoch: 3, associationVersion: 2, sourceInstanceId: 'source-test', mqttClientId: 'mqtt-test', mqttUrl: 'mqtts://broker-test:8883', httpsOrigin: 'https://ingest-staging.veyviz.com', httpsPrefix: '/ingest-api', httpsTls: { ca: '/test/ca', cert: '/test/client-cert', key: '/test/client-key' }, mqttTls: { ca: '/test/ca', cert: '/test/device-cert', key: '/test/device-key' }, cameras: [{ registryId: 'registry-test', cameraId: 'camera-test', siteId: 'site-test', sourceFrameId: 'frame-test' }] };
}
function calibration() {
  const points = [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0.5, y: 0.5 }, { x: 0, y: 0.5 }];
  const scope = { tenantId: 'tenant-test', siteId: 'site-test', registryId: 'registry-test', cameraId: 'camera-test', calibrationVersion: 1 };
  const projection = { ...scope, projectionSeq: 1, projectedAt: time, geometries: [{ ...scope, geometryId: 'area-test', geometryRevisionId: 'geometry-rev-test', geometryHash: hash, geometryType: 'polygon', points, createdBy: 'actor-test', createdAt: time }], bindings: [{ ...scope, geometryId: 'area-test', measurementBindingId: 'binding-test', measurementKind: 'occupancy', intent: 'count_zone', objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: true, siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true, bindingRevisionId: 'binding-rev-test', bindingHash: hash, createdBy: 'actor-test', createdAt: time, updatedBy: 'actor-test', updatedAt: time }], rules: [{ tenantId: scope.tenantId, registryId: scope.registryId, cameraId: scope.cameraId, calibrationVersion: 1, geometryId: 'area-test', ruleId: 'rule-test', ruleRevisionId: 'rule-rev-test', ruleHash: hash, name: 'Controlled count', measurementBindingIds: ['binding-test'], condition: { operator: 'all', predicates: [{ predicate: 'occupancy_count', comparison: 'gte', value: 1 }] }, schedule: { mode: 'always_active', timezone: 'UTC', windows: [] }, episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 }, enabled: true, active: true, reviewStatus: 'approved', updatedBy: 'actor-test', updatedAt: time }], geometryRevisionIdByMeasurementBindingId: { 'binding-test': 'geometry-rev-test' }, geometryRevisionIdByRuleId: { 'rule-test': 'geometry-rev-test' } };
  return { schemaVersion: '1', id: 'calibration-test', ...scope, agentId: 'agent-test', status: 'published', frame: { sourceFrameId: 'frame-test', streamVariant: 'hd_ai', width: 640, height: 360 }, entranceLines: [], perimeterPolygons: [{ id: 'area-test', enabled: true, points }], ignoreRegions: [], validationErrors: [], audit: { createdAt: time, updatedAt: time }, measurementConfigProjection: projection };
}
function notice(id = 'notice-test') { return { schemaVersion: 'veyviz.ai-wake.v1', noticeId: id, tenantId: 'tenant-test', connectorAgentId: 'agent-test', serviceClientId: 'client-test', associationVersion: 2, createdAt: time, expiresAt: '2026-10-13T00:01:00.000Z', kind: 'ai.sync.changed', family: 'topology' }; }
const topic = 'tenants/tenant-test/agents/agent-test/ai-notices/client-test';
function httpSource(c = calibration()) {
  const calls = [];
  const http = async (path, body) => {
    calls.push({ path, body });
    if (path.endsWith('/association')) return { tenantId: 'tenant-test', serviceClientId: 'client-test', associationVersion: 2, enabled: true };
    if (path.includes('/snapshot?')) return { data: { cameras: [{ id: 'registry-test', cameraId: 'camera-test', agentId: 'agent-test', siteId: 'site-test', permitted: true }], cameraCalibrations: [c], nextCursor: '1' } };
    if (path.includes('/changes?')) return { data: { changes: [], nextCursor: '1' } };
    if (path.endsWith('/applied')) return { accepted: true };
    if (path.endsWith('/v2')) return { data: { eventId: body.eventId, result: 'accepted' } };
    throw new Error('unexpected route');
  };
  return { calls, http };
}

test('exact current notice, QoS, retained and time gates reject unrelated envelopes', () => {
  const consumer = new Consumer(manifest(), () => {}, '/test/state');
  const payload = Buffer.from(JSON.stringify(notice()));
  consumer.receive(topic, payload, { qos: 1, retain: false }, Date.parse(time) + 1);
  for (const [route, body, packet, now] of [[topic + '/wrong', payload, { qos: 1 }, Date.parse(time) + 1], [topic, payload, { qos: 0 }, Date.parse(time) + 1], [topic, payload, { qos: 1, retain: true }, Date.parse(time) + 1], [topic, payload, { qos: 1 }, Date.parse(time) + 60000], [topic, Buffer.from(JSON.stringify({ ...notice(), associationVersion: 3 })), { qos: 1 }, Date.parse(time) + 1]]) assert.throws(() => consumer.receive(route, body, packet, now));
});

test('parsed applied geometry drives counts and owner V2 execution identities', () => {
  const m = manifest(), applied = effectiveConfiguration(m, [calibration()])[0];
  const input = sample({ positions: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }, { x: 0.5, y: 0.2 }] });
  const frame = controlledFrame(m, applied, input, 4, time);
  assert.equal(frame.observations[0].occupancy, 2);
  assert.equal(frame.observations[0].bindingRevisionId, 'binding-rev-test');
  assert.equal(frame.ruleTargets[0].ruleHash, hash);
  assert.equal(frame.projectionSeq, 1);
  assert.throws(() => controlledFrame(m, applied, { ...input, sourceFrameId: 'wrong-frame' }, 4, time));
  assert.throws(() => controlledFrame(m, applied, { ...input, positions: [{ x: 20, y: 30 }] }, 4, time));
  assert.equal(inside({ x: 0, y: 0 }, applied.projection.geometries[0].points), true);
  const moved = calibration(); moved.measurementConfigProjection.geometries[0].points = [{ x: 0.6, y: 0.6 }, { x: 1, y: 0.6 }, { x: 1, y: 1 }, { x: 0.6, y: 1 }];
  assert.equal(controlledFrame(m, effectiveConfiguration(m, [moved])[0], input, 5, time).observations[0].occupancy, 1);
});

test('owner scope, geometry joins and unsupported gate observations fail before apply', () => {
  for (const mutate of [c => { c.tenantId = 'wrong-tenant'; }, c => { c.measurementConfigProjection.geometryRevisionIdByMeasurementBindingId['binding-test'] = 'missing'; }, c => { c.detectionGate = { enabled: true, minConfidence: 1.9 }; }]) { const c = calibration(); mutate(c); assert.throws(() => effectiveConfiguration(manifest(), [c])); }
});

test('applied confidence, track-age and box-area gates truthfully filter declared controlled observations', () => {
  const c = calibration(); c.detectionGate = { enabled: true, minConfidence: 0.8, minTrackAgeMs: 1000, minBoxAreaNorm: 0.01 };
  const m = manifest(), applied = effectiveConfiguration(m, [c])[0];
  const observation = { x: 0.1, y: 0.1, confidence: 0.9, trackAgeMs: 1500, boxAreaNorm: 0.03 };
  const input = sample({ positions: [observation, { ...observation, confidence: 0.7 }, { ...observation, trackAgeMs: 900 }, { ...observation, boxAreaNorm: 0.001 }] });
  assert.equal(controlledFrame(m, applied, input, 1, time).observations[0].occupancy, 1);
  assert.throws(() => controlledFrame(m, applied, { ...input, positions: [{ x: 0.1, y: 0.1 }] }, 2, time), /lacks confidence/);
});

test('durable apply precedes ACK; failed commit leaves no ACK/cursor; retry preserves report', async () => {
  const { http, calls } = httpSource(); let writes = 0;
  const consumer = new Consumer(manifest(), http, '/test/state', async () => { writes++; throw new Error('disk failed'); });
  await assert.rejects(consumer.sync(), /disk failed/);
  assert.equal(consumer.state, null); assert.equal(writes, 1); assert.equal(calls.filter(c => c.path.endsWith('/applied')).length, 0);
  const sequence = []; let denyAck = true;
  consumer.write = async (_path, state) => { sequence.push(state.pending ? 'commit' : 'ack-receipt'); };
  consumer.http = async (path, body) => { if (path.endsWith('/applied')) { sequence.push('ACK'); if (denyAck) throw Object.assign(new Error('offline'), { status: 503 }); } return http(path, body); };
  await assert.rejects(consumer.sync(), /offline/); const pending = consumer.state.pending;
  denyAck = false; await consumer.sync();
  assert.deepEqual(sequence, ['commit', 'ACK', 'ACK', 'ack-receipt']);
  assert.deepEqual(calls.filter(c => c.path.endsWith('/applied')).at(-1).body, pending);
});

test('notice-triggered unchanged delta recommits notice before frame; rejected ingress stays pending', async () => {
  const source = httpSource(), writes = [];
  const consumer = new Consumer(manifest(), source.http, '/test/state', async (_path, state) => { writes.push(structuredClone(state)); });
  await consumer.sync();
  assert.equal(consumer.state.syncTrigger, 'https-reconcile');
  consumer.receive(topic, Buffer.from(JSON.stringify(notice())), { qos: 1 }, Date.parse(time) + 1);
  await consumer.sync(); assert.equal(consumer.state.notice.noticeId, 'notice-test');
  consumer.http = async (path, body) => path.endsWith('/v2') ? { data: { eventId: body.eventId, result: 'rejected', reason: 'capability_disabled' } } : source.http(path, body);
  await assert.rejects(consumer.emit(sample()), /rejected/);
  assert.equal(consumer.state.pendingFrame.frame.sequence, 0); assert.equal(consumer.state.nextSequence, 1);
  consumer.http = source.http; await consumer.retryFrame(); assert.equal(consumer.state.pendingFrame, null); assert.equal(consumer.state.lastFrameReceipt.outcome.result, 'accepted');
});

test('unordered delta cannot advance effective config or ACK; 410 recovers by snapshot', async () => {
  const source = httpSource(); const consumer = new Consumer(manifest(), source.http, '/test/state', async () => {});
  await consumer.sync(); const before = structuredClone(consumer.state);
  consumer.http = async (path, body) => path.includes('/changes?') ? { data: { changes: [{ cursor: '1', entityType: 'site' }], nextCursor: '1' } } : source.http(path, body);
  await assert.rejects(consumer.sync(), /unordered/); assert.deepEqual(consumer.state, before);
  consumer.http = async (path, body) => { if (path.includes('/changes?')) throw Object.assign(new Error('expired'), { status: 410 }); return source.http(path, body); };
  await consumer.sync(); assert.equal(consumer.state.cursor, '1'); assert.equal(consumer.state.pending, null);
});

test('shared geometry retains two independent binding/rule targets and derived measurements', () => {
  const c = calibration(), p = c.measurementConfigProjection;
  p.bindings.push({ ...p.bindings[0], measurementBindingId: 'queue-binding-test', bindingRevisionId: 'queue-binding-rev-test', measurementKind: 'queue_depth', intent: 'queue_zone' });
  p.rules.push({ ...p.rules[0], ruleId: 'queue-rule-test', ruleRevisionId: 'queue-rule-rev-test', measurementBindingIds: ['queue-binding-test'], condition: { operator: 'all', predicates: [{ predicate: 'queue_depth', comparison: 'gte', value: 2 }] } });
  p.geometryRevisionIdByMeasurementBindingId['queue-binding-test'] = 'geometry-rev-test';
  p.geometryRevisionIdByRuleId['queue-rule-test'] = 'geometry-rev-test';
  const frame = controlledFrame(manifest(), effectiveConfiguration(manifest(), [c])[0], sample(), 0, time);
  assert.deepEqual(frame.ruleTargets.map(r => r.ruleId), ['rule-test', 'queue-rule-test']);
  assert.deepEqual(frame.observations.map(o => [o.measurementBindingId, o.measurementKind, o.occupancy ?? o.queueDepth]), [['binding-test', 'occupancy', 1], ['queue-binding-test', 'queue_depth', 1]]);
});

test('a committed frame with a lost response retries identically and consumes a sample only once', async () => {
  const source = httpSource(), frames = []; let lost = true;
  const consumer = new Consumer(manifest(), async (path, body) => {
    if (!path.endsWith('/v2')) return source.http(path, body);
    frames.push(structuredClone(body));
    if (lost) { lost = false; throw Object.assign(new Error('response lost after owner commit'), { status: 503 }); }
    return { data: { eventId: body.eventId, result: 'duplicate' } };
  }, '/test/state', async () => {});
  await consumer.sync(); await assert.rejects(consumer.emit(sample()), /response lost/);
  assert.equal(consumer.state.nextSequence, 1);
  assert.equal((await consumer.emit(sample())).result, 'duplicate');
  assert.deepEqual(frames[0], frames[1]);
  await consumer.emit(sample()); assert.equal(frames.length, 2); assert.equal(consumer.state.nextSequence, 1);
  await assert.rejects(consumer.emit(sample({ positions: [] })), /content conflict/);
  await assert.rejects(consumer.emit(sample({ sampleId: 'sample-other' })), /sequence regressed/);
});

test('expired queued hints lose MQTT attribution; HTTPS reconciliation and committed config remain usable', async () => {
  const source = httpSource(); let now = Date.parse(time) + 1;
  const consumer = new Consumer(manifest(), source.http, '/test/state', async () => {}, () => now);
  consumer.receive(topic, Buffer.from(JSON.stringify(notice())), { qos: 1 });
  now += 60000; await consumer.sync();
  assert.equal(consumer.state.notice, null); assert.equal(consumer.state.syncTrigger, 'https-reconcile');
  assert.equal(consumer.state.ignoredNotice.reason, 'expired_before_apply');
  assert.equal((await consumer.emit(sample())).result, 'accepted');
  now = Date.parse(time) + 1;
  consumer.receive(topic, Buffer.from(JSON.stringify(notice('notice-fresh'))), { qos: 1 }); await consumer.sync();
  assert.equal(consumer.state.syncTrigger, 'mqtt'); assert.equal(consumer.state.notice.expiresAt, notice().expiresAt);
  now += 60000;
  assert.equal((await consumer.emit(sample({ sampleId: 'sample-next', sampleSequence: 1, occurredAt: new Date(now).toISOString() }))).result, 'accepted');
});

test('offline ACK retries after wake TTL preserve the same committed report and applied configuration', async () => {
  const source = httpSource(), reports = []; let offline = true, now = Date.parse(time) + 1;
  const consumer = new Consumer(manifest(), async (path, body) => {
    if (path.endsWith('/applied')) { reports.push(structuredClone(body)); if (offline) throw Object.assign(new Error('offline'), { status: 503 }); }
    return source.http(path, body);
  }, '/test/state', async () => {}, () => now);
  consumer.receive(topic, Buffer.from(JSON.stringify(notice())), { qos: 1 });
  await assert.rejects(consumer.sync(), /offline/); const revision = consumer.state.revision;
  now += 60000; offline = false; await consumer.sync();
  assert.deepEqual(reports[0], reports[1]); assert.equal(consumer.state.revision, revision); assert.equal(consumer.state.pending, null);
});

test('different custody paths cannot disguise identical certificate/private-key bytes', () => {
  const material = { ca: Buffer.from('test-ca'), cert: Buffer.from('same-cert'), key: Buffer.from('same-key') };
  assert.throws(() => validateTlsMaterials(manifest(), { httpsTls: material, mqttTls: { ...material } }), /same certificate or key material/);
});

test('POSIX durable restart restores pending ACK and consumed sample without another logical ingress', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'c01-consumer-unit-'));
  const path = join(directory, 'state.json'), source = httpSource(); let offline = true;
  const http = async (route, body) => {
    if (route.endsWith('/applied') && offline) throw Object.assign(new Error('offline after durable commit'), { status: 503 });
    return source.http(route, body);
  };
  try {
    const initial = new Consumer(manifest(), http, path);
    initial.receive(topic, Buffer.from(JSON.stringify(notice())), { qos: 1 });
    await assert.rejects(initial.sync(), /offline after durable commit/);
    const committed = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(committed.cursor, '1'); assert.ok(committed.pending);
    const restarted = new Consumer(manifest(), http, path); await restarted.load();
    assert.deepEqual(restarted.state.pending, committed.pending);
    offline = false; await restarted.sync();
    assert.deepEqual(source.calls.find(c => c.path.endsWith('/applied')).body, committed.pending);
    await restarted.emit(sample());
    const again = new Consumer(manifest(), http, path); await again.load(); await again.sync(); await again.emit(sample());
    assert.equal(source.calls.filter(c => c.path.endsWith('/v2')).length, 1);
    assert.equal(again.state.nextSequence, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
