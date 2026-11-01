import { OperationsLedgerDomainService } from './operations-ledger-domain.service';

describe('accountable ledger decisions', () => {
  function fixture() {
    let event: any = { id: 'event', tenantId: 'tenant', cameraId: 'camera', version: 1, evidenceRefs: { recordingId: 'recording' } };
    const receipts: any[] = [];
    const session = { withTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()), endSession: jest.fn() };
    const db = { startSession: jest.fn(async () => session) };
    const query = (value: () => any) => ({ session() { return this; }, lean() { return this; }, exec: async () => value() });
    const eventModel = {
      db,
      findOne: jest.fn((filter: any) => query(() => event && (!filter.cameraId || filter.cameraId.$in.includes(event.cameraId)) ? event : null)),
      findOneAndUpdate: jest.fn((filter: any, update: any, _options: any) => query(() => {
        if (!event || (filter.version !== undefined && filter.version !== event.version)) return null;
        event = { ...event, ...update.$set, version: event.version + 1 };
        return event;
      })),
    };
    const auditModel = {
      db,
      findOne: jest.fn((filter: any) => query(() => receipts.find(row => row.tenantId === filter.tenantId && row.commandId === filter.commandId))),
      create: jest.fn(async (rows: any[], _options: any) => { receipts.push(...rows); }),
    };
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    let policy: any = { revision: 'approved-1', attendanceDueMs: 60000, transitionRoles: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['supervisor']])), evidenceKinds: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['recordingId']])) };
    const settingsModel = { db, findOne: jest.fn(() => query(() => ({ enabled: true, taskPolicy: policy }))) };
    Object.assign(service, { eventModel, auditModel, settingsModel, getSettingsOrThrow: jest.fn() });
    const input = { tenantId: 'tenant', eventId: 'event', status: 'reviewing' as const, actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], commandId: 'command', expectedVersion: 1 };
    return { service, input, receipts, eventModel, auditModel, session, setPolicy: (value: any) => { policy = value; } };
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

  it('keeps acceptance separate from resolution and requires an independent verifier and scoped evidence', async () => {
    const f = fixture();
    const base = { tenantId: 'tenant', eventId: 'event', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    f.setPolicy(undefined);
    await expect(f.service.taskAction({ ...base, actorId: 's', action: 'assign', assigneeId: 's', commandId: 'a', expectedVersion: 1 })).rejects.toThrow('LEDGER_TASK_POLICY_UNAVAILABLE');
    f.setPolicy({ revision: 'approved', attendanceDueMs: 60000, transitionRoles: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['supervisor']])), evidenceKinds: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['recordingId']])) });
    await f.service.taskAction({ ...base, actorId: 's', action: 'assign', assigneeId: 's', commandId: 'a', expectedVersion: 1 });
    const accepted = await f.service.taskAction({ ...base, actorId: 's', action: 'accept', commandId: 'b', expectedVersion: 2 });
    expect(accepted.task.state).toBe('accepted');
    await expect(f.service.taskAction({ ...base, actorId: 's', action: 'resolve', commandId: 'c', expectedVersion: 3, evidenceRefs: { recordingId: 'recording' } })).rejects.toThrow('LEDGER_TASK_TRANSITION_CONFLICT');
    await f.service.taskAction({ ...base, actorId: 's', action: 'attend', commandId: 'd', expectedVersion: 3 });
    await expect(f.service.taskAction({ ...base, actorId: 's', action: 'resolve', commandId: 'e', expectedVersion: 4, evidenceRefs: { recordingId: 'other-camera' } })).rejects.toThrow('LEDGER_TASK_EVIDENCE_INVALID');
    await f.service.taskAction({ ...base, actorId: 's', action: 'resolve', commandId: 'e', expectedVersion: 4, evidenceRefs: { recordingId: 'recording' } });
    await expect(f.service.taskAction({ ...base, actorId: 's', action: 'verify', commandId: 'f', expectedVersion: 5, evidenceRefs: { recordingId: 'recording' } })).rejects.toThrow('LEDGER_TASK_INDEPENDENT_VERIFIER_REQUIRED');
    const verified = await f.service.taskAction({ ...base, actorId: 'other', action: 'verify', commandId: 'g', expectedVersion: 5, evidenceRefs: { recordingId: 'recording' } });
    expect(verified.task.state).toBe('verified');
    expect(f.receipts).toHaveLength(5);
  });

  it('emits one overdue fact for a due assignment cycle across catch-up runs', async () => {
    let event: any = { tenantId: 'tenant', id: 'event', cameraId: 'camera', version: 1,
      task: { state: 'accepted', cycleId: 'assign-command', dueAt: new Date(0) } };
    const session = { withTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()), endSession: jest.fn() };
    const db = { startSession: jest.fn(async () => session) };
    const outboxModel = { db, create: jest.fn(async (_rows: any[], _options: any) => undefined) };
    const eventModel = {
      db,
      find: jest.fn(() => ({ sort() { return this; }, limit() { return this; }, lean() { return this; }, exec: async () => event.task.overdueAt ? [] : [event] })),
      findOneAndUpdate: jest.fn((_filter: any, _update: any, _options: any) => ({ lean() { return this; }, exec: async () => {
        event = { ...event, version: 2, task: { ...event.task, overdueAt: new Date() } };
        return event;
      } })),
    };
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    Object.assign(service, { eventModel, outboxModel, getSettingsOrThrow: jest.fn() });
    expect(await service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 1, emitted: 1 });
    expect(await service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 0, emitted: 0 });
    expect(outboxModel.create).toHaveBeenCalledTimes(1);
    expect(outboxModel.create.mock.calls[0][0][0]).toMatchObject({ direction: 'outbound', eventType: 'operations.ledger.action.overdue.v1', envelope: { taskCycleId: 'assign-command' } });
  });
});
