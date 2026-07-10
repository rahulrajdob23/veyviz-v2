import type { MobileApiResult } from './mobileApiClient';
import {
  createGlobalWhepPeerAdapter,
  type NativeRemoteMediaStream,
  type NativeVideoPlaybackAdapter,
  type NativeWebRtcVideoAdapter,
  type NativeWhepPeerAdapter,
  type WhepPeerDescription,
} from './mobileNativeMediaAdapter';
import type { AuthSession } from './veyvizPorts';

export type {
  NativeRemoteMediaStream,
  NativeVideoPlaybackAdapter,
  NativeWebRtcVideoAdapter,
  NativeWhepPeerAdapter,
  WhepPeerDescription,
} from './mobileNativeMediaAdapter';

export type WhepSessionState = {
  cameraId: string;
  sessionId: string;
  status: 'connected';
  transport: 'whep';
};

export type NativeMobileWhepSessionRuntimeOptions = {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  mediaAdapter?: NativeWebRtcVideoAdapter;
  createPeerConnection?: () => NativeWhepPeerAdapter | null;
  videoPlayback?: NativeVideoPlaybackAdapter;
};

export type StartLiveWhepSessionInput = {
  session: AuthSession;
  cameraId: string;
  streamToken: string;
};

export type PatchLiveWhepSessionInput = StartLiveWhepSessionInput & {
  sessionId: string;
  sdpFragment: string;
};

export type CloseLiveWhepSessionInput = StartLiveWhepSessionInput & {
  sessionId: string;
};

type ActiveWhepSession = CloseLiveWhepSessionInput & {
  peer: NativeWhepPeerAdapter;
  remoteStream?: NativeRemoteMediaStream;
  unsubscribeRemoteStream?: () => void;
  videoAttached: boolean;
  tearingDown: boolean;
};

const MOBILE_API_PREFIX = '/api/mobile/v1';

export class NativeMobileWhepSessionRuntime {
  private readonly fetchImpl: typeof fetch;
  private readonly createPeerConnection: () => NativeWhepPeerAdapter | null;
  private readonly videoPlayback?: NativeVideoPlaybackAdapter;
  private activeSession?: ActiveWhepSession;

  constructor(private readonly options: NativeMobileWhepSessionRuntimeOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.createPeerConnection =
      options.mediaAdapter?.createPeerConnection ??
      options.createPeerConnection ??
      createGlobalWhepPeerAdapter;
    this.videoPlayback = options.mediaAdapter?.videoPlayback ?? options.videoPlayback;
  }

  async startLiveSession(
    input: StartLiveWhepSessionInput,
  ): Promise<MobileApiResult<WhepSessionState>> {
    const validation = validateInput(input);
    if (!validation.ok) return validation;

    if (this.activeSession) {
      await this.stopLiveSession();
    }

    const peer = this.createPeerConnection();
    if (!peer) {
      return backendPending(
        'Native WHEP playback requires a configured WebRTC peer adapter.',
      );
    }

    try {
      const offer = normalizeOffer(await peer.createOffer());
      if (!offer.ok) {
        await closePeer(peer);
        return offer;
      }
      await peer.setLocalDescription(offer.data);

      const response = await this.fetchImpl(this.whepUrl(input.cameraId), {
        method: 'POST',
        headers: whepHeaders(input),
        body: offer.data.sdp,
      });
      if (!response.ok) {
        await closePeer(peer);
        return httpError(response.status);
      }

      const answerSdp = await response.text();
      const sessionId = parseMobileWhepSessionId(
        response.headers.get('location'),
        input.cameraId,
      );
      if (!answerSdp.trim() || !sessionId) {
        await closePeer(peer);
        return upstreamUnavailable(
          'Mobile WHEP proxy returned an invalid session response.',
        );
      }

      const active: ActiveWhepSession = {
        ...input,
        sessionId,
        peer,
        videoAttached: false,
        tearingDown: false,
      };
      active.unsubscribeRemoteStream = peer.subscribeToRemoteStream?.((stream) => {
        void this.retainAndAttachRemoteStream(active, stream);
      });
      this.activeSession = active;

      try {
        await peer.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      } catch {
        await this.teardownActiveSession(active);
        await this.deleteWhepSession(active);
        return upstreamUnavailable('Native WebRTC peer rejected the WHEP answer.');
      }

      return {
        ok: true,
        data: {
          cameraId: input.cameraId,
          sessionId,
          status: 'connected',
          transport: 'whep',
        },
        meta: {},
      };
    } catch {
      await closePeer(peer);
      return upstreamUnavailable('Native WHEP playback could not be started.');
    }
  }

