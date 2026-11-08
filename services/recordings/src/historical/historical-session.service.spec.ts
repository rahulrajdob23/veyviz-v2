import { ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { HistoricalSessionService, type HistoricalReaderControl, type HistoricalSourceAuthority } from './historical-session.service';
import type { HistoricalSessionRecord, HistoricalSessionStore, NewHistoricalSession } from './historical-session.store';
import type { HistoricalControlGrant, HistoricalReaderAcknowledgement, HistoricalSourceCapability } from '@veyviz/contracts/dist/recording-historical-session';
import type { HistoricalTransportVerificationRequest } from '@veyviz/contracts/dist/recording-historical-session';

const uuid = '00000000-0000-4000-8000-000000000001';
const principal = { tenantId: 'tenant', subject: 'person', principalType: 'user', principalIds: ['person'] };
const request = { cameraResourceId: 'canonical', sourceId: 'source', sourceVersion: 'v1', from: 0, to: 60000, idempotencyKey: uuid, acceptedCodecs: ['h264'] };
const capability: HistoricalSourceCapability = { protocol: 'recording-historical-v1', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: uuid, cameraResourceId: 'canonical', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, buildId: 'build', revision: 1, observedAt: 90000, expiresAt: 200000, available: true, from: 0, to: 60000, maxRangeMs: 60000, maxSessions: 2, seek: true, pause: true, maxPauseMs: 5000, rates: [1, 2], codecs: ['h264'], routes: ['direct', 'turn'], livePriority: true };

// Clone into the service's Jest realm, as real Mongo lean reads do. Host structuredClone
// otherwise gives equal command fields foreign prototypes that exact authority checks reject.
function cloneFixture<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(item => cloneFixture(item)) as T;
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cloneFixture(item)])) as T;
  return value;
}

class MemoryStore {
  rows = new Map<string, HistoricalSessionRecord>();
  async find(tenantId: string, id: string) { const row = this.rows.get(id); return row?.tenantId === tenantId ? cloneFixture(row) : null; }
  async findRequest(tenantId: string, actor: string, key: string) { return cloneFixture([...this.rows.values()].find(row => row.tenantId === tenantId && row.principalBindingHash === actor && row.idempotencyKeyHash === key) ?? null); }
  async reserve(row: NewHistoricalSession, capacity: number) {
    const existing = await this.findRequest(row.tenantId, row.principalBindingHash, row.idempotencyKeyHash); if (existing) return existing;
    const occupied = [...this.rows.values()].filter(value => value.tenantId === row.tenantId && value.connectorId === row.connectorId && value.capacityLeaseActive);
    if (occupied.length >= capacity) return null; const saved = { ...row, slot: 0 }; this.rows.set(row.id, cloneFixture(saved)); return cloneFixture(saved);
  }
  async compareAndSet(row: HistoricalSessionRecord, patch: Partial<HistoricalSessionRecord>, now: number) {
    const actual = this.rows.get(row.id); if (!actual || actual.tenantId !== row.tenantId || actual.revision !== row.revision) return null;
    const saved = { ...actual, ...patch, revision: row.revision + 1, updatedAt: new Date(now) }; this.rows.set(row.id, cloneFixture(saved)); return cloneFixture(saved);
  }
  async due(now: number, limit: number, tenantId?: string) { return cloneFixture([...this.rows.values()].filter(row => (!tenantId || row.tenantId === tenantId) && row.capacityLeaseActive && (!row.nextCleanupAt || row.nextCleanupAt.getTime() <= now) && (row.state === 'closing' || row.leaseExpiresAt.getTime() <= now || row.state === 'opening' && row.startupExpiresAt.getTime() <= now)).slice(0, limit)); }
}

