import type { MobileApiResult } from '../../services/mobileApiClient';
import type { ConnectionMode } from '../../../../../libs/shared/src/media/connection-mode';
import { RecentMediaRoutes } from '../../../../../libs/shared/src/media/recent-routes';
import { resolveMobileApiBaseUrl } from '../../services/mobileServerEndpoints';
import { normalizeIceServers } from '../../services/mobileNativeMediaAdapter';
import { createReactNativeWebRtcVideoAdapter } from '../../services/mobileReactNativeWebRtcAdapter';
import {
  createNativeWhepSessionRuntimeFromEnv,
  type MobileWhepSessionDescriptor,
  type NativeMobileWhepSessionRuntime,
} from '../../services/mobileWhepSessionRuntime';
import type { AuthSession, VeyvizApiPorts } from '../../services/veyvizPorts';

type GridCameraIdentity = { resourceId: string; cameraId: string; agentId?: string };
declare const require: (name: string) => {
  addEventListener(
    listener: (state: {
      type?: string;
      isConnected?: boolean;
      details?: { ipAddress?: string; cellularGeneration?: string };
    }) => void,
  ): () => void;
  fetch(): Promise<{
    type?: string;
    isConnected?: boolean;
    details?: { ipAddress?: string; cellularGeneration?: string };
  }>;
  NativeModules?: { VeyvizPreviewCache?: {
    setOwner(owner: string): void;
    clearOwner(owner: string): void;
    evict(owner: string, key: string): void;
    authorize(owner: string, key: string): void;
  } };
};
let previewSequence = 0;

function previewCache() {
  try { return require('react-native').NativeModules?.VeyvizPreviewCache; }
  catch { return undefined; }
}
type GridSession = {
  generation: number;
  runtime?: NativeMobileWhepSessionRuntime;
};

// How many cameras this phone will show moving at once. Not a tuning knob: every extra
// live session costs the handset a decoder and the relay a real slot, and one relay
// carries all of it. Exported so the Live grid can stop asking for a seventh stream
// rather than asking, being refused, and telling the owner the camera failed.
export const DEFAULT_MAX_SESSIONS = 6;

/**
 * Bounded pool for visible live-grid WHEP sessions. Each card owns one peer;
 * sessions are never shared across cameras or tenants and are disposed as soon
 * as a card leaves the visible budget.
 */
export class NativeLiveGridPlaybackPool {
  private readonly previewLifetime = `${Date.now()}:${++previewSequence}`;
  private previewOwner = this.previewLifetime;
  private readonly active = new Map<string, GridSession>();
  private readonly disposing = new Map<string, Promise<void>>();
  private generation = 0;
  private readonly routeHistory = new RecentMediaRoutes();
  private networkFingerprint?: string;

  constructor(
    private readonly options: {
      api: VeyvizApiPorts;
      // The session the app is holding, read fresh on every start. This used to come off
      // the secure store instead, which is empty for exactly the owners most likely to be
      // watching: a fingerprint-enrolled session is deliberately never written at rest
      // (useAuthController.ts:492 wipes it the moment the app is backgrounded), so every
      // tile opened after the first trip to the home screen answered "sign in required"
      // against a session the app still had in hand.
      session: () => AuthSession | null;
      maxSessions?: number;
    },
  ) {}

  previewNamespace(scope: string) { return `${this.previewLifetime}:${scope}`; }

  activatePreviewFrames(scope: string) {
    this.previewOwner = this.previewNamespace(scope);
    previewCache()?.setOwner(this.previewOwner);
  }

  clearPreviewFrames(scope: string) { previewCache()?.clearOwner(this.previewNamespace(scope)); }

  frameIdentity(camera: GridCameraIdentity, scope?: string) {
    return { owner: scope === undefined ? this.previewOwner : this.previewNamespace(scope), cameraKey: gridKey(camera) ?? '' };
  }

  private evictFrame(camera: GridCameraIdentity) {
    const key = gridKey(camera);
    if (key) previewCache()?.evict(this.previewOwner, key);
  }

  invalidateNetwork() {
    this.routeHistory.clear();
  }

