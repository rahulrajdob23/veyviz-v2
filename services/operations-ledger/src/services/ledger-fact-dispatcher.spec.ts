jest.mock('../common/internal-tcp-client', () => ({ createInternalTcpClient: jest.fn() }));
jest.mock('@veyviz/shared/dist/domain/adaptive-poller', () => ({ startAdaptivePoller: jest.fn(() => ({ stop: jest.fn() })) }));
jest.mock('node:fs', () => ({ ...jest.requireActual('node:fs'), readFileSync: jest.fn(() => 'test-token') }));
import { of } from 'rxjs';
import { createInternalTcpClient } from '../common/internal-tcp-client';
import { LedgerFactDispatcher } from './ledger-fact-dispatcher';

const opening = { ruleId: 'rule-a', episodeId: 'episode-a', registryId: 'camera-a', openingAlertId: 'alert-a', sourceEventId: 'source-a' };
function fixture(candidates: any[], current: any = candidates[0]) {
  const now = new Date(10);
  const row = { _id: 'row', tenantId: 'tenant-a', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1', idempotencyKey: 'fact-a',
    envelope: { tenantId: 'tenant-a', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1', cameraId: 'camera-a', sourceEventIds: ['source-a'], actorId: 'human-a', taskVersion: 2, action: 'resolve', occurredAt: 10, evidenceRefs: {} } };
  const outbox = { findOneAndUpdate: jest.fn(() => ({ lean() { return this; }, exec: async () => row })), updateOne: jest.fn(async () => ({ modifiedCount: 1 })) };
  const projections = { find: jest.fn(() => ({ limit() { return this; }, maxTimeMS() { return this; }, lean() { return this; }, exec: async () => candidates })),
    findOne: jest.fn(() => ({ maxTimeMS() { return this; }, lean() { return this; }, exec: async () => current })) };
  const send = jest.fn(() => of({ accepted: true, tenantId: 'tenant-a', factId: 'fact-a', incidentId: 'incident-a', revision: 1 }));
  const service = new LedgerFactDispatcher(outbox as never, projections as never) as any;
  service.client = { send };
  process.env.LEDGER_FACT_INTERNAL_TOKEN_FILE = 'fixture';
  return { service, projections, outbox, send, now };
}
const candidate = { _id: 'projection', tenantId: 'tenant-a', incidentId: 'incident-a', cameraId: 'camera-a', payloadDigest: 'digest', event: { opening } };
describe('Ledger fact projection lookup', () => {
  it('never constructs a fact client when Alerts TLS is disabled', async () => {
    const previous = process.env.ALERTS_SERVICE_TLS_ENABLED;
    const client = { close: jest.fn() };
    (createInternalTcpClient as jest.Mock).mockClear().mockReturnValue(client);
    const f = fixture([candidate]); f.service.client = undefined;
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'false'; f.service.onModuleInit();
    expect(createInternalTcpClient).not.toHaveBeenCalled();
    process.env.ALERTS_SERVICE_TLS_ENABLED = 'true'; f.service.onModuleInit();
    expect(createInternalTcpClient).toHaveBeenCalledWith(expect.objectContaining({ defaultHost: 'alerts-service', tlsEnabledEnvKeys: ['ALERTS_SERVICE_TLS_ENABLED'] }));
    await f.service.onModuleDestroy();
    if (previous === undefined) delete process.env.ALERTS_SERVICE_TLS_ENABLED; else process.env.ALERTS_SERVICE_TLS_ENABLED = previous;
  });
  it('does not publish when there is no committed outbox row or its scope is inconsistent', async () => {
    const missing = fixture([candidate]);
    missing.outbox.findOneAndUpdate.mockReturnValueOnce({ lean() { return this; }, exec: async () => null } as any);
    expect(await missing.service.dispatchOne(missing.now)).toBe(false);
    expect(missing.send).not.toHaveBeenCalled();
    const forged = fixture([candidate]);
    forged.outbox.findOneAndUpdate.mockReturnValueOnce({ lean() { return this; }, exec: async () => ({ _id: 'row', tenantId: 'tenant-a', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1', envelope: { tenantId: 'tenant-b', eventId: 'event-a', eventType: 'operations.ledger.task.transition.v1' } }) } as any);
    expect(await forged.service.dispatchOne(forged.now)).toBe(false);
    expect(forged.send).not.toHaveBeenCalled();
  });
  it('uses tenant, camera and exact source as a candidate and requires an owner receipt', async () => {
    const f = fixture([candidate]); expect(await f.service.dispatchOne(f.now)).toBe(true);
    expect(f.projections.find).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', cameraId: 'camera-a', 'event.opening.sourceEventId': { $in: ['source-a'] } }));
    expect(f.send).toHaveBeenCalledWith({ cmd: 'alerts.ledger.fact.accept.v1' }, expect.objectContaining({ tenantId: 'tenant-a', body: expect.objectContaining({ incidentId: 'incident-a', opening }) }));
  });
  it.each([[[], undefined], [[candidate, candidate], candidate], [[candidate], null]])('leaves missing, ambiguous or changed projections pending', async (rows, current) => {
    const f = fixture(rows as any[], current); expect(await f.service.dispatchOne(f.now)).toBe(false);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.outbox.updateOne).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ $set: expect.objectContaining({ status: 'pending' }) }));
  });
});
