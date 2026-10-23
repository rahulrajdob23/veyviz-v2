'use strict';
// Input/fault seams only. Product responses and durable records belong to real owners.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { randomUUID, createHash } = require('node:crypto');
require('reflect-metadata');
const mongoose = require('mongoose');
const root = path.resolve(__dirname, '../../../..'), tracked = new Set();
process.env.NODE_ENV = 'test'; process.env.INTERNAL_SERVICE_TLS_ENABLED = 'false';
process.env.INTERNAL_SERVICE_TOKEN = randomUUID();
delete process.env.INTERNAL_SERVICE_TOKEN_FILE;
for (const key of ['REDIS_URL', 'REDIS_URL_FILE', 'WATCHLIST_REDIS_URL', 'WATCHLIST_REDIS_URL_FILE']) delete process.env[key];
function product(service, file) {
  for (const relative of [`services/${service}/src/${file}.ts`, `services/${service}/dist/${file}.js`]) tracked.add(relative);
  return require(path.join(root, 'services', service, 'dist', file));
}
function hashes() {
  for (const name of fs.readdirSync(__dirname).filter(n => /\.(cjs|md)$/.test(n))) tracked.add(`artifacts/workflow-recovery-20261001/execution/lpr-effects/${name}`);
  return Object.fromEntries([...tracked].sort().map(p => [p, fs.existsSync(path.join(root, p)) ? createHash('sha256').update(fs.readFileSync(path.join(root, p))).digest('hex') : 'missing']));
}
function deadline(promise, label, ms = 20000) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline:${label}`)), ms); })]).finally(() => clearTimeout(timer));
}
async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port; await new Promise((resolve, reject) => probe.close(e => e ? reject(e) : resolve())); return port;
}
async function serve(controller, provider, instance) {
  const { Module } = require('@nestjs/common'), { NestFactory } = require('@nestjs/core'), { Transport } = require('@nestjs/microservices');
  const { HttpRpcExceptionFilter } = product('alerts', 'http-rpc-exception.filter');
  class FixtureModule {}
  Module({ controllers: [controller], providers: [{ provide: provider, useValue: instance }] })(FixtureModule);
  const port = await freePort();
  const app = await deadline(NestFactory.createMicroservice(FixtureModule, { transport: Transport.TCP, options: { host: '127.0.0.1', port }, logger: false, abortOnError: false }), 'owner_create');
  app.useGlobalFilters(new HttpRpcExceptionFilter());
  try { await deadline(app.init(), 'owner_init'); await deadline(Promise.race([app.listen(), new Promise((_, reject) => app.server.server.once('error', reject))]), 'owner_listen'); }
  catch (error) { await app.close(); throw error; }
  return { app, port };
}
const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
async function connection(dbName) { return deadline(mongoose.createConnection(uri, { dbName, serverSelectionTimeoutMS: 4000 }).asPromise(), 'mongo_connect'); }
function safeError(e) { return { name: String(e?.name || 'Error'), code: e?.code, status: e?.getStatus?.() || e?.statusCode || e?.status, message: String(e?.message || 'unknown').replace(/https?:\/\/\S+/g, '[url]').replace(/eyJ[A-Za-z0-9_.-]+/g, '[token]').slice(0, 220) }; }
function receipt(name, data) {
  const result = { capturedAt: new Date().toISOString(), ...data, hashes: hashes() };
  const unique = `${name}-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID()}.json`;
  fs.writeFileSync(path.join(__dirname, unique), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(__dirname, `${name}.json`), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ artifact: unique, completed: result.completed, checks: result.checks, error: result.error }, null, 2));
}
function lprModels(conn) {
  const { createLprLooseSchema } = product('lpr', 'domains/lpr-read.schemas');
  const { LprOutboxEventSchema } = product('lpr', 'domains/lpr-outbox.schemas');
  const loose = (name, collection) => conn.model(name, createLprLooseSchema(), collection);
  return { visits: loose('LprVisitSession', 'lpr_visit_sessions'), recognitions: loose('LprLnprEvent', 'lnpr_events'), policies: loose('LprVehiclePolicy', 'lpr_vehicle_policies'), purposes: loose('LprPurpose', 'lpr_purpose_catalog'), outbox: conn.model('LprOutboxEvent', LprOutboxEventSchema, 'lpr_outbox_events') };
}
function lprOwner(models, alertsClient) {
  const { LprAuthorityService } = product('lpr', 'domains/lpr-authority.service');
  const { LprRecognitionMaterializer } = product('lpr', 'domains/lpr-recognition-materializer.service');
  const { LprOutboxService } = product('lpr', 'domains/lpr-outbox.service');
  const { LprWriteController } = product('lpr', 'domains/lpr-write.controller');
  const { LprTenantPurgeService } = product('lpr', 'domains/lpr-tenant-purge.service');
  const outbox = new LprOutboxService(models.outbox);
  const authority = new LprAuthorityService(models.visits, models.policies, models.purposes, alertsClient);
  const materializer = new LprRecognitionMaterializer(models.recognitions, models.visits, models.policies);
  const purge = new LprTenantPurgeService(models.recognitions, models.visits, models.policies, models.purposes);
  return { authority, outbox, materializer, purge, controller: new LprWriteController(outbox, materializer, authority, purge) };
}
async function visit(owner, tenantId, suffix, cameraId = 'registry-camera') {
  const visitId = `recognition-${suffix}-${randomUUID()}`;
  const reply = await owner.controller.ingestRecognition({ tenantId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, sourceEventId: visitId, idempotencyKey: `recognition:${visitId}`, registryId: cameraId, cameraId, siteId: 'site-owned', plateText: 'SYN1234', ts: Date.now() });
  if (!reply.materialized?.materialized) throw new Error('fixture recognition owner did not materialize');
  return visitId;
}
function decision(tenantId, visitId, kind = 'escalated', key = randomUUID(), principalId = 'fixture-human') {
  return { tenantId, visitId, internalToken: process.env.INTERNAL_SERVICE_TOKEN, principalId, allowedCameraIds: ['registry-camera'], idempotencyKey: key, body: { decision: kind, note: 'Synthetic isolated owner workflow', actorId: 'body-cannot-authorize' } };
}
async function withClock(now, work) {
  const RealDate = global.Date;
  global.Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } };
  try { return await work(); } finally { global.Date = RealDate; }
}
module.exports = { fs, path, root, product, hashes, randomUUID, mongoose, deadline, serve, connection, safeError, receipt, lprModels, lprOwner, visit, decision, withClock };
