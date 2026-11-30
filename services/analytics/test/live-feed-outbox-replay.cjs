const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { createConnection } = require('mongoose');
const { AnalyticsBusinessOutboxSchema } = require('../dist/models/measurement-v2.model');
const { episodeOutboxRow } = require('../dist/services/measurement-v2-episode');
const { MeasurementV2OutboxService } = require('../dist/services/measurement-v2-outbox.service');

const uri = process.env.ANALYTICS_V2_MONGO_URI;
const replicas = Number(process.env.ANALYTICS_OUTBOX_REPLAY_REPLICAS);
const concurrency = Number(process.env.ANALYTICS_MEASUREMENT_OUTBOX_CONCURRENCY);
const duration = 30 * 60 * 1000;
assert.equal(new URL(uri).hostname, 'live-feed-mongo');
assert.ok(Number.isInteger(replicas) && replicas > 0);
assert.ok([1, 2, 4].includes(concurrency));
process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true';
process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'fixture-a,fixture-b';

const connect = async (dbName) => {
  const connection = await createConnection(uri, { dbName, autoIndex: false }).asPromise();
  connection.model('AnalyticsBusinessOutbox', AnalyticsBusinessOutboxSchema);
  return connection;
};

async function runWorker(dbName) {
  const connection = await connect(dbName);
  const effects = connection.collection('fixture_owner_effects');
  const service = new MeasurementV2OutboxService(connection);
  service.send = async (_command, body) => {
    await delay(120);
    const receipt = await effects.updateOne(
      { _id: body.sourceEventId },
      { $inc: { attempts: 1 }, $setOnInsert: { tenantId: body.tenantId } },
      { upsert: true },
    );
    if (receipt.upsertedCount === 1 && Number(body.sourceEventId.split('-').at(-1)) % 1000 === 0) {
      throw new Error('fixture lost the reply after committing the effect');
    }
    return { data: {
      status: receipt.upsertedCount === 1 ? 'accepted' : 'duplicate',
      tenantId: body.tenantId, ruleId: body.ruleId, episodeId: body.episodeId,
      operation: 'open', incidentId: body.sourceEventId, sourceEventId: body.sourceEventId,
    } };
  };
  const stop = once(process, 'message');
  service.onModuleInit();
  process.send('ready');
  await stop;
  await service.onModuleDestroy();
  await connection.close();
  process.disconnect();
}

async function replay() {
  const dbName = 'live_feed_outbox_replay_' + randomUUID().replaceAll('-', '');
  const connection = await connect(dbName);
  const jobs = connection.model('AnalyticsBusinessOutbox');
  const workers = [];
  let next = 0;
  const publish = (count) => jobs.insertMany(Array.from({ length: count }, () => {
    const sequence = ++next;
    const tenantId = sequence % 2 ? 'fixture-a' : 'fixture-b';
    const id = 'event-' + sequence;
    return { ...episodeOutboxRow('open', {
      tenantId, registryId: 'camera', ruleId: id, episodeId: id, sourceEventId: id,
    }, 'camera', 1), nextAttemptAt: Date.now() };
  }));
  try {
    await jobs.createIndexes();
    await publish(2000);
    for (let i = 0; i < replicas; i++) workers.push(fork(__filename, [dbName]));
    await Promise.all(workers.map(async (worker) => {
      const result = await Promise.race([once(worker, 'message'), once(worker, 'exit')]);
      assert.deepEqual(result, ['ready']);
    }));
    const startedAt = Date.now();
    for (let elapsed = 5000; elapsed <= duration; elapsed += 5000) {
      await delay(Math.max(0, startedAt + elapsed - Date.now()));
      await publish(50);
      if (elapsed % 60_000 === 0) {
        const statuses = await jobs.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]);
        console.log(JSON.stringify({ elapsedMs: Date.now() - startedAt, published: next, statuses }));
      }
    }

    const finishBy = Date.now() + 15_000;
    while (await jobs.countDocuments({ status: 'delivered' }) !== next && Date.now() < finishBy) {
      await delay(250);
    }
    const delivered = await jobs.countDocuments({ status: 'delivered' });
    const effects = await connection.collection('fixture_owner_effects').countDocuments({});
    const recovered = await connection.collection('fixture_owner_effects').countDocuments({ attempts: 2 });
    console.log(JSON.stringify({ elapsedMs: Date.now() - startedAt, replicas, concurrency, published: next, delivered, effects, recovered }));
    assert.equal(next, 20_000);
    assert.equal(delivered, next);
    assert.equal(effects, next);
    assert.equal(recovered, 20);
    assert.equal(await connection.collection('fixture_owner_effects').countDocuments({ attempts: { $gt: 2 } }), 0);
  } finally {
    const outcomes = await Promise.all(workers.map(async (worker) => {
      if (worker.exitCode !== null || worker.signalCode !== null) return worker.exitCode;
      const done = once(worker, 'exit');
      if (worker.connected) worker.send('stop');
      const [code] = await done;
      return code;
    }));
    await connection.dropDatabase();
    await connection.close();
    assert.ok(outcomes.every((status) => status === 0));
  }
}

(process.argv[2] ? runWorker(process.argv[2]) : replay()).catch((error) => {
  console.error(error.message);
  process.exit(1);
});
