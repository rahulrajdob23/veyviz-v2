import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { removeUnsafeRecordingExportTtl } from './20261108-recording-export-recovery-ttl.mjs';

const uri = 'mongodb://recordings-test-mongo:27017/recordings_r3_test?replicaSet=recordings_test_rs&directConnection=true';
async function withFixture(run) {
  assert.equal(process.env.RECORDINGS_CLOUD_FIXTURE, '1', 'Cloud fixture execution required');
  assert.match(process.env.BUILD_ID ?? '', /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/);
  assert.equal(process.env.OPERATOR_FIRST_TEST_MONGO_URI, uri);
  assert.equal(process.env.ALERTS_INTEGRATION_MONGO_URI, uri);
  const require = createRequire(new URL('../../services/recordings/package.json', import.meta.url));
  const { MongoClient } = require('mongoose').mongo;
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000 });
  const name = `r3_mig_${process.env.BUILD_ID.replaceAll('-', '').slice(0, 8)}_${randomUUID().replaceAll('-', '')}`;
  assert(Buffer.byteLength(name) <= 63, 'Mongo fixture database name limit');
  const db = client.db(name);
  try {
    await client.connect();
    const hello = await client.db('admin').command({ hello: 1 });
    assert.equal(hello.setName, 'recordings_test_rs');
    assert.equal(hello.isWritablePrimary, true);
    await run(db);
  } finally {
    try { await db.dropDatabase(); } finally { await client.close(); }
  }
}

test('actual Mongo removes only the reviewed TTL after explicit apply and preserves recovery references', { timeout: 30000 }, async () => {
  await withFixture(async db => {
    const jobs = db.collection('recording_export_jobs');
    const recovery = { _id: 'pending-job', purgeAt: new Date('2099-01-01T00:00:00Z'), nativeWriteState: 'unknown',
      source: { bindingId: 'fixture-old-binding', objectKey: 'tenants/fixture/recordings/camera/recording/clip.mp4', version: '17' } };
    await jobs.insertOne(recovery);
    await jobs.createIndex({ purgeAt: 1 }, { name: 'recording_export_purge_ttl', expireAfterSeconds: 0 });
    await jobs.createIndex({ nativeWriteState: 1 }, { name: 'recovery-state' });
    assert.equal((await removeUnsafeRecordingExportTtl(db)).status, 'would_drop');
    assert((await jobs.listIndexes().toArray()).some(index => index.name === 'recording_export_purge_ttl'));
    assert.equal((await removeUnsafeRecordingExportTtl(db, true)).status, 'dropped');
    assert.deepEqual((await jobs.listIndexes().toArray()).map(index => index.name).sort(), ['_id_', 'recovery-state']);
    assert.deepEqual(await jobs.findOne({ _id: recovery._id }), recovery);
    assert.equal((await removeUnsafeRecordingExportTtl(db, true)).status, 'already_absent');
    assert.deepEqual(await jobs.findOne({ _id: recovery._id }), recovery);
  });
});

test('actual Mongo keeps a same-name unreviewed TTL definition and its recovery row', { timeout: 30000 }, async () => {
  await withFixture(async db => {
    const jobs = db.collection('recording_export_jobs');
    await jobs.insertOne({ _id: 'held', purgeAt: new Date('2099-01-01T00:00:00Z') });
    await jobs.createIndex({ purgeAt: 1 }, { name: 'recording_export_purge_ttl', expireAfterSeconds: 60 });
    await assert.rejects(removeUnsafeRecordingExportTtl(db, true), /differs/);
    assert.equal((await jobs.listIndexes().toArray()).find(index => index.name === 'recording_export_purge_ttl').expireAfterSeconds, 60);
    assert.equal(await jobs.countDocuments({ _id: 'held' }), 1);
  });
});

test('actual Mongo absent collection is an idempotent no-op without creating owner state', { timeout: 30000 }, async () => {
  await withFixture(async db => {
    assert.equal((await removeUnsafeRecordingExportTtl(db, true)).status, 'already_absent');
    assert.deepEqual(await db.listCollections({}, { nameOnly: true }).toArray(), []);
  });
});
