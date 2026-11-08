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
}

export class HistoricalTransportBridge {
  constructor(private readonly ports: {
    verifyBearer: (bearer: string) => Promise<VerifiedUser>;
    authority: Pick<HistoricalTransportAuthority, 'authorize'>;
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
    // A terminal source ACK removes the owner's command. It proves cleanup, never media access.
    if (request.command.action !== 'close') await this.ports.authority.authorize(bearer, user, request, signal);
    return result;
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
