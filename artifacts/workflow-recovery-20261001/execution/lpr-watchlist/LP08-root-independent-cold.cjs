const fs = require('fs'), path = require('path'), assert = require('assert/strict'), crypto = require('crypto');
const mongoose = require('mongoose'), { EJSON } = require('bson');
const root = process.cwd(), d = __dirname;
const originalName = 'LP08-connected-2026-10-03T10-22-53.228Z-958c998b-814d-47b3-ad67-f1859033623b';
const currentName = 'LP08-connected-2026-10-03T10-29-19.004Z-06c67adf-d635-4dd5-a3d2-a5a883098393';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = name => JSON.parse(fs.readFileSync(path.join(d, name + '.json')));
const original = read(originalName), current = read(currentName), browser = read(currentName + '-browser');
const manifest = read(originalName + '-manifest');
const proof = { status: 'running', checks: [], qualifications: ['Original full browser stopped at immediate phone-bound assertion after two actual UI saves. New read-only browser checks the same saved records and waits for viewport settling; no product layout fix claimed.', 'Declared synthetic identity/IAM; no real OIDC, native-device, external messages or staging claim.'] };
let connection;
async function main() {
  assert.equal(current.completed, true); assert.equal(current.sourceHashesStable, true); assert.equal(browser.status, 'passed');
  assert.equal(browser.checks.length, 4); assert.ok(browser.checks.every(c => c.passed));
  assert.equal(current.dbName, original.dbName); assert.match(current.dbName, /^workflow_lp08_[a-f0-9]{32}$/);
  assert.equal(current.tenantId, manifest.tenantId); assert.equal(browser.blockedMutations?.length ?? 0, 0);
  assert.equal(fs.readFileSync(path.join(root, 'apps/web/.next/BUILD_ID'), 'utf8').trim(), current.buildId);
  assert.equal(sha(fs.readFileSync(path.join(root, 'apps/web/app/[locale]/lnpr/page.tsx'))), '728d397002d7d89c99f8b47d1c66a7a4397a2ad2b7bbe8895a944a150905bc74');
  assert.deepEqual(current.graph, original.graph);
  for (const pin of current.graph) {
    assert.equal(sha(fs.readFileSync(path.join(root, pin.dist))), pin.distHash);
    if (pin.source) assert.equal(sha(fs.readFileSync(path.join(root, pin.source))), pin.sourceHash);
    assert.notEqual(pin.fresh, false);
  }
  connection = await mongoose.createConnection('mongodb://127.0.0.1:51469/?replicaSet=workflowRecoveryLocal', { dbName: current.dbName, serverSelectionTimeoutMS: 5000, autoCreate: false, autoIndex: false }).asPromise();
  const all = {};
  for (const { name } of await connection.db.listCollections().toArray()) all[name] = await connection.collection(name).find({}).sort({ _id: 1 }).toArray();
  const coldJSON = JSON.parse(JSON.stringify(all));
  const baseline = original.snapshots.find(s => s.tag === 'first-failure'), final = current.snapshots.find(s => s.tag === 'final');
  for (const snapshot of [baseline, final]) {
    const bytes = fs.readFileSync(snapshot.file); assert.equal(sha(bytes), snapshot.sha256);
    assert.deepEqual(coldJSON, JSON.parse(bytes));
  }
  const visits = coldJSON.lpr_visit_sessions;
  assert.equal(visits.length, 3);
  for (const fixture of manifest.fixtures) {
    const visit = visits.find(v => v.tenantId === manifest.tenantId && v.id === fixture.id); assert.ok(visit);
    if (fixture.variant === 'historical') assert.deepEqual(visit.operatorActions, []);
    else {
      assert.equal(visit.operatorActions.length, 1); const action = visit.operatorActions[0];
      assert.equal(action.decision, 'authorized_once'); assert.equal(action.createdBySubject, 'e2e-admin');
      if (fixture.variant === 'empty') { assert.equal(action.approvalNote, undefined); assert.equal(action.notes, undefined); }
      else { assert.equal(action.approvalNote, manifest.arabic); assert.equal(action.approvalNote.length, 1000); }
    }
  }
  const raw = EJSON.stringify(all, { relaxed: false }); fs.writeFileSync(path.join(d, 'LP08-root-independent-cold-whole-bson.json'), raw);
  proof.status = 'passed'; proof.graphPairs = current.graph.length; proof.collections = Object.keys(all).length;
  proof.rows = Object.values(all).reduce((n, rows) => n + rows.length, 0); proof.wholeBsonSha = sha(raw);
  proof.receipts = Object.fromEntries([originalName, currentName, currentName + '-browser'].map(n => [n, sha(fs.readFileSync(path.join(d, n + '.json')))]));
  proof.checks = ['Four actual browser cases pass on retained native data', 'Exact original/current native graph and frozen Web revision', 'Whole cold BSON equals original post-save and new post-inspection snapshots', 'Historical/empty/Arabic decisions match saved owner state without inferred notes', 'No new recognition or decision writes in read-only inspection'];
}
main().catch(error => { proof.status = 'failed'; proof.failure = { name: error.name, message: error.message.slice(0, 2500) }; process.exitCode = 1; }).finally(async () => { await connection?.close(); fs.writeFileSync(path.join(d, 'LP08-root-independent-cold.json'), JSON.stringify(proof, null, 2)); console.log(JSON.stringify(proof)); });
