'use strict';
// The existing native store/migrations run in a new disposable PostgreSQL database.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const ROOT = path.resolve(__dirname, '../../../..');
const TABLES = ['forensics_searches', 'forensics_search_source_snapshot',
  'forensics_search_people_snapshot', 'forensics_search_people', 'forensics_search_tasks',
  'forensics_search_results', 'forensics_results', 'forensics_evidence_artifacts',
  'forensics_callback_events'];
const hash = p => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const source = path.join(ROOT, 'services/forensics/src/services/forensics.store.ts');
const native = path.join(ROOT, 'services/forensics/dist/services/forensics.store.js');

function gate(lease) {
  assert.equal(lease.kind, 'Forensics-read-projection-exclusive-test-lease');
  assert.equal(lease.authorizedBy, 'root'); assert.equal(lease.authorized, true);
  assert.equal(lease.pgHost, '127.0.0.1'); assert.equal(lease.pgPort, 51470);
  assert.equal(lease.pgUser, 'workflow_forensics'); assert.equal(lease.pgAdminDatabase, 'workflow_forensics_root');
  assert.equal(hash(source), lease.sourceSHA256); assert.equal(hash(native), lease.nativeStoreSHA256);
  assert.equal(hash(__filename), lease.helperSHA256);
  const standing = JSON.parse(fs.readFileSync(path.join(ROOT,
    'artifacts/workflow-recovery-20261001/execution/baseline/standing-isolated-authorization-20261006.json')));
  assert.equal(standing.kind, 'direct-human-standing-task-authorization');
  assert.equal(standing.acceptanceProof, false);
  assert.ok(process.env.FORENSICS_DB_PASSWORD || process.env.PGPASSWORD, 'Use inherited PostgreSQL credential');
}

async function snapshot(db, tenantId, searchId) {
  const out = {};
  for (const table of TABLES) {
    const result = await db.query(`SELECT to_jsonb(t) AS row FROM ${table} t WHERE tenant_id=$1 AND search_id=$2 ORDER BY to_jsonb(t)::text`, [tenantId, searchId]);
    out[table] = result.rows.map(value => value.row);
  }
  return out;
}

