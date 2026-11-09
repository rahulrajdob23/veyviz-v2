import { ConflictException, ForbiddenException, Injectable, ServiceUnavailableException, type OnModuleDestroy } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { ClientProxy } from '@nestjs/microservices';
import type { ClientSession, Model } from 'mongoose';
import { createHash, X509Certificate, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { firstValueFrom, timeout } from 'rxjs';
import { DEVICE_IDENTITY_COMMANDS } from '@veyviz/contracts';
import {
  HistoricalSourceCapabilitySchema, HistoricalSourceDiscoveryRequestSchema, HistoricalSourceDiscoveryReplySchema, HistoricalSourcePollSchema, HistoricalSourceProofSchema,
  HistoricalTransportResultDocumentSchema, HistoricalTransportVerificationRequestSchema, historicalFrameClockEngineRecognized,
  type HistoricalControlGrant, type HistoricalOpenRequest, type HistoricalPrincipal,
  type HistoricalReaderAcknowledgement, type HistoricalSourceBinding, type HistoricalSourceCapability, type HistoricalTransportVerificationRequest,
} from '@veyviz/contracts/dist/recording-historical-session';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { resolveRecordingWriteCamera } from '../services/recording-write-scope';
import { HistoricalSourceEntity } from './historical-source.model';
import { HistoricalSessionStore } from './historical-session.store';
import type { HistoricalReaderControl, HistoricalSourceAuthority } from './historical-session.service';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';
import { RecordingSiteWriteBarrierService } from '../services/recording-site-write-barrier.service';

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ServiceUnavailableException('historical authority reply invalid');
  return value as Record<string, unknown>;
};

@Injectable()
export class EnrolledHistoricalSourceAdapter implements HistoricalSourceAuthority, HistoricalReaderControl, OnModuleDestroy {
  private device?: ClientProxy;
  private topology?: ClientProxy;
  private iam?: ClientProxy;
  constructor(@InjectModel(HistoricalSourceEntity.name) private readonly sources: Model<HistoricalSourceEntity>, private readonly sessions: HistoricalSessionStore,
    private readonly purgeAuthorizer: RecordingCleanupAuthorizer, private readonly writes: RecordingSiteWriteBarrierService) {}

  async advertise(sourceProof: unknown, input: unknown, now = Date.now()) {
    const capability = HistoricalSourceCapabilitySchema.parse(input);
    if (capability.observedAt > now || capability.expiresAt <= now || capability.expiresAt - capability.observedAt > 30_000) throw new ForbiddenException('historical source observation stale');
    await this.verifySource(sourceProof, 'capability', capability, capability.binding, now);
    const identity = { tenantId: capability.binding.tenantId, cameraResourceId: capability.binding.cameraResourceId, sourceId: capability.binding.sourceId };
    try {
      const saved = await this.withActiveSource(capability.binding, session => this.sources.findOneAndUpdate({ ...identity, $or: [{ observedAt: { $lt: capability.observedAt } }, { observedAt: capability.observedAt, sourceProof }] },
        { $set: { ...identity, connectorId: capability.binding.connectorId, observedAt: capability.observedAt, expiresAt: new Date(capability.expiresAt), capability, sourceProof: String(sourceProof) } }, { upsert: true, new: true, session }).lean().exec());
      if (!saved) throw new ConflictException('historical observation superseded');
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new ConflictException('historical observation superseded');
      throw error;
    }
    return { accepted: true, expiresAt: capability.expiresAt };
  }

  async readCapability(principal: HistoricalPrincipal, request: HistoricalOpenRequest, now: number) {
    const row = await this.sources.findOne({ tenantId: principal.tenantId, cameraResourceId: request.cameraResourceId, sourceId: request.sourceId, expiresAt: { $gt: new Date(now) } }).lean().exec();
    if (!row) return undefined;
    const capability = HistoricalSourceCapabilitySchema.parse(row.capability);
    await this.verifySource(row.sourceProof, 'capability', capability, capability.binding, now);
    await this.authorizeCamera(principal, request.cameraResourceId);
    return capability;
  }

