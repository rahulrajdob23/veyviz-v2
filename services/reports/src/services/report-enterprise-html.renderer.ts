import { createReportI18n } from '../i18n/report-i18n';
import { stabilizeReportPdfData, type ReportLocaleInput, type ReportPdfData } from './report-pdf';

export type ReportHtmlCharts = { hourlyFootfall?: string; occupancyCurve?: string };
export type ReportHtmlRenderInput = {
  data: ReportPdfData;
  localeInput?: ReportLocaleInput;
  charts?: ReportHtmlCharts;
};

type Report = ReturnType<typeof stabilizeReportPdfData>;
type I18n = ReturnType<typeof createReportI18n>;
type Metric = { label: string; value: string; hint: string };

const PLACEHOLDERS = new Set(['', '-', '—', '–', 'n/a', 'na', 'none', 'unknown', 'not available']);
const CSS = `
:root{--bg:#f4f7fb;--surface:#fff;--surface-2:#f8fafc;--ink:#0f172a;--muted:#475569;--subtle:#94a3b8;--line:#dbe5ef;--good:#0f9f6e;--warn:#d97706;--bad:#dc2626;--shadow:0 8px 24px rgba(15,23,42,.08)}
*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:var(--bg);color:var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact}.report{width:min(1120px,calc(100vw - 32px));margin:24px auto 48px}.page{background:var(--surface);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);overflow:hidden;margin-bottom:24px;page-break-after:always}.page:last-child{page-break-after:auto}.page-inner{padding:28px 32px}.hero{background:radial-gradient(circle at top right,rgba(0,201,167,.16),transparent 36%),linear-gradient(135deg,#041426 0%,#071e3b 58%,#0a2447 100%);color:#fff;padding:28px 32px 24px}.hero-top{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;margin-bottom:22px}.eyebrow{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#7fe8d5;margin-bottom:10px}.hero h1{margin:0 0 8px;font-size:34px;line-height:1.08;letter-spacing:-.02em}.hero .subtitle{margin:0;font-size:15px;line-height:1.55;max-width:760px;color:#cbd5e1}.meta-stack{min-width:280px;display:grid;gap:12px}.meta-chip{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:12px 14px}.meta-label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#9fb6d1;margin-bottom:5px}.meta-value{font-size:14px;font-weight:700;color:#fff}.hero-bottom{display:grid;grid-template-columns:1.3fr .7fr;gap:18px}.summary-card,.quality-card{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:18px}.summary-card h2,.quality-card h2{margin:0 0 10px;font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#7fe8d5}.summary-card p{margin:0;font-size:15px;line-height:1.7;color:#e2e8f0}.quality-grid,.kpi-grid,.grid-2,.grid-3,.footnotes,.insight-strip,.mini-metrics{display:grid;gap:16px}.quality-grid{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:10px}.quality-stat{background:rgba(255,255,255,.06);border-radius:12px;padding:10px 12px}.q-label{font-size:11px;color:#aac3da;margin-bottom:4px;text-transform:uppercase;letter-spacing:.06em}.q-value{font-size:19px;font-weight:800;color:#fff}.banner{display:flex;justify-content:space-between;gap:12px;background:#eefbf7;border:1px solid #c7f1e6;border-radius:16px;padding:14px 16px;margin:22px 0 18px}.badge{display:inline-flex;align-items:center;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:800}.badge.good{background:#e8f8f2;color:var(--good);border:1px solid #b9ecd8}.badge.warn{background:#fff6e8;color:var(--warn);border:1px solid #f5d7a6}.badge.bad{background:#fff0f0;color:var(--bad);border:1px solid #f2b9b9}.badge.dark{background:#0b2343;color:#7fe8d5;border:1px solid #13345f}.section{margin-top:24px}.section-header{display:flex;justify-content:space-between;gap:12px;align-items:end;margin-bottom:14px}.section-title{margin:0;font-size:22px;line-height:1.2;letter-spacing:-.02em}.section-subtitle{margin:4px 0 0;font-size:13px;color:var(--muted)}.kpi-grid{grid-template-columns:repeat(6,minmax(0,1fr))}.grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}.grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}.footnotes{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi,.panel,.chart-card,.footnote-box{background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:0 4px 14px rgba(15,23,42,.04)}.kpi{padding:16px;min-height:116px}.kpi .label{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--subtle);margin-bottom:8px}.kpi .value{font-size:24px;font-weight:800;margin-bottom:8px}.kpi .hint{font-size:12px;line-height:1.5;color:var(--muted)}.panel{padding:18px}.panel h3{margin:0 0 10px;font-size:16px}.panel p{margin:0;font-size:13px;line-height:1.65;color:var(--muted)}.pill-row{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px}.pill{display:inline-flex;align-items:center;padding:8px 12px;border-radius:999px;background:var(--surface-2);border:1px solid var(--line);color:var(--muted);font-size:12px;font-weight:700}.chart-card{padding:16px}.chart-card h3{margin:0 0 12px;font-size:16px}.chart-frame{background:linear-gradient(180deg,#f8fafc 0%,#eef4f9 100%);border:1px solid #e2e8f0;border-radius:14px;padding:10px;min-height:260px;display:flex;align-items:center;justify-content:center}.chart-frame img{width:100%;height:auto;display:block;border-radius:12px}.insight-strip{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:12px}.insight-chip{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.i-title{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--subtle);margin-bottom:5px}.i-body{font-size:12px;line-height:1.55;color:var(--ink)}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:14px;background:var(--surface)}table{width:100%;border-collapse:collapse;min-width:680px}thead th{background:var(--surface-2);color:var(--muted);text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:12px 14px;border-bottom:1px solid var(--line)}tbody td{padding:12px 14px;border-bottom:1px solid #e8eef5;font-size:13px;vertical-align:top}tbody tr:last-child td{border-bottom:none}.list{margin:0;padding-left:18px}.list li{margin:0 0 10px;line-height:1.55}.list strong{display:block;margin-bottom:2px;color:var(--ink)}.list small{display:block;color:var(--muted);font-size:12px}.mini-metric{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.mm-label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--subtle);margin-bottom:4px}.mm-value{font-size:18px;font-weight:800;color:var(--ink)}.divider{margin:14px 0;border-top:1px solid var(--line)}.callout{background:#f8fafc;border:1px solid var(--line);border-radius:14px;padding:14px 16px;color:var(--muted);font-size:13px;line-height:1.6}.callout.positive{background:#eefbf7;border-color:#c7f1e6;color:#14532d}.footnote-box{padding:16px}.footnote-box h4{margin:0 0 10px;font-size:14px;text-transform:uppercase;letter-spacing:.07em;color:#06203f}.footer{margin-top:18px;display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--muted);font-size:12px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;color:var(--ink)}@media print{body{background:#fff}.report{width:100%;margin:0}.page{break-after:page;box-shadow:none;border-radius:0;border:none}.page:last-child{break-after:auto}}@media (max-width:1080px){.hero-top,.hero-bottom,.kpi-grid,.grid-2,.grid-3,.footnotes,.insight-strip,.mini-metrics{grid-template-columns:1fr}.hero-top,.hero-bottom{display:grid}.meta-stack{min-width:0}}
`;

