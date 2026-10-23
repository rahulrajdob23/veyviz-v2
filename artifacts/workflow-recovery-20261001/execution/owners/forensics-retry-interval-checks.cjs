const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async function checkRetryAndInterval(c) {
  const { rpc, start, store, db, worker, waitFor, started, checks, models, clients, ForensicsDbService, ForensicsStore } = c;
  const retry = (job, retryKey, principal = {}) => rpc('forensics.searches.retry', { retryKey }, principal, { id: job.data.id });
  const cancel = job => rpc('forensics.searches.cancel', {}, {}, { id: job.data.id });
  const retained = async id => {
    const row = await store.getSearch('tenant-a', id);
    const counts = (await db.query(`SELECT
      (SELECT count(*) FROM forensics_callback_events WHERE search_id=$1) AS callbacks,
      (SELECT count(*) FROM forensics_results WHERE search_id=$1) AS results,
      (SELECT count(*) FROM forensics_audit_events WHERE search_id=$1) AS audits`, [id])).rows[0];
    return { source: row.source, tasks: row.tasks, results: row.results, counts };
  };
  assert.deepEqual(started.data.source.recordingInterval, { from: '2026-10-02T00:00:00.000Z', to: '2026-10-02T00:00:16.470Z', basis: 'recordings_owner' });
  const old = await retained(started.data.id);
  const key = randomUUID();
  const concurrent = await Promise.all([retry(started, key), retry(started, key)]);
  assert.equal(concurrent[0].data.id, concurrent[1].data.id); assert.notEqual(concurrent[0].data.id, started.data.id);
  const newJob = concurrent[0];
  assert.equal(newJob.data.predecessorSearchId, started.data.id);
  assert.deepEqual(newJob.data.tasks.map(task => task.personId), ['person-error']);
  assert.ok(newJob.data.tasks.every(task => !started.data.tasks.some(prior => prior.taskId === task.taskId)));
  assert.deepEqual(await retained(started.data.id), old);
  assert.equal((await db.query('SELECT count(*) FROM forensics_retry_receipts WHERE tenant_id=$1 AND predecessor_search_id=$2 AND retry_key=$3', ['tenant-a', started.data.id, key])).rows[0].count, '1');
  const coldDb = new ForensicsDbService(); await coldDb.onModuleInit(); clients.push(coldDb);
  const cold = await new ForensicsStore(coldDb).getSearch('tenant-a', newJob.data.id);
  assert.equal(cold.predecessorSearchId, started.data.id);
  assert.equal((await retry(started, key)).data.id, newJob.data.id);
  checks.push('Actual PG simultaneous retry/lost-response replay returns one new failed-sibling job, one durable receipt and fresh task IDs; predecessor remains immutable and cold read retains link');

  const active = await start(['person-empty']);
  await assert.rejects(retry(active, randomUUID()), e => e.statusCode === 409);
  await cancel(active);
  const activeBefore = await retained(active.data.id);
  await assert.rejects(rpc('forensics.callbacks.ingest', { searchId: active.data.id, taskId: active.data.tasks[0].taskId, status: 'done', results: [] },
    { sub: 'controlled-worker-client', type: 'client' }), e => e.statusCode === 409);
  assert.deepEqual(await retained(active.data.id), activeBefore);
  await assert.rejects(retry(active, randomUUID(), { sub: 'controlled-worker-client', type: 'client' }), e => e.statusCode === 403);
  await assert.rejects(retry(active, randomUUID(), { sub: 'other-user' }), e => e.statusCode === 404);
  await assert.rejects(rpc('forensics.searches.retry', { retryKey: randomUUID(), source: { cameraId: 'resource-hidden' } }, {}, { id: active.data.id }), e => e.statusCode === 400);
  const person = await models.watchlist_people.findOne({ tenantId: 'tenant-a', personId: 'person-empty' }).lean();
  await models.watchlist_people.updateOne({ tenantId: 'tenant-a', personId: 'person-empty' }, { $set: { 'person.attachments': [] } });
  await assert.rejects(retry(active, randomUUID()), e => [400,404].includes(e.statusCode));
  await models.watchlist_people.updateOne({ tenantId: 'tenant-a', personId: 'person-empty' }, { $set: { 'person.attachments': person.person.attachments } });
  const recording = await models.recordings.findOne({ id: 'recording-a', tenantId: 'tenant-a' }).lean();
  await models.recordings.deleteOne({ id: 'recording-a', tenantId: 'tenant-a' });
  await assert.rejects(retry(active, randomUUID()), e => e.statusCode === 404);
  await models.recordings.create(recording);
  const cancelledRetry = await retry(active, randomUUID());
  assert.equal(cancelledRetry.data.tasks[0].personId, 'person-empty');
  assert.deepEqual(await retained(active.data.id), activeBefore);
  checks.push('Actual retry refuses active job, machine/denied human/scope body, missing current Watchlist face and missing current recording; cancelled predecessor is unchanged');

  const intervalJob = await start(['person-empty']);
  const immutable = await retained(intervalJob.data.id);
  const callback = (capturedAt, status = 'done') => rpc('forensics.callbacks.ingest', { searchId: intervalJob.data.id, taskId: intervalJob.data.tasks[0].taskId,
    status, results: [{ personId: 'person-empty', cameraId: 'resource-a', capturedAt }] }, { sub: 'controlled-worker-client', type: 'client' });
  for (const timestamp of ['2026-10-01T23:59:59.999Z', '2026-10-02T00:00:16.470Z']) {
    await assert.rejects(callback(timestamp), e => e.statusCode === 400);
    assert.deepEqual(await retained(intervalJob.data.id), immutable);
  }
  assert.equal((await callback('2026-10-02T00:00:00.000Z', 'running')).data.items.length, 1);
  // Cancel the manually observed partial fixture before dispatch.
  await cancel(intervalJob);
  checks.push('Actual authenticated recording tStart/tEnd snapshot rejects before-start and exact exclusive-end callbacks before any callback/result/audit persistence; exact start is accepted');

  await models.recordings.updateOne({ id: 'recording-a', tenantId: 'tenant-a' }, { $unset: { tStart: '', tEnd: '' } });
  const legacyInterval = await start(['person-empty']);
  await models.recordings.updateOne({ id: 'recording-a', tenantId: 'tenant-a' }, { $set: { tStart: recording.tStart, tEnd: recording.tEnd } });
  assert.equal(legacyInterval.data.source.recordingInterval, undefined);
  const legacyPositive = await rpc('forensics.callbacks.ingest', { searchId: legacyInterval.data.id, taskId: legacyInterval.data.tasks[0].taskId, status: 'running',
    results: [{ personId: 'person-empty', capturedAt: '2026-09-01T00:00:00.000Z' }] }, { sub: 'controlled-worker-client', type: 'client' });
  assert.equal(legacyPositive.data.items.length, 1); await cancel(legacyInterval);
  checks.push('Missing owner recording interval stays explicitly absent/unverified, with no inferred time boundary for retained legacy semantics');

  await worker.drainOnce();
  await waitFor(() => c.callbacks.some(event => event.body.taskId === newJob.data.tasks[0].taskId && event.body.status === 'error') &&
    c.callbacks.some(event => event.body.taskId === cancelledRetry.data.tasks[0].taskId && event.body.status === 'done'), 'Fresh retry jobs did not complete actual controlled callbacks');
  const completed = await store.getSearch('tenant-a', cancelledRetry.data.id);
  assert.equal(completed.tasks[0].internalStatus, 'completed');
  await assert.rejects(retry(cancelledRetry, randomUUID()), e => e.statusCode === 409);
  assert.equal((await retry(started, key)).data.id, newJob.data.id);
  assert.deepEqual(await retained(started.data.id), old);
  checks.push('New retry jobs use actual dispatch/TLS media/authenticated error and empty-final callbacks; fully successful retry refuses another retry and original lost-response key remains stable');
};
