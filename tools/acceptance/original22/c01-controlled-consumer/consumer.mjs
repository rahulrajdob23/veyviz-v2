import https from 'node:https';
import { createHash, randomUUID, X509Certificate, createPrivateKey, createPublicKey } from 'node:crypto';
import { open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const { CameraCalibrationCompiledSchema } = require('../../../../libs/shared/dist/domain/camera-calibration.js');
const { CanonicalCameraMeasurementFrameV2Schema, MeasurementConfigProjectionV2Schema, MeasurementIngestOutcomeSchema } = require('../../../../libs/shared/dist/domain/measurement-v2.js');
const { AiWakeNoticeSchema, AiConfigurationAppliedRequestSchema } = require('../../../../libs/contracts/dist/ai-wakeup-v1.js');

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
const digest = value => createHash('sha256').update(canonical(value)).digest('hex');
function assert(condition, reason) { if (!condition) throw new Error(reason); }
function cursor(value) {
  assert(typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) && Number.isSafeInteger(Number(value)), 'invalid topology cursor');
  return value;
}
function unique(rows, key) { assert(new Set(rows.map(row => row[key])).size === rows.length, `duplicate ${key}`); }

export function validateManifest(m) {
  const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(value);
  for (const key of ['tenantId', 'serviceClientId', 'connectorDeviceId', 'connectorAgentId', 'installationRef', 'sourceInstanceId']) assert(id(m[key]), `missing confirmed ${key}`);
  assert(id(m.mqttClientId), 'explicit approved MQTT client ID required');
  assert(Number.isSafeInteger(m.associationVersion) && m.associationVersion > 0 && Number.isSafeInteger(m.sessionEpoch) && m.sessionEpoch > 0, 'invalid owned association/session epoch');
  assert(m.ownerConfirmed === true && Array.isArray(m.cameras) && m.cameras.length > 0 && m.cameras.length <= 4, 'explicit owner-confirmed camera scope required');
  unique(m.cameras, 'registryId'); unique(m.cameras, 'cameraId');
  for (const row of m.cameras) for (const key of ['registryId', 'cameraId', 'siteId', 'sourceFrameId']) assert(id(row[key]), `missing confirmed camera ${key}`);
  assert(m.httpsOrigin === 'https://ingest-staging.veyviz.com' && m.httpsPrefix === '/ingest-api', 'wrong staging HTTPS authority');
  const broker = new URL(m.mqttUrl);
  assert(broker.protocol === 'mqtts:' && !broker.username && !broker.password && !broker.search && !broker.hash && broker.pathname === '', 'verified MQTT TLS origin required');
  for (const tls of [m.httpsTls, m.mqttTls]) for (const key of ['ca', 'cert', 'key']) assert(typeof tls?.[key] === 'string' && resolve(tls[key]) === tls[key], 'absolute confirmed TLS custody paths required');
  assert(m.httpsTls.cert !== m.mqttTls.cert && m.httpsTls.key !== m.mqttTls.key, 'machine and service-client custody must be separate');
  return m;
}