function normalize(value: unknown) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return PLACEHOLDERS.has(normalized.toLowerCase()) ? null : normalized;
}

function escapeHtml(value: unknown) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character] ??
      character,
  );
}

function escapeAttr(value: string) {
  return escapeHtml(value);
}

function escapeMultiline(value: string) {
  return escapeHtml(value).replace(/\n/g, '<br />');
}

function count(i18n: I18n, value: number | undefined | null) {
  return i18n.formatCount(value, '-');
}

function pct(i18n: I18n, value: number | undefined | null) {
  return value === undefined || value === null || Number.isNaN(value)
    ? '-'
    : `${i18n.formatPercent(value)}%`;
}

function human(value: string | undefined) {
  const normalized = normalize(value);
  return normalized
    ? normalized.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    : 'Unknown';
}

function formatDateTime(i18n: I18n, value: string | undefined | null) {
  return value ? i18n.formatDateTime(value) : '-';
}

function formatTimeRange(
  i18n: I18n,
  from: string | undefined | null,
  to: string | undefined | null,
) {
  return from || to ? i18n.formatTimeRange(from ?? undefined, to ?? undefined) : '-';
}

function panel(title: string, body: string) {
  return `<div class="panel"><h3>${escapeHtml(title)}</h3>${body}</div>`;
}

