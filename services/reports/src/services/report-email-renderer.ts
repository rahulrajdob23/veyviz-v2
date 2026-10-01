import type { ReportRunContext } from '@veyviz/shared';
import { createReportI18n } from '../i18n/report-i18n';
import { escapeHtml } from '../utils/html';
import { compareText } from '../utils/sort';
import { stabilizeReportPdfData } from './report-pdf';
import type { ReportsService } from './reports.service';
import type { SiteReportFacts } from './report-site-facts';

export type CanonicalReportEmailData = Awaited<ReturnType<ReportsService['buildTemplateData']>>;

export type RenderedReportEmail = {
  subject: string;
  html: string;
  text: string;
};

export type ReportDeliveryEmailInput = {
  report: CanonicalReportEmailData;
  reportIsStabilized?: boolean;
  link?: string | null;
  context?: ReportRunContext;
};

export type ReportAttachmentEmailInput = {
  locale?: string;
  site?: string;
  sentAtIso?: string;
  context?: ReportRunContext;
};

type CanonicalReportMeta = CanonicalReportEmailData['meta'] & {
  dateTo?: string;
  runContext?: ReportRunContext;
};

function getSystemHealthFacts(report: CanonicalReportEmailData) {
  return (report as CanonicalReportEmailData & { siteFacts?: SiteReportFacts }).siteFacts?.sources
    .systemHealth;
}

function systemUptime(report: CanonicalReportEmailData) {
  return (
    report.analytics.systemUptimePct ??
    (getSystemHealthFacts(report) ? undefined : report.kpis.cameraHealth)
  );
}

type EmailMetric = {
  label: string;
  value: string;
};

type EmailRow = {
  label: string;
  value: string;
};

type LongDateFormatter = (iso: string | undefined) => string | null;

const EMAIL_COLORS = {
  background: '#f4f7fb',
  surface: '#ffffff',
  surfaceSoft: '#f8fafc',
  border: '#dbe5ef',
  muted: '#475569',
  subtle: '#94a3b8',
  text: '#0f172a',
  accent: '#00c9a7',
  accentSoft: '#eefbf7',
  accentDark: '#06203f',
} as const;

const PLACEHOLDER_TEXT = new Set([
  '-',
  '\u2014',
  '\u2013',
  'n/a',
  'na',
  'unknown',
  'not available',
]);

const ANOMALY_SEVERITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function renderReportDeliveryEmail(input: ReportDeliveryEmailInput): RenderedReportEmail {
  const report = (
    input.reportIsStabilized ? input.report : stabilizeReportPdfData(input.report)
  ) as CanonicalReportEmailData;
  const meta = report.meta as CanonicalReportMeta;
  const i18n = createReportI18n(input.context ?? meta.runContext ?? meta);
  const title = i18n.strings;
  const longDate = createLongDateFormatter(i18n.localeTag);

  const siteName =
    normalizeDisplayText(meta.siteName) ??
    normalizeDisplayText(meta.preparedFor) ??
    title.preparedForFallback;
  const dateRange = formatDateRange(meta, longDate) ?? longDate(meta.generatedAt);
  const subjectDate = normalizedDisplayValue(i18n.formatDate(meta.dateFrom ?? meta.generatedAt));
  const subject = subjectDate
    ? i18n.formatMessage(title.email.subject, { date: subjectDate })
    : title.title;
  const intro = dateRange
    ? i18n.formatMessage(title.email.attachmentIntro, {
        siteName,
        reportDate: dateRange,
      })
    : buildAttachmentIntro(
        title.email.attachmentHtml,
        title.email.attachmentHtmlSite,
        siteName,
        i18n,
      );

  const metadataRows = [
    buildRow(title.email.siteLabel, siteName),
    buildRow(title.email.dateRangeLabel, dateRange),
    buildRow(title.email.reportIdLabel, normalizeDisplayText(meta.reportId)),
    buildRow(title.siteLocation, normalizeDisplayText(meta.siteLocation)),
  ].filter((row): row is EmailRow => Boolean(row));

  const metrics = buildMetrics(report, i18n);
  const topRisks = buildTopRiskItems(report, i18n);
  const recommendedActions = buildRecommendedActionItems(report, i18n);
  const alertRows = buildAlertRows(report, i18n);
  const offlineRows = buildOfflineCameraRows(report, i18n);
  const anomalyRows = buildAnomalyRows(report, i18n);
  const summaryText = normalizeMultilineText(report.summary.text);
  const safeLink = sanitizeUrl(input.link);
  const preheader = summaryText ?? intro;

  const html = renderEmailShell({
    direction: meta.direction ?? i18n.direction,
    locale: meta.locale ?? i18n.locale,
    preheader,
    body: [
      renderHeaderBlock({
        eyebrow: title.title,
        title: title.title,
        subtitle: `${siteName} ${title.section.operationsAndUtilization}`,
        intro,
        summaryHeading: normalizeDisplayText(report.summary.status),
        summaryText,
        siteName,
        qualityStats: [
          buildMetric(
            title.kpi.cameraHeartbeatHealth,
            formatPercent(report.kpis.cameraHealth, i18n),
          ),
          buildMetric(title.kpi.camerasOnline, formatCamerasOnline(report, i18n)),
          buildMetric(title.kpi.floorsMonitored, formatCount(report.kpis.floorsMonitored, i18n)),
          buildMetric(title.kpi.activeZones, formatCount(report.kpis.activeZones, i18n)),
        ],
      }),
      renderMetadataStrip(metadataRows),
      renderMetricsSection(title.section.globalKpiOverview, metrics),
      renderBulletSection(title.email.topRisksHeading, topRisks),
      renderBulletSection(title.email.recommendedActionsHeading, recommendedActions),
      renderKeyValueSection(title.section.alertSummary, alertRows),
      renderKeyValueSection(title.section.edgeInfrastructureHealth, offlineRows),
      renderKeyValueSection(title.section.anomaliesAndNotableEvents, anomalyRows),
      renderLinkSection({
        href: safeLink,
        reviewText: title.email.reviewPdf,
        linkNote: safeLink ? title.email.secureLinkAvailableNote : null,
        buttonText: title.email.openSecureReport,
      }),
      renderFooterBlock({
        automatedMessage: title.email.automatedMessage,
        privacy: title.email.privacy,
        generatedFooter: title.labels.generatedFooter,
      }),
    ],
  });

  const text = buildTextEmail({
    salutation: title.email.recipientSalutation,
    intro,
    summaryHeading: normalizeDisplayText(report.summary.status),
    summaryText,
    metadataRows,
    metricsHeading: title.section.globalKpiOverview,
    metrics,
    topRisksHeading: title.email.topRisksHeading,
    topRisks,
    recommendedActionsHeading: title.email.recommendedActionsHeading,
    recommendedActions,
    alertHeading: title.section.alertSummary,
    alertRows,
    healthHeading: title.section.edgeInfrastructureHealth,
    offlineRows,
    anomalyHeading: title.section.anomaliesAndNotableEvents,
    anomalyRows,
    reviewText: title.email.reviewPdf,
    linkNote: safeLink ? title.email.secureLinkAvailableNote : null,
    safeLink,
    automatedMessage: title.email.automatedMessage,
    privacy: title.email.privacy,
    generatedFooter: title.labels.generatedFooter,
  });

  return { subject, html, text };
}

