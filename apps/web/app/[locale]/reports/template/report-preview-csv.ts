import type { ReportData } from '@veyviz/shared';

type PreviewFacts = Pick<ReportData, 'meta' | 'reportBusinessAnalysis'>;

function csvCell(value: string | undefined) {
  const text = value ?? '';
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}

/** Export the scoped preview's exact owner metrics without calculating new values. */
export function buildReportPreviewCsv(data: PreviewFacts) {
  const { reportId, siteName, dateFrom, dateTo, runContext } = data.meta;
  const scope = [reportId, siteName, runContext?.from ?? dateFrom, runContext?.to ?? dateTo, runContext?.timezone];
  const rows = data.reportBusinessAnalysis?.sections.flatMap(section => section.metrics.map(metric => [
    ...scope, section.id, section.title, section.status, metric.label, metric.value, metric.unit, metric.timeBasis, metric.observedAt,
  ])) ?? [];
  if (!reportId || !rows.length) return null;

  const header = 'report_id,site,from,to,timezone,section_id,section,section_status,metric,value,unit,time_basis,observed_at';
  return [
    header,
    ...rows.map(row => row.map(csvCell).join(',')),
  ].join('\r\n') + '\r\n';
}
