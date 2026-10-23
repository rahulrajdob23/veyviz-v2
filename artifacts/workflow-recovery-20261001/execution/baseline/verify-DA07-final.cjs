const fs = require('fs'), path = require('path'), crypto = require('crypto'), assert = require('assert/strict');
const root = process.cwd(), dir = path.join(root, 'artifacts/workflow-recovery-20261001/execution/dashboard-alerts/scoped-socket');
const name = 'DA07-after---run-2026-10-03T10-07-08.876Z-ca1db8388b8e4aa58942f707772219f5';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const mainBytes = fs.readFileSync(path.join(dir, name + '.json')), main = JSON.parse(mainBytes);
const coldBytes = fs.readFileSync(path.join(dir, name + '-root-independent-cold.json')), cold = JSON.parse(coldBytes);
assert.equal(main.status, 'setup-or-check-failed'); assert.equal(main.failure.message, 'unexpected native upgrade acceptance');
assert.equal(main.checks.length, 8); assert.ok(main.checks.every(c => c.passed));
assert.equal(main.publications.length, 1); assert.equal(main.ownerRowCount, 1);
assert.equal(main.frames.length, 3); assert.equal(new Set(main.frames.map(f => f.sha256)).size, 1);
for (const name of ['authorized', 'groupOnly', 'sourceAllowed']) {
  const f = main.frames.find(f => f.name === name); assert.equal(f.frame.id, main.alertId); assert.equal(f.frame.cameraId, main.cameraId);
}
for (const name of ['otherSite', 'empty', 'foreign', 'sourceDenied']) assert.equal(main.frames.filter(f => f.name === name).length, 0);
assert.equal(cold.completed, true); assert.equal(cold.status, 'passed-current-native-cold-readonly');
assert.equal(cold.originalReceiptSha256, hash(mainBytes)); assert.equal(cold.originalGlobalExit, 1);
assert.ok(cold.checks.every(c => c.passed)); assert.deepEqual(cold.cleanupErrors, []);
const pins = { ...main.sourceDistAfter, ...main.childCustody.sourceDistAfter };
assert.equal(cold.sourceDistPairs, Object.keys(pins).length);
for (const [file, pin] of Object.entries(pins)) {
  assert.equal(hash(fs.readFileSync(path.join(root, file))), pin.sourceSha256);
  assert.equal(hash(fs.readFileSync(path.join(root, file.replace('/src/', '/dist/').replace(/\.ts$/, '.js')))), pin.distSha256);
}
assert.equal(hash(fs.readFileSync(path.join(dir, 'DA07-after-runner.cjs'))), main.runnerSha256);
assert.equal(hash(fs.readFileSync(path.join(dir, 'DA07-after-gateway-fixture.cjs'))), main.childSha256);
assert.deepEqual(cold.beforeWholeSummary, cold.afterWholeSummary);
const before = JSON.parse(fs.readFileSync(path.join(dir, name + '-root-independent-cold-before-bson.json')));
const after = JSON.parse(fs.readFileSync(path.join(dir, name + '-root-independent-cold-after-bson.json')));
assert.deepEqual(before, after);
for (const row of before) assert.equal(row.bsonSha256, hash(JSON.stringify(row.documents)));
assert.ok(main.portChecks.every(p => p.closed)); assert.deepEqual(main.cleanupErrors, []); assert.equal(main.childExit.code, 0);
const report = { status: 'passed-qualified-DA07-family', mainReceiptSha: hash(mainBytes), coldReceiptSha: hash(coldBytes),
  coreChecks: 8, sourceDistPairs: cold.sourceDistPairs, historicalPins: cold.historicalPinnedPairs,
  currentOnlyPins: cold.currentOnlyPins, collections: before.length, rows: before.reduce((n, c) => n + c.count, 0),
  qualification: 'Original main receipt EXIT1 remains. Added outage control unproven and excluded. Actual read-only REST/socket scope family passes; one current cold before/after only, no historical whole-DB equality or real OIDC/staging claim.' };
fs.writeFileSync(path.join(root, 'artifacts/workflow-recovery-20261001/execution/baseline/DA07-final-independent-verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