export function renderReportAttachmentEmail(
  input: ReportAttachmentEmailInput = {},
): RenderedReportEmail {
  const i18n = createReportI18n(input.context ?? { locale: input.locale });
  const title = i18n.strings;
  const sentAtIso = input.sentAtIso ?? input.context?.generatedAt ?? new Date().toISOString();
  const subjectDate = normalizedDisplayValue(i18n.formatDate(sentAtIso));
  const subject = subjectDate
    ? i18n.formatMessage(title.email.subject, { date: subjectDate })
    : title.title;
  const siteName = normalizeDisplayText(input.site ?? input.context?.site);
  const intro = buildAttachmentIntro(
    title.email.attachmentHtml,
    title.email.attachmentHtmlSite,
    siteName,
    i18n,
  );

  const html = renderEmailShell({
    direction: i18n.direction,
    locale: i18n.locale,
    preheader: intro,
    body: [
      renderHeaderBlock({
        eyebrow: title.title,
        title: title.title,
        subtitle: title.subtitle,
        intro,
        siteName,
        qualityStats: [],
        summaryHeading: undefined,
        summaryText: undefined,
      }),
      renderMetadataStrip(
        [
          buildRow(title.email.siteLabel, siteName),
          buildRow(title.email.dateRangeLabel, normalizedDisplayValue(i18n.formatDate(sentAtIso))),
        ].filter((row): row is EmailRow => Boolean(row)),
      ),
      renderLinkSection({
        href: null,
        reviewText: title.email.reviewPdf,
        linkNote: null,
        buttonText: title.email.openSecureReport,
      }),
      renderFooterBlock({
        automatedMessage: title.email.automatedMessage,
        privacy: title.email.privacy,
        generatedFooter: title.labels.generatedFooter,
      }),
    ],
  });

  const text = buildTextEmail({
    salutation: title.email.recipientSalutation,
    intro,
    reviewText: title.email.reviewPdf,
    automatedMessage: title.email.automatedMessage,
    privacy: title.email.privacy,
    generatedFooter: title.labels.generatedFooter,
  });

  return { subject, html, text };
}

