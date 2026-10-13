import {
  normalizeIceServers,
  type MobileIceServer,
  type NativeWhepPeerAdapter,
} from './mobileNativeMediaAdapter';

/**
 * Plays a camera from the box that already serves it, instead of paying for the
 * cloud relay.
 *
 * Two halves, both here because neither is useful alone:
 *
 *   1. ASK - `fetchLivePeer` asks the server which peer this camera can be played
 *      from. Every address, room and credential in the answer comes from the
 *      server. Nothing in this file names a tenant, a site, a box or an IP, so a
 *      customer enrolled tomorrow works with no change here.
 *   2. MEET - `openConnectorSession` gets the phone introduced to that box in a
 *      signalling room and negotiates one WebRTC session with it.
 *
 * EVERY failure in here is a REPORT, never an exception the caller has to catch:
 * the answer to "could not reach the connector" is "use the cloud", and a
 * watcher must never see so much as a flicker for a route decision they did not
 * make. So this module returns machine words for the route log and nothing that
 * belongs on screen.
 *
 * NOTHING HERE HAS EVER EXCHANGED A PACKET WITH A REAL CONNECTOR. No connector
 * in the field serves WebRTC yet, so every path below is proven only against the
 * signalling service's own message contract and its tests.
 */

export type ConnectorIntroduction = {
  available: true;
  room: string;
  signalingUrl: string;
  target?: { resourceId: string; agentId: string; cameraId: string };
};

export type MobileLivePeerInfo = {
  connector: ConnectorIntroduction | { available: false; reason: string };
  iceServers: MobileIceServer[];
};

export type LivePeerLookup = { ok: true; peer: MobileLivePeerInfo } | { ok: false; reason: string };

/**
 * How long the whole direct attempt may take before the cloud path starts.
 *
 * Five seconds, chosen against the two clocks that already exist rather than
 * picked round: the cloud path allows itself 15 s from nothing to first frame
 * and 8 s of that to gather candidates, and the direct attempt gathers against
 * the SAME relay servers the cloud path would use. So a network too slow to
 * gather here is too slow to play either way, and five seconds still leaves the
 * cloud path its full budget on a phone whose owner is watching a black tile.
 *
 * Longer buys a route we could have taken; shorter is a black tile for no
 * reason. Do not raise it without measuring on a real handset across two home
 * routers, which has never been done.
 */
export const CONNECTOR_ATTEMPT_TIMEOUT_MS = 5_000;

/**
 * How long a camera stays on the cloud after its connector attempt failed.
 *
 * Without this every play of a camera whose box is unreachable pays the full
 * attempt timeout first, which an operator reads as "this camera is slow" - the
 * exact stall `selectLivePath` refuses to walk back into.
 *
 * ponytail: process-local map, forgotten when the app restarts. A phone that is
 * relaunched retries immediately, which costs one stalled play and is cheaper
 * than persisting it. Upgrade path is the canonical local state store, if this
 * ever turns out to matter.
 */
export const CONNECTOR_RETRY_COOLDOWN_MS = 60_000;

/** Signalling refuses anything larger, silently, which would stall until timeout. */
const MAX_SIGNALING_MESSAGE_BYTES = 16 * 1024;

/** Signalling forgets a participant after 120 s of silence. */
const CONNECTOR_HEARTBEAT_MS = 30_000;

const connectorFailures = new Map<string, number>();

export function recordConnectorAttemptFailure(cameraId: string, nowMs = Date.now()) {
  const key = cameraId.trim();
  if (!key) return;
  connectorFailures.forEach((at, camera) => {
    if (at + CONNECTOR_RETRY_COOLDOWN_MS <= nowMs) connectorFailures.delete(camera);
  });
  connectorFailures.set(key, nowMs);
}

export function connectorAttemptRecentlyFailed(cameraId: string, nowMs = Date.now()) {
  const at = connectorFailures.get(cameraId.trim());
  return typeof at === 'number' && at + CONNECTOR_RETRY_COOLDOWN_MS > nowMs;
}