function renderTable(headers: string[], rows: string[][]) {
  return rows.length
    ? `<div class="table-wrap"><table><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeMultiline(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '';
}

function tableSection(title: string, subtitle: string, headers: string[], rows: string[][]) {
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(title)}</h2><p class="section-subtitle">${escapeHtml(subtitle)}</p></div></div>${renderTable(headers, rows)}</div>`;
}

function chartCard(title: string, src: string, chips: Array<{ title: string; body: string }>) {
  return `<div class="chart-card"><h3>${escapeHtml(title)}</h3><div class="chart-frame"><img src="${escapeAttr(src)}" alt="${escapeAttr(title)} chart" /></div><div class="insight-strip">${chips.map((chip) => `<div class="insight-chip"><div class="i-title">${escapeHtml(chip.title)}</div><div class="i-body">${escapeMultiline(chip.body)}</div></div>`).join('')}</div></div>`;
}

function metricCard(metric: Metric) {
  return `<article class="kpi"><div class="label">${escapeHtml(metric.label)}</div><div class="value">${escapeHtml(metric.value)}</div><div class="hint">${escapeHtml(metric.hint)}</div></article>`;
}

function metricStat(label: string, value: string) {
  return `<div class="quality-stat"><div class="q-label">${escapeHtml(label)}</div><div class="q-value">${escapeHtml(value)}</div></div>`;
}

function compactMetric(label: string, value: string, hint: string) {
  return `<article class="kpi" style="min-height:90px;"><div class="label">${escapeHtml(label)}</div><div class="value">${escapeHtml(value)}</div><div class="hint">${escapeHtml(hint)}</div></article>`;
}

function miniMetric(metric: Metric) {
  return `<div class="mini-metric"><div class="mm-label">${escapeHtml(metric.label)}</div><div class="mm-value">${escapeHtml(metric.value)}</div></div>`;
}

function metaChip(label: string, value: string | null | undefined, mono = false) {
  return value
    ? `<div class="meta-chip"><div class="meta-label">${escapeHtml(label)}</div><div class="meta-value${mono ? ' mono' : ''}">${escapeHtml(value)}</div></div>`
    : '';
}

function footer(left: string, right: string) {
  return `<div class="footer"><div>${escapeHtml(left)}</div><div class="mono">${escapeHtml(right)}</div></div>`;
}

function badge(quality: Report['dataQuality']) {
  return `<span class="badge ${quality.tone}">${escapeHtml(`${quality.coveragePct}% data coverage`)}</span>`;
}

function banner(quality: Report['dataQuality']) {
  return `<div class="banner"><div><strong>Report Confidence: ${escapeHtml(quality.label)}</strong><br /><span>${escapeHtml(quality.description)}</span></div>${badge(quality)}</div>`;
}

