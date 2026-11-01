import { OperationsLedgerDomainService } from './operations-ledger-domain.service';

describe('accountable ledger decisions', () => {
  function fixture() {
    let event: any = { id: 'event', tenantId: 'tenant', cameraId: 'camera', version: 1 };
    const receipts: any[] = [];
    const session = { withTransaction: jest.fn(async (fn) => fn()), endSession: jest.fn() };
    const db = { startSession: jest.fn(async () => session) };
    const query = (value: () => any) => ({ session() { return this; }, lean() { return this; }, exec: async () => value() });
    const eventModel = {
      db,
      findOne: jest.fn((filter) => query(() => event && (!filter.cameraId || filter.cameraId.$in.includes(event.cameraId)) ? event : null)),
      findOneAndUpdate: jest.fn((filter, update, _options) => query(() => {
        if (!event || (filter.version !== undefined && filter.version !== event.version)) return null;
        event = { ...event, ...update.$set, version: event.version + 1 };
        return event;
      })),
    };
    const auditModel = {
      db,
      findOne: jest.fn((filter) => query(() => receipts.find(row => row.tenantId === filter.tenantId && row.commandId === filter.commandId))),
      create: jest.fn(async (rows, _options) => { receipts.push(...rows); }),
    };
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    Object.assign(service, { eventModel, auditModel, getSettingsOrThrow: jest.fn() });
    const input = { tenantId: 'tenant', eventId: 'event', status: 'reviewing' as const, actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], commandId: 'command', expectedVersion: 1 };
    return { service, input, receipts, eventModel, auditModel, session };
  }

  it('replays the original outcome, rejects conflicting reuse and stale decisions', async () => {
    const f = fixture();
    const result = await f.service.reviewEvent(f.input);
    expect(result.version).toBe(2);
    expect(await f.service.reviewEvent(f.input)).toEqual(result);
    await expect(f.service.reviewEvent({ ...f.input, status: 'resolved' })).rejects.toThrow('LEDGER_COMMAND_CONFLICT');
    await expect(f.service.reviewEvent({ ...f.input, commandId: 'other', status: 'resolved' })).rejects.toThrow('LEDGER_VERSION_CONFLICT');
    expect(f.receipts).toHaveLength(1);
    expect(f.eventModel.findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(f.eventModel.findOneAndUpdate.mock.calls[0][2]).toEqual(expect.objectContaining({ session: f.session }));
    expect(f.auditModel.create.mock.calls[0][1]).toEqual({ session: f.session });
    expect(f.session.withTransaction).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ writeConcern: { w: 'majority' } }));
  });

  it('conceals absent or out-of-scope events even on replay and rejects partial version input', async () => {
    const f = fixture();
    await f.service.reviewEvent(f.input);
    expect(await f.service.reviewEvent({ ...f.input, allowedCameraIds: [] })).toBeNull();
    expect(f.receipts).toHaveLength(1);
    await expect(f.service.reviewEvent({ ...f.input, expectedVersion: undefined })).rejects.toThrow('INVALID_LEDGER_COMMAND');
    const legacy = fixture();
    expect(await legacy.service.reviewEvent({ ...legacy.input, commandId: undefined, expectedVersion: undefined, allowedCameraIds: [] })).toBeNull();
    expect(legacy.auditModel.create).not.toHaveBeenCalled();
  });
});