export async function fetchLivePeer(input: {
  baseUrl: string;
  accessToken: string;
  camera: { cameraId: string; agentId?: string; resourceId?: string };
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
}): Promise<LivePeerLookup> {
  const cameraId = input.camera.cameraId?.trim();
  if (!cameraId) return { ok: false, reason: 'camera_required' };

  let endpoint: string;
  try {
    const agentId = input.camera.agentId?.trim();
    const resourceId = input.camera.resourceId?.trim();
    const query = [
      `cameraId=${encodeURIComponent(cameraId)}`,
      ...(agentId ? [`agentId=${encodeURIComponent(agentId)}`] : []),
      ...(resourceId ? [`resourceId=${encodeURIComponent(resourceId)}`] : []),
    ].join('&');
    endpoint = new URL(
      `/api/mobile/v1/live/peer?${query}`,
      secureBaseUrl(input.baseUrl),
    ).toString();
  } catch {
    return { ok: false, reason: 'peer_endpoint_invalid' };
  }

  let response: Response;
  try {
    response = await input.fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${input.accessToken}`,
        'cache-control': 'no-store',
      },
      signal: input.signal,
    });
  } catch {
    return { ok: false, reason: 'peer_lookup_unreachable' };
  }

  if (!response.ok) {
    // 503 is OUR relay credentials being unconfigured, not "this camera has no
    // connector". Kept apart because they call for opposite work: one is a
    // deployment outage that also breaks the cloud path, the other is the normal
    // answer for a site with no box.
    return {
      ok: false,
      reason:
        response.status === 503
          ? 'relay_credentials_unconfigured'
          : `peer_lookup_status_${response.status}`,
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, reason: 'peer_unreadable' };
  }
  return { ok: true, peer: readPeer(payload) };
}

/**
 * Anything unexpected degrades to "no connector available".
 *
 * Never throws and never reports an introduction it is not sure of: a room or a
 * signalling address that is missing, empty, or not `wss:` produces the same
 * refusal as a server that said so outright, because acting on half an answer
 * ends in a stall rather than a fallback.
 */
function readPeer(payload: unknown): MobileLivePeerInfo {
  const body = asRecord(payload);
  const data = asRecord(body?.data) ?? body;
  const iceServers = normalizeIceServers(data?.iceServers);
  const connector = asRecord(data?.connector);
  const room = readShortString(connector?.room, 320);
  const signalingUrl = readSignalingUrl(connector?.signalingUrl);
  const resourceId = readShortString(data?.resourceId, 128);
  const agentId = readShortString(data?.agentId, 128);
  const cameraId = readShortString(data?.cameraId, 128);
  if (connector?.available === true && room && signalingUrl && resourceId && agentId && cameraId) {
    return {
      connector: { available: true, room, signalingUrl, target: { resourceId, agentId, cameraId } },
      iceServers,
    };
  }
  return {
    connector: {
      available: false,
      reason: readShortString(connector?.reason, 64) || 'connector_unavailable',
    },
    iceServers,
  };
}

export type ConnectorSocket = {
  onopen: ((event?: unknown) => void) | null;
  onmessage: ((event: { data?: unknown }) => void) | null;
  onerror: ((event?: unknown) => void) | null;
  onclose: ((event?: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
};

export type ConnectorSocketFactory = (url: string, protocols: string[]) => ConnectorSocket;

export type ConnectorSessionHandle = { close(): void };

export type ConnectorSessionResult =
  | { ok: true; handle: ConnectorSessionHandle }
  | { ok: false; reason: string };

/**
 * Gets this phone introduced to one camera's connector and negotiates a session.
 *
 * The peer connection is made by the CALLER and handed in, so the remote track,
 * the renderability evidence and the teardown all stay with the one runtime that
 * owns playback - this file only carries messages.
 *
 * Candidates travel inside the offer rather than trickling out one at a time.
 * The peer adapter shared with the cloud path has no outbound candidate channel,
 * and a fully gathered offer is what every WebRTC implementation accepts; the
 * connector's own candidates ARE accepted late, so a peer that trickles still
 * connects.
 */
export async function openConnectorSession(input: {
  baseUrl: string;
  accessToken: string;
  connector: ConnectorIntroduction;
  cameraId: string;
  peer: NativeWhepPeerAdapter;
  fetchImpl: typeof fetch;
  createSocket: ConnectorSocketFactory;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ConnectorSessionResult> {
  // The caller owns the budget, so there is no floor beyond a positive number:
  // one that has already spent its time gets an immediate refusal and the cloud,
  // which is the right answer rather than a stall it did not ask for.
  const timeoutMs = Math.max(1, Math.min(input.timeoutMs ?? CONNECTOR_ATTEMPT_TIMEOUT_MS, 15_000));
  const ticket = await requestSignalingTicket(input);
  if (!ticket.ok) return ticket;

  let socket: ConnectorSocket;
  try {
    // The ticket rides as a websocket subprotocol, never in the query string:
    // signalling refuses a URL carrying a token outright, and a URL is the one
    // part of a request that gets written to every proxy log on the way.
    socket = input.createSocket(input.connector.signalingUrl, [`ticket.${ticket.value}`]);
  } catch {
    return { ok: false, reason: 'signaling_socket_unavailable' };
  }

  return new Promise<ConnectorSessionResult>((resolve) => {
    let settled = false;
    let offerSent = false;
    let targetId: string | undefined;
    let heartbeat: ReturnType<typeof setTimeout> | undefined;

    const stopHeartbeat = () => {
      if (heartbeat) clearTimeout(heartbeat);
      heartbeat = undefined;
    };
    const closeSocket = () => {
      stopHeartbeat();
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // A socket that cannot be closed is already gone.
      }
    };
    const deadline = setTimeout(() => fail('connector_timeout'), timeoutMs);

    function settle(result: ConnectorSessionResult) {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      resolve(result);
    }
    function fail(reason: string) {
      if (settled) return;
      closeSocket();
      settle({ ok: false, reason });
    }

    const sendJson = (message: unknown) => {
      const body = JSON.stringify(message);
      if (body.length > MAX_SIGNALING_MESSAGE_BYTES) return false;
      try {
        socket.send(body);
        return true;
      } catch {
        return false;
      }
    };

    const beat = () => {
      if (!sendJson({ type: 'heartbeat', payload: {} })) return;
      heartbeat = setTimeout(beat, CONNECTOR_HEARTBEAT_MS);
    };

    const offerTo = async (id: string) => {
      if (offerSent || settled) return;
      offerSent = true;
      targetId = id;
      try {
        const created = await input.peer.createOffer();
        const offerSdp = typeof created === 'string' ? created : created?.sdp;
        if (!offerSdp?.trim()) return fail('offer_unavailable');
        await input.peer.setLocalDescription({ type: 'offer', sdp: offerSdp });
        await input.peer.waitForIceGatheringComplete?.(Math.floor(timeoutMs / 2));
        if (settled) return;
        const gathered = input.peer.getLocalDescription?.()?.sdp || offerSdp;
        const sent = sendJson({
          type: 'signal',
          payload: {
            room: input.connector.room,
            targetId: id,
            data: { type: 'offer', sdp: gathered },
          },
        });
        if (!sent) fail('offer_undeliverable');
      } catch {
        fail('offer_failed');
      }
    };

    const applyAnswer = async (sdp: string) => {
      try {
        await input.peer.setRemoteDescription({ type: 'answer', sdp });
      } catch {
        return fail('answer_rejected');
      }
      if (settled) return;
      // The socket stays open on purpose: the connector may still be sending
      // candidates, and signalling forgets a participant that goes quiet.
      beat();
      settle({ ok: true, handle: { close: closeSocket } });
    };

    socket.onopen = () => {
      const sent = sendJson({
        type: 'join',
        payload: {
          room: input.connector.room,
          role: 'viewer',
          peerType: 'connector',
          // Both fields are load-bearing. Signalling authorises a connector
          // introduction on the room name AND on `peerType`, and refuses a join
          // whose room and cameraId disagree, so sending the camera the server
          // named is what makes the room the server named usable.
          cameraId: input.connector.target?.resourceId,
        },
      });
      if (!sent) fail('join_undeliverable');
    };

    socket.onmessage = (event) => {
      const message = asRecord(parseJson(event?.data));
      if (!message) return;
      const payload = asRecord(message.payload) ?? {};
      switch (message.type) {
        case 'joined': {
          const participants = Array.isArray(payload.participants) ? payload.participants : [];
          const agent = participants.map(asRecord).find(isAgentParticipant);
          if (agent) void offerTo(String(agent.id).trim());
          return;
        }
        case 'participant-joined': {
          const participant = asRecord(payload.participant);
          if (isAgentParticipant(participant)) void offerTo(String(participant.id).trim());
          return;
        }
        case 'signal': {
          if (!targetId || payload.from !== targetId) return;
          const data = asRecord(payload.data);
          if (data?.type === 'answer' && typeof data.sdp === 'string' && data.sdp.trim()) {
            void applyAnswer(data.sdp);
          } else if (data?.type === 'candidate' && data.candidate) {
            // A candidate that cannot be added is not fatal: the ones already in
            // the answer may still complete the connection, and if they do not,
            // the caller's own timeout ends the attempt.
            void Promise.resolve(input.peer.addIceCandidate?.(data.candidate)).catch(
              () => undefined,
            );
          }
          return;
        }
        case 'error':
          // A machine word from signalling, for the route log only. It says why
          // WE were refused and is never shown to whoever is watching.
          fail(`signaling_refused_${readShortString(payload.reason, 40) || 'unknown'}`);
          return;
        default:
          return;
      }
    };

    socket.onerror = () => fail('signaling_socket_error');
    socket.onclose = () => fail('signaling_socket_closed');
  });
}

async function requestSignalingTicket(input: {
  connector: ConnectorIntroduction;
  baseUrl: string;
  accessToken: string;
  fetchImpl: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ ok: true; value: string } | { ok: false; reason: string }> {
  let endpoint: string;
  try {
    endpoint = new URL('/signaling/ws-ticket', secureBaseUrl(input.baseUrl)).toString();
  } catch {
    return { ok: false, reason: 'ticket_endpoint_invalid' };
  }
  try {
    const response = await input.fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${input.accessToken}`,
        'content-type': 'application/json',
        'cache-control': 'no-store',
      },
      body: JSON.stringify({ scope: 'signaling-events', target: input.connector.target }),
      signal: input.signal,
    });
    if (!response.ok) return { ok: false, reason: `ws_ticket_status_${response.status}` };
    const payload = asRecord(await response.json());
    const ticket = readShortString(payload?.ticket, 4096);
    // A subprotocol value cannot carry whitespace or a comma. A ticket that
    // could is refused here rather than turned into a websocket handshake that
    // fails for a reason nothing would name.
    return ticket && !/[\s,]/.test(ticket)
      ? { ok: true, value: ticket }
      : { ok: false, reason: 'ws_ticket_unreadable' };
  } catch {
    return { ok: false, reason: 'ws_ticket_unreachable' };
  }
}

function isAgentParticipant(
  value: Record<string, unknown> | undefined,
): value is Record<string, unknown> {
  return Boolean(value && value.role === 'agent' && readShortString(value.id, 160));
}

// Twin of `normalizedBaseUrl` in mobileWhepSessionRuntime.ts, kept separate
// rather than shared because that module imports this one and moving it would
// only relocate the same eight lines. Both must stay https-only: a bearer token
// is presented on every call built from it.
function secureBaseUrl(baseUrl: string) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:') throw new Error('secure base URL required');
  parsed.pathname = '/';
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function readSignalingUrl(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return undefined;
  try {
    const parsed = new URL(value.trim());
    // `wss:` only. A plaintext signalling address would carry the ticket that
    // authorises this introduction over an open network.
    return parsed.protocol === 'wss:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function readShortString(value: unknown, maxLength: number) {
  return typeof value === 'string' && value.trim() && value.length <= maxLength
    ? value.trim()
    : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseJson(value: unknown) {
  if (typeof value !== 'string' || value.length > MAX_SIGNALING_MESSAGE_BYTES) return undefined;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}