function buildMetrics(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): EmailMetric[] {
  const title = i18n.strings;
  const metrics: EmailMetric[] = [];
  const operatorFacts = report.operatorFacts;

  if (operatorFacts?.status === 'available') {
    if (operatorFacts.reportingTime) {
      pushMetric(
        metrics,
        i18n.locale === 'ar' ? 'يوم التقارير' : 'Reporting day',
        i18n.locale === 'ar'
          ? `${operatorFacts.reportingTime.businessDate} · ${operatorFacts.reportingTime.ianaTimezone} · يبدأ في ${operatorFacts.reportingTime.businessDayStartsAt}`
          : `${operatorFacts.reportingTime.businessDate} · ${operatorFacts.reportingTime.ianaTimezone} · starts at ${operatorFacts.reportingTime.businessDayStartsAt}`,
      );
    }
    for (const area of operatorFacts.areas) {
      pushMetric(
        metrics,
        `${area.label} — ${i18n.locale === 'ar' ? 'الأشخاص الموجودون هنا الآن' : 'People here now'}`,
        formatOperatorFactValue(area.currentPeople, i18n),
      );
    }
    for (const boundary of operatorFacts.boundaries) {
      const entries = formatOperatorFactValue(boundary.latestEntries, i18n);
      const exits = formatOperatorFactValue(boundary.latestExits, i18n);
      const dayEntries = formatOperatorFactValue(boundary.dayEntries, i18n);
      const dayExits = formatOperatorFactValue(boundary.dayExits, i18n);
      pushMetric(
        metrics,
        `${boundary.label} — ${i18n.locale === 'ar' ? 'أحدث حركة' : 'Latest movement'}`,
        i18n.locale === 'ar'
          ? `دخول ${entries} · خروج ${exits}`
          : `Entries ${entries} · Exits ${exits}`,
      );
      pushMetric(
        metrics,
        `${boundary.label} — ${i18n.locale === 'ar' ? 'إجماليات يوم التقارير' : 'Reporting-day totals'}`,
        i18n.locale === 'ar'
          ? `دخول ${dayEntries} · خروج ${dayExits}`
          : `Entries ${dayEntries} · Exits ${dayExits}`,
      );
      pushMetric(
        metrics,
        `${boundary.label} — ${i18n.locale === 'ar' ? 'تقدير الأشخاص في المركز' : 'Mall people estimate'}`,
        formatOperatorFactValue(boundary.mallEstimate, i18n),
      );
    }
  } else if (operatorFacts) {
    pushMetric(
      metrics,
      i18n.locale === 'ar' ? 'تعداد الأشخاص الموثّق' : 'Verified people counts',
      i18n.locale === 'ar' ? 'غير متاح' : 'Unavailable',
    );
  }

  if (operatorFacts?.status !== 'available') {
    pushMetric(
      metrics,
      title.kpi.totalFacilityEntries,
      formatCount(report.kpis.totalEntries, i18n),
    );
    pushMetric(
      metrics,
      i18n.locale === 'ar' ? 'تقدير الأشخاص في المركز' : 'Mall people estimate',
      formatCount(report.kpis.mallPeopleEstimate, i18n),
    );
  }
  pushMetric(metrics, title.kpi.avgTrueOccupancy, formatCount(report.kpis.totalOccupancy, i18n));
  pushMetric(metrics, title.kpi.peakHourlyFlow, formatPeakFlowValue(report, i18n));
  pushMetric(metrics, title.kpi.floorsMonitored, formatCount(report.kpis.floorsMonitored, i18n));
  pushMetric(metrics, title.kpi.activeZones, formatCount(report.kpis.activeZones, i18n));
  pushMetric(metrics, title.kpi.camerasOnline, formatCamerasOnline(report, i18n));
  pushMetric(metrics, title.kpi.systemUptime, formatPercent(systemUptime(report), i18n));
  pushMetric(metrics, title.labels.totalAlerts, i18n.formatCount(report.alerts.total, '0'));

  return metrics;
}

function buildMetric(label: string, value: string | null): EmailMetric | null {
  if (!value) {
    return null;
  }
  return { label, value };
}

function buildTopRiskItems(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): string[] {
  const title = i18n.strings;
  const items: string[] = [];
  const anomaly = selectPrimaryAnomaly(report);
  if (anomaly) {
    items.push(
      i18n.formatMessage(title.email.riskAnomaly, {
        section: title.section.anomaliesAndNotableEvents,
        severity: normalizeDisplayText(anomaly.severity)?.toUpperCase() ?? title.table.severity,
        time: normalizeDisplayText(anomaly.time) ?? title.table.time,
        message: normalizeDisplayText(anomaly.message) ?? '',
      }),
    );
  }

  const topAlert = selectTopAlert(report, title);
  if (topAlert) {
    items.push(
      i18n.formatMessage(title.email.riskAlerts, {
        section: title.section.alertSummary,
        countLabel: formatCountLabel(i18n, topAlert.count, `${topAlert.label} alert event`),
      }),
    );
  }

  const offlineRisk = buildOfflineRiskItem(report, i18n);
  if (offlineRisk) {
    items.push(offlineRisk);
  }

  const uptimeRisk = buildSystemUptimeRiskItem(report, i18n);
  if (uptimeRisk && items.length < 3) {
    items.push(uptimeRisk);
  }

  return items.length > 0 ? items.slice(0, 3) : [];
}

