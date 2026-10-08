'use strict';
// File-only controls. Never invokes rootGate, send, native formatter, credentials or network.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const dir = __dirname, sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const originalFile = path.join(dir, 'N09-exact-product-delivery-20261007.cjs');
const successorFile = path.join(dir, 'N09-exact-product-delivery-20261008.cjs');
const original = fs.readFileSync(originalFile), successor = fs.readFileSync(successorFile, 'utf8');
assert.equal(sha(original), '11081031041de1c3e751c3061993b32419f96797be4dafbc71168f33d15137ad');
const helper = successor.match(/function templateAttemptAdmission\(receipt\) \{[\s\S]*?\n\}\n\n(?=function rootGate)/)?.[0];
assert(helper, 'exact_admission_helper_present');
const reverted = successor
  .replace("const APPROVAL07_SHA='d4c02258ffb14f17fd6f4afd77fa9eb88cd9aa3bd0d7285d2c58377c3fa5a769';\n", '')
  .replace(helper, '')
  .replace("'deployedGuard','retentionDisposition'", "'deployedGuard','templateImageHeader','retentionDisposition'")
  .replace('templateAttemptAdmission(g.receipts.templateImageHeader);return g;}', 'return g;}')
  .replace('module.exports={templateAttemptAdmission};\n', '');
assert.deepEqual(Buffer.from(reverted), original, 'every_other_gate_content_retry_and_send_byte_unchanged');
const { templateAttemptAdmission } = require(successorFile);
const approved = {
  rootReviewedDisposition: 'AUTHORIZED_UNVERIFIED_ONE_ATTEMPT', registeredHeaderVerified: false,
  workflowExecutionLimit: 1,
  path: 'artifacts/workflow-recovery-20261001/execution/notifications-ui/N09-review07-human-approval-20261007.json',
  sha256: 'd4c02258ffb14f17fd6f4afd77fa9eb88cd9aa3bd0d7285d2c58377c3fa5a769',
};
assert.doesNotThrow(() => templateAttemptAdmission(approved));
const controls = [
  ['registration_PASS_is_not_unverified_attempt_authority', { rootReviewedDisposition: 'PASS' }],
  ['verified_flag_cannot_be_falsified', { registeredHeaderVerified: true }],
  ['repeat_workflow_not_authorized', { workflowExecutionLimit: 2 }],
  ['missing_execution_bound_refused', { workflowExecutionLimit: undefined }],
  ['different_approval_refused', { sha256: '0'.repeat(64) }],
  ['substituted_approval_bytes_refused', { path: 'artifacts/workflow-recovery-20261001/execution/notifications-ui/N09-review04-concrete-preview-20261007.json' }],
];
for (const [, change] of controls) assert.throws(() => templateAttemptAdmission({ ...approved, ...change }));
assert.equal(sha(fs.readFileSync(originalFile)), sha(original), 'immutable_original_preserved');
const receipt = {
  kind: 'N09-approved-unverified-template-attempt-file-only-controls', checkedAtUtc: new Date().toISOString(),
  check: 'PASS', originalRunnerSha256: sha(original), successorRunnerSha256: sha(Buffer.from(successor)),
  checkSha256: sha(fs.readFileSync(__filename)), positiveOriginalApprovalBound: true,
  negativeControlsPassed: controls.map(([name]) => name), allOtherRunnerBytesPreserved: true,
  requiredRootTemplateReceipt: approved, registeredHeaderVerified: false,
  otherRequiredPASSReceipts: ['full38', 'signatures', 'runtimeSmoke', 'authEntry', 'protectedRoutes', 'deployedGuard', 'retentionDisposition'],
  remainingGateEmitterNeeds: 'ROOT binds actual remaining PASS receipt paths/hashes, target, d022 digest, expiry, genuine sessionCheckpoint path/SHA and explicit existing send signal. This file-only check is not a send gate or provider proof.',
  effects: { credentialReads: 0, authentication: 0, networkRequests: 0, providerRequests: 0, policyWrites: 0, alertsCreated: 0, uploads: 0, sends: 0 },
  familyAccepted: false,
};
const out = path.join(dir, 'N09-template-attempt-admission-20261008.check.actual.json');
fs.writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ check: 'PASS', negativeControls: controls.length, originalUnchanged: true,
  otherRunnerBytesUnchanged: true, successorSha256: receipt.successorRunnerSha256, receiptSha256: sha(fs.readFileSync(out)), effects: receipt.effects }));
