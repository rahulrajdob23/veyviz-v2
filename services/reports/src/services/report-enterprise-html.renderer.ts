import { createReportI18n } from '../i18n/report-i18n';
import { escapeHtml } from '../utils/html';
import { stabilizeReportPdfData, type ReportLocaleInput, type ReportPdfData } from './report-pdf';
import type { ReportOperatorFactValue, ReportOperatorFacts } from './report-metrics';
import type { ReportIncidentFacts, ReportIncidentSnapshot } from './report-incident-facts';
import type { SiteReportFacts } from './report-site-facts';

export type ReportHtmlCharts = { hourlyFootfall?: string; occupancyCurve?: string };
export type ReportHtmlRenderInput = {
  data: ReportPdfData;
  localeInput?: ReportLocaleInput;
  charts?: ReportHtmlCharts;
};

type Report = ReturnType<typeof stabilizeReportPdfData>;
type ReportWithOperatorFacts = Report & { operatorFacts?: ReportOperatorFacts };
type ReportCoverage = { sourceAvailability?: Record<string, string> };

function siteFactsSection(report: Report, i18n: I18n) {
  const facts = (report as Report & { siteFacts?: SiteReportFacts }).siteFacts;
  if (!facts) return '';
  return panel(
    'Site-wide source facts',
    `<p>${escapeHtml(`Site ${facts.scope.siteId}; ${facts.scope.cameraIds.length} registered cameras. Window ${new Date(facts.scope.from).toISOString()} to ${new Date(facts.scope.to).toISOString()}. Captured ${facts.capturedAt}.`)}</p>` +
      Object.entries(facts.sources)
        .map(
          ([name, source]) =>
            `<h3>${escapeHtml(human(name))} — ${escapeHtml(human(source.status))}</h3><p>${escapeHtml(source.reason)} ${escapeHtml(source.timeBasis)}</p>` +
            (source.metrics
              ? renderTable(
                  ['Metric', 'Value'],
                  Object.entries(source.metrics).map(([key, value]) => [
                    human(key),
                    count(i18n, value),
                  ]),
                )
              : ''),
        )
        .join(''),
  );
}

function getSystemHealthFacts(report: Report) {
  return (report as Report & { siteFacts?: SiteReportFacts }).siteFacts?.sources.systemHealth;
}

function systemUptime(report: Report) {
  const historical = report.analytics.systemUptimePct;
  return historical ?? (getSystemHealthFacts(report) ? undefined : report.kpis.cameraHealth);
}

function cameraOnlineMetric(report: Report, i18n: I18n) {
  const health = getSystemHealthFacts(report);
  if (health) {
    const metrics = health.metrics;
    if (!metrics || health.status === 'unavailable') {
      return {
        value: 'Unavailable',
        hint: 'Site camera health was unavailable when this report ran.',
      };
    }
    return {
      value: `${count(i18n, metrics.onlineCameras)} / ${count(i18n, metrics.configuredCameras)}`,
      hint: `${human(health.status)} snapshot: ${count(i18n, metrics.degradedCameras)} degraded, ${count(i18n, metrics.confirmedOfflineCameras)} confirmed offline, ${count(i18n, metrics.unreportedCameras)} unreported.`,
    };
  }
  return {
    value: `${count(i18n, Math.max(0, (report.kpis.cameraTotal ?? 0) - (report.kpis.cameraOffline ?? 0)))} / ${count(i18n, report.kpis.cameraTotal)}`,
    hint: 'Legacy camera summary; current site health was not captured.',
  };
}

