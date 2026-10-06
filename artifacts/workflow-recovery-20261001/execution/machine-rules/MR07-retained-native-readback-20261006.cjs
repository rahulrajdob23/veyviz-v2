'use strict';
require('reflect-metadata');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const mongoose = require('mongoose'), { fork } = require('node:child_process');
const r = require('../ai-sync/runtime.cjs'), { ConfigService } = require('@nestjs/config');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const raw = graph => mongoose.mongo.BSON.EJSON.stringify(graph, null, 2, { relaxed: false });
async function snapshot(conn) {
  const graph = {};
  for (const name of (await conn.db.listCollections().toArray()).map(row => row.name).sort()) {
    graph[name] = await conn.db.collection(name).find({}, { promoteValues: false, promoteLongs: false }).sort({ _id: 1 }).toArray();
  }
  return sha(raw(graph));
}
async function main() {
  const parentFile = path.resolve(process.argv[3]);
  assert.equal(path.dirname(parentFile), __dirname);
  const parent = JSON.parse(fs.readFileSync(parentFile));
  assert.match(parent.cloneDB, /^workflow_mr07_replay_[a-f0-9]{32}$/);
  assert(parent.crash.ackHeld && parent.crash.signal === 'SIGKILL' && parent.newIdentityDatabaseDropped && parent.resourcesClosed);
  const receipt = { kind: 'MR07-retained-native-readback', parent: path.basename(parentFile), parentSHA256: sha(fs.readFileSync(parentFile)),
    database: parent.cloneDB, tenantId: parent.tenantId, completed: false, humanUiHeld: true, familyAccepted: false, intakeFrames: 0, crashes: 0, authenticationFlows: 0 };
  let conn, original, owner, app, cold;
  try {
    const freeMiB = Number(require('node:child_process').execFileSync('powershell.exe', ['-NoProfile', '-Command', '[math]::Floor((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory/1024)'], { encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim());
    receipt.hostFreeMiB = freeMiB; assert(freeMiB >= 1536, 'MR07_fresh_1536MiB_admission_required');
    for (const key of Object.keys(process.env)) if (/REDIS|GCS_|GOOGLE_APPLICATION_CREDENTIALS|SMTP_|TWILIO_|AISENSY_|META_WHATSAPP/.test(key)) delete process.env[key];
    const secure = require('dotenv').parse(fs.readFileSync('E:/Quadbridge/Veyviz/Veyviz_mobile_app/veyviz-mobile-app-v1/.env.local.vm'));
    assert(secure.INTERNAL_SERVICE_TOKEN && secure.INTERNAL_SERVICE_TOKEN.length >= 32);
    Object.assign(process.env, { NODE_ENV: 'test', INTERNAL_SERVICE_TOKEN: secure.INTERNAL_SERVICE_TOKEN, INTERNAL_SERVICE_TLS_ENABLED: 'false', ALERTS_SERVICE_TLS_ENABLED: 'false' });
    const uri = 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal';
    conn = await mongoose.createConnection(uri, { dbName: parent.cloneDB, autoCreate: false, autoIndex: false, maxPoolSize: 1 }).asPromise();
    receipt.ownedBeforeSHA = await snapshot(conn); assert.equal(receipt.ownedBeforeSHA, parent.cloneAtExitSHA);
    original = await mongoose.createConnection(uri, { dbName: parent.originalDB, autoCreate: false, autoIndex: false, maxPoolSize: 1 }).asPromise();
    receipt.originalBeforeSHA = await snapshot(original); assert.equal(receipt.originalBeforeSHA, parent.originalBeforeSHA);
    const p = file => r.product('alerts', file + '.js');
    const model = (name, file, exported) => conn.model(name, p(file)[exported]);
    const alerts = model('MR07RetainedAlerts', 'models/alert.model', 'AlertSchema');
    const incidents = model('MR07RetainedIncidents', 'models/alert-incident.model', 'AlertIncidentSchema');
    const types = model('MR07RetainedTypes', 'models/alert-type.model', 'AlertTypeSchema');
    const generic = name => conn.model('MR07Retained' + name, new mongoose.Schema({ id: String }, { strict: false, id: false, versionKey: false }), name);
    const taxonomy = new (p('services/alert-types.service').AlertTypesService)(types);
    owner = new (p('app.service').AppService)(alerts, generic('alerts_camera_copies'), generic('zones'), generic('agents'), taxonomy,
      new (p('services/storage.service').StorageService)(), new (p('notification.service').NotificationService)(new ConfigService({ WHATSAPP_PROVIDER: 'disabled', ALERTS_EMAIL_ENABLED: 'false' })), undefined, undefined, incidents);
    const port = await r.freePort();
    app = await r.tcpOwner([p('domains/alerts/alerts.controller').AlertsDomainController], [{ provide: p('domains/alerts/alerts.service').AlertsDomainService,
      useValue: new (p('domains/alerts/alerts.service').AlertsDomainService)(owner, taxonomy) }], port, new (p('http-rpc-exception.filter').HttpRpcExceptionFilter)());
    const sameIds = { database: parent.cloneDB, tenantId: parent.tenantId, alertsPort: port, registryId: parent.machineFrame.frame.registryId,
      detectionId: parent.crash.detectionId, incidentId: parent.crash.incidentId, eventId: parent.machineFrame.eventId,
      notificationJobId: parent.crash.notificationJobId, intentId: parent.intent.id };
    cold = fork(path.join(__dirname, 'MR07-independent-cold-20261006.cjs'), ['--execute'], { windowsHide: true, execArgv: ['--max-old-space-size=96'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    let output = '', errors = '';
    cold.stdout.on('data', bytes => output += bytes); cold.stderr.on('data', bytes => errors += bytes); cold.send(sameIds);
    const exit = await r.deadline(new Promise((resolve, reject) => { cold.once('error', reject); cold.once('close', (code, signal) => resolve({ code, signal })); }), 'MR07-retained-cold', 25000);
    receipt.independentCold = { ...exit, stdoutSHA256: sha(output), stderrSHA256: sha(errors), stderrBytes: Buffer.byteLength(errors), sameIds };
    for (const line of output.split('\n')) try { const row = JSON.parse(line); if (row.artifact) receipt.independentCold.receipt = path.basename(row.artifact); } catch {}
    assert.equal(exit.code, 0); assert.equal(exit.signal, null);
    receipt.ownedAfterSHA = await snapshot(conn); assert.equal(receipt.ownedAfterSHA, receipt.ownedBeforeSHA);
    receipt.originalAfterSHA = await snapshot(original); assert.equal(receipt.originalAfterSHA, receipt.originalBeforeSHA);
    receipt.nativeApiOwnerRssMiB = Math.ceil(process.memoryUsage().rss / 1048576); assert(receipt.nativeApiOwnerRssMiB <= 256);
    receipt.completed = true;
  } catch (error) { receipt.error = { name: error.name, code: error.code, message: String(error.message).split('\n')[0].slice(0, 250), location: String(error.stack).split('\n').find(line => line.includes(' at ') && line.includes('MR07-'))?.trim() }; process.exitCode = 1; }
  finally {
    if (cold && cold.exitCode === null && cold.signalCode === null) cold.kill('SIGKILL');
    await app?.close();
    for (const client of Object.values(owner || {})) if (client && typeof client.close === 'function' && typeof client.send === 'function') client.close();
    await conn?.close(); await original?.close(); receipt.resourcesClosed = true;
    const file = path.join(__dirname, 'MR07-retained-readback-' + Date.now() + '.json');
    fs.writeFileSync(file, JSON.stringify(receipt, null, 2));
    console.log(JSON.stringify({ artifact: file, completed: receipt.completed, resourcesClosed: true, error: receipt.error }));
  }
}
if (process.argv.includes('--execute')) main().catch(error => { console.log(JSON.stringify({ failed: true, name: error.name })); process.exitCode = 1; });
else console.log(JSON.stringify({ selfCheck: true, runtimeCalls: 0 }));
