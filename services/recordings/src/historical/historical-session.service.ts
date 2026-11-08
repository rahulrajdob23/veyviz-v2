import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ClientSession } from 'mongoose';
import {
  HistoricalControlGrantSchema, HistoricalControlRequestSchema, HistoricalOpenRequestSchema,
  HistoricalPrincipalSchema, HistoricalReaderAcknowledgementSchema, HistoricalSourceCapabilitySchema,
  RECORDING_HISTORICAL_CONTROL_TTL_MS, RECORDING_HISTORICAL_PROTOCOL, RECORDING_HISTORICAL_STARTUP_MS,
  assertHistoricalCapability,
  HistoricalTransportVerificationRequestSchema, HistoricalTransportVerificationReplySchema,
  type HistoricalControlGrant, type HistoricalOpenRequest, type HistoricalPrincipal,
  type HistoricalReaderAcknowledgement, type HistoricalSourceBinding, type HistoricalSourceCapability, type HistoricalTransportVerificationRequest,
} from '@veyviz/contracts/dist/recording-historical-session';
import { HistoricalSessionStore, type HistoricalSessionRecord, type NewHistoricalSession } from './historical-session.store';
import { RecordingCleanupAuthorizer } from '../retention/recording-cleanup-authorizer.service';

export const HISTORICAL_SOURCE_AUTHORITY = Symbol('HISTORICAL_SOURCE_AUTHORITY');
export const HISTORICAL_READER_CONTROL = Symbol('HISTORICAL_READER_CONTROL');

export interface HistoricalSourceAuthority {
  /** Resolve current recording.files.read and enrolled device/source binding through their owners. */
  readCapability(principal: HistoricalPrincipal, request: HistoricalOpenRequest, now: number): Promise<unknown | undefined>;
  /** Validate actual enrolled-device proof, not a human token or claimed device body. */
  verifyAcknowledgement(proof: unknown, acknowledgement: HistoricalReaderAcknowledgement): Promise<void>;
  purgeSources?(tenantId: string, purgeId?: string): Promise<number>;
  withActiveSource<T>(binding: HistoricalSourceBinding, write: (session?: ClientSession) => Promise<T>): Promise<T>;
  verifyTransportResult?(request: HistoricalTransportVerificationRequest, now?: number): Promise<void>;
}

export interface HistoricalReaderControl {
  close(command: HistoricalControlGrant, signal: AbortSignal): Promise<{ acknowledgement: unknown; proof: unknown } | undefined>;
}

@Injectable()
export class HistoricalSessionService {
  constructor(private readonly store: HistoricalSessionStore,
    @Optional() @Inject(HISTORICAL_SOURCE_AUTHORITY) private readonly authority?: HistoricalSourceAuthority,
    @Optional() @Inject(HISTORICAL_READER_CONTROL) private readonly reader?: HistoricalReaderControl,
    @Optional() private readonly purgeAuthorizer?: RecordingCleanupAuthorizer) {}

  async capability(actor: unknown, input: unknown, now = Date.now()) {
    const principal = this.principal(actor), request = HistoricalOpenRequestSchema.parse(input);
    const capability = await this.resolve(principal, request, now);
    if (!capability) return { available: false as const, reason: 'connector_update_required' as const };
    try {
      const codec = assertHistoricalCapability(capability, request, principal.tenantId, now);
      return { available: true as const, protocol: RECORDING_HISTORICAL_PROTOCOL, codec,
        sourceId: capability.binding.sourceId, sourceVersion: capability.binding.sourceVersion,
        seek: capability.seek, pause: capability.pause, maxPauseMs: capability.maxPauseMs, rates: capability.rates,
        from: request.from, to: request.to, transportPolicy: 'direct_then_turn' as const };
    } catch { return { available: false as const, reason: 'historical_source_unavailable' as const }; }
  }