  async discover(principal: HistoricalPrincipal, input: unknown, now = Date.now()) {
    const request = HistoricalSourceDiscoveryRequestSchema.parse(input);
    // Resolve the human and canonical scope before even revealing that a source exists.
    await this.authorizeCamera(principal, request.cameraResourceId);
    const rows = await this.sources.find({ tenantId: principal.tenantId, cameraResourceId: request.cameraResourceId, expiresAt: { $gt: new Date(now) } }).sort({ sourceId: 1 }).limit(32).lean().exec();
    const sources = [];
    for (const row of rows) {
      const capability = HistoricalSourceCapabilitySchema.parse(row.capability);
      try { await this.verifySource(row.sourceProof, 'capability', capability, capability.binding, now); }
      catch (error) {
        // A revoked/rotated source may remain until its short observation TTL. It
        // cannot hide a different, currently enrolled source for the same camera.
        if (error instanceof ForbiddenException) continue;
        throw error; // Authority outages remain explicit rather than serving stale trust.
      }
      if (capability.binding.tenantId !== principal.tenantId || capability.binding.cameraResourceId !== request.cameraResourceId || capability.observedAt > now || capability.expiresAt <= now) continue;
      const from = Math.max(request.from, capability.from), to = Math.min(request.to, capability.to);
      if (to <= from) continue;
      sources.push({ protocol: capability.protocol, cameraResourceId: capability.binding.cameraResourceId, sourceId: capability.binding.sourceId,
        sourceVersion: capability.binding.sourceVersion, available: capability.available, from, to, maxRangeMs: capability.maxRangeMs,
        seek: capability.seek, pause: capability.pause, maxPauseMs: capability.maxPauseMs, rates: capability.rates, codecs: capability.codecs,
        routes: capability.routes, expiresAt: capability.expiresAt });
    }
    return HistoricalSourceDiscoveryReplySchema.parse({ sources });
  }

  async verifyAcknowledgement(proof: unknown, acknowledgement: HistoricalReaderAcknowledgement) {
    await this.verifySource(proof, 'acknowledgement', acknowledgement, acknowledgement.binding, Date.now(), true);
  }

  async verifyTransportResult(input: HistoricalTransportVerificationRequest, now = Date.now()) {
    const request = HistoricalTransportVerificationRequestSchema.parse(input), { command, result } = request;
    if (result.sessionId !== command.sessionId || result.commandId !== command.commandId || result.revision !== command.revision ||
      !isDeepStrictEqual(result.binding, command.binding) || result.route !== request.route || result.tenantId !== command.binding.tenantId ||
      result.agentId !== command.binding.agentId || result.cameraId !== command.binding.cameraId) throw new ForbiddenException('historical transport result binding denied');
    if (request.operation === 'session' && result.sdp !== undefined || result.error && result.sdp !== undefined ||
      request.operation === 'offer' && !result.error && result.sdp === undefined) throw new ForbiddenException('historical transport answer invalid');
    if (result.sourceUtcMs !== undefined && (result.sourceUtcMs < command.from || result.sourceUtcMs >= command.to) ||
      result.mediaPositionMs !== undefined && result.mediaPositionMs > command.to - command.from) throw new ForbiddenException('historical transport position outside grant');
    if (result.frameClock) {
      const map = result.frameClock;
      if (command.action === 'close' || result.error || result.readerClosed || !['opened', 'positioned'].includes(result.state) ||
          command.codec !== 'h264' || map.route !== request.route || map.captureUtcAnchorMs < command.from || map.captureToUtcMs > command.to ||
          !historicalFrameClockEngineRecognized(map)) throw new ForbiddenException('historical frame clock is not a media result');
      const observed = await this.frameClockCapability(request, now);
      await this.verifySource(observed.sourceProof, 'capability', observed.capability, observed.capability.binding, now);
    }
    const { sourceProof, sdp: answerSdp, answerType: _answerType, ...fields } = result;
    const digest = (value: string | undefined) => value === undefined ? null : createHash('sha256').update(value, 'utf8').digest('hex');
    const document = HistoricalTransportResultDocumentSchema.parse({ ...fields, operation: request.operation,
      offerSdpSha256: digest(request.offerSdp), answerSdpSha256: digest(answerSdp), answerType: answerSdp === undefined ? null : 'answer' });
    const maximumExpiry = command.action === 'close' ? command.expiresAt : Math.min(command.expiresAt, command.leaseExpiresAt);
    // Media results require the current source mapping; terminal cleanup can only release
    // its already-bound session and remains signed by the actual enrolled certificate.
    await this.verifySource(sourceProof, 'transport-result', document, command.binding, now, result.readerClosed,
      { issuedAt: command.issuedAt, expiresAt: maximumExpiry });
    if (result.frameClock) await this.frameClockCapability(request, now); // Reject a superseding build/boot observation during verification.
  }