function fixture(reader?: HistoricalReaderControl) {
  const store = new MemoryStore();
  const authority: HistoricalSourceAuthority = {
    readCapability: jest.fn(async () => cloneFixture(capability)),
    verifyAcknowledgement: jest.fn(async proof => { if (proof !== 'verified-device') throw new ForbiddenException(); }),
    withActiveSource: async (_binding, write) => write(),
  };
  const service = new HistoricalSessionService(store as unknown as HistoricalSessionStore, authority, reader);
  const acknowledge = async (sessionId: string, state: HistoricalReaderAcknowledgement['state'], now: number, extra: Partial<HistoricalReaderAcknowledgement> = {}) => {
    const row = store.rows.get(sessionId)!;
    return service.acknowledge('verified-device', { sessionId, binding: row.command.binding, commandId: row.command.commandId, revision: row.command.revision, state, readerClosed: state === 'closed' || state === 'rejected', ...(['opened', 'positioned'].includes(state) ? { sourceUtcMs: 1000, mediaPositionMs: 1000 } : {}), ...extra }, now);
  };
  return { store, authority, service, acknowledge };
}

it('capability browsing allocates no session and old/live-only or unconfigured sources stay unavailable', async () => {
  const { store, authority, service } = fixture();
  await expect(service.capability(principal, request, 100000)).resolves.toMatchObject({ available: true, codec: 'h264' }); expect(store.rows.size).toBe(0);
  jest.mocked(authority.readCapability).mockResolvedValue(undefined);
  await expect(service.capability(principal, request, 100000)).resolves.toEqual({ available: false, reason: 'connector_update_required' });
  await expect(service.open(principal, request, 100000)).rejects.toBeInstanceOf(ServiceUnavailableException); expect(store.rows.size).toBe(0);
  await expect(new HistoricalSessionService(store as unknown as HistoricalSessionStore).open(principal, request, 100000)).rejects.toBeInstanceOf(ServiceUnavailableException);
});

it('reserves one connector reader durably and idempotent retries cannot broaden source/time', async () => {
  const { store, service } = fixture(); const first = await service.open(principal, request, 100123);
  expect(first.state).toBe('opening'); expect(first.command?.leaseExpiresAt).toBe(130000);
  await expect(service.open(principal, request, 100124)).resolves.toEqual(first); expect(store.rows.size).toBe(1);
  await expect(service.open(principal, { ...request, to: 50000 }, 100125)).rejects.toBeInstanceOf(ConflictException);
  await expect(service.open(principal, { ...request, idempotencyKey: '00000000-0000-4000-8000-000000000002' }, 100126)).rejects.toBeInstanceOf(ServiceUnavailableException);
});

it('denies machine/wrong-tenant/wrong-principal access while revoked owners can close their exact session', async () => {
  const { service, authority, store } = fixture(); const opened = await service.open(principal, request, 100000);
  await expect(service.open({ ...principal, principalType: 'client' }, request, 100000)).rejects.toThrow();
  await expect(service.read({ ...principal, tenantId: 'other' }, opened.sessionId, 100001)).rejects.toBeInstanceOf(NotFoundException);
  await expect(service.control({ ...principal, subject: 'other', principalIds: ['other'] }, { action: 'close', sessionId: opened.sessionId }, 100001)).rejects.toBeInstanceOf(NotFoundException);
  jest.mocked(authority.readCapability).mockRejectedValue(new ForbiddenException());
  const closed = await service.control(principal, { action: 'close', sessionId: opened.sessionId }, 100002);
  expect(closed).toMatchObject({ state: 'closing', cleanupPending: true }); expect(store.rows.get(opened.sessionId)?.capacityLeaseActive).toBe(true);
});

it('requires current enrolled-device proof, matching command/source and actual source-position acknowledgement', async () => {
  const { service, store, acknowledge } = fixture(); const opened = await service.open(principal, request, 100000);
  const command = opened.command!;
  await expect(service.acknowledge('forged', { sessionId: opened.sessionId, commandId: command.commandId, revision: command.revision, binding: command.binding, state: 'opened', readerClosed: false, sourceUtcMs: 1000, mediaPositionMs: 1000 }, 100001)).rejects.toBeInstanceOf(ForbiddenException);
  await expect(acknowledge(opened.sessionId, 'opened', 100001, { binding: { ...command.binding, cameraId: 'other' } })).rejects.toBeInstanceOf(NotFoundException);
  await expect(acknowledge(opened.sessionId, 'opened', 100001, { sourceUtcMs: 60000 })).rejects.toBeInstanceOf(ConflictException);
  const ready = await acknowledge(opened.sessionId, 'opened', 100001); expect(ready).toMatchObject({ state: 'ready', sourceUtcMs: 1000, mediaPositionMs: 1000 });
  await expect(acknowledge(opened.sessionId, 'opened', 100002)).resolves.toEqual(ready); expect(store.rows.get(opened.sessionId)?.revision).toBe(2);
});

