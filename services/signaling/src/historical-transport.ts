import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { isDeepStrictEqual } from 'node:util';
import { Router } from 'express';
import type { VerifiedUser } from './keycloak-tenant-verifier.js';

export type HistoricalOperation = 'offer' | 'session' | 'ice';
export type HistoricalRoute = 'direct' | 'turn';
export type HistoricalBinding = Record<string, string> & {
  tenantId: string; connectorId: string; agentId: string; connectorBootId: string;
  cameraResourceId: string; cameraId: string; sourceId: string; sourceVersion: string;
  recorderId: string; channelId: string;
};
/** The complete document stays opaque: the existing signer and current owner are its schema authority. */
export type HistoricalCommand = Record<string, unknown> & {
  protocol: 'recording-historical-v1'; ticketKind: 'recording_historical'; principalType: 'user';
  subject: string; binding: HistoricalBinding; sessionId: string; commandId: string;
  revision: number; action: string; issuedAt: number; expiresAt: number; leaseExpiresAt: number;
  transportPolicy: 'direct_then_turn';
};
export type HistoricalTransportRequest = {
  command: HistoricalCommand; access: { ticket: string; expiresAt: number }; route: HistoricalRoute; sdp?: string;
};
export type HistoricalIceServer = { urls: string[]; username?: string; credential?: string };
export type HistoricalFrameClock = {
  protocol: 'rtp-capture-utc-v1'; epochId: string; clockRate: 90000;
  sourceRtpAnchor: number; outputRtpAnchor: number; captureUtcAnchorMs: number; captureToUtcMs: number; maxDeltaTicks: number;
  sourceBuildId: string; route: HistoricalRoute;
  engine: { name: 'mediamtx'; version: '1.18.1' | '1.18.2'; sha256: string; configSha256: string };
};
/** Untrusted MQTT candidate. Only the human-scoped owner's verification can authenticate it. */
export type HistoricalSourceResult = Record<string, unknown> & {
  sessionId: string; commandId: string; revision: number; binding: HistoricalBinding;
  state: string; readerClosed: boolean; reason: string; error: string;
  route: HistoricalRoute; tenantId: string; agentId: string; cameraId: string;
  sourceProof: string; sdp?: string; answerType?: 'answer';
  frameClock?: unknown;
};
export class HistoricalTransportError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
const refuse = (status: number, code: string): never => { throw new HistoricalTransportError(status, code); };
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return refuse(400, 'historical_request_invalid');
  return value as Record<string, unknown>;
};
const identifier = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/.test(value);
const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

/** Boundary validation only. The owner verifies the signed source, current build and engine configuration. */
function ownerApprovedFrameClock(value: unknown, command: HistoricalCommand, route: HistoricalRoute): HistoricalFrameClock {
  const map = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  const engine = map?.engine && typeof map.engine === 'object' && !Array.isArray(map.engine) ? map.engine as Record<string, unknown> : undefined;
  const keys = ['protocol', 'epochId', 'clockRate', 'sourceRtpAnchor', 'outputRtpAnchor', 'captureUtcAnchorMs', 'captureToUtcMs', 'maxDeltaTicks', 'sourceBuildId', 'route', 'engine'];
  if (!map || !engine || Object.keys(map).length !== keys.length || Object.keys(map).some(key => !keys.includes(key)) ||
      Object.keys(engine).length !== 4 || Object.keys(engine).some(key => !['name', 'version', 'sha256', 'configSha256'].includes(key)) ||
      map.protocol !== 'rtp-capture-utc-v1' || !uuid(map.epochId) || map.clockRate !== 90000 || map.route !== route ||
      ['sourceRtpAnchor', 'outputRtpAnchor'].some(key => !Number.isSafeInteger(map[key]) || Number(map[key]) < 0 || Number(map[key]) > 0xffffffff) ||
      ['captureUtcAnchorMs', 'captureToUtcMs', 'maxDeltaTicks'].some(key => !Number.isSafeInteger(map[key]) || Number(map[key]) < 0) ||
      ['captureUtcAnchorMs', 'captureToUtcMs'].some(key => Number(map[key]) > 8_640_000_000_000_000) ||
      Number(map.captureUtcAnchorMs) < Number(command.from) || Number(map.captureToUtcMs) > Number(command.to) ||
      Number(map.maxDeltaTicks) < 1 || Number(map.maxDeltaTicks) > 324000000 || Number(map.maxDeltaTicks) !== (Number(map.captureToUtcMs) - Number(map.captureUtcAnchorMs)) * 90 ||
      typeof map.sourceBuildId !== 'string' || !/^historical-[a-f0-9]{64}$/.test(map.sourceBuildId) || engine.name !== 'mediamtx' ||
      !['1.18.1', '1.18.2'].includes(String(engine.version)) || ['sha256', 'configSha256'].some(key => typeof engine[key] !== 'string' || !/^[a-f0-9]{64}$/.test(String(engine[key]))))
    return refuse(503, 'historical_authority_invalid');
  return map as unknown as HistoricalFrameClock;
}