  async open(actor: unknown, input: unknown, now = Date.now()) {
    const principal = this.principal(actor), request = HistoricalOpenRequestSchema.parse(input);
    const capability = await this.resolve(principal, request, now);
    if (!capability) throw new ServiceUnavailableException('recorder playback requires a connector update');
    const codec = this.negotiate(capability, request, principal.tenantId, now);
    const principalBindingHash = this.principalHash(principal);
    const idempotencyKeyHash = this.hash(principalBindingHash, request.idempotencyKey);
    const requestFingerprint = this.hash(JSON.stringify({ ...request, idempotencyKey: undefined }));
    const existing = await this.store.findRequest(principal.tenantId, principalBindingHash, idempotencyKeyHash);
    if (existing) return this.idempotent(existing, requestFingerprint, capability, now);
    const id = randomUUID(), leaseExpiresAt = this.assertionExpiry(now);
    const row: NewHistoricalSession = {
      id, tenantId: principal.tenantId, connectorId: capability.binding.connectorId, principalBindingHash,
      idempotencyKeyHash, requestFingerprint, revision: 1, capacityLeaseActive: true, state: 'opening',
      request, capability, leaseExpiresAt: new Date(leaseExpiresAt), startupExpiresAt: new Date(now + RECORDING_HISTORICAL_STARTUP_MS),
      command: this.grant(principal.subject, capability, request, id, 1, 'open', now, leaseExpiresAt, codec),
      createdAt: new Date(now), updatedAt: new Date(now),
    };
    // shortcut: one historical reader per connector until multi-reader hardware budgets are qualified.
    let saved: HistoricalSessionRecord | null;
    try { saved = await this.authority!.withActiveSource(capability.binding, session => this.store.reserve(row, 1, session)); }
    catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      saved = await this.store.findRequest(principal.tenantId, principalBindingHash, idempotencyKeyHash);
    }
    if (!saved) throw new ServiceUnavailableException('historical reader resource pressure');
    return this.idempotent(saved, requestFingerprint, capability, now);
  }

  async read(actor: unknown, sessionId: string, now = Date.now()) {
    const principal = this.principal(actor), row = await this.owned(principal, sessionId);
    if (row.state !== 'closed' && row.state !== 'closing') {
      let capability: HistoricalSourceCapability | undefined;
      try { capability = await this.resolve(principal, row.request, now); }
      catch (error) { await this.beginClose(row, 'authority_unavailable', now); throw error; }
      if (!capability || !this.sameSource(row.capability, capability)) return this.view(await this.beginClose(row, 'revoked', now));
      try { this.negotiate(capability, row.request, principal.tenantId, now); }
      catch { return this.view(await this.beginClose(row, 'revoked', now)); }
      if (row.leaseExpiresAt.getTime() <= now || (row.state === 'opening' && row.startupExpiresAt.getTime() <= now)) return this.view(await this.beginClose(row, 'expired', now));
    }
    return this.view(row);
  }

  async control(actor: unknown, input: unknown, now = Date.now()) {
    const principal = this.principal(actor), request = HistoricalControlRequestSchema.parse(input);
    const row = await this.owned(principal, request.sessionId);
    if (request.action === 'close') return this.view(row.state === 'closed' || row.state === 'closing' ? row : await this.beginClose(row, 'closed_by_user', now));
    if (row.revision !== request.expectedRevision) throw new ConflictException('historical session revision changed');
    if (request.action !== 'renew' && row.lastAcknowledgedCommandId !== row.command.commandId) throw new ConflictException('historical reader acknowledgement pending');
    if (row.state === 'closing' || row.state === 'closed' || row.leaseExpiresAt.getTime() <= now || (row.state === 'opening' && row.startupExpiresAt.getTime() <= now)) {
      if (row.state !== 'closed') await this.beginClose(row, 'expired', now);
      throw new ConflictException('historical session ended');
    }
    let capability: HistoricalSourceCapability | undefined;
    try { capability = await this.resolve(principal, row.request, now); }
    catch (error) { await this.beginClose(row, 'authority_unavailable', now); throw error; }
    if (!capability || !this.sameSource(row.capability, capability)) {
      await this.beginClose(row, 'revoked', now); throw new ForbiddenException('historical source authority changed');
    }
    let codec: HistoricalControlGrant['codec'];
    try { codec = this.negotiate(capability, row.request, principal.tenantId, now); }
    catch { await this.beginClose(row, 'revoked', now); throw new ForbiddenException('historical source authority changed'); }
    if (request.action === 'pause' && (!capability.pause || row.state !== 'ready')) throw new ConflictException('historical pause unsupported');
    if (request.action === 'resume' && row.state !== 'paused') throw new ConflictException('historical reader is not paused');
    if (request.action === 'seek' && (!capability.seek || request.targetUtcMs < row.request.from || request.targetUtcMs >= row.request.to)) throw new ConflictException('historical seek unsupported');
    if (request.action === 'rate' && !capability.rates.includes(request.rate)) throw new ConflictException('historical rate unsupported');
    const pausedAt = request.action === 'pause' ? new Date(now) : row.pausedAt;
    const pauseDeadline = pausedAt ? pausedAt.getTime() + capability.maxPauseMs : Infinity;
    const leaseExpiresAt = Math.min(this.assertionExpiry(now), pauseDeadline);
    if (leaseExpiresAt <= now) { await this.beginClose(row, 'pause_expired', now); throw new ConflictException('historical pause expired'); }
    const command = this.grant(principal.subject, capability, row.request, row.id, row.revision + 1, request.action, now, leaseExpiresAt, codec,
      request.action === 'seek' ? request.targetUtcMs : undefined, request.action === 'rate' ? request.rate : undefined);
    const saved = await this.authority!.withActiveSource(capability.binding, session => this.store.compareAndSet(row, { command, capability, leaseExpiresAt: new Date(leaseExpiresAt), pausedAt,
      state: row.state }, now, session));
    if (!saved) throw new ConflictException('historical session revision changed');
    return this.view(saved);
  }

  async acknowledge(proof: unknown, input: unknown, now = Date.now()) {
    const ack = HistoricalReaderAcknowledgementSchema.parse(input);
    if (!this.authority) throw new ServiceUnavailableException('historical source authority unavailable');
    await this.authority.verifyAcknowledgement(proof, ack);
    const row = await this.store.find(ack.binding.tenantId, ack.sessionId);
    if (!row || JSON.stringify(row.command.binding) !== JSON.stringify(ack.binding)) throw new NotFoundException('historical session not found');
    if (row.lastAcknowledgedCommandId === ack.commandId) return this.view(row);
    const terminal = ack.state === 'closed' || ack.state === 'rejected';
    if (row.command.commandId !== ack.commandId || row.command.revision !== ack.revision) throw new ConflictException('historical acknowledgement superseded');
    const acceptedStates: Record<HistoricalControlGrant['action'], HistoricalReaderAcknowledgement['state'][]> = {
      open: ['opened', 'closed', 'rejected'], renew: ['opened', 'paused', 'closed', 'rejected'],
      pause: ['paused', 'closed', 'rejected'], resume: ['opened', 'closed', 'rejected'],
      seek: ['positioned', 'paused', 'closed', 'rejected'], rate: ['positioned', 'paused', 'closed', 'rejected'],
      close: ['closed', 'rejected'],
    };
    if (!acceptedStates[row.command.action].includes(ack.state)) throw new ConflictException('historical acknowledgement does not match command');
    if (!terminal && (row.state === 'closing' || row.state === 'closed' || row.leaseExpiresAt.getTime() <= now || (row.state === 'opening' && row.startupExpiresAt.getTime() <= now))) throw new ConflictException('historical acknowledgement expired');
    if (ack.sourceUtcMs !== undefined && (ack.sourceUtcMs < row.request.from || ack.sourceUtcMs >= row.request.to)) throw new ConflictException('historical source position outside authorized interval');
    const saved = await this.store.compareAndSet(row, { lastAcknowledgedCommandId: ack.commandId,
      ...(ack.sourceUtcMs === undefined ? {} : { sourceUtcMs: ack.sourceUtcMs }),
      ...(ack.mediaPositionMs === undefined ? {} : { mediaPositionMs: ack.mediaPositionMs }),
      ...(ack.state === 'opened' ? { pausedAt: undefined } : {}),
      state: terminal ? 'closed' : ack.state === 'paused' ? 'paused' : ack.state === 'opened' ? 'ready' : row.state,
      ...(terminal ? { capacityLeaseActive: false, closedAt: new Date(now), reason: ack.reason, nextCleanupAt: undefined } : {}),
    }, now);
    if (!saved) throw new ConflictException('historical session revision changed');
    return this.view(saved);
  }

  async verifyTransport(actor: unknown, input: unknown, now = Date.now()) {
    const principal = this.principal(actor), request = HistoricalTransportVerificationRequestSchema.parse(input);
    const command = request.command;
    if (command.subject !== principal.subject || command.binding.tenantId !== principal.tenantId || command.expiresAt <= now ||
      command.action !== 'close' && command.leaseExpiresAt <= now) throw new ForbiddenException('historical transport grant denied');
    let row = await this.owned(principal, command.sessionId);
    if (!isDeepStrictEqual(row.command, command)) throw new ConflictException('historical transport command superseded');
    const mediaAccess = command.action !== 'close' && request.result.error === '';
    if (request.result.frameClock && (!mediaAccess || request.result.readerClosed || !['opened', 'positioned'].includes(request.result.state)))
      throw new ForbiddenException('historical cleanup result cannot approve a frame clock');
    if (mediaAccess) {
      await this.read(principal, command.sessionId, now); // Current IAM, source, boot, certificate and UTC interval.
      row = await this.owned(principal, command.sessionId);
      if (row.state === 'closed' || row.state === 'closing') throw new ForbiddenException('historical transport session ended');
    }
    if (!this.authority?.verifyTransportResult) throw new ServiceUnavailableException('historical transport proof authority unavailable');
    await this.authority.verifyTransportResult(request, now);
    row = await this.owned(principal, command.sessionId);
    if (!isDeepStrictEqual(row.command, command) || mediaAccess && ['closed', 'closing'].includes(row.state)) throw new ConflictException('historical transport command superseded');
    return HistoricalTransportVerificationReplySchema.parse({ accepted: true, sessionId: command.sessionId, commandId: command.commandId,
      revision: command.revision, route: request.route, operation: request.operation,
      ...(request.result.frameClock ? { frameClock: request.result.frameClock } : {}) });
  }

  expireTenant(tenantId: string, limit = 20, now = Date.now()) { return this.expire(now, limit, tenantId); }

  async purgeTenant(tenantId: string, purgeId?: string): Promise<{ sessions: number; sources: number }> {
    if (!this.purgeAuthorizer) throw new ServiceUnavailableException('historical purge authority unavailable');
    await this.purgeAuthorizer.assertPurgeAllowed(tenantId, purgeId);
    for (const row of await this.store.activeTenant(tenantId)) {
      await this.purgeAuthorizer.assertPurgeAllowed(tenantId, purgeId);
      await this.beginClose(row, 'tenant_purge', Date.now());
    }
    await this.expireTenant(tenantId);
    if ((await this.store.activeTenant(tenantId, 1)).length) throw new ConflictException('historical reader cleanup pending');
    if (!this.authority?.purgeSources) throw new ServiceUnavailableException('historical source purge authority unavailable');
    const sources = await this.authority.purgeSources(tenantId, purgeId);
    await this.purgeAuthorizer.assertPurgeAllowed(tenantId, purgeId);
    return { sessions: await this.store.deleteClosedTenant(tenantId), sources };
  }

  async expire(now = Date.now(), limit = 20, tenantId?: string) {
    const rows = await this.store.due(now, Math.max(1, Math.min(100, Math.trunc(limit))), tenantId);
    let confirmed = 0, inspected = 0;
    const started = Date.now();
    for (const row of rows) {
      const remaining = 5_000 - (Date.now() - started);
      if (remaining <= 0) break;
      inspected += 1;
      let closing: HistoricalSessionRecord;
      try { closing = row.state === 'closing' ? row : await this.beginClose(row, 'expired', now); }
      catch (error) { if (error instanceof ConflictException) continue; throw error; }
      const command = closing.command.expiresAt <= now ? this.grant(closing.command.subject, closing.capability, closing.request,
        closing.id, closing.revision + 1, 'close', now, now, closing.command.codec) : closing.command;
      const scheduled = await this.store.compareAndSet(closing, { command, nextCleanupAt: new Date(now + 5_000) }, now);
      if (!scheduled || !this.reader) continue;
      closing = scheduled;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([this.reader.close(closing.command, controller.signal), new Promise<undefined>((_resolve, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error('historical reader close timed out')); }, Math.min(3_000, remaining));
        })]);
        if (!response) continue;
        const ack = HistoricalReaderAcknowledgementSchema.parse(response.acknowledgement);
        if (!ack.readerClosed || !['closed', 'rejected'].includes(ack.state)) continue;
        await this.acknowledge(response.proof, ack, now); confirmed += 1;
      } catch { /* Durable closing intent is retried; absence of an acknowledgement is not closure. */ }
      finally { if (timer) clearTimeout(timer); }
    }
    return { inspected, confirmedClosed: confirmed, cleanupPending: inspected - confirmed };
  }

  private async resolve(principal: HistoricalPrincipal, request: HistoricalOpenRequest, now: number) {
    if (!this.authority) throw new ServiceUnavailableException('historical source authority unavailable');
    const value = await this.authority.readCapability(principal, request, now);
    return value === undefined ? undefined : HistoricalSourceCapabilitySchema.parse(value);
  }
  private principal(value: unknown) {
    const principal = HistoricalPrincipalSchema.parse(value);
    if (!principal.principalIds.includes(principal.subject)) throw new ForbiddenException('historical human identity binding denied');
    return principal;
  }
  private async owned(principal: HistoricalPrincipal, sessionId: string) {
    const row = await this.store.find(principal.tenantId, sessionId);
    if (!row || row.principalBindingHash !== this.principalHash(principal)) throw new NotFoundException('historical session not found');
    return row;
  }
  private principalHash(principal: HistoricalPrincipal) { return this.hash(principal.tenantId, principal.subject); }
  private hash(...values: string[]) { return createHash('sha256').update(JSON.stringify(values)).digest('hex'); }
  private assertionExpiry(now: number) { return Math.floor(now / 1000) * 1000 + RECORDING_HISTORICAL_CONTROL_TTL_MS; }
  private sameSource(a: HistoricalSourceCapability, b: HistoricalSourceCapability) { return JSON.stringify(a.binding) === JSON.stringify(b.binding); }
  private negotiate(capability: HistoricalSourceCapability, request: HistoricalOpenRequest, tenantId: string, now: number) {
    try { return assertHistoricalCapability(capability, request, tenantId, now); }
    catch { throw new ServiceUnavailableException('historical source, range, transport or codec unavailable'); }
  }
  private async idempotent(row: HistoricalSessionRecord, fingerprint: string, capability: HistoricalSourceCapability, now: number) {
    if (row.requestFingerprint !== fingerprint) throw new ConflictException('historical idempotency key reused with different source or interval');
    if (row.state !== 'closing' && row.state !== 'closed' && (!this.sameSource(row.capability, capability) || row.leaseExpiresAt.getTime() <= now || row.state === 'opening' && row.startupExpiresAt.getTime() <= now)) return this.view(await this.beginClose(row, 'source_changed_or_expired', now));
    return this.view(row);
  }
  private async beginClose(row: HistoricalSessionRecord, reason: string, now: number) {
    if (row.state === 'closed' || row.state === 'closing') return row;
    const command = this.grant(row.command.subject, row.capability, row.request, row.id, row.revision + 1, 'close', now, now, row.command.codec);
    const saved = await this.store.compareAndSet(row, { state: 'closing', reason, command, leaseExpiresAt: new Date(now) }, now);
    if (!saved) throw new ConflictException('historical session revision changed');
    return saved;
  }
  private grant(subject: string, capability: HistoricalSourceCapability, request: HistoricalOpenRequest, sessionId: string, revision: number,
    action: HistoricalControlGrant['action'], now: number, leaseExpiresAt: number, codec: HistoricalControlGrant['codec'], targetUtcMs?: number, rate?: number) {
    return HistoricalControlGrantSchema.parse({ protocol: RECORDING_HISTORICAL_PROTOCOL, ticketKind: 'recording_historical', principalType: 'user', subject,
      binding: capability.binding, capabilityRevision: capability.revision, sessionId, commandId: randomUUID(), revision, action,
      from: request.from, to: request.to, codec, transportPolicy: 'direct_then_turn', issuedAt: Math.floor(now / 1000) * 1000,
      expiresAt: this.assertionExpiry(now), leaseExpiresAt, ...(targetUtcMs === undefined ? {} : { targetUtcMs }), ...(rate === undefined ? {} : { rate }) });
  }
  private view(row: HistoricalSessionRecord) {
    return { sessionId: row.id, revision: row.revision, state: row.state, cleanupPending: row.state === 'closing',
      leaseExpiresAt: row.leaseExpiresAt.getTime(), from: row.request.from, to: row.request.to,
      sourceId: row.capability.binding.sourceId, sourceVersion: row.capability.binding.sourceVersion,
      cameraResourceId: row.capability.binding.cameraResourceId, seek: row.capability.seek, pause: row.capability.pause,
      rates: row.capability.rates, sourceUtcMs: row.sourceUtcMs, mediaPositionMs: row.mediaPositionMs,
      ...(row.reason ? { reason: row.reason } : {}),
      ...(row.state === 'closed' ? {} : { command: row.command }) };
  }
}
