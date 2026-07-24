import { UNCONFIGURED_API_BASE_URL, type MobileApiResult } from './mobileApiClient';
import type {
  MobileIceServer,
  NativeRemoteMediaStream,
  NativeVideoPlaybackAdapter,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';
import type { AuthSession } from './veyvizPorts';

export type {
  NativeRemoteMediaStream,
  NativeVideoPlaybackAdapter,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';

export type MobileWhepSessionDescriptor = {
  cameraId: string;
  transport: 'whep';
  variant: 'sd' | 'sd_h264';
  whepEndpoint: string;
  streamToken: string;
  expiresAt?: string;
  expiresInSec?: number;
  codec?: 'h265' | 'h264' | 'unknown';
  selectionReason?: 'direct_source_codec' | 'h264_compatibility';
  decoderFallback?: 'hardware_then_software' | 'none';
  compatibilityLease?: {
    leaseId: string;
    expiresAt: string;
    renewAfterMs: number;
  };
};

export type WhepSessionState = {
  cameraId: string;
  sessionId: string;
  status: 'connected';
  transport: 'whep';
};

export type MobileWhepStage =
  | 'requesting_ice'
  | 'creating_peer'
  | 'creating_offer'
  | 'negotiating'
  | 'attaching_track'
  | 'waiting_first_frame'
  | 'playing'
  | 'stopped';
export type MobileWhepStopReason =
  | 'peer_disconnected'
  | 'peer_failed'
  | 'lease_renewal_failed'
  | 'stream_token_expired'
  | 'first_frame_timeout'
  | 'network_unavailable'
  | 'camera_source_unavailable'
  | 'permission_denied';
export type MobileCompatibilityLeaseRenewalEvent = Readonly<{
  outcome: 'renewed' | 'retrying' | 'failed';
  attempt: number;
  reason?: 'network_error' | 'invalid_state' | `http_${number}`;
}>;

export type NativeMobileWhepSessionRuntimeOptions = {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  mediaAdapter?: NativeWebRtcVideoAdapter;
  createPeerConnection?: (iceServers?: MobileIceServer[]) => NativeWhepPeerAdapter | null;
  videoPlayback?: NativeVideoPlaybackAdapter;
  startupTimeoutMs?: number;
  firstFrameTimeoutMs?: number;
  cleanupTimeoutMs?: number;
  compatibilityRenewMaxRetries?: number;
  compatibilityRenewRetryBaseMs?: number;
  onStage?: (stage: MobileWhepStage) => void;
  onStopReason?: (reason: MobileWhepStopReason) => void;
  onCompatibilityLeaseRenewal?: (event: MobileCompatibilityLeaseRenewalEvent) => void;
};

export type StartLiveWhepSessionInput = {
  session: AuthSession;
  cameraId: string;
  streamToken?: string;
  stream?: MobileWhepSessionDescriptor;
};

export type PatchLiveWhepSessionInput = StartLiveWhepSessionInput & {
  sessionId: string;
  sdpFragment: string;
};

export type CloseLiveWhepSessionInput = StartLiveWhepSessionInput & {
  sessionId: string;
};

type PendingSession = {
  generation: number;
  controller: AbortController;
  peer?: NativeWhepPeerAdapter;
  unsubscribe?: () => void;
  connectionFailureUnsubscribe?: () => void;
  cancel?: (reason?: string) => void;
};

type ActiveSession = {
  cameraId: string;
  sessionId: string;
  endpoint: string;
  streamToken: string;
  accessToken: string;
  peer: NativeWhepPeerAdapter;
  unsubscribe?: () => void;
  connectionFailureUnsubscribe?: () => void;
  compatibilityLeaseId?: string;
  compatibilityRenewAfterMs?: number;
  compatibilityRenewTimer?: ReturnType<typeof setTimeout>;
  compatibilityRenewFailures: number;
};

const DEFAULT_STARTUP_TIMEOUT_MS = 30_000;
const MAX_STARTUP_TIMEOUT_MS = 45_000;
const DEFAULT_FIRST_FRAME_TIMEOUT_MS = 15_000;
const COMPATIBILITY_STARTUP_TIMEOUT_MS = 45_000;
const COMPATIBILITY_FIRST_FRAME_TIMEOUT_MS = 30_000;

export class NativeMobileWhepSessionRuntime {
  private readonly fetchImpl: typeof fetch;
  private readonly createPeerConnection: (
    iceServers?: MobileIceServer[],
  ) => NativeWhepPeerAdapter | null;
  private readonly videoPlayback: NativeVideoPlaybackAdapter;
  private active?: ActiveSession;
  private pending?: PendingSession;
  private operationGeneration = 0;

  constructor(private readonly options: NativeMobileWhepSessionRuntimeOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.createPeerConnection =
      options.createPeerConnection ??
      ((iceServers) => options.mediaAdapter?.createPeerConnection(iceServers) ?? null);
    this.videoPlayback =
      options.videoPlayback ?? options.mediaAdapter?.videoPlayback ?? missingPlayback();
  }

  async startLiveSession(
    input: StartLiveWhepSessionInput,
  ): Promise<MobileApiResult<WhepSessionState>> {
    const descriptor = validateDescriptor(input.cameraId, input.stream);
    if (!descriptor.ok) return descriptor;
    await this.stopLiveSession();

    const generation = ++this.operationGeneration;
    const controller = new AbortController();
    const pending: PendingSession = { generation, controller };
    this.pending = pending;
    const compatibilitySession = descriptor.data.variant === 'sd_h264';
    const requestedStartupTimeoutMs =
      this.options.startupTimeoutMs ??
      (compatibilitySession ? COMPATIBILITY_STARTUP_TIMEOUT_MS : DEFAULT_STARTUP_TIMEOUT_MS);
    const timeoutMs = Math.max(1_000, Math.min(requestedStartupTimeoutMs, MAX_STARTUP_TIMEOUT_MS));
    const requestedFirstFrameTimeoutMs =
      this.options.firstFrameTimeoutMs ??
      (compatibilitySession
        ? COMPATIBILITY_FIRST_FRAME_TIMEOUT_MS
        : DEFAULT_FIRST_FRAME_TIMEOUT_MS);
    const firstFrameTimeoutMs = Math.max(1_000, Math.min(requestedFirstFrameTimeoutMs, timeoutMs));
    let rejectStartup: ((error: Error) => void) | undefined;
    const startupFailed = new Promise<never>((_resolve, reject) => {
      rejectStartup = reject;
    });
    void startupFailed.catch(() => undefined);
    pending.cancel = (reason = 'mobile WHEP startup was cancelled') => {
      rejectStartup?.(new Error(reason));
    };
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const armTimeout = (delayMs: number, reason: string) => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        controller.abort();
        pending.cancel?.(reason);
      }, delayMs);
    };
    armTimeout(timeoutMs, 'mobile WHEP negotiation timed out');
    const ensureCurrent = () => {
      if (
        controller.signal.aborted ||
        this.operationGeneration !== generation ||
        this.pending !== pending
      ) {
        throw new Error('mobile WHEP startup was cancelled');
      }
    };

    const endpoint = this.resolveEndpoint(descriptor.data.whepEndpoint);
    if (!endpoint) {
      if (this.pending === pending) this.pending = undefined;
      if (timeout) clearTimeout(timeout);
      await this.releaseCompatibilityLease(
        input.session.accessToken,
        descriptor.data.compatibilityLease?.leaseId,
        'playback_failed',
      );
      return validationFailure('Mobile WHEP session endpoint is invalid.');
    }

    let peer: NativeWhepPeerAdapter | undefined;
    let unsubscribe: (() => void) | undefined;
    let connectionFailureUnsubscribe: (() => void) | undefined;
    let stage = 'network credentials';
    this.options.onStage?.('requesting_ice');
    try {
      const iceServers = await this.fetchIceServers(input.session.accessToken, controller.signal);
      ensureCurrent();
      if (!iceServers.ok) throw new Error('network credentials unavailable');

      this.options.onStage?.('creating_peer');
      peer = this.createPeerConnection(iceServers.data) ?? undefined;
      if (!peer) throw new Error('native WebRTC unavailable');
      pending.peer = peer;
      connectionFailureUnsubscribe = peer.subscribeToConnectionFailure?.((state) => {
        this.options.onStopReason?.(state === 'failed' ? 'peer_failed' : 'peer_disconnected');
        if (this.pending === pending) {
          pending.cancel?.(`native WebRTC peer ${state}`);
        } else if (this.active?.peer === peer) {
          void this.stopLiveSession();
        }
      });
      pending.connectionFailureUnsubscribe = connectionFailureUnsubscribe;

      let resolveRemoteTrack: (() => void) | undefined;
      let rejectRemoteTrack: ((error: Error) => void) | undefined;
      const remoteTrackAttached = new Promise<void>((resolve, reject) => {
        resolveRemoteTrack = resolve;
        rejectRemoteTrack = reject;
      });
      unsubscribe = peer.subscribeToRemoteStream?.((stream) => {
        if (this.operationGeneration !== generation || this.pending !== pending) return;
        void Promise.resolve(this.videoPlayback.attachRemoteStream(stream)).then(
          () => resolveRemoteTrack?.(),
          () => rejectRemoteTrack?.(new Error('remote video track could not be attached')),
        );
      });
      pending.unsubscribe = unsubscribe;
      if (!unsubscribe) throw new Error('remote video track subscription unavailable');

      stage = 'peer offer';
      this.options.onStage?.('creating_offer');
      const offer = normalizeDescription(await peer.createOffer(), 'offer');
      ensureCurrent();
      if (!offer) throw new Error('offer unavailable');
      stage = 'local description';
      await peer.setLocalDescription(offer);
      ensureCurrent();
      await peer.waitForIceGatheringComplete?.(Math.min(8_000, timeoutMs));
      ensureCurrent();
      const gatheredOffer = peer.getLocalDescription?.() ?? offer;

      stage = 'gateway negotiation';
      this.options.onStage?.('negotiating');
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: this.headers(input.session.accessToken, descriptor.data.streamToken, {
          accept: 'application/sdp',
          'content-type': 'application/sdp',
        }),
        body: gatheredOffer.sdp,
        signal: controller.signal,
      });
      ensureCurrent();
      const answer = await response.text();
      ensureCurrent();
      const sessionEndpoint = this.resolveSessionEndpoint(
        response.headers.get('location'),
        endpoint,
      );
      const hasSdpAnswer = answer.trimStart().startsWith('v=');
      if (!response.ok || !sessionEndpoint || !hasSdpAnswer) {
        throw new Error(
          `WHEP negotiation failed (status=${response.status}, location=${Boolean(sessionEndpoint)}, sdp=${hasSdpAnswer})`,
        );
      }
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.warn(`Veyviz WHEP answer candidates: ${summarizeIceCandidates(answer)}`);
      }
      stage = 'remote description';
      await peer.setRemoteDescription({ type: 'answer', sdp: answer });
      ensureCurrent();
      stage = 'remote video track';
      this.options.onStage?.('attaching_track');
      await Promise.race([remoteTrackAttached, startupFailed]);
      ensureCurrent();
      stage = 'renderable video';
      this.options.onStage?.('waiting_first_frame');
      armTimeout(firstFrameTimeoutMs, 'mobile WHEP first frame timed out');
      if (!peer.waitForRenderableMedia) {
        throw new Error('native WebRTC renderability evidence unavailable');
      }
      await Promise.race([peer.waitForRenderableMedia(firstFrameTimeoutMs), startupFailed]);
      ensureCurrent();

      const sessionId = sessionEndpoint.split('/').filter(Boolean).at(-1) || 'whep';
      this.pending = undefined;
      this.active = {
        cameraId: descriptor.data.cameraId,
        sessionId,
        endpoint: sessionEndpoint,
        streamToken: descriptor.data.streamToken,
        accessToken: input.session.accessToken,
        peer,
        unsubscribe,
        connectionFailureUnsubscribe,
        compatibilityLeaseId: descriptor.data.compatibilityLease?.leaseId,
        compatibilityRenewAfterMs: descriptor.data.compatibilityLease?.renewAfterMs,
        compatibilityRenewFailures: 0,
      };
      this.scheduleCompatibilityRenewal(this.active);
      this.options.onStage?.('playing');
      return {
        ok: true,
        data: {
          cameraId: descriptor.data.cameraId,
          sessionId,
          status: 'connected',
          transport: 'whep',
        },
        meta: {},
      };
    } catch (caught) {
      const cancelled = controller.signal.aborted || this.operationGeneration !== generation;
      const caughtMessage = diagnosticMessage(caught);
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.warn(`Veyviz WHEP negotiation failed: ${caughtMessage.slice(0, 160)}`);
      }
      const preserveCompatibilityLease =
        compatibilitySession && caughtMessage.toLowerCase().includes('first frame');
      if (this.pending === pending) this.pending = undefined;
      unsubscribe?.();
      connectionFailureUnsubscribe?.();
      if (peer) await closePeer(peer);
      if (!cancelled) await this.videoPlayback.detachRemoteStream();
      if (!preserveCompatibilityLease) {
        await this.releaseCompatibilityLease(
          input.session.accessToken,
          descriptor.data.compatibilityLease?.leaseId,
          'playback_failed',
        );
      }
      return cancelled
        ? unavailable('Mobile live video startup was cancelled or timed out.')
        : unavailable(
            typeof __DEV__ !== 'undefined' && __DEV__
              ? `Mobile live video failed during ${stage}: ${safeDiagnosticMessage(caught)}`
              : 'Mobile live video could not be started.',
          );
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
  async patchLiveSession(
    input: PatchLiveWhepSessionInput,
  ): Promise<MobileApiResult<{ patched: true }>> {
    const active = this.active;
    if (!active || active.sessionId !== input.sessionId || !input.sdpFragment.trim()) {
      return validationFailure('No matching mobile WHEP session is active.');
    }
    try {
      const response = await this.fetchImpl(active.endpoint, {
        method: 'PATCH',
        headers: this.headers(active.accessToken, active.streamToken, {
          'content-type': 'application/trickle-ice-sdpfrag',
          'if-match': '*',
        }),
        body: input.sdpFragment,
      });
      if (!response.ok) return unavailable('Mobile live video could not be updated.');
      return { ok: true, data: { patched: true }, meta: {} };
    } catch {
      return unavailable('Mobile live video could not be updated.');
    }
  }

  async closeLiveSession(
    input: CloseLiveWhepSessionInput,
  ): Promise<MobileApiResult<{ closed: true }>> {
    if (this.active && this.active.sessionId !== input.sessionId) {
      return validationFailure('No matching mobile WHEP session is active.');
    }
    return this.stopLiveSession();
  }

  async stopLiveSession(): Promise<MobileApiResult<{ closed: true }>> {
    this.operationGeneration += 1;
    const pending = this.pending;
    this.pending = undefined;
    pending?.controller.abort();
    pending?.cancel?.();

    const active = this.active;
    this.active = undefined;
    if (active?.compatibilityRenewTimer) clearTimeout(active.compatibilityRenewTimer);

    pending?.unsubscribe?.();
    pending?.connectionFailureUnsubscribe?.();
    active?.unsubscribe?.();
    active?.connectionFailureUnsubscribe?.();
    if (pending?.peer) await closePeer(pending.peer);
    if (active?.peer && active.peer !== pending?.peer) await closePeer(active.peer);
    if (pending || active) await this.videoPlayback.detachRemoteStream();

    if (active) {
      await Promise.all([
        this.runBoundedCleanup(
          this.fetchImpl(active.endpoint, {
            method: 'DELETE',
            headers: this.headers(active.accessToken, active.streamToken),
          }),
        ),
        this.releaseCompatibilityLease(
          active.accessToken,
          active.compatibilityLeaseId,
          'route_changed',
        ),
      ]);
    }
    return closed();
  }
  async releaseUnusedCompatibilityLease(
    input: StartLiveWhepSessionInput,
  ): Promise<MobileApiResult<{ closed: true }>> {
    const descriptor = validateDescriptor(input.cameraId, input.stream);
    if (!descriptor.ok) return descriptor;
    await this.releaseCompatibilityLease(
      input.session.accessToken,
      descriptor.data.compatibilityLease?.leaseId,
      'route_changed',
    );
    return closed();
  }

  handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    return state === 'active' ? Promise.resolve(closed()) : this.stopLiveSession();
  }

  handleNavigationAway() {
    return this.stopLiveSession();
  }

  dispose() {
    return this.stopLiveSession();
  }

  hasActiveSession() {
    return Boolean(this.active);
  }

  private resolveEndpoint(value: string) {
    if (!value.startsWith('/api/mobile/v1/live/whep/')) return undefined;
    try {
      return new URL(value, normalizedBaseUrl(this.options.baseUrl)).toString();
    } catch {
      return undefined;
    }
  }

  private resolveSessionEndpoint(location: string | null, requestEndpoint: string) {
    if (!location) return undefined;
    try {
      const resolved = new URL(location, requestEndpoint);
      const base = new URL(normalizedBaseUrl(this.options.baseUrl));
      if (
        resolved.origin !== base.origin ||
        !resolved.pathname.startsWith('/api/mobile/v1/live/whep/') ||
        resolved.search ||
        resolved.hash
      ) {
        return undefined;
      }
      return resolved.toString();
    } catch {
      return undefined;
    }
  }

  private headers(accessToken: string, streamToken: string, extra: Record<string, string> = {}) {
    return {
      authorization: `Bearer ${accessToken}`,
      'x-veyviz-stream-token': streamToken,
      'cache-control': 'no-store',
      ...extra,
    };
  }

  private scheduleCompatibilityRenewal(active: ActiveSession, retryAfterMs?: number) {
    if (!active.compatibilityLeaseId || !active.compatibilityRenewAfterMs) return;
    if (active.compatibilityRenewTimer) clearTimeout(active.compatibilityRenewTimer);
    const delayMs =
      retryAfterMs ?? Math.max(5_000, Math.min(active.compatibilityRenewAfterMs, 60_000));
    active.compatibilityRenewTimer = setTimeout(() => {
      active.compatibilityRenewTimer = undefined;
      void this.renewCompatibilityLease(active);
    }, delayMs);
  }

  private async renewCompatibilityLease(active: ActiveSession) {
    if (this.active !== active || !active.compatibilityLeaseId) return;
    try {
      const response = await this.fetchImpl(
        this.compatibilityLeaseEndpoint(active.compatibilityLeaseId),
        {
          method: 'PATCH',
          headers: {
            authorization: `Bearer ${active.accessToken}`,
            'cache-control': 'no-store',
          },
        },
      );
      if (!response.ok) {
        await this.handleCompatibilityRenewalFailure(
          active,
          `http_${response.status}`,
          isRetryableRenewalStatus(response.status),
        );
        return;
      }
      const payload = compatibilityLeaseRenewalData(await response.json().catch(() => undefined));
      if (
        !payload ||
        payload.state !== 'active' ||
        payload.leaseId !== active.compatibilityLeaseId
      ) {
        await this.handleCompatibilityRenewalFailure(active, 'invalid_state', false);
        return;
      }
      const attempt = active.compatibilityRenewFailures + 1;
      active.compatibilityRenewFailures = 0;
      this.options.onCompatibilityLeaseRenewal?.({ outcome: 'renewed', attempt });
      this.scheduleCompatibilityRenewal(active);
    } catch {
      await this.handleCompatibilityRenewalFailure(active, 'network_error', true);
    }
  }

  private async handleCompatibilityRenewalFailure(
    active: ActiveSession,
    reason: 'network_error' | 'invalid_state' | `http_${number}`,
    retryable: boolean,
  ) {
    if (this.active !== active) return;
    const attempt = ++active.compatibilityRenewFailures;
    const maximumRetries = Math.max(0, Math.min(3, this.options.compatibilityRenewMaxRetries ?? 2));
    if (retryable && attempt <= maximumRetries) {
      this.options.onCompatibilityLeaseRenewal?.({ outcome: 'retrying', attempt, reason });
      const baseMs = Math.max(
        250,
        Math.min(2_000, this.options.compatibilityRenewRetryBaseMs ?? 750),
      );
      this.scheduleCompatibilityRenewal(active, Math.min(5_000, baseMs * attempt));
      return;
    }
    this.options.onCompatibilityLeaseRenewal?.({ outcome: 'failed', attempt, reason });
    this.options.onStopReason?.('lease_renewal_failed');
    await this.stopLiveSession();
  }

  private async releaseCompatibilityLease(
    accessToken: string,
    leaseId: string | undefined,
    reason: 'route_changed' | 'playback_failed',
  ) {
    if (!leaseId) return;
    await this.runBoundedCleanup(
      this.fetchImpl(this.compatibilityLeaseEndpoint(leaseId), {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'cache-control': 'no-store',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ reason }),
      }),
    );
  }

  private async runBoundedCleanup(task: Promise<unknown>) {
    const timeoutMs = Math.max(10, Math.min(this.options.cleanupTimeoutMs ?? 1_500, 2_000));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.resolve(task).catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private compatibilityLeaseEndpoint(leaseId: string) {
    return new URL(
      `/api/mobile/v1/live/compatibility-leases/${encodeURIComponent(leaseId)}`,
      normalizedBaseUrl(this.options.baseUrl),
    ).toString();
  }

  private async fetchIceServers(
    accessToken: string,
    signal?: AbortSignal,
  ): Promise<MobileApiResult<MobileIceServer[]>> {
    let endpoint: string;
    try {
      endpoint = new URL('/signaling/ice', normalizedBaseUrl(this.options.baseUrl)).toString();
    } catch {
      return validationFailure('Mobile live service URL is invalid.');
    }
    try {
      const response = await this.fetchImpl(endpoint, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
          'cache-control': 'no-store',
        },
        signal,
      });
      if (!response.ok) {
        if (typeof __DEV__ !== 'undefined' && __DEV__) {
          console.warn(`Veyviz ICE request failed: status=${response.status}`);
        }
        return unavailable('Mobile live network credentials are unavailable.');
      }
      const payload = (await response.json()) as { iceServers?: unknown };
      const iceServers = normalizeIceServers(payload.iceServers);
      return iceServers.length
        ? { ok: true, data: iceServers, meta: {} }
        : unavailable('Mobile live network credentials are unavailable.');
    } catch {
      return unavailable('Mobile live network credentials are unavailable.');
    }
  }
}