function incidentHistory(report: Report, i18n: I18n) {
  const facts = (
    report as Report & {
      incidentFacts?: ReportIncidentFacts & { reportSnapshot?: ReportIncidentSnapshot };
    }
  ).incidentFacts;
  if (!facts) return '';
  const snapshot = facts.reportSnapshot;
  const timezone = snapshot?.timezone ?? facts.timezone ?? 'UTC';
  const labels = i18n.strings.incidentHistory;
  const dateTime = new Intl.DateTimeFormat(i18n.localeTag, {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'longOffset',
  });
  const formatTimestamp = (value: number) => dateTime.format(new Date(value));
  const freshness = snapshot?.freshness;
  const snapshotRows = snapshot
    ? [
        [
          labels.alertsSnapshot,
          snapshot.completeness === 'complete' ? labels.complete : labels.partial,
        ],
        [
          labels.capturedAt,
          snapshot.capturedAt && !Number.isNaN(Date.parse(snapshot.capturedAt))
            ? formatTimestamp(Date.parse(snapshot.capturedAt))
            : labels.timeNotSupplied,
        ],
        [labels.reportTimezone, timezone],
        [
          labels.window,
          `${formatTimestamp(snapshot.scope.from)} – ${formatTimestamp(snapshot.scope.to)}`,
        ],
        [labels.cameras, count(i18n, snapshot.scope.cameraIds.length)],
        [
          labels.hourlyBuckets,
          snapshot.buckets.hourly === 'available' ? labels.available : labels.unavailable,
        ],
        [
          labels.dailyBuckets,
          snapshot.buckets.daily === 'available' ? labels.available : labels.unavailable,
        ],
        [
          labels.frozenRevisions,
          i18n.formatMessage(labels.revisionRange, {
            from: count(i18n, snapshot.journalCursor.fromRevision),
            through: count(i18n, snapshot.journalCursor.throughRevision),
          }),
        ],
        [
          labels.legacyAlertCoverage,
          snapshot.journalCursor.baselineComplete
            ? labels.baselineComplete
            : labels.baselineIncomplete,
        ],
        [
          labels.projectionFreshness,
          freshness
            ? freshness.status === 'current'
              ? labels.current
              : labels.recomputed
            : labels.freshnessUnavailable,
        ],
        [
          labels.checkedAt,
          freshness
            ? formatTimestamp(Date.parse(freshness.checkedAt))
            : labels.freshnessUnavailable,
        ],
        [
          labels.ownerRevision,
          freshness ? count(i18n, freshness.ownerRevision) : labels.freshnessUnavailable,
        ],
        [
          labels.recoveryReason,
          freshness
            ? freshness.recoveryReason
              ? labels.bucketProjectionMismatch
              : labels.noRecovery
            : labels.freshnessUnavailable,
        ],
        ...(snapshot.missingData?.includes('alerts_baseline_incomplete')
          ? [[labels.missingData, labels.alertsBaselineIncomplete]]
          : []),
      ]
    : [];
  const snapshotNote = snapshot ? renderTable([labels.field, labels.value], snapshotRows) : '';
  return (
    snapshotNote +
    (['hourly', 'daily'] as const)
      .map((period) => {
        const rows = facts[period];
        if (!rows) return '';
        return panel(
          `${labels[period]} (${timezone})`,
          `<p>${escapeHtml(labels.distinctIncidentNote)}</p>${renderTable(
            [labels.bucketStart, labels.incidents, labels.detections],
            rows.map((row) => [
              formatTimestamp(row.from),
              count(i18n, row.incidentCount),
              count(i18n, row.detectionCount),
            ]),
          )}`,
        );
      })
      .join('')
  );
}
type I18n = ReturnType<typeof createReportI18n>;
type Metric = { label: string; value: string; hint: string };

const PLACEHOLDERS = new Set(['', '-', '—', '–', 'n/a', 'na', 'none', 'unknown', 'not available']);
const SAMPLED_CROSSING_CAVEAT =
  'Pre-cutover crossing history is sampled, can undercount, and is not auditable.';
