import { BadGatewayException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { of } from 'rxjs';
import type { RequestUser } from '../../../auth/types';
import type { HistoricalControlGrant } from '@veyviz/contracts/dist/recording-historical-session';
import { HistoricalSessionsService } from './historical-sessions.service';
import { historicalTicketClaims } from './historical-ticket-claims';

const sessionId = '00000000-0000-4000-8000-000000000001';
const commandId = '00000000-0000-4000-8000-000000000002';
const user: RequestUser = { sub: 'person', tenantId: 'tenant', principalType: 'user', roles: ['viewer'], permissions: [], raw: {} };
const input = { cameraResourceId: 'canonical', sourceId: 'source', sourceVersion: 'v1', from: 0, to: 60000, idempotencyKey: sessionId, acceptedCodecs: ['h264'] };
const grant: HistoricalControlGrant = { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'person', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: sessionId, cameraResourceId: 'canonical', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, capabilityRevision: 1, sessionId, commandId, revision: 1, action: 'open', from: 0, to: 60000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: 100000, expiresAt: 130000, leaseExpiresAt: 130000 };
const result = () => ({ sessionId, revision: 1, state: 'opening', cleanupPending: false, leaseExpiresAt: 130000, from: 0, to: 60000, sourceId: 'source', sourceVersion: 'v1', cameraResourceId: 'canonical', seek: true, pause: true, rates: [1], command: grant });
const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'historical-contract-fixture'; });
afterAll(() => { if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken; });

it('capability discovery is metadata-only and old connector capability is an honest unavailable result', async () => {
  const rpc = { send: jest.fn().mockReturnValue(of({ available: false, reason: 'connector_update_required' })) };
  await expect(new HistoricalSessionsService(rpc as never).capability('tenant', user, undefined, input)).resolves.toEqual({ available: false, reason: 'connector_update_required' });
  expect(rpc.send).toHaveBeenCalledWith({ cmd: 'recordings.historical.capability' }, expect.objectContaining({ tenantId: 'tenant', principal: expect.objectContaining({ subject: 'person', principalType: 'user' }), request: input }));
});
it('uses actual passive source discovery and rejects owner metadata from another camera or interval', async () => {
  const source = { protocol: 'recording-historical-v1', cameraResourceId: 'canonical', sourceId: 'actual-source', sourceVersion: 'v1', available: true, from: 0, to: 60000,
    maxRangeMs: 60000, seek: true, pause: false, maxPauseMs: 0, rates: [1], codecs: ['h264'], routes: ['direct', 'turn'], expiresAt: 130000 };
  const rpc = { send: jest.fn().mockReturnValue(of({ sources: [source] })) }, service = new HistoricalSessionsService(rpc as never);
  await expect(service.sources('tenant', user, undefined, { cameraResourceId: 'canonical', from: 0, to: 60000 })).resolves.toEqual({ sources: [source] });
  expect(rpc.send).toHaveBeenCalledWith({ cmd: 'recordings.historical.sources' }, expect.objectContaining({ principal: expect.objectContaining({ principalType: 'user', subject: 'person' }) }));
  rpc.send.mockReturnValue(of({ sources: [{ ...source, cameraResourceId: 'other' }] }));
  await expect(service.sources('tenant', user, undefined, { cameraResourceId: 'canonical', from: 0, to: 60000 })).rejects.toBeInstanceOf(BadGatewayException);
});

it('refuses opening without the configured existing signer before it can reserve a reader', async () => {
  const rpc = { send: jest.fn() };
  await expect(new HistoricalSessionsService(rpc as never).open('tenant', user, undefined, input)).rejects.toBeInstanceOf(ServiceUnavailableException);
  expect(rpc.send).not.toHaveBeenCalled();
});

it('denies machine and cross-tenant actors and refuses foreign owner grant before signing', async () => {
  const rpc = { send: jest.fn().mockReturnValue(of({ ...result(), command: { ...grant, subject: 'other' } })) };
  const issuer = { issueHistoricalSessionTicket: jest.fn() }; const service = new HistoricalSessionsService(rpc as never, issuer);
  await expect(service.open('tenant', { ...user, principalType: 'client' }, undefined, input)).rejects.toBeInstanceOf(ForbiddenException);
  await expect(service.open('other', user, undefined, input)).rejects.toBeInstanceOf(ForbiddenException);
  await expect(service.open('tenant', user, undefined, input)).rejects.toBeInstanceOf(BadGatewayException); expect(issuer.issueHistoricalSessionTicket).not.toHaveBeenCalled();
});

it('returns only the exact historical assertion and target, without an HTTP or Live fallback', async () => {
  const rpc = { send: jest.fn().mockReturnValue(of(result())) }; const issuer = { issueHistoricalSessionTicket: jest.fn().mockResolvedValue({ ticket: 'signed-historical', expiresAt: new Date(130000).toISOString() }) };
  const opened = await new HistoricalSessionsService(rpc as never, issuer).open('tenant', user, undefined, input);
  expect(issuer.issueHistoricalSessionTicket).toHaveBeenCalledWith(grant); expect(opened).toMatchObject({ sessionId, access: { ticket: 'signed-historical' }, target: { connectorId: 'connector', sourceId: 'source', commandId, action: 'open' } });
  expect(opened).toHaveProperty('command', grant); expect(opened).not.toHaveProperty('url');
});