it('pause/seek/rate follow negotiated support, source acknowledgements and bounded pause renewal', async () => {
  const { service, acknowledge, store } = fixture(); const opened = await service.open(principal, request, 100000); const ready = await acknowledge(opened.sessionId, 'opened', 100001);
  await expect(service.control(principal, { action: 'seek', sessionId: opened.sessionId, expectedRevision: ready.revision, targetUtcMs: 60000 }, 101000)).rejects.toBeInstanceOf(ConflictException);
  await expect(service.control(principal, { action: 'rate', sessionId: opened.sessionId, expectedRevision: ready.revision, rate: 4 }, 101000)).rejects.toBeInstanceOf(ConflictException);
  const pause = await service.control(principal, { action: 'pause', sessionId: opened.sessionId, expectedRevision: ready.revision }, 101000);
  expect(pause.state).toBe('ready'); expect(pause.command?.leaseExpiresAt).toBe(106000);
  const paused = await acknowledge(opened.sessionId, 'paused', 101001); expect(paused.state).toBe('paused');
  const renewed = await service.control(principal, { action: 'renew', sessionId: opened.sessionId, expectedRevision: paused.revision }, 105000); expect(renewed.leaseExpiresAt).toBe(106000);
  await acknowledge(opened.sessionId, 'paused', 105001);
  await expect(service.control(principal, { action: 'renew', sessionId: opened.sessionId, expectedRevision: store.rows.get(opened.sessionId)!.revision }, 106000)).rejects.toBeInstanceOf(ConflictException);
  expect(store.rows.get(opened.sessionId)?.state).toBe('closing');
});

