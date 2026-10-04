'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createConnection } = require('mongoose');
const { EJSON } = require('bson');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../../..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const hash = value => createHash('sha256').update(value).digest('hex');
const prefix = path.join(__dirname, 'D19-current-custody-');
const racePath = 'artifacts/workflow-recovery-20261001/execution/drawing/workflow_d19_aa8320ce0dd241ffadd02e0b872c1fb3.json';
const recoveryPath = 'artifacts/workflow-recovery-20261001/execution/drawing/workflow_d19_recovery_c423eed698b44caca272fbeb516aee6e.json';
const race = JSON.parse(read(racePath)), recovery = JSON.parse(read(recoveryPath));
const plain = value => JSON.parse(JSON.stringify(value));
const canonical = value => JSON.stringify(value, function (key, v) {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v;
});
const report = { capturedAt: new Date().toISOString(), status: 'pending', matrix: { id: 'D19', literal: 'Taxonomy disable races publication; concurrent publish requests same revision', oracle: 'Reference validation and publication remain consistent; safe conflict or defined winner; no orphan references or duplicate revisions/effects.' }, receipts: [racePath, recoveryPath].map(p => ({ path: p, sha256: hash(read(p)) })), sourceCustody: [], checks: [], limits: ['Read-only existing local databases; no replay, service startup, mutation, compile, deployment or external send.', 'Original native Gateway and owner race/recovery execution is retained; this audit validates its payload custody and current source applicability.', 'No HTTP/IAM/browser, external worker application, inference, notification or Operations Ledger effect claim.'] };
function check(name, action) { action(); report.checks.push({ name, passed: true }); }
function members(source) {
  const ast = ts.createSourceFile('audit.ts', source, ts.ScriptTarget.Latest, true);
  return new Map(ast.statements.filter(ts.isClassDeclaration).flatMap(c => c.members).filter(m => m.name).map(m => [m.name.getText(ast), m.getText(ast)]));
}
function applyDiff(before, diff) {
  const original = before.split('\n'), lines = diff.split('\n');
  const output = []; let cursor = 0;
  for (let i = 0; i < lines.length; i++) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]);
    if (!match) continue;
    const start = Number(match[1]) - 1;
    output.push(...original.slice(cursor, start)); cursor = start;
    while (i + 1 < lines.length && !lines[i + 1].startsWith('@@')) {
      const line = lines[++i];
      if (!line || line.startsWith('\\')) continue;
      if (line[0] === ' ' || line[0] === '-') { assert.equal(original[cursor++], line.slice(1), 'exact patch context'); }
      if (line[0] === ' ' || line[0] === '+') output.push(line.slice(1));
    }
  }
  output.push(...original.slice(cursor)); return output.join('\n');
}
async function cold(dbName) {
  const connection = await createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 15000, autoCreate: false, autoIndex: false }).asPromise();
  try {
    const names = (await connection.db.listCollections({}, { nameOnly: true }).toArray()).map(r => r.name).sort();
    assert(names.length, 'retained database must exist');
    const native = Object.fromEntries(await Promise.all(names.map(async name => [name, await connection.db.collection(name).find({}).sort({ _id: 1 }).maxTimeMS(10000).toArray()])));
    const custodyPath = prefix + dbName + '.ejson';
    fs.writeFileSync(custodyPath, EJSON.stringify(native, null, 2, { relaxed: false }) + '\n');
    (report.nativeCustody ??= []).push({ database: dbName, path: path.basename(custodyPath), sha256: hash(fs.readFileSync(custodyPath)), format: 'Canonical Extended JSON retaining native BSON types' });
    return plain(native);
  } finally { await connection.close(); }
}
async function main() {
  check('original native receipts passed six race and eleven recovery checks', () => {
    for (const [r, n] of [[race, 6], [recovery, 11]]) { assert.equal(r.status, 'passed'); assert.equal(r.checks.length, n); assert(r.checks.every(c => c.passed)); }
  });
  const domainPath = 'services/topology/src/domains/topology/topology.service.ts';
  const domainCurrent = read(domainPath);
  const domainBefore = domainCurrent.replace('  allowedCameraIds?: string[];\n', '').replace('payload.siteId, payload.allowedCameraIds)', 'payload.siteId)');
  assert.equal(hash(domainBefore), race.sourceHashes[domainPath]); assert.equal(hash(domainBefore), recovery.sourceHashes[domainPath]);
  fs.writeFileSync(prefix + 'topology.service.receipt.ts', domainBefore);
  const changes = [...members(domainCurrent)].filter(([name, body]) => members(domainBefore).get(name) !== body).map(([name]) => name);
  assert.deepEqual(changes, ['operatorFactConfiguration']);
  report.sourceCustody.push({ path: domainPath, receiptSha256: hash(domainBefore), currentSha256: hash(domainCurrent), receiptBytes: path.basename(prefix + 'topology.service.receipt.ts'), reconstruction: 'Inverse only later allowedCameraIds declaration/ownerSnapshot argument; exact receipt SHA256 validated.', changedMethods: changes, D19Applicability: 'Only operator fact read changed; all calibration/taxonomy methods byte-identical.' });
  const d = 'artifacts/workflow-recovery-20261001/execution/drawing/';
  for (const [file, folder, diff, expected] of [
    ['camera-calibration.model.ts', 'models', 'D13-camera-calibration.model.ts.diff', ['legacyAlertRuleIds']],
    ['ai-rule-criteria.service.ts', 'services', 'D13-criteria-ai-rule-criteria.service.ts.diff', ['activateRevision']],
    ['camera-calibrations.service.ts', 'services', 'D13-camera-calibrations.service.ts.diff', ['saveDraftInTransaction', 'publishDraft', 'assertDrawingAlertTypesUsable']],
  ]) {
    const p = `services/topology/src/${folder}/${file}`, custody = `${d}D13-root-source-before/services__topology__src__${folder}__${file}`;
    const before = read(custody), current = read(p);
    assert.equal(hash(before), race.sourceHashes[p]); assert.equal(hash(before), recovery.sourceHashes[p]);
    assert.equal(applyDiff(before, read(d + diff)), current, 'retained patch accounts for entire current source delta');
    const oldMembers = members(before), newMembers = members(current);
    const changed = [...newMembers].filter(([name, body]) => oldMembers.get(name) !== body).map(([name]) => name);
    assert.deepEqual(changed, expected);
    if (file === 'camera-calibrations.service.ts') {
      const branch = value => value.slice(value.indexOf('    if (draft.drawingRuleSet) {'), value.indexOf('    for (const geometry'));
      assert.equal(branch(newMembers.get('assertDrawingAlertTypesUsable')), branch(oldMembers.get('assertDrawingAlertTypesUsable')));
    }
    report.sourceCustody.push({ path: p, receiptSha256: hash(before), currentSha256: hash(current), receiptBytes: custody, exactDeltaPatch: d + diff, patchSha256: hash(read(d + diff)), changedMethods: changed, D19Applicability: file === 'camera-calibrations.service.ts' ? 'V2 taxonomy validation branch unchanged; new legacy mapping history/required-key checks do not apply to retained V2 race. Latest calibration read remains in same transaction and only moved before validation.' : file === 'ai-rule-criteria.service.ts' ? 'New rejection requires absent alertTypeKey; retained recovery legacy criteria supplies the mapped key.' : 'Optional legacyAlertRuleIds added; absent on historical retained V2 rows.' });
  }
  const sourceDrifts = Object.entries(race.sourceHashes).filter(([p, sha]) => p.includes('/src/') && hash(fs.readFileSync(path.join(root, p))) !== sha).map(([p]) => p).sort();
  assert.deepEqual(sourceDrifts, report.sourceCustody.map(r => r.path).sort());
  report.sourcePins = { total: Object.keys(race.sourceHashes).length, changedSourceCount: sourceDrifts.length, unchangedSourceCount: Object.keys(race.sourceHashes).filter(p => p.includes('/src/')).length - sourceDrifts.length };
  check('all four changed sources have exact receipt bytes; entire deltas and applicable branches audited', () => assert.equal(report.sourceCustody.length, 4));
  const snapshots = { race: await cold(race.database), recoveryTopology: await cold(recovery.databases.topology), recoveryAlerts: await cold(recovery.databases.alerts) };
  const coldPath = prefix + 'cold.json'; fs.writeFileSync(coldPath, JSON.stringify(snapshots, null, 2) + '\n');
  report.coldCustody = { path: path.basename(coldPath), sha256: hash(fs.readFileSync(coldPath)), databases: Object.fromEntries(Object.entries(snapshots).map(([k, cols]) => [k, { collections: Object.keys(cols).length, rows: Object.values(cols).reduce((n, r) => n + r.length, 0), collectionHashes: Object.fromEntries(Object.entries(cols).map(([name, rows]) => [name, { count: rows.length, sha256: hash(canonical(rows)) }])) }])) };
  const s = snapshots.race, token = race.observed.reviewedRequest;
  const pub = s.camera_calibrations.filter(r => r.reviewedPublication?.publishRequestId === token.publishRequestId);
  check('two concurrent native responses equal one immutable reviewed revision and one enabled taxonomy winner', () => {
    assert.equal(race.outcomes.length, 2); assert(race.outcomes.every(o => o.status === 'fulfilled'));
    assert.deepEqual(race.outcomes[0].result, race.outcomes[1].result);
    assert.equal(pub.length, 1); assert.equal(pub[0].calibrationVersion, 2); assert.deepEqual(pub[0].reviewedPublication, token);
    assert.equal(s.camera_calibrations.filter(r => r.status === 'published').length, 2);
    assert.equal(s.alert_types.find(r => r.key === 'owned_d19_queue').enabled, true);
    assert.equal(race.disableOutcome.refused.status, 409);
    assert.equal(s.taxonomy_operations.length, 1); assert.equal(s.taxonomy_operations[0].status, 'rejected');
  });
  const events = s.topology_sync_events.filter(r => race.observed.newEventIds.includes(r.eventId));
  const projections = s.measurement_config_projection_outbox.filter(r => race.observed.newProjectionSeqs.includes(r.projectionSeq));
  check('one exact published event payload and complete geometry binding rule projection; no orphan or duplicate effects', () => {
    assert.equal(events.length, 1); assert.equal(projections.length, 1);
    assert.deepEqual(events[0].payload, race.outcomes[0].result.data);
    const p = projections[0].projection; assert.equal(p.calibrationVersion, 2); assert.equal(p.projectionSeq, 2);
    assert.equal(p.geometries.length, 1); assert.equal(p.bindings.length, 2); assert.equal(p.rules.length, 2);
    for (const [collection, projected, id] of [['drawing_geometry_revisions', p.geometries, 'geometryRevisionId'], ['measurement_binding_revisions', p.bindings, 'bindingRevisionId'], ['drawing_rule_revisions', p.rules, 'ruleRevisionId']]) {
      const rows = s[collection].filter(r => r.calibrationVersion === 2); assert.equal(rows.length, projected.length);
      assert.deepEqual(rows.map(r => r[id]).sort(), projected.map(r => r[id]).sort());
      for (const value of projected) {
        const row = rows.find(r => r[id] === value[id]);
        const payload = row.binding ?? row.rule ?? Object.fromEntries(Object.entries(row).filter(([key]) => key !== '_id'));
        assert.deepEqual(payload, value, `whole projection payload ${id}`);
        if (row.binding || row.rule) { assert.equal(row.active, true); assert.equal(row.withdrawn, false); }
      }
    }
    const mapped = s.drawing_rule_revisions.filter(r => r.active && !r.withdrawn && r.rule?.alertTypeKey === 'owned_d19_queue');
    assert.equal(mapped.length, 1); assert.equal(mapped[0].ruleRevisionId, race.observed.activeMappedRules[0].ruleRevisionId);
    for (const r of p.rules) { assert(p.geometries.some(g => g.geometryRevisionId === p.geometryRevisionIdByRuleId[r.ruleId])); assert(r.measurementBindingIds.every(id => p.bindings.some(b => b.measurementBindingId === id))); }
    assert.equal(s.topology_sync_events.length, 2); assert.equal(s.measurement_config_projection_outbox.length, 2);
    for (const name of ['measurement_history', 'measurement_inbox', 'analytics_business_outbox', 'rule_episodes']) assert.equal(s[name].length, 0);
  });
  check('whole original recovery cold payloads remain byte-equivalent under JSON semantics and terminal', () => {
    for (const [owner, now] of [['topology', snapshots.recoveryTopology], ['alerts', snapshots.recoveryAlerts]]) for (const [name, old] of Object.entries(recovery.cold[owner])) assert.equal(canonical(now[name]), canonical(old), `recovery ${owner}/${name}`);
    assert(snapshots.recoveryAlerts.taxonomy_operations.every(r => r.finishedAt));
    assert(snapshots.recoveryTopology.taxonomy_fences.every(r => !r.pendingOperationId));
    const legacy = snapshots.recoveryTopology.ai_rule_criteria.filter(r => r.registryId === 'camera-sibling' && r.active);
    assert.equal(legacy.length, 1); assert(legacy[0].criteria.alertTypeKey);
  });
  report.acceptance = 'Qualified current local D19 applicability: original native race plus recovery, exact current source custody and fresh complete cold read audit. No replay required for literal D19 oracle.';
  report.status = 'passed';
}
main().catch(error => { report.status = 'failed'; report.error = { name: error.name, message: error.message.slice(0, 600) }; process.exitCode = 1; }).finally(() => {
  report.finishedAt = new Date().toISOString(); report.auditSha256 = hash(fs.readFileSync(__filename));
  fs.writeFileSync(prefix + 'report.json', JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.status, checks: report.checks.length, changedSourceCustodies: report.sourceCustody.length, error: report.error, report: path.basename(prefix + 'report.json') }));
});