function sectionHeader(title: string, subtitle: string, extra = '') {
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(title)}</h2><p class="section-subtitle">${escapeHtml(subtitle)}</p></div>${extra}</div></div>`;
}

function renderItems(items: Array<{ title: string; detail: string }>) {
  return `<ol class="list">${items.map((item) => `<li><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.detail)}</small></li>`).join('')}</ol>`;
}

function renderActions(items: Array<{ action: string; owner: string; priority: string }>) {
  return `<ol class="list">${items.map((item) => `<li><strong>${escapeHtml(item.action)}</strong><small>Owner: ${escapeHtml(item.owner)} · Priority: ${escapeHtml(item.priority)}</small></li>`).join('')}</ol>`;
}

function buildMetrics(report: Report, i18n: I18n): Metric[] {
  return [
    {
      label: i18n.strings.kpi.totalFacilityEntries,
      value: count(i18n, report.kpis.totalEntries ?? report.analytics.footfall.totalIn),
      hint: 'Visitors captured in the report window',
    },
    {
      label: i18n.strings.kpi.peakHourlyFlow,
      value: `${count(i18n, report.kpis.peakOccupancy)} at ${normalize(report.kpis.peakTime) ?? normalize(report.analytics.footfall.peakHour) ?? 'peak'}`,
      hint: 'Peak occupancy and peak hour',
    },
    {
      label: i18n.strings.kpi.avgTrueOccupancy,
      value: count(i18n, report.kpis.totalOccupancy),
      hint: 'Latest occupancy snapshot at report end',
    },
    {
      label: i18n.strings.labels.totalAlerts,
      value: count(i18n, report.alerts.total),
      hint: 'All alert events in the selected window',
    },
    {
      label: i18n.strings.kpi.camerasOnline,
      value: `${count(i18n, Math.max(0, (report.kpis.cameraTotal ?? 0) - (report.kpis.cameraOffline ?? 0)))} / ${count(i18n, report.kpis.cameraTotal)}`,
      hint: 'Across the monitored camera estate',
    },
    {
      label: i18n.strings.kpi.systemUptime,
      value: pct(i18n, report.kpis.cameraHealth ?? report.analytics.systemUptimePct),
      hint: 'Across the monitored camera estate',
    },
  ];
}

function buildRisks(report: Report, i18n: I18n) {
  const items: Array<{ title: string; detail: string }> = [];
  const anomaly = report.analytics.anomalies[0];
  if (anomaly) {
    items.push({
      title: `${normalize(anomaly.severity)?.toUpperCase() ?? 'ANOMALY'} at ${normalize(anomaly.time) ?? 'unknown time'}`,
      detail: normalize(anomaly.message) ?? 'Not available',
    });
  }
  if ((report.analytics.offlineCameras ?? []).length) {
    items.push({
      title: 'Offline Cameras',
      detail: `${count(i18n, report.analytics.offlineCameras!.length)} cameras are offline. First affected asset: ${normalize(report.analytics.offlineCameras![0].location) ?? human(report.analytics.offlineCameras![0].cameraId)}.`,
    });
  }
  return items;
}

function buildActions(report: Report, i18n: I18n) {
  const items: Array<{ action: string; owner: string; priority: string }> = [];
  if (report.analytics.anomalies.length)
    items.push({
      action: i18n.strings.email.actionInvestigateAnomalies,
      owner: 'Security',
      priority: 'High',
    });
  if ((report.analytics.offlineCameras ?? []).length)
    items.push({
      action: i18n.strings.email.actionRestoreOfflineCameras,
      owner: 'Infrastructure',
      priority: 'High',
    });
  return items;
}

function buildZoneRows(report: Report, i18n: I18n) {
  return (report.zonePerformanceRows ?? [])
    .map((entry) => [
      normalize(entry.name) ?? human(entry.name),
      normalize(entry.status) ?? entry.status,
      count(i18n, entry.flow),
      normalize(entry.peakPeriod) ?? '-',
      normalize(entry.insight) ?? '-',
    ])
    .filter((row) => hasTrafficSignal(row));
}

function buildFloorRows(report: Report, i18n: I18n) {
  return report.floorPerformance
    .map((floor) => [
      normalize(floor.floor) ?? human(floor.floor),
      count(i18n, floor.totalCount),
      count(i18n, floor.peakCount),
      normalize(floor.peakPeriod) ?? '-',
      count(i18n, floor.segments.morning),
      count(i18n, floor.segments.afternoon),
      count(i18n, floor.segments.evening),
      normalize(floor.topZone) ?? human(floor.topZone),
    ])
    .filter((row) => hasTrafficSignal(row));
}

function buildOfflineRows(report: Report) {
  return (report.analytics.offlineCameras ?? []).map((entry) => [
    normalize(entry.location) ?? human(entry.cameraId),
    normalize(entry.location) ?? human(entry.cameraId),
    normalize(entry.lastHeartbeat) ?? '-',
    'Offline',
  ]);
}

function hasTrafficSignal(row: string[]) {
  return row.some((cell, index) => {
    const normalized = normalize(cell) ?? '';
    if (index === 0) return Boolean(normalized);
    if (index === 1) return !['covered', 'stable'].includes(normalized.toLowerCase());
    return normalized !== '0' && normalized !== '0.0%' && normalized !== '-';
  });
}

function hasData(items: Array<{ count: number }>) {
  return items.some((item) => item.count > 0);
}

function topEntry(report: Report, i18n: I18n) {
  return report.topEntryLocation
    ? `${report.topEntryLocation.name} (${count(i18n, report.topEntryLocation.totalIn)})`
    : '';
}

function trafficSummary(report: Report, i18n: I18n) {
  const peak = normalize(report.analytics.footfall.peakHour);
  return peak
    ? `Traffic concentrated around ${peak}, with ${count(i18n, report.analytics.footfall.totalIn)} entries and ${count(i18n, report.analytics.footfall.totalOut)} exits in the window.`
    : 'Traffic data is available, but no clear peak hour was identified.';
}

function alertSummary(report: Report, i18n: I18n) {
  return report.topAlertCategory
    ? `${count(i18n, report.topAlertCategory.count)} ${report.topAlertCategory.name} alert events were recorded in this reporting window.`
    : report.alerts.total
      ? `${count(i18n, report.alerts.total)} alert events were recorded in the selected window.`
      : 'No alerts were recorded in the selected window.';
}

function infrastructureSummary(report: Report, i18n: I18n, rowsOffline: string[][]) {
  const offline = report.analytics.offlineCameras ?? [];
  const uptime = report.analytics.systemUptimePct ?? report.kpis.cameraHealth;
  if (offline.length) {
    return `${count(i18n, offline.length)} cameras are offline. First affected asset: ${rowsOffline[0]?.[0] ?? normalize(offline[0].location) ?? human(offline[0].cameraId)}.`;
  }
  if (uptime !== undefined && uptime < 95) {
    return `Camera uptime is at ${pct(i18n, uptime)} and should be reviewed.`;
  }
  return 'All cameras are healthy and no urgent infrastructure issues were recorded.';
}

function footnote(title: string, lines: string[]) {
  return `<div class="footnote-box"><h4>${escapeHtml(title)}</h4><ul class="list">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul></div>`;
}

function methodology() {
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">Methodology & Caveats</h2><p class="section-subtitle">This page keeps the report enterprise-grade and trustworthy.</p></div></div><div class="footnotes">${footnote('Metric Semantics', ['Current Occupancy = latest snapshot at report end.', 'Peak Occupancy = highest site occupancy observed in the report window.', 'Total Entries = sum of footfall entry events in the report window.'])}${footnote('Rendering Rules', ['Hide empty charts and zero-only leaderboards.', 'Never show placeholder metrics such as hardcoded dwell time.', 'Rename internal system labels to operator-facing names before display.'])}</div></div>`;
}

