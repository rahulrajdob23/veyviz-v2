'use strict';
// Transparent reply hold around the existing native LPR process, never a mock owner.
const fs = require('node:fs'), path = require('node:path'), net = require('node:net'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../../..'), sha = value => crypto.createHash('sha256').update(value).digest('hex');
const FACTORY = path.join(__dirname, 'C08-20261007-fresh-isolate-lpr-child04.cjs'), CUSTODY = path.join(__dirname, '../permissions/P02-native-graph-inverse-custody20-20261006.cjs');
function admit(freeze) {
  assert.equal(process.env.C01_C02_RUNTIME_LEASE, 'exclusive'); assert.equal(process.env.C01_C02_ROOT_SUPERVISED, 'admitted');
  for (const file of [__filename, FACTORY, CUSTODY]) assert.equal(freeze.pins[path.relative(root, file).replaceAll('\\', '/')], sha(fs.readFileSync(file)), 'C07 reviewed attachment/source binding');
}
async function holdReplies({ targetPort, cleanup, receipt, save }) {
  assert(Number.isInteger(targetPort) && targetPort > 1024 && targetPort < 65536);
  const sockets = new Set(); let armed = false, heldBytes = 0, held = [], failure;
  const record = receipt.c07ReplyHold = { transparentRequestBytes: true, fabricatedReplyBytes: 0, targetHost: '127.0.0.1', targetPort, heldBytes: 0, closed: false };
  const server = net.createServer(client => {
    if (sockets.size >= 8) { failure = Error('C07 bounded native socket count'); client.destroy(); return; }
    const target = net.connect({ host: '127.0.0.1', port: targetPort }); sockets.add(client); sockets.add(target);
    client.on('data', bytes => target.write(bytes));
    target.on('data', bytes => {
      if (!armed) return client.write(bytes);
      heldBytes += bytes.length;
      if (heldBytes > 65536) { failure = Error('C07 bounded native acknowledgement bytes'); client.destroy(); target.destroy(); return; }
      held.push(Buffer.from(bytes)); record.heldBytes = heldBytes; record.heldSHA256 = sha(Buffer.concat(held)); record.actualReplyObservedAt = new Date().toISOString(); save();
    });
    for (const socket of [client, target]) socket.on('error', error => { failure = Error('C07 native TCP transport: ' + error.code); client.destroy(); target.destroy(); }).on('close', () => sockets.delete(socket));
    client.on('end', () => target.end()); target.on('end', () => { if (!armed) client.end(); });
  });
  // The only dropped bytes are the actual unacknowledged native reply from the killed request.
  cleanup.push(async () => { for (const socket of sockets) socket.destroy(); if (server.listening) await new Promise(resolve => server.close(resolve)); held.forEach(bytes => bytes.fill(0)); held = []; record.closed = true; save(); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  record.port = server.address().port; save();
  return { port: record.port, arm() { assert(!armed); armed = true; record.armedAt = new Date().toISOString(); save(); }, observed() { if (failure) throw failure; return heldBytes > 0; }, discardKilledReply() { armed = false; for (const socket of sockets) socket.destroy(); held.forEach(bytes => bytes.fill(0)); held = []; failure = undefined; record.discardedAfterActualOwnerExit = true; save(); } };
}
async function run({ graph, session, c03, c05, receipt, freeze, cleanup, guard, save, prefix }) {
  admit(freeze); assert.equal(c03.completed, true); assert.equal(c05.completed, true); assert.equal(receipt.c06GenuineSessionCustody?.sealedBeforeAdditionalBusiness, true);
  const database = graph.fixture.database, tenantId = graph.fixture.scope.tenantId, visitId = c03.visitId;
  assert.match(database, /^workflow_d21_[a-f0-9]{32}$/); assert.equal(c03.tenantId, tenantId); assert.equal(c05.tenantId, tenantId); assert.equal(graph.human.signedRole, 'admin');
  const { BSON } = require('mongodb'), raw = value => BSON.EJSON.stringify(value, { relaxed: false }), before = { mongo: {}, forensics: {} };
  await graph.lpr.app.close(); // Its actual poller closes; a Gateway or graceful shutdown alone is not the crash proof.
  const collections = await graph.connection.db.listCollections().toArray(); assert(collections.length <= 128);
  for (const { name } of collections.sort((a, b) => a.name.localeCompare(b.name))) { const rows = await graph.connection.db.collection(name).find({}).sort({ _id: 1 }).toArray(); assert(rows.length <= 512); before.mongo[name] = rows; }
  const tables = (await graph.forensics.db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND left(table_name,10)=$1 ORDER BY table_name", ['forensics_'])).rows; assert(tables.length <= 32);
  for (const { table_name: name } of tables) { assert.match(name, /^forensics_[a-z_]+$/); const rows = (await graph.forensics.db.query('SELECT * FROM ' + name + ' ORDER BY to_jsonb(' + name + ')::text')).rows; assert(rows.length <= 512); before.forensics[name] = rows; }
  const Redis = require('ioredis'), redis = new Redis(graph.http.authRedisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 }), originalAuth = {};
  try { await redis.connect(); const keys = (await redis.keys('auth:session:v1:*')).sort(); assert.equal(keys.length, 3); for (const key of keys) originalAuth[key] = await redis.get(key); } finally { await redis.quit(); }
  const privatePrefix = path.resolve(prefix) + '-c07-effects', lease = { pins: freeze.pins, currentCheckpoint: null, runtimeDescriptor: { prefix: privatePrefix }, graphInverseCustody: { path: path.join('C:/secure', 'veyviz-' + path.basename(privatePrefix) + '-graph-inverse-20261006.dpapi'), currentUserDPAPI: true } };
  const custody = require(CUSTODY), sealed = custody.seal({ lease, before, originalAuth, originalSource: { originalsBefore: receipt.originalsBefore, database, tenantId, visitId, actor: graph.human.sub, sourceClockUnmodified: true } });
  const out = receipt.c07 = { completed: false, familyAccepted: false, scope: { database, tenantId, visitId }, privateEffectsBeforeProducer: sealed, effectsRetainedForIndependentCold: true, rootQualifiedCleanupRequired: true, nativeClockOrClaimMutation: false, externalSends: 0, chronology: [] }; save();
  const note = 'C07-' + crypto.randomUUID(), key = 'C07-' + crypto.randomUUID(), body = { decision: 'escalated', approvalNote: note }, route = 'web-api/lpr/visit-sessions/' + encodeURIComponent(visitId) + '/decision';
  out.producer = { method: 'POST', route, body, idempotencyKey: key, sameAuthenticatedSubject: graph.human.sub, declaredBeforeWrite: true }; save();
  const frozenReports = {};
  for (const report of [c03.report, c05.report]) { const row = await graph.connection.db.collection('reportRuns').findOne({ tenantId, reportRunId: report.id }); assert(row); assert.equal(row.artifact.sha256, report.pdfSHA); frozenReports[report.id] = { nativeSHA256: sha(raw(row)), pdfSHA256: report.pdfSHA }; }
  const hold = await holdReplies({ targetPort: graph.alerts.port, cleanup, receipt, save }), factory = require(FACTORY);
  const first = await factory.start({ database, port: graph.lpr.port, alertsPort: hold.port, cleanup, guard, receipt, save }); hold.arm();
  let pendingDone = false;
  const pending = session.context.request.fetch(new URL(route, graph.http.webUrl).href, { method: 'POST', data: body, headers: { 'idempotency-key': key }, timeout: 15000, maxRedirects: 0 }).then(async response => { pendingDone = true; out.interruptedRequest = { status: response.status(), responseSHA256: sha(await response.body()) }; save(); }).catch(error => { pendingDone = true; out.interruptedRequest = { transportError: error.name }; save(); });
  const visits = graph.connection.db.collection('lpr_visit_sessions'), query = { tenantId, $or: [{ id: visitId }, { sourceEventId: visitId }] };
  let action, alert;
  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    guard.assert(); assert(!pendingDone, 'C07 real native acknowledgement must remain unconsumed before crash');
    const row = await visits.findOne(query); action = row?.operatorActions?.find(value => value.principalId === graph.human.sub && value.idempotencyKey === key && value.approvalNote === note);
    if (action?.notificationIntent?.status === 'processing' && action.notificationIntent.claimId && Number.isFinite(action.notificationIntent.claimedAt)) {
      alert = await graph.connection.db.collection('alerts').findOne({ tenantId, id: action.notificationIntent.alertId, 'payload.lpr.actionId': action.id });
      const nativeOutbox = alert && await graph.connection.db.collection('alerts_outbox_events').findOne({ tenantId, aggregateId: alert.id, eventType: 'alerts.alert.created.v1' });
      if (alert && nativeOutbox && hold.observed()) break;
    }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert(alert && action?.notificationIntent?.status === 'processing' && hold.observed(), 'C07 actual durable Alert plus processing claim plus held native reply required');
  assert(Date.now() - action.notificationIntent.claimedAt < 4500, 'C07 abrupt owner crash precedes actual 5s native RPC timeout');
  out.crashBoundary = { observedAt: new Date().toISOString(), actionId: action.id, claimId: action.notificationIntent.claimId, claimedAt: action.notificationIntent.claimedAt, status: action.notificationIntent.status, nativeActionSHA256: sha(raw(action)), alertId: alert.id, nativeAlertSHA256: sha(raw(alert)), heldReplyBytes: receipt.c07ReplyHold.heldBytes, ownerPID: first.pid }; save();
  await first.crash(); hold.discardKilledReply();
  // The crashed controller had not enqueued its command; replay the SAME actual principal/key/body after restart.
  const replacement = await factory.start({ database, port: graph.lpr.port, alertsPort: hold.port, cleanup, guard, receipt, save });
  graph.c08ReplacementLpr=replacement;out.restart = { oldPID: first.pid, newPID: replacement.pid, sameDatabase: database, samePort: graph.lpr.port, actualOldOwnerAbruptExit: true }; assert.notEqual(first.pid, replacement.pid); save();
  const replay = await session.context.request.fetch(new URL(route, graph.http.webUrl).href, { method: 'POST', data: body, headers: { 'idempotency-key': key }, timeout: 15000, maxRedirects: 0 }), replayBytes = await replay.body(), replayBody = JSON.parse(replayBytes), data = replayBody.data ?? replayBody;
  out.replay = { status: replay.status(), sha256: sha(replayBytes), actionId: data.actionId, replayed: data.replayed, sameKeyAndBody: true }; save(); assert.equal(replay.status(), 201); assert.equal(data.actionId, action.id); assert.equal(data.replayed, true);
  const recoveryDeadline = Date.now() + 75000; let recovered;
  while (Date.now() < recoveryDeadline) { guard.assert(); const row = await visits.findOne(query); recovered = row?.operatorActions?.find(value => value.id === action.id); if (recovered?.notificationIntent?.status === 'emitted') break; await new Promise(resolve => setTimeout(resolve, 250)); }
  assert.equal(recovered?.notificationIntent?.status, 'emitted'); assert(recovered.notificationIntent.emittedAt - action.notificationIntent.claimedAt >= 30000, 'C07 natural source-enforced stale-claim interval'); assert.notEqual(recovered.notificationIntent.claimId, action.notificationIntent.claimId);
  const independentVisit = await visits.findOne(query), actions = independentVisit.operatorActions.filter(value => value.principalId === graph.human.sub && value.idempotencyKey === key), alerts = await graph.connection.db.collection('alerts').find({ tenantId, 'payload.lpr.actionId': action.id }).toArray();
  const alertOutbox = await graph.connection.db.collection('alerts_outbox_events').find({ tenantId, aggregateId: alert.id, eventType: 'alerts.alert.created.v1' }).toArray(), commandOutbox = await graph.connection.db.collection('lpr_outbox_events').find({ tenantId, aggregateId: visitId, eventType: 'lpr.visit-session.decision.requested', idempotencyKey: 'lpr.visit_sessions.decision:action:' + action.id }).toArray();
  for (const rows of [actions, alerts, alertOutbox, commandOutbox]) assert.equal(rows.length, 1, 'C07 exact one native action/Alert/each durable outbox');
  out.independentNativeRows = { actionId: action.id, actionSHA256: sha(raw(actions[0])), alertId: alert.id, alertSHA256: sha(raw(alerts[0])), alertOutbox: { id: String(alertOutbox[0]._id), sha256: sha(raw(alertOutbox[0])) }, commandOutbox: { eventId: commandOutbox[0].eventId, sha256: sha(raw(commandOutbox[0])) }, emittedAt: recovered.notificationIntent.emittedAt, newClaimId: recovered.notificationIntent.claimId }; save();
  const scopeRequest = { principalType: 'user', principalIds: [graph.human.sub], permissionId: 'analytics.lnpr.read', sourceIp: '127.0.0.1' }, scope = await graph.iam.rpc('iam.allowed_cameras.resolve', scopeRequest, tenantId, graph.human.sub); assert(Array.isArray(scope.data)); assert(scope.data.includes(graph.fixture.camera.id));
  const summaryRoute = 'web-api/lpr/visit-summary?cameraId=' + encodeURIComponent(graph.fixture.camera.id), summary = await session.context.request.get(new URL(summaryRoute, graph.http.webUrl).href), summaryBytes = await summary.body(); assert.equal(summary.status(), 200);
  const projection = await graph.connection.db.collection('lpr_read_model_projections').findOne({ tenantId, projectionKey: 'lpr.visit-summary' }), summaryBody = JSON.parse(summaryBytes);
  const expectedCursor = [tenantId, 'agent=*', 'camera=' + graph.fixture.camera.id, 'allowed=' + scope.data.join(','), 'from=*', 'to=*'].join('|');
  assert(projection); assert.equal(projection.sourceCursor, expectedCursor); assert.deepEqual(projection.payload, summaryBody.data ?? summaryBody);
  out.nativeProjection = { request: summaryRoute, nativeIAMRequest: scopeRequest, actualAllowedCameraIds: scope.data, sourceCursor: projection.sourceCursor, rowSHA256: sha(raw(projection)), summarySHA256: sha(summaryBytes), exactNativePayload: true }; save();
  for (const [id, expected] of Object.entries(frozenReports)) { const row = await graph.connection.db.collection('reportRuns').findOne({ tenantId, reportRunId: id }); assert.equal(sha(raw(row)), expected.nativeSHA256); const pdf = await session.context.request.get(new URL('web-api/reports/' + encodeURIComponent(id) + '/artifact', graph.http.webUrl).href); assert.equal(pdf.status(), 200); assert.equal(sha(await pdf.body()), expected.pdfSHA256); }
  const jobs = await graph.alerts.deliveryJobs.find({ tenantId }).lean(); assert(jobs.every(row => row.dryRun === true), 'C07 native notification jobs must remain sandbox/no external sends');
  await pending; out.frozenReportsExact = frozenReports; out.completed = true; save(); return out;
}
function selfCheck() {
  const source = fs.readFileSync(__filename, 'utf8'), authority = fs.readFileSync(path.join(root, 'services/lpr/src/domains/lpr-authority.service.ts'), 'utf8'), controller = fs.readFileSync(path.join(root, 'services/lpr/src/domains/lpr-write.controller.ts'), 'utf8');
  assert(source.indexOf('custody.seal({ lease, before') < source.indexOf('const pending = session.context.request.fetch')); assert(source.indexOf('out.crashBoundary =') < source.indexOf('await first.crash()')); assert(source.includes("headers: { 'idempotency-key': key }"));
  assert(authority.includes(".pipe(timeout(5000), defaultIfEmpty(undefined))")); assert(authority.includes('now - 30_000')); assert(controller.includes('`${command.command}:action:${applied.actionId}`')); assert(source.includes('assert.equal(rows.length, 1'));
  return { sourceOnly: true, native5sAnd30sContractsBound: true, privateInverseBeforeProducer: true, samePrincipalKeyReplay: true, fabricatedReplyBytes: 0, owners: 0, crashes: 0, acceptance: false };
}
module.exports = { run, holdReplies, selfCheck };
if (require.main === module) { assert.equal(process.argv[2], '--self-check'); console.log(JSON.stringify(selfCheck())); }
