export const LNPR_PAGE_SIZE = 50;

import type {
  CanonicalCamera,
  CanonicalLprVisit,
  CanonicalSite,
  CanonicalZone,
} from '@veyviz/mobile-runtime';

export type LnprPeriod = 'all' | '24h' | '7d' | '30d';
export type LnprOrder = 'occurredAt_desc' | 'occurredAt_asc';
export type LnprFilterState = {
  search: string;
  disposition?: string;
  cameraResourceId?: string;
  zoneId?: string;
  period: LnprPeriod;
  order: LnprOrder;
};

export const DEFAULT_LNPR_FILTERS: LnprFilterState = {
  search: '',
  period: '24h',
  order: 'occurredAt_desc',
};

export type LnprLocation = {
  siteName: string;
  cameraName?: string;
  floorName?: string;
  zoneName?: string;
};

export type LnprVisitPresentation = {
  id: string;
  plate: string;
  plateAvailable: boolean;
  occurredAt?: string;
  firstSeenAt?: string;
  lastSeenAt?: string;
  direction?: string;
  disposition?: string;
  status?: string;
  location: LnprLocation;
  raw: CanonicalLprVisit;
};

export type LnprTimelineEntry = { status: string; occurredAt?: string };
export type LnprSnapshotPresentation = {
  label: 'Entry snapshot' | 'Exit snapshot';
  state: 'available' | 'restricted' | 'missing' | 'processing';
  occurredAt?: string;
  destination?:
    | { pathname: '/alert/[alertId]'; params: { alertId: string } }
    | { pathname: '/recording/[recordingId]'; params: { recordingId: string } };
};

export type LnprVisitDetailPresentation = LnprVisitPresentation & {
  vehicle?: string;
  timeline: LnprTimelineEntry[];
  decisions: LnprTimelineEntry[];
  snapshots: LnprSnapshotPresentation[];
  relatedAlert?: { pathname: '/alert/[alertId]'; params: { alertId: string } };
  relatedRecording?: {
    pathname: '/recording/[recordingId]';
    params: { recordingId: string };
  };
};

export function toOwnerLnprFilters(filters: LnprFilterState, now = Date.now()) {
  const from = periodStart(filters.period, now);
  return {
    ...(clean(filters.search) ? { search: clean(filters.search) } : {}),
    ...(clean(filters.disposition) ? { disposition: clean(filters.disposition) } : {}),
    ...(clean(filters.cameraResourceId) ? { cameraId: clean(filters.cameraResourceId) } : {}),
    ...(clean(filters.zoneId) ? { zoneId: clean(filters.zoneId) } : {}),
    ...(from === undefined ? {} : { from }),
    to: now,
    order: filters.order,
  };
}

export function activeLnprFilterCount(filters: LnprFilterState) {
  return [
    clean(filters.disposition),
    clean(filters.cameraResourceId),
    clean(filters.zoneId),
    filters.period === 'all' ? undefined : filters.period,
    filters.order === 'occurredAt_desc' ? undefined : filters.order,
  ].filter(Boolean).length;
}

export function boundedPlateSearch(value: string) {
  return value.replace(/\s+/g, ' ').trimStart().slice(0, 120);
}

export function buildLnprLocationIndex(input: {
  site: CanonicalSite | undefined;
  cameras: CanonicalCamera[];
  zones: CanonicalZone[];
}) {
  const cameraNames = new Map<
    string,
    { cameraName?: string; floorName?: string; zoneId?: string }
  >();
  for (const camera of input.cameras) {
    const p0 = record(camera.mobileP0);
    const identity = record(p0?.identity);
    const location = record(p0?.location);
    const resourceId = clean(identity?.resourceId) ?? clean(camera.id);
    if (!resourceId) continue;
    cameraNames.set(resourceId, {
      cameraName:
        safeHumanName(location?.cameraName, resourceId, camera.cameraId) ??
        safeHumanName(camera.name, resourceId, camera.cameraId),
      floorName: safeHumanName(location?.floorName),
      zoneId: clean(identity?.zoneId) ?? clean(camera.zoneId),
    });
    if (camera.cameraId && camera.cameraId !== resourceId) {
      cameraNames.set(camera.cameraId, cameraNames.get(resourceId)!);
    }
  }
  const zoneNames = new Map<string, string>();
  for (const zone of input.zones) {
    const name = safeHumanName(zone.name, zone.id);
    if (name) zoneNames.set(zone.id, name);
  }
  return {
    siteName: safeHumanName(input.site?.name, input.site?.id) ?? 'Selected site',
    cameraNames,
    zoneNames,
  };
}