export function historicalSourceResultCandidate(value: unknown): HistoricalSourceResult | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const allowed = ['sessionId', 'commandId', 'revision', 'binding', 'state', 'readerClosed', 'reason', 'sourceUtcMs', 'mediaPositionMs', 'error', 'route', 'tenantId', 'agentId', 'cameraId', 'sdp', 'answerType', 'sourceProof', 'frameClock'];
  if (Object.keys(candidate).some(key => !allowed.includes(key)) || !uuid(candidate.sessionId) || !uuid(candidate.commandId) || !Number.isSafeInteger(candidate.revision) || Number(candidate.revision) < 1 ||
      !candidate.binding || typeof candidate.binding !== 'object' || Array.isArray(candidate.binding) ||
      !identifier(candidate.tenantId) || !identifier(candidate.agentId) || !identifier(candidate.cameraId) || !['direct', 'turn'].includes(String(candidate.route)) ||
      typeof candidate.state !== 'string' || !candidate.state || candidate.state.length > 64 || typeof candidate.readerClosed !== 'boolean' ||
      typeof candidate.reason !== 'string' || !candidate.reason || candidate.reason.length > 128 || typeof candidate.error !== 'string' || candidate.error.length > 256 ||
      typeof candidate.sourceProof !== 'string' || candidate.sourceProof.length > 32768 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(candidate.sourceProof) ||
      ['sourceUtcMs', 'mediaPositionMs'].some(key => candidate[key] !== undefined && (!Number.isSafeInteger(candidate[key]) || Number(candidate[key]) < 0)) ||
      (candidate.sdp === undefined ? candidate.answerType !== undefined : typeof candidate.sdp !== 'string' || !candidate.sdp.startsWith('v=') || Buffer.byteLength(candidate.sdp) > 65536 || candidate.answerType !== 'answer')) return undefined;
  return candidate as HistoricalSourceResult;
}

export function parseHistoricalTransportRequest(operation: HistoricalOperation, input: unknown): HistoricalTransportRequest {
  const body = object(input), access = object(body.access), command = object(body.command), binding = object(command.binding);
  if (Object.keys(body).some(key => !['command', 'access', 'route', 'sdp'].includes(key)) ||
      Object.keys(access).some(key => !['ticket', 'expiresAt'].includes(key)) ||
      typeof access.ticket !== 'string' || !access.ticket || access.ticket.length > 16384 ||
      !Number.isSafeInteger(access.expiresAt) || !['direct', 'turn'].includes(String(body.route))) return refuse(400, 'historical_request_invalid');
  const bindingKeys = ['tenantId', 'connectorId', 'agentId', 'connectorBootId', 'cameraResourceId', 'cameraId', 'sourceId', 'sourceVersion', 'recorderId', 'channelId'];
  if (Object.keys(binding).length !== bindingKeys.length || bindingKeys.some(key => key === 'connectorBootId' ? !uuid(binding[key]) : !identifier(binding[key])) ||
      command.protocol !== 'recording-historical-v1' || command.ticketKind !== 'recording_historical' || command.principalType !== 'user' ||
      command.transportPolicy !== 'direct_then_turn' || !uuid(command.sessionId) || !uuid(command.commandId) ||
      !Number.isSafeInteger(command.revision) || Number(command.revision) < 1 ||
      typeof command.subject !== 'string' || !command.subject || command.subject.length > 512 || /[\r\n\0]/.test(command.subject) ||
      !['open', 'renew', 'pause', 'resume', 'seek', 'rate', 'close'].includes(String(command.action)) ||
      ['issuedAt', 'expiresAt', 'leaseExpiresAt', 'from', 'to'].some(key => !Number.isSafeInteger(command[key])) ||
      Number(command.to) <= Number(command.from) || Number(command.from) < 0 ||
      Number(command.expiresAt) <= Number(command.issuedAt) || Number(command.expiresAt) - Number(command.issuedAt) > 30_000 ||
      access.expiresAt !== command.expiresAt) return refuse(400, 'historical_request_invalid');
  if (operation === 'offer' ? !['open', 'renew'].includes(String(command.action)) || typeof body.sdp !== 'string' || !body.sdp.startsWith('v=') || Buffer.byteLength(body.sdp) > 65536 : body.sdp !== undefined)
    return refuse(400, 'historical_operation_invalid');
  if (operation === 'ice' && command.action === 'close') return refuse(400, 'historical_operation_invalid');
  if (operation === 'session' && command.action === 'open') return refuse(400, 'historical_operation_invalid');
  return body as unknown as HistoricalTransportRequest;
}