  async patchLiveSession(
    input: PatchLiveWhepSessionInput,
  ): Promise<MobileApiResult<{ patched: true }>> {
    const validation = validateInput(input);
    if (!validation.ok) return validation;
    if (!input.sessionId.trim() || !input.sdpFragment.trim()) {
      return validationError('Mobile WHEP session id and SDP fragment are required.');
    }

    try {
      const response = await this.fetchImpl(
        this.whepSessionUrl(input.cameraId, input.sessionId),
        {
          method: 'PATCH',
          headers: whepHeaders(input),
          body: input.sdpFragment,
        },
      );
      if (!response.ok) return httpError(response.status);
      return { ok: true, data: { patched: true }, meta: {} };
    } catch {
      return upstreamUnavailable('Mobile WHEP session update failed.');
    }
  }

  async closeLiveSession(
    input: CloseLiveWhepSessionInput,
  ): Promise<MobileApiResult<{ closed: true }>> {
    const validation = validateInput(input);
    if (!validation.ok) return validation;
    if (!input.sessionId.trim()) {
      return validationError('Mobile WHEP session id is required.');
    }

    const active = this.activeSession;
    if (
      active &&
      active.cameraId === input.cameraId &&
      active.sessionId === input.sessionId
    ) {
      await this.teardownActiveSession(active);
    }
    return this.deleteWhepSession(input);
  }

  async stopLiveSession(): Promise<MobileApiResult<{ closed: true }>> {
    const active = this.activeSession;
    if (!active) {
      return { ok: true, data: { closed: true }, meta: {} };
    }
    await this.teardownActiveSession(active);
    return this.deleteWhepSession(active);
  }

  async handleAppStateChange(state: 'active' | 'background' | 'inactive') {
    return state === 'active'
      ? ({ ok: true, data: { closed: true }, meta: {} } as const)
      : this.stopLiveSession();
  }

  async handleNavigationAway() {
    return this.stopLiveSession();
  }

  async dispose() {
    return this.stopLiveSession();
  }

  hasActiveSession() {
    return Boolean(this.activeSession);
  }

  private async retainAndAttachRemoteStream(
    active: ActiveWhepSession,
    stream: NativeRemoteMediaStream,
  ) {
    if (this.activeSession !== active) return;
    active.remoteStream = stream;
    if (!this.videoPlayback) return;

    try {
      active.videoAttached = true;
      await this.videoPlayback.attachRemoteStream(stream);
      if (
        this.activeSession !== active &&
        !active.tearingDown &&
        active.videoAttached
      ) {
        await this.videoPlayback.detachRemoteStream();
        active.videoAttached = false;
      }
    } catch {
      await this.teardownActiveSession(active);
      await this.deleteWhepSession(active);
    }
  }

  private async teardownActiveSession(active: ActiveWhepSession) {
    if (active.tearingDown) return;
    active.tearingDown = true;
    if (this.activeSession === active) {
      this.activeSession = undefined;
    }
    active.unsubscribeRemoteStream?.();
    active.unsubscribeRemoteStream = undefined;
    active.remoteStream = undefined;
    if (active.videoAttached && this.videoPlayback) {
      await Promise.resolve(this.videoPlayback.detachRemoteStream()).catch(
        () => undefined,
      );
      active.videoAttached = false;
    }
    await closePeer(active.peer);
  }

  private async deleteWhepSession(input: CloseLiveWhepSessionInput) {
    try {
      const response = await this.fetchImpl(
        this.whepSessionUrl(input.cameraId, input.sessionId),
        {
          method: 'DELETE',
          headers: whepHeaders(input),
        },
      );
      if (!response.ok) return httpError(response.status);
      return { ok: true as const, data: { closed: true as const }, meta: {} };
    } catch {
      return upstreamUnavailable('Mobile WHEP session close failed.');
    }
  }

