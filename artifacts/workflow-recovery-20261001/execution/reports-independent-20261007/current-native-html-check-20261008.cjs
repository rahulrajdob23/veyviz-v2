'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const crypto = require('node:crypto'), assert = require('node:assert/strict');
const here = __dirname, native = path.join(here, 'offline-current-3f/native');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const proof = {status: 'not_started', sourceEquivalentTo: '09efa595d80101aa2a90ea3be3b3f02696d3689c',
  equivalence: 'Executed git diff 3f0f04f..09efa595 -- services/reports: no diff',
  databaseQueries: 0, chromiumLaunches: 0, reportWrites: 0, authActions: 0, deliveries: 0, familiesAccepted: [],
  checks: [], memoryGate: {freeFloorMiB: 3072, heapLimitMiB: 128}};
function gate() {
  const freeMiB = Math.floor(os.freemem() / 1048576), memory = process.memoryUsage();
  proof.minimumFreeMiB = Math.min(proof.minimumFreeMiB ?? freeMiB, freeMiB);
  proof.maxRssMiB = Math.max(proof.maxRssMiB ?? 0, Math.ceil(memory.rss / 1048576));
  if (freeMiB < 3072 || memory.heapUsed > 128 * 1048576)
    throw Object.assign(new Error('memory_gate'), {safeCode: 'memory_gate'});
}
try {
  gate();
  const pins = JSON.parse(fs.readFileSync(path.join(here, 'offline-current-3f/source-pins.json'), 'utf8'));
  for (const [name, digest] of Object.entries(pins.sources)) assert.equal(sha(fs.readFileSync(path.join(native, name))), digest);
  const bytes = fs.readFileSync(path.join(here, 'pdf-readonly/frozen-snapshot.json'));
  assert.equal(sha(bytes), pins.snapshot.sha256);
  const snapshot = JSON.parse(bytes), unchanged = JSON.stringify(snapshot);
  require('ts-node').register({transpileOnly: true, skipProject: true,
    compilerOptions: {module: 'CommonJS', target: 'ES2021', moduleResolution: 'node', esModuleInterop: true}});
  const {renderEnterpriseReportHtml} = require(path.join(native, 'services/reports/src/services/report-html.renderer.ts'));
  const {buildReportCharts} = require(path.join(native, 'services/reports/src/services/report-charts.ts'));
  const {createReportI18n} = require(path.join(native, 'services/reports/src/i18n/report-i18n.ts'));
  gate();
  const localeInput = snapshot.template.meta.runContext;
  const html = renderEnterpriseReportHtml({data: snapshot.template, localeInput,
    charts: buildReportCharts(snapshot.template, createReportI18n(localeInput))});
  for (const needle of ['<html lang="en-US" dir="ltr">',
    '<td>Confirmed Match Alerts</td><td>1</td>', '<td>Profile Inventory</td><td>1</td>',
    '2026-10-02T00:00:16.470Z', 'data through not established',
    'C-003 has no usable evidence source.', 'page-break-after:avoid']) {
    assert(html.includes(needle), `Native HTML omitted ${needle}`); proof.checks.push(needle);
  }
  assert.equal(JSON.stringify(snapshot), unchanged, 'Frozen input mutated');
  gate();
  proof.status = 'native_html_checks_passed'; proof.html = {bytes: Buffer.byteLength(html), sha256: sha(html)};
  proof.qualification = 'Real native HTML renderer + retained frozen facts; saved row.summary absent; no PDF/layout/connected acceptance';
} catch (error) {
  proof.status = error.safeCode === 'memory_gate' ? 'not_admitted' : 'failed';
  proof.failure = error.safeCode ?? error.message; process.exitCode = 1;
} finally {
  fs.writeFileSync(path.join(here, 'current-native-html-check-20261008.actual.json'), JSON.stringify(proof, null, 2), {flag: 'wx'});
  console.log(JSON.stringify(proof));
}
