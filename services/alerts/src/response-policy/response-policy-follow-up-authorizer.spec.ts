import { ResponsePolicyFollowUpAuthorizer } from './response-policy-follow-up-authorizer';

it('requires current owner workflow, enabled staff and per-camera task authority', async () => {
  const workflow = { revision: 'r1', attendanceDueMs: 60000, transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } };
  const read = jest.fn(async (_owner: string, command: string) => {
    if (command === 'operations.ledger.staff-workflow.read.v1') return workflow;
    if (command === 'iam.staff-enabled.read.v1') return { available: true, items: [{ id: 'staff', enabled: true }] };
    if (command === 'iam.task-roles.resolve.v1') return { activeRoleIds: ['worker'], matchedRoleIds: ['worker'] };
    return { data: ['operations.ledger.read', 'operations.events.review'] };
  });
  const authorizer = new ResponsePolicyFollowUpAuthorizer(read as never);
  const policy = { tenantId: 'tenant', selectors: [{ registryIds: ['camera'] }], followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } } as never;
  await expect(authorizer.validate(policy)).resolves.toBe(true);
  read.mockImplementationOnce(async () => { throw new Error('stale workflow'); });
  await expect(authorizer.validate(policy)).resolves.toBe(false);
  read.mockImplementationOnce(async () => workflow).mockImplementationOnce(async () => ({ available: true, items: [{ id: 'staff', enabled: false }] }));
  await expect(authorizer.validate(policy)).resolves.toBe(false);
  read.mockImplementationOnce(async () => workflow).mockImplementationOnce(async () => ({ available: true, items: [{ id: 'staff', enabled: true }] }))
    .mockImplementationOnce(async () => ({ activeRoleIds: ['worker'], matchedRoleIds: [] }));
  await expect(authorizer.validate(policy)).resolves.toBe(false);
});