function buildRecommendedActionItems(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): string[] {
  const title = i18n.strings;
  const actions: string[] = [];
  const topAlert = selectTopAlert(report, title);
  const offlineCount = getDisplayableOfflineCameras(report).length;
  const uptime = systemUptime(report);

  if (selectPrimaryAnomaly(report)) {
    actions.push(title.email.actionInvestigateAnomalies);
  }
  if (topAlert) {
    actions.push(
      i18n.formatMessage(title.email.actionReviewAlerts, {
        category: topAlert.label,
      }),
    );
  }
  if (offlineCount > 0) {
    actions.push(title.email.actionRestoreOfflineCameras);
  } else if (uptime !== undefined && uptime < 95) {
    actions.push(title.email.actionReviewSystemUptime);
  }

  return actions.length > 0 ? uniqueStrings(actions).slice(0, 3) : [];
}

function buildAlertRows(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): EmailRow[] {
  const title = i18n.strings;
  const rows: EmailRow[] = [
    {
      label: title.labels.totalAlerts,
      value: i18n.formatCount(report.alerts.total, '0'),
    },
  ];

  const categories = report.alerts.byCategory ?? [];
  categories
    .filter((entry) => entry.count > 0)
    .slice(0, 5)
    .forEach((entry) => {
      rows.push({
        label: humanizeLabel(entry.category) ?? title.table.alertCategory,
        value: i18n.formatCount(entry.count, '0'),
      });
    });

  if (!rows.length || categories.every((entry) => entry.count === 0)) {
    (report.alerts.byType ?? [])
      .filter((entry) => entry.count > 0)
      .slice(0, 5)
      .forEach((entry) => {
        rows.push({
          label: humanizeLabel(entry.type) ?? title.table.alertType,
          value: i18n.formatCount(entry.count, '0'),
        });
      });
  }

  return rows;
}

function buildOfflineCameraRows(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): EmailRow[] {
  const title = i18n.strings;

  return getDisplayableOfflineCameras(report)
    .slice(0, 8)
    .map((entry) => {
      const cameraLabel = normalizeDisplayText(entry.cameraId);
      const locationLabel = normalizeDisplayText(entry.location);
      const details = [
        buildRow(title.table.location, normalizeDisplayText(entry.location)),
        buildRow(title.table.lastHeartbeat, normalizeDisplayText(entry.lastHeartbeat)),
      ].filter((row): row is EmailRow => Boolean(row));

      return {
        label:
          locationLabel ?? humanizeLabel(entry.cameraId) ?? cameraLabel ?? title.table.cameraId,
        value: details.map((row) => `${row.label}: ${row.value}`).join(' | '),
      };
    })
    .filter((row) => row.value);
}

function buildAnomalyRows(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): EmailRow[] {
  const title = i18n.strings;

  return [...(report.analytics.anomalies ?? [])]
    .slice(0, 5)
    .map((entry) => {
      const time = normalizeDisplayText(entry.time);
      const severity = normalizeDisplayText(entry.severity)?.toUpperCase();
      const message = normalizeDisplayText(entry.message);
      if (!message) {
        return null;
      }
      return {
        label: time ?? title.table.time,
        value: severity ? `${severity}: ${message}` : message,
      };
    })
    .filter((row): row is EmailRow => Boolean(row));
}

function buildTextEmail(input: {
  salutation: string;
  intro: string;
  summaryHeading?: string | null;
  summaryText?: string | null;
  metadataRows?: EmailRow[];
  metricsHeading?: string;
  metrics?: EmailMetric[];
  topRisksHeading?: string;
  topRisks?: string[];
  recommendedActionsHeading?: string;
  recommendedActions?: string[];
  alertHeading?: string;
  alertRows?: EmailRow[];
  healthHeading?: string;
  offlineRows?: EmailRow[];
  anomalyHeading?: string;
  anomalyRows?: EmailRow[];
  reviewText: string;
  linkNote?: string | null;
  safeLink?: string | null;
  automatedMessage: string;
  privacy: string;
  generatedFooter: string;
}): string {
  const sections: string[] = [input.salutation, '', input.intro];

  appendTextSection(sections, input.summaryHeading, input.summaryText ? [input.summaryText] : []);
  appendTextSection(
    sections,
    undefined,
    (input.metadataRows ?? []).map((row) => `${row.label}: ${row.value}`),
  );
  appendTextSection(
    sections,
    input.metricsHeading,
    (input.metrics ?? []).map((metric) => `${metric.label}: ${metric.value}`),
  );
  appendTextSection(sections, input.topRisksHeading, prefixBulletLines(input.topRisks ?? []));
  appendTextSection(
    sections,
    input.recommendedActionsHeading,
    prefixBulletLines(input.recommendedActions ?? []),
  );
  appendTextSection(
    sections,
    input.alertHeading,
    (input.alertRows ?? []).map((row) => `${row.label}: ${row.value}`),
  );
  appendTextSection(
    sections,
    input.healthHeading,
    (input.offlineRows ?? []).map((row) => `${row.label}: ${row.value}`),
  );
  appendTextSection(
    sections,
    input.anomalyHeading,
    (input.anomalyRows ?? []).map((row) => `${row.label}: ${row.value}`),
  );

  sections.push('', input.reviewText);
  if (input.linkNote) {
    sections.push(input.linkNote);
  }
  if (input.safeLink) {
    sections.push(input.safeLink);
  }
  sections.push('', input.automatedMessage, input.privacy, input.generatedFooter);

  return collapseBlankLines(sections.join('\n'));
}

