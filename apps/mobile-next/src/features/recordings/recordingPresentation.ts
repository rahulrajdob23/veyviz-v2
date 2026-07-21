import {
  MobileRecordingDetailSchema,
  MobileRecordingSummarySchema,
  type MobileRecordingDetail,
  type MobileRecordingSummary,
} from '@veyviz/contracts';
type OwnerRecording = Record<string, unknown> & { mobileP0?: unknown };
type OwnerRecordingDetail = { p0?: unknown };

export type RecordingWindow = 'all' | '24h' | '7d';

export function recordingSummaryFromOwner(row: OwnerRecording): MobileRecordingSummary | null {
  const parsed = MobileRecordingSummarySchema.safeParse(row.mobileP0);
  return parsed.success ? parsed.data : null;
}

export function recordingDetailFromOwner(
  detail: OwnerRecordingDetail,
): MobileRecordingDetail | null {
  const parsed = MobileRecordingDetailSchema.safeParse(detail.p0);
  return parsed.success ? parsed.data : null;
}

export function recordingTimeFilter(window: RecordingWindow, now = Date.now()) {
  if (window === 'all') return {};
  const duration = window === '24h' ? 24 * 60 * 60 * 1_000 : 7 * 24 * 60 * 60 * 1_000;
  return { from: now - duration, to: now };
}

export function displayLocation(recording: MobileRecordingSummary) {
  return [recording.location.floorName, recording.location.siteName].filter(Boolean).join(' / ');
}

export function recordingDuration(recording: MobileRecordingSummary) {
  if (!recording.endedAt) return 'Recording in progress';
  const durationMs = Date.parse(recording.endedAt) - Date.parse(recording.startedAt);
  if (!Number.isFinite(durationMs) || durationMs < 0) return 'Duration unavailable';
  const seconds = Math.floor(durationMs / 1_000);
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function recordingDetailDestination(recordingId: string) {
  return { pathname: '/recording/[recordingId]' as const, params: { recordingId } };
}

export function relatedAlertDestination(alertId: string) {
  return { pathname: '/alert/[alertId]' as const, params: { alertId } };
}

export function relatedCameraDestination(cameraResourceId: string) {
  return {
    pathname: '/camera/[cameraResourceId]' as const,
    params: { cameraResourceId },
  };
}

export function privateMediaUrl(baseUrl: string, path: string) {
  const base = new URL(baseUrl.trim());
  if (base.protocol !== 'https:' || base.username || base.password) {
    throw new Error('A secure mobile API origin is required.');
  }
  if (!/^\/api\/mobile\/v1\/(?:recordings)\//.test(path) || path.includes('..')) {
    throw new Error('An approved private recording-media path is required.');
  }
  return `${base.origin}${path}`;
}

export function privateMediaCacheKey(recordingId: string, kind: 'thumbnail' | 'clip') {
  let hash = 2_166_136_261;
  for (const character of recordingId) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16_777_619);
  }
  return `recording-${(hash >>> 0).toString(16)}-${kind}.${kind === 'clip' ? 'mp4' : 'jpg'}`;
}
