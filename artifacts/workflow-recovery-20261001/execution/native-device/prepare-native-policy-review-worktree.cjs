const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const source = path.resolve(__dirname, '../../../..');
const target = 'C:/Users/rahul/.codex/worktrees/customer-native-signin/veyviz-mobile-app-v2';
assert.ok(fs.existsSync(path.join(target, '.git')), 'Use only the managed task worktree');
const files = [
  'services/tenancy/src/iam-identity-provisioner.ts',
  'services/tenancy/src/iam-identity-provisioner.spec.ts',
  'services/iam/src/tenant-client-reconcile.main.ts',
  'services/iam/src/tenant-client-reconcile.main.spec.ts',
  'deploy/helm/veyviz-hub/templates/tenant-client-reconcile-job.yaml',
];
const report = { source, target, files: [] };
for (const file of files) {
  const bytes = fs.readFileSync(path.join(source, file));
  fs.writeFileSync(path.join(target, file), bytes);
  report.files.push({ file, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), sameAsTestedSource: true });
}
const relative = 'deploy/helm/veyviz-hub/templates/runtime-bundle-cost-cell.yaml';
const file = path.join(target, relative);
const before = fs.readFileSync(file, 'utf8');
const eol = before.includes('\r\n') ? '\r\n' : '\n';
const needle = '            - name: TENANCY_MONGO_URI_FILE';
assert.equal(before.split(needle).length, 2);
const addition = [
  '            - name: MOBILE_NATIVE_CREDENTIAL_LOGIN_ENABLED',
  '              value: {{ ternary "true" "false" (.Values.mobileApi.nativeCredentialLoginEnabled | default false) | quote }}',
].join(eol) + eol;
fs.writeFileSync(file, before.replace(needle, addition + needle));
report.files.push({ file: relative, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), nativePolicyOnly: true, excludesOtherRootUncommittedHelmEdits: true });
fs.writeFileSync(path.join(__dirname, 'native-policy-review-worktree.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ target, files: report.files.length, originalRootChangesPreserved: true }));
