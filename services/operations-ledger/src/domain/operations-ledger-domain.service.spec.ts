import { OperationsLedgerDomainService } from './operations-ledger-domain.service';

describe('accountable ledger decisions', () => {
  it('reports durable admission even when immediate downstream replay is deferred', async () => {
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    Object.assign(service, { publishOperationsLedgerEnvelopes: jest.fn(async () => undefined),
      replayPublishedOutboxEnvelopes: jest.fn(async () => ({ processed: 0, deadLettered: 0 })) });
    const envelope = { tenantId: 'tenant' };
    expect(await service.publishAuditEventCandidates('tenant', [{}], () => envelope, {}))
      .toEqual({ published: 1, processed: 0, deadLettered: 0 });
    expect(service.publishOperationsLedgerEnvelopes).toHaveBeenCalledWith([envelope]);
    service.publishOperationsLedgerEnvelopes.mockRejectedValueOnce(new Error('admission_failed'));
    await expect(service.publishAuditEventCandidates('tenant', [{}], () => envelope, {})).rejects.toThrow('admission_failed');
  });

  it('waits for durable command and due-query indexes before startup completes', async () => {
    let ready!: () => void;
    const indexBuild = new Promise<void>((resolve) => { ready = resolve; });
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    const bootstrapSettingsFromEnv = jest.fn();
    Object.assign(service, { auditModel: { createIndexes: jest.fn(() => indexBuild) },
      eventModel: { createIndexes: jest.fn(async () => []) }, bootstrapSettingsFromEnv });
    const startup = service.onModuleInit();
    expect(bootstrapSettingsFromEnv).not.toHaveBeenCalled();
    ready();
    await startup;
    expect(bootstrapSettingsFromEnv).toHaveBeenCalledTimes(1);
  });

  it('restricts optional settings bootstrap to exactly one configured realm before owner access', async () => {
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    const db = {};
    const read = jest.fn(async () => null);
    const write = jest.fn(async (_filter: { tenantId: string }) => undefined);
    const session = {};
    const touchFence = jest.fn(async (_tenantId: string, run: (session: object) => Promise<unknown>) => run(session));
    Object.assign(service, {
      eventModel: { db },
      settingsModel: { db, collection: { findOne: read }, updateOne: write },
      withActiveTenantFence: touchFence,
    });
    const env = {
      OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
      OPERATIONS_LEDGER_TENANT_CONFIG_JSON: JSON.stringify({ first: { enabled: true }, second: { enabled: true } }),
    };
    for (const selector of ['', 'not-configured']) {
      await expect(service.bootstrapSettingsFromEnv({ ...env, OPERATIONS_LEDGER_BOOTSTRAP_TENANT_ID: selector }))
        .rejects.toThrow('must match exactly one configured realm');
    }
    expect(touchFence).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();

    await service.bootstrapSettingsFromEnv({ ...env, OPERATIONS_LEDGER_BOOTSTRAP_TENANT_ID: 'second' });
    expect(touchFence).toHaveBeenCalledTimes(1);
    expect(touchFence).toHaveBeenCalledWith('second', expect.any(Function));
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ tenantId: 'second' }, { session });
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({ tenantId: 'second' }, expect.any(Object), { upsert: true, session });

    write.mockClear();
    await service.bootstrapSettingsFromEnv(env);
    expect(write.mock.calls.map(call => call[0])).toEqual([{ tenantId: 'first' }, { tenantId: 'second' }]);
  });

  function fixture() {
    let event: any = { id: 'event', tenantId: 'tenant', cameraId: 'camera', version: 1, evidenceRefs: { recordingId: 'recording' } };
    const receipts: any[] = [];
    const session = { withTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()), endSession: jest.fn() };
    const db = { startSession: jest.fn(async () => session), model: jest.fn(() => ({ findOneAndUpdate: jest.fn(() => ({ lean() { return this; }, exec: async () => ({ version: 1 }) })) })) };
    const query = (value: () => any) => ({ session() { return this; }, lean() { return this; }, exec: async () => value() });
    const eventModel = {
      db,
      findOne: jest.fn((filter: any) => query(() => event && (!filter.cameraId || filter.cameraId.$in.includes(event.cameraId)) &&
        (!filter.$or || filter.$or.some((part: any) => part.registryId?.$in?.includes(event.registryId) || part.registryId?.$exists === false && event.registryId === undefined && part.cameraId?.$in?.includes(event.cameraId))) ? event : null)),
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
    let policy: any = { revision: 'approved-1', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor', transitionRoles: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['supervisor']])), evidenceKinds: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['recordingId']])) };
    const settingsModel = { db, findOne: jest.fn(() => query(() => ({ enabled: true, taskPolicy: policy }))),
      updateOne: jest.fn(async () => ({ matchedCount: 1 })) };
    const outboxModel = { db, create: jest.fn(async () => undefined) };
    Object.assign(service, { eventModel, auditModel, settingsModel, outboxModel, getSettingsOrThrow: jest.fn() });
    const input = { tenantId: 'tenant', eventId: 'event', status: 'reviewing' as const, actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'], commandId: 'command', expectedVersion: 1 };
    return { service, input, receipts, eventModel, auditModel, session, setPolicy: (value: any) => { policy = value; } };
  }

  it('exposes only scoped, policy-permitted task actions and available evidence without writing', async () => {
    const f = fixture();
    const input = { tenantId: 'tenant', eventId: 'event', actorId: 'supervisor', actorRole: 'supervisor', allowedCameraIds: ['camera'] };
    expect(await f.service.taskCapabilities({ ...input, allowedCameraIds: ['other'] })).toBeNull();
    const available = await f.service.taskCapabilities(input);
    expect(available).toEqual({ available: true, policyRevision: 'approved-1', actions: [{ action: 'assign', evidenceRefs: { recordingId: 'recording' } }] });
    expect(await f.service.taskCapabilities({ ...input, actorRole: 'viewer' })).toEqual({ available: true, policyRevision: 'approved-1', actions: [] });
    f.setPolicy(undefined);
    expect(await f.service.taskCapabilities(input)).toEqual({ available: false, actions: [] });
    expect(f.eventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.auditModel.create).not.toHaveBeenCalled();
  });

  it('does not change an overdue cycle when IAM cannot verify the escalation role', async () => {
    const f = dueFixture();
    f.service.escalationRoleActive.mockResolvedValue(false);
    await expect(f.service.runDueTasks({ tenantId: 'tenant', limit: 10 })).resolves.toEqual({ scanned: 1, emitted: 0, skipReason: 'escalation_role_unavailable' });
    expect(f.eventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.outboxModel.create).not.toHaveBeenCalled();
    expect(f.escalationModel.create).not.toHaveBeenCalled();
  });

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
    f.setPolicy({ revision: 'approved', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor', transitionRoles: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['supervisor']])), evidenceKinds: Object.fromEntries(['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'].map(action => [action, ['recordingId']])) });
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

  function dueFixture() {
    let event: any = { tenantId: 'tenant', id: 'event', cameraId: 'camera', version: 1,
      task: { state: 'accepted', cycleId: 'assign-command', dueAt: new Date(0), policyRevision: 'approved' } };
    const session = { withTransaction: jest.fn(async (fn: () => Promise<unknown>) => fn()), endSession: jest.fn() };
    const db = { startSession: jest.fn(async () => session), model: jest.fn(() => ({ findOneAndUpdate: jest.fn(() => ({ lean() { return this; }, exec: async () => ({ version: 1 }) })) })) };
    const outboxModel = { db, create: jest.fn(async (_rows: any[], _options: any) => undefined) };
    const escalationModel = { db, create: jest.fn(async (_rows: any[], _options: any) => undefined) };
    const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    let settings: any = { enabled: true, taskPolicy: { revision: 'approved', attendanceDueMs: 60000, escalationRoleId: 'role-supervisor',
      transitionRoles: Object.fromEntries(actions.map(action => [action, ['supervisor']])),
      evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) } };
    const settingsModel = { db, findOne: jest.fn(() => ({ session() { return this; }, lean() { return this; }, exec: async () => settings })),
      updateOne: jest.fn(async (_filter: any, _update: any, _options: any) => ({ matchedCount: 1 })) };
    const eventModel = {
      db,
      find: jest.fn(() => ({ sort() { return this; }, limit() { return this; }, lean() { return this; }, exec: async () => event.task.overdueAt ? [] : [event] })),
      exists: jest.fn((_filter: any) => ({ maxTimeMS(_ms: number) { return this; }, exec: async () => null as any })),
      findOneAndUpdate: jest.fn((_filter: any, _update: any, _options: any) => ({ lean() { return this; }, exec: async () => {
        event = { ...event, version: 2, task: { ...event.task, overdueAt: new Date() } };
        return event;
      } })),
    };
    const service = Object.create(OperationsLedgerDomainService.prototype) as any;
    Object.assign(service, { eventModel, outboxModel, settingsModel, escalationModel, escalationRoleActive: jest.fn().mockResolvedValue(true) });
    return { service, eventModel, outboxModel, settingsModel, escalationModel, session, setSettings: (value: any) => { settings = value; }, getSettings: () => settings };
  }

  it('fences the policy in the transaction and emits once across catch-up runs', async () => {
    const f = dueFixture();
    expect(await f.service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 1, emitted: 1 });
    expect(await f.service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 0, emitted: 0 });
    expect(f.service.escalationRoleActive).toHaveBeenCalledTimes(1);
    expect(f.settingsModel.updateOne).toHaveBeenCalledWith({ tenantId: 'tenant', enabled: true, 'taskPolicy.revision': 'approved' }, { $inc: { taskPolicyFence: 1 } }, { session: f.session });
    expect(f.outboxModel.create).toHaveBeenCalledTimes(1);
    expect(f.escalationModel.create).toHaveBeenCalledTimes(1);
    expect(f.escalationModel.create).toHaveBeenCalledWith([expect.objectContaining({ channel: 'role', target: 'role-supervisor', status: 'pending', reason: 'attendance_overdue' })], { session: f.session });
    expect(f.outboxModel.create.mock.calls[0][0][0]).toMatchObject({ direction: 'outbound', eventType: 'operations.ledger.action.overdue.v1', envelope: { taskCycleId: 'assign-command' } });
  });

  it('skips absent or invalid policy before selecting tasks', async () => {
    const f = dueFixture();
    f.setSettings({ enabled: true });
    expect(await f.service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 0, emitted: 0, skipReason: 'task_policy_unavailable' });
    f.setSettings({ enabled: true, taskPolicy: { revision: ' ' } });
    expect(await f.service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 0, emitted: 0, skipReason: 'task_policy_unavailable' });
    expect(f.eventModel.find).not.toHaveBeenCalled();
    expect(f.outboxModel.create).not.toHaveBeenCalled();
  });

  it.each(['removed', 'changed', 'fence mismatch'])('does not mutate a due task when policy is %s after selection', async scenario => {
    const f = dueFixture();
    f.eventModel.find.mockImplementationOnce(() => ({ sort() { return this; }, limit() { return this; }, lean() { return this; }, exec: async () => {
      const row = { tenantId: 'tenant', id: 'event', cameraId: 'camera', version: 1, task: { state: 'accepted', cycleId: 'assign-command', dueAt: new Date(0), policyRevision: 'approved' } };
      if (scenario === 'removed') f.setSettings({ enabled: true });
      if (scenario === 'changed') f.setSettings({ ...f.getSettings(), taskPolicy: { ...f.getSettings().taskPolicy, revision: 'new' } });
      if (scenario === 'fence mismatch') f.settingsModel.updateOne.mockResolvedValueOnce({ matchedCount: 0 });
      return [row];
    } }));
    expect(await f.service.runDueTasks({ tenantId: 'tenant', limit: 10 })).toEqual({ scanned: 1, emitted: 0, skipReason: 'policy_changed' });
    expect(f.eventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.outboxModel.create).not.toHaveBeenCalled();
  });

  it('processes current-policy work even when older due tasks exceed the batch limit', async () => {
    const f = dueFixture();
    const old = Array.from({ length: 3 }, (_, i) => ({ id: `old-${i}`, version: 1,
      task: { policyRevision: 'old', state: 'assigned', cycleId: `old-${i}`, dueAt: new Date(0) } }));
    const current = { id: 'event', tenantId: 'tenant', cameraId: 'camera', version: 1,
      task: { policyRevision: 'approved', state: 'accepted', cycleId: 'assign-command', dueAt: new Date(1) } };
    f.eventModel.find.mockImplementationOnce((filter?: any) => ({ sort() { return this; }, limit() { return this; }, lean() { return this; },
      exec: async () => [...old, current].filter(row => row.task.policyRevision === filter['task.policyRevision']).slice(0, 2) }));
    f.eventModel.exists.mockImplementationOnce(() => ({ maxTimeMS(_ms: number) { return this; }, exec: async () => ({ _id: 'old' }) }));
    expect(await f.service.runDueTasks({ tenantId: 'tenant', limit: 2 })).toEqual({ scanned: 1, emitted: 1, reconciliationPending: true });
    expect(f.eventModel.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ id: 'event', version: 1 });
    expect(old.every(row => row.version === 1 && row.task.policyRevision === 'old')).toBe(true);
    expect(f.outboxModel.create).toHaveBeenCalledTimes(1);
  });
});
