'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const crypto = require('node:crypto'), root = path.resolve(__dirname, '../../../..');
const shaFile = file => crypto.createHash('sha256').update(fs.readFileSync(path.resolve(root, file))).digest('hex');
const read = reference => {
  assert.equal(shaFile(reference.path), reference.sha256, 'LP exact source lineage: ' + reference.path);
  return JSON.parse(fs.readFileSync(path.resolve(root, reference.path)));
};
function install(lease) {
  const qualified = read(lease.a02Qualification), repair = read(lease.forensicsRepair);
  assert.equal(qualified.a02Qualified, true);
  assert.equal(qualified.receipts.cold13Parent.path, lease.latestA02Receipt);
  assert.equal(qualified.receipts.cold13Parent.sha256, lease.latestA02ReceiptSHA256);
  assert.equal(repair.completed, true); assert.equal(repair.postpatch.exitCode, 0);
  assert.equal(repair.postpatch.databaseDropped, true);
  const source = 'services/forensics/src/services/forensics.store.ts';
  const native = 'services/forensics/dist/services/forensics.store.js';
  assert.equal(repair.sourceBeforeSHA256, '69c8930d11ce6878ed5513e9f65c79ccfd3b70d4cbe5a3d844186feb6b15f62a');
  assert.equal(repair.sourceAfterSHA256, 'f5867bf323198b209061213e1398774ae9d59fe81a637470124d736fe1579530');
  assert.equal(repair.nativeStoreSHA256, '148b95ce887db17499e4b1841459b90235e6f668efb066e129271215c0471f4d');
  const reviewed = require('../analytics/Analytics-A03-A07-site-recovery-build-admission-20261006.cjs').reviewedBuild();
  const extraPins = { ...Object.fromEntries(reviewed.pins), [source]: repair.sourceAfterSHA256, [native]: repair.nativeStoreSHA256 };
  const custody = read(lease.observedCustody), restoration = read(lease.restoration);
  assert(custody.completed && custody.cipherUnchanged && restoration.completed && restoration.keycloakStoppedPreserved);
  assert.equal(custody.kind,'LP09-LP10-readonly-latest-native-custody-restoration-observation');
  const actual = read(custody.sourceReceipt);
  assert(actual.resourcesClosed && actual.cleanup?.length > 0 && actual.cleanup.every(row=>row.closed),'latest actual native owner cleanup required');
  assert.deepEqual(custody.sourceReceipt,lease.latestCustodySource);
  assert.equal(custody.sourceReceiptCompleted,actual.completed===true);
  assert.equal(custody.sourceReceiptPhaseComplete,actual.phaseComplete===true);
  assert.equal(custody.observedCheckpoint.sha256,actual.privateSessionCheckpoint.sha256);
  assert.equal(custody.semanticPermissionRestoration,true);
  assert.equal(custody.familyAccepted,false);
  assert.deepEqual(lease.currentCheckpoint, JSON.parse(fs.readFileSync(path.resolve(root, lease.runPacket))).sessionResume.currentCheckpoint);
  assert.equal(lease.currentCheckpoint.sha256, custody.observedCheckpoint.sha256);
  assert.equal(shaFile(lease.currentCheckpoint.path), lease.currentCheckpoint.sha256);
  for (const [file, expected] of Object.entries(extraPins)) assert.equal(shaFile(file), expected);
  const descriptor = JSON.parse(fs.readFileSync(path.resolve(root, lease.runPacket)));
  const existing = require('../analytics/Analytics-A03-A07-site-recovery-build-admission-20261006.cjs');
  require('../analytics/Analytics-A02-candidate-admission-20261005.cjs').admitPins = (requested, packet) => {
    assert.deepEqual(requested, descriptor, 'LP must reuse exact settled A02 descriptor');
    const map = existing.admitPins(requested, packet);
    assert.equal(packet.sourcePins.find(pin => pin.path === source).sha256, repair.sourceBeforeSHA256);
    assert.equal(map.get(source), repair.sourceAfterSHA256);
    map.set(source, repair.sourceAfterSHA256);
    return map;
  };
  return extraPins;
}
module.exports = { install, shaFile, read };
if (require.main === module) {
  assert.throws(() => install({}));
  console.log(JSON.stringify({ selfCheck: true, nativeRuntimeCalls: 0, sourceChanges: 0 }));
}
