'use strict';
// Source check only: compiled owner loading is stopped before any native auth call.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), Module = require('node:module');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
async function check() {
  const stateBytes = fs.readFileSync(path.join(__dirname, 'C06-C07-C05-C08-image07-run01.state.json'));
  assert.equal(sha(stateBytes), '4425c992c3cb785bbd697627e463b8accf2ec1551435d22a9377e66fb017acf0');
  const receipt = JSON.parse(stateBytes), selectedBytes = fs.readFileSync(path.join(__dirname, 'C06-C07-C05-image04-identity-selected.cjs'));
  assert.equal(sha(selectedBytes), 'be8fd38dc88fee7f54ebfd2cfc94f4de0014b519a11bb054afd7159f8d76c8b1');
  assert.equal(Object.hasOwn(receipt, 'tenantId'), false);
  assert.equal(receipt.keycloak.preserved, true);
  for (const field of ['humanIdentity', 'applyingRealmRemoved', 'humanScopes']) assert.equal(Object.hasOwn(receipt, field), false);
  assert.equal(receipt.cMqtt.subscription.granted[0].qos, 1);
  const filename = path.resolve(__dirname, '../applying-human/Applying-human-identity.cjs');
  const selected = new Module(filename, module);
  selected.filename = filename; selected.paths = Module._nodeModulePaths(path.dirname(filename));
  selected._compile(selectedBytes.toString('utf8'), filename);
  const runtime = require('../ai-sync/runtime.cjs'), common = require('../applying-human/Applying-human-common.cjs');
  const originalProduct = runtime.product, stop = new Error('source-check-stops-before-native-owner-load'); let nativeLoadAttempts = 0;
  runtime.product = () => { nativeLoadAttempts++; throw stop; };
  const args = { keycloakBase: 'http://127.0.0.1:55415/keycloak', webUrl: 'http://127.0.0.1:1/', cleanup: [], privateState: {} };
  try {
    await assert.rejects(selected.exports.provision({ ...args, receipt }), error => error.name === 'AssertionError' && error.operator === 'strictEqual' && error.actual === undefined && error.expected === common.selected.tenantId);
    assert.equal(nativeLoadAttempts, 0);
    const corrected = { ...receipt, tenantId: common.selected.tenantId };
    await assert.rejects(selected.exports.provision({ ...args, receipt: corrected }), error => error === stop);
    assert.equal(nativeLoadAttempts, 1);
    await assert.rejects(selected.exports.provision({ ...args, receipt: { ...corrected, tenantId: common.selected.tenantId + '-wrong' } }), error => error.name === 'AssertionError');
    assert.equal(nativeLoadAttempts, 1);
    const diagnostic = require('./image06-failure-20261007-diagnostic.cjs');
    try { await selected.exports.provision({ ...args, receipt }); } catch (error) { assert.equal(diagnostic.safeError(error).safeSHA256, receipt.error.safeSHA256); }
  } finally { runtime.product = originalProduct; }
  const result = { sourceCheckPassed: true, recordedTenantMissing: true, selectedGuardReproduced: true, correctedTenantPassesGuard: true, wrongTenantStillRefused: true, nativeOwnerLoads: 0, authFlows: 0, runtimeEffects: 0, familyAccepted: false, fullRunPassed: false };
  console.log(JSON.stringify(result));
  return result;
}
module.exports = { check };
if (require.main === module) check().catch(error => { console.error(JSON.stringify({ name: error.name, code: error.code ?? null, sourceCheckPassed: false })); process.exitCode = 1; });
