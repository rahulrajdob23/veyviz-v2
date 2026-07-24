export type MobileLiveTraceFields = Readonly<{
  lifecycleSource?: string;
  lifecycleEpoch?: number;
  poolGeneration?: number;
  sessionAttemptId?: string;
  canonicalCameraResourceId?: string;
  shortCameraId?: string;
  agentId?: string;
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
  streamVariant?: string;
  videoCodec?: string;
  selectionReason?: string;
  decoderFallback?: string;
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
    lifecycleEpoch: fields.lifecycleEpoch,
    poolGeneration: fields.poolGeneration,
    sessionAttemptId: safeText(fields.sessionAttemptId),
    canonicalCameraResourceId: safeText(fields.canonicalCameraResourceId),
    shortCameraId: safeText(fields.shortCameraId),
    agentId: safeText(fields.agentId),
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
    streamVariant: safeText(fields.streamVariant),
    videoCodec: safeText(fields.videoCodec),
    selectionReason: safeText(fields.selectionReason),
    decoderFallback: safeText(fields.decoderFallback),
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