it('revalidation or source/boot replacement revokes the existing source instead of switching footage', async () => {
  const { service, authority, acknowledge, store } = fixture(); const opened = await service.open(principal, request, 100000); const ready = await acknowledge(opened.sessionId, 'opened', 100001);
  jest.mocked(authority.readCapability).mockResolvedValue({ ...capability, binding: { ...capability.binding, sourceVersion: 'v2' } });
  await expect(service.control(principal, { action: 'renew', sessionId: opened.sessionId, expectedRevision: ready.revision }, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  expect(store.rows.get(opened.sessionId)).toMatchObject({ state: 'closing', capacityLeaseActive: true });
});

it('an idempotent retry after connector reboot cannot silently attach the session to the new source boot', async () => {
  const { service, authority, store } = fixture(); const opened = await service.open(principal, request, 100000);
  jest.mocked(authority.readCapability).mockResolvedValue({ ...capability, binding: { ...capability.binding, connectorBootId: '00000000-0000-4000-8000-000000000003' } });
  const value = await service.open(principal, request, 101000);
  expect(value).toMatchObject({ sessionId: opened.sessionId, state: 'closing', cleanupPending: true });
  expect(value.command?.binding.connectorBootId).toBe(uuid); expect(store.rows.size).toBe(1);
});

it('startup expiry and cleanup failures survive restart until a source confirms reader release', async () => {
  const { store, authority, service } = fixture(); const opened = await service.open(principal, request, 100000);
  expect(await service.expire(115001)).toEqual({ inspected: 1, confirmedClosed: 0, cleanupPending: 1 });
  expect(store.rows.get(opened.sessionId)).toMatchObject({ state: 'closing', capacityLeaseActive: true });
  const reader: HistoricalReaderControl = { close: jest.fn(async (command: HistoricalControlGrant) => ({ proof: 'verified-device', acknowledgement: { sessionId: command.sessionId, commandId: command.commandId, revision: command.revision, binding: command.binding, state: 'closed', readerClosed: true } })) };
  const restarted = new HistoricalSessionService(store as unknown as HistoricalSessionStore, authority, reader);
  expect(await restarted.expire(120002)).toEqual({ inspected: 1, confirmedClosed: 1, cleanupPending: 0 });
  expect(store.rows.get(opened.sessionId)).toMatchObject({ state: 'closed', capacityLeaseActive: false });
});

it('superseded opened or closed acknowledgements cannot change a newer cleanup command or release its slot', async () => {
  const { service, store } = fixture(); const opened = await service.open(principal, request, 100000); const old = opened.command!;
  await service.control(principal, { action: 'close', sessionId: opened.sessionId }, 100001);
  await expect(service.acknowledge('verified-device', { sessionId: old.sessionId, commandId: old.commandId, revision: old.revision, binding: old.binding, state: 'opened', sourceUtcMs: 0, mediaPositionMs: 0, readerClosed: false }, 100002)).rejects.toBeInstanceOf(ConflictException);
  await expect(service.acknowledge('verified-device', { sessionId: old.sessionId, commandId: old.commandId, revision: old.revision, binding: old.binding, state: 'closed', readerClosed: true }, 100003)).rejects.toBeInstanceOf(ConflictException);
  expect(store.rows.get(opened.sessionId)?.capacityLeaseActive).toBe(true);
  const current = store.rows.get(opened.sessionId)!.command;
  await service.acknowledge('verified-device', { sessionId: current.sessionId, commandId: current.commandId, revision: current.revision, binding: current.binding, state: 'closed', readerClosed: true }, 100004);
  expect(store.rows.get(opened.sessionId)?.capacityLeaseActive).toBe(false);
});

it('reports source end-of-range separately from reader failure after exact current-command release', async () => {
  const { service, acknowledge, store } = fixture();
  const opened = await service.open(principal, request, 100000);
  await expect(acknowledge(opened.sessionId, 'closed', 100001, { reason: 'end_of_range' })).resolves.toMatchObject({ state: 'closed', cleanupPending: false, reason: 'end_of_range' });
  expect(store.rows.get(opened.sessionId)?.capacityLeaseActive).toBe(false);
});

function transportRequest(command: HistoricalControlGrant): HistoricalTransportVerificationRequest {
  return { operation: command.action === 'open' ? 'offer' : 'session', command, route: 'direct', ...(command.action === 'open' ? { offerSdp: 'v=0\r\ns=offer\r\n' } : {}),
    result: { sessionId: command.sessionId, commandId: command.commandId, revision: command.revision, binding: command.binding,
      state: command.action === 'close' ? 'closed' : 'opened', readerClosed: command.action === 'close', reason: 'none', error: '', route: 'direct',
      tenantId: command.binding.tenantId, agentId: command.binding.agentId, cameraId: command.binding.cameraId,
      ...(command.action === 'close' ? {} : { sourceUtcMs: 1000, mediaPositionMs: 1000 }),
      ...(command.action === 'open' ? { sdp: 'v=0\r\ns=answer\r\n', answerType: 'answer' as const } : {}), sourceProof: 'source-signed' } };
}
it('verifies enrolled transport proof after an opened ACK advances row revision without changing dispatched command', async () => {
  const { service, authority, acknowledge } = fixture(), opened = await service.open(principal, request, 100000);
  const ready = await acknowledge(opened.sessionId, 'opened', 100001);
  expect(ready.revision).toBeGreaterThan(opened.command!.revision);
  authority.verifyTransportResult = jest.fn(async value => { if (value.result.sourceProof !== 'source-signed') throw new ForbiddenException(); });
  await expect(service.verifyTransport(principal, transportRequest(opened.command!), 100002)).resolves.toMatchObject({ accepted: true,
    commandId: opened.command!.commandId, revision: opened.command!.revision, operation: 'offer', route: 'direct' });
  expect(authority.verifyTransportResult).toHaveBeenCalled();
});
it('rejects foreign actors and never approves SDP when the current enrolled source verifier refuses it', async () => {
  const { service, authority } = fixture(), opened = await service.open(principal, request, 100000);
  authority.verifyTransportResult = jest.fn(async () => { throw new ForbiddenException(); });
  await expect(service.verifyTransport({ ...principal, subject: 'other', principalIds: ['other'] }, transportRequest(opened.command!), 100001)).rejects.toBeInstanceOf(ForbiddenException);
  await expect(service.verifyTransport(principal, transportRequest(opened.command!), 100001)).rejects.toBeInstanceOf(ForbiddenException);
});
it('rechecks the current dispatch after certificate verification so a superseding control cannot disclose an old answer', async () => {
  const { service, authority, store } = fixture(), opened = await service.open(principal, request, 100000);
  authority.verifyTransportResult = jest.fn(async () => {
    await service.control(principal, { action: 'renew', sessionId: opened.sessionId, expectedRevision: store.rows.get(opened.sessionId)!.revision }, 100002);
  });
  await expect(service.verifyTransport(principal, transportRequest(opened.command!), 100001)).rejects.toBeInstanceOf(ConflictException);
});
it('can verify exact current terminal close proof after its ACK closes the owner row without granting media access', async () => {
  const { service, authority, acknowledge, store } = fixture(), opened = await service.open(principal, request, 100000);
  await service.control(principal, { action: 'close', sessionId: opened.sessionId }, 100001);
  const command = store.rows.get(opened.sessionId)!.command;
  await acknowledge(opened.sessionId, 'closed', 100002);
  authority.verifyTransportResult = jest.fn(async () => undefined);
  await expect(service.verifyTransport(principal, transportRequest(command), 100003)).resolves.toMatchObject({ accepted: true, commandId: command.commandId, operation: 'session' });
});

function validFrameClock() {
  return { protocol: 'rtp-capture-utc-v1' as const, epochId: '00000000-0000-4000-8000-000000000001', clockRate: 90000 as const,
    sourceRtpAnchor: 100, outputRtpAnchor: 200, captureUtcAnchorMs: 1000, captureToUtcMs: 50000, maxDeltaTicks: 4410000,
    sourceBuildId: 'historical-' + 'a'.repeat(64), route: 'direct' as const, engine: { name: 'mediamtx' as const, version: '1.18.1' as const,
      sha256: 'efd7bed0530652bd58890411825b3591cca737fe813f5a4866c1a3a8ae93673a',
      configSha256: 'afd6e2b222fe5c58594a8a7fc0b975864f89eb712bc3af909c597f498788f4a2' } };
}
it('returns optional frame clock only after the current enrolled-source verifier approves the complete current dispatch', async () => {
  const { service, authority } = fixture(), opened = await service.open(principal, request, 100000), transport = transportRequest(opened.command!);
  transport.result.frameClock = validFrameClock();
  authority.verifyTransportResult = jest.fn(async () => undefined);
  const receipt = await service.verifyTransport(principal, transport, 100001);
  expect(receipt.frameClock).toEqual(transport.result.frameClock);
  expect(authority.verifyTransportResult).toHaveBeenCalledWith(expect.objectContaining({ result: expect.objectContaining({ frameClock: transport.result.frameClock }) }), 100001);
  authority.verifyTransportResult = jest.fn(async () => { throw new ForbiddenException('source signature or build denied'); });
  await expect(service.verifyTransport(principal, transport, 100001)).rejects.toBeInstanceOf(ForbiddenException);
});
it('never approves clock facts from a current close or terminal reader result', async () => {
  const { service, authority, store } = fixture(), opened = await service.open(principal, request, 100000);
  await service.control(principal, { action: 'close', sessionId: opened.sessionId }, 100001);
  const transport = transportRequest(store.rows.get(opened.sessionId)!.command); transport.result.frameClock = validFrameClock();
  authority.verifyTransportResult = jest.fn(async () => undefined);
  await expect(service.verifyTransport(principal, transport, 100002)).rejects.toBeInstanceOf(ForbiddenException);
  expect(authority.verifyTransportResult).not.toHaveBeenCalled();
});
it('withholds the verified epoch when another control supersedes its dispatch during verification', async () => {
  const { service, authority, store } = fixture(), opened = await service.open(principal, request, 100000), transport = transportRequest(opened.command!);
  transport.result.frameClock = validFrameClock();
  authority.verifyTransportResult = jest.fn(async () => {
    await service.control(principal, { action: 'renew', sessionId: opened.sessionId, expectedRevision: store.rows.get(opened.sessionId)!.revision }, 100002);
  });
  await expect(service.verifyTransport(principal, transport, 100001)).rejects.toBeInstanceOf(ConflictException);
});
