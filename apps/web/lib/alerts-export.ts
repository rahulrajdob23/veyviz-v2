import { downloadTextFile } from './download-file';
import { stripDirectSignedReadUrl } from './media-proxy-url';

export type AlertExportRow = {
  ts: number;
  cameraId: string;
  type: string;
  category?: string;
  severity: string;
  alertTags?: string[];
  snapshotUrl?: string;
  alertRecordingUrl?: string;
  watchlistPersonId?: string;
  aiRuleId?: string;
  aiRuleName?: string;
  aiRuleIntent?: string;
  aiRuleGeometryId?: string;
  aiRuleCalibrationVersion?: number | string;
  aiRuleCriteriaHash?: string;
  aiRuleCriteriaSummary?: string;
  aiRuleQueueDepth?: number | string;
  aiRuleOccupancy?: number | string;
  aiRuleSubjectCount?: number | string;
};

export function exportAlertsCsv(rows: AlertExportRow[]) {
  if (!rows.length) return;
  const safeRows = sanitizeExportRows(rows);
  const cols = [
    'ts',
    'cameraId',
    'type',
    'category',
    'severity',
    'alertTags',
    'watchlistPersonId',
    'snapshotUrl',
    'aiRuleId',
    'aiRuleName',
    'aiRuleIntent',
    'aiRuleGeometryId',
    'aiRuleCalibrationVersion',
    'aiRuleCriteriaHash',
    'aiRuleCriteriaSummary',
    'aiRuleQueueDepth',
    'aiRuleOccupancy',
    'aiRuleSubjectCount',
  ];
  const toCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [cols.join(',')].concat(
    safeRows.map((row) =>
      [
        row.ts,
        row.cameraId,
        row.type,
        row.category,
        row.severity,
        row.alertTags?.join('; '),
        row.watchlistPersonId,
        row.snapshotUrl,
        row.aiRuleId,
        row.aiRuleName,
        row.aiRuleIntent,
        row.aiRuleGeometryId,
        row.aiRuleCalibrationVersion,
        row.aiRuleCriteriaHash,
        row.aiRuleCriteriaSummary,
        row.aiRuleQueueDepth,
        row.aiRuleOccupancy,
        row.aiRuleSubjectCount,
      ]
        .map(toCsv)
        .join(','),
    ),
  );
  downloadTextFile(`alerts_${Date.now()}.csv`, lines.join('\n'), 'text/csv');
}

export function exportAlertsJson(rows: AlertExportRow[]) {
  downloadTextFile(
    `alerts_${Date.now()}.json`,
    JSON.stringify(sanitizeExportRows(rows), null, 2),
    'application/json',
  );
}

function sanitizeExportRows(rows: AlertExportRow[]) {
  return rows.map((row) => ({
    ...row,
    snapshotUrl: stripDirectSignedReadUrl(row.snapshotUrl),
    alertRecordingUrl: stripDirectSignedReadUrl(row.alertRecordingUrl),
  }));
}