function appendTextSection(target: string[], heading?: string | null, lines: string[] = []) {
  const filtered = lines
    .map((line) => normalizeMultilineText(line))
    .filter((line): line is string => Boolean(line));
  if (!filtered.length) {
    return;
  }
  target.push('');
  if (heading) {
    target.push(heading);
  }
  filtered.forEach((line) => target.push(line));
}

function renderEmailShell(input: {
  direction: 'ltr' | 'rtl';
  locale: string;
  preheader: string;
  body: Array<string | null>;
}) {
  const innerBody = input.body.filter(Boolean).join('');

  return [
    '<!doctype html>',
    `<html lang="${escapeAttribute(input.locale)}" dir="${escapeAttribute(input.direction)}">`,
    '<head>',
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    '<title>Veyviz Report</title>',
    '</head>',
    `<body style="margin:0;padding:24px;background:${EMAIL_COLORS.background};font-family:Inter,ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:${EMAIL_COLORS.text};-webkit-print-color-adjust:exact;print-color-adjust:exact;">`,
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeMultilineHtml(input.preheader)}</div>`,
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">',
    '<tr>',
    '<td align="center">',
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:760px;background:${EMAIL_COLORS.surface};border:1px solid ${EMAIL_COLORS.border};border-radius:22px;overflow:hidden;box-shadow:0 8px 24px rgba(15,23,42,.08);">`,
    '<tr>',
    '<td style="padding:0;">',
    innerBody,
    '</td>',
    '</tr>',
    '</table>',
    '</td>',
    '</tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('');
}

function renderHeaderBlock(input: {
  eyebrow: string;
  title: string;
  subtitle?: string | null;
  intro: string;
  siteName?: string | null;
  summaryHeading?: string | null;
  summaryText?: string | null;
  qualityStats: Array<EmailMetric | null>;
}) {
  const stats = input.qualityStats.filter((stat): stat is EmailMetric => Boolean(stat));
  return [
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:linear-gradient(135deg, ${EMAIL_COLORS.accentDark} 0%, #071e3b 58%, #0a2447 100%);color:#fff;">`,
    '<tr>',
    '<td style="padding:28px 32px 24px;">',
    `<div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;color:#7fe8d5;font-weight:700;">${escapeHtml(
      input.eyebrow,
    )}</div>`,
    `<div style="margin-top:10px;font-size:34px;line-height:1.08;font-weight:900;letter-spacing:-0.02em;color:#fff;">${escapeHtml(
      input.siteName
        ? `${input.siteName} Operations, Security & Infrastructure Report`
        : input.title,
    )}</div>`,
    input.subtitle
      ? `<div style="margin-top:10px;font-size:15px;line-height:1.65;color:#cbd5e1;max-width:720px;">${escapeHtml(
          input.subtitle,
        )}</div>`
      : '',
    `<div style="margin-top:16px;font-size:15px;line-height:1.7;color:#e2e8f0;max-width:720px;">${escapeMultilineHtml(
      input.intro,
    )}</div>`,
    input.summaryHeading && input.summaryText
      ? `<div style="margin-top:22px;padding:18px 20px;border:1px solid rgba(255,255,255,.12);border-radius:18px;background:rgba(255,255,255,.08);"><div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#7fe8d5;font-weight:700;">${escapeHtml(
          input.summaryHeading,
        )}</div><div style="margin-top:8px;font-size:15px;line-height:1.7;color:#e2e8f0;">${escapeMultilineHtml(
          input.summaryText,
        )}</div></div>`
      : '',
    stats.length
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:18px;"><tr>${renderStatCells(
          stats,
        )}</tr></table>`
      : '',
    '</td>',
    '</tr>',
    '</table>',
  ].join('');
}

function renderMetadataStrip(rows: EmailRow[]) {
  if (!rows.length) {
    return '';
  }

  return [
    `<div style="padding:22px 32px 0;">`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>${rows
      .map(
        (row) =>
          `<td style="padding:0 8px 10px 0;vertical-align:top;"><div style="background:${EMAIL_COLORS.surfaceSoft};border:1px solid ${EMAIL_COLORS.border};border-radius:14px;padding:11px 13px;"><div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${EMAIL_COLORS.subtle};margin-bottom:4px;">${escapeHtml(
            row.label,
          )}</div><div style="font-size:13px;line-height:1.45;font-weight:700;color:${EMAIL_COLORS.text};word-break:break-word;">${escapeHtml(
            row.value,
          )}</div></div></td>`,
      )
      .join('')}</tr></table>`,
    '</div>',
  ].join('');
}