export async function durableWrite(path, state) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  let file;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile(canonical(state)); await file.sync(); await file.close(); file = undefined;
    await rename(temporary, path);
    const directory = await open(dirname(path), 'r');
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { if (file) await file.close(); await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

export function validateTlsMaterials(m, materials) {
  const { httpsTls, mqttTls } = materials;
  const fingerprint = bytes => createHash('sha256').update(bytes).digest('hex');
  assert(fingerprint(httpsTls.cert) !== fingerprint(mqttTls.cert) && fingerprint(httpsTls.key) !== fingerprint(mqttTls.key), 'TLS custody aliases the same certificate or key material');
  const publicKeys = [], certificates = [];
  for (const [tls, principal] of [[httpsTls, `urn:veyviz:service-client:${m.tenantId}:${m.serviceClientId}`], [mqttTls, `urn:veyviz:device:${m.tenantId}:${m.connectorDeviceId}`]]) {
    const cert = new X509Certificate(tls.cert);
    certificates.push(cert.fingerprint256);
    const identitySans = (cert.subjectAltName ?? '').split(/,\s*/).filter(san => /^URI:urn:veyviz:(device|service-client):/.test(san));
    assert(identitySans.length === 1 && identitySans[0] === `URI:${principal}`, 'certificate requires one exclusive expected machine identity SAN');
    const publicKey = createPublicKey(createPrivateKey(tls.key)).export({ type: 'spki', format: 'der' });
    assert(fingerprint(cert.publicKey.export({ type: 'spki', format: 'der' })) === fingerprint(publicKey), 'TLS certificate/private-key mismatch');
    publicKeys.push(fingerprint(publicKey));
  }
  assert(certificates[0] !== certificates[1] && publicKeys[0] !== publicKeys[1], 'TLS identities share the same certificate or private key');
  return materials;
}
async function loadTlsMaterials(m) {
  const result = {};
  for (const name of ['httpsTls', 'mqttTls']) result[name] = Object.fromEntries(await Promise.all(['ca', 'cert', 'key'].map(async key => [key, await readFile(m[name][key])])));
  return validateTlsMaterials(m, result);
}
export async function transport(m, materials) {
  const tls = (materials ?? await loadTlsMaterials(m)).httpsTls;
  return async (path, body) => {
    assert(/^\/api\/topology\/(ai-sync\/association|snapshot\?includeMeasurementConfig=true|changes\?after=[0-9]+&limit=100&includeMeasurementConfig=true|ai-sync\/applied|measurement-frames\/v2)$/.test(path), 'HTTPS route denied');
    const payload = body === undefined ? undefined : JSON.stringify(body);
    assert((body === undefined) === !['/api/topology/ai-sync/applied', '/api/topology/measurement-frames/v2'].includes(path), 'HTTPS method denied');
    return new Promise((done, fail) => {
      const request = https.request(new URL(m.httpsPrefix + path, m.httpsOrigin), { ...tls, rejectUnauthorized: true, method: payload === undefined ? 'GET' : 'POST', timeout: 15000, headers: payload === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } }, response => {
        const chunks = []; let bytes = 0;
        response.on('data', chunk => { bytes += chunk.length; if (bytes > 8 * 1024 * 1024) response.destroy(new Error('response too large')); else chunks.push(chunk); });
        response.on('error', fail);
        response.on('end', () => {
          if (response.statusCode < 200 || response.statusCode >= 300) return fail(Object.assign(new Error(`HTTPS ${response.statusCode}`), { status: response.statusCode }));
          try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (error) { fail(error); }
        });
      });
      request.on('timeout', () => request.destroy(new Error('HTTPS timeout'))); request.on('error', fail); request.end(payload);
    });
  };
}

export function effectiveConfiguration(m, calibrations) {
  unique(calibrations, 'registryId');
  return calibrations.map(raw => {
    const c = CameraCalibrationCompiledSchema.parse(raw);
    const owned = m.cameras.find(row => row.registryId === c.registryId);
    assert(owned && c.tenantId === m.tenantId && c.cameraId === owned.cameraId && c.siteId === owned.siteId && c.agentId === m.connectorAgentId && c.status === 'published' && c.frame.sourceFrameId === owned.sourceFrameId, 'calibration ownership/frame mismatch');
    const p = MeasurementConfigProjectionV2Schema.parse(c.measurementConfigProjection);
    const scope = row => row.tenantId === p.tenantId && row.registryId === p.registryId && row.cameraId === p.cameraId && row.calibrationVersion === p.calibrationVersion;
    unique(p.geometries, 'geometryRevisionId'); unique(p.bindings, 'measurementBindingId'); unique(p.rules, 'ruleId');
    assert(c.tenantId === p.tenantId && c.registryId === p.registryId && c.cameraId === p.cameraId && c.siteId === p.siteId && c.calibrationVersion === p.calibrationVersion, 'compiled projection mismatch');
    assert(canonical(Object.keys(p.geometryRevisionIdByMeasurementBindingId).sort()) === canonical(p.bindings.map(b => b.measurementBindingId).sort()) && canonical(Object.keys(p.geometryRevisionIdByRuleId).sort()) === canonical(p.rules.map(r => r.ruleId).sort()), 'projection maps incomplete');
    for (const g of p.geometries) assert(scope(g) && g.siteId === p.siteId, 'geometry scope mismatch');
    for (const b of p.bindings) {
      const g = p.geometries.find(g => g.geometryRevisionId === p.geometryRevisionIdByMeasurementBindingId[b.measurementBindingId]);
      assert(scope(b) && b.siteId === p.siteId && g && g.geometryId === b.geometryId, 'binding geometry mismatch');
      // shortcut: controlled scalar polygon observations only; add tracked line/dwell sources for those original variants.
      assert(!b.enabled || (g.geometryType === 'polygon' && ['occupancy', 'queue_depth'].includes(b.measurementKind) && b.objectClass === 'person'), 'unsupported controlled measurement kind');
    }
    for (const r of p.rules) {
      const g = p.geometries.find(g => g.geometryRevisionId === p.geometryRevisionIdByRuleId[r.ruleId]);
      assert(scope(r) && r.active && (!r.enabled || r.reviewStatus === 'approved') && g && g.geometryId === r.geometryId, 'rule geometry mismatch');
      unique(r.measurementBindingIds.map(id => ({ id })), 'id');
      for (const id of r.measurementBindingIds) {
        const b = p.bindings.find(b => b.measurementBindingId === id);
        assert(b && b.geometryId === r.geometryId && p.geometryRevisionIdByMeasurementBindingId[id] === g.geometryRevisionId && (!r.enabled || b.enabled), 'rule binding mismatch');
      }
    }
    return { calibration: c, projection: p };
  }).sort((a, b) => a.calibration.registryId.localeCompare(b.calibration.registryId));
}

