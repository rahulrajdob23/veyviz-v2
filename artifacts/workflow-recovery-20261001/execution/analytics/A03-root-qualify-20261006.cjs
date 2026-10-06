'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../..');
const relative = file => path.relative(root, file).replaceAll('\\', '/');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const ref = file => ({ path: relative(file), sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') });
const mainPath = path.join(__dirname, 'Analytics-A03-A07-site-recovery-taxonomy-19-actual-2026-10-05T23-11-22.685Z.json');
const parentPath = path.join(__dirname, 'A03-focused-cold-actual-2026-10-05T23-39-22.940Z.json');
const monitorPath = path.join(__dirname, '../lpr-watchlist/A03-focused-cold-main-02.monitor.json');
const main = read(mainPath), parent = read(parentPath), monitor = read(monitorPath);
assert.equal(ref(mainPath).sha256, '5f63b7356448db782e8aaf73eae6c3f50abd833fc24ae249f36cc1aef5e3995d');
assert(parent.completed && parent.phaseComplete && parent.resourcesClosed);
assert.equal(parent.cold.exitCode, 0); assert.equal(parent.cold.signal, null);
const coldPath = path.join(__dirname, parent.cold.artifact), cold = read(coldPath);
assert.equal(ref(coldPath).sha256, parent.cold.receiptSHA256);
assert(cold.completed && cold.resourcesClosed); assert.equal(cold.codeFlows, 0);
assert.equal(cold.measurementsWritten, 0); assert.equal(parent.measurementWrites.applied, 0);
assert.equal(monitor.nativeExit, 0); assert(monitor.passed && monitor.identityEstablished);
assert.equal(monitor.abortReason, null); assert.equal(monitor.remainingOwnedPids.length, 0);
for (const [receipt, isCold] of [[main, false], [cold, true]]) {
  assert(receipt.resourcesClosed && receipt.cleanup.every(row => row.closed));
  for (const human of ['operator', 'viewer']) {
    const proof = receipt.literalA03.find(row => row.human === human);
    assert(proof.completed); assert.equal(proof.cold, isCold); assert.equal(proof.checks.length, 9);
    assert(proof.http.every(row => row.status === 200)); assert(proof.rawAdmission.passed);
    assert.deepEqual(proof.rawAdmission.currentVersions.map(row => row.version), [2, 1]);
    assert.equal(proof.rawAdmission.retainedOldValue, 11); assert.equal(proof.rawAdmission.excludedDisabledValue, 99);
    assert.equal(proof.rawAdmission.customDetections, 2); assert.equal(proof.rawAdmission.customIncidents, 1);
    for (const scope of ['camera', 'camera-pane-close', 'floor', 'site', 'All-sites']) assert(proof.checks.some(row => row.scope === scope));
    assert(proof.checks.filter(row => row.scope === 'floor').every(row => row.duplicates === 0 && row.actualCameraMembership));
    assert(proof.checks.find(row => row.scope === 'site').old11Disabled99Excluded);
    const types = proof.checks.find(row => row.customType); assert.equal(types.detections, 2); assert.equal(types.incidents, 1);
  }
  assert.equal(receipt.literalA03.find(row => row.human === 'foreign').deniedOwnedSite, 403);
}
assert.deepEqual(cold.independentStateBefore, cold.independentStateAfter);
assert.deepEqual(cold.independentStateAfter.retainedEvent7, { value: 7, observedAt: 1791241573261, sourceEventId: 'analytics-golden-26ad8a14-measurement-7' });
assert(parent.existingPrefixAfter.passed && cold.existingPrefixAfter.passed && parent.retainedPoliciesAfter.rawExact);
assert(parent.permissionRollback.semanticRestored);
const qualification = {
  kind: 'root-A03-retained-main-independent-cold-qualification', A03Qualified: true,
  main: ref(mainPath), parent: ref(parentPath), cold: ref(coldPath), monitor: ref(monitorPath),
  proof: { assignedMainChecks: 18, assignedColdChecks: 18, foreignMain403: true, foreignCold403: true,
    currentVersions: [2, 1], disabled99AndOld11Excluded: true, customDetections: 2, customIncidents: 1,
    retainedEvent7: cold.independentStateAfter.retainedEvent7, coldStateRawExact: true,
    mainCleanup: main.cleanup.length, parentCleanup: parent.cleanup.length, coldCleanup: cold.cleanup.length,
    nativeParentExit: 0, nativeIndependentColdExit: 0, coldCodeFlows: 0, newMeasurements: 0 },
  disclosure: 'Local native owners, genuine observed human sessions and actual browser responses/DOM. Synthetic measurement fixtures; no physical inference or staging deployment claim. Main A07 later failed and is not accepted. IAM permission semantics restored; raw role/permission timestamps changed and are disclosed in parent receipt.',
  qualifiedAt: new Date().toISOString()
};
const qualificationPath = path.join(__dirname, 'A03-root-qualified-main-cold-20261006.json');
if (process.argv.includes('--update-ledger')) {
  fs.writeFileSync(qualificationPath, JSON.stringify(qualification, null, 2) + '\n');
  const ledgerPath = path.join(root, 'artifacts/workflow-recovery-20261001/execution/coverage-ledger.json'), ledger = read(ledgerPath);
  const item = ledger.items.find(row => row.id === 'A03'); assert(item);
  item.status = 'Pass'; item.executionStatus = 'Completed'; item.evidence = [relative(qualificationPath)];
  item.proofLayer.demonstrated = 'Actual camera/floor/site/All-sites membership and per-metric aggregation, custom native taxonomy, current versions/disabled exclusion, assigned operator/viewer main and independent cold, foreign denial and unchanged retained state.';
  item.reason = qualification.disclosure;
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n');
  console.log(JSON.stringify({ A03Qualified: true, qualification: ref(qualificationPath), pass: ledger.items.filter(row => row.status === 'Pass').length, total: ledger.items.length }));
} else console.log(JSON.stringify({ A03Qualified: true, updateLedger: false }));
