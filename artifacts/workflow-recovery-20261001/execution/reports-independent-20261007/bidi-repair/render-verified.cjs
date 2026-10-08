'use strict';
// Exact native renderer copies; no owner service, storage, auth or delivery imports.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const here = __dirname, pins = JSON.parse(fs.readFileSync(path.join(here, 'source-pins.json'), 'utf8'));
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
for (const [name, digest] of Object.entries(pins.sources)) {
  assert.equal(sha(fs.readFileSync(path.join(here, 'native', name))), digest, `Source changed: ${name}`);
}
const snapshotBytes = fs.readFileSync(path.join(here, '../pdf-readonly/frozen-snapshot.json'));
assert.equal(sha(snapshotBytes), pins.snapshot.sha256, 'Frozen snapshot changed');
for (const [name, entry] of Object.entries(pins.packages)) {
  assert.equal(sha(fs.readFileSync(entry.path)), entry.sha256, `Installed package changed: ${name}`);
}
assert(fs.existsSync(pins.chromium.path), 'Pinned installed Chromium absent');
require('ts-node').register({transpileOnly: true, skipProject: true,
  compilerOptions: {module: 'CommonJS', target: 'ES2021', moduleResolution: 'node', esModuleInterop: true}});
const renderer = require('./native/services/reports/src/services/report-pdf.renderer.ts');
assert.equal(typeof renderer.renderReportPdf, 'function');
const preflight = {status: 'source_import_preflight_passed', sourceCommit: pins.sourceCommit,
  freeMiB: Math.floor(os.freemem() / 1048576), rssMiB: Math.ceil(process.memoryUsage().rss / 1048576),
  playwrightVersion: pins.packages.playwright.version, chromium: pins.chromium,
  snapshot: pins.snapshot, chromiumLaunched: false, databaseQueries: 0, reportWrites: 0,
  authActions: 0, deliveries: 0, familiesAccepted: []};
