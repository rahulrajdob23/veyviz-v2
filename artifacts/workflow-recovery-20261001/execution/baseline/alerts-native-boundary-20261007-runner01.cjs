'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const crypto = require('node:crypto'), Module = require('node:module'), os = require('node:os');
const http = require('node:http'), net = require('node:net');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = pin => { const bytes = fs.readFileSync(pin.path); assert.equal(sha(bytes), pin.sha256, 'pinned file changed'); return JSON.parse(bytes); };
const pause = () => new Promise(done => setTimeout(done, 25));
async function until(check, label) { for (let n = 0; n < 200; n++) { const value = await check(); if (value) return value; await pause(); } throw Error(label); }
async function whole(connection, mongoose) { const graph = {}; for (const name of (await connection.db.listCollections().toArray()).map(x => x.name).sort()) graph[name] = await connection.db.collection(name).find({}, { promoteValues: false, promoteLongs: false }).sort({ _id: 1 }).toArray(); return sha(mongoose.mongo.BSON.EJSON.stringify(graph, null, 2, { relaxed: false })); }
async function physicallyClosed(port) { await new Promise((done, fail) => { const socket = net.createConnection({ host: '127.0.0.1', port }); socket.once('connect', () => { socket.destroy(); fail(Error('owned listener remains open')); }); socket.once('error', error => error.code === 'ECONNREFUSED' ? done() : fail(Error('closure inconclusive'))); socket.setTimeout(2000, () => { socket.destroy(); fail(Error('closure timeout')); }); }); }
function owned(name, connection, protectedNames) { assert.match(name, /^alerts_native_boundary_[a-f0-9]{32}$/); assert(!protectedNames.includes(name)); assert.equal(connection.name, name); }
function bind(request, receipt) {
  const extraction = read(request.extraction), inventory = read(request.inventory), binding = read(request.binding), qualification = read(request.qualification);
  assert.equal(extraction.imageRef, request.imageRef); assert(extraction.completed && extraction.containerStarts === 0 && extraction.cleanup.length === 1 && extraction.cleanup[0].neverStarted && extraction.cleanup[0].removedWithoutForce);
  assert.equal(qualification.imageRef, request.imageRef); assert(qualification.extractionClosed);
  for (const pin of [binding.nativeOrigin, binding.nativeSigning, binding.nativeSecurity, binding.nativeSbom, binding.nativeProvenance, binding.terminalEvidence, ...binding.sourcePins]) readBytes(pin);
  const sbom = read(binding.nativeSbom); for (const dependency of request.dependencyPackages) { const metadata = read(dependency); assert.equal(metadata.version, dependency.version); assert.deepEqual([...new Set(sbom.components.filter(x => x.name === dependency.name).map(x => x.version))], [dependency.version], 'direct dependency version differs from native SBOM'); }
  receipt.directDependencyVersionsMatched = request.dependencyPackages.length;
  const before = read(binding.beforeInventory); for (const row of before.files.flat(Infinity)) readBytes({ path: path.join(binding.comparisonRoots.find(x => x.key === row.key).path, row.path), sha256: row.sha256 });
  const mapping = new Map();
  for (const row of inventory.physicalCandidateFiles.flat(Infinity).filter(x => x.path.endsWith('.js'))) {
    const physical = path.resolve(binding.comparisonRoots.find(x => x.key === row.key).path, row.path), candidate = path.resolve(request.extractedRoot, row.key, row.path);
    assert(!require.cache[physical], 'bind before native import'); readBytes({ path: candidate, sha256: row.sha256 }); mapping.set(physical, { candidate, sha256: row.sha256, key: row.key });
  }
  assert.equal(mapping.size, 144);
  for (const pair of qualification.packageBindings) { readBytes(pair.candidate); readBytes(pair.primary); assert.deepEqual(JSON.parse(fs.readFileSync(pair.candidate.path)), JSON.parse(fs.readFileSync(pair.primary.path))); }
  const extension = Module._extensions['.js'];
  Module._extensions['.js'] = (owner, filename) => {
    const selected = mapping.get(filename);
    if (!selected) { assert(!binding.comparisonRoots.some(x => filename.startsWith(path.resolve(x.path) + path.sep)), 'unqualified first-party executable'); return extension(owner, filename); }
    const bytes = readBytes({ path: selected.candidate, sha256: selected.sha256 }); receipt.actualExecutedHashes.push({ physicalFilename: filename, candidateFilename: selected.candidate, actualExecutedSHA256: selected.sha256 }); owner._compile(bytes.toString('utf8'), filename);
  };
  receipt.nativeModuleMap = [...mapping].map(([physicalFilename, x]) => ({ physicalFilename, candidateFilename: x.candidate, sha256: x.sha256 }));
  return { binding, before, mapping, restore: () => { Module._extensions['.js'] = extension; for (const filename of mapping.keys()) delete require.cache[filename]; } };
}
function readBytes(pin) { const bytes = fs.readFileSync(pin.path); assert.equal(sha(bytes), pin.sha256, 'pinned file changed'); return bytes; }
async function boundary(request, classes, scenario, firstStatus, ambiguous, smtp) {
  const { mongoose, ConfigService, NotificationService, DeliveryOutboxService, DeliveryJobEntity, DeliveryJobSchema, DeliveryAttemptEntity, DeliveryAttemptSchema } = classes;
  const evidence = { scenario, passed: false, cleanup: {}, physicalRequests: 0 }, sockets = new Set();
  const server = smtp ? net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.write('220 localhost fixture\r\n'); let buffer = '', dataMode = false;
    socket.on('data', chunk => { buffer += chunk.toString(); if (dataMode) { if (buffer.includes('\r\n.\r\n')) { evidence.physicalRequests++; socket.destroy(); } return; }
      let index; while ((index = buffer.indexOf('\r\n')) >= 0) { const line = buffer.slice(0, index); buffer = buffer.slice(index + 2);
        if (line.startsWith('EHLO')) socket.write('250-localhost\r\n250 AUTH PLAIN\r\n'); else if (line.startsWith('AUTH PLAIN')) socket.write('235 authenticated\r\n'); else if (line === 'DATA') { dataMode = true; socket.write('354 continue\r\n'); break; } else socket.write('250 accepted\r\n'); }
    });
  }) : http.createServer((incoming, response) => { incoming.resume(); incoming.on('end', () => { evidence.physicalRequests++; if (evidence.physicalRequests === 1) { if (firstStatus === 0) return incoming.socket.destroy(); response.statusCode = firstStatus; response.setHeader('content-type', 'application/json'); response.end(scenario === 'missing receipt' ? '{}' : '{'); return; } response.setHeader('content-type', 'application/json'); response.end(JSON.stringify({ id: 'local-accepted-message' })); }); });
  if (!smtp) server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  const database = 'alerts_native_boundary_' + crypto.randomUUID().replaceAll('-', ''), tenantId = 'fixture-' + crypto.randomUUID();
  let connection, outbox, notification, port, failure;
  evidence.ownedDatabase = database;
  try {
    await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); }); port = server.address().port; evidence.loopbackPort = port;
    connection = mongoose.createConnection(request.mongoUri, { dbName: database, maxPoolSize: 2, serverSelectionTimeoutMS: 5000 }); await connection.asPromise(); owned(database, connection, request.protectedOriginalDatabases);
    assert(!(await connection.db.admin().listDatabases()).databases.some(x => x.name === database), 'random owned database must be new');
    const jobs = connection.model(DeliveryJobEntity.name, DeliveryJobSchema), attempts = connection.model(DeliveryAttemptEntity.name, DeliveryAttemptSchema); await Promise.all([jobs.init(), attempts.init()]);
    outbox = new DeliveryOutboxService(jobs, attempts);
    const config = new ConfigService(smtp ? { ALERTS_TWILIO_ENABLED: 'false', ALERTS_WHATSAPP_PROVIDER: 'disabled', ALERTS_EMAIL_ENABLED: 'true', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(port), SMTP_SECURE: 'false', SMTP_USER: 'local-fixture', SMTP_PASS: 'local-fixture', SMTP_FROM: 'fixture@example.test' } : { ALERTS_TWILIO_ENABLED: 'false', ALERTS_WHATSAPP_PROVIDER: 'aisensy', ALERTS_EMAIL_ENABLED: 'false', AISENSY_DRY_RUN: 'false', AISENSY_API_CAMPAIGN_KEY: 'local-synthetic-key', AISENSY_API_BASE_URL: `http://127.0.0.1:${port}`, AISENSY_REQUEST_TIMEOUT_MS: '1000' });
    notification = new NotificationService(config); const adapter = smtp ? notification.createEmailAdapter() : notification.createAisensyWhatsappAdapter();
    const input = { tenantId, sourceDomain: 'alerts', sourceId: crypto.randomUUID(), recipient: smtp ? 'sink@example.test' : '+10000000000', channel: smtp ? 'email' : 'whatsapp', provider: smtp ? 'smtp' : 'aisensy', idempotencyKey: crypto.randomUUID(), payload: smtp ? { to: 'sink@example.test', subject: 'Synthetic local fixture', text: 'Synthetic only' } : { destination: '10000000000', campaignName: 'local-fixture', attributes: {}, templateParams: [] } };
    if (smtp) await outbox.enqueueAndSend(input, adapter); else await Promise.all([outbox.enqueueAndSend(input, adapter), outbox.enqueueAndSend(input, adapter)]);
    const first = await until(async () => { const row = await jobs.findOne({ tenantId }).lean(); return row && row.status !== 'queued' && row.status !== 'sending' ? row : null; }, 'first native attempt did not settle');
    await until(() => !outbox.draining && !outbox.drainRequested, 'native drain did not settle');
    await outbox.processDueJobs(new Date(new Date(first.retryAfter ?? Date.now()).getTime() + 60000));
    const row = await jobs.findOne({ tenantId }).lean();
    Object.assign(evidence, { jobs: await jobs.countDocuments({ tenantId }), attempts: await attempts.countDocuments({ tenantId }), firstStatus: first.status, firstAcceptance: first.providerAcceptanceState, finalStatus: row?.status, finalAcceptance: row?.providerAcceptanceState });
    assert.equal(evidence.jobs, 1); assert.equal(evidence.attempts, ambiguous ? 1 : 2); assert.equal(evidence.physicalRequests, ambiguous ? 1 : 2); assert.equal(row?.providerAcceptanceState, ambiguous ? 'indeterminate' : 'accepted'); assert.equal((await outbox.listForTenant({ tenantId }))[0].state, ambiguous ? 'unknown' : 'submitted');
    if (ambiguous) { assert.equal((await attempts.findOne({ tenantId }).lean())?.providerAcceptanceState, 'indeterminate'); await outbox.retryForTenant({ tenantId }); await assert.rejects(outbox.resendForTenant({ tenantId, deliveryJobId: String(row._id) }, adapter)); await outbox.processDueJobs(new Date(Date.now() + 120000)); assert.equal(evidence.physicalRequests, 1); assert.equal(await attempts.countDocuments({ tenantId }), 1); }
    evidence.passed = true;
  } catch (error) { failure = error; evidence.error = { name: error.name, code: error.code, stage: 'native-boundary', assertion: error instanceof assert.AssertionError ? { operator: error.operator, actual: error.actual, expected: error.expected } : undefined }; }
  finally {
    const cleanup = async (name, action) => { try { await action(); evidence.cleanup[name] = true; } catch (error) { failure ??= error; evidence.cleanup[name] = false; } };
    await cleanup('outboxStopped', () => outbox?.onModuleDestroy());
    await cleanup('smtpTransportClosed', () => notification?.mailer?.close());
    await cleanup('serverClosed', async () => { for (const socket of sockets) socket.destroy(); server.closeAllConnections?.(); if (server.listening) await new Promise((done, fail) => server.close(error => error ? fail(error) : done())); assert.equal(server.listening, false); await until(() => sockets.size === 0, 'owned sockets closure'); });
    if (port) await cleanup('listenerPhysicallyClosed', () => physicallyClosed(port));
    await cleanup('outboxDrained', async () => { if (outbox) await until(() => !outbox.draining && !outbox.drainRequested, 'outbox closure'); });
    await cleanup('ownedDatabaseDropped', async () => { if (!connection?.db) { assert(!connection, 'owned connection incomplete'); return; } assert.equal(evidence.cleanup.outboxDrained, true); owned(database, connection, request.protectedOriginalDatabases); await connection.dropDatabase(); assert(!(await connection.db.admin().listDatabases()).databases.some(x => x.name === database)); });
    await cleanup('mongoConnectionClosed', async () => { if (connection) { await connection.close(); assert.equal(connection.readyState, 0); } });
    evidence.closedSocketCount = sockets.size; evidence.passed &&= !failure;
  }
  return evidence;
}
async function run(request) {
  assert.equal(request.rootReviewed, true); assert.equal(process.env.ALERTS_NATIVE_BOUNDARY_LEASE, 'exclusive'); assert(request.minimumHostMiB >= 1536); assert(os.freemem() / 1048576 >= request.minimumHostMiB, 'root memory admission');
  assert.equal(request.mongoUri, 'mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal'); assert.equal(request.protectedOriginalDatabases.length, 3); assert.equal(new Set(request.protectedOriginalDatabases).size, 3); assert(!fs.existsSync(request.outputPath), 'new receipt required');
  for (const pin of request.pins) readBytes(pin);
  const receipt = { kind: 'alerts-exact-native-real-boundary-component', imageRef: request.imageRef, completed: false, actualExecutedHashes: [], cases: [], originals: [], mocked: false, externalSends: 0, nativeJavaScriptTransformed: false, thirdPartyNativeBytesQualified: false, wholeImageRuntimeProven: false, stagingRuntimeProven: false, N09DeliveryAdmitted: false, deployments: 0 };
  const admitted = bind(request, receipt), originals = [], inheritedEnvironment = { ...process.env }; let failure;
  for (const key of Object.keys(process.env)) if (!/^(?:PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|NODE_PATH)$/i.test(key)) delete process.env[key];
  receipt.environmentIsolatedToOsPathsAndSyntheticConfiguration = true;
  const load = Module.createRequire(path.join(admitted.binding.comparisonRoots.find(x => x.key === 'alerts').path, 'notification.service.js'));
  let mongoose;
  try {
    load('reflect-metadata'); mongoose = load('mongoose');
    const base = admitted.binding.comparisonRoots.find(x => x.key === 'alerts').path;
    const classes = { mongoose, ...load('@nestjs/config'), ...load(path.join(base, 'notification.service.js')), ...load(path.join(base, 'services/delivery-outbox.service.js')), ...load(path.join(base, 'models/delivery-job.model.js')), ...load(path.join(base, 'models/delivery-attempt.model.js')) };
    assert(os.freemem() / 1048576 >= request.minimumHostMiB, 'post-import memory admission');
    for (const name of request.protectedOriginalDatabases) { const connection = mongoose.createConnection(request.mongoUri, { dbName: name, autoCreate: false, autoIndex: false, maxPoolSize: 1, serverSelectionTimeoutMS: 5000 }); const original = { name, connection, before: null }; originals.push(original); await connection.asPromise(); original.before = await whole(connection, mongoose); }
    const originalNames = (await originals[0].connection.db.admin().listDatabases()).databases.map(x => x.name); assert(request.protectedOriginalDatabases.every(name => originalNames.includes(name)), 'protected stores must exist');
    for (const [scenario, status, ambiguous] of [['lost response', 0, true], ['malformed success', 200, true], ['missing receipt', 200, true], ['rate limit', 429, false], ['provider unavailable', 503, false], ['SMTP lost final acknowledgment', 0, true]]) { const evidence = await boundary(request, classes, scenario, status, ambiguous, scenario.startsWith('SMTP')); receipt.cases.push(evidence); assert(evidence.passed, 'boundary or cleanup failed'); }
    for (const filename of ['notification.service.js', 'services/delivery-outbox.service.js', 'models/delivery-job.model.js', 'models/delivery-attempt.model.js']) assert(receipt.actualExecutedHashes.some(x => x.candidateFilename === path.resolve(request.extractedRoot, 'alerts', filename)), 'required native module not executed');
    assert(receipt.actualExecutedHashes.some(x => x.candidateFilename === path.resolve(request.extractedRoot, 'shared/domain/delivery-outbox.js')), 'native shared helper not executed');
    receipt.completed = true;
  } catch (error) { failure = error; receipt.error = { name: error.name, code: error.code, stage: 'candidate-admission-or-boundary' }; }
  finally {
    for (const original of originals) { const row = { database: original.name, before: original.before }; try { row.after = await whole(original.connection, mongoose); row.unchanged = row.before === row.after; assert(row.unchanged, 'protected Mongo store changed'); } catch (error) { failure ??= error; row.unchanged = false; } finally { try { await original.connection.close(); row.connectionClosed = original.connection.readyState === 0; assert(row.connectionClosed); } catch (error) { failure ??= error; row.connectionClosed = false; } receipt.originals.push(row); } }
    admitted.restore(); receipt.aliasRemoved = true;
    for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, inheritedEnvironment); receipt.inheritedEnvironmentRestored = true;
    try { for (const row of admitted.before.files.flat(Infinity)) readBytes({ path: path.join(admitted.binding.comparisonRoots.find(x => x.key === row.key).path, row.path), sha256: row.sha256 }); receipt.originalDistExact = true; } catch (error) { failure ??= error; receipt.originalDistExact = false; }
    receipt.completed &&= !failure; receipt.maxRSSKiB = process.resourceUsage().maxRSS; fs.writeFileSync(request.outputPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  }
  assert(receipt.completed, 'native Alerts boundary or cleanup incomplete'); return { completed: true, receiptPath: request.outputPath, sha256: sha(fs.readFileSync(request.outputPath)), cases: receipt.cases.length };
}
if (require.main === module) run(read({ path: process.argv[2], sha256: process.argv[3] })).then(result => console.log(JSON.stringify(result))).catch(() => { console.error('native_alerts_boundary_or_custody_failed'); process.exitCode = 1; });
module.exports = { run, owned, bind, boundary };