export class HistoricalTransportAuthority {
  private readonly base?: string;
  private readonly key?: JWTVerifyGetKey;
  private readonly fetchImpl: typeof fetch;
  private readonly issuer: string;
  constructor(options: { baseUrl?: string; issuer?: string; key?: JWTVerifyGetKey; fetch?: typeof fetch } = {}) {
    try {
      const base = new URL(options.baseUrl ?? process.env.API_GATEWAY_BASE ?? 'http://api-gateway-core:3001');
      if (['http:', 'https:'].includes(base.protocol) && !base.username && !base.password && !base.search && !base.hash && ['', '/'].includes(base.pathname)) this.base = base.origin;
    } catch { /* An unavailable historical authority must not prevent Live from starting. */ }
    this.issuer = options.issuer || process.env.RTSP_PUBLISH_JWT_ISSUER?.trim() || 'veyviz-hub';
    this.fetchImpl = options.fetch ?? fetch;
    this.key = options.key ?? (this.base ? createRemoteJWKSet(new URL('/api/internal/rtsp-auth/jwks.json', this.base), { timeoutDuration: 2000 }) : undefined);
  }
  async authorize(bearer: string, user: VerifiedUser, request: HistoricalTransportRequest, signal?: AbortSignal) {
    if (!this.base || !this.key) return refuse(503, 'historical_authority_unavailable');
    const { command, access } = request, now = Date.now();
    if (access.expiresAt !== command.expiresAt || command.subject !== user.sub || command.binding.tenantId !== user.tenantId || command.issuedAt > now ||
        command.expiresAt <= now || command.issuedAt % 1000 || command.expiresAt % 1000 ||
        command.action !== 'close' && command.leaseExpiresAt <= now) return refuse(403, 'historical_grant_denied');
    try {
      const { payload, protectedHeader } = await jwtVerify(access.ticket, this.key, {
        algorithms: ['RS256'], issuer: this.issuer, audience: `veyviz-recording-historical:${user.tenantId}:${command.binding.connectorId}`,
      });
      const { iss: _iss, sub, aud, jti, iat, exp, ...signedCommand } = payload;
      if (protectedHeader.typ !== 'JWT' || Object.keys(protectedHeader).some(key => !['alg', 'kid', 'typ'].includes(key)) ||
          aud !== `veyviz-recording-historical:${user.tenantId}:${command.binding.connectorId}` || sub !== user.sub || jti !== command.commandId ||
          iat !== command.issuedAt / 1000 || exp !== command.expiresAt / 1000 || !isDeepStrictEqual(signedCommand, command)) throw new Error();
    } catch { return refuse(403, 'historical_grant_denied'); }
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}/api/recordings/historical/sessions/${command.sessionId}`, {
        method: 'GET', headers: { authorization: `Bearer ${bearer}`, accept: 'application/json' },
        cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
      });
    } catch { return refuse(503, 'historical_authority_unavailable'); }
    if (!response.ok) return refuse(response.status === 401 || response.status === 403 || response.status === 404 ? 403 : 503, 'historical_authority_denied');
    let owner: Record<string, unknown>;
    try { owner = object(object(await response.json()).data); }
    catch { return refuse(503, 'historical_authority_invalid'); }
    // This owner read resolves current recording.files.read, enrolled certificate, source version and canonical camera.
    if (!isDeepStrictEqual(owner.command, command) || owner.sessionId !== command.sessionId || owner.cameraResourceId !== command.binding.cameraResourceId ||
        owner.sourceId !== command.binding.sourceId || owner.sourceVersion !== command.binding.sourceVersion ||
        owner.from !== command.from || owner.to !== command.to || owner.leaseExpiresAt !== command.leaseExpiresAt ||
        !['opening', 'ready', 'paused', ...(command.action === 'close' ? ['closing'] : [])].includes(String(owner.state))) return refuse(403, 'historical_command_superseded');
    if (Date.now() >= command.expiresAt || command.action !== 'close' && Date.now() >= command.leaseExpiresAt) return refuse(403, 'historical_grant_expired');
  }

  async verifyTransportResult(bearer: string, user: VerifiedUser, operation: 'offer' | 'session', request: HistoricalTransportRequest, candidate: HistoricalSourceResult, signal?: AbortSignal) {
    if (!this.base || !this.key) return refuse(503, 'historical_authority_unavailable');
    const command = request.command;
    if (command.subject !== user.sub || command.binding.tenantId !== user.tenantId || Date.now() >= command.expiresAt || command.action !== 'close' && Date.now() >= command.leaseExpiresAt) return refuse(403, 'historical_grant_expired');
    const body = JSON.stringify({ operation, command, route: request.route, ...(operation === 'offer' ? { offerSdp: request.sdp } : {}), result: candidate });
    if (Buffer.byteLength(body) > 262144) return refuse(400, 'historical_result_invalid');
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}/api/recordings/historical/sessions/${command.sessionId}/transport-result`, {
        method: 'POST', headers: { authorization: `Bearer ${bearer}`, accept: 'application/json', 'content-type': 'application/json' }, body,
        cache: 'no-store', redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3000)]) : AbortSignal.timeout(3000),
      });
    } catch { return refuse(503, 'historical_authority_unavailable'); }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* No private owner body is exposed. */ }
      return refuse([401, 403, 404, 409].includes(response.status) ? 403 : 503, 'historical_source_proof_denied');
    }
    let receipt: Record<string, unknown>;
    const reader = response.body?.getReader();
    if (!reader) return refuse(503, 'historical_authority_invalid');
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > 8192) { await reader.cancel(); return refuse(503, 'historical_authority_invalid'); }
        chunks.push(Buffer.from(next.value));
      }
      receipt = object(object(JSON.parse(Buffer.concat(chunks).toString('utf8'))).data);
    } catch { return refuse(503, 'historical_authority_invalid'); }
    finally { reader.releaseLock(); }
    const keys = ['accepted', 'sessionId', 'commandId', 'revision', 'route', 'operation', 'frameClock'];
    if (Object.keys(receipt).some(key => !keys.includes(key)) || receipt.accepted !== true || receipt.sessionId !== command.sessionId || receipt.commandId !== command.commandId ||
        receipt.revision !== command.revision || receipt.route !== request.route || receipt.operation !== operation) return refuse(403, 'historical_source_proof_denied');
    let frameClock: HistoricalFrameClock | undefined;
    if (receipt.frameClock !== undefined) {
      if (command.action === 'close' || candidate.readerClosed || candidate.error || candidate.reason !== 'none') return refuse(403, 'historical_source_proof_denied');
      frameClock = ownerApprovedFrameClock(receipt.frameClock, command, request.route);
    }
    if (Date.now() >= command.expiresAt || command.action !== 'close' && Date.now() >= command.leaseExpiresAt) return refuse(403, 'historical_grant_expired');
    return frameClock;
  }
}