const CSS = `
:root{--bg:#f4f7fb;--surface:#fff;--surface-2:#f8fafc;--ink:#0f172a;--muted:#475569;--subtle:#94a3b8;--line:#dbe5ef;--good:#0f9f6e;--warn:#d97706;--bad:#dc2626;--shadow:0 8px 24px rgba(15,23,42,.08)}
*{box-sizing:border-box}body{margin:0;font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:var(--bg);color:var(--ink);-webkit-print-color-adjust:exact;print-color-adjust:exact}.report{width:min(1120px,calc(100vw - 32px));margin:24px auto 48px}.page{background:var(--surface);border:1px solid var(--line);border-radius:22px;box-shadow:var(--shadow);overflow:hidden;margin-bottom:24px;page-break-after:always}.page:last-child{page-break-after:auto}.page-inner{padding:28px 32px}.hero{background:radial-gradient(circle at top right,rgba(0,201,167,.16),transparent 36%),linear-gradient(135deg,#041426 0%,#071e3b 58%,#0a2447 100%);color:#fff;padding:28px 32px 24px}.hero-top{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;margin-bottom:22px}.eyebrow{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#7fe8d5;margin-bottom:10px}.hero h1{margin:0 0 8px;font-size:34px;line-height:1.08;letter-spacing:-.02em}.hero .subtitle{margin:0;font-size:15px;line-height:1.55;max-width:760px;color:#cbd5e1}.meta-stack{min-width:280px;display:grid;gap:12px}.meta-chip{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:14px;padding:12px 14px}.meta-label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#9fb6d1;margin-bottom:5px}.meta-value{font-size:14px;font-weight:700;color:#fff}.hero-bottom{display:grid;grid-template-columns:1.3fr .7fr;gap:18px}.summary-card,.quality-card{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:18px;padding:18px}.summary-card h2,.quality-card h2{margin:0 0 10px;font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:#7fe8d5}.summary-card p{margin:0;font-size:15px;line-height:1.7;color:#e2e8f0}.quality-grid,.kpi-grid,.grid-2,.grid-3,.footnotes,.insight-strip,.mini-metrics{display:grid;gap:16px}.quality-grid{grid-template-columns:repeat(2,minmax(0,1fr));margin-top:10px}.quality-stat{background:rgba(255,255,255,.06);border-radius:12px;padding:10px 12px}.q-label{font-size:11px;color:#aac3da;margin-bottom:4px;text-transform:uppercase;letter-spacing:.06em}.q-value{font-size:19px;font-weight:800;color:#fff}.banner{display:flex;justify-content:space-between;gap:12px;background:#eefbf7;border:1px solid #c7f1e6;border-radius:16px;padding:14px 16px;margin:22px 0 18px}.badge{display:inline-flex;align-items:center;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:800}.badge.good{background:#e8f8f2;color:var(--good);border:1px solid #b9ecd8}.badge.warn{background:#fff6e8;color:var(--warn);border:1px solid #f5d7a6}.badge.bad{background:#fff0f0;color:var(--bad);border:1px solid #f2b9b9}.badge.dark{background:#0b2343;color:#7fe8d5;border:1px solid #13345f}.section{margin-top:24px}.section-header{display:flex;justify-content:space-between;gap:12px;align-items:end;margin-bottom:14px}.section-title{margin:0;font-size:22px;line-height:1.2;letter-spacing:-.02em}.section-subtitle{margin:4px 0 0;font-size:13px;color:var(--muted)}.kpi-grid{grid-template-columns:repeat(6,minmax(0,1fr))}.grid-2{grid-template-columns:repeat(2,minmax(0,1fr))}.grid-3{grid-template-columns:repeat(3,minmax(0,1fr))}.footnotes{grid-template-columns:repeat(2,minmax(0,1fr))}.kpi,.panel,.chart-card,.footnote-box{background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:0 4px 14px rgba(15,23,42,.04)}.kpi{padding:16px;min-height:116px}.kpi .label{font-size:11px;text-transform:uppercase;letter-spacing:.07em;color:var(--subtle);margin-bottom:8px}.kpi .value{font-size:24px;font-weight:800;margin-bottom:8px}.kpi .hint{font-size:12px;line-height:1.5;color:var(--muted)}.panel{padding:18px}.panel h3{margin:0 0 10px;font-size:16px}.panel p{margin:0;font-size:13px;line-height:1.65;color:var(--muted)}.pill-row{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:16px}.pill{display:inline-flex;align-items:center;padding:8px 12px;border-radius:999px;background:var(--surface-2);border:1px solid var(--line);color:var(--muted);font-size:12px;font-weight:700}.chart-card{padding:16px}.chart-card h3{margin:0 0 12px;font-size:16px}.chart-frame{background:linear-gradient(180deg,#f8fafc 0%,#eef4f9 100%);border:1px solid #e2e8f0;border-radius:14px;padding:10px;min-height:260px;display:flex;align-items:center;justify-content:center}.chart-frame img{width:100%;height:auto;display:block;border-radius:12px}.insight-strip{grid-template-columns:repeat(3,minmax(0,1fr));margin-top:12px}.insight-chip{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.i-title{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--subtle);margin-bottom:5px}.i-body{font-size:12px;line-height:1.55;color:var(--ink)}.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:14px;background:var(--surface)}table{width:100%;border-collapse:collapse;min-width:680px}thead th{background:var(--surface-2);color:var(--muted);text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.06em;padding:12px 14px;border-bottom:1px solid var(--line)}tbody td{padding:12px 14px;border-bottom:1px solid #e8eef5;font-size:13px;vertical-align:top}tbody tr:last-child td{border-bottom:none}.list{margin:0;padding-left:18px}.list li{margin:0 0 10px;line-height:1.55}.list strong{display:block;margin-bottom:2px;color:var(--ink)}.list small{display:block;color:var(--muted);font-size:12px}.mini-metric{background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.mm-label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--subtle);margin-bottom:4px}.mm-value{font-size:18px;font-weight:800;color:var(--ink)}.divider{margin:14px 0;border-top:1px solid var(--line)}.callout{background:#f8fafc;border:1px solid var(--line);border-radius:14px;padding:14px 16px;color:var(--muted);font-size:13px;line-height:1.6}.callout.positive{background:#eefbf7;border-color:#c7f1e6;color:#14532d}.footnote-box{padding:16px}.footnote-box h4{margin:0 0 10px;font-size:14px;text-transform:uppercase;letter-spacing:.07em;color:#06203f}.footer{margin-top:18px;display:flex;justify-content:space-between;gap:12px;align-items:center;color:var(--muted);font-size:12px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;color:var(--ink)}@media print{body{background:#fff}.report{width:100%;margin:0}.page{break-after:page;box-shadow:none;border-radius:0;border:none}.page:last-child{break-after:auto}}@media (max-width:1080px){.hero-top,.hero-bottom,.kpi-grid,.grid-2,.grid-3,.footnotes,.insight-strip,.mini-metrics{grid-template-columns:1fr}.hero-top,.hero-bottom{display:grid}.meta-stack{min-width:0}}
`;

