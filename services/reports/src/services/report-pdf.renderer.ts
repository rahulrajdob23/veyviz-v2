import PDFDocument from 'pdfkit';
import { chromium } from 'playwright';
import { createReportI18n } from '../i18n/report-i18n';
import { renderEnterpriseReportHtml, type ReportHtmlCharts } from './report-html.renderer';
import {
  REPORT_PDF_BRAND,
  getReportPdfFilename,
  stabilizeReportPdfData,
  type ReportLocaleInput,
  type ReportPdfData,
} from './report-pdf';

type ReportPdfChart = { title: string; buffer: Buffer };
export type ReportPdfChartBuilder = (
  title: string,
  config: Record<string, unknown>,
) => Promise<ReportPdfChart>;

export type ReportPdfSectionManifest = { key: string; title: string; fields: string[] };
type ReportRendererMode = 'html_playwright' | 'pdfkit';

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
      key: 'traffic-occupancy',
      title: 'Traffic / Occupancy',
      fields: [
        'kpis.totalEntries',
        'kpis.peakOccupancy',
        'kpis.totalOccupancy',
        'analytics.footfall',
        'analytics.hourlyFootfall',
        'analytics.occupancyCurve',
        'zonePerformanceRows',
        'floorPerformance',
      ],
    },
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
  buildChart,
  onWarn,
}: {
  data: ReportPdfData;
  localeInput?: ReportLocaleInput;
  buildChart: ReportPdfChartBuilder;
  onWarn?: (message: string) => void;
}) {
  const report = stabilizeReportPdfData(data);
  const i18n = createReportI18n(localeInput ?? report.meta.runContext ?? report.meta);

  if (resolveRendererMode() === 'pdfkit') {
    onWarn?.('REPORT_RENDERER=pdfkit: using the legacy PDFKit fallback renderer');
    return {
      pdfBuffer: await renderLegacyReportPdf(report, i18n),
      filename: getReportPdfFilename(report.meta.reportId),
    };
  }

  const charts = await buildCharts(report, i18n, buildChart, onWarn);
  const html = renderEnterpriseReportHtml({
    data: report,
    localeInput: localeInput ?? report.meta.runContext ?? report.meta,
    charts,
  });

  try {
    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      executablePath:
        process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() ||
        process.env.CHROMIUM_PATH?.trim() ||
        undefined,
    });
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1600 },
        deviceScaleFactor: 1,
      });
      await page.setContent(html, { waitUntil: 'load' });
      await page.emulateMedia({ media: 'print' });
      const pdfBuffer = await page.pdf({
        format: 'A4',
        printBackground: true,
        preferCSSPageSize: true,
      });
      return { pdfBuffer, filename: getReportPdfFilename(report.meta.reportId) };
    } finally {
      await browser.close();
    }
  } catch (error) {
    onWarn?.(
      `Playwright PDF rendering failed; falling back to PDFKit: ${(error as Error).message}`,
    );
    return {
      pdfBuffer: await renderLegacyReportPdf(report, i18n),
      filename: getReportPdfFilename(report.meta.reportId),
    };
  }
}

async function buildCharts(
  report: ReportPdfData,
  i18n: ReturnType<typeof createReportI18n>,
  buildChart: ReportPdfChartBuilder,
  onWarn?: (message: string) => void,
): Promise<ReportHtmlCharts> {
  const charts: ReportHtmlCharts = {};
  const makeChart = async (title: string, config: Record<string, unknown>) => {
    try {
      const { buffer } = await buildChart(title, config);
      return `data:image/png;base64,${buffer.toString('base64')}`;
    } catch (error) {
      onWarn?.(`Chart rendering failed: ${(error as Error).message}`);
      return undefined;
    }
  };

  if (hasChartData(report.analytics.hourlyFootfall)) {
    charts.hourlyFootfall = await makeChart(i18n.strings.charts.hourlyFootfallDistribution, {
      type: 'bar',
      data: {
        labels: report.analytics.hourlyFootfall.map((entry) => entry.hour),
        datasets: [
          {
            label: i18n.strings.kpi.visitorsThroughMainEntries,
            data: report.analytics.hourlyFootfall.map((entry) => entry.count),
            backgroundColor: REPORT_PDF_BRAND.accent,
          },
        ],
      },
      options: { plugins: { legend: { display: false } } },
    });
  }

  if (hasChartData(report.analytics.occupancyCurve)) {
    charts.occupancyCurve = await makeChart(i18n.strings.charts.occupancyCurve, {
      type: 'line',
      data: {
        labels: report.analytics.occupancyCurve.map((entry) => entry.hour),
        datasets: [
          {
            label: i18n.strings.kpi.avgTrueOccupancy,
            data: report.analytics.occupancyCurve.map((entry) => entry.count),
            borderColor: REPORT_PDF_BRAND.blue,
            backgroundColor: `${REPORT_PDF_BRAND.blue}33`,
            fill: true,
          },
        ],
      },
      options: { plugins: { legend: { display: false } }, elements: { point: { radius: 2 } } },
    });
  }

  return charts;
}

function resolveRendererMode(): ReportRendererMode {
  const value = process.env.REPORT_RENDERER?.trim().toLowerCase();
  return value === 'pdfkit' ? 'pdfkit' : 'html_playwright';
}

function renderLegacyReportPdf(
  report: ReportPdfData,
  i18n: ReturnType<typeof createReportI18n>,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 36, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.info.Title = `Veyviz Intelligence Report - ${report.meta.reportId}`;
    doc.info.Author = 'Veyviz Edge Analytics Engine';
    doc.info.Subject = `Report ${report.meta.reportId}`;
    doc.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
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
    writeSection('Key Metrics', [
      `Total Entries: ${i18n.formatCount(report.kpis.totalEntries ?? report.analytics.footfall.totalIn, '0')}`,
      `Peak Occupancy: ${i18n.formatCount(report.kpis.peakOccupancy, '0')}`,
      `Current Occupancy: ${i18n.formatCount(report.kpis.totalOccupancy, '0')}`,
      `Alerts: ${i18n.formatCount(report.alerts.total, '0')}`,
      `System Uptime: ${report.analytics.systemUptimePct === undefined ? '-' : `${i18n.formatPercent(report.analytics.systemUptimePct)}%`}`,
    ]);
    writeSection('Operational Highlights', [
      report.trafficInsight,
      report.occupancyInsight,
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

    writeSection('Methodology & Caveats', [
      'Current Occupancy = latest snapshot at report end.',
      'Peak Occupancy = highest site occupancy observed in the report window.',
      'Empty charts and zero-only leaderboards are omitted from the final report.',
    ]);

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

function hasChartData(items: ReadonlyArray<{ count: number }>) {
  return items.some((entry) => Number.isFinite(entry.count) && entry.count > 0);
}
