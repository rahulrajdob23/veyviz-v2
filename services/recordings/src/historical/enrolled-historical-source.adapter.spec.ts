import { ConflictException, ForbiddenException } from '@nestjs/common';
import { createHash, generateKeyPairSync, sign, X509Certificate } from 'node:crypto';
import type { HistoricalSourceCapability } from '@veyviz/contracts/dist/recording-historical-session';
import { EnrolledHistoricalSourceAdapter } from './enrolled-historical-source.adapter';
import type { HistoricalTransportVerificationRequest } from '@veyviz/contracts/dist/recording-historical-session';

jest.mock('node:crypto', () => ({ ...jest.requireActual('node:crypto'), X509Certificate: jest.fn() }));
const uuid = '00000000-0000-4000-8000-000000000001';
const capability: HistoricalSourceCapability = { protocol: 'recording-historical-v1', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: uuid, cameraResourceId: 'canonical', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, buildId: 'build', revision: 1, observedAt: 100000, expiresAt: 125000, available: true, from: 0, to: 60000, maxRangeMs: 60000, maxSessions: 1, seek: true, pause: false, maxPauseMs: 0, rates: [1], codecs: ['h264'], routes: ['direct', 'turn'], livePriority: true };
const principal = { tenantId: 'tenant', subject: 'person', principalType: 'user' as const, principalIds: ['person'] };
const request = { cameraResourceId: 'canonical', sourceId: 'source', sourceVersion: 'v1', from: 0, to: 60000, idempotencyKey: uuid, acceptedCodecs: ['h264' as const] };
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
function proof(document: unknown, kind = 'capability', extra = {}, key = keys.privateKey) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'veyviz-recording-source+jwt' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ kind, tenantId: 'tenant', connectorId: 'connector', issuedAt: 100000, expiresAt: 125000, nonce: uuid, document, ...extra })).toString('base64url');
  return `${header}.${payload}.${sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), key).toString('base64url')}`;
}
function fixture() {
  const chain = (value: unknown) => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(value) }) });
  const sources = { findOneAndUpdate: jest.fn(() => chain({})), findOne: jest.fn(() => chain({ capability, sourceProof: proof(capability) })),
    find: jest.fn(() => ({ sort: () => ({ limit: () => chain([{ capability, sourceProof: proof(capability) }]) }) })),
    deleteMany: jest.fn(() => ({ exec: jest.fn().mockResolvedValue({ deletedCount: 2 }) })) };
  const sessions = { activeTenant: jest.fn().mockResolvedValue([] as unknown[]), activeConnector: jest.fn().mockResolvedValue([] as unknown[]), find: jest.fn() };
  const purge = { assertPurgeAllowed: jest.fn().mockResolvedValue(undefined), assertTenantWriteAllowed: jest.fn().mockResolvedValue(undefined) };
  const writes = { withActiveWrite: jest.fn(async (_tenant: string, _site: string, write: (session?: unknown) => Promise<unknown>) => write()) };
  const service = new EnrolledHistoricalSourceAdapter(sources as never, sessions as never, purge as never, writes as never);
  const device = { tenantId: 'tenant', deviceId: 'connector', status: 'active', agents: ['agent'], cameras: [{ agentId: 'agent', cameraId: 'camera' }] };
  const rpc = jest.spyOn(service as never as { rpc: (...args: unknown[]) => Promise<unknown> }, 'rpc').mockImplementation(async (_owner, command) => {
    if (command === 'device.get') return { data: device };
    if (command === 'device.certificate.active') return { data: { certificatePem: 'test-certificate' } };
    if (command === 'cameras.list') return { data: [{ id: 'canonical', tenantId: 'tenant', cameraId: 'camera', agentId: 'agent', siteId: 'site' }], meta: { page: 1, limit: 2 } };
    if (command === 'sites.list') return { data: [{ id: 'site', tenantId: 'tenant', status: 'active' }] };
    if (command === 'iam.allowed_cameras.resolve') return { data: ['canonical'] };
    throw new Error('unexpected owner call');
  });
  return { service, sources, sessions, purge, device, rpc };
}
beforeEach(() => { (X509Certificate as unknown as jest.Mock).mockImplementation(() => ({ validFrom: new Date(0).toISOString(), validTo: new Date(200000).toISOString(), publicKey: keys.publicKey })); });

