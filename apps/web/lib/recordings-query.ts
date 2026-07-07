export type RecordingsQueryInput = {
  cameraId?: string;
  page?: number;
  limit?: number;
  from?: number;
  to?: number;
};

function shouldSendCameraFilter(cameraId?: string) {
  const normalized = cameraId?.trim();
  return Boolean(normalized && normalized.toLowerCase() !== 'all');
}

export function buildRecordingsQueryString(filters: RecordingsQueryInput = {}) {
  const q = new URLSearchParams();
  if (shouldSendCameraFilter(filters.cameraId)) {
    q.set('cameraId', filters.cameraId!.trim());
  }
  q.set('page', String(filters.page ?? 1));
  q.set('limit', String(filters.limit ?? 50));
  if (filters.from) q.set('from', String(filters.from));
  if (filters.to) q.set('to', String(filters.to));
  return `?${q.toString()}`;
}