function evidenceAppendix(report: Report) {
  const evidence = report.evidence;
  if (!evidence || evidence.sources.length === 0) {
    return '';
  }
  const claimByEvidence = new Map<string, string[]>();
  for (const claim of evidence.claims) {
    for (const evidenceId of claim.evidenceIds) {
      const ids = claimByEvidence.get(evidenceId) ?? [];
      ids.push(`${claim.id}: ${claim.text}`);
      claimByEvidence.set(evidenceId, ids);
    }
  }

  const sourceRows = evidence.sources.map((source) => [
    source.id,
    source.label,
    source.kind,
    source.recordCount === undefined ? '-' : String(source.recordCount),
    claimByEvidence.get(source.id)?.join('\n') ?? '-',
  ]);
  const warningRows = evidence.warnings.length
    ? `<div class="callout">${escapeHtml(evidence.warnings.join(' '))}</div>`
    : '';

  return `<div class="section"><div class="section-header"><div><h2 class="section-title">Evidence Appendix</h2><p class="section-subtitle">Source registry and claim ledger for high-value report statements.</p></div><span class="badge ${evidence.coverage.unavailable ? 'warn' : 'good'}">${escapeHtml(`${evidence.coverage.supported} supported claims`)}</span></div>${renderTable(['Evidence ID', 'Source', 'Kind', 'Records', 'Supports'], sourceRows)}${warningRows}</div>`;
}