export function inside(point, polygon) {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    const cross = (point.x - a.x) * (b.y - a.y) - (point.y - a.y) * (b.x - a.x);
    if (Math.abs(cross) < 1e-12 && point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x) && point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)) return true;
    if ((b.y > point.y) !== (a.y > point.y) && point.x < (a.x - b.x) * (point.y - b.y) / (a.y - b.y) + b.x) result = !result;
  }
  return result;
}

export function validateSample(input, now) {
  assert(typeof input.sampleId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,179}$/.test(input.sampleId) && Number.isSafeInteger(input.sampleSequence) && input.sampleSequence >= 0, 'explicit controlled sample ID/sequence required');
  assert(typeof input.occurredAt === 'string' && input.occurredAt.includes('T') && Number.isFinite(Date.parse(input.occurredAt)) && Date.parse(input.occurredAt) <= now + 120000 && Date.parse(input.occurredAt) >= now - 86400000, 'controlled sample time is invalid or outside intake window');
}
export function controlledFrame(m, applied, input, sequence, now = new Date().toISOString()) {
  validateSample(input, Date.parse(now));
  assert(input.sourceFrameId === applied.calibration.frame.sourceFrameId && Array.isArray(input.positions) && input.positions.length <= 4096, 'controlled source-frame mismatch');
  for (const point of input.positions) {
    assert(Object.keys(point).every(key => ['x', 'y', 'confidence', 'trackAgeMs', 'boxAreaNorm'].includes(key)) && Number.isFinite(point.x) && Number.isFinite(point.y) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1, 'positions must be normalized calibrated frame coordinates');
    for (const key of ['confidence', 'boxAreaNorm']) if (point[key] !== undefined) assert(Number.isFinite(point[key]) && point[key] >= 0 && point[key] <= 1, `invalid controlled ${key}`);
    if (point.trackAgeMs !== undefined) assert(Number.isSafeInteger(point.trackAgeMs) && point.trackAgeMs >= 0, 'invalid controlled track age');
  }
  const { projection: p, calibration: c } = applied;
  const gates = { minConfidence: 'confidence', minTrackAgeMs: 'trackAgeMs', minBoxAreaNorm: 'boxAreaNorm' };
  const positions = input.positions.filter(point => {
    if (c.detectionGate?.enabled) for (const [threshold, field] of Object.entries(gates)) {
      if (c.detectionGate[threshold] === undefined) continue;
      assert(point[field] !== undefined, `controlled source lacks ${field} for applied gate`);
      if (point[field] < c.detectionGate[threshold]) return false;
    }
    return !(c.ignoreRegions ?? []).some(region => region.enabled && inside(point, region.points));
  });
  const observations = p.bindings.filter(b => b.enabled).map(b => {
    const geometry = p.geometries.find(g => g.geometryRevisionId === p.geometryRevisionIdByMeasurementBindingId[b.measurementBindingId]);
    const count = positions.filter(point => inside(point, geometry.points)).length;
    return { geometryId: b.geometryId, measurementBindingId: b.measurementBindingId, bindingRevisionId: b.bindingRevisionId, bindingHash: b.bindingHash, objectClass: b.objectClass, measurementKind: b.measurementKind, ...(b.measurementKind === 'queue_depth' ? { queueDepth: count } : { occupancy: count }) };
  });
  return CanonicalCameraMeasurementFrameV2Schema.parse({ schemaVersion: 2, eventId: `${m.sourceInstanceId}-${sequence}`, sourceInstanceId: m.sourceInstanceId, sequence, occurredAt: input.occurredAt, emittedAt: now, tenantId: m.tenantId, registryId: p.registryId, calibrationVersion: p.calibrationVersion, projectionSeq: p.projectionSeq, ruleTargets: p.rules.filter(r => r.enabled && r.active).map(r => ({ ruleId: r.ruleId, ruleRevisionId: r.ruleRevisionId, ruleHash: r.ruleHash })), deliveryMode: 'live', observations });
}

