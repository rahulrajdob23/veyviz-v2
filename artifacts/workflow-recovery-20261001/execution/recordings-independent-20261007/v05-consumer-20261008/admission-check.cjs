'use strict';
// Source admission only: no owners, private checkpoint reads, auth, or database calls.
const fs = require('node:fs'), path = require('node:path');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../../../..');
const base = 'artifacts/workflow-recovery-20261001/execution/';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = file => JSON.parse(fs.readFileSync(path.join(root, file)));
const effects = require(path.join(root, base, 'analytics/Analytics-golden-connected-execute-20261005.cjs'));
const successor = require(path.join(root, base, 'recordings/V05-actual-native-parent-20261008.cjs'));
const approval = {directHumanApproval: true, packetSha256: '4c0038cb87bc05576e35ea58d3155f6693a9909eaff5f0d9b12f11daf8f2754a'};
const saved = process.env.ANALYTICS_RUN_PACKET;
try {
  delete process.env.ANALYTICS_RUN_PACKET;
  assert.throws(() => effects.admit(approval), error => error.code === 'ERR_INVALID_ARG_TYPE');
  process.env.ANALYTICS_RUN_PACKET = path.join(root, 'conflicting-packet.json');
  assert.throws(() => successor.analyticsAdmission(), /V05_conflicting_Analytics_packet/);
  delete process.env.ANALYTICS_RUN_PACKET;
  let admissionError;
  assert.throws(() => successor.analyticsAdmission(), error => {
    admissionError = {name: error.name, message: error.message, actual: error.actual, expected: error.expected};
    return error.name === 'AssertionError' && error.message.includes('source_changed:services/lpr/src/domains/lpr-authority.service.ts');
  });
  const runPacket = path.relative(root, process.env.ANALYTICS_RUN_PACKET).replaceAll('\\', '/');
  assert.equal(runPacket, base + 'lpr-watchlist/LP09-LP10-single-expiry-24-20261006-run-packet.json');
  const descriptor = read(runPacket), original = read(base + 'analytics/Analytics-golden-connected-approval-packet-20261005.json');
  const derived = require(path.join(root, base, 'analytics/Analytics-A02-candidate-admission-20261005.cjs')).admitPins(descriptor, original);
  const parentFile = base + 'cross-feature/C01-C02-root-descriptor-actual13-20261008.json';
  assert.equal(sha(fs.readFileSync(path.join(root, parentFile))), '51899a2f044a5a856f56c6f3a31d066000968c5b05a0f4c389414656041008a2');
  const parent = read(parentFile);
  require(path.join(root, base, 'lpr-watchlist/W06-runtime-common.cjs')).assertPins(parent.sourcePins);
  const mismatches = original.sourcePins.flatMap(pin => {
    const actual = sha(fs.readFileSync(path.join(root, pin.path))), expected = derived.get(pin.path) ?? pin.sha256;
    return actual === expected ? [] : [{path: pin.path, expected, actual, rootApproved: parent.sourcePins[pin.path] ?? null}];
  });
  assert.deepEqual(mismatches.map(row => row.path), [
    'services/lpr/src/domains/lpr-authority.service.ts',
    'services/lpr/src/domains/lpr-read.service.ts',
    'services/lpr/src/domains/lpr-write.controller.ts',
  ]);
  assert(mismatches.every(row => row.rootApproved === null));
  const result = {kind: 'V05-Analytics-admission-wiring-source-check', checksPassed: true,
    originalUndefinedPacketReproduced: true, conflictingPacketRejected: true,
    exactExistingInstallerInvoked: true, currentRootPinsChecked: Object.keys(parent.sourcePins).length,
    originalAnalyticsPinsChecked: original.sourcePins.length, exactRunPacket: runPacket,
    sourceAdmissionPassed: false, mismatches, admissionError,
    owners: 0, auth: 0, databaseCalls: 0, workflowRerun: false, familyAccepted: false};
  if (process.argv.includes('--record')) fs.writeFileSync(path.join(__dirname, 'admission-check.actual.json'), JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
  console.log(JSON.stringify(result));
} finally {
  if (saved === undefined) delete process.env.ANALYTICS_RUN_PACKET;
  else process.env.ANALYTICS_RUN_PACKET = saved;
}