  private async frameClockCapability(request: HistoricalTransportVerificationRequest, now: number) {
    const { command, result } = request, map = result.frameClock!;
    const row = await this.sources.findOne({ tenantId: command.binding.tenantId, cameraResourceId: command.binding.cameraResourceId,
      sourceId: command.binding.sourceId, expiresAt: { $gt: new Date(now) } }).lean().exec();
    if (!row) throw new ForbiddenException('historical frame clock source observation unavailable');
    const capability = HistoricalSourceCapabilitySchema.parse(row.capability);
    if (!isDeepStrictEqual(capability.binding, command.binding) || !capability.available || capability.revision !== command.capabilityRevision ||
        capability.buildId !== map.sourceBuildId || capability.observedAt > now || capability.expiresAt <= now ||
        capability.expiresAt - capability.observedAt > 30000 || command.from < capability.from || command.to > capability.to ||
        command.to - command.from > capability.maxRangeMs || !capability.routes.includes(request.route) || !capability.codecs.includes('h264'))
      throw new ForbiddenException('historical frame clock current source binding denied');
    return { capability, sourceProof: row.sourceProof };
  }

  async commands(tenantId: string, connectorId: string, proof: unknown, now = Date.now()) {
    const document = HistoricalSourcePollSchema.parse({ tenantId, connectorId });
    await this.verifyEnvelope(proof, 'poll', document, tenantId, connectorId, now);
    const rows = await this.sessions.activeConnector(tenantId, connectorId);
    // The durable owner row is the outbox: reconnects receive the same bound command.
    return { data: rows.filter(row => row.command.expiresAt > now && row.lastAcknowledgedCommandId !== row.command.commandId).map(row => row.command) };
  }

  async close(command: HistoricalControlGrant, signal: AbortSignal): Promise<undefined> {
    if (signal.aborted) return undefined;
    // Delivery is the authenticated connector poll above. No local network URL or invented acknowledgement.
    const row = await this.sessions.find(command.binding.tenantId, command.sessionId);
    if (!row || row.command.commandId !== command.commandId || row.state !== 'closing') throw new ConflictException('historical close outbox changed');
    return undefined;
  }

  async purgeSources(tenantId: string, purgeId?: string) {
    if ((await this.sessions.activeTenant(tenantId, 1)).length) throw new ConflictException('historical reader cleanup pending');
    await this.purgeAuthorizer.assertPurgeAllowed(tenantId, purgeId);
    return (await this.sources.deleteMany({ tenantId }).exec()).deletedCount;
  }

  async withActiveSource<T>(binding: HistoricalSourceBinding, write: (session?: ClientSession) => Promise<T>): Promise<T> {
    const scope = await this.camera(binding);
    return this.writes.withActiveWrite(binding.tenantId, scope.siteId, write);
  }

  private async verifySource(proof: unknown, kind: 'capability' | 'acknowledgement' | 'transport-result', document: unknown, binding: HistoricalSourceBinding, now: number, cleanup = false,
    bounds?: { issuedAt: number; expiresAt: number }) {
    const device = await this.verifyEnvelope(proof, kind, document, binding.tenantId, binding.connectorId, now, bounds);
    // Terminal release proofs may outlive a mapping removal; they may only release the already-bound session.
    if (cleanup && ['closed', 'rejected'].includes(String(object(document).state))) return;
    const cameras = device.cameras;
    if (device.status !== 'active' || !Array.isArray(device.agents) || !device.agents.includes(binding.agentId) || !Array.isArray(cameras) || !cameras.some(value => {
      const mapping = object(value); return mapping.cameraId === binding.cameraId && mapping.agentId === binding.agentId;
    })) throw new ForbiddenException('historical enrolled camera mapping denied');
    await this.camera(binding);
  }

