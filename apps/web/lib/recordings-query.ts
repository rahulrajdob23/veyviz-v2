export type RecordingsQueryInput = {
  siteId?: string;
  cameraId?: string;
  floorId?: string;
  zoneId?: string;
  page?: number;
  limit?: number;
  from?: number;
  to?: number;
  kind?: 'all' | 'unknown' | 'continuous' | 'event_clip';
};

type RecordingDeepLink = Omit<RecordingsQueryInput, 'page' | 'limit' | 'kind'> & {
  recordingId?: string;
  sourceOwner: 'alerts' | 'recordings';
  kind: NonNullable<RecordingsQueryInput['kind']>;
  label?: string;
};

export function readRecordingDeepLink(params: Pick<URLSearchParams, 'get'>): RecordingDeepLink {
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
  const rawKind = params.get('kind');
  const kind = rawKind === 'continuous' || rawKind === 'event_clip' || rawKind === 'unknown' ? rawKind : 'all';
  return {
    recordingId: params.get('recordingId')?.trim() || undefined,
    sourceOwner: params.get('sourceOwner') === 'alerts' ? 'alerts' : 'recordings',
    kind,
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
  sourceOwner?: 'alerts' | 'recordings';
  label?: string;
};

export function buildRecordingPageQueryString(filters: RecordingPageQueryInput, search = '') {
  const q = new URLSearchParams(search);
  q.delete('site');
  if (filters.recordingId && filters.sourceOwner === 'alerts') q.set('sourceOwner', 'alerts');
  else q.delete('sourceOwner');
  if (filters.kind && filters.kind !== 'all') q.set('kind', filters.kind);
  else q.delete('kind');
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

export function buildRecordingDetailQueryString(search: string, recordingId?: string, sourceOwner: 'alerts' | 'recordings' = 'recordings') {
  const q = new URLSearchParams(search);
  if (recordingId) q.set('recordingId', recordingId);
  else q.delete('recordingId');
  if (recordingId && sourceOwner === 'alerts') q.set('sourceOwner', sourceOwner);
  else q.delete('sourceOwner');
  return q.size ? `?${q.toString()}` : '';
}

export function buildCatalogQueryString(filters: Omit<RecordingsQueryInput, 'page'> & { cursor?: string } = {}) {
  const q = new URLSearchParams(buildRecordingsQueryString(filters));
  q.delete('page');
  q.set('includeFidelity', '1');
  q.set('limit', String(Math.min(filters.limit ?? 50, 100)));
  if (filters.cursor) q.set('cursor', filters.cursor);
  if (filters.kind && filters.kind !== 'all') q.set('kind', filters.kind);
  return `?${q.toString()}`;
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
