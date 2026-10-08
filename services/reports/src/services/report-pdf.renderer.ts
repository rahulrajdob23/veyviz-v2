import type { Browser } from 'playwright';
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

export type ReportPdfSectionManifest = { key: string; title: string; fields: string[] };
export type ReportRendererMode = 'html_playwright' | 'pdfkit';

export const REPORT_RENDERER_UNAVAILABLE_HINT =
  'Install a Chromium build in the reports image (Alpine: apk add chromium) and point ' +
  'PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH at it, or set the Helm runtime value ' +
  'report-renderer=pdfkit to accept the reduced-fidelity PDFKit document deliberately.';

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
    onWarn?.(PDFKIT_DOWNGRADE_WARNING);
    return { pdfBuffer: await renderLegacyReportPdf(report, i18n), filename };
  }

  const html = renderEnterpriseReportHtml({
    data: report,
    localeInput: localeInput ?? report.meta.runContext ?? report.meta,
    charts: buildReportCharts(report, i18n),
  });

  // No silent downgrade: a renderer that cannot run fails the report. Producing
  // the PDFKit document under REPORT_RENDERER=playwright shipped customers a
  // different document than the one this deployment claims to produce, with no
  // signal anywhere.
  let browser: Browser;
  try {
    browser = await launchReportBrowser();
  } catch (error) {
    throw new Error(
      `REPORT_RENDERER=playwright but Chromium could not be launched: ${(error as Error).message}. ${REPORT_RENDERER_UNAVAILABLE_HINT}`,
    );
  }

  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1600 },
      deviceScaleFactor: 1,
      javaScriptEnabled: false,
      offline: true,
      serviceWorkers: 'block',
    });
    await page.context().route('**/*', (route) => route.abort());
    await page.setContent(html, { waitUntil: 'load' });
    await page.emulateMedia({ media: 'print' });
    const pdfBuffer = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      tagged: true,
      outline: true,
    });
    return { pdfBuffer, filename };
  } finally {
    await browser.close();
  }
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

  let browser: Browser;
  try {
    browser = await launchReportBrowser();
  } catch (error) {
    throw new Error(
      `REPORT_RENDERER=playwright but this image cannot launch Chromium: ${(error as Error).message}. ${REPORT_RENDERER_UNAVAILABLE_HINT}`,
    );
  }

  try {
    const page = await browser.newPage({
      javaScriptEnabled: false,
      offline: true,
      serviceWorkers: 'block',
    });
    await page.context().route('**/*', (route) => route.abort());
    await page.setContent('<html><body>veyviz report renderer probe</body></html>', {
      waitUntil: 'load',
    });
    const probe = await page.pdf({ format: 'A4' });
    if (!probe.length) {
      throw new Error('the probe render produced an empty PDF');
    }
  } catch (error) {
    throw new Error(
      `REPORT_RENDERER=playwright but this image cannot render a PDF: ${(error as Error).message}. ${REPORT_RENDERER_UNAVAILABLE_HINT}`,
    );
  } finally {
    await browser.close();
  }

  logger.log('Report renderer ready: enterprise HTML rendered to PDF by Chromium.');
  return mode;
}

export function resolveReportRendererMode(): ReportRendererMode {
  const value = process.env.REPORT_RENDERER?.trim().toLowerCase();
  return value === 'pdfkit' ? 'pdfkit' : 'html_playwright';
}

async function launchReportBrowser(): Promise<Browser> {
  // playwright costs roughly 42 MB of resident memory and 0.5s to load. Only the
  // Chromium renderer needs it, so a pod running REPORT_RENDERER=pdfkit no longer
  // pays for a browser driver it never uses. Under the default Chromium renderer
  // this simply moves the same load to the startup probe a moment later.
  const { chromium } = await import('playwright');

  return chromium.launch({
    headless: true,
    // --disable-dev-shm-usage: Kubernetes gives a container a 64 MiB /dev/shm,
    // which Chromium overruns while laying out a full report page.
    chromiumSandbox: true,
    args: ['--disable-dev-shm-usage'],
    // Only allowlisted environment variables are inherited.
    env: {
      HOME: '/tmp',
      ...Object.fromEntries(
        ['PATH', 'SystemRoot', 'TEMP', 'TMP', 'LANG'].flatMap((name) =>
          process.env[name] === undefined ? [] : [[name, process.env[name]]],
        ),
      ),
    },
    executablePath:
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() ||
      process.env.CHROMIUM_PATH?.trim() ||
      undefined,
  });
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

    const siteName = report.meta.siteName || 'Site';
    const summary = report.summary.text || 'No summary text was provided for this window.';

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0a0f1e').text(siteName);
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
          : ['Forecast unavailable: complete owner history or accepted backtest is required.'],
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
            'Verified people-count data is unavailable for this report. It has not been replaced with zero.',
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
      `Alert Breakdown: ${report.alerts.byCategory.map((entry) => `${entry.category}=${entry.count}`).join(', ') || 'None'}`,
      `Offline Cameras: ${(report.analytics.offlineCameras ?? []).map((entry) => entry.location).join(', ') || 'None'}`,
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