it('verifies actual enrolled-key signature, active mappings, canonical site and current read authority', async () => {
  const { service, rpc } = fixture();
  await expect(service.advertise(proof(capability), capability, 101000)).resolves.toEqual({ accepted: true, expiresAt: 125000 });
  await expect(service.readCapability(principal, request, 101000)).resolves.toEqual(capability);
  expect(rpc).toHaveBeenCalledWith('iam', 'iam.allowed_cameras.resolve', expect.objectContaining({ tenantId: 'tenant', body: expect.objectContaining({ permissionId: 'recording.files.read', cameras: [{ cameraId: 'canonical', siteId: 'site' }] }) }));
});
it('does not accept an internal token or a signed different source/tenant/purpose/expired proof', async () => {
  const { service, sources } = fixture();
  for (const token of ['mesh-token', proof({ ...capability, buildId: 'different' }), proof(capability, 'acknowledgement'), proof(capability, 'capability', { tenantId: 'other' }), proof(capability, 'capability', { expiresAt: 100001 })]) {
    await expect(service.advertise(token, capability, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  }
  const valid = proof(capability); const altered = valid.slice(0, -4) + 'AAAA';
  await expect(service.advertise(altered, capability, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  expect(sources.findOneAndUpdate).not.toHaveBeenCalled();
});
it('refuses unknown source authority, removed mappings, and archived sites before admitting playback', async () => {
  const { service, device, rpc } = fixture(); device.cameras = [];
  await expect(service.readCapability(principal, request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  expect(rpc).not.toHaveBeenCalledWith('iam', expect.anything(), expect.anything());
});
it('cannot overwrite a newer advertised observation through delayed replay', async () => {
  const { service, sources } = fixture(); sources.findOneAndUpdate.mockImplementationOnce(() => ({ lean: () => ({ exec: jest.fn().mockRejectedValue({ code: 11000 }) }) }));
  await expect(service.advertise(proof(capability), capability, 101000)).rejects.toBeInstanceOf(ConflictException);
  expect(sources.findOneAndUpdate).toHaveBeenCalledWith(expect.objectContaining({ $or: expect.arrayContaining([{ observedAt: { $lt: 100000 } }]) }), expect.anything(), expect.anything());
});
it('polls the durable per-connector outbox only with an enrolled signed poll, not with capability proof', async () => {
  const { service, sessions } = fixture(); const document = { tenantId: 'tenant', connectorId: 'connector' };
  await expect(service.commands('tenant', 'connector', proof(capability), 101000)).rejects.toBeInstanceOf(ForbiddenException);
  await expect(service.commands('tenant', 'connector', proof(document, 'poll'), 101000)).resolves.toEqual({ data: [] });
  expect(sessions.activeConnector).toHaveBeenCalledWith('tenant', 'connector');
});
it('preserves source metadata while any reader awaits physical closure and requires fresh purge permission', async () => {
  const { service, sessions, sources, purge } = fixture(); sessions.activeTenant.mockResolvedValueOnce([{}]);
  await expect(service.purgeSources('tenant', 'purge')).rejects.toBeInstanceOf(ConflictException);
  expect(sources.deleteMany).not.toHaveBeenCalled();
  await expect(service.purgeSources('tenant', 'purge')).resolves.toBe(2);
  expect(purge.assertPurgeAllowed).toHaveBeenCalledWith('tenant', 'purge'); expect(sources.deleteMany).toHaveBeenCalledWith({ tenantId: 'tenant' });
});
it('discovers only actual signed observations and clips metadata to the authorized canonical camera interval', async () => {
  const { service, sources, rpc } = fixture();
  const result = await service.discover(principal, { cameraResourceId: 'canonical', from: 1000, to: 50000 }, 101000);
  expect(result.sources).toEqual([expect.objectContaining({ protocol: 'recording-historical-v1', cameraResourceId: 'canonical', sourceId: 'source', sourceVersion: 'v1', from: 1000, to: 50000 })]);
  expect(result.sources[0]).not.toHaveProperty('binding'); expect(result.sources[0]).not.toHaveProperty('sourceProof');
  expect(sources.find).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant', cameraResourceId: 'canonical' }));
  expect(rpc.mock.calls.findIndex(call => call[1] === 'iam.allowed_cameras.resolve')).toBeLessThan(rpc.mock.calls.findIndex(call => call[1] === 'device.get'));
});
it('does not disclose source inventory to an actor denied current recording read access', async () => {
  const { service, sources, rpc } = fixture();
  const original = rpc.getMockImplementation()!;
  rpc.mockImplementation(async (...args) => args[1] === 'iam.allowed_cameras.resolve' ? { data: [] } : original(...args));
  await expect(service.discover(principal, { cameraResourceId: 'canonical', from: 0, to: 50000 }, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  expect(sources.find).not.toHaveBeenCalled();
});
it('omits revoked signed observations instead of exposing stale metadata or hiding a replacement source', async () => {
  const { service, device } = fixture(); device.cameras = [];
  await expect(service.discover(principal, { cameraResourceId: 'canonical', from: 0, to: 50000 }, 101000)).resolves.toEqual({ sources: [] });
});

function transportFixture() {
  const command = { protocol: 'recording-historical-v1' as const, ticketKind: 'recording_historical' as const, principalType: 'user' as const,
    subject: 'person', binding: capability.binding, capabilityRevision: 1, sessionId: uuid, commandId: uuid, revision: 1, action: 'open' as const,
    from: 0, to: 60000, codec: 'h264' as const, transportPolicy: 'direct_then_turn' as const, issuedAt: 100000, expiresAt: 130000, leaseExpiresAt: 130000 };
  const offerSdp = 'v=0\r\ns=original-offer\r\n', sdp = 'v=0\r\ns=actual-source-answer\r\n';
  const fields = { sessionId: uuid, commandId: uuid, revision: 1, binding: command.binding, state: 'opened' as const, readerClosed: false,
    reason: 'none' as const, sourceUtcMs: 1000, mediaPositionMs: 1000, error: '', route: 'direct' as const, tenantId: 'tenant', agentId: 'agent', cameraId: 'camera' };
  const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
  const document = { ...fields, operation: 'offer' as const, offerSdpSha256: hash(offerSdp), answerSdpSha256: hash(sdp), answerType: 'answer' as const };
  const request: HistoricalTransportVerificationRequest = { command, operation: 'offer', route: 'direct', offerSdp,
    result: { ...fields, sdp, answerType: 'answer', sourceProof: proof(document, 'transport-result') } };
  return { request, document };
}
it('verifies current enrolled source signature over original offer and exact answer digests before approving transport', async () => {
  const { service, rpc } = fixture(), { request } = transportFixture();
  await expect(service.verifyTransportResult(request, 101000)).resolves.toBeUndefined();
  expect(rpc).toHaveBeenCalledWith('device', 'device.certificate.active', { tenantId: 'tenant', id: 'connector' });
});
it.each(['offer', 'answer', 'route', 'revision', 'binding'] as const)('rejects an altered transport %s even when the broker echo looks correctly scoped', async field => {
  const { service } = fixture(), { request } = transportFixture();
  if (field === 'offer') request.offerSdp = (request.offerSdp ?? '') + 'a=changed\r\n';
  if (field === 'answer') request.result.sdp = (request.result.sdp ?? '') + 'a=changed\r\n';
  if (field === 'route') { request.route = 'turn'; request.result.route = 'turn'; }
  if (field === 'revision') { request.command.revision = 2; request.result.revision = 2; }
  if (field === 'binding') { request.command.binding = { ...request.command.binding, channelId: 'other' }; request.result.binding = request.command.binding; }
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});
it('rejects a same-agent device signature that does not belong to the designated enrolled connector', async () => {
  const { service } = fixture(), { request, document } = transportFixture(), other = generateKeyPairSync('rsa', { modulusLength: 2048 });
  request.result.sourceProof = proof(document, 'transport-result', {}, other.privateKey);
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});
it('rejects proof predating or outliving the exact dispatched media lease', async () => {
  const { service } = fixture(), { request, document } = transportFixture();
  request.command.leaseExpiresAt = 120000;
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  request.command.leaseExpiresAt = 130000;
  request.result.sourceProof = proof(document, 'transport-result', { issuedAt: 99999 });
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});

function frameClockFixture() {
  return { protocol: 'rtp-capture-utc-v1' as const, epochId: uuid, clockRate: 90000 as const,
    sourceRtpAnchor: 10, outputRtpAnchor: 20, captureUtcAnchorMs: 1000, captureToUtcMs: 50000, maxDeltaTicks: 4410000,
    sourceBuildId: 'historical-' + 'a'.repeat(64), route: 'direct' as const, engine: { name: 'mediamtx' as const, version: '1.18.1' as const,
      sha256: 'efd7bed0530652bd58890411825b3591cca737fe813f5a4866c1a3a8ae93673a',
      configSha256: 'afd6e2b222fe5c58594a8a7fc0b975864f89eb712bc3af909c597f498788f4a2' } };
}
function mappedTransportFixture() {
  const f = fixture(), { request, document } = transportFixture(), frameClock = frameClockFixture();
  const advertised = { ...capability, buildId: frameClock.sourceBuildId };
  f.sources.findOne.mockImplementation(() => ({ lean: () => ({ exec: jest.fn().mockResolvedValue({ capability: advertised, sourceProof: proof(advertised) }) }) }));
  request.result.frameClock = frameClock;
  request.result.sourceProof = proof({ ...document, frameClock }, 'transport-result');
  return { ...f, request, document, frameClock, advertised };
}
it('verifies the complete nested frame epoch against the current enrolled signature, advertised build and recognized runtime profile', async () => {
  const { service, request } = mappedTransportFixture();
  await expect(service.verifyTransportResult(request, 101000)).resolves.toBeUndefined();
});
it.each(['epochId', 'sourceRtpAnchor', 'outputRtpAnchor', 'captureUtcAnchorMs'] as const)('rejects frame clock %s tampering covered by the source result signature', async key => {
  const { service, request } = mappedTransportFixture();
  if (key === 'epochId') request.result.frameClock!.epochId = '00000000-0000-4000-8000-000000000002';
  else request.result.frameClock![key] += 1;
  if (key === 'captureUtcAnchorMs') request.result.frameClock!.maxDeltaTicks -= 90;
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});
it.each(['build', 'revision', 'binding', 'expired', 'unavailable', 'range', 'route', 'codec'] as const)('rejects frame clock with a signed current capability that changed %s', async change => {
  const { service, request, sources, advertised } = mappedTransportFixture();
  const next = structuredClone(advertised);
  if (change === 'build') next.buildId = 'historical-' + 'b'.repeat(64);
  if (change === 'revision') next.revision += 1;
  if (change === 'binding') next.binding = { ...next.binding, connectorBootId: '00000000-0000-4000-8000-000000000002' };
  if (change === 'expired') next.expiresAt = 101000;
  if (change === 'unavailable') next.available = false;
  if (change === 'range') next.from = 1001;
  if (change === 'route') next.routes = ['turn'];
  if (change === 'codec') next.codecs = ['vp9'];
  sources.findOne.mockImplementation(() => ({ lean: () => ({ exec: jest.fn().mockResolvedValue({ capability: next, sourceProof: proof(next) }) }) }));
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});
it.each(['engine', 'profile', 'bounds', 'closed', 'error'] as const)('rejects signed frame clock with invalid %s without forwarding cleanup or unsupported runtime facts', async change => {
  const { service, request, document, frameClock } = mappedTransportFixture();
  if (change === 'engine') frameClock.engine.sha256 = '0'.repeat(64);
  if (change === 'profile') frameClock.engine.configSha256 = '0'.repeat(64);
  if (change === 'bounds') { frameClock.captureToUtcMs = 60001; frameClock.maxDeltaTicks = 5310090; }
  if (change === 'closed') { request.result.state = 'closed'; request.result.readerClosed = true; }
  if (change === 'error') request.result.error = 'source_unavailable';
  request.result.sourceProof = proof({ ...document, frameClock, state: request.result.state, readerClosed: request.result.readerClosed, error: request.result.error }, 'transport-result');
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});

it('rechecks the source observation after cryptographic verification and denies a newly superseding build', async () => {
  const { service, request, sources, advertised } = mappedTransportFixture();
  const next = { ...advertised, buildId: 'historical-' + 'b'.repeat(64) }; let reads = 0;
  sources.findOne.mockImplementation(() => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(++reads === 1 ?
    { capability: advertised, sourceProof: proof(advertised) } : { capability: next, sourceProof: proof(next) }) }) }));
  await expect(service.verifyTransportResult(request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  expect(reads).toBe(2);
});
it('denies an optional map when its current source observation disappears or codec is not H264', async () => {
  const first = mappedTransportFixture(); first.sources.findOne.mockImplementation(() => ({ lean: () => ({ exec: jest.fn().mockResolvedValue(null) }) }));
  await expect(first.service.verifyTransportResult(first.request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
  const second = mappedTransportFixture(); second.request.command.codec = 'h265';
  await expect(second.service.verifyTransportResult(second.request, 101000)).rejects.toBeInstanceOf(ForbiddenException);
});
