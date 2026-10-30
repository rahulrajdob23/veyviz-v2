import { performance } from 'node:perf_hooks';
import type { ReportOwnerRead } from './report-site-facts';
import type { ReportCameraHistoryEvent, ReportCameraHistoryScope } from './report-camera-history';

export type ReportCameraHistoryOwnerResult = {
  events: ReportCameraHistoryEvent[];
  coverage: [];
  capturedAt: string;
  status: 'partial' | 'unavailable';
  reason: string;
  requestedPages: number;
  completedPages: number;
  recordCount: number;
  rejectedRecords: number;
  unsupportedRecords: number;
  hasMore: boolean;
};

const PAGE_LIMIT = 100;
const MAX_PAGES = 20;
const SOURCE = 'alerts.list:incidents:summary:last_seen';
const LIMITATION = 'Retained incident detection spans whose last observation falls in the report window only; '
  + 'earlier or still-ongoing incidents last observed outside it may be absent. Detection spans and incident closure '
  + 'do not establish continuous camera condition, recovery or physical duration. Recording history and historical '
  + 'camera membership are not established by this view.';
const object = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 200 && value.trim() === value;
const timestamp = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Read owner summaries only; these records never assert complete transition coverage. */
export async function readReportCameraHistory(
  scope: ReportCameraHistoryScope,
  read: ReportOwnerRead,
  capturedAt: string,
): Promise<ReportCameraHistoryOwnerResult> {
  const result: ReportCameraHistoryOwnerResult = {
    events: [], coverage: [], capturedAt, status: 'unavailable', reason: LIMITATION,
    requestedPages: 0, completedPages: 0, recordCount: 0, rejectedRecords: 0, unsupportedRecords: 0, hasMore: false,
  };
  if (!identifier(scope.tenantId) || !identifier(scope.siteId) || scope.siteId === 'all' ||
      !Array.isArray(scope.cameraIds) || scope.cameraIds.some(id => !identifier(id)) ||
      new Set(scope.cameraIds).size !== scope.cameraIds.length ||
      !timestamp(scope.from) || !timestamp(scope.to) || scope.from >= scope.to || !Number.isFinite(Date.parse(capturedAt))) {
    result.reason = `Camera-history scope or capture time is invalid. ${LIMITATION}`;
    return result;
  }
  if (!scope.cameraIds.length) {
    result.reason = `No authorized cameras were supplied; no history was read. ${LIMITATION}`;
    return result;
  }
  const allowed = new Set(scope.cameraIds);
  const events = new Map<string, ReportCameraHistoryEvent>();
  const seenIds = new Set<string>();
  const seenCursors = new Set<string>();
  const gaps = new Set<string>();
  const deadline = performance.now() + 10_000;
  let cursor: string | undefined;
  let expectedTotal: number | undefined;
  let previousAt = Infinity;
  let exhausted = false;
  result.hasMore = true;
  while (result.requestedPages < MAX_PAGES) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) { gaps.add('The total owner-read deadline was reached.'); break; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    result.requestedPages++;
    try {
      const response = object(await Promise.race([
        Promise.resolve().then(() => read('alerts', 'alerts.list', {
          tenantId: scope.tenantId,
          query: { view: 'incidents', projection: 'summary', pagination: 'cursor', timeBasis: 'last_seen',
            siteId: scope.siteId, cameraIds: [...scope.cameraIds], from: scope.from, to: scope.to,
            type: 'tamper,camera_offline', limit: PAGE_LIMIT, ...(cursor ? { cursor } : {}) },
        })),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('owner-read-deadline')), Math.min(5_000, remaining));
        }),
      ]));
      const meta = object(response?.meta);
      const window = object(meta?.window);
      const rows = response?.data;
      if (!Array.isArray(rows) || rows.length > PAGE_LIMIT || !meta || meta.limit !== PAGE_LIMIT ||
          !timestamp(meta.total) || typeof meta.hasMore !== 'boolean' ||
          window?.from !== scope.from || window?.to !== scope.to ||
          (meta.hasMore ? !rows.length || typeof meta.nextCursor !== 'string' ||
            !/^[A-Za-z0-9_-]{1,2048}$/.test(meta.nextCursor) : meta.nextCursor !== null)) {
        gaps.add('An owner page had invalid pagination or report-window evidence.'); break;
      }
      if (expectedTotal !== undefined && expectedTotal !== meta.total) {
        gaps.add('Owner totals changed during pagination.'); break;
      }
      expectedTotal = meta.total;
      result.completedPages++;
      result.recordCount += rows.length;
      for (const value of rows) {
        const row = object(value);
        if (!row || !identifier(row.incidentId) || row.tenantId !== scope.tenantId || row.siteId !== scope.siteId ||
            !identifier(row.cameraId) || !allowed.has(row.cameraId) ||
            !timestamp(row.firstSeenAt) || !timestamp(row.lastSeenAt) || row.firstSeenAt > row.lastSeenAt ||
            row.lastSeenAt < scope.from || row.lastSeenAt >= scope.to || row.lastSeenAt > previousAt ||
            (row.ruleVersion !== undefined && typeof row.ruleVersion !== 'string' && !timestamp(row.ruleVersion))) {
          result.rejectedRecords++; continue;
        }
        previousAt = row.lastSeenAt;
        const id = `alerts.incident:${row.incidentId}`;
        if (seenIds.has(id)) { events.delete(id); result.rejectedRecords++; continue; }
        seenIds.add(id);
        if (row.type !== 'tamper' && row.type !== 'camera_offline') { result.unsupportedRecords++; continue; }
        events.set(id, {
          id, tenantId: scope.tenantId, siteId: scope.siteId, cameraId: row.cameraId,
          dimension: row.type === 'tamper' ? 'tamper' : 'connectivity', kind: 'detection',
          state: row.type === 'tamper' ? 'suspected' : 'offline',
          at: row.firstSeenAt, endAt: row.lastSeenAt, source: SOURCE,
          ...(row.ruleVersion !== undefined ? { ruleVersion: String(row.ruleVersion) } : {}),
        });
      }
      result.hasMore = meta.hasMore;
      if (!meta.hasMore) { exhausted = true; break; }
      const next = meta.nextCursor as string;
      if (seenCursors.has(next)) { gaps.add('Owner pagination repeated a cursor.'); break; }
      seenCursors.add(next);
      cursor = next;
    } catch {
      gaps.add('An owner read failed or exceeded its five-second request or ten-second total deadline.'); break;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  if (!exhausted && result.requestedPages === MAX_PAGES) gaps.add('The bounded owner page limit was reached; retained detections may be truncated.');
  if (exhausted && result.recordCount !== expectedTotal) gaps.add('Exhausted owner pages did not match the declared retained record total.');
  if (result.rejectedRecords) gaps.add('Invalid, mismatched, out-of-window or duplicate owner records were excluded.');
  if (result.unsupportedRecords) gaps.add('Unsupported or group alert types were excluded from camera history.');
  result.events = [...events.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  result.status = result.completedPages ? 'partial' : 'unavailable';
  result.reason = [result.events.length ? 'Retained camera detections were read.' : result.completedPages
    ? 'No retained camera detections were returned; this does not establish absence of historical tamper or outages.'
    : 'Camera-history owner evidence is unavailable.', ...gaps, LIMITATION].join(' ');
  return result;
}