function normalizeIceServers(value: unknown): MobileIceServer[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 8).flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const candidate = entry as Record<string, unknown>;
    const rawUrls =
      typeof candidate.urls === 'string'
        ? [candidate.urls]
        : Array.isArray(candidate.urls)
          ? candidate.urls
          : [];
    const urls = rawUrls
      .filter((url): url is string => typeof url === 'string')
      .map((url) => url.trim())
      .filter((url) => /^(?:stun|turn|turns):/i.test(url) && url.length <= 2048)
      .slice(0, 8);
    if (!urls.length) return [];
    const username =
      typeof candidate.username === 'string' && candidate.username.length <= 512
        ? candidate.username
        : undefined;
    const credential =
      typeof candidate.credential === 'string' && candidate.credential.length <= 1024
        ? candidate.credential
        : undefined;
    return [{ urls, ...(username ? { username } : {}), ...(credential ? { credential } : {}) }];
  });
}

function summarizeIceCandidates(sdp: string) {
  const candidates = sdp
    .split(/\r?\n/)
    .filter((line) => line.startsWith('a=candidate:'))
    .map((line) => {
      const fields = line.trim().split(/\s+/);
      const protocol = (fields[2] ?? 'unknown').toLowerCase();
      const address = fields[4] ?? '';
      const typeIndex = fields.indexOf('typ');
      const type = typeIndex >= 0 ? (fields[typeIndex + 1] ?? 'unknown') : 'unknown';
      const addressClass = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)
        ? 'private'
        : /^\d{1,3}(?:\.\d{1,3}){3}$/.test(address)
          ? 'public'
          : 'hostname';
      return `${type}/${protocol}/${addressClass}`;
    });
  return candidates.length ? Array.from(new Set(candidates)).join(',') : 'none';
}

