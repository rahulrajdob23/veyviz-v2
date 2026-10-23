'use strict';
const assert = require('node:assert/strict'), net = require('node:net');
const path = require('node:path'), crypto = require('node:crypto'), { fork } = require('node:child_process');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
async function waitFor(read, condition, milliseconds, label) {
  const end = Date.now() + milliseconds;
  for (;;) {
    const result = await read();
    if (condition(result)) return result;
    assert(Date.now() < end, label);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
function startSender(database, port) {
  const child = fork(path.join(__dirname, 'MR07-owned-sender-20261006.cjs'), ['--execute'], {
    windowsHide: true, execArgv: ['--max-old-space-size=96'],
    env: { ...process.env, MR07_OWNED_MONGO: database, ALERTS_SERVICE_HOST: '127.0.0.1',
      ALERTS_SERVICE_PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let complete, ready;
  const timer = setTimeout(() => child.kill('SIGKILL'), 45000);
  const output = crypto.createHash('sha256');
  child.stdout.on('data', bytes => output.update(bytes));
  child.stderr.on('data', bytes => output.update(bytes));
  child.on('message', message => { if (message.type === 'sender_complete') complete = message; if (message.type === 'sender_ready') ready = message; });
  const closed = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, complete, ready,
      outputSHA256: output.digest('hex') }); });
  });
  return { child, closed };
}
async function run({ conn, m, config, receipt, r, server, worker, httpPort, alertsPort, cleanup, save }) {
  receipt.nativeMainRssMiB = Math.ceil(process.memoryUsage().rss / 1048576);
  assert(receipt.nativeMainRssMiB <= 256, 'native main resource guard');
  const eventId = 'MR07-' + crypto.randomUUID(), now = Date.now();
  const frame = { schemaVersion: 2, eventId, sourceInstanceId: 'MR07-native-issued-worker', sequence: 2,
    occurredAt: new Date(now).toISOString(), emittedAt: new Date(now).toISOString(),
    registryId: config.registryId, calibrationVersion: config.calibrationVersion,
    projectionSeq: config.projectionSeq, deliveryMode: 'live',
    ruleTargets: config.rules.map(rule => ({ ruleId: rule.ruleId,
      ruleRevisionId: rule.ruleRevisionId, ruleHash: rule.ruleHash })),
    observations: config.bindings.map(binding => ({ geometryId: binding.geometryId,
      measurementBindingId: binding.measurementBindingId, bindingRevisionId: binding.bindingRevisionId,
      bindingHash: binding.bindingHash, objectClass: binding.objectClass, measurementKind: binding.measurementKind,
      ...(binding.measurementKind === 'queue_depth' ? { queueDepth: 10 } : { occupancy: 0 }) })),
  };
  const reply = await r.request(httpPort, server.ca, worker, '/api/topology/measurement-frames/v2', frame);
  assert.equal(reply.status, 201); assert.equal(reply.body.data.result, 'accepted');
  receipt.machineFrame = { eventId, frame, status: reply.status, actualRegisteredMtls: true };
  const outbox = conn.model('AnalyticsBusinessOutbox');
  const pending = await outbox.find({ tenantId: receipt.tenantId, status: 'pending' }).lean();
  assert.equal(pending.length, 1, 'Exactly one native rule intent is required');
  const intent = pending[0]; assert.equal(intent.payload.sourceEventId, eventId);
  receipt.intent = { id: String(intent._id), eventId: intent.eventId, payloadHash: intent.payloadHash,
    episodeId: intent.episodeId, ruleId: intent.ruleId, operationSequence: intent.operationSequence };
  let ackHeld = false, ackBytes = 0;
  const sockets = new Set(), proxy = net.createServer(incoming => {
    const outgoing = net.connect(alertsPort, '127.0.0.1');
    for (const socket of [incoming, outgoing]) {
      sockets.add(socket); socket.on('close', () => sockets.delete(socket));
      socket.on('error', () => { incoming.destroy(); outgoing.destroy(); });
    }
    incoming.pipe(outgoing);
    outgoing.on('data', bytes => { ackHeld = true; ackBytes += bytes.length; });
  });
  await new Promise((resolve, reject) => { proxy.once('error', reject); proxy.listen(0, '127.0.0.1', resolve); });
  cleanup.push(async () => { for (const socket of sockets) socket.destroy(); await new Promise(resolve => proxy.close(resolve)); });
  const first = startSender(receipt.cloneDB, proxy.address().port);
  cleanup.push(async () => { if (first.child.exitCode === null && first.child.signalCode === null) first.child.kill('SIGKILL'); await first.closed; });
  const detections = await waitFor(() => m.alerts.find({ tenantId: receipt.tenantId,
    'payload.aiRule.sourceEventId': eventId }).lean(), rows => rows.length === 1 && ackHeld, 15000,
  'Native durable detection and held owner reply must precede crash');
  const detection = detections[0], incident = await m.incidents.findOne({ tenantId: receipt.tenantId, id: detection.incidentId }).lean();
  assert(incident); assert.equal(incident.detectionCount, 1);
  const sending = await outbox.findById(intent._id).lean();
  assert.equal(sending.status, 'sending'); assert.equal(sending.attempts, 1); assert.equal(sending.acknowledgedAt, undefined);
  assert.equal(first.child.kill('SIGKILL'), true);
  const crashed = await first.closed;
  assert.equal(crashed.complete, undefined, 'Killed sender must never acknowledge delivery');
  for (const socket of sockets) socket.destroy();
  const unacknowledged = await outbox.findById(intent._id).lean();
  assert.equal(unacknowledged.status, 'sending'); assert.equal(unacknowledged.claimToken, sending.claimToken);
  const jobs = conn.model('MR07DeliveryJob'), attempts = conn.model('MR07DeliveryAttempt');
  const initialJobs = await waitFor(() => jobs.find({ tenantId: receipt.tenantId }).lean(),
    rows => rows.length === 1 && rows[0].dryRun === true, 5000, 'Native simulated notification must settle');
  const initialAttempts = await attempts.find({ tenantId: receipt.tenantId }).lean();
  assert.equal(initialJobs.length, 1); assert.equal(initialAttempts.length, 1);
  assert.equal(initialJobs[0].dryRun, true);
  assert([detection.id, incident.notificationEventId].includes(initialJobs[0].sourceId));
  receipt.crash = { childPid: first.child.pid, ...crashed, ackHeld, ackBytes,
    detectionId: detection.id, incidentId: incident.id, nativeSendingLeaseExpiresAt: sending.claimExpiresAt,
    sendingAfterCrash: true, attemptsBeforeCrash: 1, intentUnchanged: unacknowledged.payloadHash === intent.payloadHash,
    notificationJobId: String(initialJobs[0]._id), notificationSourceId: initialJobs[0].sourceId, notificationAttempts: 1 };
  save();
  const remaining = Math.max(0, sending.claimExpiresAt - Date.now() + 150);
  assert(remaining <= 31000);
  await new Promise(resolve => setTimeout(resolve, remaining));
  receipt.reclaimStartedAt = Date.now(); assert(receipt.reclaimStartedAt > sending.claimExpiresAt);
  const second = startSender(receipt.cloneDB, alertsPort);
  cleanup.push(async () => { if (second.child.exitCode === null && second.child.signalCode === null) second.child.kill('SIGKILL'); await second.closed; });
  const restarted = await second.closed;
  assert.equal(restarted.code, 0); assert.equal(restarted.signal, null); assert.equal(restarted.complete.delivered, true);
  const delivered = await outbox.findById(intent._id).lean();
  assert.equal(delivered.status, 'delivered'); assert.equal(delivered.attempts, 2);
  assert.equal(delivered.payloadHash, intent.payloadHash); assert.equal(delivered.ownerReceipt.status, 'duplicate');
  assert.equal(delivered.ownerReceipt.incidentId, incident.id);
  assert.equal(delivered.ownerReceipt.sourceEventId, eventId);
  const after = await m.alerts.find({ tenantId: receipt.tenantId, 'payload.aiRule.sourceEventId': eventId }).lean();
  assert.deepEqual(after, detections);
  assert.equal(await m.incidents.countDocuments({ tenantId: receipt.tenantId, id: incident.id }), 1);
  assert.equal((await m.incidents.findOne({ tenantId: receipt.tenantId, id: incident.id }).lean()).detectionCount, 1);
  assert.equal(await m.journal.countDocuments({ tenantId: receipt.tenantId }), 1);
  assert.equal(await m.changes.countDocuments({ tenantId: receipt.tenantId }), 1);
  assert.equal(await m.workflows.countDocuments({ tenantId: receipt.tenantId, aggregateId: detection.id,
    eventType: 'alerts.alert.created.v1' }), 1);
  assert.equal(await jobs.countDocuments({ tenantId: receipt.tenantId }), 1);
  assert.equal(await attempts.countDocuments({ tenantId: receipt.tenantId }), 1);
  const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
  const { firstValueFrom, timeout } = require('rxjs');
  const api = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port: alertsPort } });
  cleanup.push(() => api.close());
  const list = view => firstValueFrom(api.send({ cmd: 'alerts.list' }, { tenantId: receipt.tenantId,
    internalToken: process.env.INTERNAL_SERVICE_TOKEN, query: { page: 1, limit: 100, view,
      cameraId: config.registryId, from: now - 1000, to: Date.now() + 1000 } }).pipe(timeout(5000)));
  const raw = await list('events'), grouped = await list('incidents');
  assert.equal(raw.data.length, 1); assert.equal(grouped.data.length, 1);
  assert.equal(raw.data[0].id, detection.id); assert.equal(grouped.data[0].id, detection.id);
  assert.equal(grouped.data[0].incidentId, incident.id);
  receipt.replay = { ...restarted, attempts: delivered.attempts, ownerReceipt: delivered.ownerReceipt,
    sameIntentId: String(delivered._id) === String(intent._id), samePayloadHash: delivered.payloadHash === intent.payloadHash,
    rawDetectionUnchanged: true, detectionCount: 1, incidentCount: 1, journalCount: 1,
    workflowEventCount: 1, notificationJobCount: 1, notificationAttemptCount: 1,
    nativeNotificationEffect: 'simulated AiSensy dry-run; zero external sends',
    authenticatedNativeApi: { rawIds: raw.data.map(row => row.id), groupedAlertIds: grouped.data.map(row => row.id), groupedIncidentIds: grouped.data.map(row => row.incidentId),
      rawSHA256: sha(JSON.stringify(raw)), groupedSHA256: sha(JSON.stringify(grouped)) } };
  save();
  return { detectionId: detection.id, incidentId: incident.id, eventId, alertsPort,
    database: receipt.cloneDB, tenantId: receipt.tenantId, registryId: config.registryId,
    notificationJobId: String(initialJobs[0]._id), intentId: String(intent._id) };
}
module.exports = { run, startSender, waitFor };
if (require.main === module) console.log(JSON.stringify({ selfCheck: true, runtimeCalls: 0 }));
