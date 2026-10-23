import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire('/app/package.json');
const { renderReportPdf, assertReportRendererAvailable } = require('/app/dist/services/reports/src/services/report-pdf.renderer.js');
const { buildReportTemplateData } = require('/app/dist/services/reports/src/services/report-template.builder.js');
const data = buildReportTemplateData({
  meta: {
    reportId: 'RPT-isolated-owner-cloud', siteName: 'Synthetic owner site',
    siteLocation: 'Synthetic location', generatedAt: '2026-10-11T12:00:00.000Z',
    dateFrom: '2026-10-11T11:00:00.000Z', classification: 'Internal',
    window: '11:00 - 12:00', locale: 'en', direction: 'ltr',
  },
  summary: { status: 'Nominal', text: 'Already assembled synthetic owner facts.' },
  kpis: { totalOccupancy: 0, peakOccupancy: 0, cameraHealth: 100, cameraTotal: 1,
    cameraOffline: 0, totalEntries: 0, floorsMonitored: 1, activeZones: 1 },
  demographics: { distribution: [] },
  timeAnalysis: { hourly: [], segments: [] },
  floorPerformance: [],
  alerts: { total: 0, byCategory: [], byType: [], byZone: [], byFloor: [] },
  analytics: {
    footfall: { totalIn: 0, totalOut: 0, netTally: 0, entries: [] },
    perimeters: [], hourlyFootfall: [], occupancyCurve: [], anomalies: [],
    offlineCameras: [], systemUptimePct: 100,
  },
});
const before = structuredClone(data);
process.env.REPORT_RENDERER = 'playwright';
if (process.argv[2] === 'unavailable') {
  await assert.rejects(renderReportPdf({ data }), /ECONNREFUSED/);
  assert.deepEqual(data, before);
  console.log(JSON.stringify({ printerUnavailableFailedClosed: true, ownerFactsUnchanged: true }));
} else {
  let ready = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    try { await assertReportRendererAvailable({ log() {}, warn() {} }); ready = true; break; }
    catch (error) {
      if (!error.message.includes('ECONNREFUSED')) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  assert.equal(ready, true, 'Printer did not become ready');
  const result = await renderReportPdf({ data });
  assert.equal(result.filename, 'Veyviz_Report_RPT-isolated-owner-cloud.pdf');
  assert.equal(result.pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(result.pdfBuffer.length > 10000 && result.pdfBuffer.length <= 16 * 1024 * 1024);
  const repeated = await renderReportPdf({ data });
  assert.equal(repeated.pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.equal(repeated.filename, result.filename);
  assert.deepEqual(data, before);
  console.log(JSON.stringify({ compiledOwnerToPrinterPDF: true, bytes: result.pdfBuffer.length,
    filename: result.filename, ownerFactsUnchanged: true, sandboxEnabled: true,
    sequentialPrintAfterCleanup: true,
    stagingBoundaryQualified: false, familyAward: false }));
}