export class Consumer {
  constructor(m, http, path, write = durableWrite, clock = Date.now) { this.m = validateManifest(m); this.http = http; this.path = path; this.write = write; this.clock = clock; this.state = null; this.notice = null; this.authorityConfirmed = false; }
  async load() {
    try { this.state = JSON.parse(await readFile(this.path, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (this.state) {
      assert(this.state.owner === digest(this.m), 'durable consumer owner/session changed');
      assert(this.state.revision === `applied-${digest({ owner: this.state.owner, cursor: this.state.cursor, configuration: this.state.configuration })}`, 'durable configuration digest mismatch');
      effectiveConfiguration(this.m, this.state.configuration.map(row => row.calibration)); cursor(this.state.cursor);
      assert(Number.isSafeInteger(this.state.nextSequence) && this.state.nextSequence >= 0, 'invalid durable source sequence');
      assert(this.state.consumedSamples && typeof this.state.consumedSamples === 'object' && !Array.isArray(this.state.consumedSamples), 'missing durable controlled-sample cursor');
      if (this.state.pending) AiConfigurationAppliedRequestSchema.parse(this.state.pending);
      if (this.state.pendingFrame) CanonicalCameraMeasurementFrameV2Schema.parse(this.state.pendingFrame.frame);
    }
  }
  receive(topic, payload, packet, now = this.clock()) {
    assert(packet.qos === 1 && !packet.retain && payload.length <= 2048, 'notice must be bounded non-retained QoS1');
    const notice = AiWakeNoticeSchema.parse(JSON.parse(payload.toString('utf8')));
    const m = this.m;
    assert(topic === `tenants/${m.tenantId}/agents/${m.connectorAgentId}/ai-notices/${m.serviceClientId}` && notice.tenantId === m.tenantId && notice.connectorAgentId === m.connectorAgentId && notice.serviceClientId === m.serviceClientId && notice.associationVersion === m.associationVersion && notice.kind === 'ai.sync.changed' && notice.family === 'topology' && Date.parse(notice.createdAt) <= now && now < Date.parse(notice.expiresAt), 'notice association/family/time mismatch');
    this.notice = { noticeId: notice.noticeId, payloadSha256: createHash('sha256').update(payload).digest('hex'), topic, createdAt: notice.createdAt, expiresAt: notice.expiresAt, receivedAt: new Date(now).toISOString(), sessionEpoch: m.sessionEpoch };
  }
  async acknowledge() {
    if (!this.state?.pending) return;
    assert(this.authorityConfirmed, 'current HTTPS association required before ACK retry');
    const response = await this.http('/api/topology/ai-sync/applied', this.state.pending);
    assert(response.accepted === true, 'ACK not accepted');
    const next = { ...this.state, pending: null }; await this.write(this.path, next); this.state = next;
  }
  async sync() {
    this.authorityConfirmed = false;
    const received = this.notice;
    const m = this.m, association = await this.http('/api/topology/ai-sync/association');
    assert(association?.tenantId === m.tenantId && association.serviceClientId === m.serviceClientId && association.associationVersion === m.associationVersion && association.enabled === true, 'HTTPS association changed/disabled');
    this.authorityConfirmed = true;
    let snapshot = !this.state;
    try { await this.acknowledge(); } catch (error) { if (error.status !== 410) throw error; snapshot = true; }
    let data;
    try { data = (await this.http(snapshot ? '/api/topology/snapshot?includeMeasurementConfig=true' : `/api/topology/changes?after=${cursor(this.state.cursor)}&limit=100&includeMeasurementConfig=true`)).data; }
    catch (error) { if (error.status !== 410) throw error; snapshot = true; data = (await this.http('/api/topology/snapshot?includeMeasurementConfig=true')).data; }
    const nextCursor = cursor(data.nextCursor);
    let calibrations;
    if (snapshot) {
      assert(Array.isArray(data.cameras) && Array.isArray(data.cameraCalibrations), 'invalid topology snapshot');
      for (const owned of m.cameras) assert(data.cameras.some(c => c.id === owned.registryId && c.cameraId === owned.cameraId && c.agentId === m.connectorAgentId && c.siteId === owned.siteId && c.permitted === true), 'owned camera absent/inactive');
      calibrations = data.cameraCalibrations.filter(c => m.cameras.some(owned => owned.registryId === c.registryId));
    } else {
      assert(Array.isArray(data.changes) && Number(nextCursor) >= Number(this.state.cursor), 'invalid/regressing delta');
      calibrations = this.state.configuration.map(row => row.calibration);
      let last = Number(this.state.cursor);
      for (const change of data.changes) {
        const seq = Number(cursor(change.cursor)); assert(seq > last, 'unordered/duplicate change cursor'); last = seq;
        if (change.entityType === 'camera' && m.cameras.some(c => c.registryId === change.entityId)) {
          assert(change.payload && change.payload.permitted === true && change.payload.agentId === m.connectorAgentId && m.cameras.some(c => c.registryId === change.entityId && c.cameraId === change.payload.cameraId && c.siteId === change.payload.siteId), 'owned camera changed/inactive');
        }
        if (change.entityType !== 'cameraCalibration') continue;
        const registryId = change.payload?.registryId ?? change.tombstone?.registryId;
        if (!m.cameras.some(c => c.registryId === registryId)) continue;
        calibrations = calibrations.filter(c => c.registryId !== registryId);
        if (change.type === 'topology.cameraCalibration.upsert' && change.payload?.status === 'published') calibrations.push(change.payload);
        else assert(change.type === 'topology.cameraCalibration.delete' || ['disabled', 'deleted', 'invalidated'].includes(change.payload?.status), 'unsupported calibration change');
      }
      assert(Number(nextCursor) >= last, 'delta cursor trails changes');
      if (!data.changes.length && nextCursor === this.state.cursor && !received) return;
    }
    const configuration = effectiveConfiguration(m, calibrations), owner = digest(m);
    const revision = `applied-${digest({ owner, cursor: nextCursor, configuration })}`;
    const pending = AiConfigurationAppliedRequestSchema.parse({ tenantId: m.tenantId, connectorAgentId: m.connectorAgentId, serviceClientId: m.serviceClientId, associationVersion: m.associationVersion, family: 'topology', revision, cursor: nextCursor, status: 'applied' });
    assert(!this.state?.pendingFrame || this.state.revision === revision, 'retain unresolved frame before changing effective configuration');
    const now = this.clock();
    const attributedNotice = received && Date.parse(received.createdAt) <= now && now < Date.parse(received.expiresAt) ? received : null;
    const next = { owner, cursor: nextCursor, configuration, revision, pending, notice: attributedNotice, lastMqttReceipt: attributedNotice ?? this.state?.lastMqttReceipt ?? null, ignoredNotice: received && !attributedNotice ? { ...received, reason: 'expired_before_apply' } : null, syncTrigger: attributedNotice ? 'mqtt' : 'https-reconcile', nextSequence: this.state?.nextSequence ?? 0, pendingFrame: this.state?.pendingFrame ?? null, consumedSamples: this.state?.consumedSamples ?? {}, sourceReplySha256: digest(data) };
    await this.write(this.path, next); this.state = next;
    if (this.notice === received) this.notice = null;
    await this.acknowledge();
  }
  async emit(input) {
    assert(this.state && !this.state.pending && this.authorityConfirmed, 'current association and committed apply/ACK required before frames');
    const consumed = Object.hasOwn(this.state.consumedSamples, input.registryId) ? this.state.consumedSamples[input.registryId] : null;
    const sourceSha256 = digest(input);
    if (consumed) {
      if (consumed.sampleId === input.sampleId) {
        assert(consumed.sourceSha256 === sourceSha256 && consumed.sampleSequence === input.sampleSequence, 'controlled sample ID content conflict');
        if (this.state.pendingFrame?.sample.sampleId === input.sampleId && this.state.pendingFrame.frame.registryId === input.registryId) return this.retryFrame();
        return consumed.outcome;
      }
      assert(input.sampleSequence > consumed.sampleSequence, 'controlled sample sequence regressed or was reused');
    }
    validateSample(input, this.clock());
    assert(!this.state.pendingFrame, 'retry durable pending frame first');
    const applied = this.state.configuration.find(row => row.calibration.registryId === input.registryId);
    assert(applied, 'camera has no applied configuration');
    const frame = controlledFrame(this.m, applied, input, this.state.nextSequence, new Date(this.clock()).toISOString());
    const sample = { sampleId: input.sampleId, sampleSequence: input.sampleSequence, sourceSha256, eventId: frame.eventId };
    const next = { ...this.state, pendingFrame: { frame, sample, appliedRevision: this.state.revision, sourceSha256 }, consumedSamples: { ...this.state.consumedSamples, [input.registryId]: sample }, nextSequence: this.state.nextSequence + 1 };
    await this.write(this.path, next); this.state = next; return this.retryFrame();
  }
  async retryFrame() {
    if (!this.state?.pendingFrame) return;
    assert(this.authorityConfirmed, 'current HTTPS association required before frame retry');
    assert(this.state.pendingFrame.appliedRevision === this.state.revision, 'pending frame belongs to older effective configuration; retain for owner disposition');
    const outcome = MeasurementIngestOutcomeSchema.parse((await this.http('/api/topology/measurement-frames/v2', this.state.pendingFrame.frame)).data);
    assert(outcome.eventId === this.state.pendingFrame.frame.eventId && ['accepted', 'duplicate'].includes(outcome.result), 'measurement rejected/conflicted; retain pending frame for owner disposition');
    const next = { ...this.state, pendingFrame: null, consumedSamples: { ...this.state.consumedSamples, [this.state.pendingFrame.frame.registryId]: { ...this.state.pendingFrame.sample, outcome } }, lastFrameReceipt: { ...this.state.pendingFrame, outcome } };
    await this.write(this.path, next); this.state = next; return outcome;
  }
}

async function run(manifestPath, statePath, positionsPath) {
  assert(process.platform !== 'win32', 'runtime requires qualified POSIX atomic file/directory fsync');
  const manifestBytes = await readFile(manifestPath), m = validateManifest(JSON.parse(manifestBytes));
  const materials = await loadTlsMaterials(m);
  const consumer = new Consumer(m, await transport(m, materials), statePath); await consumer.load();
  const mqtt = require('mqtt');
  const tls = materials.mqttTls;
  let busy = false, stopped = false, subscriptionReady = false;
  const topic = `tenants/${m.tenantId}/agents/${m.connectorAgentId}/ai-notices/${m.serviceClientId}`;
  const client = mqtt.connect(m.mqttUrl, { ...tls, rejectUnauthorized: true, clientId: m.mqttClientId, protocolVersion: 5, clean: true, reconnectPeriod: 5000, connectTimeout: 15000 });
  client.on('error', () => { process.stderr.write('MQTT unavailable\n'); });
  client.on('connect', () => client.subscribe(topic, { qos: 1 }, (error, granted) => { subscriptionReady = !error && granted?.length === 1 && granted[0].qos === 1; }));
  client.on('close', () => { subscriptionReady = false; });
  client.on('message', (topic, payload, packet) => { try { assert(subscriptionReady, 'MQTT subscription not ready'); consumer.receive(topic, payload, packet); } catch { process.stderr.write('Rejected notice\n'); } });
  const timer = setInterval(async () => {
    if (busy || stopped) return; busy = true;
    try {
      assert((await readFile(manifestPath)).equals(manifestBytes), 'owned session/manifest changed; restart under reviewed owner inputs');
      await consumer.sync();
      if (consumer.state.pendingFrame) await consumer.retryFrame();
      else if (positionsPath) {
        const inputs = JSON.parse(await readFile(positionsPath, 'utf8'));
        assert(Array.isArray(inputs), 'controlled positions must be explicit camera samples');
        for (const input of inputs) await consumer.emit(input);
      }
    } catch (error) {
      const transient = [408, 429].includes(error.status) || error.status >= 500 || ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN'].includes(error.code) || error.message === 'HTTPS timeout';
      if (!transient) { stopped = true; clearInterval(timer); client.end(); process.stderr.write('Stopped on denied identity, contract or durable commit\n'); }
      else process.stderr.write(`Consumer step failed: ${error.status === undefined ? 'transport, contract or durable commit' : error.status}\n`);
    } finally { busy = false; }
  }, 10000);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopped = true; clearInterval(timer); client.end(); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert(process.argv.length >= 4 && process.argv.length <= 5, 'usage: consumer.mjs OWNER-MANIFEST STATE-PATH [CONTROLLED-POSITIONS]');
  await run(...process.argv.slice(2));
}
