import { request } from 'node:http';
import { createReportI18n } from '../i18n/report-i18n';
import { buildReportCharts } from './report-charts';
import { renderEnterpriseReportHtml } from './report-html.renderer';
import {
  getReportPdfFilename,
  stabilizeReportPdfData,
  type ReportLocaleInput,
  type ReportPdfData,
} from './report-pdf';
import type { ReportOperatorFacts, ReportOperatorFactValue } from './report-metrics';
import { displayResourceName, isTestReplay, operatorTerm, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { reportAlertTypeLabel } from './report-operator-labels';
import { forecastUnavailableText } from './report-forecast-renderer';
import { usesCustomerReportPresentation } from './report-customer-presentation';

export type ReportPdfSectionManifest = { key: string; title: string; fields: string[] };
export type ReportRendererMode = 'html_playwright' | 'pdfkit';

export const REPORT_RENDERER_UNAVAILABLE_HINT =
  'The isolated Reports printer container must listen on 127.0.0.1:7002 using the same Reports image and retained seccomp profile.';

const PDFKIT_DOWNGRADE_WARNING =
  'REPORT_RENDERER=pdfkit: emitting the reduced-fidelity PDFKit document. ' +
  'The enterprise HTML report design and its charts are NOT included in this PDF.';

export const REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY = [
  'People here now = latest valid direct reading for one named area.',
  'Latest movement = most recent entry and exit change at one boundary.',
  'Reporting-day totals = saved entries and exits for the site business day.',
  'Mall people estimate = opening balance + reporting-day entries - reporting-day exits.',
  'A real zero is shown as 0; missing or invalid owner data is shown as unavailable.',
  'Pre-cutover crossing history is sampled, can undercount, and is not auditable; it is excluded from verified people-count totals.',
] as const;

export function getReportPdfSectionManifest(_data: ReportPdfData): ReportPdfSectionManifest[] {
  return [
    {
      key: 'executive-summary',
      title: 'Executive Summary',
      fields: [
        'meta.reportId',
        'meta.siteName',
        'meta.siteLocation',
        'meta.generatedAt',
        'summary.status',
        'summary.text',
        'dataQuality',
        'topRisks',
        'recommendedActions',
      ],
    },
    {
      key: 'verified-people-counts',
      title: 'Verified People Counts',
      fields: ['operatorFacts', 'kpis.mallPeopleEstimate', 'kpis.totalEntries'],
    },
    ...(_data.forecast
      ? [
          {
            key: 'daily-detection-forecast',
            title: 'Daily Detection Forecast',
            fields: [
              'forecast.status',
              'forecast.scope',
              'forecast.method',
              'forecast.quality',
              'forecast.calibration',
              'forecast.heldOutCoverage',
              'forecast.forecast',
            ],
          },
        ]
      : []),
    {
      key: 'alerts-infrastructure',
      title: 'Alerts / Infrastructure',
      fields: [
        'alerts.total',
        'alerts.byCategory',
        'alerts.byType',
        'alerts.byZone',
        'analytics.anomalies',
        'analytics.offlineCameras',
        'analytics.systemUptimePct',
      ],
    },
    {
      key: 'methodology-caveats',
      title: 'Methodology / Caveats',
      fields: [
        'meta.window',
        'meta.dateFrom',
        'meta.dateTo',
        'meta.generatedAt',
        'meta.classification',
        'meta.locale',
        'meta.direction',
        'meta.runContext',
        'dataQuality',
        'visibility',
        'charts',
      ],
    },
  ];
}

export async function renderReportPdf({
  data,
  localeInput,
  onWarn,
}: {
  data: ReportPdfData;
  localeInput?: ReportLocaleInput;
  onWarn?: (message: string) => void;
}) {
  const report = stabilizeReportPdfData(data);
  const i18n = createReportI18n(localeInput ?? report.meta.runContext ?? report.meta);
  const filename = getReportPdfFilename(report.meta.reportId);

  if (resolveReportRendererMode() === 'pdfkit') {
    if (usesCustomerReportPresentation(report)) {
      throw new Error('The readable report requires the HTML printer so its PDF matches the preview. PDFKit cannot preserve this report.');
    }
    onWarn?.(PDFKIT_DOWNGRADE_WARNING);
    return { pdfBuffer: await renderLegacyReportPdf(report, i18n), filename };
  }

  const html = renderEnterpriseReportHtml({
    data: report,
    localeInput: localeInput ?? report.meta.runContext ?? report.meta,
    charts: buildReportCharts(report, i18n),
  });

  return { pdfBuffer: await printReportHtml(html), filename };
}

/**
 * Startup gate: proves the configured renderer can actually run in this image.
 *
 * Called once from `main.ts` before the microservice listens, so a renderer /
 * image mismatch surfaces as a failed pod rather than as thousands of quietly
 * wrong customer documents.
 */
export async function assertReportRendererAvailable(logger: {
  log: (message: string) => void;
  warn: (message: string) => void;
}): Promise<ReportRendererMode> {
  const mode = resolveReportRendererMode();

  if (mode === 'pdfkit') {
    logger.warn(PDFKIT_DOWNGRADE_WARNING);
    return mode;
  }

  try {
    await printReportHtml('<html><body>veyviz report renderer probe</body></html>');
  } catch (error) {
    throw new Error(
      `REPORT_RENDERER=playwright but the isolated printer cannot render a PDF: ${(error as Error).message}. ${REPORT_RENDERER_UNAVAILABLE_HINT}`,
    );
  }

  logger.log('Report renderer ready: enterprise HTML rendered to PDF by Chromium.');
  return mode;
}

export function resolveReportRendererMode(): ReportRendererMode {
  const value = process.env.REPORT_RENDERER?.trim().toLowerCase();
  return value === 'pdfkit' ? 'pdfkit' : 'html_playwright';
}

async function printReportHtml(html: string): Promise<Buffer> {
  const htmlBytes = Buffer.byteLength(html, 'utf8');
  if (!htmlBytes || htmlBytes > 2 * 1024 * 1024) throw new Error('Report HTML exceeds printer bounds');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const connection = request({
        hostname: '127.0.0.1',
        port: 7002,
        path: '/print',
        method: 'POST',
        headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': htmlBytes },
      }, (response) => {
        if (response.statusCode !== 200 || response.headers['content-type'] !== 'application/pdf') {
          response.destroy();
          reject(new Error(`Isolated report printer refused PDF (status ${response.statusCode})`));
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 16 * 1024 * 1024) {
            response.destroy(new Error('Printer PDF exceeds 16 MiB'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('aborted', () => reject(new Error('Printer PDF response was interrupted')));
        response.on('error', reject);
        response.on('end', () => {
          const pdf = Buffer.concat(chunks);
          if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-') {
            reject(new Error('Printer returned invalid PDF'));
          } else resolve(pdf);
        });
      });
      connection.on('error', reject);
      timeout = setTimeout(
        () => connection.destroy(new Error('Isolated report printer timed out after 25 seconds')),
        25000,
      );
      connection.end(html);
    });
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function renderLegacyReportPdf(
  report: ReportPdfData & { operatorFacts?: ReportOperatorFacts },
  i18n: ReturnType<typeof createReportI18n>,
): Promise<Buffer> {
  // pdfkit and its font machinery cost roughly 24 MB of resident memory and
  // 0.8s of startup to load, and this reduced-fidelity document is only ever
  // produced under REPORT_RENDERER=pdfkit. Production renders with Chromium, so
  // loading it at module scope charged every reports pod for a document it never
  // makes.
  const { default: PDFDocument } = await import('pdfkit');

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.info.Title = `Veyviz Intelligence Report - ${report.meta.reportId}`;
    doc.info.Author = 'Veyviz Edge Analytics Engine';
    doc.info.Subject = `Report ${report.meta.reportId}`;
    doc.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const writeSection = (title: string, lines: string[]) => {
      doc
        .font('Helvetica-Bold')
        .fontSize(16)
        .fillColor('#0a0f1e')
        .text(title, { continued: false });
      doc.moveDown(0.35);
      doc.font('Helvetica').fontSize(10).fillColor('#0f172a');
      for (const line of lines) {
        doc.text(line, { width: 520, lineGap: 3 });
      }
      doc.moveDown(0.5);
    };

    const siteName = displayResourceName(report.meta.siteName, 'site', i18n.locale);
    const summary = report.summary.text || 'No summary text was provided for this window.';

    const replay = isTestReplay(report.meta) || report.alerts.byType.some(entry => entry.testReplay === true);
    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0a0f1e').text(withTestReplay(siteName, replay));
    doc.font('Helvetica').fontSize(11).fillColor('#475569').text(i18n.strings.subtitle);
    doc.moveDown(0.5);
    doc.text(`Report ID: ${report.meta.reportId}`);
    doc.text(`Classification: ${report.meta.classification}`);
    doc.text(`Generated At: ${i18n.formatDateTime(report.meta.generatedAt)}`);
    doc.text(`Reporting Window: ${report.meta.window}`);
    if (report.meta.siteLocation) {
      doc.text(`Site Location: ${report.meta.siteLocation}`);
    }
    if (report.meta.preparedFor) {
      doc.text(`Prepared For: ${report.meta.preparedFor}`);
    }

    doc.moveDown();
    writeSection('Executive Summary', [report.summary.status, summary]);
    if (report.forecast) {
      const forecast = report.forecast;
      writeSection(
        'Daily Detection Forecast',
        forecast.status === 'available'
          ? [
              'Empirical ranges are not guaranteed coverage. Four held-out observations per horizon cannot establish 90% coverage.',
              `Source: ${forecast.scope.sourceRevision}; timezone: ${forecast.scope.timezone}`,
              ...forecast.forecast.map(
                (row) =>
                  `${row.day}: ${row.point} detections; empirical range ${row.lower} to ${row.upper}`,
              ),
              `Held-out mean absolute error: ${forecast.quality.candidateMae} detections.`,
            ]
          : [forecastUnavailableText(forecast, i18n.locale)],
      );
    }
    const boundary = report.operatorFacts?.boundaries[0];
    const factValue = (fact: ReportOperatorFactValue | undefined) =>
      fact?.status === 'available' && fact.value !== null
        ? i18n.formatCount(fact.value, '-')
        : 'Unavailable';
    writeSection('Key Metrics', [
      `Reporting-day Entries: ${factValue(boundary?.dayEntries)}`,
      `Mall People Estimate: ${factValue(boundary?.mallEstimate)}`,
      `Alerts: ${i18n.formatCount(report.alerts.total, '0')}`,
      `System Uptime: ${report.analytics.systemUptimePct === undefined ? '-' : `${i18n.formatPercent(report.analytics.systemUptimePct)}%`}`,
    ]);
    writeSection(
      'Verified People Counts',
      report.operatorFacts?.status === 'available'
        ? [
            ...(report.operatorFacts.reportingTime
              ? [
                  `Reporting day ${report.operatorFacts.reportingTime.businessDate} in ${report.operatorFacts.reportingTime.ianaTimezone}, starting at ${report.operatorFacts.reportingTime.businessDayStartsAt}`,
                ]
              : ['Reporting timezone and day start: Unavailable']),
            ...report.operatorFacts.areas.map(
              (area: ReportOperatorFacts['areas'][number]) =>
                `${area.label} - People here now: ${factValue(area.currentPeople)}`,
            ),
            ...report.operatorFacts.boundaries.flatMap(
              (item: ReportOperatorFacts['boundaries'][number]) => [
                `${item.label} - Mall people estimate: ${factValue(item.mallEstimate)} (opening balance + entries - exits)`,
                `${item.label} - Latest movement: Entries ${factValue(item.latestEntries)}, Exits ${factValue(item.latestExits)}`,
                `${item.label} - Reporting-day totals: Entries ${factValue(item.dayEntries)}, Exits ${factValue(item.dayExits)}`,
              ],
            ),
          ]
        : [
            report.operatorFacts?.reason === 'aggregate_operator_facts_not_supported'
              ? 'Verified people counts are provided for one site at a time. Select a site to view its available counts.'
              : 'Verified people-count data is unavailable for this report. It has not been replaced with zero.',
          ],
    );
    writeSection('Operational Highlights', [
      boundary
        ? `Mall people estimate ${factValue(boundary.mallEstimate)}; latest movement ${factValue(boundary.latestEntries)} in and ${factValue(boundary.latestExits)} out.`
        : 'Verified people counts are unavailable.',
      report.infrastructureNarrative,
    ]);

    const topRisks = report.topRisks.slice(0, 3);
    writeSection(
      'Top Risks',
      topRisks.length
        ? topRisks.map((item) => `${item.title}: ${item.detail}`)
        : ['No immediate risks were detected in the reporting window.'],
    );

    const actions = report.recommendedActions.slice(0, 4);
    writeSection(
      'Recommended Actions',
      actions.length
        ? actions.map((item) => `${item.priority} - ${item.owner}: ${item.action}`)
        : ['No immediate action is required. Continue routine monitoring and archive this report.'],
    );

    writeSection('Alerts and Infrastructure', [
      `Alert Breakdown: ${report.alerts.byCategory.map((entry) => `${operatorTerm(entry.category, i18n.locale)}=${entry.count}`).join(', ') || 'None'}`,
      ...report.alerts.byType.map(entry => `${reportAlertTypeLabel(entry, i18n.locale)}: ${i18n.formatCount(entry.count, '0')}`),
      `Offline Cameras: ${(report.analytics.offlineCameras ?? []).map((entry) => displayResourceName(entry.location, 'camera', i18n.locale)).join(', ') || 'None'}`,
      `Classification: ${report.meta.classification}`,
    ]);

    writeSection('Methodology & Caveats', [...REDUCED_FIDELITY_PEOPLE_COUNT_METHODOLOGY]);

    if (report.evidence?.sources.length) {
      writeSection('Evidence Appendix', [
        `Supported Claims: ${report.evidence.coverage.supported}`,
        `Partial Claims: ${report.evidence.coverage.partial}`,
        `Unavailable Claims: ${report.evidence.coverage.unavailable}`,
        ...report.evidence.sources.map((source) => {
          const supportedClaims = report.evidence?.claims
            .filter((claim) => claim.evidenceIds.includes(source.id))
            .map((claim) => claim.id)
            .join(', ');
          return `${source.id} - ${source.label} (${source.kind}, records: ${source.recordCount ?? '-'}) supports ${supportedClaims || 'no listed claims'}`;
        }),
      ]);
    }

    doc.end();
  });
}