export class HistoricalTransportBridge {
  constructor(private readonly ports: {
    verifyBearer: (bearer: string) => Promise<VerifiedUser>;
    authority: Pick<HistoricalTransportAuthority, 'authorize' | 'verifyTransportResult'>;
    dispatch: (operation: 'offer' | 'session', request: HistoricalTransportRequest, signal?: AbortSignal) => Promise<Record<string, unknown>>;
    ice: (request: HistoricalTransportRequest) => HistoricalIceServer[];
  }) {}
  async handle(operation: HistoricalOperation, body: unknown, bearer: string, signal?: AbortSignal) {
    const request = parseHistoricalTransportRequest(operation, body);
    let user: VerifiedUser;
    try { user = await this.ports.verifyBearer(bearer); }
    catch (error) { return refuse(error instanceof Error && error.message === 'tenant_suspended' ? 403 : 401, 'historical_authentication_required'); }
    await this.ports.authority.authorize(bearer, user, request, signal);
    if (operation === 'ice') {
      const expiresAt = Math.min(request.command.expiresAt, request.command.leaseExpiresAt);
      return { iceServers: this.ports.ice(request), route: request.route, expiresAt: request.route === 'turn' ? Math.floor(expiresAt / 1000) * 1000 : expiresAt };
    }
    const result = await this.ports.dispatch(operation, request, signal);
    const candidate = historicalSourceResultCandidate(result.sourceResult);
    if (!candidate || candidate.sessionId !== request.command.sessionId || candidate.commandId !== request.command.commandId || candidate.revision !== request.command.revision ||
        candidate.route !== request.route || !isDeepStrictEqual(candidate.binding, request.command.binding) || candidate.tenantId !== user.tenantId ||
        candidate.agentId !== request.command.binding.agentId || candidate.cameraId !== request.command.binding.cameraId) return refuse(403, 'historical_source_proof_denied');
    const frameClock = await this.ports.authority.verifyTransportResult(bearer, user, operation, request, candidate, signal);
    // A terminal source ACK removes the owner's command. It proves cleanup, never media access.
    if (request.command.action !== 'close') await this.ports.authority.authorize(bearer, user, request, signal);
    const command = request.command;
    const states = command.action === 'close' ? ['closed'] : command.action === 'pause' ? ['paused'] : ['seek', 'rate'].includes(command.action) ? ['positioned'] : command.action === 'renew' ? ['opened', 'paused'] : ['opened'];
    if (candidate.error || !states.includes(candidate.state) || candidate.readerClosed !== (command.action === 'close') || candidate.reason !== 'none') return refuse(503, 'historical_source_refused');
    if (operation === 'offer') {
      if (candidate.answerType !== 'answer' || !candidate.sdp) return refuse(503, 'historical_answer_invalid');
      return { answer: { type: 'answer', sdp: candidate.sdp }, route: request.route, ...(frameClock ? { frameClock } : {}) };
    }
    return { accepted: true, sessionId: command.sessionId, commandId: command.commandId, revision: command.revision, route: request.route, ...(frameClock ? { frameClock } : {}) };
  }
}

export function createHistoricalTransportRouter(bridge: HistoricalTransportBridge) {
  const router = Router();
  router.post('/:operation', async (req, res) => {
    if (!['offer', 'session', 'ice'].includes(req.params.operation) || Object.keys(req.query).length) return res.status(400).json({ error: 'historical_operation_invalid' });
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1]?.trim();
    if (!bearer) return res.status(401).json({ error: 'historical_authentication_required' });
    if (Buffer.byteLength(JSON.stringify(req.body ?? {})) > 131072) return res.status(413).json({ error: 'historical_request_too_large' });
    const controller = new AbortController();
    const cancel = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', cancel);
    try {
      const result = await bridge.handle(req.params.operation as HistoricalOperation, req.body, bearer, controller.signal);
      if (!res.destroyed) return res.json(result);
    }
    catch (error) {
      const failure = error instanceof HistoricalTransportError ? error : new HistoricalTransportError(503, 'historical_transport_unavailable');
      if (!res.destroyed) return res.status(failure.status).json({ error: failure.code, classification: failure.code });
    } finally { res.off('close', cancel); }
  });
  return router;
}
