import type { createReportI18n } from '../i18n/report-i18n';
import type { ReportHtmlCharts } from './report-html.renderer';
import { REPORT_PDF_BRAND, type ReportPdfData } from './report-pdf';

type ReportI18n = ReturnType<typeof createReportI18n>;
type ChartPoint = { label: string; value: number };
type HourlySeries = ReadonlyArray<{ hour: string; count: number }>;

const CHART_WIDTH = 800;
const CHART_HEIGHT = 400;
const PAD = { top: 20, right: 24, bottom: 56, left: 72 };
const PLOT_WIDTH = CHART_WIDTH - PAD.left - PAD.right;
const PLOT_HEIGHT = CHART_HEIGHT - PAD.top - PAD.bottom;
const MAX_X_LABELS = 12;
const AXIS_FONT = 'Helvetica, Arial, sans-serif';

/**
 * Renders the report charts locally as SVG.
 *
 * These charts are drawn in-process on purpose. The previous implementation
 * POSTed the tenant's hourly entry and occupancy counts to the public
 * quickchart.io API to get a PNG back, which sent customer footfall data off
 * the platform on every report run. Nothing here touches the network.
 */
export function buildReportCharts(report: ReportPdfData, i18n: ReportI18n): ReportHtmlCharts {
  const charts: ReportHtmlCharts = {};

  const footfall = toChartPoints(report.analytics.hourlyFootfall);
  if (footfall.length) {
    charts.hourlyFootfall = barChartSvg(footfall, REPORT_PDF_BRAND.accent, i18n);
  }

  const occupancy = toChartPoints(report.analytics.occupancyCurve);
  if (occupancy.length) {
    charts.occupancyCurve = lineChartSvg(occupancy, REPORT_PDF_BRAND.blue, i18n);
  }

  return charts;
}

/** Empty unless at least one bucket is non-zero, so all-zero windows stay chartless. */
function toChartPoints(entries: HourlySeries): ChartPoint[] {
  const points = entries.map((entry) => ({
    label: entry.hour,
    value: Number.isFinite(entry.count) ? Math.max(0, entry.count) : 0,
  }));
  return points.some((point) => point.value > 0) ? points : [];
}

function barChartSvg(points: ChartPoint[], color: string, i18n: ReportI18n): string {
  const ticks = axisTicks(points);
  const band = PLOT_WIDTH / points.length;
  const barWidth = Math.max(1, band * 0.62);
  const bars = points
    .map((point, index) => {
      const height = scaleHeight(point.value, ticks);
      const x = PAD.left + index * band + (band - barWidth) / 2;
      return `<rect x="${round(x)}" y="${round(PAD.top + PLOT_HEIGHT - height)}" width="${round(barWidth)}" height="${round(height)}" fill="${color}" rx="2" />`;
    })
    .join('');

  return wrapSvg(`${gridAndAxes(points, ticks, i18n)}${bars}`);
}

function lineChartSvg(points: ChartPoint[], color: string, i18n: ReportI18n): string {
  const ticks = axisTicks(points);
  const band = PLOT_WIDTH / Math.max(1, points.length - 1 || 1);
  const coords = points.map((point, index) => ({
    x: PAD.left + (points.length === 1 ? PLOT_WIDTH / 2 : index * band),
    y: PAD.top + PLOT_HEIGHT - scaleHeight(point.value, ticks),
  }));

  const baseline = PAD.top + PLOT_HEIGHT;
  const first = coords[0];
  const last = coords[coords.length - 1];
  const path = coords.map((point) => `${round(point.x)},${round(point.y)}`).join(' ');
  const area = `<polygon points="${round(first.x)},${round(baseline)} ${path} ${round(last.x)},${round(baseline)}" fill="${color}" fill-opacity="0.18" />`;
  const line = `<polyline points="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />`;
  const dots = coords
    .map(
      (point) => `<circle cx="${round(point.x)}" cy="${round(point.y)}" r="2.5" fill="${color}" />`,
    )
    .join('');

  return wrapSvg(`${gridAndAxes(points, ticks, i18n)}${area}${line}${dots}`);
}

function gridAndAxes(points: ChartPoint[], ticks: number[], i18n: ReportI18n): string {
  const top = ticks[ticks.length - 1];
  const grid = ticks
    .map((tick) => {
      const y = PAD.top + PLOT_HEIGHT - (tick / top) * PLOT_HEIGHT;
      return (
        `<line x1="${PAD.left}" y1="${round(y)}" x2="${PAD.left + PLOT_WIDTH}" y2="${round(y)}" stroke="#e2e8f0" stroke-width="1" />` +
        `<text x="${PAD.left - 10}" y="${round(y + 4)}" text-anchor="end" font-family="${AXIS_FONT}" font-size="12" fill="${REPORT_PDF_BRAND.muted}">${escapeSvgText(i18n.formatCount(tick, '0'))}</text>`
      );
    })
    .join('');

  const stride = Math.ceil(points.length / MAX_X_LABELS);
  const band = PLOT_WIDTH / points.length;
  const labels = points
    .map((point, index) => {
      if (index % stride !== 0) {
        return '';
      }
      const x = PAD.left + index * band + band / 2;
      return `<text x="${round(x)}" y="${PAD.top + PLOT_HEIGHT + 22}" text-anchor="middle" font-family="${AXIS_FONT}" font-size="12" fill="${REPORT_PDF_BRAND.muted}">${escapeSvgText(point.label)}</text>`;
    })
    .join('');

  const axis = `<line x1="${PAD.left}" y1="${PAD.top + PLOT_HEIGHT}" x2="${PAD.left + PLOT_WIDTH}" y2="${PAD.top + PLOT_HEIGHT}" stroke="#94a3b8" stroke-width="1" />`;
  return `${grid}${axis}${labels}`;
}

/** Five gridlines on a whole-number step, since every series here is a count. */
function axisTicks(points: ChartPoint[]): number[] {
  const max = points.reduce((highest, point) => Math.max(highest, point.value), 0);
  const raw = Math.max(1, max) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    1,
    [1, 2, 5, 10].map((factor) => factor * magnitude).find((candidate) => candidate >= raw) ??
      10 * magnitude,
  );
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks: number[] = [];
  for (let value = 0; value <= top; value += step) {
    ticks.push(value);
  }
  return ticks;
}

function scaleHeight(value: number, ticks: number[]): number {
  const top = ticks[ticks.length - 1];
  return top <= 0 ? 0 : (Math.max(0, value) / top) * PLOT_HEIGHT;
}

function wrapSvg(body: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CHART_WIDTH}" height="${CHART_HEIGHT}" viewBox="0 0 ${CHART_WIDTH} ${CHART_HEIGHT}" role="img">` +
    `<rect width="${CHART_WIDTH}" height="${CHART_HEIGHT}" fill="${REPORT_PDF_BRAND.white}" />` +
    `${body}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
