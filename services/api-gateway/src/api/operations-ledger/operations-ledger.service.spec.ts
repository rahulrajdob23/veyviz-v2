jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(),
}));

import { of, throwError } from 'rxjs';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { OperationsLedgerService } from './operations-ledger.service';
import { OperationsLedgerRoutingAreaCreateBodySchema, OperationsLedgerTaskPolicyBodySchema } from './operations-ledger.schemas';

const mockedCreateInternalTcpClient =
  createInternalTcpClient as jest.MockedFunction<
    typeof createInternalTcpClient
  >;

describe('OperationsLedgerService', () => {
  it('shows only exact assigned staff labels to an authorized event reader and refuses stale or foreign labels', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const event = { id: 'event-a', tenantId: 'tenant-a', cameraId: 'display-a', registryId: 'cam-a', version: 2, task: { assigneeId: 'person-a', backupId: 'person-b' } };
    const send = jest.fn().mockReturnValue(of(event)); mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { readStaffLabels: jest.fn().mockResolvedValue({ available: true, items: [{ id: 'person-a', label: 'Alex' }, { id: 'person-b', label: 'Blair' }] }) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    const input = { tenantId: 'tenant-a', exceptionId: 'event-a', user: { sub: 'reader', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.ledger.read'], raw: {} } };
    await expect(service.getException(input)).resolves.toMatchObject({ taskLabels: [{ id: 'person-a', label: 'Alex' }, { id: 'person-b', label: 'Blair' }] });
    expect(iam.readStaffLabels).toHaveBeenCalledWith('tenant-a', ['person-a', 'person-b']);
    iam.readStaffLabels.mockResolvedValueOnce({ available: true, items: [{ id: 'foreign', label: 'Foreign' }, { id: 'person-b', label: 'Blair' }] });
    expect(await service.getException(input)).not.toHaveProperty('taskLabels');
    send.mockReturnValueOnce(of(event)).mockReturnValueOnce(of({ ...event, version: 3 }));
    await expect(service.getException(input)).rejects.toThrow('Task labels are unavailable');
    send.mockReturnValueOnce(of(event)).mockReturnValueOnce(of({ ...event, registryId: 'foreign' }));
    await expect(service.getException(input)).rejects.toThrow('Task labels are unavailable');
    send.mockReturnValueOnce(of(event)).mockReturnValueOnce(of({ ...event, tenantId: 'foreign' }));
    await expect(service.getException(input)).rejects.toThrow('Task labels are unavailable');
    iam.readStaffLabels.mockResolvedValueOnce({ available: false });
    expect(await service.getException(input)).not.toHaveProperty('taskLabels');
  });
  it('requires fresh tenant-wide permission and active tenant roles for policy changes', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockReturnValue(of({ policy: null }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue([]) };
    const iam = { resolveTaskRoles: jest.fn().mockResolvedValue({ activeRoleIds: ['role-a'] }) };
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['operations.rules.write']) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never, resolver as never);
    const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    const policy = { revision: 'new', attendanceDueMs: 60000, escalationRoleId: 'role-a',
      transitionRoles: Object.fromEntries(actions.map(a => [a, ['role-a']])), evidenceKinds: Object.fromEntries(actions.map(a => [a, ['recordingId']])) };
    const input = { tenantId: 'tenant-a', user: { sub: 'human-a', tenantId: 'tenant-a', roles: ['admin'], permissions: ['operations.rules.write'], raw: {} },
      body: { commandId: 'command', expectedRevision: null, policy } };
    await service.taskPolicyWrite(input as never);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'operations.ledger.task-policy.write.v1' }), expect.objectContaining({ tenantId: 'tenant-a' }));
    resolver.resolvePermissions.mockResolvedValueOnce([]);
    await expect(service.taskPolicyWrite(input as never)).rejects.toThrow('Tenant-wide policy permission');
    iam.resolveTaskRoles.mockResolvedValueOnce({ activeRoleIds: [] });
    await expect(service.taskPolicyWrite(input as never)).rejects.toThrow('active tenant roles');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('accepts explicit Ticketing closure only with a complete authorized named workflow', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockReturnValue(of({}));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { resolveTaskRoles: jest.fn().mockResolvedValue({ activeRoleIds: ['role-a'] }) };
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['operations.rules.write']) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never, resolver as never);
    const user = { sub: 'admin', tenantId: 'tenant-a', roles: ['admin'], permissions: ['operations.rules.write'], raw: {} };
    const actions = ['assign', 'accept', 'attend', 'resolve', 'verify', 'reopen'];
    const policy = { revision: 'new', attendanceDueMs: 60000, acceptanceDueMs: 60000, escalationRoleId: 'role-a',
      transitionRoles: Object.fromEntries(actions.map(action => [action, ['role-a']])),
      evidenceKinds: Object.fromEntries(actions.map(action => [action, ['recordingId']])) };
    const ticketingClosure = { verificationRequired: true };
    const legacy = { commandId: 'command', expectedRevision: null, policy };
    const named = { ...legacy, workflowId: 'test-workflow', name: 'Test workflow', cameraIds: ['cam-a'], ticketingClosure };
    const parsed = OperationsLedgerTaskPolicyBodySchema.parse(named);
    expect(OperationsLedgerTaskPolicyBodySchema.safeParse(legacy).success).toBe(true);
    expect(OperationsLedgerTaskPolicyBodySchema.safeParse({ ...legacy, ticketingClosure }).success).toBe(false);
    expect(OperationsLedgerTaskPolicyBodySchema.safeParse({ ...named, policy: { ...policy, acceptanceDueMs: undefined } }).success).toBe(false);
    expect(OperationsLedgerTaskPolicyBodySchema.safeParse({
      ...named, policy: { ...policy, transitionRoles: { ...policy.transitionRoles, verify: [] } },
    }).success).toBe(false);
    expect(OperationsLedgerTaskPolicyBodySchema.safeParse({
      ...named, ticketingClosure: { ...ticketingClosure, tenantId: 'foreign' },
    }).success).toBe(false);
    await service.taskPolicyWrite({ tenantId: 'tenant-a', user, body: parsed });
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.task-policy.write.v3' }, expect.objectContaining({
      tenantId: 'tenant-a', allowedCameraIds: ['cam-a'],
      body: expect.objectContaining({ actorId: 'admin', workflowId: 'test-workflow', ticketingClosure }),
    }));
    objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce(['foreign']);
    await expect(service.taskPolicyWrite({ tenantId: 'tenant-a', user, body: parsed })).rejects.toThrow('Task policy is unavailable');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('lists named workflow choices only for the current tenant administrator and camera scope', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockReturnValue(of({ defaultAvailable: true, items: [{ workflowId: 'north', name: 'North', revision: 'v1', cameraIds: ['cam-a'] }], nextCursor: null }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['operations.rules.write']) };
    const service = new OperationsLedgerService(objectAuth as never, undefined, resolver as never);
    const user = { sub: 'admin', tenantId: 'tenant-a', roles: ['admin'], permissions: ['operations.rules.write'], raw: {} };
    expect(await service.taskPolicyList({ tenantId: 'tenant-a', user, body: { limit: 10 } })).toMatchObject({ items: [{ workflowId: 'north', name: 'North' }] });
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.task-policy.list.v1' }, expect.objectContaining({ allowedCameraIds: ['cam-a'], body: expect.objectContaining({ actorId: 'admin', limit: 10 }) }));
    resolver.resolvePermissions.mockResolvedValueOnce([]); await expect(service.taskPolicyList({ tenantId: 'tenant-a', user, body: {} })).rejects.toThrow('Tenant-wide policy permission');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('filters the role queue by fresh camera membership and denies revoked acknowledgements', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.task-policy.read.v1'
      ? { policy: { revision: 'r', escalationRoleId: 'role-a', transitionRoles: { accept: ['role-a'] } } }
      : cmd === 'operations.ledger.role-queue.list.v1' ? { items: [{ id: 'queue-a', event: { id: 'event-a', cameraId: 'cam-a', version: 2 } }], hasMore: false }
      : cmd === 'operations.ledger.exceptions.get' ? { cameraId: 'cam-a' } : { status: 'acknowledged' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a', 'cam-b']) };
    const iam = { resolveTaskRoles: jest.fn().mockImplementation((_tenant, body) => Promise.resolve({ matchedRoleIds: body.cameraId === 'cam-a' ? ['role-a'] : [] })) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    const user = { sub: 'worker', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} };
    await expect(service.roleQueue({ tenantId: 'tenant-a', user })).resolves.toEqual({ available: true, items: [expect.objectContaining({ id: 'queue-a' })], hasMore: false });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'operations.ledger.role-queue.list.v1' }), expect.objectContaining({ allowedCameraIds: ['cam-a'] }));
    iam.resolveTaskRoles.mockResolvedValueOnce({ matchedRoleIds: [] });
    await expect(service.acknowledgeRoleQueue({ tenantId: 'tenant-a', user, eventId: 'event-a', escalationId: 'queue-a', body: { commandId: 'ack', expectedVersion: 2 } })).rejects.toThrow('Current escalation role');
    expect(send.mock.calls.filter(([command]) => command.cmd === 'operations.ledger.role-queue.ack.v1')).toHaveLength(0);
  });

  it('never exposes task capabilities outside the original Ledger read scope', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockReturnValue(of(null));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockImplementation(({ permissionId }) => Promise.resolve(permissionId === 'operations.events.review' ? ['camera-a'] : ['camera-b'])) };
    const iam = { resolveTaskRoles: jest.fn() };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    const user = { sub: 'person', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} };
    await expect(service.taskCapabilities({ tenantId: 'tenant-a', eventId: 'event-a', user })).resolves.toBeNull();
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'operations.ledger.exceptions.get' }), expect.objectContaining({ allowedCameraIds: [] }));
    expect(iam.resolveTaskRoles).not.toHaveBeenCalled();
  });

  it('reports unavailable capabilities when the tenant has no task policy', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.exceptions.get' ? { cameraId: 'cam-a' } : { policy: null }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const iam = { resolveTaskRoles: jest.fn() };
    const service = new OperationsLedgerService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) } as never, iam as never);
    const user = { sub: 'person', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} };
    await expect(service.taskCapabilities({ tenantId: 'tenant-a', eventId: 'event-a', user })).resolves.toEqual({ available: false, actions: [] });
    expect(iam.resolveTaskRoles).not.toHaveBeenCalled();
  });

  it('reads task capabilities using fresh explicit scope and the authenticated human', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.exceptions.get' ? { cameraId: 'cam-a' } :
      cmd === 'operations.ledger.task-policy.read.v1' ? { policy: { revision: 'r', escalationRoleId: 'role-a', transitionRoles: { accept: ['role-a'] } } } :
        { available: true, policyRevision: 'r', actions: [{ action: 'accept', evidenceRefs: {} }] }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { resolveTaskRoles: jest.fn().mockResolvedValue({ activeRoleIds: ['role-a'], matchedRoleIds: ['role-a'] }) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    await service.taskCapabilities({ tenantId: 'tenant-a', eventId: 'event-a', user: { sub: 'person', tenantId: 'tenant-a', roles: ['supervisor'], permissions: ['operations.events.review'], raw: {} } });
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({ permissionId: 'operations.events.review', requireExplicitCameraIds: true }));
    expect(iam.resolveTaskRoles).toHaveBeenCalledWith('tenant-a', expect.objectContaining({ mode: 'membership', principalId: 'person', cameraId: 'cam-a' }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ cmd: 'operations.ledger.tasks.capabilities.v1' }), expect.objectContaining({ allowedCameraIds: ['cam-a'], body: expect.objectContaining({ actorId: 'person', actorRole: 'role-a' }) }));
  });
  it('refreshes camera authorization on every versioned replay and stamps the trusted actor', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockReturnValue(of({ id: 'event-a' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValueOnce(['cam-a']).mockResolvedValueOnce([]) };
    const service = new OperationsLedgerService(objectAuth as never);
    const request = { tenantId: 'tenant-a', eventId: 'event-a', body: { status: 'reviewing', commandId: 'command-a', expectedVersion: 0,
      actorId: 'forged', actorRole: 'forged' }, user: { sub: 'trusted-supervisor', tenantId: 'tenant-a',
      roles: ['supervisor', 'viewer'], permissions: ['operations.events.review'], raw: {} } };
    await service.reviewEventV2(request as never); await service.reviewEventV2(request as never);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledTimes(2);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenLastCalledWith(expect.objectContaining({
      permissionId: 'operations.events.review', requireExplicitCameraIds: true,
    }));
    expect(send.mock.calls[0][1]).toMatchObject({ tenantId: 'tenant-a', allowedCameraIds: ['cam-a'],
      body: { actorId: 'trusted-supervisor', actorRole: 'supervisor', commandId: 'command-a', expectedVersion: 0 } });
    expect(send.mock.calls[1][1].allowedCameraIds).toEqual([]);
  });
  it('resolves the frozen named workflow before current-camera IAM roles and refuses a workflow switch', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.exceptions.get' ? { cameraId: 'display-camera', registryId: 'cam-a', task: { state: 'assigned', workflowId: 'north' } } :
      cmd === 'operations.ledger.task-policy.read.v1' ? { policy: { revision: 'north-v1', escalationRoleId: 'north-role', transitionRoles: { accept: ['north-role'] } } } :
        { available: true, policyRevision: 'north-v1', workflowId: 'north', actions: [{ action: 'accept', evidenceRefs: {} }] }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { resolveTaskRoles: jest.fn().mockResolvedValue({ matchedRoleIds: ['north-role'] }) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    const user = { sub: 'worker', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} };
    expect(await service.taskCapabilities({ tenantId: 'tenant-a', eventId: 'event-a', user })).toMatchObject({ available: true, workflowId: 'north' });
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.task-policy.read.v1' }, expect.objectContaining({ allowedCameraIds: ['cam-a'], body: expect.objectContaining({ workflowId: 'north' }) }));
    expect(iam.resolveTaskRoles).toHaveBeenCalledWith('tenant-a', expect.objectContaining({ cameraId: 'cam-a', roleIds: ['north-role'] }));
    await expect(service.taskAction({ tenantId: 'tenant-a', eventId: 'event-a', user, body: { action: 'assign', workflowId: 'south', assigneeId: 'worker', commandId: 'x', expectedVersion: 1 } })).rejects.toThrow('Task authorization is unavailable');
    objectAuth.resolveAllowedCameraIds.mockResolvedValue(['display-camera']);
    await expect(service.taskCapabilities({ tenantId: 'tenant-a', eventId: 'event-a', user })).resolves.toBeNull();
  });

  it('limits a named role queue to the current camera and current role membership', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.task-policy.read.v1'
      ? { policy: { revision: 'north-v1', escalationRoleId: 'north-role' } }
      : { items: [{ event: { id: 'permitted-event' } }], hasMore: false }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { resolveTaskRoles: jest.fn().mockResolvedValue({ matchedRoleIds: ['north-role'] }) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    const user = { sub: 'worker', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} };
    expect(await service.roleQueue({ tenantId: 'tenant-a', workflowId: 'north', user })).toMatchObject({ available: true, items: [{ event: { id: 'permitted-event' } }] });
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.task-policy.read.v1' }, expect.objectContaining({ allowedCameraIds: ['cam-a'], body: expect.objectContaining({ workflowId: 'north', scopedQueue: true }) }));
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.role-queue.list.v1' }, expect.objectContaining({ workflowId: 'north', allowedCameraIds: ['cam-a'], roleId: 'north-role' }));
    iam.resolveTaskRoles.mockResolvedValue({ matchedRoleIds: [] });
    send.mockClear();
    expect(await service.roleQueue({ tenantId: 'tenant-a', workflowId: 'north', user })).toEqual({ available: true, items: [], hasMore: false });
    expect(send).not.toHaveBeenCalledWith({ cmd: 'operations.ledger.role-queue.list.v1' }, expect.anything());
    iam.resolveTaskRoles.mockResolvedValue({ matchedRoleIds: ['north-role'] });
    objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce(['cam-a']).mockResolvedValueOnce(['cam-a']).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    await expect(service.roleQueue({ tenantId: 'tenant-a', workflowId: 'north', user })).rejects.toThrow('Task authorization is unavailable');
  });

  it('lists current eligible named assignees and preserves authorized owner receipt replay', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const policy = { revision: 'r1', escalationRoleId: 'role', transitionRoles: { assign: ['role'], accept: ['role'], attend: ['role'], resolve: ['role'] } };
    let eventVersion = 3, assignable = true;
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.exceptions.get' ? { cameraId: 'display', registryId: 'cam-a', version: eventVersion } : cmd === 'operations.ledger.task-policy.read.v1' ? { policy } : cmd === 'operations.ledger.tasks.capabilities.v1' ? { available: true, policyRevision: 'r1', actions: assignable ? [{ action: 'assign', evidenceRefs: {} }] : [] } : { id: 'event-a' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { listUserPrincipals: jest.fn().mockResolvedValue({ data: [{ id: 'worker', sub: 'worker', enabled: true, firstName: 'Worker' }, { id: 'disabled', sub: 'disabled', enabled: false, username: 'Disabled' }, { id: 'unnamed', sub: 'unnamed', enabled: true }] }),
      readStaffEnabled: jest.fn().mockImplementation(async (_tenant, ids) => ({ available: true, items: ids.map((id: string) => ({ id, enabled: id === 'worker' })) })),
      resolveTaskRoles: jest.fn().mockResolvedValue({ matchedRoleIds: ['role'] }) };
    const resolver = { resolvePermissions: jest.fn().mockResolvedValue(['operations.ledger.read', 'operations.events.review']) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never, resolver as never);
    const user = { sub: 'supervisor', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} };
    const input = { tenantId: 'tenant-a', eventId: 'event-a', user };
    expect(await service.taskAssignees(input)).toEqual({ items: [{ id: 'worker', label: 'Worker' }], limited: false });
    expect(iam.listUserPrincipals).toHaveBeenCalledWith('tenant-a', undefined, 50);
    iam.listUserPrincipals.mockResolvedValueOnce({ data: Array.from({ length: 50 }, (_, index) => index === 0 ? { id: 'worker', sub: 'worker', enabled: true, firstName: 'Worker' } : { id: `unnamed-${index}`, sub: `unnamed-${index}`, enabled: true }) });
    expect(await service.taskAssignees({ ...input, query: 'Worker' })).toEqual({ items: [{ id: 'worker', label: 'Worker' }], limited: true });
    const command = { ...input, body: { action: 'assign' as const, commandId: 'task', expectedVersion: 3, assigneeId: 'worker' } };
    await service.taskAction(command);
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.tasks.action.v1' }, expect.objectContaining({ body: expect.objectContaining({ assigneeId: 'worker' }) }));
    eventVersion = 4; await service.taskAction(command); // A committed command may be replayed after its reply was lost.
    expect(send.mock.calls.filter(([value]) => value.cmd === 'operations.ledger.tasks.action.v1')).toHaveLength(2);
    policy.transitionRoles.assign.push('other-role'); let actorReads = 0;
    iam.resolveTaskRoles.mockImplementation(async (_tenant, body) => ({ matchedRoleIds: body.principalId === 'supervisor' && ++actorReads > 1 ? ['other-role'] : ['role'] }));
    await expect(service.taskAction(command)).rejects.toThrow('Task authorization is unavailable');
    expect(send.mock.calls.filter(([value]) => value.cmd === 'operations.ledger.tasks.action.v1')).toHaveLength(2);
    iam.resolveTaskRoles.mockResolvedValue({ matchedRoleIds: ['role'] });
    assignable = false; const directoryReads = iam.listUserPrincipals.mock.calls.length;
    await expect(service.taskAssignees(input)).rejects.toThrow('Task authorization is unavailable');
    expect(iam.listUserPrincipals).toHaveBeenCalledTimes(directoryReads);
    iam.resolveTaskRoles.mockResolvedValue({ matchedRoleIds: [] });
    await expect(service.taskAssignees(input)).rejects.toThrow('Task authorization is unavailable');
  });

  it('uses the same scope permission and trusted actor for the task-action command', async () => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    const send = jest.fn().mockImplementation(({ cmd }) => of(cmd === 'operations.ledger.exceptions.get' ? { cameraId: 'cam-a' } :
      cmd === 'operations.ledger.task-policy.read.v1' ? { policy: { revision: 'r', escalationRoleId: 'role-a', transitionRoles: { accept: ['role-a'] } } } : { id: 'event-a' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) };
    const iam = { resolveTaskRoles: jest.fn().mockResolvedValueOnce({ matchedRoleIds: ['role-a'] }).mockResolvedValueOnce({ matchedRoleIds: [] }) };
    const service = new OperationsLedgerService(objectAuth as never, iam as never);
    await service.taskAction({ tenantId: 'tenant-a', eventId: 'event-a', body: { action: 'accept', commandId: 'task-a', expectedVersion: 1 },
      user: { sub: 'worker-a', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} } });
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.tasks.action.v1' }, expect.objectContaining({
      allowedCameraIds: ['cam-a'], body: expect.objectContaining({ actorId: 'worker-a', actorRole: 'role-a', action: 'accept' }),
    }));
    await expect(service.taskAction({ tenantId: 'tenant-a', eventId: 'event-a', body: { action: 'accept', commandId: 'task-a', expectedVersion: 1 },
      user: { sub: 'worker-a', tenantId: 'tenant-a', roles: ['viewer'], permissions: ['operations.events.review'], raw: {} } })).rejects.toThrow('Current task role');
    expect(send.mock.calls.filter(([command]) => command.cmd === 'operations.ledger.tasks.action.v1')).toHaveLength(1);
  });
  it.each([undefined, { sub: '' }, { sub: 'machine-a', principalType: 'client' }, { sub: 'device-a', principalType: 'device' }])(
    'rejects missing or machine mutation actors before any owner command', async user => {
      const send = jest.fn().mockReturnValue(of({}));
      mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
      const service = new OperationsLedgerService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-a']) } as never);
      const request = { tenantId: 'tenant-a', eventId: 'event-a', user, body: { status: 'reviewing', commandId: 'command-a', expectedVersion: 0 } };
      await expect(service.reviewEvent(request as never)).rejects.toThrow();
      await expect(service.reviewEventV2(request as never)).rejects.toThrow();
      const decision = { ...request, exceptionId: 'event-a', body: { decision: 'resolved', commandId: 'decision-a', expectedVersion: 0 } };
      await expect(service.decideException(decision as never)).rejects.toThrow();
      await expect(service.decideExceptionV2(decision as never)).rejects.toThrow();
      await expect(service.taskAction({ ...request, body: { action: 'accept', commandId: 'task-a', expectedVersion: 0 } } as never)).rejects.toThrow();
      expect(send).not.toHaveBeenCalled();
    });
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    delete process.env.VV_TENANT_MENU_CONFIG_JSON;
  });

  it('reads incident triage through explicit Ledger permission and IAM camera scope', async () => {
    const response = { items: [], latest: null, total: 0, generatedAt: 1000 };
    const send = jest.fn().mockReturnValue(of(response));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) };
    const service = new OperationsLedgerService(objectAuth as never);
    await expect(service.listAlertTriage({ tenantId: 'tenant-a', query: { incidentId: 'incident-a', limit: 20 } })).resolves.toEqual(response);
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: 'tenant-a', permissionId: 'operations.ledger.read', requireExplicitCameraIds: true,
    }));
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.alert-triage.list.v1' }, expect.objectContaining({
      tenantId: 'tenant-a', incidentId: 'incident-a', limit: 20,
      allowedCameraIds: ['cam-1'], permissionId: 'operations.ledger.read', internalToken: 'test-token',
    }));
  });

  it('does not bypass the tenant module gate for the new triage reader', async () => {
    process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({ 'tenant-a': { topLevel: { operationsLedger: false } } });
    const send = jest.fn().mockReturnValue(of([]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn() };
    const service = new OperationsLedgerService(objectAuth as never);
    await expect(service.listAlertTriage({ tenantId: 'tenant-a', query: { incidentId: 'incident-a' } })).rejects.toThrow(ForbiddenException);
    expect(send).not.toHaveBeenCalled();
    expect(objectAuth.resolveAllowedCameraIds).not.toHaveBeenCalled();
  });

  it('forwards the dedicated triage report query and keeps the legacy report request compatible', async () => {
    const send = jest.fn().mockReturnValue(of([]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) };
    const service = new OperationsLedgerService(objectAuth as never);
    const query = { siteId: 'site-a', section: 'alerts_triage' as const, from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z', cursor: 'opaque', limit: 20 };
    await service.reportData({ tenantId: 'tenant-a', query });
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.report_data' }, expect.objectContaining({
      tenantId: 'tenant-a', ...query, allowedCameraIds: ['cam-1'], internalToken: 'test-token',
    }));
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenLastCalledWith(expect.objectContaining({ permissionId: 'operations.reports.run', requireExplicitCameraIds: true }));
    objectAuth.resolveAllowedCameraIds.mockResolvedValue(undefined as never);
    await expect(service.reportData({ tenantId: 'tenant-a', query: { siteId: 'site-a' } })).resolves.toEqual([]);
    expect(objectAuth.resolveAllowedCameraIds.mock.calls[1][0]).not.toHaveProperty('requireExplicitCameraIds');
  });

  it('requests exact camera scope only when creating a report containing the triage section', async () => {
    const send = jest.fn().mockReturnValue(of({ id: 'report-a' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) };
    const service = new OperationsLedgerService(objectAuth as never);
    await service.createReport({ tenantId: 'tenant-a', user: { sub: 'user-a', tenantId: 'tenant-a', roles: ['viewer'], permissions: [], raw: {} }, body: {
      siteId: 'site-a', from: '2026-10-01T00:00:00Z', to: '2026-10-02T00:00:00Z',
      areaIds: [], sections: ['alerts_triage'],
    } });
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith(expect.objectContaining({ permissionId: 'operations.reports.run', requireExplicitCameraIds: true }));
    expect(send).toHaveBeenCalledWith({ cmd: 'operations.ledger.reports.create' }, expect.objectContaining({ body: expect.objectContaining({ sections: ['alerts_triage'] }), allowedCameraIds: ['cam-1'] }));
  });

  it.each(['triage', 'legacy'] as const)('preserves a bounded owner conflict code through the %s RPC error mapping', async (reader) => {
    const send = jest.fn().mockReturnValue(throwError(() => ({ statusCode: 409, code: 'ALERT_TRIAGE_TRANSITION_CONFLICT', message: 'Stored receipt conflicts' })));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({ resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']) } as never);
    const request = reader === 'triage'
      ? service.listAlertTriage({ tenantId: 'tenant-a', query: { incidentId: 'incident-a' } })
      : service.listEvents({ tenantId: 'tenant-a', query: {} });
    const error = await request.catch(value => value);
    expect(error).toBeInstanceOf(ConflictException);
    if (!(error instanceof ConflictException)) throw error;
    expect(error.getResponse()).toMatchObject({ statusCode: 409, code: 'ALERT_TRIAGE_TRANSITION_CONFLICT' });
  });

  it('targets the operations-ledger owner service before analytics compatibility', async () => {
    const send = jest.fn().mockReturnValue(of([{ id: 'op-1' }]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    } as never);

    await service.listEvents({
      tenantId: 'tenant-a',
      query: {},
      user: {
        sub: 'user-1',
        tenantId: 'tenant-a',
        roles: ['viewer'],
        permissions: ['operations.ledger.read'],
        raw: {},
      },
    });

    expect(mockedCreateInternalTcpClient).toHaveBeenCalledWith({
      hostEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_HOST',
        'OPERATIONS_LEDGER_HOST',
        'ANALYTICS_SERVICE_HOST',
        'ANALYTICS_HOST',
      ],
      portEnvKeys: [
        'OPERATIONS_LEDGER_SERVICE_PORT',
        'OPERATIONS_LEDGER_PORT',
        'ANALYTICS_SERVICE_PORT',
        'ANALYTICS_PORT',
      ],
      defaultHost: 'operations-ledger-service',
      defaultPort: 7001,
    });
  });

  it('lists events through the operations-ledger target with camera object scope', async () => {
    const send = jest.fn().mockReturnValue(of([{ id: 'op-1' }]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService(objectAuth as never);

    await expect(
      service.listEvents({
        tenantId: 'tenant-a',
        query: { siteId: 'fuel-1', status: 'open', limit: '50' },
        user: {
          sub: 'user-1',
          tenantId: 'tenant-a',
          roles: ['viewer'],
          permissions: ['operations.ledger.read'],
          raw: {},
        },
        sourceIp: '127.0.0.1',
      }),
    ).resolves.toEqual([{ id: 'op-1' }]);

    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      permissionId: 'operations.ledger.read',
      user: expect.objectContaining({ sub: 'user-1' }),
      sourceIp: '127.0.0.1',
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.events' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        siteId: 'fuel-1',
        status: 'open',
        limit: '50',
        allowedCameraIds: ['cam-1'],
        internalToken: 'test-token',
      }),
    );
  });

  it('upserts areas through the operations-ledger target with actor and camera scope', async () => {
    const send = jest.fn().mockReturnValue(of({ id: 'area-1' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService(objectAuth as never);

    await expect(
      service.upsertArea({
        tenantId: 'tenant-a',
        body: {
          id: 'area-1',
          siteId: 'site-1',
          name: 'Area 1',
          areaType: 'queue',
          cameraIds: ['cam-1'],
          drawingRefs: [
            {
              registryId: 'cam-1',
              calibrationVersion: 1,
              lineIds: [],
              polygonIds: ['poly-1'],
            },
          ],
          enabledRulePackIds: ['occupancy_above_limit'],
          enabled: true,
        },
        user: {
          sub: 'admin-1',
          jti: 'request-1',
          tenantId: 'tenant-a',
          roles: ['admin'],
          permissions: ['operations.context.write'],
          raw: {},
        },
        sourceIp: '127.0.0.1',
      }),
    ).resolves.toEqual({ id: 'area-1' });

    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      permissionId: 'operations.context.write',
      user: expect.objectContaining({ sub: 'admin-1' }),
      sourceIp: '127.0.0.1',
    });
    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.areas.upsert' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        allowedCameraIds: ['cam-1'],
        body: expect.objectContaining({
          id: 'area-1',
          siteId: 'site-1',
          actorId: 'admin-1',
          actorRole: 'admin',
          requestId: 'request-1',
        }),
        internalToken: 'test-token',
      }),
    );
  });

  it('sends review actor details without requiring a separate report tab', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of({ id: 'op-1', status: 'resolved' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: objectAuth.resolveAllowedCameraIds,
    } as never);

    await service.reviewEvent({
      tenantId: 'tenant-a',
      eventId: 'op-1',
      body: { status: 'resolved', note: 'Checked with supervisor' },
      user: {
        sub: 'user-1',
        jti: 'request-1',
        tenantId: 'tenant-a',
        roles: ['supervisor'],
        permissions: ['operations.events.review'],
        raw: {},
      },
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.events.review' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        eventId: 'op-1',
        allowedCameraIds: ['cam-1'],
        body: {
          status: 'resolved',
          note: 'Checked with supervisor',
          actorId: 'user-1',
          actorRole: 'supervisor',
          requestId: 'request-1',
        },
        internalToken: 'test-token',
      }),
    );
    expect(objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      permissionId: 'operations.events.review',
      user: expect.objectContaining({ sub: 'user-1' }),
      requireExplicitCameraIds: true,
      sourceIp: undefined,
    });
  });

  it('lists generic rule templates through analytics', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of([{ id: 'controlled_area_entry_outside_window' }]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: jest.fn(),
    } as never);

    await expect(service.listRuleTemplates('tenant-a')).resolves.toEqual([
      { id: 'controlled_area_entry_outside_window' },
    ]);

    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.rule_templates' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'test-token',
      }),
    );
  });

  it('preserves disabled-module errors from analytics as forbidden responses', async () => {
    const send = jest.fn().mockReturnValue(
      throwError(() => ({
        statusCode: 403,
        message: 'Operations Ledger is not enabled for this tenant or site.',
      })),
    );
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: jest.fn(),
    } as never);

    await expect(service.listRuleTemplates('tenant-a')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.listRuleTemplates('tenant-a')).rejects.toThrow(
      'Operations Ledger is not enabled for this tenant or site.',
    );
  });

  it('rejects disabled tenants before sending Operations Ledger requests to analytics', async () => {
    process.env.VV_TENANT_MENU_CONFIG_JSON = JSON.stringify({
      'tenant-a': { topLevel: { operationsLedger: false } },
    });
    const send = jest.fn().mockReturnValue(of([]));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService(objectAuth as never);

    await expect(
      service.listEvents({
        tenantId: 'tenant-a',
        query: {},
        user: {
          sub: 'user-1',
          tenantId: 'tenant-a',
          roles: ['viewer'],
          permissions: ['operations.ledger.read'],
          raw: {},
        },
      }),
    ).rejects.toThrow(ForbiddenException);

    expect(objectAuth.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('creates exception decisions with actor details', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of({ id: 'op-1', status: 'authorized' }));
    mockedCreateInternalTcpClient.mockReturnValue({ send } as never);
    const objectAuth = {
      resolveAllowedCameraIds: jest.fn().mockResolvedValue(['cam-1']),
    };
    const service = new OperationsLedgerService({
      resolveAllowedCameraIds: objectAuth.resolveAllowedCameraIds,
    } as never);

    await service.decideException({
      tenantId: 'tenant-a',
      exceptionId: 'op-1',
      body: { decision: 'authorized', note: 'Verified with manager' },
      user: {
        sub: 'user-1',
        jti: 'request-1',
        tenantId: 'tenant-a',
        roles: ['supervisor'],
        permissions: ['operations.events.review'],
        raw: {},
      },
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'operations.ledger.exceptions.decision' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        exceptionId: 'op-1',
        allowedCameraIds: ['cam-1'],
        body: {
          decision: 'authorized',
          note: 'Verified with manager',
          actorId: 'user-1',
          actorRole: 'supervisor',
          requestId: 'request-1',
        },
        internalToken: 'test-token',
      }),
    );
  });
  it('opens only a committed incident task under fresh human, camera and review scope',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='test-token';
    const send=jest.fn().mockImplementation(({cmd})=>of(cmd==='operations.ledger.incidents.task-context.v1'?{available:true,eventId:'event-a'}:
      cmd==='operations.ledger.exceptions.get'?{registryId:'cam-a',cameraId:'display',version:2,task:{workflowId:'north',state:'assigned'}}:
      {policy:{revision:'r1',escalationRoleId:'role-a',transitionRoles:{accept:['role-a']}}}));
    mockedCreateInternalTcpClient.mockReturnValue({send} as never);
    const objectAuth={resolveAllowedCameraIds:jest.fn().mockResolvedValue(['cam-a'])},iam={resolveTaskRoles:jest.fn().mockResolvedValue({matchedRoleIds:['role-a']})};
    const service=new OperationsLedgerService(objectAuth as never,iam as never),user={sub:'person',tenantId:'tenant-a',roles:['viewer'],permissions:['operations.events.review'],raw:{}};
    await expect(service.incidentTaskContext({tenantId:'tenant-a',user,body:{incidentId:'incident-a',commandId:'request-a'}})).resolves.toEqual({available:true,eventId:'event-a'});
    expect(send).toHaveBeenCalledWith({cmd:'operations.ledger.incidents.task-context.v1'},expect.objectContaining({tenantId:'tenant-a',allowedCameraIds:['cam-a'],body:{incidentId:'incident-a',commandId:'request-a',actorId:'person',actorRole:'viewer'}}));
    expect(iam.resolveTaskRoles).not.toHaveBeenCalled();
    objectAuth.resolveAllowedCameraIds.mockResolvedValue(['foreign']);
    await expect(service.incidentTaskContext({tenantId:'tenant-a',user,body:{incidentId:'incident-a',commandId:'request-a'}})).resolves.toEqual({available:false});
    let calls=0;objectAuth.resolveAllowedCameraIds.mockImplementation(async()=>++calls<=3?['cam-a']:[]);
    await expect(service.incidentTaskContext({tenantId:'tenant-a',user,body:{incidentId:'incident-a',commandId:'request-a'}})).rejects.toThrow('Task authorization is unavailable');
    await expect(service.incidentTaskContext({tenantId:'tenant-a',user:{...user,principalType:'client'} as never,body:{incidentId:'incident-a',commandId:'request-a'}})).rejects.toThrow();
  });

  it('rejects a task-cycle change across independently authorized v2 status snapshots',async()=>{
    process.env.INTERNAL_SERVICE_TOKEN='test-token';let reads=0;
    const snapshot={available:true,tenantId:'tenant-a',eventId:'event-a',siteId:'site-a',registryId:'cam-a',expectedPolicyRevision:'r1',task:{cycleId:'cycle-a',eventVersion:2,state:'assigned',assigneeId:'person',workflowId:'north',policyRevision:'r1'},actions:[]};
    const send=jest.fn().mockImplementation(({cmd})=>of(cmd==='operations.ledger.incidents.task-context.v1'?{available:true,eventId:'event-a'}:
      cmd==='operations.ledger.incidents.task-status.v2'?(++reads===1?snapshot:{...snapshot,task:{...snapshot.task,cycleId:'cycle-b'}}):
      cmd==='operations.ledger.exceptions.get'?{registryId:'cam-a',version:2,task:{workflowId:'north',state:'assigned'}}:
      {policy:{revision:'r1',escalationRoleId:'role-a',transitionRoles:{accept:['role-a']}}}));
    mockedCreateInternalTcpClient.mockReturnValue({send} as never);
    const objectAuth={resolveAllowedCameraIds:jest.fn().mockResolvedValue(['cam-a'])},iam={resolveTaskRoles:jest.fn().mockResolvedValue({matchedRoleIds:['role-a']})};
    const service=new OperationsLedgerService(objectAuth as never,iam as never),user={sub:'person',tenantId:'tenant-a',roles:['viewer'],permissions:['operations.events.review'],raw:{}};
    await expect(service.incidentTaskStatusV2({tenantId:'tenant-a',user,body:{incidentId:'incident-a',commandId:'request-a'}})).resolves.toEqual({available:false});
    expect(reads).toBe(2);
    reads=0;iam.resolveTaskRoles.mockReset().mockResolvedValueOnce({matchedRoleIds:['role-a']}).mockResolvedValue({matchedRoleIds:[]});
    await expect(service.incidentTaskStatusV2({tenantId:'tenant-a',user,body:{incidentId:'incident-a',commandId:'request-b'}})).resolves.toEqual({available:false});
    expect(reads).toBe(1);
  });

});


