import type { Model } from 'mongoose';
import type { ArgumentsHost } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { HttpRpcExceptionFilter } from '../http-rpc-exception.filter';
import { AlertPreferenceEntity, AlertPreferenceReceiptEntity } from '../models/alert-preference.model';
import { AlertsPreferencesService } from './alerts-preferences.service';
import { AlertsWorkspaceStore } from './alerts-workspace.store';

function query(value: unknown) {
  return { session: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn().mockResolvedValue(value) };
}

function fixture(current: unknown = null) {
  const session = { startTransaction: jest.fn(), commitTransaction: jest.fn().mockResolvedValue(undefined),
    abortTransaction: jest.fn().mockResolvedValue(undefined), inTransaction: jest.fn(() => true), endSession: jest.fn() };
  const db = { startSession: jest.fn().mockResolvedValue(session) };
  const preferences = { db, findOne: jest.fn(() => query(current)), findOneAndUpdate: jest.fn() };
  const receipts = { db, findOne: jest.fn(() => query(null)), create: jest.fn() };
  const generations = { db, findOne: jest.fn(() => query({ generation: 0 })), findOneAndUpdate: jest.fn(() => query({ generation: 0 })) };
  const workspace = new AlertsWorkspaceStore(generations as never, { db } as never, { db } as never,
    preferences as never, receipts as never, { db } as never);
  const service = new AlertsPreferencesService(preferences as unknown as Model<AlertPreferenceEntity>,
    receipts as unknown as Model<AlertPreferenceReceiptEntity>, workspace);
  return { service, preferences, receipts, session, db, generations };
}

describe('AlertsPreferencesService account boundary and bounded storage', () => {
  const scope = { tenantId: 'tenant-a', principalId: 'user-a' };

  it('reads only the authenticated tenant and account, returning an empty revision-zero document', async () => {
    const f = fixture();
    expect(await f.service.get(scope)).toEqual({ revision: 0, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] });
    expect(f.preferences.findOne).toHaveBeenCalledWith(scope);
  });

  it('rejects a hundred-and-first pin before mutating the account', async () => {
    const f = fixture({ revision: 4, savedViews: [], typePins: Array.from({ length: 100 }, (_, index) => `type-${index}`),
      topologyPins: [], removedDefaultViewIds: [] });
    await expect(f.service.patch(scope, { expectedRevision: 4, idempotencyKey: 'extra-pin',
      operations: [{ op: 'pinType', type: 'type-101' }] })).rejects.toThrow('at most 100');
    expect(f.preferences.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.receipts.create).not.toHaveBeenCalled();
    expect(f.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('rejects stored signed-media or authority fields rather than persisting an arbitrary view payload', async () => {
    const f = fixture();
    const input = { expectedRevision: 0, idempotencyKey: 'unsafe-view', operations: [{ op: 'saveView',
      view: { id: 'view-a', label: 'Unsafe view', filters: { windowMs: 7200000, snapshotUrl: 'https://media.invalid/signed' } } }] };
    await expect(f.service.patch(scope, input as never)).rejects.toThrow('Invalid Alerts preference command');
    expect(f.db.startSession).not.toHaveBeenCalled();
  });

  it('does not allow preference and receipt writes across different connections', async () => {
    const f = fixture();
    f.receipts.db = { startSession: jest.fn() } as typeof f.receipts.db;
    await expect(f.service.patch(scope, { expectedRevision: 0, idempotencyKey: 'pin-a',
      operations: [{ op: 'pinType', type: 'intrusion' }] })).rejects.toThrow('one transactional owner connection');
    expect(f.db.startSession).not.toHaveBeenCalled();
  });

  it('preserves account revision conflict metadata through the actual Alerts owner RPC exception filter', async () => {
    const f = fixture({ revision: 4, savedViews: [], typePins: [], topologyPins: [], removedDefaultViewIds: [] });
    const error = await f.service.patch(scope, { expectedRevision: 3, idempotencyKey: 'stale-edit',
      operations: [{ op: 'pinType', type: 'intrusion' }] }).catch((reason: unknown) => reason);
    await expect(firstValueFrom(new HttpRpcExceptionFilter().catch(error, {} as ArgumentsHost))).rejects.toMatchObject({
      status: 409, statusCode: 409, code: 'PREFERENCE_REVISION_CONFLICT', currentRevision: 4,
    });
    expect(f.preferences.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps real and missing zone pins distinct when unpinning missing=%s first', async (removeMissingFirst) => {
    const f = fixture();
    let stored: AlertPreferenceEntity | null = null;
    f.preferences.findOne.mockImplementation(() => query(stored));
    f.preferences.findOneAndUpdate.mockImplementation((_filter: unknown, update: { $set: AlertPreferenceEntity }) => {
      stored = update.$set;
      return query(stored);
    });
    f.receipts.create.mockResolvedValue([]);
    const realZone = { kind: 'zone' as const, id: 'unassigned' };
    const missingZone = { ...realZone, unassigned: true as const };
    await f.service.patch(scope, { expectedRevision: 0, idempotencyKey: 'pin-both', operations: [
      { op: 'pinTopology', topology: realZone }, { op: 'pinTopology', topology: missingZone },
    ] });
    expect((await f.service.get(scope)).topologyPins).toEqual([realZone, missingZone]);
    const removed = removeMissingFirst ? missingZone : realZone;
    const retained = removeMissingFirst ? realZone : missingZone;
    await f.service.patch(scope, { expectedRevision: 1, idempotencyKey: 'unpin-first',
      operations: [{ op: 'unpinTopology', topology: removed }] });
    expect((await f.service.get(scope)).topologyPins).toEqual([retained]);
    await f.service.patch(scope, { expectedRevision: 2, idempotencyKey: 'unpin-second',
      operations: [{ op: 'unpinTopology', topology: retained }] });
    expect((await f.service.get(scope)).topologyPins).toEqual([]);
  });

  it('rejects a purged account read and mutation before receipt or account state is read', async () => {
    const f = fixture();
    f.generations.findOne.mockImplementation(() => query({ generation: 1, purgedAt: new Date() }));
    f.generations.findOneAndUpdate.mockImplementation(() => query({ generation: 1, purgedAt: new Date() }));
    await expect(f.service.get(scope)).rejects.toThrow('Alerts workspace has been purged');
    await expect(f.service.patch(scope, { expectedRevision: 0, idempotencyKey: 'old-command',
      operations: [{ op: 'pinType', type: 'intrusion' }] })).rejects.toThrow('Alerts workspace has been purged');
    expect(f.receipts.findOne).not.toHaveBeenCalled();
    expect(f.preferences.findOne).not.toHaveBeenCalled();
  });

  it('does not return account state read concurrently with a committed purge', async () => {
    const f = fixture({ revision: 1, savedViews: [], typePins: ['intrusion'], topologyPins: [], removedDefaultViewIds: [] });
    f.generations.findOne.mockReturnValueOnce(query({ generation: 0 }))
      .mockReturnValueOnce(query({ generation: 1, purgedAt: new Date() }));
    await expect(f.service.get(scope)).rejects.toThrow('Alerts workspace has been purged');
    expect(f.preferences.findOne).toHaveBeenCalledTimes(1);
  });
});
