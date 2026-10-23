import { AlertsDomainService } from './alerts.service';
import { AlertsDomainController } from './alerts.controller';
import { AlertsIncidentChangesService } from '../../services/alerts-incident-changes.service';

const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'internal-history-test'; });
afterAll(() => { if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = originalToken; });
function domain(owner: any) {
  return new AlertsDomainService({} as any, {} as any, {} as any, {} as any, {} as any,
    undefined, undefined, undefined, undefined, owner);
}
const request = { tenantId: 'tenant-a', siteId: 'site-a', cameraIds: ['camera-a'], timezone: 'UTC',
  from: Date.parse('2026-07-09T00:00:00Z'), to: Date.parse('2026-10-01T00:00:00Z'), expectedRevision: 4 };
it.each([undefined, 'wrong'])('refuses invalid internal token %s before reading the owner', async internalToken => {
  const owner = { readDailyHistory: jest.fn() };
  await expect(domain(owner).incidentDailyHistory({ ...request, internalToken })).rejects.toThrow('invalid internal token');
  expect(owner.readDailyHistory).not.toHaveBeenCalled();
});
it('binds the internal handler and passes only exact scope and cut to the owner', async () => {
  const owner = { readDailyHistory: jest.fn(async () => ({ status: 'unavailable', reason: 'history_coverage_unavailable' })) };
  const controller = new AlertsDomainController(domain(owner));
  await expect(controller.incidentDailyHistory({ ...request, internalToken: 'internal-history-test' })).resolves.toEqual({
    status: 'unavailable', reason: 'history_coverage_unavailable' });
  expect(owner.readDailyHistory).toHaveBeenCalledWith(request);
});
it.each(['America/New_York', 'Asia/Kolkata'])('accepts exactly 84 %s calendar days at the owner boundary', async timezone => {
  const window = timezone === 'America/New_York' ? { from: Date.parse('2026-01-01T05:00:00Z'), to: Date.parse('2026-03-26T04:00:00Z') } :
    { from: Date.parse('2025-12-31T18:30:00Z'), to: Date.parse('2026-03-25T18:30:00Z') };
  const session = { withTransaction: async (fn: () => Promise<unknown>) => fn(), endSession: jest.fn() };
  const query: any = { session: () => query, lean: () => query, exec: async () => ({ revision: 4 }) };
  const owner = new AlertsIncidentChangesService({} as any, { findOne: () => query } as any,
    { db: { startSession: async () => session } } as any);
  expect(await owner.readDailyHistory({ ...request, timezone, ...window }))
    .toMatchObject({ status: 'unavailable', reason: 'history_coverage_unavailable' });
  expect(session.endSession).toHaveBeenCalledTimes(1);
});