if (process.argv[2] === '--preflight') {
  fs.writeFileSync(path.join(here, 'preflight.json'), JSON.stringify(preflight, null, 2), {flag: 'wx'});
  console.log(JSON.stringify(preflight));
} else {
  assert.equal(process.argv[2], '--root-local-heavy-exclusive-lease-20261008', 'Current ROOT exclusive local-heavy lease required before render');
  assert(process.argv[3] === undefined || process.argv[3] === '--synthetic-ar-long', 'Only the authorized display/locale variation is supported');
  const syntheticArLong = process.argv[3] === '--synthetic-ar-long';
  const pdfOutput = syntheticArLong ? 'candidate-synthetic-ar-long-bidi-verified.pdf' : 'candidate-current-09.pdf';
  const receiptOutput = syntheticArLong ? 'render-receipt-synthetic-ar-long-bidi-verified.json' : 'render-receipt-current-09.json';
  const admit = point => {
    const freeMiB = Math.floor(os.freemem() / 1048576);
    if (freeMiB < pins.admissionFreeFloorMiB) {
      const stopped = {...preflight, status: 'not_admitted', point, freeMiB, requiredFreeMiB: pins.admissionFreeFloorMiB, syntheticArLong, automaticRetry: false};
      fs.writeFileSync(path.join(here, receiptOutput), JSON.stringify(stopped, null, 2), {flag: 'wx'});
      console.log(JSON.stringify(stopped)); process.exit(1);
    }
    return freeMiB;
  };
  admit('post-native-source-import');
  assert(!fs.existsSync(path.join(here, pdfOutput)), 'Existing candidate must not be overwritten');
  process.env.REPORT_RENDERER = 'playwright';
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = pins.chromium.path;
  const snapshot = JSON.parse(snapshotBytes);
  assert.equal(snapshot.summaryValidation, 'fact-id-v1');
  assert.equal(snapshot.template.meta.reportId, 'RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906');
  const summaryReceipt = JSON.parse(fs.readFileSync(path.join(here, '../summary-readonly/summary-export-receipt.json'), 'utf8'));
  const summaryBytes = fs.readFileSync(path.join(here, '../summary-readonly/retained-row-summary.txt'));
  assert.equal(summaryReceipt.status, 'exported_exact_saved_summary');
  assert.equal(summaryReceipt.clientClosed, true);
  assert.equal(summaryReceipt.queries.length, 1);
  assert.equal(summaryReceipt.owner.reportRunId, snapshot.template.meta.reportId);
  assert.equal(summaryReceipt.owner.tenantId, snapshot.template.meta.runContext.tenantId);
  assert.equal(summaryReceipt.owner.summaryValidation, snapshot.summaryValidation);
  assert.equal(summaryReceipt.owner.artifactSHA256, 'db819e8a9d3cc9185302403fdfc1a12ea6b6e4189b2140f0a453f1e2b8a20768');
  assert.equal(sha(summaryBytes), summaryReceipt.summary.sha256);
  assert.equal(summaryBytes.length, summaryReceipt.summary.bytes);
  const originalTemplate = structuredClone(snapshot.template);
  snapshot.template.summary.text = summaryBytes.toString('utf8');
  const withoutSummaryChange = structuredClone(snapshot.template);
  withoutSummaryChange.summary.text = originalTemplate.summary.text;
  assert.deepEqual(withoutSummaryChange, originalTemplate, 'Frozen facts changed beyond saved summary');
  assert.equal(sha(fs.readFileSync(pins.snapshot.path)), pins.snapshot.sha256, 'Original snapshot changed');
  const localeInput = {...snapshot.template.meta.runContext, ...(syntheticArLong ? {locale: 'ar'} : {})};
  if (syntheticArLong) {
    snapshot.template.meta.siteName = 'Demo Site '.repeat(24).trim();
    const restored = structuredClone(snapshot.template);
    restored.meta.siteName = originalTemplate.meta.siteName;
    restored.summary.text = originalTemplate.summary.text;
    assert.deepEqual(restored, originalTemplate, 'Synthetic variation changed frozen metric/context facts');
  }
  const proof = {...preflight, status: 'render_started', requestedMode: 'html_playwright',
    sourceBaseEquivalentTo: pins.repair.baseEquivalentCommit, repair: pins.repair, adapterSHA256: sha(fs.readFileSync(__filename)),
    savedSummary: summaryReceipt.summary, frozenFactsUnchanged: true, originalSnapshotPreserved: true,
    syntheticArLong, variation: syntheticArLong ? {localeInput: 'ar', displayNameChars: snapshot.template.meta.siteName.length,
      displayNameSource: 'Existing Reports test fixture Demo Site repeated24', allowedChanges: ['meta.siteName', 'localeInput.locale']} : null,
    qualification: syntheticArLong ? 'Actual Chromium PDF of synthetic Arabic/long-name display variation; exact frozen English saved summary/metrics unchanged; not saved Arabic owner or phone/browser-zoom proof' : 'Native current Chromium renderer with exact saved summary and retained frozen facts; no new owner run/delivery or release-image font proof'};
  const sampleMemory = () => {
    proof.minimumFreeMiB = Math.min(proof.minimumFreeMiB ?? Infinity, Math.floor(os.freemem() / 1048576));
    proof.maxNodeRssMiB = Math.max(proof.maxNodeRssMiB ?? 0, Math.ceil(process.memoryUsage().rss / 1048576));
    proof.maxNodeHeapMiB = Math.max(proof.maxNodeHeapMiB ?? 0, Math.ceil(process.memoryUsage().heapUsed / 1048576));
  };
  sampleMemory();
  proof.freshPrelaunchFreeMiB = admit('immediate-prelaunch');
  const memorySampler = setInterval(sampleMemory, 100);
  renderer.renderReportPdf({data: snapshot.template, localeInput})
    .then(({pdfBuffer, filename}) => {
      assert(Buffer.isBuffer(pdfBuffer) && pdfBuffer.subarray(0, 5).toString() === '%PDF-');
      fs.writeFileSync(path.join(here, pdfOutput), pdfBuffer, {flag: 'wx'});
      proof.status = 'rendered'; proof.chromiumLaunched = true; proof.nativeBrowserFinallyClosed = true;
      proof.pdf = {output: pdfOutput, filename, bytes: pdfBuffer.length, sha256: sha(pdfBuffer)};
    })
    .catch(error => {proof.status = 'failed'; proof.failure = error.message; process.exitCode = 1;})
    .finally(() => {
      clearInterval(memorySampler); sampleMemory();
      proof.finalFreeMiB = Math.floor(os.freemem() / 1048576);
      fs.writeFileSync(path.join(here, receiptOutput), JSON.stringify(proof, null, 2), {flag: 'wx'});
      console.log(JSON.stringify(proof));
    });
}
