// F05 negative callbacks against the actual PG owner. Requires the broader journey's passed receipt.
// Job source/subject come from that real authorized owner journey; isolated jobs remain retained.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { SignJWT } = require('jose');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { ClientProxyFactory, Transport } = require('@nestjs/microservices');
const { firstValueFrom, timeout } = require('rxjs');
require('reflect-metadata');
process.env.NODE_ENV = 'test';
const load = file => require(path.resolve('services/forensics/dist', file));
const { ForensicsDbService } = load('persistence/forensics-db.service');
const { ForensicsStore } = load('services/forensics.store');
const { ForensicsDispatchOutboxStore } = load('orchestrator/forensics-outbox.store');
const { ForensicsDomainService } = load('domains/forensics/forensics.service');
const { ForensicsDomainController } = load('domains/forensics/forensics.controller');
const { ForensicsOwnerFacade } = load('domains/forensics/forensics-owner.facade');
const { HttpRpcExceptionFilter } = load('http-rpc-exception.filter');

async function main() {
  const connected = JSON.parse(fs.readFileSync(path.join(__dirname, 'forensics-real-pg-journey.json'), 'utf8'));
  assert.equal(connected.status, 'passed', 'Requires a passed actual owner/source journey');
  Object.assign(process.env, { FORENSICS_DB_HOST: '127.0.0.1', FORENSICS_DB_PORT: '51470', FORENSICS_DB_USER: 'workflow_forensics',
    FORENSICS_DB_NAME: connected.pgDbName, FORENSICS_DB_SSLMODE: 'disable', FORENSICS_RUN_MIGRATIONS: 'true',
    FORENSICS_SERVICE_JWT_SECRETS: 'correlation=synthetic-correlation-signing-key',
    FORENSICS_SERVICE_JWT_ISSUER: 'veyviz-api-gateway', FORENSICS_SERVICE_JWT_AUDIENCE: 'veyviz-forensics-service', FORENSICS_SERVICE_JWT_SUBJECT: 'api-gateway',
    FORENSICS_CALLBACK_CLIENT_IDS_BY_TENANT_JSON: JSON.stringify({ 'tenant-a': 'controlled-worker-client' }) });
  const sourceDb = new ForensicsDbService(); await sourceDb.onModuleInit();
  const source = await new ForensicsStore(sourceDb).getSearch('tenant-a', connected.searchId);
  await sourceDb.onModuleDestroy(); assert(source, 'Authorized connected search source must exist');
  const dbName = `workflow_forensics_correlation_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ host: '127.0.0.1', port: 51470, user: 'workflow_forensics', database: 'workflow_forensics_root' });
  try { await admin.query(`CREATE DATABASE ${dbName}`); } finally { await admin.end(); }
  process.env.FORENSICS_DB_NAME = dbName;
  const db = new ForensicsDbService(); await db.onModuleInit();
  const store = new ForensicsStore(db), outbox = new ForensicsDispatchOutboxStore(db, store);
  const facade = new ForensicsOwnerFacade({});
  // Only optional audit/realtime transports are suppressed; actual local PG audits remain enabled.
  facade.recordPolicyAudit = async () => {}; facade.publishSearch = async () => {};
  const domain = new ForensicsDomainService(store, {}, outbox, facade, {});
  class FixtureModule {}
  Module({ controllers: [ForensicsDomainController], providers: [{ provide: ForensicsDomainService, useValue: domain }] })(FixtureModule);
  const port = 53000 + Math.floor(Math.random() * 8000);
  const app = await NestFactory.createMicroservice(FixtureModule, { transport: Transport.TCP,
    options: { host: '127.0.0.1', port }, logger: false, abortOnError: false });
  app.useGlobalFilters(new HttpRpcExceptionFilter()); await app.listen();
  const client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host: '127.0.0.1', port } });
  const internalToken = await new SignJWT({ tokenUse: 'internal_service', tenantId: 'tenant-a', purpose: 'forensics.callbacks.ingest',
    requestedBy: { sub: 'controlled-worker-client', principalType: 'client' } })
    .setProtectedHeader({ alg: 'HS256', kid: 'correlation' }).setIssuer('veyviz-api-gateway').setAudience('veyviz-forensics-service')
    .setSubject('api-gateway').setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode('synthetic-correlation-signing-key'));
  const person = source.people.find(person => person.personId === 'person-a'); assert(person);
  const makeJob = async () => {
    const searchId = randomUUID(), taskId = randomUUID(), now = new Date().toISOString();
    await outbox.persistSearchAndDispatches({ id: searchId, tenantId: 'tenant-a', status: 'queued', createdAt: now, updatedAt: now,
      source: source.source, people: [person], requestedBy: source.requestedBy,
      tasks: [{ taskId, personId: person.personId, personName: person.personName, status: 'queued', internalStatus: 'dispatch_pending', submittedAt: now, updatedAt: now, results: [] }], results: [], errors: [] },
    [{ target: 'processor', searchId, taskId, tenantId: 'tenant-a', person, source: source.source, callbackUrl: 'https://fixture.example.test/callback' }]);
    return { searchId, taskId };
  };
  const apply = async body => firstValueFrom(client.send({ cmd: 'forensics.callbacks.ingest' }, { tenantId: 'tenant-a', internalToken, body }).pipe(timeout(5000)));
  const snapshot = async job => {
    const search = await store.getSearch('tenant-a', job.searchId);
    const counts = (await db.query(`SELECT (SELECT COUNT(*) FROM forensics_callback_events WHERE search_id=$1)::int callback_rows,
      (SELECT COUNT(*) FROM forensics_results WHERE search_id=$1)::int result_rows,
      (SELECT COUNT(*) FROM forensics_audit_events WHERE search_id=$1)::int audit_rows`, [job.searchId])).rows[0];
    return { source: search.source, callbackHistory: search.callbackHistory, task: search.tasks[0], results: search.results, counts };
  };
  const result = () => ({ externalId: randomUUID(), personId: person.personId, cameraId: source.source.cameraId,
    zoneId: source.source.zoneId, siteId: source.source.siteId, capturedAt: '2026-10-02T00:00:02.000Z', confidence: .93 });
  const variants = [
    ['person', value => ({ ...value, personId: 'foreign-person' })],
    ['camera', value => ({ ...value, cameraId: 'foreign-camera' })],
    ['site', value => ({ ...value, siteId: 'foreign-site' })],
    ['recording', value => ({ ...value, sourceSnapshot: { sourceType: 'recording', recordingId: 'foreign-recording' } })],
    ['face_subject', value => ({ ...value, faceRefs: [{ personId: 'foreign-person' }] })],
    ['invalid_timestamp', value => ({ ...value, capturedAt: 'not-a-timestamp' })],
  ];
  const checks = [];
  try {
    const validJob = await makeJob(); await apply({ ...validJob, status: 'done', results: [result()] });
    assert.equal((await store.getSearch('tenant-a', validJob.searchId)).results.length, 1);
    for (const [name, change] of variants) {
      const job = await makeJob(), before = await snapshot(job);
      let statusCode;
      try { await apply({ ...job, status: 'done', results: [change(result())] }); }
      catch (error) { statusCode = error.statusCode ?? 500; }
      const after = await snapshot(job);
      checks.push({ name, searchId: job.searchId, taskId: job.taskId, refused: statusCode === 400 || statusCode === 403,
        statusCode: statusCode ?? 200, unchanged: JSON.stringify(before) === JSON.stringify(after),
        sourceImmutable: JSON.stringify(before.source) === JSON.stringify(after.source), before: before.counts, after: after.counts });
    }
    const receipt = { status: checks.every(check => check.refused && check.unchanged) ? 'passed' : 'reproduced_failure', dbName,
      sourceJourneySearchId: connected.searchId, sourceJourneyDbName: connected.pgDbName,
      expected: 'Whole callback refusal before persistence, with unchanged job/source/history/results/audits', checks,
      limitations: ['Actual owner/PG correlation boundary only; optional audit/realtime network transports suppressed',
        'Synthetic fixture results; no recognition accuracy', 'Committed recording interval is absent from legacy job source; outside-interval validation is not invented here'], capturedAt: new Date().toISOString() };
    fs.writeFileSync(path.join(__dirname, 'forensics-callback-correlation-real-pg.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt, null, 2));
    assert(checks.every(check => check.refused && check.unchanged), 'Owner accepted callback evidence outside stored job correlation');
  } finally { client.close(); await app.close(); await db.onModuleDestroy(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