function renderMetricsSection(title: string, metrics: EmailMetric[]) {
  if (!metrics.length) {
    return '';
  }

  const rows = chunk(metrics, 2)
    .map((pair) => {
      const cells = pair
        .map(
          (metric) =>
            `<td style="padding:0 8px 14px 0;width:50%;vertical-align:top;"><div style="border:1px solid ${EMAIL_COLORS.border};border-radius:16px;padding:16px;background:${EMAIL_COLORS.surface};box-shadow:0 4px 14px rgba(15,23,42,.04);"><div style="font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:${EMAIL_COLORS.subtle};line-height:1.4;">${escapeHtml(
              metric.label,
            )}</div><div style="margin-top:8px;font-size:24px;font-weight:900;letter-spacing:-.02em;color:${EMAIL_COLORS.text};line-height:1.2;">${escapeHtml(
              metric.value,
            )}</div></div></td>`,
        )
        .join('');
      const filler = pair.length === 1 ? '<td style="width:50%;padding:0 8px 14px 0;"></td>' : '';
      return `<tr>${cells}${filler}</tr>`;
    })
    .join('');

  return renderPanelSection({
    title,
    body: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:12px;">${rows}</table>`,
  });
}

function renderBulletSection(title: string, items: string[]) {
  if (!items.length) {
    return '';
  }

  const body = items
    .map(
      (item) =>
        `<li style="margin:0 0 10px 0;padding:14px 16px;border:1px solid ${EMAIL_COLORS.border};border-radius:14px;background:${EMAIL_COLORS.surface};color:${EMAIL_COLORS.text};font-size:14px;line-height:1.6;box-shadow:0 2px 8px rgba(15,23,42,.03);">${escapeHtml(
          item,
        )}</li>`,
    )
    .join('');

  return renderPanelSection({
    title,
    body: `<ul style="margin:12px 0 0 0;padding:0;list-style:none;">${body}</ul>`,
  });
}

function renderKeyValueSection(title: string, rows: EmailRow[]) {
  if (!rows.length) {
    return '';
  }

  const body = rows
    .map(
      (row) =>
        `<tr><td style="padding:10px 0;border-bottom:1px solid ${EMAIL_COLORS.border};color:${EMAIL_COLORS.subtle};font-size:13px;width:220px;vertical-align:top;">${escapeHtml(
          row.label,
        )}</td><td style="padding:10px 0;border-bottom:1px solid ${EMAIL_COLORS.border};color:${EMAIL_COLORS.text};font-size:13px;font-weight:700;line-height:1.5;">${escapeHtml(
          row.value,
        )}</td></tr>`,
    )
    .join('');

  return renderPanelSection({
    title,
    body: `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:12px;">${body}</table>`,
  });
}

function renderLinkSection(input: {
  href: string | null;
  reviewText: string;
  linkNote?: string | null;
  buttonText: string;
}) {
  const body = [
    `<div style="font-size:14px;line-height:1.7;color:${EMAIL_COLORS.text};">${escapeHtml(
      input.reviewText,
    )}</div>`,
  ];

  if (input.linkNote) {
    body.push(
      `<div style="margin-top:10px;font-size:13px;line-height:1.6;color:${EMAIL_COLORS.muted};">${escapeHtml(
        input.linkNote,
      )}</div>`,
    );
  }

  if (input.href) {
    body.push(
      `<div style="margin-top:16px;"><a href="${escapeAttribute(
        input.href,
      )}" style="display:inline-block;padding:12px 18px;border-radius:999px;background:${EMAIL_COLORS.accent};color:${EMAIL_COLORS.accentDark};text-decoration:none;font-size:14px;font-weight:900;letter-spacing:.01em;">${escapeHtml(
        input.buttonText,
      )}</a></div>`,
      `<div style="margin-top:12px;font-size:12px;line-height:1.6;color:${EMAIL_COLORS.muted};word-break:break-all;">${escapeHtml(
        input.href,
      )}</div>`,
    );
  }

  return renderPanelSection({
    title: input.buttonText,
    body: body.join(''),
  });
}

function renderFooterBlock(input: {
  automatedMessage: string;
  privacy: string;
  generatedFooter: string;
}) {
  return [
    `<div style="margin-top:28px;padding:18px 32px 24px;border-top:1px solid ${EMAIL_COLORS.border};font-size:12px;line-height:1.7;color:${EMAIL_COLORS.muted};background:${EMAIL_COLORS.surfaceSoft};">`,
    `<div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:${EMAIL_COLORS.subtle};font-weight:700;margin-bottom:8px;">Veyviz Edge Analytics</div>`,
    `<div>${escapeHtml(input.automatedMessage)}</div>`,
    `<div>${escapeHtml(input.privacy)}</div>`,
    `<div style="margin-top:8px;">${escapeHtml(input.generatedFooter)}</div>`,
    '</div>',
  ].join('');
}

