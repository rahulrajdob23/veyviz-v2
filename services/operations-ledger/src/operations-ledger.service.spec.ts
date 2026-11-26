import { RpcException } from '@nestjs/microservices';
import { OperationsLedgerCommandController } from './operations-ledger-command.controller';
import { OperationsLedgerService } from './operations-ledger.service';

const payload = { tenantId: 'tenant-a', internalToken: 'fixture-token', eventId: 'event-a', allowedCameraIds: ['cam-a'],
  body: { status: 'reviewing', actorId: 'supervisor-a', actorRole: 'supervisor', commandId: 'command-a', expectedVersion: 0 } };
function fixture() {
  const domain = { listAreas: jest.fn(), listTicketingRoutingAreasV3: jest.fn(), createTicketingRoutingAreaV3: jest.fn(), upsertArea: jest.fn(), resolveCommittedIncidentTaskContext:jest.fn().mockResolvedValue({available:false}), reviewEvent: jest.fn().mockResolvedValue({ id: 'event-a' }), decideException: jest.fn(), taskAction: jest.fn(), taskCapabilities: jest.fn(), readTaskPolicy: jest.fn(), readStaffWorkflow: jest.fn(), assignStaffTask: jest.fn(), writeTaskPolicy: jest.fn(),
    listDueTenants: jest.fn().mockResolvedValue([]), runDueTasks: jest.fn().mockResolvedValue({ scanned: 10, emitted: 10 }), runAcceptanceDueTasks: jest.fn().mockResolvedValue({ scanned: 0, emitted: 0 }),
    runDueVisitFollowUps: jest.fn().mockResolvedValue({ scanned: 0, emitted: 0 }), replayOperationsLedgerOutbox: jest.fn() };
  return { domain, service: new OperationsLedgerService(domain as never) };
}
describe('I5 internal mutations and due scheduler', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  beforeEach(() => { process.env.INTERNAL_SERVICE_TOKEN = 'fixture-token'; });
  afterEach(() => { jest.useRealTimers(); if (originalToken === undefined) delete process.env.INTERNAL_SERVICE_TOKEN; else process.env.INTERNAL_SERVICE_TOKEN = originalToken; });

  it('authenticates before validating or forwarding new commands', () => {
    const f = fixture();
    expect(() => f.service.handleCommand('operations.ledger.events.review.v2', { ...payload, internalToken: 'wrong' })).toThrow(RpcException);
    expect(f.domain.reviewEvent).not.toHaveBeenCalled();
  });
  it('accepts only the authenticated exact routing area create and preserves the ordinary area command', () => {
    const f = fixture();
    const body = { mode: 'ticketing-routing-create', id: 'area-a', siteId: 'site-a', name: 'Area A',
      cameraIds: ['cam-a'], actorId: 'admin-a', actorRole: 'admin' };
    const request = { tenantId: 'tenant-a', internalToken: 'fixture-token', allowedCameraIds: ['cam-a'], body };
    const controller = new OperationsLedgerCommandController(f.service, {} as never);
    controller.upsertArea(request);
    expect(f.domain.createTicketingRoutingAreaV3).toHaveBeenCalledWith({ tenantId: 'tenant-a', id: 'area-a', siteId: 'site-a',
      name: 'Area A', registryId: 'cam-a', actorId: 'admin-a', actorRole: 'admin', requestId: undefined });
    for (const invalid of [
      { ...request, internalToken: 'wrong' }, { ...request, allowedCameraIds: undefined },
      { ...request, allowedCameraIds: ['cam-b'] }, { ...request, allowedCameraIds: ['cam-a', 'cam-b'] },
      { ...request, body: { ...body, cameraIds: ['cam-a', 'cam-b'] } },
      { ...request, body: { ...body, siteId: '*' } },
      { ...request, body: { ...body, drawingRefs: [] } },
      { ...request, body: { ...body, mode: 'unknown' } },
    ]) expect(() => controller.upsertArea(invalid)).toThrow(RpcException);
    expect(f.domain.createTicketingRoutingAreaV3).toHaveBeenCalledTimes(1);
    expect(f.domain.upsertArea).not.toHaveBeenCalled();
    const { mode: _mode, ...legacy } = body;
    controller.upsertArea({ ...request, body: legacy });
    expect(f.domain.upsertArea).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', body: legacy }));
  });

  it('requires an authenticated site and explicit camera scope for routing area reads', () => {
    const f = fixture();
    const ordinary = { tenantId: 'tenant-a', internalToken: 'fixture-token', siteId: 'site-a', allowedCameraIds: ['cam-a'] };
    const scoped = { ...ordinary, ticketingRoutingCameraId: 'cam-a' };
    f.service.handleCommand('operations.ledger.areas', ordinary);
    expect(f.domain.listAreas).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', siteId: 'site-a', allowedCameraIds: ['cam-a'],
    }));
    f.service.handleCommand('operations.ledger.areas', scoped);
    expect(f.domain.listTicketingRoutingAreasV3).toHaveBeenCalledWith({
      tenantId: 'tenant-a', siteId: 'site-a', registryId: 'cam-a', allowedCameraIds: ['cam-a'],
    });
    for (const invalid of [
      { ...scoped, internalToken: 'wrong' }, { ...scoped, siteId: undefined }, { ...scoped, siteId: '*' },
      { ...scoped, allowedCameraIds: undefined }, { ...scoped, allowedCameraIds: ['cam-b'] },
      { ...scoped, ticketingRoutingCameraId: null }, { ...scoped, areaId: 'foreign-area' },
    ]) expect(() => f.service.handleCommand('operations.ledger.areas', invalid)).toThrow(RpcException);
    expect(f.domain.listAreas).toHaveBeenCalledTimes(1);
    expect(f.domain.listTicketingRoutingAreasV3).toHaveBeenCalledTimes(1);
  });

  it('authenticates and strictly parses incident task context without accepting body overrides',async()=>{
    const f=fixture(),input={tenantId:'tenant-a',internalToken:'fixture-token',allowedCameraIds:['cam-a'],body:{incidentId:'incident-a',commandId:'command-a',actorId:'human-a',actorRole:'viewer'}};
    await expect(f.service.handleCommand('operations.ledger.incidents.task-context.v1',input)).resolves.toEqual({available:false});
    expect(f.domain.resolveCommittedIncidentTaskContext).toHaveBeenCalledWith({tenantId:'tenant-a',incidentId:'incident-a',allowedCameraIds:['cam-a']});
    expect(()=>f.service.handleCommand('operations.ledger.incidents.task-context.v1',{...input,internalToken:'wrong'})).toThrow();
    expect(()=>f.service.handleCommand('operations.ledger.incidents.task-context.v1',{...input,body:{...input.body,tenantId:'foreign'}})).toThrow();
    expect(()=>f.service.handleCommand('operations.ledger.incidents.task-context.v1',{...input,allowedCameraIds:[]})).toThrow();
    expect(f.domain.resolveCommittedIncidentTaskContext).toHaveBeenCalledTimes(1);
  });
  it('authenticates and strictly bounds the staff workflow owner read', async () => {
    const f = fixture(), body = { workflowId: 'north', revision: 'r1', registryIds: ['cam-a'] };
    f.domain.readStaffWorkflow.mockResolvedValue({ revision: 'r1', attendanceDueMs: 1000, transitionRoles: { accept: ['role'], attend: ['role'], resolve: ['role'] } });
    await expect(f.service.handleCommand('operations.ledger.staff-workflow.read.v1', { tenantId: 'tenant-a', internalToken: 'fixture-token', body })).resolves.toMatchObject({ revision: 'r1' });
    expect(f.domain.readStaffWorkflow).toHaveBeenCalledWith('tenant-a', body);
    expect(() => f.service.handleCommand('operations.ledger.staff-workflow.read.v1', { tenantId: 'tenant-a', internalToken: 'wrong', body })).toThrow();
    expect(() => f.service.handleCommand('operations.ledger.staff-workflow.read.v1', { tenantId: 'tenant-a', internalToken: 'fixture-token', body: { ...body, actorRole: 'admin' } })).toThrow();
    expect(f.domain.readStaffWorkflow).toHaveBeenCalledTimes(1);
  });
  it('accepts only an authenticated exact staff task source, without a caller-supplied actor', async () => {
    const f = fixture(), body = { decisionId: 'decision', registryId: 'cam-a', sourceEventId: 'source', workflowId: 'north', revision: 'r1', ownerId: 'staff' };
    f.domain.assignStaffTask.mockResolvedValue({ eventId: 'event', taskCycleId: 'cycle', version: 2, state: 'assigned', assigneeId: 'staff' });
    await f.service.handleCommand('operations.ledger.staff-task.assign.v1', { tenantId: 'tenant-a', internalToken: 'fixture-token', body });
    expect(f.domain.assignStaffTask).toHaveBeenCalledWith('tenant-a', body);
    expect(() => f.service.handleCommand('operations.ledger.staff-task.assign.v1', { tenantId: 'tenant-a', internalToken: 'wrong', body })).toThrow();
    expect(() => f.service.handleCommand('operations.ledger.staff-task.assign.v1', { tenantId: 'tenant-a', internalToken: 'fixture-token', body: { ...body, actorId: 'forged' } })).toThrow();
    expect(f.domain.assignStaffTask).toHaveBeenCalledTimes(1);
  });
  it('requires explicit camera scope and authenticated actor for task capability reads', () => {
    const f = fixture(), read = { ...payload, body: { actorId: 'supervisor-a', actorRole: 'supervisor' } };
    f.service.handleCommand('operations.ledger.tasks.capabilities.v1', read);
    expect(f.domain.taskCapabilities).toHaveBeenCalledWith({ tenantId: 'tenant-a', eventId: 'event-a', actorId: 'supervisor-a', actorRole: 'supervisor', allowedCameraIds: ['cam-a'] });
    expect(() => f.service.handleCommand('operations.ledger.tasks.capabilities.v1', { ...read, allowedCameraIds: undefined })).toThrow();
    expect(() => f.service.handleCommand('operations.ledger.tasks.capabilities.v1', { ...read, internalToken: 'wrong' })).toThrow();
  });
  it('authenticates and validates policy writes before reaching the owner', () => {
    const f = fixture(), actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    const policy = { revision: 'new', attendanceDueMs: 60000, escalationRoleId: 'role-a',
      transitionRoles: Object.fromEntries(actions.map(a => [a, ['role-a']])), evidenceKinds: Object.fromEntries(actions.map(a => [a, ['recordingId']])) };
    const request = { tenantId: 'tenant-a', internalToken: 'fixture-token', body: { actorId: 'user-a', actorRole: 'admin', commandId: 'command', expectedRevision: null, policy } };
    f.service.handleCommand('operations.ledger.task-policy.write.v1', request);
    expect(f.domain.writeTaskPolicy).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', actorId: 'user-a', expectedRevision: null, policy }));
    expect(() => f.service.handleCommand('operations.ledger.task-policy.write.v1', { ...request, internalToken: 'wrong' })).toThrow();
    expect(() => f.service.handleCommand('operations.ledger.task-policy.write.v1', { ...request, body: { ...request.body, policy: { ...policy, escalationRoleId: '' } } })).toThrow();
    expect(f.domain.writeTaskPolicy).toHaveBeenCalledTimes(1);
  });
  it('uses the authenticated V3 command for strict named Ticketing closure settings', () => {
    const f = fixture(), actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    const policy = { revision: 'named-closure', acceptanceDueMs: 60000, attendanceDueMs: 60000, escalationRoleId: 'role-a',
      transitionRoles: Object.fromEntries(actions.map(action => [action, ['role-a']])),
      evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };
    const body = { actorId: 'user-a', actorRole: 'admin', commandId: 'command', expectedRevision: null, policy };
    const named = { ...body, workflowId: 'workflow-a', name: 'Workflow A', cameraIds: ['cam-a'] };
    const request = { tenantId: 'tenant-a', internalToken: 'fixture-token', allowedCameraIds: ['cam-a'],
      body: { ...named, ticketingClosure: { verificationRequired: false } } };
    const controller = new OperationsLedgerCommandController(f.service, {} as never);
    controller.taskPolicyWriteV3(request);
    expect(f.domain.writeTaskPolicy).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', actorId: body.actorId, allowedCameraIds: ['cam-a'], ticketingClosure: { verificationRequired: false },
    }));
    expect(() => f.service.handleCommand('operations.ledger.task-policy.write.v1', request)).toThrow(RpcException);
    for (const invalid of [
      { ...request, internalToken: 'wrong' },
      { ...request, allowedCameraIds: undefined },
      { ...request, body: named },
      { ...request, body: { ...request.body, policy: { ...policy, acceptanceDueMs: undefined } } },
      { ...request, body: { ...request.body, ticketingClosure: { verificationRequired: true },
        policy: { ...policy, transitionRoles: { ...policy.transitionRoles, verify: [] } } } },
      { ...request, body: { ...body, ticketingClosure: request.body.ticketingClosure } },
      { ...request, body: { ...request.body, ticketingClosure: { verificationRequired: true, evidenceKinds: [] } } },
      { ...request, body: { ...request.body, cameraIds: ['cam-a', 'cam-a'] } },
    ]) expect(() => controller.taskPolicyWriteV3(invalid)).toThrow(RpcException);
    expect(f.domain.writeTaskPolicy).toHaveBeenCalledTimes(1);
  });
  it('forwards the exact versioned identity/current camera scope to the same domain writer', async () => {
    const f = fixture(); await f.service.handleCommand('operations.ledger.events.review.v2', payload);
    expect(f.domain.reviewEvent).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-a', eventId: 'event-a',
      allowedCameraIds: ['cam-a'], commandId: 'command-a', expectedVersion: 0, actorId: 'supervisor-a' }));
    for (const invalid of [
      { ...payload, allowedCameraIds: undefined }, { ...payload, allowedCameraIds: ['cam-a', 7] },
      { ...payload, body: { ...payload.body, expectedVersion: undefined } },
      { ...payload, body: { ...payload.body, commandId: undefined } },
      { ...payload, body: { ...payload.body, expectedVersion: Number.MAX_SAFE_INTEGER + 1 } },
      { ...payload, body: { ...payload.body, tenantId: 'other' } },
    ]) expect(() => f.service.handleCommand('operations.ledger.events.review.v2', invalid)).toThrow();
    expect(f.domain.reviewEvent).toHaveBeenCalledTimes(1);
  });
  it('keeps old clients atomic without manufacturing retry IDs, and rejects partial pairs', async () => {
    const f = fixture(), { commandId: _command, expectedVersion: _version, ...body } = payload.body;
    await f.service.handleCommand('operations.ledger.events.review', { ...payload, body });
    expect(f.domain.reviewEvent.mock.calls[0][0]).not.toHaveProperty('commandId');
    await f.service.handleCommand('operations.ledger.events.review', payload);
    expect(f.domain.reviewEvent.mock.calls[1][0]).toMatchObject({ commandId: 'command-a', expectedVersion: 0 });
    expect(() => f.service.handleCommand('operations.ledger.events.review', { ...payload, body: { ...body, commandId: 'partial' } })).toThrow();
  });
  it('passes all task transitions through policy/evidence enforcement in the domain', async () => {
    const f = fixture();
    for (const action of ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'])
      await f.service.handleCommand('operations.ledger.tasks.action.v1', { ...payload,
        body: { actorId: 'supervisor-a', actorRole: 'supervisor', commandId: `task-${action}`, expectedVersion: 0,
          action, assigneeId: 'worker-a', evidenceRefs: { recordingId: 'owned-recording' } } });
    expect(f.domain.taskAction).toHaveBeenCalledTimes(6);
    expect(f.domain.taskAction).toHaveBeenLastCalledWith(expect.objectContaining({ allowedCameraIds: ['cam-a'],
      actorId: 'supervisor-a', evidenceRefs: { recordingId: 'owned-recording' } }));
    expect(() => f.service.handleCommand('operations.ledger.tasks.action.v1', { ...payload,
      body: { ...payload.body, action: 'verify', evidenceRefs: { url: 'foreign' } } })).toThrow();
    expect(f.domain.taskAction).toHaveBeenCalledTimes(6);
  });
  it('bounds total catch-up at 100 rows and advances fairly even when a tenant fails', async () => {
    const f = fixture(), tenants = Array.from({ length: 10 }, (_, i) => `tenant-${i}`);
    f.domain.listDueTenants.mockResolvedValueOnce(tenants.map(tenantId => ({ tenantId, taskEligible: true, visitEligible: false }))).mockResolvedValueOnce([]);
    f.domain.runDueTasks.mockRejectedValueOnce(new Error('tenant owner unavailable'));
    await (f.service as any).runDueBatch();
    expect(f.domain.runDueTasks).toHaveBeenCalledTimes(10);
    expect(f.domain.runAcceptanceDueTasks).toHaveBeenCalledTimes(10);
    expect(f.domain.runDueTasks.mock.calls.every(([input]) => input.limit === 10)).toBe(true);
    await (f.service as any).runDueBatch();
    expect(f.domain.listDueTenants).toHaveBeenLastCalledWith({ afterTenantId: 'tenant-9', limit: 10 });
    expect(f.domain.replayOperationsLedgerOutbox).not.toHaveBeenCalled();
    await f.service.onModuleDestroy();
  });
  it('runs Visit-only and task-only tenants through their own owners in one ordered page', async () => {
    const f = fixture(), previous = process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED;
    process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = 'true';
    try {
      f.domain.listDueTenants.mockResolvedValue([{ tenantId: 'task', taskEligible: true, visitEligible: false },
        { tenantId: 'visit', taskEligible: false, visitEligible: true }]);
      await (f.service as unknown as { runDueBatch(): Promise<void> }).runDueBatch();
      expect(f.domain.runDueTasks).toHaveBeenCalledTimes(1);
      expect(f.domain.runDueTasks).toHaveBeenCalledWith({ tenantId: 'task', limit: 10 });
      expect(f.domain.runAcceptanceDueTasks).toHaveBeenCalledTimes(1);
      expect(f.domain.runDueVisitFollowUps).toHaveBeenCalledTimes(1);
      expect(f.domain.runDueVisitFollowUps).toHaveBeenCalledWith({ tenantId: 'visit', limit: 10 });
    } finally {
      await f.service.onModuleDestroy();
      if (previous === undefined) delete process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED; else process.env.OPERATIONS_VISIT_FOLLOW_UP_QUALIFIED = previous;
    }
  });
  it('does not overlap ticks and stops admitting tenants during shutdown', async () => {
    const f = fixture(); let release!: () => void, started!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; }), entered = new Promise<void>(resolve => { started = resolve; });
    f.domain.listDueTenants.mockResolvedValue(['tenant-a', 'tenant-b'].map(tenantId => ({ tenantId, taskEligible: true, visitEligible: false })));
    f.domain.runDueTasks.mockImplementationOnce(async () => { started(); await held; return { scanned: 1, emitted: 1 }; });
    const first = (f.service as any).runDueBatch(); await entered;
    const second = (f.service as any).runDueBatch();
    expect(f.domain.listDueTenants).toHaveBeenCalledTimes(1);
    const shutdown = f.service.onModuleDestroy(); release(); await Promise.all([first, second, shutdown]);
    expect(f.domain.runDueTasks).toHaveBeenCalledTimes(1);
    await (f.service as any).runDueBatch(); expect(f.domain.listDueTenants).toHaveBeenCalledTimes(1);
  });
  it('uses one unreferenced lifecycle timer and removes it on shutdown', async () => {
    jest.useFakeTimers(); const f = fixture();
    f.service.onModuleInit(); f.service.onModuleInit();
    jest.advanceTimersByTime(5000); await (f.service as any).dueRun;
    expect(f.domain.listDueTenants).toHaveBeenCalledTimes(1);
    await f.service.onModuleDestroy(); jest.advanceTimersByTime(10_000);
    expect(f.domain.listDueTenants).toHaveBeenCalledTimes(1);
  });
});
