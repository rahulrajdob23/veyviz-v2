import type { AlertListItem } from '@veyviz/shared';
import type { AlertFacetBucket, AlertTriageReceipt } from '@veyviz/contracts';
import type {ResponsePolicyResultV1} from '@veyviz/contracts/dist/response-policy-result-v1';

export type TopologyKind = 'site' | 'floor' | 'zone' | 'camera';
export type TriageStatus = 'new' | 'acknowledged' | 'resolved';
export type WorkspaceFilters = {
  severity?: string; category?: string; type?: string; query?: string; tag?: string;
  siteId?: string; cameraId?: string; floorId?: string; zoneId?: string;
  topologyKind?: TopologyKind; topologyId?: string; triageStatus?: TriageStatus;
  topologyUnassigned?: boolean;
  windowMs: number; from?: number; to?: number; olderCritical?: boolean;
  timeBasis?: 'last_seen' | 'detection_event_time'; alertId?: string; incidentId?: string;
};
export type WorkspaceAlert = Omit<AlertListItem, 'ts'> & {
  ts: number | string; tenantId?: string; incidentId?: string; incidentStatus?: 'active' | 'closed'; sourceKind?: 'manual';
  incidentSummary?: string; firstSeenAt?: number; lastSeenAt?: number; detectionCount?: number;
  triageStatus?: TriageStatus; triageVersion?: number; triageUpdatedAt?: number;
  triageUpdatedBy?: string; latestImage?: { url?: string; capturedAt?: number; sourceEventId?: string };
  notificationEventId?: string; ruleId?: string; ruleName?: string; sourceEventIds?: string[];
  originalSeverity?:string;policyResponse?:ResponsePolicyResultV1;policyResponses?:ResponsePolicyResultV1[];
};
export const WINDOWS = [{ label: '1h', value: 3_600_000 }, { label: '2h', value: 7_200_000 },
  { label: '24h', value: 86_400_000 }, { label: '7d', value: 604_800_000 }];
export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export function alertKey(row: WorkspaceAlert) { return row.incidentId || row.id; }
export function alertTime(row: WorkspaceAlert) {
  return row.lastSeenAt ?? (typeof row.ts === 'number' ? row.ts : Date.parse(row.ts));
}
export function parseWorkspaceFilters(params: URLSearchParams): WorkspaceFilters {
  const next: WorkspaceFilters = { windowMs: 7_200_000 };
  for (const key of ['severity', 'category', 'type', 'query', 'tag', 'siteId', 'cameraId', 'floorId', 'zoneId', 'alertId', 'incidentId'] as const) {
    const value = params.get(key)?.trim();
    if (value && value !== 'all') next[key] = value;
  }
  if (!next.alertId) delete next.incidentId;
  const kind = params.get('topologyKind');
  if (kind && ['site', 'floor', 'zone', 'camera'].includes(kind)) next.topologyKind = kind as TopologyKind;
  if (next.topologyKind && params.get('topologyId')) next.topologyId = params.get('topologyId')!;
  if (next.topologyKind && next.topologyId && params.get('topologyUnassigned') === 'true') next.topologyUnassigned = true;
  const triage = params.get('triageStatus');
  if (triage && ['new', 'acknowledged', 'resolved'].includes(triage)) next.triageStatus = triage as TriageStatus;
  for (const key of ['from', 'to', 'windowMs'] as const) {
    const value = Number(params.get(key));
    if (params.has(key) && Number.isSafeInteger(value) && value > 0) next[key] = value;
  }
  if (params.get('timeBasis') === 'detection_event_time') next.timeBasis = 'detection_event_time';
  if (params.get('olderCritical') === 'true') next.olderCritical = true;
  return next;
}
export function workspaceSearch(filters: WorkspaceFilters) {
  const params = new URLSearchParams();
  Object.entries(filters).sort(([left], [right]) => left.localeCompare(right)).forEach(([key, value]) => {
    if (value !== undefined && value !== '' && value !== false && value !== 'all') params.set(key, String(value));
  });
  return params.toString();
}
export function rollingView(filters: WorkspaceFilters) {
  const { from: _from, to: _to, alertId: _alertId, incidentId: _incidentId, ...rolling } = filters;
  return rolling;
}
export function mergePage(previous: WorkspaceAlert[], incoming: WorkspaceAlert[]) {
  const seen = new Set(previous.map(alertKey));
  return [...previous, ...incoming.filter((row) => !seen.has(alertKey(row)))];
}
export function applyTriage(row: WorkspaceAlert, receipt: AlertTriageReceipt): WorkspaceAlert {
  return { ...row, triageStatus: receipt.triageStatus, triageVersion: receipt.triageVersion,
    triageUpdatedAt: receipt.updatedAt, triageUpdatedBy: receipt.updatedBy };
}
export function bucketFor(buckets: AlertFacetBucket[] | undefined, id: string, kind?: string, unassigned?: boolean) {
  if (!buckets) return undefined;
  return buckets.find((bucket) => bucket.id === id && (!kind || bucket.kind === kind) && Boolean(bucket.unassigned) === Boolean(unassigned))
    ?? { id, kind: kind as TopologyKind | undefined, ...(unassigned ? { unassigned: true } : {}), count: 0, critical: 0, high: 0, medium: 0, low: 0 };
}
export function relativeTime(timestamp: number, now = Date.now()) {
  if (!Number.isFinite(timestamp)) return 'Time unavailable';
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds % 3600 / 60)}m ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}
