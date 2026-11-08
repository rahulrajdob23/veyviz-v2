import {
  HistoricalControlGrantSchema, HistoricalSessionViewSchema, HistoricalOpenRequestSchema,
  type HistoricalOpenRequest, type HistoricalSessionView, type HistoricalControlGrant,
} from '../../../../libs/contracts/src/recording-historical-session';
import { createReactNativeWebRtcVideoAdapter } from './mobileReactNativeWebRtcAdapter';
import { normalizeIceServers, type NativeWebRtcVideoAdapter, type NativeWhepPeerAdapter, type NativeRemoteMediaStream } from './mobileNativeMediaAdapter';
import { resolveMobileApiBaseUrl } from './mobileServerEndpoints';
import type { AuthSession, VeyvizApiPorts } from './veyvizPorts';

export type { HistoricalOpenRequest, HistoricalSessionView };
type Access = HistoricalSessionView & { command: HistoricalControlGrant; access: { ticket: string; expiresAt: number } };
declare const require: (specifier: string) => unknown;
export function nativeHistoricalCodecs(moduleLoader = () => require('react-native-webrtc')): HistoricalOpenRequest['acceptedCodecs'] {
  try {
    const native = moduleLoader() as { RTCRtpReceiver?: { getCapabilities?: (kind: string) => { codecs?: Array<{ mimeType?: string }> } }; RTCRtpSender?: { getCapabilities?: (kind: string) => { codecs?: Array<{ mimeType?: string }> } } };
    const receiver = native.RTCRtpReceiver?.getCapabilities?.('video') ?? native.RTCRtpSender?.getCapabilities?.('video');
    const names = new Set(receiver?.codecs?.map(codec => codec.mimeType?.toLowerCase().replace('video/', '')));
    return (['h264', 'h265', 'vp8', 'vp9', 'av1'] as const).filter(codec => names.has(codec));
  } catch { return []; }
}
export function readMobileHistoricalAccess(payload: unknown, expected: HistoricalOpenRequest): Access {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid history session');
  const { access: rawAccess, target: _target, ...rawView } = payload as Record<string, unknown>;
  const view = HistoricalSessionViewSchema.parse(rawView);
  const command = HistoricalControlGrantSchema.parse(view.command);
  const access = rawAccess as { ticket?: unknown; expiresAt?: unknown } | undefined;
  const expiresAt = typeof access?.expiresAt === 'string' ? Date.parse(access.expiresAt) : NaN;
  if (typeof access?.ticket !== 'string' || !access.ticket || access.ticket.length > 16384 || expiresAt !== command.expiresAt || expiresAt <= Date.now()
    || command.sessionId !== view.sessionId || command.revision > view.revision || view.leaseExpiresAt > command.leaseExpiresAt
    || view.cameraResourceId !== expected.cameraResourceId || view.sourceId !== expected.sourceId || view.sourceVersion !== expected.sourceVersion || view.from !== expected.from || view.to !== expected.to
    || command.binding.cameraResourceId !== expected.cameraResourceId || command.binding.sourceId !== expected.sourceId || command.binding.sourceVersion !== expected.sourceVersion || command.from !== expected.from || command.to !== expected.to
    || (view.sourceUtcMs !== undefined && (view.sourceUtcMs < expected.from || view.sourceUtcMs > expected.to))) throw new Error('History source changed');
  return { ...view, command, access: { ticket: access.ticket, expiresAt } };
}

