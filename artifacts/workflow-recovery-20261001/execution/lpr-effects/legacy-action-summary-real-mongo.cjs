'use strict';
const assert = require('node:assert/strict'), r = require('./runtime.cjs');
const manifestPath = r.path.join(__dirname, 'legacy-action-summary-manifest.json');
async function main() {
  const prepare = process.argv.includes('--prepare'), checks = [], evidence = {}, owners = [];
  let conn, cold, manifest;
  const check = (name, pass, actual) => checks.push({ name, pass: Boolean(pass), actual });
  try {
    if (prepare) {
      assert.equal(r.fs.existsSync(manifestPath), false, 'Preserve existing legacy fixture');
      const { LprWriteController } = r.product('lpr', 'domains/lpr-write.controller');
      assert.equal(LprWriteController.prototype.recordVisitDecision.toString().includes(':action:'), false, 'Prepare requires actual compiled pre-repair controller');
      manifest = { dbName: `workflow_lpr_legacy_${r.randomUUID().replaceAll('-', '')}`, tenantId: `fixture-${r.randomUUID()}`, compiledPreRepair: true };
      conn = await r.connection(manifest.dbName); const models = r.lprModels(conn);
      await models.outbox.createIndexes();
      const owner = r.lprOwner(models); owners.push(owner);
      manifest.visitId = await r.visit(owner, manifest.tenantId, 'legacy-summary');
      manifest.request = r.decision(manifest.tenantId, manifest.visitId, 'authorized_once', `legacy-key-${r.randomUUID()}`, 'legacy-actor');
      const reply = await owner.controller.recordVisitDecision(manifest.request);
      delete manifest.request.internalToken;
      manifest.actionId = reply.actionId;
      cold = await r.connection(manifest.dbName);
      const command = await cold.collection('lpr_outbox_events').findOne({ tenantId: manifest.tenantId, eventType: 'lpr.visit-session.decision.requested' });
      manifest.commandEventId = command.eventId;
      manifest.summaryIds = (await cold.collection('lpr_outbox_events').find({ tenantId: manifest.tenantId, eventType: 'lpr.analytics-summary-fact.v1', 'payload.summary.decision': 'authorized_once' }).toArray()).map(row => row.eventId);
      check('Actual pre-repair controller saves one legacy action and raw-key command/summary', reply.status === 'recorded' && command.idempotencyKey === manifest.request.idempotencyKey && command.payload.principalId === manifest.request.principalId && manifest.summaryIds.length === 1, { actionId: reply.actionId, commandEventId: command.eventId, summaries: manifest.summaryIds.length });
      manifest.sourceHashes = r.hashes();
      r.fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
      evidence.baseline = { commandKey: command.idempotencyKey, principalId: command.payload.principalId, actionId: manifest.actionId, compiledControllerSHA: manifest.sourceHashes['services/lpr/dist/domains/lpr-write.controller.js'] };
    } else {
      manifest = JSON.parse(r.fs.readFileSync(manifestPath, 'utf8'));
      assert.match(manifest.dbName, /^workflow_lpr_legacy_[a-f0-9]{32}$/);
      conn = await r.connection(manifest.dbName); cold = await r.connection(manifest.dbName);
      const models = r.lprModels(conn), owner = r.lprOwner(models); owners.push(owner);
      const query = { tenantId: manifest.tenantId, eventType: 'lpr.analytics-summary-fact.v1', 'payload.summary.decision': 'authorized_once' };
      const before = await cold.collection('lpr_outbox_events').find(query).toArray();
      const request = { ...manifest.request, internalToken: process.env.INTERNAL_SERVICE_TOKEN };
      const repeated = await owner.controller.recordVisitDecision(request);
      const after = await cold.collection('lpr_outbox_events').find(query).toArray();
      check('Cold upgrade replay reuses actual historical action and original Analytics summary', repeated.replayed === true && repeated.actionId === manifest.actionId && after.length === before.length && after.some(row => row.eventId === manifest.summaryIds[0]), { sameAction: repeated.actionId === manifest.actionId, summariesBefore: before.length, summariesAfter: after.length });
      const sourceRows = await cold.collection('lpr_outbox_events').find({ tenantId: manifest.tenantId, eventType: 'lpr.visit-session.decision.requested' }).toArray();
      check('Historical replay does not invent another command causation event', sourceRows.length === 1 && sourceRows[0].eventId === manifest.commandEventId, { sourceEvents: sourceRows.length });
      const second = await owner.controller.recordVisitDecision({ ...request, principalId: 'second-actor' });
      const twice = await cold.collection('lpr_outbox_events').find(query).toArray();
      const session = await cold.collection('lpr_visit_sessions').findOne({ tenantId: manifest.tenantId, id: manifest.visitId });
      check('Another actor sharing historical caller key gets its own action and Analytics fact', second.actionId !== manifest.actionId && session.operatorActions.length === 2 && twice.length === 2 && new Set(twice.map(row => row.payload.causationEventId)).size === 2, { actions: session.operatorActions.length, summaries: twice.length, distinctCausation: new Set(twice.map(row => row.payload.causationEventId)).size });
      await owner.controller.recordVisitDecision({ ...request, principalId: 'second-actor' });
      check('Exact second-actor replay retains both historical and fresh fact identities', await cold.collection('lpr_outbox_events').countDocuments(query) === 2 && (await cold.collection('lpr_visit_sessions').findOne({ tenantId: manifest.tenantId, id: manifest.visitId })).operatorActions.length === 2, { originalSummaryRetained: twice.some(row => row.eventId === manifest.summaryIds[0]) });
      evidence.preparedCompiledControllerSHA = manifest.sourceHashes['services/lpr/dist/domains/lpr-write.controller.js'];
    }
  } catch (error) { evidence.error = r.safeError(error); process.exitCode = 1; }
  finally {
    for (const owner of owners) await owner.authority.alertsClient.close(); if (cold) await cold.close(); if (conn) await conn.close();
    r.receipt(prepare ? 'legacy-action-summary-baseline' : 'legacy-action-summary-real-mongo', { completed: checks.length === (prepare ? 1 : 4) && checks.every(c => c.pass), dbName: manifest?.dbName, checks, evidence, fixturesRetained: true, limitations: ['Actual pre-repair compiled controller creates historical data through legitimate native decision and outbox owners; no fabricated historical record or raw database backfill.', 'Actual cold Mongo/new-controller replay proof only, no deployed rollout or browser/Analytics receiver acceptance.', 'Current source hashes during baseline may reflect frozen repairs in progress; recorded compiled controller SHA identifies the executable pre-repair bytes.'] });
    if (checks.length !== (prepare ? 1 : 4) || checks.some(c => !c.pass)) process.exitCode = 1;
  }
}
main().catch(error => { console.error(r.safeError(error)); process.exitCode = 1; });
