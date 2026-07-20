import type { MobileLnprFilters } from '../../services/veyvizPorts';

export type MobileLnprQueryIntent = {
  readonly cameraResourceId?: string;
  readonly siteId?: string;
  readonly floorId?: string;
  readonly zoneId?: string;
  readonly status?: string;
  readonly from?: number;
  readonly to?: number;
  readonly page?: number;
  readonly pageSize?: number;
  readonly search?: string;
  readonly order?: 'occurredAt_desc' | 'occurredAt_asc';
};

export type MobileLnprRequest = {
  readonly siteId?: string;
  readonly page: number;
  readonly limit: number;
  readonly filters: MobileLnprFilters;
};

/** Confines frozen API compatibility names to the native adapter boundary. */
export function buildMobileLnprRequest(intent: MobileLnprQueryIntent): MobileLnprRequest {
  return {
    siteId: clean(intent.siteId),
    page: bounded(intent.page, 1, 1, 10_000),
    limit: bounded(intent.pageSize, 50, 1, 50),
    filters: {
      cameraId: clean(intent.cameraResourceId),
      floorId: clean(intent.floorId),
      zoneId: clean(intent.zoneId),
      disposition: clean(intent.status),
      from: epoch(intent.from),
      to: epoch(intent.to),
      search: clean(intent.search),
      order: intent.order === 'occurredAt_asc' ? 'occurredAt_asc' : 'occurredAt_desc',
    },
  };
}

export function mergeMobileLnprQueryIntent(
  current: MobileLnprQueryIntent,
  patch: Partial<MobileLnprQueryIntent>,
): MobileLnprQueryIntent {
  const next = { ...current, ...patch, page: patch.page ?? 1 };
  return {
    cameraResourceId: clean(next.cameraResourceId),
    siteId: clean(next.siteId),
    floorId: clean(next.floorId),
    zoneId: clean(next.zoneId),
    status: clean(next.status),
    from: epoch(next.from),
    to: epoch(next.to),
    page: bounded(next.page, 1, 1, 10_000),
    pageSize: bounded(next.pageSize, 50, 1, 50),
    search: clean(next.search),
    order: next.order === 'occurredAt_asc' ? 'occurredAt_asc' : 'occurredAt_desc',
  };
}

export const MOBILE_LNPR_FILTER_ACCEPTANCE_IDS = {
  analytics: 'LNPR-ANALYTICS-OPEN',
  open: 'LNPR-FILTER-OPEN',
  search: 'LNPR-FILTER-SEARCH',
  status: 'LNPR-FILTER-STATUS',
  order: 'LNPR-FILTER-ORDER',
  site: 'LNPR-FILTER-SITE',
  floor: 'LNPR-FILTER-FLOOR',
  zone: 'LNPR-FILTER-ZONE',
  camera: 'LNPR-FILTER-CAMERA',
  from: 'LNPR-FILTER-FROM',
  to: 'LNPR-FILTER-TO',
} as const;
function clean(value: string | undefined) {
  const normalized = value?.trim();
  return normalized || undefined;
}
function epoch(value: number | undefined) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}
function bounded(value: number | undefined, fallback: number, minimum: number, maximum: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(maximum, Math.max(minimum, Math.floor(value)))
    : fallback;
}