export async function openMobileHistoricalRecording(input: {
  api: VeyvizApiPorts; session: AuthSession; request: HistoricalOpenRequest; signal: AbortSignal;
  onStream: (url: string | undefined) => void; onView: (view: HistoricalSessionView) => void; onReady: () => void; onFailure: () => void; onEnded?: () => void; onBuffering?: () => void;
  fetchImpl?: typeof fetch; baseUrl?: string;
  adapterFactory?: (policy: 'all' | 'relay', onStream: (url: string | undefined) => void) => NativeWebRtcVideoAdapter;
}) {
  const request = HistoricalOpenRequestSchema.parse(input.request);
  const base = resolveMobileApiBaseUrl(input.baseUrl).replace(/\/$/, '');
  const url = new URL(base);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !input.session.accessToken?.trim()) throw new Error('Secure history session required');
  const sameServer = () => resolveMobileApiBaseUrl(input.baseUrl).replace(/\/$/, '') === base;
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController(); const signal = controller.signal;
  let current: Access | null = null; let closed = false; let busy = false;
  let rotating = false; let needsRotation = false;
  let peer: NativeWhepPeerAdapter | null = null; let adapter: NativeWebRtcVideoAdapter | null = null;
  let unsubscribe: (() => void) | undefined; let failureUnsubscribe: (() => void) | undefined;
  let route: 'direct' | 'turn' = 'direct';
  let hardTimer: ReturnType<typeof setTimeout> | undefined; let renewTimer: ReturnType<typeof setTimeout> | undefined; let pollTimer: ReturnType<typeof setTimeout> | undefined; let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let relayTimer: ReturnType<typeof setTimeout> | undefined;
  const bridge = async (operation: 'ice' | 'offer' | 'session', view: Access, sdp?: string, requestSignal = signal) => {
    if (!sameServer() || requestSignal.aborted) throw new Error('History context changed');
    const response = await fetchImpl(`${base}/signaling/historical/${operation}`, {
      method: 'POST', signal: requestSignal, headers: { authorization: `Bearer ${input.session.accessToken}`, 'content-type': 'application/json', 'cache-control': 'no-store' },
      body: JSON.stringify({ command: view.command, access: view.access, route, ...(sdp ? { sdp } : {}) }),
    });
    if (!response.ok) throw new Error('History transport unavailable');
    return await response.json() as Record<string, unknown>;
  };
  const release = (view: Access) => {
    if (!sameServer()) return;
    const cleanup = new AbortController(); const timer = setTimeout(() => cleanup.abort(), 3000);
    void input.api.closeHistoricalRecording(input.session, view.sessionId, cleanup.signal).then(async result => {
      if (!result.ok || !sameServer()) return;
      const payload = result.data as Record<string, unknown>;
      const command = HistoricalControlGrantSchema.safeParse(payload?.command);
      const access = payload?.access as { ticket?: unknown; expiresAt?: unknown } | undefined;
      if (!command.success || command.data.action !== 'close' || command.data.sessionId !== view.sessionId || command.data.binding.sourceId !== request.sourceId || command.data.binding.sourceVersion !== request.sourceVersion || command.data.binding.cameraResourceId !== request.cameraResourceId || typeof access?.ticket !== 'string' || typeof access.expiresAt !== 'string' || Date.parse(access.expiresAt) !== command.data.expiresAt) return;
      await bridge('session', { ...view, command: command.data, access: { ticket: access.ticket, expiresAt: command.data.expiresAt } }, undefined, cleanup.signal);
    }).catch(() => undefined).finally(() => clearTimeout(timer));
  };
  const close = () => {
    if (closed) return;
    closed = true; controller.abort();
    clearTimeout(hardTimer); clearTimeout(renewTimer); clearTimeout(pollTimer); clearTimeout(startupTimer); clearTimeout(relayTimer);
    unsubscribe?.(); failureUnsubscribe?.(); void peer?.close(); void adapter?.videoPlayback.detachRemoteStream(); input.onStream(undefined);
    input.signal.removeEventListener('abort', close);
    if (current) release(current);
  };
  const fail = () => { close(); input.onFailure(); };
  const adopt = (view: Access) => {
    if (closed || signal.aborted || !sameServer() || (current && (view.sessionId !== current.sessionId || view.revision < current.revision))) throw new Error('History context changed');
    current = view;
    const { command: _command, access: _access, ...publicView } = view; input.onView(publicView); clearTimeout(hardTimer);
    hardTimer = setTimeout(fail, Math.max(0, Math.min(view.leaseExpiresAt, view.command.leaseExpiresAt, view.access.expiresAt) - Date.now()));
  };
  const negotiate = async (view: Access, deadline: number) => {
    rotating = true; input.onBuffering?.();
    const issuedIce = await bridge('ice', view);
    const ice = normalizeIceServers(issuedIce.iceServers);
    if (!Array.isArray(issuedIce.iceServers) || (issuedIce.iceServers.length > 0 && !ice.length) || typeof issuedIce.expiresAt !== 'number' || issuedIce.expiresAt <= Date.now() || issuedIce.expiresAt > Math.min(view.command.expiresAt, view.leaseExpiresAt)
      || (route === 'turn' && !ice.some(server => server.urls.some(value => /^turns?:/i.test(value))))) throw new Error('History ICE unavailable');
    const candidateAdapter = input.adapterFactory?.(route === 'turn' ? 'relay' : 'all', input.onStream) ?? createReactNativeWebRtcVideoAdapter({ iceTransportPolicy: route === 'turn' ? 'relay' : 'all', onRemoteStreamUrl: input.onStream });
    const candidate = candidateAdapter.createPeerConnection(ice);
    if (!candidate?.waitForRenderableMedia || !candidate.subscribeToRemoteStream) { void candidate?.close(); throw new Error('Native history decoder unavailable'); }
    const abort = () => { void candidate.close(); }; signal.addEventListener('abort', abort, { once: true });
    let stream: NativeRemoteMediaStream | undefined; let accepted = false;
    const track = candidate.subscribeToRemoteStream(value => { stream = value; });
    const failure = candidate.subscribeToConnectionFailure?.(() => { if (!rotating && peer === candidate) fail(); });
    try {
      const offer = await candidate.createOffer();
      const description = typeof offer === 'string' ? { type: 'offer' as const, sdp: offer } : offer;
      await candidate.setLocalDescription(description); await candidate.waitForIceGatheringComplete?.(1500);
      const answer = await bridge('offer', view, candidate.getLocalDescription?.()?.sdp ?? description.sdp);
      const remote = answer.answer as { type?: string; sdp?: unknown } | undefined;
      if (answer.route !== route || remote?.type !== 'answer' || typeof remote.sdp !== 'string' || !remote.sdp.trimStart().startsWith('v=')) throw new Error('History answer unavailable');
      await candidate.setRemoteDescription({ type: 'answer', sdp: remote.sdp });
      await candidate.waitForRenderableMedia(Math.max(1, deadline - Date.now()), 2);
      if (closed || signal.aborted || !sameServer() || !stream) throw new Error('History decoded frames unavailable');
      const oldPeer = peer;
      await candidateAdapter.videoPlayback.attachRemoteStream(stream);
      if (closed) throw new Error('Cancelled');
      unsubscribe?.(); failureUnsubscribe?.(); peer = candidate; adapter = candidateAdapter; unsubscribe = track; failureUnsubscribe = failure; accepted = true;
      await oldPeer?.close(); // Closing a replaced viewer never closes the owner reader.
      clearTimeout(relayTimer);
      if (route === 'turn') relayTimer = setTimeout(() => {
        if (current?.state !== 'paused') { fail(); return; }
        unsubscribe?.(); failureUnsubscribe?.(); void peer?.close(); peer = null; needsRotation = true; input.onBuffering?.(); void adapter?.videoPlayback.detachRemoteStream();
      }, Math.max(0, issuedIce.expiresAt - Date.now()));
      needsRotation = false; rotating = false; input.onReady();
    } finally { signal.removeEventListener('abort', abort); if (!accepted) { track(); failure?.(); await candidate.close(); } }
  };
  const control = async (action: 'renew' | 'pause' | 'resume' | 'seek' | 'rate', value?: number) => {
    if (!current || closed || busy || !sameServer()) return;
    busy = true;
    try {
      const result = await input.api.controlHistoricalRecording(input.session, {
        action, sessionId: current.sessionId, expectedRevision: current.revision,
        ...(action === 'seek' ? { targetUtcMs: value! } : action === 'rate' ? { rate: value! } : {}),
      } as Parameters<VeyvizApiPorts['controlHistoricalRecording']>[1], signal);
      if (!result.ok) throw new Error('History control denied');
      const next = readMobileHistoricalAccess(result.data, request);
      if (next.command.action !== action) throw new Error('History action changed');
      adopt(next); const accepted = await bridge('session', next);
      if (accepted.accepted !== true || accepted.sessionId !== next.sessionId || accepted.commandId !== next.command.commandId || accepted.revision !== next.command.revision || accepted.route !== route) throw new Error('History control not accepted');
      if (action === 'renew') {
        if (next.state === 'paused') needsRotation = true;
        else { const timeout = setTimeout(fail, 15000); try { await negotiate(next, Date.now() + 15000); } finally { clearTimeout(timeout); } }
      }
    } catch { fail(); } finally { busy = false; }
  };
  input.signal.addEventListener('abort', close, { once: true }); startupTimer = setTimeout(fail, 15000);
  try {
    if (input.signal.aborted || !sameServer()) throw new Error('Cancelled');
    const result = await input.api.openHistoricalRecording(input.session, request, signal);
    if (!result.ok) throw new Error('History source unavailable');
    const opened = readMobileHistoricalAccess(result.data, request);
    if (closed || signal.aborted) { release(opened); throw new Error('Cancelled'); }
    current = opened; adopt(opened);
    if (opened.command.action !== 'open') throw new Error('History open assertion unavailable');
    const deadline = Date.now() + 15000; let ready = false;
    for (const candidate of ['direct', 'turn'] as const) {
      route = candidate;
      try {
        await negotiate(opened, Math.min(deadline, Date.now() + (route === 'direct' ? 4000 : 7000))); ready = true; break;
      } catch (error) {
        rotating = false;
        if (closed || signal.aborted || candidate === 'turn' || Date.now() >= deadline) throw error;
      }
    }
    if (!ready) throw new Error('History unavailable'); clearTimeout(startupTimer);
    const renew = async () => { await control('renew'); if (!closed) renewTimer = setTimeout(() => { void renew(); }, 10000); };
    renewTimer = setTimeout(() => { void renew(); }, 10000);
    const poll = async () => {
      if (!current || closed || !sameServer()) return;
      if (!busy) try {
        const revision = current.revision; const result = await input.api.getHistoricalRecordingSession(input.session, current.sessionId, signal);
        if (!result.ok) throw new Error('History session unavailable');
        const { access: _access, target: _target, ...raw } = result.data as Record<string, unknown>;
        const terminal = HistoricalSessionViewSchema.safeParse(raw);
        if (terminal.success && terminal.data.state === 'closed' && terminal.data.reason === 'end_of_range'
          && terminal.data.sessionId === current.sessionId && terminal.data.revision >= current.revision && terminal.data.cameraResourceId === request.cameraResourceId
          && terminal.data.sourceId === request.sourceId && terminal.data.sourceVersion === request.sourceVersion && terminal.data.from === request.from && terminal.data.to === request.to) {
          const { command: _command, ...publicView } = terminal.data; input.onView(publicView); close(); input.onEnded?.(); return;
        }
        const next = readMobileHistoricalAccess(result.data, request);
        if (current.revision === revision) { if (['closed', 'closing'].includes(next.state)) throw new Error('History closed'); adopt(next); if (needsRotation && next.state === 'ready') void control('renew'); }
      } catch { fail(); }
      if (!closed) pollTimer = setTimeout(() => { void poll(); }, 2000);
    };
    pollTimer = setTimeout(() => { void poll(); }, 2000);
    return { close, control };
  } catch (error) { close(); throw error; }
}
