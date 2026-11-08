export type RecordingsQueryInput = {
  siteId?: string;
  cameraId?: string;
  floorId?: string;
  zoneId?: string;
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
    label: params.get('label') || undefined,
    from: from !== undefined && to !== undefined && from > to ? undefined : from,
    to: from !== undefined && to !== undefined && from > to ? undefined : to,
  };
}

export type RecordingPageQueryInput = Omit<RecordingsQueryInput, 'page' | 'limit'> & {
  recordingId?: string;
  label?: string;
};

export function buildRecordingPageQueryString(filters: RecordingPageQueryInput, search = '') {
  const q = new URLSearchParams(search);
  q.delete('site');
  q.set('siteId', filters.siteId === 'All Sites' ? 'all' : filters.siteId?.trim() || 'all');
  for (const key of ['recordingId', 'cameraId', 'floorId', 'zoneId'] as const) {
    const value = filters[key]?.trim();
    if (value && (key === 'recordingId' || value.toLowerCase() !== 'all')) q.set(key, value);
    else q.delete(key);
  }
  if (filters.label) q.set('label', filters.label);
  else q.delete('label');
  for (const key of ['from', 'to'] as const) {
    if (filters[key] !== undefined) q.set(key, String(filters[key]));
    else q.delete(key);
  }
  return `?${q.toString()}`;
}

export function buildRecordingDetailQueryString(search: string, recordingId?: string) {
  const q = new URLSearchParams(search);
  if (recordingId) q.set('recordingId', recordingId);
  else q.delete('recordingId');
  return q.size ? `?${q.toString()}` : '';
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
  for (const key of ['floorId', 'zoneId'] as const) {
    if (shouldSendCameraFilter(filters[key])) q.set(key, filters[key]!.trim());
  }
  q.set('page', String(filters.page ?? 1));
  q.set('limit', String(filters.limit ?? 50));
  if (filters.from !== undefined) q.set('from', String(filters.from));
  if (filters.to !== undefined) q.set('to', String(filters.to));
  return `?${q.toString()}`;
}
