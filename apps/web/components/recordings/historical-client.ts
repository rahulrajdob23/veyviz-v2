import { z } from 'zod';
import {
  HistoricalSessionViewSchema, HistoricalControlGrantSchema, HistoricalSourceDiscoveryReplySchema,
  type HistoricalOpenRequest, type HistoricalSessionView, type HistoricalControlGrant,
  HistoricalFrameClockSchema, historicalFrameClockEngineRecognized,
} from '@veyviz/contracts/dist/recording-historical-session';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { presentConnectorFrame } from '@/lib/live/connector-peer';
import { observeHistoricalFrameClock } from './historical-frame-clock';

export type HistoricalSource = z.infer<typeof HistoricalSourceDiscoveryReplySchema>['sources'][number];
type AccessView = HistoricalSessionView & { command: HistoricalControlGrant; access: { ticket: string; expiresAt: number } };
export async function historicalJson(scope: string, path: string, signal: AbortSignal, body?: unknown) {
  const response = await authenticatedFetch(scope, `/web-api/recordings/historical${path}`, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal,
    ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error('Recorder history is unavailable');
  return (await response.json()).data as unknown;
}
export function parseHistoricalAccess(payload: unknown, expected: HistoricalOpenRequest): AccessView {
  const raw = z.object({ access: z.object({ ticket: z.string().min(1).max(16384), expiresAt: z.string() }), target: z.unknown().optional() }).passthrough().parse(payload);
  const { access, target: _target, ...viewRaw } = raw;
  const view = HistoricalSessionViewSchema.parse(viewRaw);
  const command = HistoricalControlGrantSchema.parse(view.command);
  const expiresAt = Date.parse(access.expiresAt);
  if (view.cameraResourceId !== expected.cameraResourceId || view.sourceId !== expected.sourceId || view.sourceVersion !== expected.sourceVersion || view.from !== expected.from || view.to !== expected.to
    || command.sessionId !== view.sessionId || command.revision > view.revision || command.binding.cameraResourceId !== expected.cameraResourceId || command.binding.sourceId !== expected.sourceId || command.binding.sourceVersion !== expected.sourceVersion
    || command.from !== expected.from || command.to !== expected.to || expiresAt !== command.expiresAt || expiresAt <= Date.now() || view.leaseExpiresAt > command.leaseExpiresAt
    || (view.sourceUtcMs !== undefined && (view.sourceUtcMs < expected.from || view.sourceUtcMs > expected.to))) throw new Error('Recorder history binding changed');
  return { ...view, command, access: { ticket: access.ticket, expiresAt } };
}
export function browserHistoricalCodecs(): HistoricalOpenRequest['acceptedCodecs'] {
  if (typeof RTCRtpReceiver === 'undefined' || !RTCRtpReceiver.getCapabilities) return [];
  const names = new Set(RTCRtpReceiver.getCapabilities('video')?.codecs.map(codec => codec.mimeType.toLowerCase().replace('video/', '')));
  return (['h264', 'h265', 'vp8', 'vp9', 'av1'] as const).filter(codec => names.has(codec));
}

/** A historical lease has its own peer and cannot enter the Live or file playback paths. */
export async function openHistoricalPeer(input: {
  scope: string; request: HistoricalOpenRequest; signal: AbortSignal; video: HTMLVideoElement;
  onView: (view: HistoricalSessionView) => void; onReady: () => void; onFailure: () => void; onEnded?: () => void; onBuffering?: () => void;
  onFrameUtc?: (at: number | null) => void;
}) {
  let current: AccessView | null = null;
  let peer: RTCPeerConnection | null = null;
  let closed = false;
  let busy = false;
  let rotating = false;
  let needsRotation = false;
  let route: 'direct' | 'turn' = 'direct';
  let frameGeneration = 0;
  let stopFrames: (() => void) | undefined;
  let lastPlayEpoch: string | undefined;
  let requiresNewEpoch = false;
  type FrameBinding = { stream: MediaStream; receiver: RTCRtpReceiver; track: MediaStreamTrack; valid: boolean };
  let activeFrameBinding: FrameBinding | undefined;
  let hardTimer: ReturnType<typeof setTimeout> | undefined;
  let renewTimer: ReturnType<typeof setTimeout> | undefined;
  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let startupTimer: ReturnType<typeof setTimeout> | undefined;
  let relayTimer: ReturnType<typeof setTimeout> | undefined;
  const owned = new AbortController();
  const signal = owned.signal;
  const clearFrameClock = () => { frameGeneration += 1; stopFrames?.(); stopFrames = undefined; input.onFrameUtc?.(null); };
  const commandKey = (view: AccessView) => `${view.command.commandId}:${view.command.revision}`;
  const installFrameClock = (raw: unknown, view: AccessView, boundPeer: RTCPeerConnection, binding: FrameBinding | undefined) => {
    clearFrameClock();
    const map = HistoricalFrameClockSchema.safeParse(raw);
    if (!map.success || !historicalFrameClockEngineRecognized(map.data) || !binding?.valid || map.data.route !== route || map.data.captureUtcAnchorMs < input.request.from || map.data.captureToUtcMs > input.request.to ||
        requiresNewEpoch && map.data.epochId === lastPlayEpoch || current && commandKey(current) !== commandKey(view)) return;
    lastPlayEpoch = map.data.epochId; requiresNewEpoch = false;
    const generation = frameGeneration, boundRoute = route;
    stopFrames = observeHistoricalFrameClock({ video: input.video, peer: boundPeer, ...binding, frameClock: map.data,
      window: { from: input.request.from, to: input.request.to }, signal,
      isCurrent: () => !closed && generation === frameGeneration && peer === boundPeer && binding.valid && route === boundRoute && Boolean(current &&
        commandKey(current) === commandKey(view) && !['closed', 'closing'].includes(current.state) &&
        Date.now() < Math.min(current.leaseExpiresAt, current.command.leaseExpiresAt, current.command.expiresAt, current.access.expiresAt)),
      onUtc: at => input.onFrameUtc?.(at),
      onIdentityLost: () => { binding.valid = false; },
    });
  };
  const release = (view: AccessView) => {
    const cleanup = new AbortController(); const timeout = setTimeout(() => cleanup.abort(), 3000);
    void historicalJson(input.scope, `/sessions/${encodeURIComponent(view.sessionId)}/close`, cleanup.signal, {})
      .then(async payload => {
        const parsed = z.object({ command: HistoricalControlGrantSchema, access: z.object({ ticket: z.string(), expiresAt: z.string() }) }).passthrough().safeParse(payload);
        if (!parsed.success) return;
        const { command, access } = parsed.data;
        if (command.action !== 'close' || command.sessionId !== view.sessionId || command.binding.cameraResourceId !== input.request.cameraResourceId || command.binding.sourceId !== input.request.sourceId || command.binding.sourceVersion !== input.request.sourceVersion || Date.parse(access.expiresAt) !== command.expiresAt) return;
        await authenticatedFetch(input.scope, '/web-api/recordings/historical-transport/session', {
          method: 'POST', cache: 'no-store', signal: cleanup.signal, headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command, access: { ticket: access.ticket, expiresAt: command.expiresAt }, route }),
        });
      })
      .catch(() => undefined).finally(() => clearTimeout(timeout));
  };
  const bridge = async (operation: 'ice' | 'offer' | 'session', view: AccessView, sdp?: string) => {
    const response = await authenticatedFetch(input.scope, `/web-api/recordings/historical-transport/${operation}`, {
      method: 'POST', cache: 'no-store', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: view.command, access: view.access, route, ...(sdp ? { sdp } : {}) }),
    });
    if (!response.ok) throw new Error('Historical transport unavailable');
    return await response.json() as Record<string, unknown>;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    clearFrameClock();
    clearTimeout(hardTimer); clearTimeout(renewTimer); clearTimeout(pollTimer); clearTimeout(startupTimer); clearTimeout(relayTimer);
    owned.abort(); peer?.close();
    const stream = input.video.srcObject;
    if (stream instanceof MediaStream) stream.getTracks().forEach(track => track.stop());
    input.video.pause(); input.video.srcObject = null;
    input.signal.removeEventListener('abort', close);
    if (current) release(current);
  };
  const fail = () => { close(); input.onFailure(); };
  const adopt = (view: AccessView) => {
    if (closed || signal.aborted) throw new Error('Cancelled');
    if (current && (view.sessionId !== current.sessionId || view.revision < current.revision)) throw new Error('Historical revision changed');
    if (current && commandKey(current) !== commandKey(view)) clearFrameClock();
    current = view;
    const { command: _command, access: _access, ...publicView } = view; input.onView(publicView);
    clearTimeout(hardTimer);
    hardTimer = setTimeout(fail, Math.max(0, Math.min(view.leaseExpiresAt, view.command.leaseExpiresAt, view.access.expiresAt) - Date.now()));
  };
  const negotiate = async (view: AccessView, deadline: number) => {
    clearFrameClock(); rotating = true; input.onBuffering?.();
    const raw = await bridge('ice', view);
    const iceServers = z.array(z.object({ urls: z.union([z.string(), z.array(z.string())]), username: z.string().optional(), credential: z.string().optional() }).strict()).max(8).parse(raw.iceServers);
    if (typeof raw.expiresAt !== 'number' || raw.expiresAt <= Date.now() || raw.expiresAt > Math.min(view.command.expiresAt, view.leaseExpiresAt)
      || iceServers.some(server => [server.urls].flat().some(url => !/^(stun|turn|turns):/i.test(url))) || (route === 'turn' && !iceServers.some(server => [server.urls].flat().some(url => /^turns?:/i.test(url))))) throw new Error('Historical ICE unavailable');
    const candidate = new RTCPeerConnection({ iceServers, iceTransportPolicy: route === 'turn' ? 'relay' : 'all' });
    const abort = () => candidate.close(); signal.addEventListener('abort', abort, { once: true });
    let stream: MediaStream | null = null; let accepted = false; let frameBinding: FrameBinding | undefined;
    candidate.ontrack = event => {
      const incoming = event.streams[0] ?? null;
      if (frameBinding) {
        if (event.track !== frameBinding.track || event.receiver !== frameBinding.receiver || incoming !== frameBinding.stream) { frameBinding.valid = false; clearFrameClock(); }
        return;
      }
      stream = incoming;
      if (incoming && event.track?.kind === 'video' && event.receiver?.track === event.track) frameBinding = { stream: incoming, track: event.track, receiver: event.receiver, valid: true };
      else if (accepted) clearFrameClock();
    };
    candidate.onnegotiationneeded = () => { if (accepted && peer === candidate) { if (frameBinding) frameBinding.valid = false; clearFrameClock(); } };
    candidate.onconnectionstatechange = () => { if (!rotating && peer === candidate && candidate.connectionState === 'failed') fail(); };
    try {
      candidate.addTransceiver('video', { direction: 'recvonly' });
      const offer = await candidate.createOffer(); await candidate.setLocalDescription(offer);
      const gathering = Math.min(deadline, performance.now() + 1500);
      while (!closed && candidate.iceGatheringState !== 'complete' && performance.now() < gathering) await new Promise(resolve => setTimeout(resolve, 25));
      if (closed) throw new Error('Cancelled');
      const rawAnswer = await bridge('offer', view, candidate.localDescription?.sdp);
      const answer = z.object({ answer: z.object({ type: z.literal('answer'), sdp: z.string().min(1) }).passthrough(), route: z.enum(['direct', 'turn']) }).passthrough().parse(rawAnswer);
      if (answer.route !== route) throw new Error('Historical route mismatch');
      await candidate.setRemoteDescription(answer.answer);
      while (!closed && !stream && candidate.connectionState !== 'failed' && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
      if (closed || !stream) throw new Error('Historical frames unavailable');
      const oldPeer = peer; const oldStream = input.video.srcObject;
      await presentConnectorFrame(input.video, stream, signal, deadline);
      if (closed) throw new Error('Cancelled');
      peer = candidate; accepted = true; oldPeer?.close();
      activeFrameBinding = frameBinding;
      installFrameClock(rawAnswer.frameClock, view, candidate, frameBinding);
      if (oldStream instanceof MediaStream && oldStream !== stream) oldStream.getTracks().forEach(track => track.stop());
      clearTimeout(relayTimer);
      if (route === 'turn') relayTimer = setTimeout(() => {
        if (current?.state !== 'paused') { fail(); return; }
        clearFrameClock(); peer?.close(); peer = null; activeFrameBinding = undefined; needsRotation = true; input.onBuffering?.();
        const oldStream = input.video.srcObject; if (oldStream instanceof MediaStream) oldStream.getTracks().forEach(track => track.stop());
        input.video.pause(); input.video.srcObject = null;
      }, Math.max(0, raw.expiresAt - Date.now()));
      needsRotation = false; rotating = false; input.onReady();
    } finally { signal.removeEventListener('abort', abort); if (!accepted) candidate.close(); }
  };
  const control = async (action: 'renew' | 'pause' | 'resume' | 'seek' | 'rate', value?: number) => {
    if (!current || closed || busy) return;
    // A source ACK or a requested time can never relabel a buffered frame from the previous PLAY.
    clearFrameClock();
    if (action === 'seek' || action === 'resume') requiresNewEpoch = true;
    busy = true;
    try {
      const next = parseHistoricalAccess(await historicalJson(input.scope, '/control', signal, {
        action, sessionId: current.sessionId, expectedRevision: current.revision,
        ...(action === 'seek' ? { targetUtcMs: value } : action === 'rate' ? { rate: value } : {}),
      }), input.request);
      if (next.command.action !== action) throw new Error('Historical action mismatch');
      adopt(next);
      const result = await bridge('session', next);
      if (result.accepted !== true || result.sessionId !== next.sessionId || result.commandId !== next.command.commandId || result.revision !== next.command.revision || result.route !== route) throw new Error('Historical control was not accepted');
      if (action === 'renew') {
        if (next.state === 'paused') needsRotation = true;
        else {
          const timeout = setTimeout(fail, 15000);
          try { await negotiate(next, performance.now() + 15000); } finally { clearTimeout(timeout); }
        }
      } else if (peer) installFrameClock(result.frameClock, next, peer, activeFrameBinding);
    } catch { fail(); }
    finally { busy = false; }
  };
  input.signal.addEventListener('abort', close, { once: true });
  startupTimer = setTimeout(fail, 15000);
  try {
    if (input.signal.aborted) throw new Error('Cancelled');
    const opened = parseHistoricalAccess(await historicalJson(input.scope, '/sessions', signal, input.request), input.request);
    // A late successful open must still be closed even when selection was replaced.
    if (closed || signal.aborted) { release(opened); throw new Error('Cancelled'); }
    current = opened;
    if (opened.command.action !== 'open') throw new Error('Historical open assertion unavailable');
    adopt(opened);
    const deadline = performance.now() + 15000;
    let displayed = false;
    for (const candidate of ['direct', 'turn'] as const) {
      route = candidate;
      try {
        await negotiate(opened, Math.min(deadline, performance.now() + (route === 'direct' ? 4000 : 7000)));
        displayed = true; break;
      } catch (error) {
        rotating = false;
        if (closed || signal.aborted || candidate === 'turn' || performance.now() >= deadline) throw error;
      }
    }
    if (!displayed) throw new Error('Historical frame unavailable');
    clearTimeout(startupTimer);
    const renew = async () => { await control('renew'); if (!closed) renewTimer = setTimeout(() => void renew(), 10000); };
    renewTimer = setTimeout(() => void renew(), 10000);
    const poll = async () => {
      if (!current || closed) return;
      if (!busy) try {
        const revision = current.revision;
        const payload = await historicalJson(input.scope, `/sessions/${encodeURIComponent(current.sessionId)}`, signal);
        const { access: _access, target: _target, ...raw } = payload as Record<string, unknown>;
        const terminal = HistoricalSessionViewSchema.safeParse(raw);
        if (terminal.success && terminal.data.state === 'closed' && terminal.data.reason === 'end_of_range'
          && terminal.data.sessionId === current.sessionId && terminal.data.revision >= current.revision && terminal.data.cameraResourceId === input.request.cameraResourceId
          && terminal.data.sourceId === input.request.sourceId && terminal.data.sourceVersion === input.request.sourceVersion && terminal.data.from === input.request.from && terminal.data.to === input.request.to) {
          const { command: _command, ...publicView } = terminal.data; input.onView(publicView); close(); input.onEnded?.(); return;
        }
        const next = parseHistoricalAccess(payload, input.request);
        if (current.revision === revision) {
          if (['closed', 'closing'].includes(next.state)) throw new Error('Historical reader closed');
          adopt(next);
          if (needsRotation && next.state === 'ready') void control('renew');
        }
      } catch { fail(); }
      if (!closed) pollTimer = setTimeout(() => void poll(), 2000);
    };
    pollTimer = setTimeout(() => void poll(), 2000);
    return { close, control };
  } catch (error) { close(); throw error; }
}