it('an authenticated former reader can request bound cleanup without receiving another media grant', async () => {
  const rpc = { send: jest.fn().mockReturnValue(of({ ...result(), state: 'closing', cleanupPending: true, command: { ...grant, action: 'close', leaseExpiresAt: 100000 } })) };
  const value = await new HistoricalSessionsService(rpc as never).control('tenant', user, undefined, { action: 'close', sessionId });
  expect(value).toMatchObject({ state: 'closing', cleanupPending: true }); expect(value).not.toHaveProperty('command'); expect(value).not.toHaveProperty('access');
});

it('reuses the established signer with a distinct historical audience, single command JTI and thirty-second clock', () => {
  expect(historicalTicketClaims(grant, 100000)).toMatchObject({ audience: 'veyviz-recording-historical:tenant:connector', subject: 'person', jti: commandId, issuedAt: 100, expiresAt: 130 });
  expect(() => historicalTicketClaims(grant, 130000)).toThrow('clock');
  expect(() => historicalTicketClaims({ ...grant, issuedAt: 100001 }, 100001)).toThrow('clock');
});

const transport = () => ({ operation: 'offer', command: grant, route: 'direct', offerSdp: 'v=0\r\ns=offer\r\n', result: {
  sessionId, commandId, revision: grant.revision, binding: grant.binding, state: 'opened', readerClosed: false, reason: 'none',
  sourceUtcMs: 1000, mediaPositionMs: 1000, error: '', route: 'direct', tenantId: grant.binding.tenantId, agentId: grant.binding.agentId,
  cameraId: grant.binding.cameraId, sdp: 'v=0\r\ns=answer\r\n', answerType: 'answer', sourceProof: 'enrolled-source-proof',
} });
it('forwards transport verification only under the actual human actor and requires the exact owner receipt', async () => {
  const receipt = { accepted: true, sessionId, commandId, revision: grant.revision, route: 'direct', operation: 'offer' };
  const rpc = { send: jest.fn().mockReturnValue(of(receipt)) }, service = new HistoricalSessionsService(rpc as never);
  await expect(service.verifyTransport('tenant', user, 'source-ip', sessionId, transport())).resolves.toEqual(receipt);
  expect(rpc.send).toHaveBeenCalledWith({ cmd: 'recordings.historical.transport-result.verify' }, expect.objectContaining({
    tenantId: 'tenant', principal: expect.objectContaining({ subject: 'person', principalType: 'user', sourceIp: 'source-ip' }), request: transport(),
  }));
  rpc.send.mockReturnValue(of({ ...receipt, commandId: sessionId }));
  await expect(service.verifyTransport('tenant', user, undefined, sessionId, transport())).rejects.toBeInstanceOf(BadGatewayException);
});
it('denies machine callers and a mismatched human/session before forwarding private transport SDP', async () => {
  const rpc = { send: jest.fn() }, service = new HistoricalSessionsService(rpc as never);
  await expect(service.verifyTransport('tenant', { ...user, principalType: 'device' }, undefined, sessionId, transport())).rejects.toBeInstanceOf(ForbiddenException);
  await expect(service.verifyTransport('tenant', user, undefined, commandId, transport())).rejects.toBeInstanceOf(ForbiddenException);
  await expect(service.verifyTransport('tenant', { ...user, sub: 'other' }, undefined, sessionId, transport())).rejects.toBeInstanceOf(ForbiddenException);
  expect(rpc.send).not.toHaveBeenCalled();
});

it('returns only the owner-approved optional epoch and rejects another epoch substituted into the receipt', async () => {
  const frameClock = { protocol: 'rtp-capture-utc-v1', epochId: sessionId, clockRate: 90000,
    sourceRtpAnchor: 100, outputRtpAnchor: 200, captureUtcAnchorMs: 1000, captureToUtcMs: 50000, maxDeltaTicks: 4410000,
    sourceBuildId: 'historical-' + 'a'.repeat(64), route: 'direct', engine: { name: 'mediamtx', version: '1.18.1',
      sha256: 'efd7bed0530652bd58890411825b3591cca737fe813f5a4866c1a3a8ae93673a',
      configSha256: 'afd6e2b222fe5c58594a8a7fc0b975864f89eb712bc3af909c597f498788f4a2' } };
  const body = { ...transport(), result: { ...transport().result, frameClock } };
  const receipt = { accepted: true, sessionId, commandId, revision: grant.revision, route: 'direct', operation: 'offer' };
  const rpc = { send: jest.fn().mockReturnValue(of({ ...receipt, frameClock })) }, service = new HistoricalSessionsService(rpc as never);
  await expect(service.verifyTransport('tenant', user, undefined, sessionId, body)).resolves.toEqual({ ...receipt, frameClock });
  rpc.send.mockReturnValue(of(receipt));
  await expect(service.verifyTransport('tenant', user, undefined, sessionId, body)).resolves.toEqual(receipt);
  rpc.send.mockReturnValue(of({ ...receipt, frameClock: { ...frameClock, epochId: commandId } }));
  await expect(service.verifyTransport('tenant', user, undefined, sessionId, body)).rejects.toBeInstanceOf(BadGatewayException);
});
