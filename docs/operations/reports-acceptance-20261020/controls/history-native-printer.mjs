// Current native image/printer over the approved isolated real-owner history output; Cloud only.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const require = createRequire('/app/package.json'), root = '/proof';
const service = '/app/dist/services/reports/src/services/';
const { renderReportPdf, assertReportRendererAvailable } = require(service + 'report-pdf.renderer.js');
const { renderEnterpriseReportHtml } = require(service + 'report-html.renderer.js');
const { renderDetectionForecast } = require(service + 'report-forecast-renderer.js');
const { buildReportCharts } = require(service + 'report-charts.js');
const { stabilizeReportPdfData } = require(service + 'report-pdf.js');
const { createReportI18n } = require('/app/dist/services/reports/src/i18n/report-i18n.js');
const sha = value => createHash('sha256').update(value).digest('hex');
process.env.REPORT_RENDERER = 'playwright';
let ready = false;
for (let attempt = 0; attempt < 20; attempt++) {
  try { await assertReportRendererAvailable({ log() {}, warn() {} }); ready = true; break; }
  catch (error) { if (!error.message.includes('ECONNREFUSED')) throw error; await new Promise(done => setTimeout(done, 500)); }
}
assert(ready, 'CURRENT_NATIVE_PRINTER_NOT_READY');
for (const locale of ['en', 'ar']) {
  const bytes = readFileSync(`${root}/r17-${locale}.data.json`), data = JSON.parse(bytes), before = structuredClone(data);
  const source = JSON.parse(readFileSync(`${root}/r17-${locale}.actual.json`));
  assert.equal(source.dataSha256, sha(bytes)); assert.equal(source.fabricatedCheckpoint, false);
  assert.equal(source.checkpoint.historyValid, true); assert.equal(source.firstTransaction.revision, 1);
  assert.deepEqual(data.forecast, source.forecast); assert.equal(data.forecast.status, 'unavailable');
  assert.equal(data.forecast.reason, 'history_coverage_insufficient'); assert.deepEqual(data.forecast.forecast, []);
  const explanation = locale === 'ar' ? 'التوقع غير متاح' : 'Forecast unavailable';
  const fragment = renderDetectionForecast(data.forecast, locale); assert(fragment.includes(explanation)); assert(!fragment.includes('<table>'));
  const context = data.meta.runContext, report = stabilizeReportPdfData(data), i18n = createReportI18n(context);
  const html = renderEnterpriseReportHtml({ data: report, localeInput: context, charts: buildReportCharts(report, i18n) });
  assert(html.includes(explanation)); const pdf = await renderReportPdf({ data, localeInput: context });
  assert.deepEqual(data, before); assert.equal(pdf.pdfBuffer.subarray(0, 5).toString(), '%PDF-');
  assert(pdf.pdfBuffer.length > 10000 && pdf.pdfBuffer.length <= 16 * 1024 * 1024);
  writeFileSync(`${root}/r17-${locale}.native.html`, html); writeFileSync(`${root}/r17-${locale}.pdf`, pdf.pdfBuffer);
  writeFileSync(`${root}/r17-${locale}.pdf.actual.json`, JSON.stringify({ kind: 'current-native-printer-over-approved-real-short-history', locale,
    image: 'asia-south1-docker.pkg.dev/veyviz-staging/veyviz/reports-service@sha256:e0b98e28d091f9cf2a96ea7b8b2010a9e4702bc83fcf73be6fcec91d3014e17a',
    dataSha256: sha(bytes), sourceHTMLSha256: sha(readFileSync(`${root}/r17-${locale}.html`)), nativeHTMLSha256: sha(html),
    pdfSha256: sha(pdf.pdfBuffer), bytes: pdf.pdfBuffer.length, reason: data.forecast.reason, localizedNativeExplanationPresent: true,
    inputGraphUnchanged: true, pdfTextFactsCompared: false, stagingRequest: false, newSourceImageProof: false, familyAward: false,
    limitation: 'Current image may differ in unrelated label/quality copy; whole HTML equality is not asserted. Root must inspect actual PDF text/visual output.' }));
}
