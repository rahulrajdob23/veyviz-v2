import type { createReportI18n } from '../i18n/report-i18n';
import type { ReportHtmlCharts } from './report-html.renderer';
import { REPORT_PDF_BRAND, type ReportPdfData } from './report-pdf';
import { ReportIncidentFactsSchema, type ReportIncidentFacts } from './report-incident-facts';

type ReportI18n = ReturnType<typeof createReportI18n>;
type ChartPoint = { label: string; value: number | null; time: number | null; endTime?: number };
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

/** Counts distinct incidents within each owner bucket, never traffic or people. */
export function buildReportIncidentChart(facts: ReportIncidentFacts | undefined, i18n: ReportI18n, timezone: string): string | undefined {
  const parsed = ReportIncidentFactsSchema.safeParse(facts);
  if (!parsed.success || !parsed.data.hourly?.length || !Number.isFinite(parsed.data.from) || !Number.isFinite(parsed.data.to) || parsed.data.to <= parsed.data.from) return undefined;
  if (parsed.data.hourly.some(row => !Number.isFinite(new Date(row.from).getTime()) || !Number.isFinite(new Date(row.to).getTime()) ||
    row.to <= row.from || row.to <= parsed.data.from || row.from >= parsed.data.to)) return undefined;
  const buckets = parsed.data.hourly.map(row => ({...row,from:Math.max(row.from,parsed.data.from),to:Math.min(row.to,parsed.data.to)})).sort((a, b) => a.from - b.from);
  if (buckets.some((row, index) => index > 0 && row.from < buckets[index - 1].to)) return undefined;
  const formatter = new Intl.DateTimeFormat(i18n.localeTag, {timeZone: timezone, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  const day = new Intl.DateTimeFormat(i18n.localeTag, {timeZone: timezone, month:'short',day:'numeric'});
  const clock = new Intl.DateTimeFormat(i18n.localeTag, {timeZone: timezone, hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  return barChartSvg(buckets.map(row => ({label: `${formatter.format(new Date(row.from))}–${day.format(row.from) === day.format(row.to) ? clock.format(row.to) : formatter.format(new Date(row.to))}`,
    value: row.incidentCount, time: row.from, endTime: row.to})), REPORT_PDF_BRAND.accent, i18n);
}

/** Missing readings remain gaps; a measured zero is valid evidence. */
function toChartPoints(entries: HourlySeries): ChartPoint[] {
  const points = entries.map((entry) => ({
    label: entry.hour,
    value: typeof entry.count === 'number' && Number.isFinite(entry.count) && entry.count >= 0 ? entry.count : null,
    time: chartTime(entry.hour),
  }));
  return points.some((point) => point.value !== null) ? points : [];
}

function chartTime(label: string): number | null {
  const clock = /^(\d{2}):(\d{2})$/.exec(label);
  if (clock) return Number(clock[1]) < 24 && Number(clock[2]) < 60 ? (Number(clock[1]) * 60 + Number(clock[2])) * 60_000 : null;
  // Require a full date; Date.parse accepts unrelated numeric labels as dates.
  if (!/^\d{4}-\d{2}-\d{2}T/.test(label)) return null;
  const value = Date.parse(label);
  return Number.isFinite(value) ? value : null;
}

function chartPositions(points: ChartPoint[]): { xs: number[]; band: number; gapAfter: Set<number>; timeKnown: boolean } {
  if (points.every(point => point.time !== null && point.endTime !== undefined && point.endTime > point.time)) {
    const from = points[0].time!, to = points[points.length - 1].endTime!, span = to - from;
    return {xs: points.map(point => PAD.left + ((point.time! + point.endTime!) / 2 - from) / span * PLOT_WIDTH),
      band: Math.min(...points.map(point => (point.endTime! - point.time!) / span * PLOT_WIDTH)), timeKnown: true,
      gapAfter: new Set(points.slice(1).flatMap((point, index) => point.time! > points[index].endTime! ? [index] : []))};
  }
  const timed = points.every(point => point.time !== null) && points.every((point, index) => index === 0 || point.time! > points[index - 1].time!);
  const steps = timed ? points.slice(1).map((point, index) => point.time! - points[index].time!) : [];
  const step = steps.length ? Math.min(...steps) : 1;
  const span = timed && points.length > 1 ? points[points.length - 1].time! - points[0].time! + step : points.length;
  const band = PLOT_WIDTH * (timed ? step : 1) / span;
  return {
    xs: points.map((point, index) => PAD.left + band / 2 + PLOT_WIDTH * (timed ? point.time! - points[0].time! : index) / span),
    band,
    // A timestamp jump cannot be presented as a continuous measured trend.
    gapAfter: new Set(timed ? steps.flatMap((value, index) => value > step * 1.01 ? [index] : []) : points.slice(1).map((_, index) => index)),
    timeKnown: timed,
  };
}

function barChartSvg(points: ChartPoint[], color: string, i18n: ReportI18n): string {
  const ticks = axisTicks(points);
  const positions = chartPositions(points);
  const barWidth = Math.max(1, positions.band * 0.62);
  const bars = points
    .map((point, index) => {
      if (point.value === null) return missingMark(positions.xs[index]);
      const height = scaleHeight(point.value, ticks);
      const x = positions.xs[index] - barWidth / 2;
      return `<rect x="${round(x)}" y="${round(PAD.top + PLOT_HEIGHT - height)}" width="${round(barWidth)}" height="${round(height)}" fill="${color}" rx="2"><title>${escapeSvgText(point.label)}: ${escapeSvgText(i18n.formatCount(point.value, '0'))}</title></rect>`;
    })
    .join('');

  return wrapSvg(`${gridAndAxes(points, ticks, i18n)}${bars}`);
}

function lineChartSvg(points: ChartPoint[], color: string, i18n: ReportI18n): string {
  const ticks = axisTicks(points);
  const positions = chartPositions(points);
  const segments: string[][] = [];
  let segment: string[] = [];
  const dots = points.map((point, index) => {
    if (point.value === null) {
      if (segment.length) segments.push(segment);
      segment = [];
      return missingMark(positions.xs[index]);
    }
    const x = round(positions.xs[index]);
    const y = round(PAD.top + PLOT_HEIGHT - scaleHeight(point.value, ticks));
    segment.push(`${x},${y}`);
    if (positions.gapAfter.has(index)) { segments.push(segment); segment = []; }
    return `<circle cx="${x}" cy="${y}" r="2.5" fill="${color}" />`;
  }).join('');
  if (segment.length) segments.push(segment);
  const lines = segments.filter(row => row.length > 1).map(row => `<polyline points="${row.join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />`).join('');
  return wrapSvg(`${gridAndAxes(points, ticks, i18n)}${lines}${dots}`);
}

function missingMark(x: number): string {
  return `<text x="${round(x)}" y="${PAD.top + PLOT_HEIGHT - 8}" text-anchor="middle" fill="#64748b" data-reading="missing">?</text>`;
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

  const stride = Math.ceil(points.length / (points.some(point => point.endTime !== undefined) ? 4 : MAX_X_LABELS));
  const positions = chartPositions(points);
  const labels = points
    .map((point, index) => {
      if (index % stride !== 0) {
        return '';
      }
      const x = positions.xs[index];
      return `<text x="${round(x)}" y="${PAD.top + PLOT_HEIGHT + 22}" text-anchor="middle" font-family="${AXIS_FONT}" font-size="12" fill="${REPORT_PDF_BRAND.muted}">${escapeSvgText(point.label)}</text>`;
    })
    .join('');

  const axis = `<line x1="${PAD.left}" y1="${PAD.top + PLOT_HEIGHT}" x2="${PAD.left + PLOT_WIDTH}" y2="${PAD.top + PLOT_HEIGHT}" stroke="#94a3b8" stroke-width="1" />`;
  const hasGaps = points.some(point => point.value === null) || positions.gapAfter.size > 0;
  const noteText = !positions.timeKnown && points.length > 1 ? i18n.locale === 'ar' ? 'الترتيب حسب المصدر؛ الفواصل الزمنية غير معروفة.' : 'Source order shown; elapsed time spacing is unknown.'
    : hasGaps ? i18n.locale === 'ar' ? '؟ أو انقطاع الخط = قراءة غير متاحة؛ ليس صفراً' : '? or a line break = unavailable reading; not zero' : '';
  const note = noteText ? `<text x="${PAD.left}" y="392" font-family="${AXIS_FONT}" font-size="11" fill="${REPORT_PDF_BRAND.muted}">${noteText}</text>` : '';
  return `${grid}${axis}${labels}${note}`;
}

/** Five gridlines on a whole-number step, since every series here is a count. */
function axisTicks(points: ChartPoint[]): number[] {
  const max = points.reduce((highest, point) => Math.max(highest, point.value ?? 0), 0);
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