async function run(lease) {
  gate(lease);
  const { Pool } = require('pg'); require('reflect-metadata');
  process.env.NODE_ENV = 'test';
  const load = name => require(path.join(ROOT, 'services/forensics/dist', name));
  const { ForensicsDbService } = load('persistence/forensics-db.service');
  const { ForensicsStore } = load('services/forensics.store');
  const dbName = `workflow_forensics_read_${randomUUID().replaceAll('-', '')}`;
  assert.match(dbName, /^workflow_forensics_read_[a-f0-9]{32}$/);
  const admin = new Pool({ host: lease.pgHost, port: lease.pgPort, user: lease.pgUser,
    database: lease.pgAdminDatabase, password: process.env.FORENSICS_DB_PASSWORD || process.env.PGPASSWORD,
    max: 1, connectionTimeoutMillis: 5000, query_timeout: 10000 });
  const receipt = { kind: 'Forensics-read-projection-real-pg-regression', accepted: false,
    dbName, sourceSHA256: hash(source), nativeStoreSHA256: hash(native),
    helperSHA256: hash(__filename), databaseCreated: false, databaseDropped: false,
    historicalDatabasesTouched: 0, authenticationFlows: 0, externalMediaRequests: 0,
    capturedAt: new Date().toISOString() };
  let db, failure;
  try {
    await admin.query(`CREATE DATABASE ${dbName}`); receipt.databaseCreated = true;
    Object.assign(process.env, { FORENSICS_DB_HOST: lease.pgHost, FORENSICS_DB_PORT: String(lease.pgPort),
      FORENSICS_DB_USER: lease.pgUser, FORENSICS_DB_NAME: dbName,
      FORENSICS_DB_PASSWORD: process.env.FORENSICS_DB_PASSWORD || process.env.PGPASSWORD,
      FORENSICS_DB_SSLMODE: 'disable', FORENSICS_RUN_MIGRATIONS: 'true', FORENSICS_DB_POOL_MAX: '2' });
    db = new ForensicsDbService(); await db.onModuleInit();
    const store = new ForensicsStore(db), searchId = randomUUID(), taskId = randomUUID();
    const tenantId = 'forensics-read-projection-isolated', now = new Date().toISOString();
    const result = { id: randomUUID(), personId: 'person-a', personName: 'Isolated person', taskId,
      capturedAt: now, frameUrl: 'https://fixture.example.test/frame.jpg',
      evidenceRefs: [{ evidenceId: randomUUID(), kind: 'frame', url: 'https://fixture.example.test/frame.jpg' }] };
    await db.transaction(client => store.saveSearchTx(client, { id: searchId, tenantId, status: 'done',
      createdAt: now, updatedAt: now, source: { type: 'approvedUrl', url: 'https://fixture.example.test/clip.mp4' },
      people: [{ personId: 'person-a', personName: 'Isolated person', faceUrl: 'https://fixture.example.test/face.jpg' }],
      tasks: [{ taskId, personId: 'person-a', personName: 'Isolated person', status: 'done',
        internalStatus: 'completed', submittedAt: now, updatedAt: now, completedAt: now, results: [result] }],
      results: [result], errors: [] }));
    const event = { eventId: randomUUID(), searchId, taskId, status: 'done', receivedAt: now,
      dedupeKey: `isolated:${randomUUID()}`, payloadSnapshot: {} };
    await db.transaction(async client => {
      await store.insertCallbackEventTx(client, tenantId, event);
      await store.markCallbackEventProcessedTx(client, tenantId, event.eventId);
    });
    const before = await snapshot(db, tenantId, searchId);
    for (const table of ['forensics_searches', 'forensics_search_people_snapshot', 'forensics_search_tasks',
      'forensics_results', 'forensics_evidence_artifacts', 'forensics_callback_events']) assert.ok(before[table].length > 0, `${table} must exercise real rows`);
    const audit = eventType => ({ tenantId, actorId: 'isolated-requester', actorType: 'requester', eventType });
    for (const eventType of ['forensics.search.start', 'forensics.search.read']) {
      await store.updateSearch(tenantId, searchId, current => current, { auditEvent: audit(eventType) });
    }
    const after = await snapshot(db, tenantId, searchId);
    receipt.readAudit = { auditedReads: 2, rawTables: TABLES.length,
      unchanged: TABLES.filter(table => JSON.stringify(before[table]) === JSON.stringify(after[table])),
      counts: Object.fromEntries(TABLES.map(table => [table, before[table].length])) };
    assert.deepEqual(after, before, 'Identity update plus read/start audit must preserve every raw projection/callback row, ID and timestamp');
    const audits = (await db.query('SELECT event_type FROM forensics_audit_events WHERE tenant_id=$1 AND search_id=$2 ORDER BY event_type', [tenantId, searchId])).rows;
    assert.deepEqual(audits.map(row => row.event_type), ['forensics.search.read', 'forensics.search.start']);
    const changedAt = new Date(Date.parse(now) + 1000).toISOString();
    await store.updateSearch(tenantId, searchId, current => {
      current.tasks[0].internalStatus = 'failed'; current.tasks[0].status = 'error';
      current.tasks[0].error = 'Isolated actual mutation'; current.tasks[0].updatedAt = changedAt;
      current.updatedAt = changedAt; return current;
    }, { auditEvent: audit('forensics.regression.changed') });
    const changed = await store.getSearch(tenantId, searchId);
    assert.equal(changed.tasks[0].internalStatus, 'failed'); assert.equal(changed.tasks[0].error, 'Isolated actual mutation');
    assert.equal(changed.status, 'error'); assert.equal(changed.updatedAt, changedAt);
    assert.notDeepEqual(await snapshot(db, tenantId, searchId), before);
    receipt.changedMutationPersisted = true;
    const callback = { ...event, eventId: randomUUID(), dedupeKey: `isolated:${randomUUID()}` };
    await store.updateSearch(tenantId, searchId, current => current, { callbackEvent: callback,
      auditEvent: { ...audit('forensics.callback.accepted'), actorType: 'callback' } });
    const callbackRow = (await db.query('SELECT processed_at FROM forensics_callback_events WHERE tenant_id=$1 AND event_id=$2', [tenantId, callback.eventId])).rows[0];
    assert.ok(callbackRow.processed_at); receipt.deliberateCallbackProcessed = true;
    const rollbackBefore = await snapshot(db, tenantId, searchId);
    await assert.rejects(store.updateSearch(tenantId, searchId, current => ({ ...current, requestId: 'must-roll-back' }),
      { auditEvent: { ...audit('forensics.regression.rollback'), searchId: randomUUID() } }), /foreign key/i);
    assert.deepEqual(await snapshot(db, tenantId, searchId), rollbackBefore); receipt.auditFailureRolledBackMutation = true;
    assert.equal(await store.updateSearch('foreign-tenant', searchId, current => current,
      { auditEvent: { ...audit('forensics.regression.foreign'), tenantId: 'foreign-tenant' } }), null);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM forensics_audit_events WHERE tenant_id=$1', ['foreign-tenant'])).rows[0].count, 0);
    receipt.foreignTenantUnchanged = true;
  } catch (error) { failure = error; receipt.failure = { name: error.name,
    message: String(error.message).split('\n')[0].slice(0,400), code: error.code }; }
  finally {
    try { await db?.onModuleDestroy(); } catch (error) { failure ||= error; receipt.closeError = error.message; }
    if (receipt.databaseCreated && !receipt.closeError) {
      try { await admin.query(`DROP DATABASE ${dbName}`); receipt.databaseDropped = true; }
      catch (error) { failure ||= error; receipt.cleanupError = error.message; }
    }
    await admin.end();
    receipt.accepted = !failure && receipt.databaseDropped;
    const artifact = path.join(__dirname, `Forensics-read-projection-real-pg-${dbName}.json`);
    fs.writeFileSync(artifact, JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ accepted: receipt.accepted, artifact, dbName,
      databaseDropped: receipt.databaseDropped, failure: receipt.failure?.message }));
  }
  if (failure) throw failure;
  return receipt;
}

module.exports = { gate, run, snapshot, TABLES };
if (require.main === module) {
  if (process.argv.includes('--execute')) {
    const index = process.argv.indexOf('--lease');
    assert.ok(index > 0 && process.argv[index + 1], 'Root runtime lease required');
    run(JSON.parse(fs.readFileSync(path.resolve(process.argv[index + 1])))).catch(() => { process.exitCode = 1; });
  } else {
    console.log(JSON.stringify({ selfCheck: true, rawTables: TABLES.length, nativePostgresCalls: 0,
      fixtureWrites: 0, authenticationFlows: 0, sourceEdits: 0, builds: 0 }));
  }
}
