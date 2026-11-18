import { type MobileApiResult } from './mobileApiClient';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import { normalizeIceServers } from './mobileNativeMediaAdapter';
import type {
  MobileIceServer,
  NativeRemoteMediaStream,
  NativeVideoPlaybackAdapter,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';
import {
  CONNECTOR_ATTEMPT_TIMEOUT_MS,
  connectorAttemptRecentlyFailed,
  fetchLivePeer,
  openConnectorSession,
  recordConnectorAttemptFailure,
  type ConnectorSessionHandle,
  type ConnectorSocket,
  type ConnectorSocketFactory,
} from './mobileConnectorLiveSession';
import { selectLivePath, type LivePath } from './mobileLivePathSelection';
import type { RecentMediaRoutes } from '../../../../libs/shared/src/media/recent-routes';
import {
  connectionMode,
  type ConnectionMode,
} from '../../../../libs/shared/src/media/connection-mode';
import type { AuthSession, MobileWhepSessionDescriptor } from './veyvizPorts';
declare const require: (name: string) => { randomUUID(): string };

export type {
  NativeRemoteMediaStream,
  NativeVideoPlaybackAdapter,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';

// One declaration only, and it lives in veyvizPorts.ts because that is where the
// stream-token call that returns this body lives. There used to be a second copy
// here and the two had already drifted: this one was missing the optional
// `resourceId` and `agentId` the ports copy carries, so a descriptor that had
// travelled through this module lost the two identifiers the Live grid keys on.
// Re-exported so callers that have always imported it from here (the native live
// grid playback pool) keep working unchanged.
export type { MobileWhepSessionDescriptor } from './veyvizPorts';

export type WhepSessionState = {
  cameraId: string;
  sessionId: string;
  status: 'connected';
  // Which peer the picture is coming from. `direct` is the camera's own
  // connector and costs no relay bandwidth; `whep` is the cloud relay. Not shown
  // to anyone - the two look identical on screen, which is the point.
  transport: 'whep' | 'direct';
};

export type NativeMobileWhepSessionRuntimeOptions = {
  requestStartedAt?: number;
  preparedIce?: () => Promise<MobileIceServer[] | undefined>;
  onViewerDemandAuthorized?: () => void;
  acquireCloudDescriptor?: () => Promise<MobileApiResult<MobileWhepSessionDescriptor>>;
  routeHistory?: RecentMediaRoutes;
  routeHistoryKey?: string;
  onConnectionMode?: (mode: ConnectionMode) => void;
  onAccessDenied?: () => void | Promise<void>;
  baseUrl: string;
  fetchImpl?: typeof fetch;
  mediaAdapter?: NativeWebRtcVideoAdapter;
  createPeerConnection?: (iceServers?: MobileIceServer[]) => NativeWhepPeerAdapter | null;
  videoPlayback?: NativeVideoPlaybackAdapter;
  startupTimeoutMs?: number;
  cleanupTimeoutMs?: number;
  // The access token as it stands now, not as it stood when the session was negotiated.
  // A live stream routinely outlives the token that opened it.
  resolveAccessToken?: () => string | undefined;
  // Opens the signalling websocket for a connector introduction. Absent means
  // this build has no websocket at all, and the direct path is skipped entirely
  // rather than half-attempted.
  createSignalingSocket?: ConnectorSocketFactory;
  // Called once, at the moment a relayed session's allowed time runs out, and
  // never for any other ending. The picture is torn down immediately afterwards,
  // so whoever is watching has to be told the difference between "your time is
  // up" and "the stream broke" - they look identical on screen otherwise.
  onViewerLeaseExpired?: (cameraId: string) => void;
};

export type StartLiveWhepSessionInput = {
  session: AuthSession;
  cameraId: string;
  streamToken?: string;
  stream?: MobileWhepSessionDescriptor;
};

type GridLiveTarget = { cameraId: string; resourceId: string; agentId: string };
type LiveRouteTarget = Pick<MobileWhepSessionDescriptor, 'cameraId' | 'agentId' | 'resourceId'>;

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
  compatibilityRenewFailures?: number;
  viewerLeaseTimer?: ReturnType<typeof setTimeout>;
  // Present only on a session playing from the camera's own connector. Its
  // presence is what tells teardown there is no cloud session to hang up.
  direct?: ConnectorSessionHandle;
};

export class NativeMobileWhepSessionRuntime {
  private readonly fetchImpl: typeof fetch;
  private readonly createPeerConnection: (
    iceServers?: MobileIceServer[],
  ) => NativeWhepPeerAdapter | null;
  private readonly videoPlayback: NativeVideoPlaybackAdapter;
  private readonly createSignalingSocket?: ConnectorSocketFactory;
  private active?: ActiveSession;
  private routeTimer?: ReturnType<typeof setTimeout>;
  private lastConnectionMode?: ConnectionMode;
  private pending?: PendingSession;
  private closing?: Promise<MobileApiResult<{ closed: true }>>;
  private operationGeneration = 0;
  private requestStartedAt = 0;
  private candidates = new Set<NativeMobileWhepSessionRuntime>();
  private displayedCandidate?: NativeMobileWhepSessionRuntime;
  private cancelCandidates?: () => void;
  private demandLease?: { id: string; accessToken: string; timer?: ReturnType<typeof setTimeout> };

  constructor(
    private readonly options: NativeMobileWhepSessionRuntimeOptions,
    private readonly routeOnly?: LivePath,
  ) {
    const fetchImpl = options.fetchImpl ?? fetch;
    this.fetchImpl = async (input, init) => {
      const generation = this.operationGeneration;
      const response = await fetchImpl(input, init);
      const method = init?.method?.toUpperCase() ?? 'GET';
      // Cleanup and shared ICE credentials cannot revoke a playing camera.
      if ((response.status === 401 || response.status === 403) && generation === this.operationGeneration &&
          (method === 'POST' || method === 'PATCH')) await options.onAccessDenied?.();
      return response;
    };
    this.createPeerConnection =
      options.createPeerConnection ??
      ((iceServers) => options.mediaAdapter?.createPeerConnection(iceServers) ?? null);
    this.videoPlayback =
      options.videoPlayback ?? options.mediaAdapter?.videoPlayback ?? missingPlayback();
    this.createSignalingSocket = options.createSignalingSocket ?? defaultSignalingSocketFactory();
  }

  async startGridSession(
    session: AuthSession,
    target: GridLiveTarget,
    isCurrent: () => boolean = () => true,
  ): Promise<MobileApiResult<WhepSessionState>> {
    if (this.routeOnly || !this.options.acquireCloudDescriptor ||
        !target.cameraId.trim() || !target.agentId.trim() || !target.resourceId.trim()) {
      return validationFailure('Mobile camera identity is invalid.');
    }
    this.requestStartedAt = this.options.requestStartedAt ?? Date.now();
    await this.stopLiveSession();
    if (!isCurrent()) return unavailable('Mobile live video startup was cancelled.');
    return this.startRoutedSession({ session, cameraId: target.cameraId }, target);
  }

  async startLiveSession(
    input: StartLiveWhepSessionInput,
  ): Promise<MobileApiResult<WhepSessionState>> {
    this.requestStartedAt = this.options.requestStartedAt ?? Date.now();
    const descriptor = validateDescriptor(input.cameraId, input.stream);
    if (!descriptor.ok) return descriptor;
    await this.stopLiveSession();
    if (!this.routeOnly) return this.startRoutedSession(input, descriptor.data, descriptor.data);

    // Tried first, and invisibly: nothing is attached to the screen until a
    // direct session has produced a decodable frame, so a connector that is
    // missing, refuses, or is simply slow costs the watcher a slightly longer
    // wait and never an error, a flash or a blank tile.
    if (this.routeOnly === 'connector') {
      return (
        (await this.startDirectSession(input, descriptor.data)) ??
        unavailable('Connector video is unavailable.')
      );
    }
    return this.startCloudSession(input, descriptor.data);
  }

  private async startCloudSession(
    input: StartLiveWhepSessionInput,
    admission: MobileWhepSessionDescriptor | (() => Promise<MobileApiResult<MobileWhepSessionDescriptor>>),
  ): Promise<MobileApiResult<WhepSessionState>> {
    const generation = ++this.operationGeneration;
    const controller = new AbortController();
    const pending: PendingSession = { generation, controller };
    this.pending = pending;
    const timeoutMs = Math.max(1_000, Math.min(this.options.startupTimeoutMs ?? 15_000, 15_000));
    let rejectStartup: ((error: Error) => void) | undefined;
    const startupFailed = new Promise<never>((_resolve, reject) => {
      rejectStartup = reject;
    });
    void startupFailed.catch(() => undefined);
    pending.cancel = (reason = 'mobile WHEP startup was cancelled') => {
      rejectStartup?.(new Error(reason));
    };
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const ensureCurrent = () => {
      if (
        controller.signal.aborted ||
        this.operationGeneration !== generation ||
        this.pending !== pending
      ) {
        throw new Error('mobile WHEP startup was cancelled');
      }
    };

    let descriptor: MobileWhepSessionDescriptor | undefined;
    let admissionFailure: MobileApiResult<never> | undefined;
    let sessionEndpoint: string | undefined;
    let sessionHeaders: Record<string, string> | undefined;
    let peer: NativeWhepPeerAdapter | undefined;
    let unsubscribe: (() => void) | undefined;
    let connectionFailureUnsubscribe: (() => void) | undefined;
    let stage = 'network credentials';
    const prepareOffer = async () => {
      const iceServers = await this.fetchIceServers(input.session.accessToken, controller.signal);
      ensureCurrent();
      if (!iceServers.ok) throw new Error('network credentials unavailable');
      this.startupStage('cloud', 'network ready');

      peer = this.createPeerConnection(iceServers.data) ?? undefined;
      if (!peer) throw new Error('native WebRTC unavailable');
      pending.peer = peer;
      connectionFailureUnsubscribe = peer.subscribeToConnectionFailure?.((state) => {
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
      const offer = normalizeDescription(await peer.createOffer(), 'offer');
      ensureCurrent();
      if (!offer) throw new Error('offer unavailable');
      stage = 'local description';
      await peer.setLocalDescription(offer);
      ensureCurrent();
      await peer.waitForIceGatheringComplete?.(Math.min(8_000, timeoutMs));
      ensureCurrent();
      this.startupStage('cloud', 'offer ready');
      return { peer, offer, remoteTrackAttached };
    };

    try {
      let offer: ReturnType<typeof prepareOffer> | undefined;
      if (typeof admission === 'function') {
        const admitted = admission().then(async (result) => {
          if (!result.ok) return result;
          if (controller.signal.aborted || this.pending !== pending) {
            await this.releaseUnusedCompatibilityLease({ ...input, stream: result.data });
            return unavailable('Mobile live video startup was cancelled.');
          }
          descriptor = result.data;
          return result;
        });
        // Prepare locally alongside authorization. Only the admitted camera can be negotiated.
        offer = prepareOffer();
        void offer.catch(() => undefined);
        const result = await Promise.race([admitted, startupFailed]);
        if (!result.ok) {
          admissionFailure = result;
          throw new Error('cloud admission failed');
        }
      } else {
        descriptor = admission;
      }
      ensureCurrent();
      const authorized = descriptor;
      const endpoint = authorized && this.resolveEndpoint(authorized.whepEndpoint);
      if (!authorized || !endpoint) {
        admissionFailure = validationFailure('Mobile WHEP session endpoint is invalid.');
        throw new Error('cloud endpoint unavailable');
      }
      const startedAt = Date.now();
      const startupDeadline = startedAt + timeoutMs;
      timeout = setTimeout(() => {
        controller.abort();
        pending.cancel?.('mobile WHEP startup timed out');
      }, timeoutMs);
      const prepared = await Promise.race([offer ?? prepareOffer(), startupFailed]);
      ensureCurrent();
      const currentDescriptor = validateDescriptor(input.cameraId, authorized);
      if (!currentDescriptor.ok) {
        admissionFailure = currentDescriptor;
        throw new Error('cloud admission expired');
      }

      stage = 'gateway negotiation';
      sessionHeaders = this.headers(input.session.accessToken, authorized.streamToken);
      const response = await this.fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          ...sessionHeaders,
          accept: 'application/sdp',
          'content-type': 'application/sdp',
        },
        body: (prepared.peer.getLocalDescription?.() ?? prepared.offer).sdp,
        signal: controller.signal,
      });
      sessionEndpoint = this.resolveSessionEndpoint(response.headers.get('location'), endpoint);
      if (!response.ok) sessionEndpoint = undefined;
      ensureCurrent();
      const answer = await response.text();
      ensureCurrent();
      this.startupStage('cloud', 'answer received');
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
      await prepared.peer.setRemoteDescription({ type: 'answer', sdp: answer });
      ensureCurrent();
      stage = 'remote video track';
      await Promise.race([prepared.remoteTrackAttached, startupFailed]);
      ensureCurrent();
      stage = 'renderable video';
      if (!prepared.peer.waitForRenderableMedia) {
        throw new Error('native WebRTC renderability evidence unavailable');
      }
      await Promise.race([
        prepared.peer.waitForRenderableMedia(Math.max(1, startupDeadline - Date.now())),
        startupFailed,
      ]);
      ensureCurrent();

      const sessionId = sessionEndpoint.split('/').filter(Boolean).at(-1) || 'whep';
      this.pending = undefined;
      this.active = {
        cameraId: authorized.cameraId,
        sessionId,
        endpoint: sessionEndpoint,
        streamToken: authorized.streamToken,
        accessToken: input.session.accessToken,
        peer: prepared.peer,
        unsubscribe,
        connectionFailureUnsubscribe,
        compatibilityLeaseId: authorized.compatibilityLease?.leaseId,
        compatibilityRenewAfterMs: authorized.compatibilityLease?.renewAfterMs,
      };
      this.scheduleCompatibilityRenewal(this.active);
      this.scheduleViewerLeaseCutoff(
        this.active,
        resolveViewerLeaseMs(authorized),
        Date.now() - startedAt,
      );
      // Deliberately not awaited: the picture is already up, and a statistics
      // read must never delay or fail playback.
      void this.reportRoute(
        prepared.peer,
        authorized.cameraId,
        Date.now() - this.requestStartedAt,
        'cloud',
      );
      return {
        ok: true,
        data: {
          cameraId: authorized.cameraId,
          sessionId,
          status: 'connected',
          transport: 'whep',
        },
        meta: {},
      };
    } catch (caught) {
      const cancelled = controller.signal.aborted || this.operationGeneration !== generation;
      controller.abort();
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        const message = caught instanceof Error ? caught.message.slice(0, 160) : 'unknown error';
        console.warn(`Veyviz WHEP negotiation failed: ${message}`);
      }
      if (this.pending === pending) {
        this.pending = undefined;
        unsubscribe?.();
        connectionFailureUnsubscribe?.();
        if (peer) await closePeer(peer);
      }
      if (!cancelled) await this.videoPlayback.detachRemoteStream();
      if (sessionEndpoint && sessionHeaders) {
        await this.runBoundedCleanup(this.fetchImpl(sessionEndpoint, {
          method: 'DELETE',
          headers: sessionHeaders,
        }));
      }
      await this.releaseCompatibilityLease(
        input.session.accessToken,
        descriptor?.compatibilityLease?.leaseId,
        'playback_failed',
      );
      return admissionFailure ?? (cancelled
        ? unavailable('Mobile live video startup was cancelled or timed out.')
        : unavailable(
            typeof __DEV__ !== 'undefined' && __DEV__
              ? `Mobile live video failed during ${stage}: ${safeDiagnosticMessage(caught)}`
              : 'Mobile live video could not be started.',
          ));
    } finally {
      clearTimeout(timeout);
    }
  }
  async patchLiveSession(
    input: PatchLiveWhepSessionInput,
  ): Promise<MobileApiResult<{ patched: true }>> {
    if (this.displayedCandidate) return this.displayedCandidate.patchLiveSession(input);
    const active = this.active;
    // A direct session has no HTTP session to patch: its candidates travel over
    // the signalling socket, and the connector's own arrive there too. Refused
    // rather than posted to an endpoint a direct session does not have.
    if (
      !active ||
      active.direct ||
      active.sessionId !== input.sessionId ||
      !input.sdpFragment.trim()
    ) {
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
    if (this.displayedCandidate && this.displayedCandidate.active?.sessionId !== input.sessionId) {
      return validationFailure('No matching mobile WHEP session is active.');
    }
    if (this.active && this.active.sessionId !== input.sessionId) {
      return validationFailure('No matching mobile WHEP session is active.');
    }
    return this.stopLiveSession();
  }

  stopLiveSession(): Promise<MobileApiResult<{ closed: true }>> {
    if (!this.closing) {
      this.closing = this.disposeLiveSession().finally(() => { this.closing = undefined; });
    }
    return this.closing;
  }

  private async disposeLiveSession(): Promise<MobileApiResult<{ closed: true }>> {
    this.operationGeneration += 1;
    const demandLease = this.demandLease;
    this.demandLease = undefined;
    if (demandLease?.timer) clearTimeout(demandLease.timer);
    this.cancelCandidates?.();
    this.cancelCandidates = undefined;
    const candidates = Array.from(this.candidates);
    this.candidates.clear();
    const closingCandidates = candidates.map((candidate) => candidate.dispose());
    const releasingDemand = demandLease
      ? this.demandRequest(demandLease.accessToken, demandLease.id, 'DELETE', {
        reason: 'route_changed',
      }).catch(() => undefined)
      : undefined;
    if (closingCandidates.length) await Promise.allSettled(closingCandidates);
    this.displayedCandidate = undefined;
    const pending = this.pending;
    this.pending = undefined;
    pending?.controller.abort();
    pending?.cancel?.();

    const active = this.active;
    this.active = undefined;
    if (this.routeTimer) clearTimeout(this.routeTimer);
    this.lastConnectionMode = undefined;
    this.options.onConnectionMode?.('Connecting');
    if (active?.compatibilityRenewTimer) clearTimeout(active.compatibilityRenewTimer);
    if (active?.viewerLeaseTimer) clearTimeout(active.viewerLeaseTimer);

    pending?.unsubscribe?.();
    pending?.connectionFailureUnsubscribe?.();
    active?.unsubscribe?.();
    active?.connectionFailureUnsubscribe?.();
    active?.direct?.close();
    if (pending?.peer) await closePeer(pending.peer);
    if (active?.peer && active.peer !== pending?.peer) await closePeer(active.peer);
    if (pending || active) await this.videoPlayback.detachRemoteStream();

    // A direct session has no cloud session to hang up: closing the signalling
    // socket and the peer above is the whole of its teardown, and there is no
    // endpoint to send a DELETE to. Its transcode slot was already released the
    // moment the direct route won.
    if (active && !active.direct) {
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
    await releasingDemand;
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

  hasActiveSession(): boolean {
    return Boolean(this.active || this.displayedCandidate?.hasActiveSession());
  }

  private async startRoutedSession(
    input: StartLiveWhepSessionInput,
    target: LiveRouteTarget,
    descriptor?: MobileWhepSessionDescriptor,
  ): Promise<MobileApiResult<WhepSessionState>> {
    if (target.agentId && target.resourceId) {
      const generation = this.operationGeneration;
      try {
        const id = require('expo-crypto').randomUUID();
        const lease = await this.demandRequest(input.session.accessToken, '', 'POST', {
          cameraId: target.cameraId,
          agentId: target.agentId,
          resourceId: target.resourceId,
          surfaceId: 'mobile_live',
          idempotencyKey: id,
        });
        const leaseId = lease.data?.leaseId ?? lease.leaseId;
        if (typeof leaseId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(leaseId)) {
          return unavailable('Viewer demand could not be registered.');
        }
        if (generation !== this.operationGeneration) {
          void this.demandRequest(input.session.accessToken, leaseId, 'DELETE', {
            reason: 'route_changed',
          }).catch(() => undefined);
          return unavailable('Mobile live video startup was cancelled.');
        }
        this.demandLease = { id: leaseId, accessToken: input.session.accessToken };
        console.info('Veyviz live startup', { stage: 'demand', elapsedMs: Date.now() - this.requestStartedAt });
        this.scheduleDemandRenewal();
        this.options.onViewerDemandAuthorized?.();
      } catch {
        return unavailable('Viewer demand could not be registered.');
      }
    }
    return this.startCandidates(input, target, descriptor);
  }

  private startCandidates(
    input: StartLiveWhepSessionInput,
    target: LiveRouteTarget,
    descriptor?: MobileWhepSessionDescriptor,
  ): Promise<MobileApiResult<WhepSessionState>> {
    return new Promise((resolve) => {
      let cancelled = false;
      let finished = false;
      let cloudStarted = false;
      const connectorAvailable = Boolean(
        this.createSignalingSocket || (target.agentId && target.resourceId),
      );
      let connectorDone = !connectorAvailable;
      let cloudDone = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (result: MobileApiResult<WhepSessionState>) => {
        if (finished) return;
        finished = true;
        resolve(result);
      };
      this.cancelCandidates = () => {
        cancelled = true;
        if (fallbackTimer) clearTimeout(fallbackTimer);
        finish(unavailable('Mobile live video startup was cancelled.'));
      };
      const start = async (path: LivePath) => {
        if (cancelled || (path === 'cloud' && cloudStarted)) return;
        if (path === 'cloud') cloudStarted = true;
        const demand = this.demandLease;
        const admitCloud = async (): Promise<MobileApiResult<MobileWhepSessionDescriptor>> => {
          const acquire = this.options.acquireCloudDescriptor;
          const lost = () => cancelled || this.displayedCandidate?.routeOnly === 'connector';
          const activateDemand = async () => {
            if (!demand) return true;
            try {
              await this.demandRequest(demand.accessToken, demand.id, 'PATCH', { cloudActive: true });
              return true;
            } catch {
              return false;
            }
          };
          // Start the authorized cloud publisher while the descriptor waits for compatible video.
          const preparing = acquire ? activateDemand() : undefined;
          let cloud: MobileWhepSessionDescriptor | undefined;
          let activated = false;
          let admitted = false;
          try {
            const acquired = acquire ? await acquire() : validateDescriptor(input.cameraId, descriptor);
            if (!acquired.ok) return acquired;
            cloud = acquired.data;
            if (acquire) console.info('Veyviz live startup', {
              stage: 'fallback descriptor', elapsedMs: Date.now() - this.requestStartedAt, variant: cloud.variant,
            });
            if (lost()) return unavailable('Mobile live video startup was cancelled.');
            activated = await (preparing ?? activateDemand());
            if (!activated) return unavailable('Cloud demand could not be authorized.');
            if (lost()) return unavailable('Mobile live video startup was cancelled.');
            admitted = true;
            return acquired;
          } finally {
            if (!admitted) {
              if (cloud) await this.releaseUnusedCompatibilityLease({ ...input, stream: cloud });
              if (demand && (preparing || activated)) {
                await preparing;
                if (this.demandLease === demand)
                  await this.demandRequest(demand.accessToken, demand.id, 'PATCH', {
                    cloudActive: false,
                  }).catch(() => undefined);
              }
            }
          }
        };
        const admitted = path === 'cloud' && !this.options.acquireCloudDescriptor ? await admitCloud() : undefined;
        if (admitted && !admitted.ok) {
          cloudDone = true;
          if (connectorDone) finish(admitted);
          return;
        }
        if (admitted && (cancelled || this.displayedCandidate?.routeOnly === 'connector')) {
          await this.releaseUnusedCompatibilityLease({ ...input, stream: admitted.data });
          return;
        }
        let stream: NativeRemoteMediaStream | undefined;
        let mode: ConnectionMode = 'Connection mode unknown';
        const candidate = new NativeMobileWhepSessionRuntime(
          {
            ...this.options,
            requestStartedAt: this.requestStartedAt,
            videoPlayback: {
              attachRemoteStream: async (value) => {
                stream = value;
              },
              detachRemoteStream: async () => {
                if (this.displayedCandidate === candidate)
                  await this.videoPlayback.detachRemoteStream();
              },
            },
            onConnectionMode: (value) => {
              mode = value;
              if (value === 'Connection mode unknown')
                this.options.routeHistory?.forget(this.options.routeHistoryKey ?? '');
              if (this.displayedCandidate === candidate) this.options.onConnectionMode?.(value);
              if (this.displayedCandidate === candidate && value !== 'Connection mode unknown')
                this.options.routeHistory?.remember(this.options.routeHistoryKey ?? '', path);
            },
            onViewerLeaseExpired: (cameraId) => {
              if (this.displayedCandidate === candidate) {
                this.options.onViewerLeaseExpired?.(cameraId);
                void this.stopLiveSession();
              }
            },
          },
          path,
        );
        this.candidates.add(candidate);
        let result: MobileApiResult<WhepSessionState>;
        if (path === 'connector' && target.agentId && target.resourceId) {
          candidate.requestStartedAt = this.requestStartedAt;
          result = (await candidate.startHttpConnectorSession(input, target)) ??
            unavailable('Connector video is unavailable.');
        } else if (path === 'cloud' && this.options.acquireCloudDescriptor) {
          candidate.requestStartedAt = this.requestStartedAt;
          result = await candidate.startCloudSession(input, admitCloud);
        } else {
          result = await candidate.startLiveSession({
            ...input, stream: admitted?.data ?? descriptor,
          });
        }
        if (path === 'connector') connectorDone = true;
        else cloudDone = true;
        if (cancelled || (path === 'cloud' && this.displayedCandidate?.routeOnly === 'connector')) {
          await candidate.dispose();
          this.candidates.delete(candidate);
          return;
        }
        if (result.ok && stream) {
          const previous = this.displayedCandidate;
          if (previous && path === 'cloud') {
            await candidate.dispose();
            this.candidates.delete(candidate);
            return;
          }
          if (previous) {
            // Late upgrades need three decoded frames and a verified direct ICE route.
            try {
              const peer = candidate.active?.peer;
              if (!peer?.getStats) throw new Error('Route statistics unavailable');
              await peer.waitForRenderableMedia?.(1000, 3);
              mode = connectionMode('connector', await peer.getStats());
              if (mode !== 'P2P · Direct') throw new Error('Direct route unavailable');
            } catch {
              await candidate.dispose();
              this.candidates.delete(candidate);
              return;
            }
          }
          if (cancelled) {
            await candidate.dispose();
            return;
          }
          try {
            await this.videoPlayback.attachRemoteStream(stream);
          } catch {
            await candidate.dispose();
            this.candidates.delete(candidate);
            if (!previous) finish(unavailable('Remote video could not be displayed.'));
            return;
          }
          if (cancelled) {
            await candidate.dispose();
            await this.videoPlayback.detachRemoteStream();
            return;
          }
          this.displayedCandidate = candidate;
          if (mode !== 'Connection mode unknown')
            this.options.routeHistory?.remember(this.options.routeHistoryKey ?? '', path);
          this.options.onConnectionMode?.(mode);
          if (fallbackTimer) clearTimeout(fallbackTimer);
          finish(result);
          if (previous) {
            await previous.dispose();
            this.candidates.delete(previous);
          }
          if (path === 'connector') {
            if (this.demandLease)
              void this.demandRequest(this.demandLease.accessToken, this.demandLease.id, 'PATCH', {
                cloudActive: false,
              }).catch(() => undefined);
            for (const other of Array.from(this.candidates)) {
              if (other !== candidate) {
                await other.dispose();
                this.candidates.delete(other);
              }
            }
            if (!cloudStarted)
              await this.releaseCompatibilityLease(
                input.session.accessToken,
                descriptor?.compatibilityLease?.leaseId,
                'route_changed',
              );
          }
        } else {
          this.options.routeHistory?.forget(this.options.routeHistoryKey ?? '');
          await candidate.dispose();
          this.candidates.delete(candidate);
          if (path === 'connector' && !cloudStarted) void start('cloud');
          else if (cloudDone && connectorDone && !this.displayedCandidate) finish(result);
        }
      };
      if (connectorAvailable) {
        if (this.options.routeHistory?.preferred(this.options.routeHistoryKey ?? '') === 'cloud')
          void start('cloud');
        else
          fallbackTimer = setTimeout(
            () => void start('cloud'),
            Math.max(0, this.requestStartedAt + 1500 - Date.now()),
          );
        void start('connector');
      } else void start('cloud');
    });
  }

  // Observe the selected route while active; only sanitized changes reach diagnostics.
  private async reportRoute(
    peer: NativeWhepPeerAdapter,
    cameraId: string,
    connectedInMs: number,
    // Which PEER this session played from, as opposed to `route` below, which is
    // which CANDIDATE PAIR won between that peer and this phone. They answer
    // different questions and both are needed: a connector session that still
    // relayed is a cost problem, and a cloud session that went direct is not.
    path: LivePath,
  ) {
    const readStats = peer.getStats;
    let stats: unknown;
    try {
      stats = typeof readStats === 'function' ? await readStats.call(peer) : undefined;
    } catch {
      stats = undefined;
    }
    if (this.active?.peer !== peer) return;
    const mode = connectionMode(path === 'connector' ? 'connector' : 'cloud', stats);
    if (this.lastConnectionMode !== mode) {
      this.options.onConnectionMode?.(mode);
      console.info('Veyviz media route changed', { mode, connectedInMs });
      this.lastConnectionMode = mode;
    }
    if (this.routeTimer) clearTimeout(this.routeTimer);
    this.routeTimer = setTimeout(
      () => void this.reportRoute(peer, cameraId, connectedInMs, path),
      500,
    );
  }

  /**
   * Tries to play this camera from the connector that already serves it, and
   * gives up quietly rather than showing anything.
   *
   * `undefined` means "use the cloud" and is the answer to EVERY unhappy path
   * here - no connector, an older server that has no such endpoint, a refusal, a
   * network that never completes, a build with no websocket. The watcher is
   * never told a route decision was made on their behalf, because there is
   * nothing they could do about it and the picture is identical either way.
   *
   * Nothing is attached to the screen until this session has produced a
   * decodable frame, so a failed attempt cannot flash a tile or blank one that
   * the cloud path then has to fill again.
   *
   * A DIRECT SESSION IS NOT CAPPED. The five-minute relay cap exists because
   * relayed bytes are billed to us as internet egress; a direct session never
   * leaves the customer's own network, so `scheduleViewerLeaseCutoff` is
   * deliberately not called here and "Viewing time is up" can never appear on
   * one.
   */
  private async startDirectSession(
    input: StartLiveWhepSessionInput,
    descriptor: MobileWhepSessionDescriptor,
  ): Promise<MobileApiResult<WhepSessionState> | undefined> {
    if (descriptor.agentId && descriptor.resourceId)
      return this.startHttpConnectorSession(input, descriptor);
    const createSocket = this.createSignalingSocket;
    if (!createSocket) return undefined;

    const cameraId = descriptor.cameraId.trim();
    const generation = ++this.operationGeneration;
    const controller = new AbortController();
    const startedAt = Date.now();
    const directPending: PendingSession = { generation, controller };
    this.pending = directPending;
    const attemptMs =
      this.routeOnly === 'connector'
        ? Math.max(1, this.requestStartedAt + 10_000 - Date.now())
        : CONNECTOR_ATTEMPT_TIMEOUT_MS;
    const timeout = setTimeout(() => controller.abort(), attemptMs);
    const remaining = () => startedAt + attemptMs - Date.now();
    const superseded = () => this.operationGeneration !== generation || controller.signal.aborted;

    let peer: NativeWhepPeerAdapter | undefined;
    let unsubscribe: (() => void) | undefined;
    let connectionFailureUnsubscribe: (() => void) | undefined;
    let handle: ConnectorSessionHandle | undefined;
    let started = false;
    try {
      const lookup = await fetchLivePeer({
        baseUrl: this.options.baseUrl,
        accessToken: this.currentAccessToken(input.session.accessToken),
        camera: {
          cameraId,
          agentId: descriptor.agentId,
          resourceId: descriptor.resourceId,
        },
        fetchImpl: this.fetchImpl,
        signal: controller.signal,
      });
      if (!lookup.ok || superseded()) return undefined;

      const connector = lookup.peer.connector;
      const path = selectLivePath({
        connectorPeerAvailable: connector.available,
        connectorAttemptFailed: connectorAttemptRecentlyFailed(cameraId),
      });
      if (path !== 'connector' || !connector.available) return undefined;
      // An empty list is refused rather than worked around. Without a STUN server
      // this phone cannot learn its own address, and without a relay there is
      // nothing to fall back to - and the public STUN server that used to stand
      // in for this told a third party every viewer's IP address while never
      // being able to complete a connection.
      if (!lookup.peer.iceServers.length) return undefined;

      peer = this.createPeerConnection(lookup.peer.iceServers) ?? undefined;
      if (!peer) return undefined;
      directPending.peer = peer;

      // Held, not attached. Attaching here is what would make a failed attempt
      // visible.
      let remoteStream: NativeRemoteMediaStream | undefined;
      unsubscribe = peer.subscribeToRemoteStream?.((stream) => {
        remoteStream = stream;
      });
      if (!unsubscribe || !peer.waitForRenderableMedia) return undefined;
      connectionFailureUnsubscribe = peer.subscribeToConnectionFailure?.(() => {
        if (this.active?.peer === peer) void this.stopLiveSession();
      });

      const negotiated = await openConnectorSession({
        baseUrl: this.options.baseUrl,
        accessToken: this.currentAccessToken(input.session.accessToken),
        connector,
        cameraId,
        peer,
        fetchImpl: this.fetchImpl,
        createSocket,
        timeoutMs: remaining(),
        signal: controller.signal,
      });
      if (!negotiated.ok) {
        recordConnectorAttemptFailure(cameraId);
        return undefined;
      }
      handle = negotiated.handle;
      if (superseded()) return undefined;

      await peer.waitForRenderableMedia(Math.max(1, remaining()));
      // Being superseded is NOT the connector failing: the owner scrolled, or
      // opened another camera. Remembering it as a failure would put a working
      // camera on the paid relay for the next minute for nothing.
      if (superseded()) return undefined;
      if (!remoteStream) {
        recordConnectorAttemptFailure(cameraId);
        return undefined;
      }
      await this.videoPlayback.attachRemoteStream(remoteStream);

      started = true;
      if (this.pending === directPending) this.pending = undefined;
      this.active = {
        cameraId,
        sessionId: DIRECT_SESSION_ID,
        endpoint: '',
        streamToken: descriptor.streamToken,
        accessToken: input.session.accessToken,
        peer,
        unsubscribe,
        connectionFailureUnsubscribe,
        direct: handle,
      };
      // The cloud session's transcode slot was taken before this attempt and is
      // now unused. Released rather than left to expire, because the hub pays
      // for it for as long as it is held.
      await this.releaseCompatibilityLease(
        input.session.accessToken,
        descriptor.compatibilityLease?.leaseId,
        'route_changed',
      );
      void this.reportRoute(peer, cameraId, Date.now() - this.requestStartedAt, 'connector');
      return {
        ok: true,
        data: {
          cameraId,
          sessionId: DIRECT_SESSION_ID,
          status: 'connected',
          transport: 'direct',
        },
        meta: {},
      };
    } catch {
      recordConnectorAttemptFailure(cameraId);
      return undefined;
    } finally {
      clearTimeout(timeout);
      if (this.pending === directPending) this.pending = undefined;
      if (!started) {
        unsubscribe?.();
        connectionFailureUnsubscribe?.();
        handle?.close();
        if (peer) await closePeer(peer);
      }
    }
  }

  private async startHttpConnectorSession(
    input: StartLiveWhepSessionInput,
    descriptor: LiveRouteTarget,
  ): Promise<MobileApiResult<WhepSessionState> | undefined> {
    const generation = ++this.operationGeneration;
    const controller = new AbortController();
    const pending: PendingSession = { generation, controller };
    this.pending = pending;
    const began = Date.now();
    const timeout = setTimeout(
      () => controller.abort(),
      Math.max(0, this.requestStartedAt + 10_000 - Date.now()),
    );
    let peer: NativeWhepPeerAdapter | undefined;
    let stream: NativeRemoteMediaStream | undefined;
    let renewTimer: ReturnType<typeof setTimeout> | undefined;
    let sessionId: string | undefined;
    let opened = false;
    let active = false;
    let handleClosed = false;
    const target = () => ({
      agentId: descriptor.agentId,
      cameraId: descriptor.cameraId,
      resourceId: descriptor.resourceId,
      sessionId,
    });
    const post = async (path: string, body: unknown) => {
      const requestController = new AbortController();
      const abort = () => requestController.abort();
      controller.signal.addEventListener('abort', abort, { once: true });
      let requestTimedOut = false;
      const timer = setTimeout(() => {
        requestTimedOut = true;
        abort();
      }, 3000);
      try {
        if (controller.signal.aborted) throw new Error('Cancelled');
        const response = await this.fetchImpl(new URL(path, this.options.baseUrl).toString(), {
          method: 'POST',
          headers: {
            authorization: `Bearer ${this.currentAccessToken(input.session.accessToken)}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: requestController.signal,
        });
        if (!response.ok) {
          if (path === '/signaling/offer') this.startupStage('connector', `offer HTTP ${response.status}`);
          throw new Error('Connector request refused');
        }
        return (await response.json()) as {
          data?: { ticket?: string };
          ticket?: string;
          answer?: { sdp?: string };
        };
      } catch (error) {
        if (path === '/signaling/offer' && !controller.signal.aborted) {
          if (requestTimedOut) this.startupStage('connector', 'offer response timed out');
          else if (error instanceof TypeError) this.startupStage('connector', 'offer network error');
        }
        throw error;
      } finally {
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', abort);
      }
    };
    const ticket = async () => {
      const issued = await post('/api/live/connector-access', target());
      const value = issued.data?.ticket ?? issued.ticket;
      if (!value) throw new Error('Connector ticket unavailable');
      return value;
    };
    const close = () => {
      if (handleClosed) return;
      handleClosed = true;
      if (renewTimer) clearTimeout(renewTimer);
      if (opened)
        void ticket()
          .then((value) =>
            post('/signaling/peer-session', { ...target(), ticket: value, action: 'close' }),
          )
          .catch(() => undefined);
    };
    try {
      sessionId = require('expo-crypto').randomUUID();
      const ice = await this.fetchIceServers(
        this.currentAccessToken(input.session.accessToken),
        controller.signal,
      );
      if (!ice.ok || controller.signal.aborted) return undefined;
      this.startupStage('connector', 'network ready');
      peer = this.createPeerConnection(ice.data) ?? undefined;
      if (!peer?.waitForRenderableMedia) return undefined;
      pending.peer = peer;
      pending.unsubscribe = peer.subscribeToRemoteStream?.((value) => {
        stream = value;
      });
      if (!pending.unsubscribe) return undefined;
      pending.connectionFailureUnsubscribe = peer.subscribeToConnectionFailure?.(() => {
        void this.stopLiveSession();
      });
      const offer = normalizeDescription(await peer.createOffer(), 'offer');
      if (!offer) return undefined;
      await peer.setLocalDescription(offer);
      await peer.waitForIceGatheringComplete?.(1500);
      this.startupStage('connector', 'offer ready');
      const signedTicket = await ticket();
      this.startupStage('connector', 'ticket ready');
      opened = true;
      this.startupStage('connector', 'offer submitted');
      const answer = await post('/signaling/offer', {
        ...target(),
        ticket: signedTicket,
        sdp: peer.getLocalDescription?.()?.sdp ?? offer.sdp,
        meta: { iceServers: ice.data },
      });
      this.startupStage('connector', 'answer received');
      if (!answer.answer?.sdp?.trimStart().startsWith('v=')) return undefined;
      await peer.setRemoteDescription({ type: 'answer', sdp: answer.answer.sdp });
      await peer.waitForRenderableMedia(Math.max(1, this.requestStartedAt + 10_000 - Date.now()));
      if (!stream || controller.signal.aborted || generation !== this.operationGeneration)
        return undefined;
      await this.videoPlayback.attachRemoteStream(stream);
      this.pending = undefined;
      this.active = {
        cameraId: descriptor.cameraId,
        sessionId: DIRECT_SESSION_ID,
        endpoint: '',
        streamToken: '',
        accessToken: input.session.accessToken,
        peer,
        unsubscribe: pending.unsubscribe,
        connectionFailureUnsubscribe: pending.connectionFailureUnsubscribe,
        direct: { close },
      };
      active = true;
      const renew = async () => {
        if (handleClosed || this.active?.peer !== peer) return;
        try {
          await post('/signaling/peer-session', {
            ...target(),
            ticket: await ticket(),
            action: 'renew',
          });
          if (!handleClosed) renewTimer = setTimeout(() => void renew(), 10_000);
        } catch {
          void this.stopLiveSession();
        }
      };
      renewTimer = setTimeout(() => void renew(), 10_000);
      void this.reportRoute(
        peer,
        descriptor.cameraId,
        Date.now() - this.requestStartedAt,
        'connector',
      );
      return {
        ok: true,
        data: {
          cameraId: descriptor.cameraId,
          sessionId: DIRECT_SESSION_ID,
          status: 'connected',
          transport: 'direct',
        },
        meta: {},
      };
    } catch {
      return undefined;
    } finally {
      clearTimeout(timeout);
      if (this.pending === pending) this.pending = undefined;
      if (!active) {
        close();
        pending.unsubscribe?.();
        pending.connectionFailureUnsubscribe?.();
        if (peer) await closePeer(peer);
      }
    }
  }

  private async demandRequest(
    accessToken: string,
    id: string,
    method: string,
    body?: unknown,
  ): Promise<{ data?: { leaseId?: string }; leaseId?: string }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await this.fetchImpl(
        new URL(
          `/api/mobile/v1/live/sd-demand-leases${id ? `/${encodeURIComponent(id)}` : ''}`,
          this.options.baseUrl,
        ).toString(),
        {
          method,
          headers: {
            authorization: `Bearer ${this.currentAccessToken(accessToken)}`,
            'content-type': 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        },
      );
      if (!response.ok) throw new Error('Demand rejected');
      return response.status === 204 ? {} : await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  private startupStage(path: LivePath, stage: string) {
    console.info('Veyviz live startup', { path, stage, elapsedMs: Date.now() - this.requestStartedAt });
  }

  private scheduleDemandRenewal() {
    const lease = this.demandLease;
    if (!lease) return;
    lease.timer = setTimeout(() => {
      void this.demandRequest(lease.accessToken, lease.id, 'PATCH')
        .then(() => {
          if (this.demandLease === lease) this.scheduleDemandRenewal();
        })
        .catch(() => {
          if (this.demandLease === lease) void this.stopLiveSession();
        });
    }, 10000);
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

  // Every authenticated call goes through here or through the lease helpers below, so this is
  // the one place that decides which token is presented. The token handed in is only the
  // starting point: it is whatever was current when the session was negotiated, and the app
  // renews behind it while the stream keeps running.
  private currentAccessToken(fallback: string) {
    return this.options.resolveAccessToken?.()?.trim() || fallback;
  }

  private headers(accessToken: string, streamToken: string, extra: Record<string, string> = {}) {
    return {
      authorization: `Bearer ${this.currentAccessToken(accessToken)}`,
      'x-veyviz-stream-token': streamToken,
      'cache-control': 'no-store',
      ...extra,
    };
  }

  // Ends a relayed session at the moment the server said it may run until, and
  // says WHY before the picture goes. Without this the owner watches the video
  // stop with no explanation - or, if the server enforces the cap first, reads
  // "Unable to connect right now" about a stream that did exactly what it was
  // told. `undefined` means nothing caps this session: a direct one costs no
  // relay bandwidth, so capping it would make the cheap path feel worse.
  private scheduleViewerLeaseCutoff(
    active: ActiveSession,
    leaseMs: number | undefined,
    negotiationMs: number,
  ) {
    if (leaseMs === undefined) return;
    // The clock started when the server issued the lease, not when the picture
    // finally appeared, so the seconds spent negotiating are already spent.
    // Never below a second: a timer due in the past would fire before the first
    // frame is drawn, and the owner would be told their time was up by a session
    // they never saw.
    const delayMs = Math.max(1_000, leaseMs - Math.max(0, negotiationMs));
    active.viewerLeaseTimer = setTimeout(() => {
      if (this.active !== active) return;
      // Told first, torn down second. The other order shows a picture vanishing
      // and explains afterwards, which is the frozen-then-broken experience this
      // exists to prevent.
      this.options.onViewerLeaseExpired?.(active.cameraId);
      void this.stopLiveSession();
    }, delayMs);
  }

  private scheduleCompatibilityRenewal(active: ActiveSession, retryDelayMs?: number) {
    if (!active.compatibilityLeaseId || !active.compatibilityRenewAfterMs) return;
    const delayMs =
      retryDelayMs ?? Math.max(5_000, Math.min(active.compatibilityRenewAfterMs, 60_000));
    active.compatibilityRenewTimer = setTimeout(() => {
      void this.renewCompatibilityLease(active);
    }, delayMs);
  }

  private async renewCompatibilityLease(active: ActiveSession) {
    if (this.active !== active || !active.compatibilityLeaseId) return;
    let terminal = false;
    try {
      const response = await this.fetchImpl(
        this.compatibilityLeaseEndpoint(active.compatibilityLeaseId),
        {
          method: 'PATCH',
          headers: {
            authorization: `Bearer ${this.currentAccessToken(active.accessToken)}`,
            'cache-control': 'no-store',
          },
        },
      );
      // The session can be replaced while this request is in flight - the owner scrolls, or
      // opens another camera. Everything below acts on `this.active`, so without re-checking
      // here an old camera's late answer could tear down the one now on screen.
      if (this.active !== active) return;
      if (response.ok) {
        active.compatibilityRenewFailures = 0;
        this.scheduleCompatibilityRenewal(active);
        return;
      }
      // A refusal is not a dropped request. Sign-in gone, access withdrawn, or a lease the
      // server has already released will answer the same way in two seconds and in four;
      // retrying those only delays telling the owner, and keeps a picture up that the
      // server has stopped standing behind.
      terminal = [401, 403, 404, 410].includes(response.status);
    } catch {
      // A thrown request never reached the server, so it says nothing about the lease.
      // Handled below on the same footing as a refusal that might be transient.
      if (this.active !== active) return;
    }
    // A phone loses a request now and then. Tearing the picture down on the first one is why
    // a stream that was working ended in "Reconnecting" and stayed there, with nothing on
    // screen to press. Three consecutive failures, roughly five seconds apart, still ends it.
    active.compatibilityRenewFailures = (active.compatibilityRenewFailures ?? 0) + 1;
    if (terminal || active.compatibilityRenewFailures >= 3) {
      await this.stopLiveSession();
      return;
    }
    this.scheduleCompatibilityRenewal(active, 2_000 * active.compatibilityRenewFailures);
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
          authorization: `Bearer ${this.currentAccessToken(accessToken)}`,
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
    const prepared = await this.options.preparedIce?.();
    if (prepared?.length) return { ok: true, data: prepared, meta: {} };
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

/**
 * How long this session may run, in milliseconds, or `undefined` when nothing
 * caps it.
 *
 * A duration, never a comparison against this phone's clock. A handset with a
 * wrong clock is ordinary, and comparing the server's absolute deadline against
 * `Date.now()` would put that wrong clock in charge of the cap: one set an hour
 * fast would cut every picture off the instant it appeared, one set an hour slow
 * would never cut anything off at all.
 *
 * Read in order of how directly each answer is stated:
 *   1. `maxDurationMs`, the server saying the duration outright;
 *   2. the deadline minus the moment the server answered - recoverable because
 *      the stream token's expiry arrives twice, once absolute and once as a
 *      duration, which is that same clock stated two ways;
 *   3. the deadline minus this phone's clock, which is the best available answer
 *      when a server sends neither, and is bounded below by the caller so the
 *      worst a wrong clock can do is end a session early with an honest message
 *      rather than kill it before it starts.
 */
export function resolveViewerLeaseMs(
  descriptor: MobileWhepSessionDescriptor,
  nowMs = Date.now(),
): number | undefined {
  const lease = descriptor.viewerLease;
  if (typeof lease?.maxDurationMs === 'number' && Number.isFinite(lease.maxDurationMs)) {
    return lease.maxDurationMs;
  }
  const expiresAtMs = lease?.expiresAtMs;
  if (typeof expiresAtMs !== 'number' || !Number.isFinite(expiresAtMs)) return undefined;
  const issuedAtMs = serverAnsweredAtMs(descriptor);
  return expiresAtMs - (issuedAtMs ?? nowMs);
}

function serverAnsweredAtMs(descriptor: MobileWhepSessionDescriptor) {
  const expiresAtMs = descriptor.expiresAt ? Date.parse(descriptor.expiresAt) : Number.NaN;
  const ttlSec = descriptor.expiresInSec;
  if (!Number.isFinite(expiresAtMs) || typeof ttlSec !== 'number' || !Number.isFinite(ttlSec)) {
    return undefined;
  }
  return expiresAtMs - ttlSec * 1_000;
}

/**
 * The one session id a direct session ever carries.
 *
 * A cloud session's id is assigned by the relay and is meaningless off it; a
 * direct session has no such server, so it is named rather than invented. It is
 * never shown to anyone.
 */
const DIRECT_SESSION_ID = 'direct';

/**
 * This app's own websocket, or nothing at all.
 *
 * `undefined` disables the direct path outright rather than half-attempting it,
 * which is the honest answer for a build with no websocket runtime - a contract
 * test host, for one.
 */
function defaultSignalingSocketFactory(): ConnectorSocketFactory | undefined {
  const WebSocketImpl = (
    globalThis as {
      WebSocket?: new (url: string, protocols?: string[]) => unknown;
    }
  ).WebSocket;
  if (typeof WebSocketImpl !== 'function') return undefined;
  return (url, protocols) => new WebSocketImpl(url, protocols) as ConnectorSocket;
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

function safeDiagnosticMessage(value: unknown) {
  const message = value instanceof Error ? value.message : 'unknown error';
  return message
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[A-Za-z0-9_-]{24,}/g, '[redacted]')
    .slice(0, 160);
}

export function createNativeWhepSessionRuntimeFromEnv(
  options: Partial<NativeMobileWhepSessionRuntimeOptions> = {},
) {
  return new NativeMobileWhepSessionRuntime({
    ...options,
    baseUrl: resolveMobileApiBaseUrl(options.baseUrl),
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
