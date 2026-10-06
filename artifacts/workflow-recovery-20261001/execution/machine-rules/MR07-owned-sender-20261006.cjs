'use strict';
const assert = require('node:assert/strict'), mongoose = require('mongoose');
require('reflect-metadata');
const r = require('../ai-sync/runtime.cjs');
async function main() {
  const database = process.env.MR07_OWNED_MONGO;
  assert.match(database, /^workflow_mr07_replay_[a-f0-9]{32}$/);
  assert.equal(process.env.ALERTS_SERVICE_HOST, '127.0.0.1');
  assert(process.env.INTERNAL_SERVICE_TOKEN);
  const connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal',
    { dbName: database, maxPoolSize: 1, serverSelectionTimeoutMS: 4000 }).asPromise();
  const models = r.product('analytics', 'models/measurement-v2.model.js');
  for (const model of models.MEASUREMENT_V2_DURABLE_MODELS) connection.model(model.name, model.schema);
  const Sender = r.product('analytics', 'services/measurement-v2-outbox.service.js').MeasurementV2OutboxService;
  const sender = new Sender(connection);
  try {
    const rssMiB = Math.ceil(process.memoryUsage().rss / 1048576);
    assert(rssMiB <= 256, 'native sender resource guard');
    if (process.send) process.send({ type: 'sender_ready', rssMiB });
    const delivered = await sender.drainOnce();
    if (process.send) process.send({ type: 'sender_complete', delivered, rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) });
    console.log(JSON.stringify({ delivered, rssMiB: Math.ceil(process.memoryUsage().rss / 1048576) }));
  } finally { sender.onModuleDestroy(); await connection.close(); }
}
if (process.argv.includes('--execute')) main().catch(error => {
  console.log(JSON.stringify({ failed: true, name: error.name, code: error.code }));
  process.exitCode = 1;
}); else console.log(JSON.stringify({ selfCheck: true, runtimeCalls: 0 }));