describe('Ticketing routing area creation Gateway boundary', () => {
  const actor = { sub: 'admin-1', jti: 'request-1', tenantId: 'tenant-a', roles: ['admin'],
    principalType: 'user' as const, authnMethod: 'bearer' as const, permissions: ['operations.context.write'], raw: {} };
  const body = { id: 'area-a', siteId: 'site-a', name: 'Entrance', registryId: 'camera-a' };
  const camera = { tenantId: 'tenant-a', siteId: body.siteId, id: body.registryId, permitted: true };
  const success = { id: body.id, siteId: body.siteId, name: body.name, cameraIds: [body.registryId], enabled: true,
    routingRevision: 'ledger-area:11111111-1111-4111-8111-111111111111' };
  const readback = { id: body.id, siteId: body.siteId, name: body.name, tenantId: actor.tenantId,
    ticketingRoutingV3: { revision: success.routingRevision, registryIds: [body.registryId, 'camera-b'] } };
  const input = { tenantId: actor.tenantId, user: actor, body, sourceIp: '192.0.2.4' };
  const keys = ['INTERNAL_SERVICE_TOKEN', 'TICKETING_GROUP_ROUTING_ENABLED', 'TICKETING_STAFF_GROUPS_TENANT_ID'] as const;
  let previous: Array<string | undefined>;
  beforeEach(() => {
    previous = keys.map(key => process.env[key]);
    process.env.INTERNAL_SERVICE_TOKEN = 'test-token';
    process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
    process.env.TICKETING_STAFF_GROUPS_TENANT_ID = actor.tenantId;
  });
  afterEach(() => {
    keys.forEach((key, index) => {
      const value = previous[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  });
  function fixture() {
    const ledger = jest.fn().mockReturnValue(of(success));
    const topology = jest.fn().mockReturnValue(of({ data: [camera] }));
    mockedCreateInternalTcpClient.mockReset().mockReturnValueOnce({ send: ledger } as never)
      .mockReturnValueOnce({ send: topology } as never);
    const objectAuth = { resolveAllowedCameraIds: jest.fn().mockResolvedValue([body.registryId, 'camera-b']) };
    return { ledger, topology, objectAuth, service: new OperationsLedgerService(objectAuth as never) };
  }

  it('reads the exact routing area for an authorized camera without writing to Ledger', async () => {
    const f = fixture();
    const query = { siteId: body.siteId, cameraId: body.registryId };
    f.ledger.mockReturnValueOnce(of([readback]));
    await expect(f.service.routingAreaCapability(input, query)).resolves.toEqual({ ...query, allowed: true, areas: [readback] });
    expect(f.ledger).toHaveBeenCalledWith({ cmd: 'operations.ledger.areas' }, expect.objectContaining({
      tenantId: actor.tenantId, siteId: body.siteId, allowedCameraIds: [body.registryId, 'camera-b'],
      ticketingRoutingCameraId: body.registryId, internalToken: 'test-token',
    }));
    await expect(f.service.routingAreaCapability(input, { ...query, cameraId: 'other' })).rejects.toMatchObject({ status: 403 });
    expect(f.topology).toHaveBeenCalledTimes(1);
    await expect(f.service.routingAreaCapability(input, { ...query, siteId: 'other' })).rejects.toMatchObject({ status: 403 });
    expect(f.ledger).toHaveBeenCalledTimes(1);
  });

  it('holds malformed or foreign routing area evidence and accepts an exact empty readback', async () => {
    const f = fixture();
    const query = { siteId: body.siteId, cameraId: body.registryId };
    const binding = readback.ticketingRoutingV3;
    for (const rows of [[readback, readback], [{ ...readback, tenantId: 'foreign' }], [{ ...readback, siteId: 'other' }],
      [{ ...readback, siteId: ` ${body.siteId}` }], [{ ...readback, drawingRefs: [] }],
      [{ ...readback, ticketingRoutingV3: { ...binding, revision: 'invalid' } }],
      ...[['camera-b'], [body.registryId, 'forbidden'], [body.registryId, body.registryId]].map(registryIds =>
        [{ ...readback, ticketingRoutingV3: { ...binding, registryIds } }])]) {
      f.ledger.mockReturnValueOnce(of(rows));
      await expect(f.service.routingAreaCapability(input, query)).rejects.toMatchObject({ status: 503 });
    }
    f.ledger.mockReturnValueOnce(of([]));
    await expect(f.service.routingAreaCapability(input, query)).resolves.toEqual({ ...query, allowed: true, areas: [] });
  });

  it('sends only the canonical singleton and authenticated actor to the routing area owner', async () => {
    const f = fixture();
    await expect(f.service.createRoutingArea(input)).resolves.toEqual(success);
    expect(f.objectAuth.resolveAllowedCameraIds).toHaveBeenCalledWith({ tenantId: input.tenantId,
      permissionId: 'operations.context.write', user: actor, sourceIp: input.sourceIp, requireExplicitCameraIds: true });
    expect(f.topology).toHaveBeenCalledWith({ cmd: 'cameras.list' }, expect.objectContaining({
      tenantId: input.tenantId, query: { cameraRef: body.registryId, limit: 2 }, internalToken: 'test-token',
    }));
    expect(f.ledger).toHaveBeenCalledWith({ cmd: 'operations.ledger.areas.upsert' }, expect.objectContaining({
      tenantId: input.tenantId, allowedCameraIds: [body.registryId], internalToken: 'test-token',
      body: { mode: 'ticketing-routing-create', id: body.id, siteId: body.siteId, name: body.name,
        cameraIds: [body.registryId], actorId: actor.sub, actorRole: 'admin', requestId: actor.jti },
    }));
  });

  it('refuses spoofed routing area fields, disabled routing and nonmatching human authority before owners', async () => {
    const f = fixture();
    for (const spoofed of [{ tenantId: 'foreign' }, { actorId: 'other' }, { allowedCameraIds: ['camera-a'] },
      { mode: 'ticketing-routing-create' }, { drawingRefs: [] }, { cameraIds: ['camera-b'] }, { registryId: '*' }]) {
      const supplied = { ...body, ...spoofed };
      expect(OperationsLedgerRoutingAreaCreateBodySchema.safeParse(supplied).success).toBe(false);
      await expect(f.service.createRoutingArea({ ...input, body: supplied })).rejects.toThrow();
    }
    await expect(f.service.createRoutingArea({ ...input, user: { ...actor, tenantId: 'foreign' } })).rejects.toThrow('tenant administrator');
    await expect(f.service.createRoutingArea({ ...input, user: { ...actor, roles: ['viewer'] } })).rejects.toThrow('tenant administrator');
    await expect(f.service.createRoutingArea({ ...input, user: { ...actor, authnMethod: 'dashboard-ticket' } })).rejects.toThrow('tenant administrator');
    process.env.TICKETING_STAFF_GROUPS_TENANT_ID = 'different';
    await expect(f.service.createRoutingArea(input)).rejects.toThrow('creation is unavailable');
    process.env.TICKETING_STAFF_GROUPS_TENANT_ID = actor.tenantId;
    delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    await expect(f.service.createRoutingArea(input)).rejects.toThrow('creation is unavailable');
    expect(f.objectAuth.resolveAllowedCameraIds).not.toHaveBeenCalled();
    expect(f.topology).not.toHaveBeenCalled();
    expect(f.ledger).not.toHaveBeenCalled();
  });

  it('requires current camera permission and exactly one active matching Topology identity', async () => {
    const f = fixture();
    f.objectAuth.resolveAllowedCameraIds.mockResolvedValueOnce(['camera-b']);
    await expect(f.service.createRoutingArea(input)).rejects.toThrow('camera scope denied');
    expect(f.topology).not.toHaveBeenCalled();
    for (const data of [[], [camera, camera], [{ ...camera, id: 'alias' }], [{ ...camera, tenantId: 'foreign' }],
      [{ ...camera, siteId: 'foreign' }], [{ ...camera, permitted: false }], [{ ...camera, siteArchived: true }]]) {
      f.topology.mockReturnValueOnce(of({ data }));
      await expect(f.service.createRoutingArea(input)).rejects.toThrow('camera scope denied');
    }
    f.topology.mockReturnValueOnce(throwError(() => new Error('fixture outage')));
    await expect(f.service.createRoutingArea(input)).rejects.toThrow('camera could not be verified');
    expect(f.ledger).not.toHaveBeenCalled();
  });

  it('preserves Ledger create conflicts and rejects unverifiable routing area results', async () => {
    const f = fixture();
    f.ledger.mockReturnValueOnce(throwError(() => ({ statusCode: 409, code: 'TICKETING_ROUTING_AREA_CONFLICT' })));
    await expect(f.service.createRoutingArea(input)).rejects.toBeInstanceOf(ConflictException);
    f.ledger.mockReturnValueOnce(of({ ...success, cameraIds: ['foreign'] }));
    await expect(f.service.createRoutingArea(input)).rejects.toThrow('area could not be verified');
  });
});