  beginNetworkPreparation() {
    void this.prepareNetwork();
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = require('@react-native-community/netinfo').addEventListener((state) => {
        const fingerprint = JSON.stringify([
          state.type,
          state.isConnected,
          state.details?.ipAddress,
          state.details?.cellularGeneration,
        ]);
        if (fingerprint !== this.networkFingerprint) this.invalidateNetwork();
        this.networkFingerprint = fingerprint;
        if (state.isConnected) void this.prepareNetwork();
      });
    } catch {
      this.invalidateNetwork();
    }
    return () => {
      unsubscribe?.();
      this.invalidateNetwork();
    };
  }

  async prepareNetwork() {
    const session = this.options.session();
    if (!session) {
      this.routeHistory.clear();
      return undefined;
    }
    const base = resolveMobileApiBaseUrl();
    try {
      return await this.routeHistory.prepareNetwork(
        `${base}:${session.tenantId}:${session.accessToken}`,
        async () => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 3000);
          try {
            const response = await fetch(new URL('/signaling/ice', base).toString(), {
              headers: {
                authorization: `Bearer ${session.accessToken}`,
                accept: 'application/json',
              },
              signal: controller.signal,
            });
            if (!response.ok) throw new Error('Network credentials unavailable');
            return normalizeIceServers((await response.json()).iceServers);
          } finally {
            clearTimeout(timer);
          }
        },
      );
    } catch {
      return undefined;
    }
  }

  async start(
    camera: GridCameraIdentity,
    onRemoteStreamUrl: (streamUrl: string | undefined) => void,
    // Called instead of a failure when a relayed session simply used up the time
    // it was given. Optional so the callers that predate the cap keep working;
    // one that does not pass it sees the picture end with no explanation, which
    // is exactly the complaint this exists to answer.
    onRelayTimeUp?: () => void,
    onConnectionMode?: (mode: ConnectionMode) => void,
    signal?: AbortSignal,
    onAccessDenied?: () => void,
  ): Promise<MobileApiResult<{ cameraId: string; status: 'connected' }>> {
    const requestStartedAt = Date.now();
    const cameraId = camera.cameraId?.trim();
    const key = gridKey(camera);
    if (!cameraId || !key) return gridError('Select an authorized camera first.');

    if (signal?.aborted) return gridError('The live preview was superseded.');
    await this.stop(camera);
    // Cleanup may run while the previous peer is disposing, before this start owns a slot.
    if (signal?.aborted) return gridError('The live preview was superseded.');
    const maxSessions = Math.max(1, Math.min(8, this.options.maxSessions ?? DEFAULT_MAX_SESSIONS));
    if (this.active.size >= maxSessions) {
      return gridError('The visible live preview budget is full.');
    }

    const slot: GridSession = { generation: ++this.generation };
    const frameOwner = this.previewOwner;
    this.active.set(key, slot);
    const session = this.options.session();
    if (!session || this.active.get(key) !== slot) {
      this.deleteIfCurrent(key, slot);
      return gridError('Sign in is required before starting a live preview.');
    }
    // Never persist network identifiers or route hints. Unknown networking clears hints.
    const networkPreparation = (async () => {
      let networkTimeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const network = await Promise.race([
          require('@react-native-community/netinfo').fetch(),
          new Promise<never>((_resolve, reject) => {
            networkTimeout = setTimeout(() => reject(new Error('Network state unavailable')), 200);
          }),
        ]);
        const fingerprint = JSON.stringify([
          network.type,
          network.isConnected,
          network.details?.ipAddress,
          network.details?.cellularGeneration,
        ]);
        if (!network.type || fingerprint !== this.networkFingerprint) this.routeHistory.clear();
        this.networkFingerprint = fingerprint;
      } catch {
        this.routeHistory.clear();
      } finally {
        if (networkTimeout) clearTimeout(networkTimeout);
      }
    })();

    let descriptor = await this.options.api.requestStreamToken(
      session,
      { resourceId: camera.resourceId, agentId: camera.agentId ?? '', cameraId },
      {
        quality: 'sd',
        prepareOnly: true,
      },
    );
    if (!descriptor.ok && descriptor.error.retryable) {
      descriptor = await this.options.api.requestStreamToken(
        session,
        { resourceId: camera.resourceId, agentId: camera.agentId ?? '', cameraId },
        { quality: 'sd', prepareOnly: true },
      );
    }
    await networkPreparation;
    console.info('Veyviz live startup', { stage: 'descriptor', elapsedMs: Date.now() - requestStartedAt,
      variant: descriptor.ok ? descriptor.data.variant : undefined });
    if (!descriptor.ok) {
      if (this.active.get(key) === slot && !signal?.aborted && frameOwner === this.previewOwner &&
          (descriptor.error.status === 401 || descriptor.error.status === 403)) this.evictFrame(camera);
      this.deleteIfCurrent(key, slot);
      return descriptor;
    }

    let accessCheck: Promise<void> | undefined;
    const revalidateAccess = (): Promise<void> => {
      if (this.active.get(key) !== slot || signal?.aborted || frameOwner !== this.previewOwner) return Promise.resolve();
      if (accessCheck) return accessCheck;
      accessCheck = (async () => {
        // A losing transport's denial is not proof that camera access was revoked.
        const current = this.options.session();
        if (!current || current.tenantId !== session.tenantId || current.principalId !== session.principalId ||
            current.sessionId !== session.sessionId) return;
        const verified = await this.options.api.requestStreamToken(current,
          { resourceId: camera.resourceId, agentId: camera.agentId ?? '', cameraId },
          { quality: 'sd', prepareOnly: true });
        if (this.active.get(key) !== slot || signal?.aborted || frameOwner !== this.previewOwner || verified.ok ||
            (verified.error.status !== 401 && verified.error.status !== 403)) return;
        this.evictFrame(camera);
        onAccessDenied?.();
        void this.stop(camera);
      })().catch(() => undefined).finally(() => { accessCheck = undefined; });
      return accessCheck;
    };
    const runtime = createNativeWhepSessionRuntimeFromEnv({
      requestStartedAt,
      onAccessDenied: revalidateAccess,
      preparedIce: () => this.prepareNetwork(),
      acquireCloudDescriptor: async () => {
        const result = await this.options.api.requestStreamToken(
          this.options.session() ?? session,
          { resourceId: camera.resourceId, agentId: camera.agentId ?? '', cameraId },
          { quality: 'sd' },
        );
        if (!result.ok && (result.error.status === 401 || result.error.status === 403)) await revalidateAccess();
        return result;
      },
      routeHistory: this.routeHistory,
      routeHistoryKey: `${session.tenantId}:${key}`,
      onConnectionMode: (mode) => {
        if (this.active.get(key) === slot) onConnectionMode?.(mode);
      },
      // A stream outlives the token it was started on. Without this the lease renewal kept
      // presenting the token captured at start, so the picture died the moment that token
      // expired - anywhere between a minute and an hour after it came up.
      resolveAccessToken: () => this.options.session()?.accessToken,
      // The slot goes back to the budget here rather than waiting for the card to
      // scroll away: a session that has run out of time holds no stream, and one
      // of the six is all it would otherwise keep holding. The teardown that
      // follows reports its own `undefined` stream url, which this slot no longer
      // accepts - the watcher has already been told, and told it in the one word
      // that separates "your time is up" from "the camera failed".
      onViewerLeaseExpired: () => {
        if (this.active.get(key) !== slot) return;
        this.active.delete(key);
        onRelayTimeUp?.();
      },
      mediaAdapter: createReactNativeWebRtcVideoAdapter({
        onRemoteStreamUrl: (streamUrl) => {
          if (this.active.get(key) === slot) onRemoteStreamUrl(streamUrl);
        },
      }),
    });
    if (this.active.get(key) !== slot) {
      await runtime.releaseUnusedCompatibilityLease({
        session,
        cameraId,
        stream: descriptor.data,
      });
      return gridError('The live preview was superseded.');
    }
    if (!validDescriptor(descriptor.data, cameraId)) {
      this.deleteIfCurrent(key, slot);
      await runtime.releaseUnusedCompatibilityLease({
        session,
        cameraId,
        stream: descriptor.data,
      });
      // Reaches an owner verbatim on the older Live screen (native/components/
      // LivePreviewCard.tsx:205,236), so it says what happened rather than naming the
      // transport: "WHEP" is our word, not theirs.
      return gridError('This camera sent back a live preview we could not read.');
    }
    if (frameOwner === this.previewOwner) previewCache()?.authorize(frameOwner, key);
    slot.runtime = runtime;
    const started = await runtime.startLiveSession({
      session,
      cameraId,
      streamToken: descriptor.data.streamToken,
      stream: descriptor.data,
    });
    if (!started.ok || this.active.get(key) !== slot) {
      await runtime.dispose();
      if (this.active.get(key) === slot) this.active.delete(key);
      onRemoteStreamUrl(undefined);
      return started.ok ? gridError('The live preview was superseded.') : started;
    }
    return { ok: true, data: { cameraId, status: 'connected' }, meta: started.meta };
  }

  async stop(camera: GridCameraIdentity) {
    const key = gridKey(camera);
    if (!key) return;
    await this.stopKey(key);
  }

  private async stopKey(key: string) {
    const session = this.active.get(key);
    if (!session) {
      await this.disposing.get(key);
      return;
    }
    this.active.delete(key);
    const disposal = Promise.resolve(session.runtime?.dispose()).then(() => undefined);
    this.disposing.set(key, disposal);
    try {
      await disposal;
    } finally {
      if (this.disposing.get(key) === disposal) this.disposing.delete(key);
    }
  }

  async stopAll() {
    previewCache()?.clearOwner(this.previewOwner);
    this.routeHistory.clear();
    const keys = new Set(Array.from(this.active.keys()).concat(Array.from(this.disposing.keys())));
    await Promise.allSettled(Array.from(keys, (key) => this.stopKey(key)));
  }

  size() {
    return this.active.size;
  }

  private deleteIfCurrent(key: string, slot: GridSession) {
    if (this.active.get(key) === slot) this.active.delete(key);
  }
}

function validDescriptor(
  descriptor: MobileWhepSessionDescriptor,
  cameraId: string,
): descriptor is MobileWhepSessionDescriptor {
  return (
    descriptor.cameraId === cameraId &&
    descriptor.transport === 'whep' &&
    (descriptor.variant === 'sd' || descriptor.variant === 'sd_h264') &&
    descriptor.whepEndpoint.startsWith('/api/mobile/v1/live/whep/') &&
    Boolean(descriptor.streamToken?.trim())
  );
}

function gridKey(camera: GridCameraIdentity) {
  const resourceId = camera.resourceId?.trim();
  const cameraId = camera.cameraId?.trim();
  const agentId = camera.agentId?.trim();
  if (!resourceId || !cameraId || !agentId) return undefined;
  return `${agentId}:${resourceId}:${cameraId}`;
}

function gridError(message: string): MobileApiResult<never> {
  return {
    ok: false,
    error: { code: 'MOBILE_CAPABILITY_DISABLED', message, retryable: false },
    meta: {},
  };
}
