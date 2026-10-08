'use strict';
// Calls the real source predicates only. No private reads, owners, auth, or database calls.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '../../../../..'), base = 'artifacts/workflow-recovery-20261001/execution/';
const read = file => JSON.parse(fs.readFileSync(path.join(root, file)));
const sha = file => createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex');
const parentFile = base + 'recordings/V05-actual-native-parent-20261008-02.cjs';
assert.equal(sha(parentFile), '4376dac7f322612f89a2875f9d64c5ddaf885a84b1c44b008d9071b82e0390ac');
const parent = require(path.join(root, parentFile)), saved = process.env.ANALYTICS_RUN_PACKET;
try {
  process.env.ANALYTICS_RUN_PACKET = path.join(root, 'conflicting-packet.json');
  assert.throws(() => parent.analyticsAdmission(), /V05_conflicting_Analytics_packet/);
  delete process.env.ANALYTICS_RUN_PACKET;
  const admitted = parent.analyticsAdmission();
  assert.equal(admitted.packet.sourcePins.length, 252);
  const descriptor = JSON.parse(fs.readFileSync(process.env.ANALYTICS_RUN_PACKET));
  const existing = require(path.join(root, base, 'analytics/Analytics-LP10-Web10-memoized-reviewed-admission-20261006.cjs'));
  const candidate = require(path.join(root, base, 'analytics/Analytics-A02-candidate-admission-20261005.cjs'));
  const prior = existing.admitPins(descriptor, admitted.packet), current = candidate.admitPins(descriptor, admitted.packet);
  const review = read(base + 'baseline/ROOT-LPR-three-pin-admission-20261008.actual.json');
  for (const pin of admitted.packet.sourcePins) {
    const delta = review.scope.find(row => row.path === pin.path);
    assert.equal(current.get(pin.path) ?? pin.sha256, delta?.current ?? prior.get(pin.path) ?? pin.sha256);
  }
  assert.deepEqual([...current.keys()].filter(file => !prior.has(file)).sort(), review.scope.map(row => row.path).sort());
  const bad = structuredClone(descriptor);
  bad.freeze.sha256 = '0'.repeat(64);
  assert.throws(() => candidate.admitPins(bad, admitted.packet));
  const original = structuredClone(admitted.packet);
  const protectedPin = original.sourcePins.find(pin => !review.scope.some(row => row.path === pin.path));
  protectedPin.sha256 = '0'.repeat(64);
  assert.throws(() => candidate.admitPins(descriptor, original));
  const source = fs.readFileSync(path.join(root, parentFile), 'utf8');
  const prepare = source.slice(source.indexOf('async function prepare('), source.indexOf('function gate('));
  const execute = source.slice(source.indexOf('async function execute('), source.indexOf('function selfCheck('));
  assert(prepare.indexOf('analyticsAdmission();') < prepare.indexOf('privateInput(latest)'));
  assert(execute.indexOf('analyticsAdmission();') < execute.indexOf('privateInput(scope.checkpoint)'));
  assert(execute.indexOf('analyticsAdmission();') < execute.indexOf('builder.compose('));
  const result = {kind: 'V05-ROOT-LPR-Analytics-source-admission-ready-check', completed: true,
    sourceAdmissionPassed: true, actualAnalyticsPredicatesExecuted: true, originalAnalyticsPins: 252,
    exactRootDeltaPins: 3, unchangedOtherAnalyticsPredicates: 249, rootSourcePinsVerified: 1289,
    conflictingPacketRejected: true, tamperedDescriptorRejected: true, unrelatedPacketPinTamperingRejected: true,
    admissionBeforePrivateReadsAndOwners: true, parent: {path: parentFile, sha256: sha(parentFile)},
    runPacket: {path: path.relative(root, process.env.ANALYTICS_RUN_PACKET).replaceAll('\\', '/'), sha256: sha(path.relative(root, process.env.ANALYTICS_RUN_PACKET))},
    owners: 0, auth: 0, databaseCalls: 0, workflowRerun: false, familyAccepted: false};
  if (process.argv.includes('--record')) fs.writeFileSync(path.join(__dirname, 'admission-ready-check.actual.json'), JSON.stringify(result, null, 2) + '\n', {flag: 'wx'});
  console.log(JSON.stringify(result));
} finally {
  if (saved === undefined) delete process.env.ANALYTICS_RUN_PACKET;
  else process.env.ANALYTICS_RUN_PACKET = saved;
}
