import { ResponsePolicyFollowUpDispatcher } from './response-policy-follow-up-dispatcher';

it('sends a verified supported task decision and holds unsupported overrides or unavailable authority', async () => {
  const authority = { validate: jest.fn().mockResolvedValue(true) }, send = jest.fn(async (_owner: string, command: string) => command === 'operations.ledger.staff-workflow.read.v1' ?
    { revision: 'r1', attendanceDueMs: 60000, acceptanceDueMs: 10000, reminderMs: 5000, transitionRoles: { accept: ['worker'], attend: ['worker'], resolve: ['worker'] } } : { eventId: 'event', taskCycleId: 'cycle', version: 2, state: 'assigned', assigneeId: 'staff' });
  const dispatcher = new ResponsePolicyFollowUpDispatcher(authority as never, send as never);
  const policy = { tenantId: 'tenant', selectors: [{ registryIds: ['camera'] }], followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } } as never;
  await expect(dispatcher.assign(policy, 'decision', 'camera', 'source')).resolves.toEqual({ eventId: 'event', taskCycleId: 'cycle', version: 2, state: 'assigned', assigneeId: 'staff' });
  expect(send).toHaveBeenCalledWith('ledger', 'operations.ledger.staff-task.assign.v1', 'tenant', expect.objectContaining({ decisionId: 'decision', sourceEventId: 'source', ownerId: 'staff' }));
  await expect(dispatcher.assign({ ...(policy as object), followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', acceptanceDueMs: 9999, verificationRequired: true } } as never, 'decision', 'camera', 'source')).rejects.toThrow('response_policy_follow_up_settings_unsupported');
  authority.validate.mockResolvedValueOnce(false);
  await expect(dispatcher.assign(policy, 'decision', 'camera', 'source')).rejects.toThrow('response_policy_follow_up_authority_unavailable');
  expect(send.mock.calls.filter(call => call[1] === 'operations.ledger.staff-task.assign.v1')).toHaveLength(1);
});