function normalize(value: unknown) {
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\s+/g, ' ').trim();
  return PLACEHOLDERS.has(normalized.toLowerCase()) ? null : normalized;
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
    ? normalized
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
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
  const boundary = (report as ReportWithOperatorFacts).operatorFacts?.boundaries[0];
  const cameraOnline = cameraOnlineMetric(report, i18n);
  return [
    {
      label: i18n.locale === 'ar' ? 'دخول يوم التقارير' : 'Reporting-day entries',
      value: operatorFactValue(boundary?.dayEntries, i18n),
      hint:
        i18n.locale === 'ar'
          ? 'إجمالي الدخول المحفوظ ليوم العمل المبيّن'
          : 'Saved entry total for the reporting day shown',
    },
    {
      label: i18n.locale === 'ar' ? 'تقدير الأشخاص في المركز' : 'Mall people estimate',
      value: operatorFactValue(boundary?.mallEstimate, i18n),
      hint:
        i18n.locale === 'ar'
          ? 'الرصيد الافتتاحي + الدخول − الخروج'
          : 'Opening balance + entries - exits',
    },
    {
      label: i18n.strings.labels.totalAlerts,
      value: count(i18n, report.alerts.total),
      hint: 'Grouped incidents with detections in the selected window',
    },
    {
      label: i18n.strings.kpi.camerasOnline,
      value: cameraOnline.value,
      hint: cameraOnline.hint,
    },
    {
      label: i18n.strings.kpi.systemUptime,
      value: pct(i18n, systemUptime(report)),
      hint: 'Historical uptime; unavailable without historical data',
    },
  ];
}

