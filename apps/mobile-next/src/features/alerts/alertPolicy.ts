import type { MobileAlertDetail, MobileAlertListItem } from '@veyviz/contracts';
type MobileAlertFilters = {
  severity?: string;
  status?: string;
  type?: string;
  category?: string;
  search?: string;
  floorId?: string;
  zoneId?: string;
  cameraId?: string;
  from?: number;
  to?: number;
  order?: 'occurredAt_desc' | 'occurredAt_asc';
};
type MobileApiError = { code: string; retryable: boolean };

export type AlertFilterState = Readonly<{
  severity?: string;
  status?: string;
  type?: string;
  category?: string;
  floorId?: string;
  zoneId?: string;
  cameraResourceId?: string;
  from?: number;
  to?: number;
  search?: string;
  order: 'occurredAt_desc' | 'occurredAt_asc';
}>;

export const DEFAULT_ALERT_FILTERS: AlertFilterState = { order: 'occurredAt_desc' };

export function toOwnerAlertFilters(filters: AlertFilterState): MobileAlertFilters {
  return compact({
    severity: filters.severity,
    status: filters.status,
    type: filters.type,
    category: filters.category,
    floorId: filters.floorId,
    zoneId: filters.zoneId,
    // The current runtime port names this legacy field cameraId. Its value is
    // always the owner-provided canonical camera resource id.
    cameraId: filters.cameraResourceId,
    from: filters.from,
    to: filters.to,
    search: filters.search,
    order: filters.order,
  });
}

export function filtersForStableSeverityFacets(filters: AlertFilterState): MobileAlertFilters {
  const { severity: _selectedSeverity, ...withoutSeverity } = filters;
  return toOwnerAlertFilters(withoutSeverity);
}

export function updateFilterText(
  filters: AlertFilterState,
  key: Exclude<keyof AlertFilterState, 'from' | 'to' | 'order'>,
  value: string,
): AlertFilterState {
  const normalized = value.trim();
  return { ...filters, [key]: normalized || undefined };
}

export function updateFilterTime(
  filters: AlertFilterState,
  key: 'from' | 'to',
  value: string,
): AlertFilterState {
  const timestamp = Date.parse(value.trim());
  return { ...filters, [key]: Number.isFinite(timestamp) ? timestamp : undefined };
}

export function alertFailureMessage(error: Pick<MobileApiError, 'code' | 'retryable'>) {
  if (error.code === 'HTTP_401') return 'Your session has expired. Sign in again.';
  if (error.code === 'HTTP_403' || error.code === 'MOBILE_PERMISSION_DENIED') {
    return 'Alerts are not available for this account.';
  }
  if (error.code === 'NETWORK_UNAVAILABLE' || error.code === 'REQUEST_TIMEOUT') {
    return 'Alerts could not be loaded. Check your connection and retry.';
  }
  return error.retryable ? 'Alerts could not be loaded. Try again.' : 'Alerts are unavailable.';
}

export function availableEvidenceKinds(evidence: MobileAlertListItem['evidence']) {
  if (evidence.state !== 'available') return [] as Array<'still' | 'clip'>;
  const kinds: Array<'still' | 'clip'> = [];
  if (evidence.hasStill && evidence.previewPath) kinds.push('still');
  if (evidence.hasClip && evidence.clipPath) kinds.push('clip');
  return kinds;
}
export function evidenceStateMessage(evidence: MobileAlertListItem['evidence']) {
  if (evidence.state === 'processing') return 'Evidence is still being prepared.';
  if (evidence.state === 'expired') return 'This evidence has expired.';
  if (evidence.state === 'denied') return 'Evidence is not available for this account.';
  if (evidence.state === 'missing') return 'No evidence was attached to this alert.';
  if (evidence.state === 'unavailable') return 'Evidence is currently unavailable.';
  return undefined;
}

export function alertDestination(alertId: string) {
  return { pathname: '/alert/[alertId]' as const, params: { alertId } };
}

export function evidenceDestination(alertId: string) {
  return { pathname: '/evidence/[alertId]' as const, params: { alertId } };
}

export function alertLiveDestination(alert: MobileAlertListItem) {
  return {
    pathname: '/live/[cameraResourceId]' as const,
    params: { cameraResourceId: alert.camera.resourceId },
  };
}

export function relatedRecordingDestination(alert: MobileAlertDetail) {
  return alert.recordingId
    ? { pathname: '/recording/[recordingId]' as const, params: { recordingId: alert.recordingId } }
    : null;
}

export function createAcknowledgeIdempotencyKey(
  alertId: string,
  randomBytes: (length: number) => Uint8Array = secureRandomBytes,
) {
  const safeAlertId = alertId.replace(/[^A-Za-z0-9._:-]/g, '-').slice(0, 80);
  const entropy = Array.from(randomBytes(16), (value) => value.toString(16).padStart(2, '0')).join(
    '',
  );
  return `mobile-alert-ack:${safeAlertId}:${entropy}`;
}

export function formatAlertTime(value: string) {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString() : 'Time unavailable';
}

export function locationLabel(alert: MobileAlertListItem) {
  return [alert.location.siteName, alert.location.floorName, alert.location.zoneName]
    .filter(Boolean)
    .join(' / ');
}

function compact<T extends Record<string, unknown>>(value: T) {
  return Object.fromEntries(
    Object.entries(value).filter(([, field]) => field !== undefined && field !== ''),
  ) as T;
}

function secureRandomBytes(length: number) {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) throw new Error('Secure randomness is unavailable.');
  return cryptoApi.getRandomValues(new Uint8Array(length));
}
