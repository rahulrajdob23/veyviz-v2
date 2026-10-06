'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), { MongoClient, BSON } = require('mongodb');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
async function whole(db) {
  const result = {};
  for (const { name } of (await db.listCollections().toArray()).sort((a, b) => a.name.localeCompare(b.name))) {
    result[name] = await db.collection(name).find({}).sort({ _id: 1 }).toArray();
  }
  return sha(BSON.EJSON.stringify(result, { relaxed: false }));
}
async function main(input) {
  assert.match(input.database, /^workflow_mr07_replay_[a-f0-9]{32}$/);
  const mongo = await new MongoClient('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',
    { maxPoolSize: 1, serverSelectionTimeoutMS: 4000 }).connect();
  const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
  const { firstValueFrom, timeout } = require('rxjs');
  const api = ClientProxyFactory.create({ transport: Transport.TCP,
    options: { host: '127.0.0.1', port: input.alertsPort } });
  const receipt = { kind: 'MR07-independent-native-owner-readback', completed: false,
    sameIds: input, privateValuesEmitted: false, mutations: 0, authenticationFlows: 0 };
  try {
    const db = mongo.db(input.database), before = await whole(db);
    const detection = await db.collection('alerts').findOne({ tenantId: input.tenantId, id: input.detectionId });
    const incident = await db.collection('alert_incidents').findOne({ tenantId: input.tenantId, id: input.incidentId });
    assert(detection && incident); assert.equal(detection.incidentId, incident.id); assert.equal(incident.detectionCount, 1);
    assert.equal(await db.collection('alerts').countDocuments({ tenantId: input.tenantId }), 1);
    const intent = await db.collection('analytics_business_outbox').findOne({ _id: new BSON.ObjectId(input.intentId) });
    assert.equal(intent.status, 'delivered'); assert.equal(intent.attempts, 2);
    assert.equal(intent.ownerReceipt.status, 'duplicate'); assert.equal(intent.ownerReceipt.sourceEventId, input.eventId);
    const jobs = await db.collection('notification_delivery_jobs').find({ tenantId: input.tenantId }).toArray();
    assert.equal(jobs.length, 1); assert.equal(String(jobs[0]._id), input.notificationJobId); assert.equal(jobs[0].dryRun, true);
    assert.equal(await db.collection('notification_delivery_attempts').countDocuments({ tenantId: input.tenantId }), 1);
    const list = view => firstValueFrom(api.send({ cmd: 'alerts.list' }, { tenantId: input.tenantId,
      internalToken: process.env.INTERNAL_SERVICE_TOKEN, query: { page: 1, limit: 100, view,
        cameraId: input.registryId } }).pipe(timeout(5000)));
    const raw = await list('events'), grouped = await list('incidents');
    assert.deepEqual(raw.data.map(row => row.id), [input.detectionId]);
    assert.deepEqual(grouped.data.map(row => row.id), [input.detectionId]);
    assert.deepEqual(grouped.data.map(row => row.incidentId), [input.incidentId]);
    const after = await whole(db); assert.equal(after, before);
    Object.assign(receipt, { completed: true, beforeSHA256: before, afterSHA256: after,
      rawIds: raw.data.map(row => row.id), groupedAlertIds: grouped.data.map(row => row.id), groupedIncidentIds: grouped.data.map(row => row.incidentId),
      nativeNotificationJobs: 1, nativeNotificationAttempts: 1, dryRun: true,
      rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) });
    assert(receipt.rssMiB <= 256, 'native cold resource guard');
  } catch (error) { receipt.error = { name: error.name, message: String(error.message).split('\n')[0].slice(0, 250) }; }
  finally { api.close(); await mongo.close(); receipt.resourcesClosed = true; }
  const file = path.join(__dirname, 'MR07-cold-' + Date.now() + '.json');
  fs.writeFileSync(file, JSON.stringify(receipt, null, 2));
  console.log(JSON.stringify({ artifact: file, completed: receipt.completed, resourcesClosed: true }));
  if (!receipt.completed) process.exitCode = 1;
  if (process.connected) process.disconnect();
}
if (process.argv.includes('--execute')) process.once('message', message => main(message).catch(error => {
  console.log(JSON.stringify({ failed: true, name: error.name })); process.exitCode = 1;
  if (process.connected) process.disconnect();
})); else console.log(JSON.stringify({ selfCheck: true, runtimeCalls: 0 }));
