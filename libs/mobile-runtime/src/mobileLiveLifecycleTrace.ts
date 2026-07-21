export type MobileLiveTraceFields = Readonly<{
  lifecycleSource?: string;
  lifecycleGeneration?: number;
  lifecycleEpoch?: number;
  poolGeneration?: number;
  attemptId?: string;
  sessionAttemptId?: string;
  canonicalCameraResourceId?: string;
  shortCameraId?: string;
  agentId?: string;
  surface?: 'dashboard' | 'live_grid' | 'fullscreen';
  activeTab?: string;
  appActive?: boolean;
  surfaceActive?: boolean;
  cardVisible?: boolean;
  shutdownState?: string;
  playbackPrevious?: string;
  playbackCurrent?: string;
  reason?: string;
  retryCount?: number;
  remoteAttached?: boolean;
  visibleCameraCount?: number;
  visibilityFrozen?: boolean;
}>;
export type MobileLiveTraceRecord = MobileLiveTraceFields &
  Readonly<{
    sequence: number;
    event: string;
    monotonicTimestampMs: number;
    wallClockTimestamp: string;
  }>;
const CAPACITY = 512,
  records: MobileLiveTraceRecord[] = [],
  startedAt = Date.now();
let sequence = 0;
const safeText = (value: unknown) =>
  typeof value === 'string' ? value.replace(/[^a-zA-Z0-9_:.@/-]/g, '_').slice(0, 180) : undefined;
function monotonicNow() {
  const value = globalThis.performance?.now?.();
  return Number.isFinite(value) ? Number(value) : Date.now() - startedAt;
}
/** Bounded redacted lifecycle evidence; no arbitrary metadata escape hatch exists. */
export function traceMobileLiveLifecycle(event: string, fields: MobileLiveTraceFields = {}) {
  const record: MobileLiveTraceRecord = {
    sequence: ++sequence,
    event: safeText(event) || 'unknown',
    monotonicTimestampMs: monotonicNow(),
    wallClockTimestamp: new Date().toISOString(),
    lifecycleSource: safeText(fields.lifecycleSource),
    lifecycleGeneration: fields.lifecycleGeneration,
    lifecycleEpoch: fields.lifecycleEpoch,
    poolGeneration: fields.poolGeneration,
    attemptId: safeText(fields.attemptId),
    sessionAttemptId: safeText(fields.sessionAttemptId),
    canonicalCameraResourceId: safeText(fields.canonicalCameraResourceId),
    shortCameraId: safeText(fields.shortCameraId),
    agentId: safeText(fields.agentId),
    surface: fields.surface,
    activeTab: safeText(fields.activeTab),
    appActive: fields.appActive,
    surfaceActive: fields.surfaceActive,
    cardVisible: fields.cardVisible,
    shutdownState: safeText(fields.shutdownState),
    playbackPrevious: safeText(fields.playbackPrevious),
    playbackCurrent: safeText(fields.playbackCurrent),
    reason: safeText(fields.reason),
    retryCount: fields.retryCount,
    remoteAttached: fields.remoteAttached,
    visibleCameraCount: fields.visibleCameraCount,
    visibilityFrozen: fields.visibilityFrozen,
  };
  records.push(record);
  if (records.length > CAPACITY) records.splice(0, records.length - CAPACITY);
  console.info('veyviz_live_lifecycle_trace', JSON.stringify(record));
  return record;
}
export const getMobileLiveLifecycleTrace = () => records.map((record) => ({ ...record }));
export function clearMobileLiveLifecycleTraceForTest() {
  records.splice(0);
  sequence = 0;
}