export function renderEnterpriseReportHtml(input: ReportHtmlRenderInput): string {
  const report = stabilizeReportPdfData(input.data);
  const i18n = createReportI18n(input.localeInput ?? report.meta.runContext ?? report.meta);
  const quality = report.dataQuality ?? buildDataQuality(report);
  const alertTotals = report.alertTotals ?? buildAlertTotals(report);
  const metrics = buildMetrics(report, i18n);
  const risks = (report.topRisks ?? []).length ? report.topRisks : buildRisks(report, i18n);
  const actions = (report.recommendedActions ?? []).length
    ? report.recommendedActions
    : buildActions(report, i18n);
  const zoneRows = buildZoneRows(report, i18n);
  const floorRows = buildFloorRows(report, i18n);
  const offlineRows = buildOfflineRows(report);
  const alertRows = (report.alerts.byType ?? []).map((entry) => [
    human(entry.type),
    count(i18n, entry.count),
  ]);
  const anomalyRows = report.analytics.anomalies.slice(0, 5).map((entry) => ({
    title: normalize(entry.message) ?? 'Not available',
    detail: `${normalize(entry.severity)?.toUpperCase() ?? 'UNKNOWN'} - ${normalize(entry.time) ?? 'unknown time'}`,
  }));
  const charts = input.charts ?? {};
  const cards = `${
    hasData(report.analytics.hourlyFootfall) && charts.hourlyFootfall
      ? chartCard('Hourly Footfall', charts.hourlyFootfall, [
          {
            title: 'Peak Hour',
            body: normalize(report.analytics.footfall.peakHour) ?? 'No peak hour identified',
          },
          { title: 'Top Entry Location', body: topEntry(report, i18n) || 'No entry data' },
          { title: 'Footfall Note', body: trafficSummary(report, i18n) },
        ])
      : ''
  }${
    hasData(report.analytics.occupancyCurve) && charts.occupancyCurve
      ? chartCard('Occupancy Trend', charts.occupancyCurve, [
          {
            title: 'Peak Occupancy',
            body: `${count(i18n, report.kpis.peakOccupancy)} at ${normalize(report.kpis.peakTime) ?? normalize(report.analytics.footfall.peakHour) ?? 'peak'}`,
          },
          { title: 'Current Occupancy', body: count(i18n, report.kpis.totalOccupancy) },
          { title: 'Occupancy Note', body: 'Occupancy trend data is present for this window.' },
        ])
      : ''
  }`;
  const riskActionSection = [
    risks.length ? panel('Top Risks & Exceptions', renderItems(risks)) : '',
    actions.length ? panel('Recommended Actions', renderActions(actions)) : '',
  ]
    .filter(Boolean)
    .join('');

  return [
    '<!doctype html>',
    `<html lang="${escapeAttr(i18n.localeTag)}" dir="${escapeAttr(i18n.direction)}">`,
    '<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Veyviz Intelligence Report</title><style>',
    CSS,
    '</style></head><body><div class="report">',
    '<section class="page">',
    `<div class="hero"><div class="hero-top"><div><div class="eyebrow">Veyviz Intelligence Report</div><h1>${escapeHtml((normalize(report.meta.siteName) ?? 'Site') + ' Operations, Security & Infrastructure Report')}</h1><p class="subtitle">${escapeHtml(i18n.strings.subtitle)}</p></div><div class="meta-stack">${metaChip('Reporting Window', normalize(report.meta.window) ?? formatTimeRange(i18n, report.meta.dateFrom, report.meta.dateTo ?? report.meta.generatedAt))}${metaChip('Report ID', normalize(report.meta.reportId), true)}${metaChip('Prepared For', normalize(report.meta.preparedFor) ?? i18n.strings.preparedForFallback)}</div></div><div class="hero-bottom"><div class="summary-card"><h2>Executive Summary</h2><p>${escapeMultiline(normalize(report.summary.text) ?? 'No summary text was provided for this window.')}</p></div><div class="quality-card"><h2>Data Quality Snapshot</h2><div class="quality-grid">${[metricStat('Camera Health', pct(i18n, report.kpis.cameraHealth ?? report.analytics.systemUptimePct)), metricStat('Offline Cameras', count(i18n, report.kpis.cameraOffline)), metricStat('Floors Monitored', count(i18n, report.kpis.floorsMonitored)), metricStat('Active Zones', count(i18n, report.kpis.activeZones))].join('')}</div></div></div></div>`,
    '<div class="page-inner">',
    banner(quality),
    sectionHeader(
      'Key Metrics at a Glance',
      'Only show metrics that are valid for the current report window.',
      `<span class="badge dark">${escapeHtml(normalize(report.meta.classification) ?? 'CONFIDENTIAL / INTERNAL')}</span>`,
    ),
    `<div class="kpi-grid">${metrics.map(metricCard).join('')}</div>`,
    sectionHeader(
      'Operational Highlights',
      'Human-readable takeaways placed before the detailed tables.',
    ),
    `<div class="grid-3">${[panel('Traffic', `<p>${escapeMultiline(trafficSummary(report, i18n))}</p>`), panel('Alerts', `<p>${escapeMultiline(alertSummary(report, i18n))}</p>`), panel('Infrastructure', `<p>${escapeMultiline(infrastructureSummary(report, i18n, offlineRows))}</p>`)].join('')}</div>`,
    riskActionSection ? `<div class="section grid-2">${riskActionSection}</div>` : '',
    footer(
      `Generated ${formatDateTime(i18n, report.meta.generatedAt)} - Site ${normalize(report.meta.siteName) ?? 'Site'}${normalize(report.meta.siteLocation) ? ` - ${normalize(report.meta.siteLocation)}` : ''}`,
      report.meta.reportId,
    ),
    '</div></section>',
    !cards && !zoneRows.length && !floorRows.length
      ? ''
      : [
          '<section class="page"><div class="page-inner">',
          sectionHeader(
            'Traffic & Occupancy',
            'Charts should be hidden automatically when the dataset is empty.',
            `<div class="pill-row"><span class="pill">Entries: ${escapeHtml(count(i18n, report.analytics.footfall.totalIn))}</span><span class="pill">Exits: ${escapeHtml(count(i18n, report.analytics.footfall.totalOut))}</span><span class="pill">Net: ${escapeHtml(count(i18n, report.analytics.footfall.netTally))}</span></div>`,
          ),
          cards ? `<div class="grid-2">${cards}</div>` : '',
          zoneRows.length
            ? tableSection(
                'Zone Performance',
                'Do not render raw camera or perimeter identifiers without a human label.',
                ['Zone', 'Status', 'Flow', 'Peak Period', 'Insight'],
                zoneRows,
              )
            : '',
          floorRows.length
            ? tableSection(
                'Floor Performance',
                'Current, peak, and time-segment values should use clearly labeled semantics.',
                [
                  'Floor',
                  'Current',
                  'Peak',
                  'Peak Time',
                  'Morning',
                  'Afternoon',
                  'Evening',
                  'Top Zone',
                ],
                floorRows,
              )
            : '',
          footer('Traffic & Occupancy', report.meta.reportId),
          '</div></section>',
        ].join(''),
    [
      '<section class="page"><div class="page-inner">',
      sectionHeader(
        'Alerts, Anomalies & Infrastructure',
        'Make security and infrastructure sections compact and decision-oriented.',
        report.alerts.total
          ? `<span class="badge ${report.alertTone}">${escapeHtml(`${count(i18n, report.alerts.total)} alerts in window`)}</span>`
          : '',
      ),
      `<div class="grid-2">${[
        panel(
          'Alert Breakdown',
          `<div class="mini-metrics">${[miniMetric({ label: 'Operational', value: count(i18n, alertTotals.operational), hint: '' }), miniMetric({ label: 'Suspicious', value: count(i18n, alertTotals.suspicious), hint: '' }), miniMetric({ label: 'Unclassified', value: count(i18n, alertTotals.unclassified), hint: '' })].join('')}</div>${alertRows.length ? `<div class="divider"></div>${renderTable(['Alert Type', 'Count'], alertRows)}` : ''}`,
        ),
        panel(
          'Priority Anomalies',
          anomalyRows.length
            ? renderItems(anomalyRows)
            : '<div class="callout positive">No priority anomalies were recorded in this report window.</div>',
        ),
      ].join('')}</div>`,
      '<div class="section">',
      sectionHeader('Infrastructure Health', 'Keep this section brief when the estate is healthy.'),
      `<div class="grid-2">${[
        panel(
          'Camera Availability Summary',
          `<div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));">${[compactMetric('Online', count(i18n, Math.max(0, (report.kpis.cameraTotal ?? 0) - (report.kpis.cameraOffline ?? 0))), 'Cameras currently healthy'), compactMetric('Offline', count(i18n, report.kpis.cameraOffline), 'Requires operator attention'), compactMetric('Availability', pct(i18n, report.analytics.systemUptimePct ?? report.kpis.cameraHealth), 'Across all cameras in scope')].join('')}</div>`,
        ),
        panel(
          'Operator Note',
          `<div class="callout">${escapeMultiline(infrastructureSummary(report, i18n, offlineRows))}</div>`,
        ),
      ].join('')}</div>`,
      offlineRows.length
        ? `<div style="margin-top:16px;">${tableSection('Offline Cameras', 'Do not show internal IDs unless no human label exists.', ['Camera', 'Location', 'Last Heartbeat', 'Status'], offlineRows)}</div>`
        : '',
      '</div>',
      methodology(),
      evidenceAppendix(report),
      footer('Generated automatically by Veyviz Edge Analytics Engine', report.meta.reportId),
      '</div></section>',
      '</div></body></html>',
    ].join(''),
  ].join('');
}

function buildAlertTotals(report: Report) {
  const operational =
    report.alerts.byCategory.find(
      (entry) => normalize(entry.category)?.toLowerCase() === 'operational',
    )?.count ?? 0;
  const suspicious =
    report.alerts.byCategory.find(
      (entry) => normalize(entry.category)?.toLowerCase() === 'suspicious',
    )?.count ?? 0;
  const categorized = report.alerts.byCategory.reduce((sum, entry) => sum + entry.count, 0);
  return { operational, suspicious, unclassified: Math.max(0, report.alerts.total - categorized) };
}

function buildDataQuality(report: Report) {
  const signals = [
    Boolean(normalize(report.summary.text)),
    hasKpiSignal(report.kpis),
    report.analytics.footfall.entries.length > 0 || report.analytics.hourlyFootfall.length > 0,
    report.analytics.occupancyCurve.length > 0 || report.floorPerformance.length > 0,
    report.alerts.byCategory.length > 0 ||
      report.alerts.byType.length > 0 ||
      report.alerts.byZone.length > 0,
    report.kpis.cameraTotal !== undefined ||
      report.kpis.cameraHealth !== undefined ||
      (report.analytics.offlineCameras?.length ?? 0) > 0,
  ];
  const coveragePct = Math.round((signals.filter(Boolean).length / signals.length) * 100);
  if (coveragePct >= 80)
    return {
      label: 'Complete',
      description: 'Core report sections were populated for this reporting window.',
      coveragePct,
      tone: 'good' as const,
    };
  if (coveragePct >= 50)
    return {
      label: 'Partial',
      description: 'Some report sections were omitted because the window had sparse data.',
      coveragePct,
      tone: 'warn' as const,
    };
  return {
    label: 'Limited',
    description: 'Only a limited portion of the report had usable data in this window.',
    coveragePct,
    tone: 'bad' as const,
  };
}

function hasKpiSignal(kpis: Report['kpis']) {
  return (
    kpis.totalOccupancy !== undefined ||
    kpis.peakOccupancy !== undefined ||
    kpis.peakTime !== undefined ||
    kpis.cameraHealth !== undefined ||
    kpis.cameraTotal !== undefined ||
    kpis.cameraOffline !== undefined ||
    kpis.totalEntries !== undefined ||
    kpis.floorsMonitored !== undefined ||
    kpis.activeZones !== undefined
  );
}
