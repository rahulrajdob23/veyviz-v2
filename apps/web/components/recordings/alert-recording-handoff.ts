import { resolveLinkedIncident } from '@/components/alerts/workspace/linked-incident';
import type { IncidentDetail } from '@/components/alerts/workspace/use-alerts-workspace';
import type { WorkspaceAlert } from '@/components/alerts/workspace/workspace-state';

const WINDOW_MS = 90_000;
const MAX_TIMESTAMP = 8.64e15;

export function alertRecordingSearch(row: WorkspaceAlert, detail: IncidentDetail | null) {
  const params = new URLSearchParams({ fromAlert: '1', cameraId: row.cameraId });
  if (row.siteId) params.set('siteId', row.siteId);
  const event = row.incidentId && row.siteId && row.siteId !== 'all'
    ? resolveLinkedIncident([row], detail, row.id, row.incidentId, row.siteId) : null;
  const exactTime = event ? detail?.sourceEvents?.find(source => source.id === event.id)?.ts : undefined;
  const exact = exactTime !== undefined && Number.isSafeInteger(exactTime) && exactTime >= 0 && exactTime <= MAX_TIMESTAMP;
  const at = exact ? exactTime : typeof row.ts === 'number' ? row.ts : Date.parse(row.ts);
  if (Number.isSafeInteger(at) && at >= 0 && at <= MAX_TIMESTAMP) {
    params.set('from', String(Math.max(0, at - WINDOW_MS)));
    params.set('to', String(Math.min(MAX_TIMESTAMP, at + WINDOW_MS)));
  }
  if (event?.incidentId && exact) {
    params.set('alertId', event.id);
    params.set('incidentId', event.incidentId);
    params.set('eventAt', String(exactTime));
  }
  return params;
}

export function readAlertRecordingHandoff(params: Pick<URLSearchParams, 'get'>) {
  if (params.get('fromAlert') !== '1') return null;
  const eventId = params.get('alertId')?.trim();
  const incidentId = params.get('incidentId')?.trim();
  const cameraId = params.get('cameraId')?.trim();
  const siteId = params.get('siteId')?.trim();
  const rawAt = params.get('eventAt');
  const occurredAt = rawAt && /^\d+$/.test(rawAt) ? Number(rawAt) : NaN;
  if (!eventId || !incidentId || !cameraId || !siteId || siteId === 'all' || !Number.isSafeInteger(occurredAt) || occurredAt > MAX_TIMESTAMP) return { kind: 'discovery' } as const;
  return { kind: 'exact', cameraId, siteId, occurrence: { eventId, incidentId, occurredAt },
    from: Math.max(0, occurredAt - WINDOW_MS), to: Math.min(MAX_TIMESTAMP, occurredAt + WINDOW_MS) } as const;
}

export function clearAlertRecordingHandoff(query: string) {
  const params = new URLSearchParams(query);
  if (params.get('fromAlert') === '1') {
    for (const key of ['fromAlert', 'alertId', 'incidentId', 'eventAt']) params.delete(key);
  }
  return params.toString();
}
