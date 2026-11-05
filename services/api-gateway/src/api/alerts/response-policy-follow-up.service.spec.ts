import { ResponsePolicyFollowUpChoicesService } from './response-policy-follow-up.service';

describe('staff follow-up choices', () => {
  const policy = { tenantId: 'tenant', selectors: [{ registryIds: ['camera'] }] } as never;
  const user = { sub: 'admin', roles: ['admin'], principalType: 'user' } as never;
  function fixture() {
    const workflow = { workflowId: 'north', name: 'North', revision: 'r1', cameraIds: ['camera'] };
    const selected = { workflow: { id: 'north', cameraIds: ['camera'] }, policy: { revision: 'r1', transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } } };
    const ledger = { taskPolicyList: jest.fn().mockResolvedValue({ items: [workflow], nextCursor: null }), taskPolicyRead: jest.fn().mockResolvedValue(selected) };
    const iam = { listUserPrincipals: jest.fn().mockResolvedValue({ data: [{ id: 'staff', sub: 'staff', enabled: true, username: 'Staff' }] }), resolveTaskRoles: jest.fn().mockResolvedValue({ activeRoleIds: ['worker'], matchedRoleIds: ['worker'] }) };
    const permissions = { resolveAllowedCameraIds: jest.fn().mockResolvedValue(['camera']), resolvePermissions: jest.fn().mockImplementation(async (_tenant, _type, id) => id === 'admin' ? ['iam.bindings.read'] : ['operations.ledger.read', 'operations.events.review']) };
    return { ledger, iam, permissions, service: new ResponsePolicyFollowUpChoicesService(ledger as never, iam as never, permissions as never) };
  }
  it('returns only staff with current task roles and camera permissions, and denies unavailable scope or roles', async () => {
    const f = fixture();
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ workflowId: 'north', principals: [{ id: 'staff', label: 'Staff' }] }] });
    f.iam.listUserPrincipals.mockResolvedValueOnce({ data: [{ id: 'staff', sub: 'staff', enabled: false, username: 'Staff' }] });
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ principals: [] }] });
    f.ledger.taskPolicyRead.mockResolvedValueOnce({ workflow: { id: 'north', cameraIds: ['camera'] }, policy: { revision: 'changed', transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } } });
    await expect(f.service.list({ policy }, 'tenant', user)).rejects.toThrow('Staff choices unavailable');
    f.iam.resolveTaskRoles.mockResolvedValue({ activeRoleIds: ['worker'], matchedRoleIds: [] });
    await expect(f.service.list({ policy }, 'tenant', user)).resolves.toMatchObject({ items: [{ principals: [] }] });
    f.permissions.resolveAllowedCameraIds.mockResolvedValue([]);
    await expect(f.service.list({ policy }, 'tenant', user)).rejects.toThrow('Staff choices unavailable');
  });
});
