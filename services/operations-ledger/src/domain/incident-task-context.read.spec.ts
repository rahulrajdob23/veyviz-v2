import { OperationsLedgerDomainService } from './operations-ledger-domain.service';

describe('readCommittedIncidentTask', () => {
  const opening = { version: 1 as const, tenantId: 'tenant', incidentId: 'incident', siteId: 'site', registryId: 'registry',
    ruleId: 'alert-rule', episodeId: 'episode', openingAlertId: 'alert', sourceEventId: 'source',
    openedAt: '2026-11-08T00:00:00.000Z', openingHash: 'a'.repeat(64), workspaceGeneration: 1 };
  const query = (value: unknown) => {
    const result: any = { session: () => result, limit: () => result, maxTimeMS: () => result, lean: () => result,
      exec: async () => value };
    return result;
  };
  function fixture() {
    const envelope = { tenantId: 'tenant', eventId: 'event', eventType: 'operations.ledger.task.transition.v1',
      cameraId: 'camera', registryId: 'registry', sourceEventIds: ['source'], action: 'assign', actorId: 'actor',
      commandId: 'command', taskCycleId: 'cycle', taskVersion: 2, occurredAt: new Date('2026-11-08T00:00:00.000Z'), evidenceRefs: {} };
    const body = { tenantId: 'tenant', factId: 'fact', incidentId: 'incident', cameraId: 'camera', registryId: 'registry',
      opening: { ruleId: 'alert-rule', episodeId: 'episode', registryId: 'registry', openingAlertId: 'alert', sourceEventId: 'source' },
      eventId: 'event', sourceEventIds: ['source'], taskVersion: 2, eventType: envelope.eventType, actorId: 'actor',
      occurredAt: envelope.occurredAt.getTime(), action: 'assign', evidenceRefs: {}, taskTransition: { taskCycleId: 'cycle', commandId: 'command' } };
    const row: any = { tenantId: 'tenant', eventId: 'event', eventType: envelope.eventType, sourceService: 'operations-ledger',
      direction: 'outbound', idempotencyKey: 'fact', status: 'processed', envelope, ledgerFactDelivery: { state: 'accepted', body } };
    const event: any = { tenantId: 'tenant', id: 'event', siteId: 'site', cameraId: 'camera', registryId: 'registry',
      sourceEventIds: ['source'], version: 3, ruleId: 'independent-operations-rule',
      task: { state: 'assigned', workflowId: 'saved-workflow', policyRevision: 'saved-revision', cycleId: 'cycle' } };
    let candidates = [event], rows = [row], fence: any = { version: 1 };
    const fenceWrite = jest.fn((..._args: any[]) => query(fence));
    const abort = jest.fn();
    const session = { withTransaction: async (fn: () => Promise<unknown>) => {
      try { return await fn(); } catch (error) { abort(); throw error; }
    }, endSession: jest.fn() };
    const db = { model: () => ({ findOneAndUpdate: fenceWrite }), startSession: async () => session };
    const events = { db, find: jest.fn(() => query(candidates)) };
    const outbox = { db, find: jest.fn((filter: { direction: string; eventType: string }) =>
      query(rows.filter(item => item.direction === filter.direction && item.eventType === filter.eventType))) };
    const settings = { db, findOne: jest.fn(() => query({ enabled: true, enabledSiteIds: [] })) };
    const service = Object.create(OperationsLedgerDomainService.prototype) as OperationsLedgerDomainService;
    Object.assign(service, { eventModel: events, outboxModel: outbox, settingsModel: settings, auditModel: { db } });
    return { service, event, row, body, envelope, fenceWrite, events, outbox, settings, abort,
      setCandidates: (v: any[]) => { candidates = v; }, setRows: (v: any[]) => { rows = v; }, setFence: (v: any) => { fence = v; },
      read: () => service.readCommittedIncidentTask({ tenantId: 'tenant', opening, allowedCameraIds: ['registry'] }) };
  }

  it('returns the existing event on accepted proof and coalesces same-cycle transitions without reading workflow policy', async () => {
    const f = fixture(); const next = structuredClone(f.row);
    next.idempotencyKey = 'fact-next'; next.envelope.taskVersion = 3; next.envelope.commandId = 'command-next'; next.envelope.action = 'accept';
    Object.assign(next.ledgerFactDelivery.body, { factId: 'fact-next', taskVersion: 3, action: 'accept', taskTransition: { taskCycleId: 'cycle', commandId: 'command-next' } });
    f.setRows([f.row, next]);
    await expect(f.read()).resolves.toBe('event');
    expect(f.settings.findOne).toHaveBeenCalledTimes(1);
    expect(f.fenceWrite.mock.calls[0][2]).toEqual(expect.objectContaining({ upsert: false }));
  });

  it.each(['zero', 'two', 'site', 'missing-task', 'invalid-version', 'foreign-registry', 'changed-source-array'])('rejects candidate %s', async kind => {
    const f = fixture();
    if (kind === 'zero') f.setCandidates([]);
    if (kind === 'two') f.setCandidates([f.event, { ...f.event, id: 'other' }]);
    if (kind === 'site') f.event.siteId = 'other';
    if (kind === 'missing-task') delete f.event.task;
    if (kind === 'invalid-version') f.event.version = Number.MAX_SAFE_INTEGER + 1;
    if (kind === 'foreign-registry') { f.event.registryId = 'other'; f.event.cameraId = 'registry'; }
    if (kind === 'changed-source-array') f.event.sourceEventIds = ['source', 'extra'];
    await expect(f.read()).resolves.toBeNull();
  });

  it.each(['missing', 'reserved', 'foreign-row', 'competing-unproved', 'wrong-source', 'nontransition', 'malformed', 'body-conflict', 'bad-time', 'old-cycle', 'overflow'])('rejects %s proof', async kind => {
    const f = fixture();
    if (kind === 'missing') f.setRows([]);
    if (kind === 'reserved') f.row.ledgerFactDelivery.state = 'reserved';
    if (kind === 'foreign-row') f.row.eventId = 'other';
    if (kind === 'competing-unproved') f.setRows([f.row, { ...f.row, eventId: 'other', ledgerFactDelivery: undefined }]);
    if (kind === 'wrong-source') f.row.sourceService = 'other';
    if (kind === 'nontransition') f.row.eventType = 'other';
    if (kind === 'malformed') f.body.taskTransition.commandId = ' command';
    if (kind === 'body-conflict') f.body.opening.episodeId = 'other';
    if (kind === 'bad-time') f.envelope.occurredAt = new Date('invalid');
    if (kind === 'old-cycle') { f.envelope.taskCycleId = 'old'; f.body.taskTransition.taskCycleId = 'old'; }
    if (kind === 'overflow') f.setRows(Array(501).fill(f.row));
    await expect(f.read()).resolves.toBeNull();
  });

  it('ignores a valid old cycle when a current proof exists and accepts exact legacy camera fallback', async () => {
    const f = fixture(); const old = structuredClone(f.row);
    old.idempotencyKey = 'old-fact'; old.envelope.taskVersion = 1; old.envelope.commandId = 'old-command';
    old.ledgerFactDelivery.body.factId = 'old-fact'; old.ledgerFactDelivery.body.taskVersion = 1;
    old.ledgerFactDelivery.body.taskTransition.commandId = 'old-command';
    old.envelope.taskCycleId = 'old'; old.ledgerFactDelivery.body.taskTransition.taskCycleId = 'old';
    delete f.event.registryId; f.event.cameraId = 'registry';
    Reflect.deleteProperty(f.envelope, 'registryId'); f.envelope.cameraId = 'registry';
    Reflect.deleteProperty(f.body, 'registryId'); f.body.cameraId = 'registry';
    delete old.envelope.registryId; old.envelope.cameraId = 'registry';
    delete old.ledgerFactDelivery.body.registryId; old.ledgerFactDelivery.body.cameraId = 'registry';
    f.setRows([old, f.row]); await expect(f.read()).resolves.toBe('event');
  });

  it.each(['same-version-command', 'same-version-action', 'same-version-cycle', 'same-version-fact', 'reused-command', 'reused-fact'])
   ('rejects conflicting transition tuple %s even when the second row is pending', async kind => {
      const f = fixture(); const other = structuredClone(f.row);
      delete other.ledgerFactDelivery; other.status = 'pending';
      if (kind === 'same-version-command') other.envelope.commandId = 'different';
      if (kind === 'same-version-action') other.envelope.action = 'accept';
      if (kind === 'same-version-cycle') other.envelope.taskCycleId = 'different';
      if (kind === 'same-version-fact') other.idempotencyKey = 'different';
      if (kind === 'reused-command') { other.envelope.taskVersion = 3; other.idempotencyKey = 'different'; }
      if (kind === 'reused-fact') { other.envelope.taskVersion = 3; other.envelope.commandId = 'different'; }
      f.setRows([f.row, other]); await expect(f.read()).resolves.toBeNull();
    });

  it('ignores coexisting overdue and inbound records but cannot use them as transition proof', async () => {
    const f = fixture();
    const overdue = { ...f.row, eventType: 'operations.ledger.action.overdue.v1' };
    const inbound = { ...f.row, direction: 'inbound' };
    f.setRows([f.row, overdue, inbound]);
    await expect(f.read()).resolves.toBe('event');
    f.setRows([overdue, inbound]);
    await expect(f.read()).resolves.toBeNull();
  });

  it('denies wrong scope before any fence and returns unavailable for a missing fence', async () => {
    const f = fixture();
    await expect(f.service.readCommittedIncidentTask({ tenantId: 'tenant', opening, allowedCameraIds: ['other'] })).resolves.toBeNull();
    expect(f.fenceWrite).not.toHaveBeenCalled();
    f.setFence(null); await expect(f.read()).resolves.toBeNull();
    expect(f.events.find).not.toHaveBeenCalled();
    expect(f.abort).toHaveBeenCalledTimes(1);
  });

  it('preserves default upsert for existing callers and aborts the reader fence on unavailable data', async () => {
    const f = fixture();
    const internal = f.service as unknown as { withActiveTenantFence: (tenant: string, fn: () => Promise<boolean>) => Promise<boolean | null> };
    await expect(internal.withActiveTenantFence('tenant', async () => true)).resolves.toBe(true);
    expect(f.fenceWrite.mock.calls[0][2]).toEqual(expect.objectContaining({ upsert: true }));
    f.setCandidates([]);
    await expect(f.read()).resolves.toBeNull();
    expect(f.abort).toHaveBeenCalledTimes(1);
  });
});
