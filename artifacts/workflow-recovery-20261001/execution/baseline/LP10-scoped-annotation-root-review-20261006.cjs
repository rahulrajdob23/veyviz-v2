'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = process.cwd();
const base = 'artifacts/workflow-recovery-20261001/execution/';
const read = p => fs.readFileSync(path.join(root, p));
const sha = p => crypto.createHash('sha256').update(read(p)).digest('hex');
const normalized = p => read(p).toString().replace(/\r\n/g, '\n');
const files = ['services/api-gateway/src/api/iam/iam.controller.ts', 'services/api-gateway/src/api/iam/iam.controller.spec.ts', 'services/api-gateway/dist/api/iam/iam.controller.js'];
const preimages = ['iam.controller.ts', 'iam.controller.spec.ts', 'iam.controller.js'].map(p => base + 'baseline/LP10-scoped-annotation-before-' + p);
const expected = ['c8d2bdab8641e62009ab092dba80e6f9d128d5ca3040a10766b3cf6b80e8aa0a', '014a2a72deffbc50d05cd19aef680019ebddd8461a625a4e2f7f24679fcb26e9', '742281ce99cb1f4f67a102976f8ad9e947d6a3749bb09a5803500461d8bfe670'];
preimages.forEach((p, i) => assert.equal(sha(p), expected[i]));
for (const i of [0, 2]) {
  const current = normalized(files[i]);
  const added = current.match(/^\s*'lpr\.visits\.annotate',\n/gm);
  assert.equal(added?.length, 1);
  assert.equal(current.replace(added[0], ''), normalized(preimages[i]), 'Only one capability-key line may change');
}
const spec = normalized(files[1]);
const start = spec.indexOf("  it('exposes granted site-scoped LPR decisions");
const end = spec.indexOf("  it('exposes site-scoped Analytics inventory", start);
assert(start >= 0 && end > start);
assert.equal(spec.slice(0, start) + spec.slice(end), normalized(preimages[1]));
const daPath = base + 'dashboard-alerts/DA06-root-build-review-20261006.json';
const da = JSON.parse(read(daPath));
assert.equal(sha(daPath), 'fc4ba5ffbdfc4004b158d884744826aaca49e56bd158879b7d78e491afca6c40');
const unchanged = {...da.sourcePins, ...da.generatedWebPins, ...da.compiledGatewayPins};
for (const [p, s] of Object.entries(unchanged)) assert.equal(sha(p), s, p);
assert.equal(Object.keys(unchanged).length, 15);
assert.equal(normalized('apps/web/.next/BUILD_ID').trim(), da.webBuildId);
const forensics = {
  'services/forensics/src/services/forensics.store.ts': 'f5867bf323198b209061213e1398774ae9d59fe81a637470124d736fe1579530',
  'services/forensics/dist/services/forensics.store.js': '148b95ce887db17499e4b1841459b90235e6f668efb066e129271215c0471f4d',
};
for (const [p, s] of Object.entries(forensics)) assert.equal(sha(p), s, p);
const logNames = ['LP10-scoped-annotation-regression-before-20261006.log', 'LP10-scoped-annotation-focused-after-20261006.log', 'LP10-scoped-annotation-gateway-build-20261006.log'];
const logs = logNames.map(n => ({path: base + 'baseline/' + n, sha256: sha(base + 'baseline/' + n)}));
assert.match(normalized(logs[0].path), /FAIL/);
assert.match(normalized(logs[1].path), /200 passed, 200 total/);
assert.match(normalized(logs[2].path), /nest build/);
const actual = base + 'lpr-watchlist/LP09-LP10-global-catalogue-fixture-native-05-20261006.state.json';
const receipt = {
  kind: 'LP10-root-reviewed-scoped-annotation-delta', at: new Date().toISOString(), completed: true,
  cause: 'Native /iam/me excludes lpr.visits.annotate from requested scoped capability summary although native site role grants it; Web/mobile decision affordances consume that summary.',
  authority: 'Standing isolated local continuation; no deployment or external sends',
  originalFailure: {path: actual, sha256: sha(actual)},
  changes: files.map((p, i) => ({path: p, beforeSha256: expected[i], afterSha256: sha(p), preimage: {path: preimages[i], sha256: expected[i]}})),
  sourcePins: Object.fromEntries(files.slice(0, 2).map(p => [p, sha(p)])),
  compiledGatewayPins: {[files[2]]: sha(files[2])},
  test: {beforeExitCode: 1, afterExitCode: 0, suites: 4, tests: 200, logs: logs.slice(0, 2)},
  build: {command: 'pnpm --filter @veyviz/api-gateway build', exitCode: 0, heapMiB: 1024, admissionFreeMiB: 2311, log: logs[2]},
  priorReview: {path: daPath, sha256: sha(daPath)}, unchangedPins: {...unchanged, ...forensics}, webBuildId: da.webBuildId,
  boundary: 'Authoritative IAM grants, tenant/site scope and native route checks unchanged. Historical receipts retained. Admit only these exact changed pins and retain all other checks.',
  familyAccepted: false, connectedRetryRequired: true,
};
const output = base + 'baseline/LP10-scoped-annotation-root-reviewed-delta-20261006.json';
fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({path: output, sha256: sha(output), changes: receipt.changes.map(({path, beforeSha256, afterSha256}) => ({path, beforeSha256, afterSha256})), unchangedPins: Object.keys(receipt.unchangedPins).length}));