function operatorFactValue(fact: ReportOperatorFactValue | undefined, i18n: I18n) {
  return fact?.status === 'available' && fact.value !== null
    ? count(i18n, fact.value)
    : i18n.locale === 'ar'
      ? 'غير متاح'
      : 'Unavailable';
}

function operatorFactsSection(report: Report, i18n: I18n) {
  const copy =
    i18n.locale === 'ar'
      ? {
          title: 'تعداد الأشخاص الموثّق',
          subtitle:
            'لقطة حالية موثّقة، منفصلة عن فترة الاتجاه المحددة في التقرير. تُعرض القراءات والحركة والإجماليات بتسميات منفصلة.',
          unavailable:
            'بيانات تعداد الأشخاص الموثّقة غير متاحة لهذا التقرير. لم يتم عرض الصفر بدلًا منها.',
          reportingDay: 'يوم التقارير',
          starts: 'يبدأ في',
          current: 'الأشخاص الموجودون الآن',
          direct: 'قراءة مباشرة للمنطقة',
          estimate: 'تقدير الأشخاص في المركز',
          method: 'الرصيد الافتتاحي + الدخول − الخروج',
          latest: 'أحدث حركة عبر الخط',
          totals: 'إجماليات يوم التقارير',
          entries: 'دخول',
          exits: 'خروج',
        }
      : {
          title: 'Verified people counts',
          subtitle:
            'Current verified snapshot, separate from the selected report trend period. Direct readings, latest movement, and saved totals are labelled separately.',
          unavailable:
            'Verified people-count data is unavailable for this report. It has not been replaced with zero.',
          reportingDay: 'Reporting day',
          starts: 'starts at',
          current: 'People here now',
          direct: 'Direct area reading',
          estimate: 'Mall people estimate',
          method: 'Opening balance + entries - exits',
          latest: 'Latest movement across the line',
          totals: 'Reporting-day totals',
          entries: 'Entries',
          exits: 'Exits',
        };

  const facts = (report as ReportWithOperatorFacts).operatorFacts;
  if (!facts || facts.status === 'unavailable') {
    return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(copy.title)}</h2><p class="section-subtitle">${escapeHtml(copy.subtitle)}</p></div></div><div class="callout">${escapeHtml(copy.unavailable)}</div></div>`;
  }

  const reportingTime = facts.reportingTime
    ? `<div class="callout"><strong>${escapeHtml(copy.reportingDay)}:</strong> ${escapeHtml(facts.reportingTime.businessDate)} · ${escapeHtml(facts.reportingTime.ianaTimezone)} · ${escapeHtml(copy.starts)} ${escapeHtml(facts.reportingTime.businessDayStartsAt)}</div>`
    : `<div class="callout">${escapeHtml(copy.unavailable)}</div>`;
  const areaCards = facts.areas.map((area: ReportOperatorFacts['areas'][number]) =>
    panel(
      area.label,
      `<div class="mini-metric"><div class="mm-label">${escapeHtml(copy.current)}</div><div class="mm-value">${escapeHtml(operatorFactValue(area.currentPeople, i18n))}</div></div><p style="margin-top:10px">${escapeHtml(copy.direct)}</p>`,
    ),
  );
  const boundaryCards = facts.boundaries.map(
    (boundary: ReportOperatorFacts['boundaries'][number]) =>
      panel(
        boundary.label,
        `<div class="mini-metrics">${miniMetric({ label: copy.estimate, value: operatorFactValue(boundary.mallEstimate, i18n), hint: copy.method })}${miniMetric({ label: copy.latest, value: `${copy.entries} ${operatorFactValue(boundary.latestEntries, i18n)} · ${copy.exits} ${operatorFactValue(boundary.latestExits, i18n)}`, hint: '' })}${miniMetric({ label: copy.totals, value: `${copy.entries} ${operatorFactValue(boundary.dayEntries, i18n)} · ${copy.exits} ${operatorFactValue(boundary.dayExits, i18n)}`, hint: '' })}</div>`,
      ),
  );

  return `<div class="section"><div class="section-header"><div><h2 class="section-title">${escapeHtml(copy.title)}</h2><p class="section-subtitle">${escapeHtml(copy.subtitle)}</p></div></div>${reportingTime}<div class="grid-2" style="margin-top:16px">${[...areaCards, ...boundaryCards].join('')}</div></div>`;
}

function operatorFactsSummary(report: Report, i18n: I18n) {
  const facts = (report as ReportWithOperatorFacts).operatorFacts;
  if (!facts || facts.status === 'unavailable') {
    return i18n.locale === 'ar'
      ? 'تعداد الأشخاص الموثّق غير متاح. لا يعرض التقرير صفرًا بدلًا من البيانات المفقودة.'
      : 'Verified people counts are unavailable. The report does not show zero in place of missing data.';
  }
  const boundary = facts.boundaries[0];
  if (!boundary) {
    return i18n.locale === 'ar'
      ? 'لا توجد حدود دخول وخروج مهيأة لهذا الموقع.'
      : 'No entry/exit boundary is configured for this site.';
  }
  return i18n.locale === 'ar'
    ? `تقدير الأشخاص في المركز ${operatorFactValue(boundary.mallEstimate, i18n)}. أحدث حركة: دخول ${operatorFactValue(boundary.latestEntries, i18n)} وخروج ${operatorFactValue(boundary.latestExits, i18n)}. إجمالي يوم التقارير: دخول ${operatorFactValue(boundary.dayEntries, i18n)} وخروج ${operatorFactValue(boundary.dayExits, i18n)}.`
    : `Mall people estimate: ${operatorFactValue(boundary.mallEstimate, i18n)}. Latest movement: ${operatorFactValue(boundary.latestEntries, i18n)} entries and ${operatorFactValue(boundary.latestExits, i18n)} exits. Reporting-day totals: ${operatorFactValue(boundary.dayEntries, i18n)} entries and ${operatorFactValue(boundary.dayExits, i18n)} exits.`;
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

function buildOfflineRows(report: Report) {
  return (report.analytics.offlineCameras ?? []).map(
    (entry: NonNullable<Report['analytics']['offlineCameras']>[number]) => [
      normalize(entry.location) ?? human(entry.cameraId),
      normalize(entry.location) ?? human(entry.cameraId),
      normalize(entry.lastHeartbeat) ?? '-',
      'Offline',
    ],
  );
}

function alertSummary(report: Report, i18n: I18n) {
  return report.topAlertCategory
    ? `${count(i18n, report.topAlertCategory.count)} ${report.topAlertCategory.name} incidents were recorded in this reporting window.`
    : report.alerts.total
      ? `${count(i18n, report.alerts.total)} incidents were recorded in the selected window.`
      : 'No alerts were recorded in the selected window.';
}

function infrastructureSummary(report: Report, i18n: I18n, rowsOffline: string[][]) {
  const offline = report.analytics.offlineCameras ?? [];
  const uptime = systemUptime(report);
  if (offline.length) {
    return `${count(i18n, offline.length)} cameras are offline. First affected asset: ${rowsOffline[0]?.[0] ?? normalize(offline[0].location) ?? human(offline[0].cameraId)}.`;
  }
  if (uptime !== undefined && uptime < 95) {
    return `Camera health in the captured snapshot is ${pct(i18n, uptime)} and should be reviewed.`;
  }
  return uptime === undefined
    ? 'Camera health evidence is unavailable.'
    : 'All cameras were healthy in the captured snapshot. Historical uptime is unavailable.';
}

function footnote(title: string, lines: string[]) {
  return `<div class="footnote-box"><h4>${escapeHtml(title)}</h4><ul class="list">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul></div>`;
}

function methodology() {
  return `<div class="section"><div class="section-header"><div><h2 class="section-title">Methodology & Caveats</h2><p class="section-subtitle">Definitions used for the people-count section.</p></div></div><div class="footnotes">${footnote('Metric Semantics', ['People here now = latest valid direct reading for one named area.', 'Latest movement = most recent entry and exit change at one boundary.', 'Reporting-day totals = saved entries and exits for the site business day.', 'Mall people estimate = opening balance + reporting-day entries - reporting-day exits.'])}${footnote('Rendering Rules', ['A real zero is shown as 0.', 'Missing, invalid, or inaccessible owner data is shown as unavailable.', 'Changing the viewer display timezone does not change the saved reporting-day totals.', SAMPLED_CROSSING_CAVEAT + ' Legacy crossing fields are excluded from verified people-count cards.'])}</div></div>`;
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

  const sourceRows = evidence.sources.map(
    (source: NonNullable<Report['evidence']>['sources'][number]) => [
      source.id,
      source.label,
      source.kind,
      source.recordCount === undefined ? '-' : String(source.recordCount),
      claimByEvidence.get(source.id)?.join('\n') ?? '-',
    ],
  );
  const warningRows = evidence.warnings.length
    ? `<div class="callout">${escapeHtml(evidence.warnings.join(' '))}</div>`
    : '';

  return `<div class="section"><div class="section-header"><div><h2 class="section-title">Evidence Appendix</h2><p class="section-subtitle">Source registry and claim ledger for high-value report statements.</p></div><span class="badge ${evidence.coverage.unavailable ? 'warn' : 'good'}">${escapeHtml(`${evidence.coverage.supported} supported claims`)}</span></div>${renderTable(['Evidence ID', 'Source', 'Kind', 'Records', 'Supports'], sourceRows)}${warningRows}</div>`;
}

export function renderEnterpriseReportHtml(input: ReportHtmlRenderInput): string {
  const report = stabilizeReportPdfData(input.data);
  const i18n = createReportI18n(input.localeInput ?? report.meta.runContext ?? report.meta);
  const quality = withSampledCrossingCaveat(report.dataQuality ?? buildDataQuality(report), report);
  const alertTotals = report.alertTotals ?? buildAlertTotals(report);
  const metrics = buildMetrics(report, i18n);
  const risks = (report.topRisks ?? []).length ? report.topRisks : buildRisks(report, i18n);
  const actions = (report.recommendedActions ?? []).length
    ? report.recommendedActions
    : buildActions(report, i18n);
  const offlineRows = buildOfflineRows(report);
  const alertRows = (report.alerts.byType ?? []).map(
    (entry: Report['alerts']['byType'][number]) => [human(entry.type), count(i18n, entry.count)],
  );
  const anomalyRows = report.analytics.anomalies
    .slice(0, 5)
    .map((entry: Report['analytics']['anomalies'][number]) => ({
      title: normalize(entry.message) ?? 'Not available',
      detail: `${normalize(entry.severity)?.toUpperCase() ?? 'UNKNOWN'} - ${normalize(entry.time) ?? 'unknown time'}`,
    }));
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
    `<div class="grid-3">${[panel(i18n.locale === 'ar' ? 'تعداد الأشخاص' : 'People counts', `<p>${escapeMultiline(operatorFactsSummary(report, i18n))}</p>`), panel('Alerts', `<p>${escapeMultiline(alertSummary(report, i18n))}</p>`), panel('Infrastructure', `<p>${escapeMultiline(infrastructureSummary(report, i18n, offlineRows))}</p>`)].join('')}</div>`,
    operatorFactsSection(report, i18n),
    incidentHistory(report, i18n),
    siteFactsSection(report, i18n),
    (report as Report & ReportCoverage).sourceAvailability
      ? panel(
          'Report coverage',
          renderTable(
            ['Source', 'Evidence status'],
            Object.entries((report as Report & ReportCoverage).sourceAvailability!).map(
              ([name, status]) => [human(name), human(status)],
            ),
          ),
        )
      : '',
    riskActionSection ? `<div class="section grid-2">${riskActionSection}</div>` : '',
    footer(
      `Generated ${formatDateTime(i18n, report.meta.generatedAt)} - Site ${normalize(report.meta.siteName) ?? 'Site'}${normalize(report.meta.siteLocation) ? ` - ${normalize(report.meta.siteLocation)}` : ''}`,
      report.meta.reportId,
    ),
    '</div></section>',
    [
      '<section class="page"><div class="page-inner">',
      sectionHeader(
        'Alerts, Anomalies & Infrastructure',
        'Make security and infrastructure sections compact and decision-oriented.',
        report.alerts.total
          ? `<span class="badge ${report.alertTone}">${escapeHtml(`${count(i18n, report.alerts.total)} incidents in window`)}</span>`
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
          `<div class="kpi-grid" style="grid-template-columns:repeat(3,minmax(0,1fr));">${[
            (() => {
              const online = cameraOnlineMetric(report, i18n);
              return compactMetric('Online', online.value, online.hint);
            })(),
            compactMetric(
              'Offline',
              count(
                i18n,
                getSystemHealthFacts(report)?.metrics?.confirmedOfflineCameras ??
                  (getSystemHealthFacts(report) ? undefined : report.kpis.cameraOffline),
              ),
              'Confirmed offline in the captured site snapshot',
            ),
            compactMetric(
              'Historical uptime',
              pct(i18n, systemUptime(report)),
              'Unavailable without historical uptime data',
            ),
          ].join('')}</div>`,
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
      (entry: Report['alerts']['byCategory'][number]) =>
        normalize(entry.category)?.toLowerCase() === 'operational',
    )?.count ?? 0;
  const suspicious =
    report.alerts.byCategory.find(
      (entry: Report['alerts']['byCategory'][number]) =>
        normalize(entry.category)?.toLowerCase() === 'suspicious',
    )?.count ?? 0;
  const categorized = report.alerts.byCategory.reduce(
    (sum: number, entry: Report['alerts']['byCategory'][number]) => sum + entry.count,
    0,
  );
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

function withSampledCrossingCaveat(quality: Report['dataQuality'], report: Report) {
  const hasSampledCrossingHistory =
    report.analytics.hourlyFootfall.length > 0 ||
    report.analytics.footfall.entries.length > 0 ||
    report.analytics.footfall.totalIn !== undefined ||
    report.analytics.footfall.totalOut !== undefined ||
    report.analytics.footfall.netTally !== undefined;
  if (!hasSampledCrossingHistory || /not auditable/i.test(quality.description)) {
    return quality;
  }
  return {
    ...quality,
    description: `${quality.description} ${SAMPLED_CROSSING_CAVEAT}`,
  };
}

function hasKpiSignal(kpis: Report['kpis']) {
  return (
    kpis.mallPeopleEstimate !== undefined ||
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
