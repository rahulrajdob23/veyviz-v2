import type { MobileApiResult } from '../../services/mobileApiClient';
import { createReactNativeWebRtcVideoAdapter } from '../../services/mobileReactNativeWebRtcAdapter';
import type { NativeMobileSessionRuntime } from '../../services/mobileSessionRuntime';
import {
  createNativeWhepSessionRuntimeFromEnv,
  type MobileCompatibilityLeaseRenewalEvent,
  type MobileWhepSessionDescriptor,
  type MobileWhepStage,
  type MobileWhepStopReason,
  type NativeMobileWhepSessionRuntime,
} from '../../services/mobileWhepSessionRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';
import { traceMobileLiveLifecycle } from '../../services/mobileLiveLifecycleTrace';
type GridCameraIdentity = { resourceId: string; cameraId: string; agentId?: string };
export type NativeLiveGridState =
  | 'idle'
  | 'requesting'
  | 'connecting'
  | 'playing'
  | 'recovering'
  | 'paused'
  | 'offline'
  | 'unavailable';
export type NativeLiveGridStopReason =
  | 'offscreen'
  | 'preview_budget_evicted'
  | 'app_backgrounded'
  | 'peer_disconnected'
  | 'peer_failed'
  | 'lease_renewal_failed'
  | 'stream_token_expired'
  | 'first_frame_timeout'
  | 'network_unavailable'
  | 'camera_source_unavailable'
  | 'permission_denied'
  | 'user_closed'
  | 'navigation_away'
  | 'session_replaced'
  | 'recovery_exhausted';
/** Contains no endpoint, bearer token, stream token, SDP, or credential fields. */
export type NativeLiveGridPlaybackEvent = Readonly<{
  cameraResourceId: string;
  state: NativeLiveGridState;
  previousState: NativeLiveGridState;
  reason?: NativeLiveGridStopReason;
  stage?: MobileWhepStage;
  attempt: number;
  elapsedMs: number;
  timestamp: string;
  remoteStreamAttached: boolean;
}>;
type RuntimeInput = {
  onRemoteStreamUrl: (url: string | undefined) => void;
  onStage: (stage: MobileWhepStage) => void;
  onStopReason: (reason: MobileWhepStopReason) => void;
  onCompatibilityLeaseRenewal: (event: MobileCompatibilityLeaseRenewalEvent) => void;
};
type Slot = {
  generation: number;
  starting?: Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
  camera: GridCameraIdentity;
  observers: Set<(url: string | undefined) => void>;
  runtime?: NativeMobileWhepSessionRuntime;
  state: NativeLiveGridState;
  attempt: number;
  startedAt: number;
  lastStage?: MobileWhepStage;
  remoteStreamUrl?: string;
  recovering?: Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
};
const DEFAULT_MAX_SESSIONS = 6,
  DEFAULT_MAX_RECOVERY_ATTEMPTS = 3;