  private whepUrl(cameraId: string) {
    return `${this.baseUrl()}${MOBILE_API_PREFIX}/cameras/${encodePathSegment(
      cameraId,
    )}/whep`;
  }

  private whepSessionUrl(cameraId: string, sessionId: string) {
    return `${this.whepUrl(cameraId)}/sessions/${encodePathSegment(sessionId)}`;
  }

  private baseUrl() {
    const baseUrl = this.options.baseUrl.trim().replace(/[?#].*$/, '').replace(/\/+$/, '');
    const apiPathBase = baseUrl.match(
      /^(https?:\/\/[^/]+)(?:\/(?:api\/mobile\/v1|web-api|api)(?:\/.*)?)$/i,
    );

    return apiPathBase ? apiPathBase[1] : baseUrl;
  }
}

export function createNativeWhepSessionRuntimeFromEnv(
  options: Partial<NativeMobileWhepSessionRuntimeOptions> = {},
) {
  return new NativeMobileWhepSessionRuntime({
    baseUrl:
      options.baseUrl ??
      process.env.EXPO_PUBLIC_API_BASE_URL ??
      'http://localhost:3000',
    fetchImpl: options.fetchImpl,
    mediaAdapter: options.mediaAdapter,
    createPeerConnection: options.createPeerConnection,
    videoPlayback: options.videoPlayback,
  });
}

function validateInput(input: StartLiveWhepSessionInput) {
  if (!input.session.accessToken?.trim()) {
    return validationError('A native mobile session is required for WHEP playback.');
  }
  if (!input.cameraId.trim() || !input.streamToken.trim()) {
    return validationError('Camera id and stream token are required for WHEP playback.');
  }
  return { ok: true as const, data: true, meta: {} };
}

function normalizeOffer(
  offer: WhepPeerDescription | string,
): MobileApiResult<WhepPeerDescription> {
  const sdp = typeof offer === 'string' ? offer : offer.sdp;
  if (!sdp.trim()) {
    return validationError('Native WebRTC peer adapter returned an empty WHEP offer.');
  }
  return {
    ok: true,
    data: { type: 'offer', sdp },
    meta: {},
  };
}

function whepHeaders(input: StartLiveWhepSessionInput) {
  return {
    accept: 'application/sdp',
    authorization: `Bearer ${input.session.accessToken}`,
    'cache-control': 'no-store',
    'content-type': 'application/sdp',
    'x-veyviz-stream-token': input.streamToken,
  };
}

function parseMobileWhepSessionId(location: string | null, cameraId: string) {
  if (!location) return undefined;
  try {
    const parsed = new URL(location, 'https://mobile.local');
    const expectedPrefix = `${MOBILE_API_PREFIX}/cameras/${encodePathSegment(
      cameraId,
    )}/whep/sessions/`;
    if (!parsed.pathname.startsWith(expectedPrefix)) {
      return undefined;
    }
    const sessionId = decodeURIComponent(parsed.pathname.slice(expectedPrefix.length));
    return sessionId && !sessionId.includes('/') && !sessionId.includes('\\')
      ? sessionId
      : undefined;
  } catch {
    return undefined;
  }
}

async function closePeer(peer: NativeWhepPeerAdapter) {
  await Promise.resolve(peer.close()).catch(() => undefined);
}

function encodePathSegment(value: string) {
  return encodeURIComponent(value.trim());
}

function validationError(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_VALIDATION_FAILED',
      message,
      retryable: false,
    },
    meta: {},
  };
}

function backendPending(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_ACTION_BACKEND_PENDING',
      message,
      retryable: false,
    },
    meta: {},
  };
}

function upstreamUnavailable(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: 'MOBILE_UPSTREAM_UNAVAILABLE',
      message,
      retryable: true,
    },
    meta: {},
  };
}

function httpError(status: number): MobileApiResult<never> {
  return {
    ok: false,
    error: {
      code: `HTTP_${status}`,
      message: 'Mobile WHEP proxy request failed.',
      retryable: status >= 500,
    },
    meta: {},
  };
}
