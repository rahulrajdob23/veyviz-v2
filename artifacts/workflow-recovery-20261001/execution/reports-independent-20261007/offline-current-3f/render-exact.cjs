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
  assert.equal(process.argv[2], '--root-exclusive-lease', 'ROOT exclusive local lease required before render');
  assert(os.freemem() >= pins.admissionFreeFloorMiB * 1048576, 'Offline Chromium free-memory admission refused');
  assert(!fs.existsSync(path.join(here, 'candidate-current-3f.pdf')), 'Existing candidate must not be overwritten');
  process.env.REPORT_RENDERER = 'playwright';
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH = pins.chromium.path;
  const snapshot = JSON.parse(snapshotBytes);
  assert.equal(snapshot.summaryValidation, 'fact-id-v1');
  assert.equal(snapshot.template.meta.reportId, 'RPT-W06-c13e72f7-34e9-4d75-ac5e-7fd4ad26e906');
  const proof = {...preflight, status: 'render_started', requestedMode: 'html_playwright',
    qualification: 'Native current renderer on retained frozen template; no saved row.summary export or owner workflow proof'};
  renderer.renderReportPdf({data: snapshot.template, localeInput: snapshot.template.meta.runContext})
    .then(({pdfBuffer, filename}) => {
      assert(Buffer.isBuffer(pdfBuffer) && pdfBuffer.subarray(0, 5).toString() === '%PDF-');
      fs.writeFileSync(path.join(here, 'candidate-current-3f.pdf'), pdfBuffer, {flag: 'wx'});
      proof.status = 'rendered'; proof.chromiumLaunched = true; proof.nativeBrowserFinallyClosed = true;
      proof.pdf = {filename, bytes: pdfBuffer.length, sha256: sha(pdfBuffer)};
    })
    .catch(error => {proof.status = 'failed'; proof.failure = error.message; process.exitCode = 1;})
    .finally(() => {
      proof.finalFreeMiB = Math.floor(os.freemem() / 1048576);
      fs.writeFileSync(path.join(here, 'render-receipt.json'), JSON.stringify(proof, null, 2), {flag: 'wx'});
      console.log(JSON.stringify(proof));
    });
}