  private async verifyEnvelope(proof: unknown, kind: 'capability' | 'acknowledgement' | 'poll' | 'transport-result', document: unknown, tenantId: string, connectorId: string, now: number,
    bounds?: { issuedAt: number; expiresAt: number }) {
    if (typeof proof !== 'string' || proof.length > 16384) throw new ForbiddenException('historical enrolled source proof required');
    const parts = proof.split('.');
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) throw new ForbiddenException('historical source proof malformed');
    let payload: ReturnType<typeof HistoricalSourceProofSchema.parse>;
    try {
      const header = object(JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')));
      if (header.alg !== 'RS256' || header.typ !== 'veyviz-recording-source+jwt' || Object.keys(header).some(key => !['alg', 'typ'].includes(key))) throw new Error();
      payload = HistoricalSourceProofSchema.parse(JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')));
    } catch { throw new ForbiddenException('historical source proof malformed'); }
    if (payload.kind !== kind || payload.tenantId !== tenantId || payload.connectorId !== connectorId || payload.issuedAt > now || payload.expiresAt <= now || !isDeepStrictEqual(payload.document, document)) throw new ForbiddenException('historical source proof binding denied');
    if (bounds && (payload.issuedAt < bounds.issuedAt || payload.expiresAt > bounds.expiresAt)) throw new ForbiddenException('historical transport proof outlives grant');
    const [deviceReply, certificateReply] = await Promise.all([
      this.rpc('device', DEVICE_IDENTITY_COMMANDS.get, { tenantId, id: connectorId }),
      this.rpc('device', DEVICE_IDENTITY_COMMANDS.activeCertificate, { tenantId, id: connectorId }),
    ]);
    const device = object(object(deviceReply).data), certificate = object(object(certificateReply).data);
    if (device.deviceId !== connectorId || device.tenantId !== tenantId || device.status !== 'active' || certificate.revokedAt || typeof certificate.certificatePem !== 'string') throw new ForbiddenException('historical connector enrollment inactive');
    try {
      const cert = new X509Certificate(certificate.certificatePem);
      if (Date.parse(cert.validFrom) > now || Date.parse(cert.validTo) <= now || cert.publicKey.asymmetricKeyType !== 'rsa' || !verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), cert.publicKey, Buffer.from(parts[2], 'base64url'))) throw new Error();
    } catch { throw new ForbiddenException('historical enrolled source signature denied'); }
    return device;
  }

  private async camera(binding: HistoricalSourceBinding) {
    const scope = await resolveRecordingWriteCamera(binding.tenantId, binding.cameraResourceId, undefined, (command, payload) => this.rpc('topology', command, payload));
    const reply = object(await this.rpc('topology', 'cameras.list', { tenantId: binding.tenantId, query: { cameraRef: binding.cameraResourceId, page: 1, limit: 2 } }));
    const rows = reply.data;
    if (!Array.isArray(rows) || rows.length !== 1 || object(rows[0]).cameraId !== binding.cameraId || object(rows[0]).agentId !== binding.agentId || scope.cameraId !== binding.cameraResourceId) throw new ForbiddenException('historical canonical camera binding denied');
    return scope;
  }

  private async authorizeCamera(principal: HistoricalPrincipal, cameraResourceId: string) {
    if (principal.principalType !== 'user' || !principal.principalIds.includes(principal.subject)) throw new ForbiddenException('historical human binding denied');
    const scope = await resolveRecordingWriteCamera(principal.tenantId, cameraResourceId, undefined, (command, payload) => this.rpc('topology', command, payload));
    if (scope.cameraId !== cameraResourceId) throw new ForbiddenException('historical canonical camera required');
    const reply = object(await this.rpc('iam', 'iam.allowed_cameras.resolve', { tenantId: principal.tenantId, body: {
      principalType: 'user', principalIds: principal.principalIds, permissionId: 'recording.files.read',
      cameras: [{ cameraId: scope.cameraId, siteId: scope.siteId }], ...(principal.sourceIp ? { sourceIp: principal.sourceIp } : {}),
    } }));
    if (!Array.isArray(reply.data) || !reply.data.includes(scope.cameraId)) throw new ForbiddenException('historical camera access denied');
    return scope;
  }

  private async rpc(owner: 'device' | 'topology' | 'iam', command: string, payload: Record<string, unknown>): Promise<unknown> {
    const name = owner === 'device' ? 'DEVICE_IDENTITY' : owner.toUpperCase();
    const tokenName = owner === 'topology' ? 'INTERNAL_SERVICE_TOKEN' : `${name}_INTERNAL_SERVICE_TOKEN`;
    const file = process.env[`${tokenName}_FILE`]?.trim();
    const internalToken = file ? readFileSync(file, 'utf8').trim() : process.env[tokenName]?.trim();
    if (!internalToken) throw new ServiceUnavailableException('historical owner authority unavailable');
    if (!this[owner]) this[owner] = createInternalTcpClient({ hostEnvKeys: [`${name}_SERVICE_HOST`], portEnvKeys: [`${name}_SERVICE_PORT`], defaultHost: `${owner === 'device' ? 'device-identity' : owner}-service`, defaultPort: owner === 'device' ? 7012 : owner === 'iam' ? 7013 : 7001 });
    return firstValueFrom(this[owner]!.send({ cmd: command }, { ...payload, internalToken }).pipe(timeout(2_000)));
  }

  onModuleDestroy() { this.device?.close(); this.topology?.close(); this.iam?.close(); }
}