function renderPanelSection(input: { title: string; body: string }) {
  return [
    `<div style="padding:24px 32px 0;">`,
    `<div style="font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:${EMAIL_COLORS.accentDark};font-weight:800;">${escapeHtml(
      input.title,
    )}</div>`,
    `<div style="margin-top:12px;border:1px solid ${EMAIL_COLORS.border};border-radius:18px;background:${EMAIL_COLORS.surface};padding:18px 18px 16px;box-shadow:0 4px 14px rgba(15,23,42,.04);">${input.body}</div>`,
    '</div>',
  ].join('');
}

function renderStatCells(metrics: EmailMetric[]) {
  return metrics
    .map(
      (metric, index) =>
        `<td style="padding:${index % 2 === 0 ? '0 10px 0 0' : '0 0 0 10px'};vertical-align:top;width:50%;"><div style="background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:16px;padding:14px 16px;"><div style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#9fb6d1;">${escapeHtml(
          metric.label,
        )}</div><div style="margin-top:6px;font-size:20px;font-weight:800;color:#fff;">${escapeHtml(
          metric.value,
        )}</div></div></td>`,
    )
    .join('');
}

function pushMetric(metrics: EmailMetric[], label: string, value: string | null) {
  if (!value) {
    return;
  }
  metrics.push({ label, value });
}

function buildRow(label: string, value: string | null | undefined): EmailRow | null {
  const normalized = normalizeDisplayText(value);
  if (!normalized) {
    return null;
  }
  return { label, value: normalized };
}

function formatCount(
  value: number | undefined,
  i18n: ReturnType<typeof createReportI18n>,
): string | null {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return null;
  }
  return i18n.formatCount(value, '0');
}

function formatOperatorFactValue(
  fact: CanonicalReportEmailData['operatorFacts']['areas'][number]['currentPeople'],
  i18n: ReturnType<typeof createReportI18n>,
) {
  return fact.status === 'available' && fact.value !== null
    ? i18n.formatCount(fact.value, '0')
    : i18n.locale === 'ar'
      ? 'غير متاح'
      : 'Unavailable';
}

function formatPercent(
  value: number | undefined,
  i18n: ReturnType<typeof createReportI18n>,
): string | null {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return null;
  }
  return `${i18n.formatPercent(value)}%`;
}

function formatCamerasOnline(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): string | null {
  const health = getSystemHealthFacts(report);
  if (health) {
    const metrics = health.metrics;
    if (!metrics || health.status === 'unavailable') return 'Unavailable';
    return `${i18n.formatCount(metrics.onlineCameras, '0')} / ${i18n.formatCount(metrics.configuredCameras, '0')} online (${health.status}; ${i18n.formatCount(metrics.degradedCameras, '0')} degraded, ${i18n.formatCount(metrics.confirmedOfflineCameras, '0')} offline, ${i18n.formatCount(metrics.unreportedCameras, '0')} unreported)`;
  }
  if (report.kpis.cameraTotal === undefined || report.kpis.cameraOffline === undefined) {
    return null;
  }
  const online = Math.max(0, report.kpis.cameraTotal - report.kpis.cameraOffline);
  return `${i18n.formatCount(online, '0')} / ${i18n.formatCount(report.kpis.cameraTotal, '0')}`;
}

function formatPeakFlowValue(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
): string | null {
  const title = i18n.strings;
  const peakHour = normalizeDisplayText(report.analytics.footfall.peakHour);
  const peakOccupancy = formatCount(report.kpis.peakOccupancy, i18n);
  const peakTime = normalizeDisplayText(report.kpis.peakTime);

  if (peakHour && peakOccupancy) {
    return `${peakHour} (${peakOccupancy} ${title.kpi.people})`;
  }
  if (peakHour) {
    return peakHour;
  }
  if (peakOccupancy && peakTime) {
    return `${peakOccupancy} (${peakTime})`;
  }
  return peakOccupancy;
}

function formatDateRange(meta: CanonicalReportMeta, formatLongDate: LongDateFormatter) {
  const from = formatLongDate(meta.dateFrom ?? meta.runContext?.from);
  const to = formatLongDate(meta.dateTo ?? meta.runContext?.to ?? meta.generatedAt);
  if (from && to) {
    return from === to ? from : `${from} - ${to}`;
  }
  return from ?? to;
}

function createLongDateFormatter(localeTag: string): LongDateFormatter {
  const formatter = new Intl.DateTimeFormat(localeTag, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (iso: string | undefined) => {
    if (!iso) {
      return null;
    }
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) {
      return null;
    }
    return formatter.format(parsed);
  };
}

function formatCountLabel(
  i18n: ReturnType<typeof createReportI18n>,
  count: number,
  singularLabel: string,
) {
  const pluralLabel = singularLabel.endsWith('s') ? singularLabel : `${singularLabel}s`;
  return `${i18n.formatCount(count, '0')} ${count === 1 ? singularLabel : pluralLabel}`;
}

