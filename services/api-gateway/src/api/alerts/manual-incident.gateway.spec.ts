jest.mock('../../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { ManualIncidentInputSchema } from '@veyviz/contracts/dist/manual-incident-v1';
import { AlertsService } from './alerts.service';

const input = { commandId: 'command', registryId: 'camera-a', summary: 'Staff observed a problem', severity: 'high' as const };
const actor = { sub: 'person', tenantId: 'tenant-a', principalType: 'user' as const, roles: ['viewer'], permissions: ['alerts.alerts.write'], raw: {} };
const client = jest.mocked(createInternalTcpClient);
const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
const previousTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
afterEach(() => {
  if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  if (previousTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousTokenFile;
});
beforeEach(() => { jest.clearAllMocks(); delete process.env.INTERNAL_SERVICE_TOKEN_FILE; process.env.INTERNAL_SERVICE_TOKEN = 'fixture-token'; });
it('forwards a verified human and the current explicit write camera scope', async () => {
  const send = jest.fn().mockReturnValue(of({ incidentId: 'incident', eventId: 'event', manual: true }));
  client.mockReturnValue({ send } as never);
  const scopes = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-a']) };
  const service = new AlertsService(scopes as never, { currentLocale: () => 'en' } as never, {} as never);
  await expect(service.createManualIncident(input, 'tenant-a', actor)).resolves.toEqual({ incidentId: 'incident', eventId: 'event', manual: true });
  expect(send).toHaveBeenCalledWith({ cmd: 'alerts.incidents.manual.create.v1' }, expect.objectContaining({ tenantId: 'tenant-a', actorId: 'person', actorType: 'user', permissionId: 'alerts.alerts.write', allowedCameraIds: ['camera-a'], body: input }));
});
it('denies foreign camera, tenant and machine actors before the owner call', async () => {
  const send = jest.fn(); client.mockReturnValue({ send } as never);
  const service = new AlertsService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera-b']) } as never, { currentLocale: () => 'en' } as never, {} as never);
  await expect(service.createManualIncident(input, 'tenant-a', actor)).rejects.toThrow();
  await expect(service.createManualIncident(input, 'tenant-b', actor)).rejects.toThrow();
  await expect(service.createManualIncident(input, 'tenant-a', { ...actor, principalType: 'client' } as never)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it('rejects client-supplied actor, tenant and camera-scope assertions', () => {
  for (const extra of [{ actorId: 'forged' }, { tenantId: 'foreign' }, { allowedCameraIds: ['camera-a'] }])
    expect(ManualIncidentInputSchema.safeParse({ ...input, ...extra }).success).toBe(false);
});