const RETRYABLE = new Set<NativeLiveGridStopReason>([
  'peer_disconnected',
  'peer_failed',
  'lease_renewal_failed',
  'stream_token_expired',
  'first_frame_timeout',
  'network_unavailable',
]);
const PAUSED = new Set<NativeLiveGridStopReason>([
  'offscreen',
  'preview_budget_evicted',
  'app_backgrounded',
]);
/** Bounded visible-grid pool. Recovery reloads app session, descriptor, and peer. */
export class NativeLiveGridPlaybackPool {
  private readonly active = new Map<string, Slot>();
  private generation = 0;
  constructor(
    private readonly options: {
      api: VeyvizApiPorts;
      sessions: NativeMobileSessionRuntime;
      maxSessions?: number;
      maxRecoveryAttempts?: number;
      retryBaseMs?: number;
      onEvent?: (event: NativeLiveGridPlaybackEvent) => void;
      createRuntime?: (input: RuntimeInput) => NativeMobileWhepSessionRuntime;
      delay?: (ms: number) => Promise<void>;
    },
  ) {}
  start(
    camera: GridCameraIdentity,
    onRemoteStreamUrl: (url: string | undefined) => void,
  ): Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>> {
    const cameraId = camera.cameraId?.trim(),
      key = gridKey(camera);
    if (!cameraId || !key) return Promise.resolve(error('Select an authorized camera first.'));
    const existing = this.active.get(key);
    if (existing) {
      existing.observers.add(onRemoteStreamUrl);
      if (existing.remoteStreamUrl) this.deliver(onRemoteStreamUrl, existing.remoteStreamUrl);
      if (existing.starting) return existing.starting;
      if (existing.recovering) return existing.recovering;
      if (existing.state === 'playing') {
        return Promise.resolve({
          ok: true as const,
          data: { cameraId, status: 'connected' as const },
          meta: {},
        });
      }
      return this.startSlot(key, existing);
    }
    const maximum = Math.max(1, Math.min(8, this.options.maxSessions ?? DEFAULT_MAX_SESSIONS));
    if (this.active.size >= maximum) {
      const oldest = this.active.entries().next().value as [string, Slot] | undefined;
      if (oldest) void this.remove(oldest[0], oldest[1], 'preview_budget_evicted');
    }
    const slot: Slot = {
      generation: ++this.generation,
      camera,
      observers: new Set([onRemoteStreamUrl]),
      state: 'idle',
      attempt: 0,
      startedAt: Date.now(),
    };
    this.active.set(key, slot);
    return this.startSlot(key, slot);
  }
  async stop(camera: GridCameraIdentity, reason: NativeLiveGridStopReason = 'offscreen') {
    const key = gridKey(camera);
    if (!key) return;
    const slot = this.active.get(key);
    if (slot) await this.remove(key, slot, reason);
  }
  async stopByResourceId(cameraResourceId: string, reason: NativeLiveGridStopReason = 'offscreen') {
    const entry = Array.from(this.active.entries()).find(
      ([, slot]) => slot.camera.resourceId === cameraResourceId,
    );
    if (entry) await this.remove(entry[0], entry[1], reason);
  }
  async stopAll(reason: NativeLiveGridStopReason = 'app_backgrounded') {
    const entries = Array.from(this.active.entries());
    this.active.clear();
    await Promise.allSettled(entries.map(([key, slot]) => this.remove(key, slot, reason)));
  }
  size() {
    return this.active.size;
  }
  private async connect(
    key: string,
    slot: Slot,
  ): Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>> {
    const generation = ++slot.generation;
    slot.lastStage = undefined;
    this.emit(slot, 'requesting');
    const session = await this.options.sessions.loadSession();
    if (!session || !this.current(key, slot, generation)) {
      if (this.active.get(key) === slot) {
        this.emit(slot, 'unavailable', 'permission_denied');
        this.active.delete(key);
      }
      return error('Sign in is required before starting a live preview.');
    }
    const descriptor = await this.descriptor(slot.camera, session, generation);
    if (!this.current(key, slot, generation)) return error('The live preview was superseded.');
    if (!descriptor.ok) {
      this.emit(slot, descriptor.error.retryable ? 'offline' : 'unavailable', classify(descriptor));
      return descriptor;
    }
    const cameraId = slot.camera.cameraId.trim();
    let runtime!: NativeMobileWhepSessionRuntime;
    runtime = this.runtime({
      onRemoteStreamUrl: (url) => {
        slot.remoteStreamUrl = url;
        if (this.current(key, slot, generation) && slot.runtime === runtime) {
          this.broadcast(slot, url);
          this.emit(slot, slot.state, undefined, slot.lastStage);
        }
      },
      onStage: (stage) => {
        if (!this.current(key, slot, generation) || slot.runtime !== runtime) return;
        slot.lastStage = stage;
        if (stage === 'playing') this.emit(slot, 'playing', undefined, stage);
        else if (stage !== 'stopped') this.emit(slot, 'connecting', undefined, stage);
      },
      onStopReason: (reason) => {
        if (this.current(key, slot, generation) && slot.runtime === runtime)
          void this.recover(key, slot, reason);
      },
      onCompatibilityLeaseRenewal: (event) => {
        if (!this.current(key, slot, generation) || slot.runtime !== runtime) return;
        traceMobileLiveLifecycle(`compatibility_lease_${event.outcome}`, {
          poolGeneration: slot.generation,
          sessionAttemptId: `grid-${slot.generation}-${slot.attempt}`,
          canonicalCameraResourceId: slot.camera.resourceId,
          shortCameraId: slot.camera.cameraId,
          agentId: slot.camera.agentId,
          playbackCurrent: slot.state,
          reason: event.reason,
          retryCount: event.attempt,
        });
      },
    });
    slot.runtime = runtime;
    if (!valid(descriptor.data, cameraId)) {
      slot.runtime = undefined;
      await runtime.releaseUnusedCompatibilityLease({ session, cameraId, stream: descriptor.data });
      this.emit(slot, 'unavailable', 'camera_source_unavailable');
      return error('Mobile WHEP preview data is invalid.');
    }
    traceMobileLiveLifecycle('codec_selected', {
      poolGeneration: slot.generation,
      sessionAttemptId: `grid-${slot.generation}-${slot.attempt}`,
      canonicalCameraResourceId: slot.camera.resourceId,
      shortCameraId: slot.camera.cameraId,
      agentId: slot.camera.agentId,
      playbackCurrent: slot.state,
      streamVariant: descriptor.data.variant,
      videoCodec: descriptor.data.codec,
      selectionReason: descriptor.data.selectionReason,
      decoderFallback: descriptor.data.decoderFallback,
    });
    this.emit(slot, 'connecting');
    const started = await runtime.startLiveSession({
      session,
      cameraId,
      streamToken: descriptor.data.streamToken,
      stream: descriptor.data,
    });
    if (!started.ok || !this.current(key, slot, generation)) {
      if (slot.runtime === runtime) slot.runtime = undefined;
      await runtime.dispose();
      this.broadcast(slot, undefined);
      if (this.active.get(key) === slot) {
        const reason = started.ok ? 'session_replaced' : classify(started, slot.lastStage);
        this.emit(
          slot,
          started.ok ? 'idle' : reason === 'network_unavailable' ? 'offline' : 'unavailable',
          reason,
        );
      }
      return started.ok ? error('The live preview was superseded.') : started;
    }
    if (slot.remoteStreamUrl) this.broadcast(slot, slot.remoteStreamUrl);
    this.emit(slot, 'playing');
    return { ok: true, data: { cameraId, status: 'connected' }, meta: started.meta };
  }
  private recover(key: string, slot: Slot, reason: NativeLiveGridStopReason) {
    if (slot.recovering) return slot.recovering;
    const task = this.runRecovery(key, slot, reason).finally(() => {
      if (slot.recovering === task) slot.recovering = undefined;
    });
    slot.recovering = task;
    return task;
  }
  private async runRecovery(
    key: string,
    slot: Slot,
    reason: NativeLiveGridStopReason,
  ): Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>> {
    if (!RETRYABLE.has(reason) || this.active.get(key) !== slot) {
      this.emit(slot, 'unavailable', reason);
      return error('The live preview is unavailable.');
    }
    slot.generation += 1;
    await this.dispose(slot);
    slot.remoteStreamUrl = undefined;
    this.broadcast(slot, undefined);
    const maximum = Math.max(
      0,
      Math.min(5, this.options.maxRecoveryAttempts ?? DEFAULT_MAX_RECOVERY_ATTEMPTS),
    );
    let last: MobileApiResult<{ cameraId: string; status: 'connected' }> = error(
      'The live preview is unavailable.',
      true,
    );
    for (let attempt = 1; attempt <= maximum && this.active.get(key) === slot; attempt++) {
      slot.attempt = attempt;
      this.emit(slot, 'recovering', reason);
      await (this.options.delay ?? delay)(
        Math.min(5000, Math.max(0, this.options.retryBaseMs ?? 500) * attempt),
      );
      if (this.active.get(key) !== slot) return error('The live preview was superseded.');
      last = await this.connect(key, slot);
      if (last.ok) return last;
      const next = classify(last, slot.lastStage);
      if (!RETRYABLE.has(next)) return last;
      reason = next;
    }
    if (this.active.get(key) === slot) this.emit(slot, 'unavailable', 'recovery_exhausted');
    return last;
  }
  private descriptor(camera: GridCameraIdentity, session: AuthSession, generation: number) {
    return this.options.api.requestStreamToken(
      session,
      {
        resourceId: camera.resourceId,
        agentId: camera.agentId ?? '',
        cameraId: camera.cameraId.trim(),
      },
      {
        quality: 'sd',
        surfaceId: `mobile-grid:${camera.cameraId.trim()}`,
      },
    );
  }
  private runtime(input: RuntimeInput) {
    return (
      this.options.createRuntime?.(input) ??
      createNativeWhepSessionRuntimeFromEnv({
        mediaAdapter: createReactNativeWebRtcVideoAdapter({
          onRemoteStreamUrl: input.onRemoteStreamUrl,
        }),
        onStage: input.onStage,
        onStopReason: input.onStopReason,
        onCompatibilityLeaseRenewal: input.onCompatibilityLeaseRenewal,
      })
    );
  }
  private async remove(key: string, slot: Slot, reason: NativeLiveGridStopReason) {
    if (this.active.get(key) === slot) this.active.delete(key);
    slot.generation++;
    await this.dispose(slot);
    slot.remoteStreamUrl = undefined;
    this.broadcast(slot, undefined);
    this.emit(slot, PAUSED.has(reason) ? 'paused' : 'idle', reason);
  }
  private async dispose(slot: Slot) {
    const runtime = slot.runtime;
    slot.runtime = undefined;
    if (runtime) await runtime.dispose();
  }
  private current(key: string, slot: Slot, generation: number) {
    return this.active.get(key) === slot && slot.generation === generation;
  }
  private startSlot(
    key: string,
    slot: Slot,
  ): Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>> {
    let task!: Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>>;
    task = (async () => {
      const initial = await this.connect(key, slot);
      if (slot.recovering) return slot.recovering;
      if (initial.ok || this.active.get(key) !== slot) return initial;
      const reason = classify(initial, slot.lastStage);
      return RETRYABLE.has(reason) ? this.recover(key, slot, reason) : initial;
    })().finally(() => {
      if (slot.starting === task) slot.starting = undefined;
    });
    slot.starting = task;
    return task;
  }
  private broadcast(slot: Slot, url: string | undefined) {
    slot.observers.forEach((observer) => this.deliver(observer, url));
  }
  private deliver(observer: (url: string | undefined) => void, url: string | undefined) {
    try {
      observer(url);
    } catch {
      // A detached view observer cannot break the shared camera session.
    }
  }
  private emit(
    slot: Slot,
    state: NativeLiveGridState,
    reason?: NativeLiveGridStopReason,
    stage?: MobileWhepStage,
  ) {
    const previousState = slot.state;
    slot.state = state;
    traceMobileLiveLifecycle('live_ui_state_changed', {
      poolGeneration: slot.generation,
      sessionAttemptId: `grid-${slot.generation}-${slot.attempt}`,
      canonicalCameraResourceId: slot.camera.resourceId,
      shortCameraId: slot.camera.cameraId,
      agentId: slot.camera.agentId,
      playbackPrevious: previousState,
      playbackCurrent: state,
      reason,
      retryCount: slot.attempt,
      remoteAttached: Boolean(slot.remoteStreamUrl),
    });
    this.options.onEvent?.({
      cameraResourceId: slot.camera.resourceId,
      previousState,
      state,
      reason,
      stage,
      attempt: slot.attempt,
      elapsedMs: Math.max(0, Date.now() - slot.startedAt),
      timestamp: new Date().toISOString(),
      remoteStreamAttached: Boolean(slot.remoteStreamUrl),
    });
  }
}
function valid(d: MobileWhepSessionDescriptor, cameraId: string) {
  return (
    d.cameraId === cameraId &&
    d.transport === 'whep' &&
    (d.variant === 'sd' || d.variant === 'sd_h264') &&
    d.whepEndpoint.startsWith('/api/mobile/v1/live/whep/') &&
    Boolean(d.streamToken?.trim())
  );
}
function classify(
  result: MobileApiResult<unknown>,
  stage?: MobileWhepStage,
): NativeLiveGridStopReason {
  if (stage === 'waiting_first_frame') return 'first_frame_timeout';
  if (result.ok) return 'camera_source_unavailable';
  const code = result.error.code.toUpperCase();
  if (code.includes('DENIED') || code.includes('FORBIDDEN') || code.includes('PERMISSION'))
    return 'permission_denied';
  if (code.includes('TOKEN') || code.includes('AUTH') || code.includes('SESSION'))
    return 'stream_token_expired';
  if (code.includes('NETWORK') || result.error.retryable) return 'network_unavailable';
  return 'camera_source_unavailable';
}
function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
function gridKey(camera: GridCameraIdentity) {
  const r = camera.resourceId?.trim(),
    c = camera.cameraId?.trim(),
    a = camera.agentId?.trim();
  return r && c && a ? `${a}:${r}:${c}` : undefined;
}
function error(message: string, retryable = false): MobileApiResult<never> {
  return { ok: false, error: { code: 'MOBILE_CAPABILITY_DISABLED', message, retryable }, meta: {} };
}