function diagnosticMessage(value: unknown) {
  if (
    value &&
    typeof value === 'object' &&
    'message' in value &&
    typeof value.message === 'string'
  ) {
    return value.message;
  }
  return 'unknown error';
}

function safeDiagnosticMessage(value: unknown) {
  const message = diagnosticMessage(value);
  return message
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .slice(0, 160);
}

function isRetryableRenewalStatus(status: number) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function compatibilityLeaseRenewalData(value: unknown) {
  const envelope = objectRecord(value);
  return objectRecord(envelope?.data) ?? envelope;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function createNativeWhepSessionRuntimeFromEnv(
  options: Partial<NativeMobileWhepSessionRuntimeOptions> = {},
) {
  return new NativeMobileWhepSessionRuntime({
    ...options,
    baseUrl: options.baseUrl ?? process.env.EXPO_PUBLIC_API_BASE_URL ?? UNCONFIGURED_API_BASE_URL,
  });
}

function validateDescriptor(
  cameraId: string,
  descriptor: MobileWhepSessionDescriptor | undefined,
): MobileApiResult<MobileWhepSessionDescriptor> {
  if (
    descriptor?.transport !== 'whep' ||
    (descriptor.variant !== 'sd' && descriptor.variant !== 'sd_h264') ||
    descriptor.cameraId?.trim() !== cameraId.trim() ||
    !descriptor.streamToken?.trim() ||
    !descriptor.whepEndpoint?.trim()
  ) {
    return validationFailure('Mobile WHEP session data is invalid.');
  }
  if (descriptor.expiresAt && Date.parse(descriptor.expiresAt) <= Date.now()) {
    return validationFailure('Mobile WHEP session has expired.');
  }
  const lease = descriptor.compatibilityLease;
  if (
    (descriptor.variant === 'sd_h264' &&
      (!lease ||
        !/^[A-Za-z0-9_-]{1,160}$/.test(lease.leaseId) ||
        !Number.isFinite(lease.renewAfterMs) ||
        lease.renewAfterMs < 1_000 ||
        Date.parse(lease.expiresAt) <= Date.now())) ||
    (descriptor.variant === 'sd' && lease)
  ) {
    return validationFailure('Mobile WHEP compatibility lease is invalid.');
  }
  return { ok: true, data: descriptor, meta: {} };
}

function normalizeDescription(value: WhepPeerDescription | string, type: 'offer' | 'answer') {
  if (typeof value === 'string') return value.trim() ? { type, sdp: value } : undefined;
  return value?.type === type && value.sdp?.trim() ? value : undefined;
}

function normalizedBaseUrl(baseUrl: string) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') throw new Error('secure base URL required');
  parsed.pathname = '/';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

async function closePeer(peer: NativeWhepPeerAdapter) {
  await peer.close();
}

function missingPlayback(): NativeVideoPlaybackAdapter {
  return {
    attachRemoteStream: () => {
      throw new Error('native video playback is unavailable');
    },
    detachRemoteStream: () => undefined,
  };
}

function closed(): MobileApiResult<{ closed: true }> {
  return { ok: true, data: { closed: true }, meta: {} };
}

function unavailable<T>(message: string): MobileApiResult<T> {
  return {
    ok: false,
    error: { code: 'MOBILE_WHEP_UNAVAILABLE', message, retryable: true },
    meta: {},
  };
}

function validationFailure<T>(message: string): MobileApiResult<T> {
  return {
    ok: false,
    error: { code: 'MOBILE_VALIDATION_FAILED', message, retryable: false },
    meta: {},
  };
}