function buildAttachmentIntro(
  baseMessage: string,
  siteTemplate: string,
  siteName: string | null | undefined,
  i18n: ReturnType<typeof createReportI18n>,
) {
  if (!siteName) {
    return baseMessage;
  }
  return `${baseMessage} ${i18n.formatMessage(siteTemplate, { site: siteName })}`;
}

function selectPrimaryAnomaly(report: CanonicalReportEmailData) {
  const anomalies = [...(report.analytics.anomalies ?? [])];
  anomalies.sort((left, right) => {
    const severityCompare =
      rankAnomalySeverity(left.severity) - rankAnomalySeverity(right.severity);
    if (severityCompare !== 0) {
      return severityCompare;
    }
    const timeCompare = compareText(left.time, right.time);
    if (timeCompare !== 0) {
      return timeCompare;
    }
    return compareText(left.message, right.message);
  });
  return anomalies.find(
    (entry) =>
      Boolean(normalizeDisplayText(entry.message)) && Boolean(normalizeDisplayText(entry.time)),
  );
}

function selectTopAlert(
  report: CanonicalReportEmailData,
  title: ReturnType<typeof createReportI18n>['strings'],
) {
  const categoryEntry = [...(report.alerts.byCategory ?? [])].find((entry) => entry.count > 0);
  if (categoryEntry) {
    return {
      count: categoryEntry.count,
      label: humanizeLabel(categoryEntry.category) ?? title.table.alertCategory.toLowerCase(),
    };
  }

  const typeEntry = [...(report.alerts.byType ?? [])].find((entry) => entry.count > 0);
  if (typeEntry) {
    return {
      count: typeEntry.count,
      label: humanizeLabel(typeEntry.type) ?? title.table.alertType.toLowerCase(),
    };
  }

  return null;
}

function buildOfflineRiskItem(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
) {
  const title = i18n.strings;
  const offlineCameras = getDisplayableOfflineCameras(report);
  if (offlineCameras.length === 0) {
    return null;
  }

  const firstCamera = offlineCameras[0];
  const location = normalizeDisplayText(firstCamera.location);
  const cameraId =
    humanizeLabel(firstCamera.cameraId) ?? normalizeDisplayText(firstCamera.cameraId);
  const asset = location ?? cameraId;

  return i18n.formatMessage(title.email.riskOfflineCameras, {
    section: title.section.edgeInfrastructureHealth,
    countLabel: formatCountLabel(i18n, offlineCameras.length, 'camera'),
    asset: asset || title.table.cameraId,
  });
}

function buildSystemUptimeRiskItem(
  report: CanonicalReportEmailData,
  i18n: ReturnType<typeof createReportI18n>,
) {
  const title = i18n.strings;
  const uptime = systemUptime(report);
  if (uptime === undefined || Number.isNaN(uptime) || uptime >= 95) {
    return null;
  }

  return i18n.formatMessage(title.email.riskSystemUptime, {
    section: title.section.edgeInfrastructureHealth,
    value: formatPercent(uptime, i18n) ?? '',
  });
}

function rankAnomalySeverity(value: string | undefined) {
  if (!value) {
    return Number.MAX_SAFE_INTEGER;
  }
  return ANOMALY_SEVERITY_RANK[value.trim().toLowerCase()] ?? 99;
}

function getDisplayableOfflineCameras(report: CanonicalReportEmailData) {
  return [...(report.analytics.offlineCameras ?? [])].filter((entry) => {
    return Boolean(
      normalizeDisplayText(entry.cameraId) ||
        normalizeDisplayText(entry.location) ||
        normalizeDisplayText(entry.lastHeartbeat),
    );
  });
}

function prefixBulletLines(items: string[]) {
  return items.map((item) => `- ${item}`);
}

function uniqueStrings(values: string[]) {
  return Array.from(new Set(values.filter(Boolean)));
}

function normalizeMultilineText(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return null;
  }
  if (PLACEHOLDER_TEXT.has(normalized.toLowerCase())) {
    return null;
  }
  return normalized;
}

function normalizedDisplayValue(value: string | null | undefined) {
  return normalizeDisplayText(value);
}

function sanitizeUrl(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function normalizeDisplayText(value: unknown) {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return null;
  }
  if (PLACEHOLDER_TEXT.has(normalized.toLowerCase())) {
    return null;
  }
  return normalized;
}

function humanizeLabel(value: unknown) {
  const normalized = normalizeDisplayText(value);
  if (!normalized) {
    return null;
  }
  return normalized
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .map((part) => {
      if (!part) {
        return part;
      }
      return part[0].toUpperCase() + part.slice(1).toLowerCase();
    })
    .join(' ');
}

function escapeMultilineHtml(value: string) {
  return escapeHtml(value).replace(/\n/g, '<br />');
}

function escapeAttribute(value: string) {
  return escapeHtml(value);
}

function chunk<T>(values: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

function collapseBlankLines(value: string) {
  return value.replace(/\n{3,}/g, '\n\n').trim();
}
