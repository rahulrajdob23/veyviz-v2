import { ManualIncidentService, type ManualIncidentTransactionPort } from './manual-incident.service';
const body = { commandId: 'command', registryId: 'camera-a', summary: 'Staff observed a problem', severity: 'high' as const };
const envelope = { tenantId: 'tenant-a', internalToken: 'fixture-token', actorId: 'person', actorType: 'user' as const,
  permissionId: 'alerts.alerts.write' as const, allowedCameraIds: ['camera-a'], body };
const previousToken = process.env.INTERNAL_SERVICE_TOKEN;
const previousTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;
afterEach(() => {
  if (previousToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = previousToken;
  if (previousTokenFile === undefined) delete process.env.INTERNAL_SERVICE_TOKEN_FILE; else process.env.INTERNAL_SERVICE_TOKEN_FILE = previousTokenFile;
});
beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'fixture-token'; delete process.env.INTERNAL_SERVICE_TOKEN_FILE; });
it('passes an actor-bound deterministic digest to the required transactional owner port', async () => {
  const commit = jest.fn(async (input: Parameters<ManualIncidentTransactionPort['commit']>[0]) => ({ digest: input.digest, result: { incidentId: 'incident', eventId: 'event', manual: true as const } }));
  const service = new ManualIncidentService({ commit });
  await service.create(envelope); await service.create(envelope);
  expect(commit).toHaveBeenCalledTimes(2); expect(commit.mock.calls[0][0].digest).toBe(commit.mock.calls[1][0].digest);
  expect(commit.mock.calls[0][0]).toMatchObject({ tenantId: 'tenant-a', actorId: 'person', registryId: 'camera-a', allowedCameraIds: ['camera-a'], commandId: 'command' });
  await service.create({ ...envelope, actorId: 'other-person' });
  expect(commit.mock.calls[2][0].digest).not.toBe(commit.mock.calls[0][0].digest);
});
it('rejects forged actor, wrong camera, bad token and missing owner before any port write', async () => {
  const commit = jest.fn(); const service = new ManualIncidentService({ commit });
  await expect(service.create({ ...envelope, actorType: 'device' })).rejects.toThrow();
  await expect(service.create({ ...envelope, allowedCameraIds: ['camera-b'] })).rejects.toThrow();
  await expect(service.create({ ...envelope, internalToken: 'wrong' })).rejects.toThrow();
  await expect(new ManualIncidentService().create(envelope)).rejects.toThrow('Manual incident owner is unavailable');
  expect(commit).not.toHaveBeenCalled();
});
it('refuses a conflicting receipt rather than returning another command outcome', async () => {
  const service = new ManualIncidentService({ commit: jest.fn().mockResolvedValue({ digest: 'different', result: { incidentId: 'other', eventId: 'other', manual: true } }) });
  await expect(service.create(envelope)).rejects.toThrow('Manual incident command conflict');
});