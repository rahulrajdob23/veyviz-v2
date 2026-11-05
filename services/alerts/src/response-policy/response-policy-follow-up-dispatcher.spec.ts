import { ResponsePolicyFollowUpDispatcher } from './response-policy-follow-up-dispatcher';

it('sends a verified supported task decision and holds unsupported overrides or unavailable authority', async () => {
  const authority = { validate: jest.fn().mockResolvedValue(true) }, send = jest.fn().mockResolvedValue({ eventId: 'event', taskCycleId: 'cycle', version: 2 });
  const dispatcher = new ResponsePolicyFollowUpDispatcher(authority as never, send as never);
  const policy = { tenantId: 'tenant', selectors: [{ registryIds: ['camera'] }], followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', verificationRequired: true } } as never;
  await expect(dispatcher.assign(policy, 'decision', 'camera', 'source')).resolves.toEqual({ eventId: 'event', taskCycleId: 'cycle', version: 2 });
  expect(send).toHaveBeenCalledWith('ledger', 'operations.ledger.staff-task.assign.v1', 'tenant', expect.objectContaining({ decisionId: 'decision', sourceEventId: 'source', ownerId: 'staff' }));
  await expect(dispatcher.assign({ ...(policy as object), followUp: { workflow: 'operations_ledger', workflowId: 'north', taskPolicyRevision: 'r1', ownerId: 'staff', backupId: 'backup', verificationRequired: true } } as never, 'decision', 'camera', 'source')).rejects.toThrow('response_policy_follow_up_settings_unsupported');
  authority.validate.mockResolvedValueOnce(false);
  await expect(dispatcher.assign(policy, 'decision', 'camera', 'source')).rejects.toThrow('response_policy_follow_up_authority_unavailable');
  expect(send).toHaveBeenCalledTimes(1);
});
