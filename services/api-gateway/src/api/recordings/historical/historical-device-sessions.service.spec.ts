import { BadGatewayException, ForbiddenException } from '@nestjs/common';
import { of } from 'rxjs';
import { HistoricalDeviceSessionsService } from './historical-device-sessions.service';
import type { RequestUser } from '../../../auth/types';
import type { HistoricalControlGrant } from '@veyviz/contracts/dist/recording-historical-session';

const id = '00000000-0000-4000-8000-000000000001';
const user: RequestUser = { sub: 'connector', tenantId: 'tenant', principalType: 'device', roles: ['device'], permissions: [], raw: {} };
const command: HistoricalControlGrant = { protocol: 'recording-historical-v1', ticketKind: 'recording_historical', principalType: 'user', subject: 'person', binding: { tenantId: 'tenant', connectorId: 'connector', agentId: 'agent', connectorBootId: id, cameraResourceId: 'canonical', cameraId: 'camera', sourceId: 'source', sourceVersion: 'v1', recorderId: 'recorder', channelId: '101' }, capabilityRevision: 1, sessionId: id, commandId: id, revision: 1, action: 'close', from: 0, to: 60000, codec: 'h264', transportPolicy: 'direct_then_turn', issuedAt: 100000, expiresAt: 130000, leaseExpiresAt: 100000 };
const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'historical-device-test'; });
afterAll(() => { if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken; });

it('requires machine identity even when an administrative human reaches the mTLS guard fallback', async () => {
  const rpc = { send: jest.fn() }, service = new HistoricalDeviceSessionsService(rpc as never);
  expect(() => service.advertise({ ...user, principalType: 'user', roles: ['admin'] }, {})).toThrow(ForbiddenException);
  await expect(service.commands({ ...user, principalType: 'client' }, 'source-proof')).rejects.toBeInstanceOf(ForbiddenException);
  expect(rpc.send).not.toHaveBeenCalled();
});
it('rejects cross-connector source acknowledgements before forwarding to the owner', () => {
  const rpc = { send: jest.fn() }, service = new HistoricalDeviceSessionsService(rpc as never);
  expect(() => service.acknowledge(user, { document: { sessionId: id, commandId: id, revision: 1, binding: { ...command.binding, connectorId: 'other' }, state: 'closed', readerClosed: true, reason: 'none' }, proof: 'source-proof' })).toThrow(ForbiddenException);
  expect(rpc.send).not.toHaveBeenCalled();
});
it('signs only the enrolled connector’s actual owner outbox command', async () => {
  const rpc = { send: jest.fn().mockReturnValue(of({ data: [command] })) }, issuer = { issueHistoricalSessionTicket: jest.fn().mockResolvedValue({ ticket: 'signed', expiresAt: new Date(130000).toISOString() }) };
  const service = new HistoricalDeviceSessionsService(rpc as never, issuer);
  await expect(service.commands(user, 'source-proof')).resolves.toEqual({ data: [{ command, access: { ticket: 'signed', expiresAt: new Date(130000).toISOString() } }] });
  expect(rpc.send).toHaveBeenCalledWith({ cmd: 'recordings.historical.source.commands' }, expect.objectContaining({ tenantId: 'tenant', connectorId: 'connector', sourceProof: 'source-proof' }));
  rpc.send.mockReturnValue(of({ data: [{ ...command, binding: { ...command.binding, tenantId: 'other' } }] }));
  await expect(service.commands(user, 'source-proof')).rejects.toBeInstanceOf(BadGatewayException);
  expect(issuer.issueHistoricalSessionTicket).toHaveBeenCalledTimes(1);
});