export function presentLnprVisit(
  visit: CanonicalLprVisit,
  index: ReturnType<typeof buildLnprLocationIndex>,
): LnprVisitPresentation | undefined {
  const id = opaqueRef(visit.id);
  if (!id) return undefined;
  const cameraId = clean(visit.cameraId);
  const camera = cameraId ? index.cameraNames.get(cameraId) : undefined;
  const zoneId = clean(record(visit)?.zoneId) ?? camera?.zoneId;
  const plate = clean(visit.plateText);
  return {
    id,
    plate: plate ?? 'Plate unavailable',
    plateAvailable: Boolean(plate),
    occurredAt: timestamp(visit.occurredAt),
    firstSeenAt: timestamp(record(visit)?.firstSeenAt),
    lastSeenAt: timestamp(record(visit)?.lastSeenAt),
    direction: safeLabel(record(visit)?.direction),
    disposition: safeLabel(record(visit)?.disposition) ?? safeLabel(record(visit)?.policyStatus),
    status: safeLabel(record(visit)?.status),
    location: {
      siteName: index.siteName,
      cameraName: camera?.cameraName,
      floorName: camera?.floorName,
      zoneName: zoneId ? index.zoneNames.get(zoneId) : undefined,
    },
    raw: visit,
  };
}

export function presentLnprVisitDetail(
  visit: CanonicalLprVisit,
  index: ReturnType<typeof buildLnprLocationIndex>,
): LnprVisitDetailPresentation | undefined {
  const summary = presentLnprVisit(visit, index);
  if (!summary) return undefined;
  const row = record(visit) ?? {};
  const refs = record(visit.relationRefs);
  return {
    ...summary,
    vehicle: vehicleLabel(record(row.vehicle)),
    timeline: timeline(row.visitorLog),
    decisions: timeline(row.decisions),
    snapshots: [
      snapshot('Entry snapshot', visit.entrySnapshot),
      snapshot('Exit snapshot', visit.exitSnapshot),
    ],
    relatedAlert: alertDestination(refs?.alertRef),
    relatedRecording: recordingDestination(refs?.recordingRef),
  };
}

export function lnprVisitDestination(visitId: string) {
  const id = opaqueRef(visitId);
  if (!id) throw new Error('A valid visit reference is required.');
  return { pathname: '/lnpr/[visitId]' as const, params: { visitId: id } };
}

export function lnprFailureMessage(error: { code: string; retryable: boolean }) {
  if (error.code === 'HTTP_401') return 'Your session has expired. Sign in again to continue.';
  if (error.code === 'HTTP_403') return 'Your account cannot view license plate visits.';
  if (error.code === 'HTTP_404') return 'This visit is no longer available.';
  if (error.retryable) {
    return 'License plate activity could not be reached. Check your connection and retry.';
  }
  return 'License plate activity could not be loaded.';
}

export function humanizeLnpr(value: string | undefined, fallback = 'Not available') {
  const text = clean(value);
  return text
    ? text.replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
    : fallback;
}

function periodStart(period: LnprPeriod, now: number) {
  const days = period === '24h' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 0;
  return days ? Math.max(0, now - days * 86_400_000) : undefined;
}

function snapshot(
  label: LnprSnapshotPresentation['label'],
  value: unknown,
): LnprSnapshotPresentation {
  const row = record(value);
  const media = record(row?.media);
  const stateValue = clean(media?.state);
  const state: LnprSnapshotPresentation['state'] =
    stateValue === 'available' || stateValue === 'restricted' || stateValue === 'processing'
      ? stateValue
      : 'missing';
  const ref = media?.ref;
  const owner = clean(media?.owner);
  return {
    label,
    state,
    occurredAt: timestamp(row?.occurredAt),
    destination:
      owner === 'alerts'
        ? alertDestination(ref)
        : owner === 'recordings'
          ? recordingDestination(ref)
          : undefined,
  };
}

function alertDestination(value: unknown) {
  const alertId = opaqueRef(value);
  return alertId ? { pathname: '/alert/[alertId]' as const, params: { alertId } } : undefined;
}

function recordingDestination(value: unknown) {
  const recordingId = opaqueRef(value);
  return recordingId
    ? { pathname: '/recording/[recordingId]' as const, params: { recordingId } }
    : undefined;
}

function timeline(value: unknown): LnprTimelineEntry[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).flatMap((entry) => {
    const row = record(entry);
    const status = safeLabel(row?.status);
    return status ? [{ status, occurredAt: timestamp(row?.occurredAt) }] : [];
  });
}

function vehicleLabel(value: Record<string, unknown> | undefined) {
  if (!value) return undefined;
  const parts = [
    safeLabel(value.color),
    safeLabel(value.make),
    safeLabel(value.model),
    safeLabel(value.category),
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

function safeHumanName(value: unknown, ...identities: unknown[]) {
  const label = safeLabel(value);
  return label && !identities.some((identity) => label === clean(identity)) ? label : undefined;
}

function safeLabel(value: unknown) {
  const text = clean(value);
  return text && text.length <= 256 && !text.includes('://') ? text : undefined;
}

function opaqueRef(value: unknown) {
  const text = clean(value);
  return text && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(text) ? text : undefined;
}

function timestamp(value: unknown) {
  const text = clean(value);
  if (!text) return undefined;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

function clean(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
