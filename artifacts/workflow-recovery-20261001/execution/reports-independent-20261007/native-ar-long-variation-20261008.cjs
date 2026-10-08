'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const assert = require('node:assert/strict'), crypto = require('node:crypto');
const here = __dirname, packet = path.join(here, 'offline-current-3f');
const native = path.join(packet, 'native'), sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const proof = {status: 'not_started', qualification: 'Synthetic display-name/locale variation of retained facts; not saved Arabic owner/PDF/layout proof',
  databaseQueries: 0, chromiumLaunches: 0, ownerWrites: 0, authActions: 0, deliveries: 0, familiesAccepted: [],
  memoryGate: {freeFloorMiB: 3072, heapUsedLimitMiB: 128, nodeRssLimitMiB: 192}, variations: []};
function gate() {
  const memory = process.memoryUsage(), free = Math.floor(os.freemem() / 1048576);
  proof.minimumFreeMiB = Math.min(proof.minimumFreeMiB ?? free, free);
  proof.maxRssMiB = Math.max(proof.maxRssMiB ?? 0, Math.ceil(memory.rss / 1048576));
  proof.maxHeapMiB = Math.max(proof.maxHeapMiB ?? 0, Math.ceil(memory.heapUsed / 1048576));
  if (free < 3072 || memory.heapUsed > 128 * 1048576 || memory.rss > 192 * 1048576)
    throw Object.assign(new Error(`memory_gate: free=${free}MiB rss=${proof.maxRssMiB}MiB heap=${proof.maxHeapMiB}MiB`), {safeCode: 'memory_gate'});
}
try {
  gate();
  const pins = JSON.parse(fs.readFileSync(path.join(packet, 'source-pins.json'), 'utf8'));
  for (const [name, digest] of Object.entries(pins.sources)) assert.equal(sha(fs.readFileSync(path.join(native, name))), digest);
  const frozenBytes = fs.readFileSync(pins.snapshot.path), frozen = JSON.parse(frozenBytes);
  assert.equal(sha(frozenBytes), pins.snapshot.sha256);
  const summaryBytes = fs.readFileSync(path.join(here, 'summary-readonly/retained-row-summary.txt'));
  assert.equal(sha(summaryBytes), '14342f91fe5168b64698ef0103acfb753048e88e9afb7a9485c2d6073672c55f');
  assert.equal(summaryBytes.toString('utf8'), frozen.template.summary.text);
  require('ts-node').register({transpileOnly: true, skipProject: true,
    compilerOptions: {module: 'CommonJS', target: 'ES2021', moduleResolution: 'node', esModuleInterop: true}});
  const {renderEnterpriseReportHtml} = require(path.join(native, 'services/reports/src/services/report-html.renderer.ts'));
  const {buildReportCharts} = require(path.join(native, 'services/reports/src/services/report-charts.ts'));
  const {createReportI18n} = require(path.join(native, 'services/reports/src/i18n/report-i18n.ts'));
  const cases = [['ar', frozen.template.meta.siteName], ['ar-long', 'Demo Site '.repeat(24).trim()]];
  for (const [name, label] of cases) {
    gate();
    const data = structuredClone(frozen.template);
    data.meta.siteName = label;
    const localeInput = {...data.meta.runContext, locale: 'ar'};
    const html = renderEnterpriseReportHtml({data, localeInput, charts: buildReportCharts(data, createReportI18n(localeInput))});
    for (const needle of ['<html lang="ar-EG" dir="rtl">', '<td>مطابقات مؤكدة</td><td>١</td>',
      '<td>عدد الملفات الحالي</td><td>١</td>', '2026-10-02T00:00:16.470Z', label])
      assert(html.includes(needle), `Native variation omitted ${needle}`);
    const ratio = '<bdi dir="ltr" style="unicode-bidi:isolate-override">٠ / ١</bdi>';
    assert.equal(html.split(ratio).length - 1, 2, 'Expected two isolated camera ratios');
    const restored = structuredClone(data);
    restored.meta.siteName = frozen.template.meta.siteName;
    assert.deepEqual(restored, frozen.template, 'Non-display frozen facts mutated');
    assert.deepEqual(data.meta.runContext, frozen.template.meta.runContext, 'Frozen run context mutated');
    gate();
    const output = `native-${name}-synthetic-20261008.html`;
    fs.writeFileSync(path.join(here, output), html, {flag: 'wx'});
    proof.variations.push({name, displayNameChars: label.length, displayNameSource: name === 'ar' ? 'Retained snapshot' : 'Existing Reports test fixture Demo Site repeated24',
      allowedChanges: name === 'ar' ? ['localeInput.locale'] : ['meta.siteName', 'localeInput.locale'],
      frozenFactsUnchanged: true, runContextUnchanged: true, cameraRatiosIsolated: 2, html: {output, bytes: Buffer.byteLength(html), sha256: sha(html)}});
  }
  assert.equal(sha(fs.readFileSync(pins.snapshot.path)), pins.snapshot.sha256);
  assert.equal(sha(fs.readFileSync(path.join(packet, 'candidate-current-09.pdf'))), '929d455e2adc5c3e21ea15c390112f376ca6559c44d30bbd68cfa608858adba1');
  gate(); proof.status = 'native_synthetic_ar_long_checks_passed';
} catch (error) {proof.status = error.safeCode === 'memory_gate' ? 'not_admitted' : 'failed'; proof.failure = error.message; process.exitCode = 1;
} finally {
  fs.writeFileSync(path.join(here, 'native-ar-long-variation-20261008.actual.json'), JSON.stringify(proof, null, 2), {flag: 'wx'});
  console.log(JSON.stringify(proof));
}
