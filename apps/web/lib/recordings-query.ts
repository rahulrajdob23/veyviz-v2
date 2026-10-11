export type RecordingsQueryInput = {
  siteId?: string;
  cameraId?: string;
  page?: number;
  limit?: number;
  from?: number;
  to?: number;
};

export function readRecordingDeepLink(params: Pick<URLSearchParams, 'get'>) {
  const timestamp = (key: string) => {
    const value = params.get(key)?.trim();
    if (!value) return undefined;
    const milliseconds = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
    return Number.isFinite(milliseconds) && !Number.isNaN(new Date(milliseconds).getTime())
      ? milliseconds
      : undefined;
  };
  const from = timestamp('from');
  const to = timestamp('to');
  return {
    recordingId: params.get('recordingId')?.trim() || undefined,
    cameraId: params.get('cameraId')?.trim() || undefined,
    siteId: params.get('siteId')?.trim() || params.get('site')?.trim() || undefined,
    floorId: params.get('floorId')?.trim() || undefined,
    zoneId: params.get('zoneId')?.trim() || undefined,
    from: from !== undefined && to !== undefined && from > to ? undefined : from,
    to: from !== undefined && to !== undefined && from > to ? undefined : to,
  };
}

function shouldSendCameraFilter(cameraId?: string) {
  const normalized = cameraId?.trim();
  return Boolean(normalized && normalized.toLowerCase() !== 'all');
}

export function buildRecordingsQueryString(filters: RecordingsQueryInput = {}) {
  const q = new URLSearchParams();
  if (filters.siteId?.trim() && !['all', 'All Sites'].includes(filters.siteId.trim())) {
    q.set('siteId', filters.siteId.trim());
  }
  if (shouldSendCameraFilter(filters.cameraId)) {
    q.set('cameraId', filters.cameraId!.trim());
  }
  q.set('page', String(filters.page ?? 1));
  q.set('limit', String(filters.limit ?? 50));
  if (filters.from !== undefined) q.set('from', String(filters.from));
  if (filters.to !== undefined) q.set('to', String(filters.to));
  return `?${q.toString()}`;
}
