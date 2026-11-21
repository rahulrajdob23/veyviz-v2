import { StaffGroupsController } from './staff-groups.controller';

const original = process.env.IAM_INTERNAL_SERVICE_TOKEN;

beforeEach(() => { process.env.IAM_INTERNAL_SERVICE_TOKEN = 'fixture-owner-token'; });
afterEach(() => {
  if (original === undefined) delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
  else process.env.IAM_INTERNAL_SERVICE_TOKEN = original;
});

it('binds human identity to the authenticated carrier and refuses a body-supplied actor', () => {
  const owner = { upsert: jest.fn() };
  const controller = new StaffGroupsController(owner as never);
  const body = { commandId: 'create-a' };
  const input = {
    internalToken: 'fixture-owner-token', tenantId: 'tenant-a', actorId: 'manager-a', principalType: 'user',
    authorizationContext: { sessionKind: 'sid', sessionId: 'session-a', sessionVersion: 0 }, body,
  };
  expect(() => controller.upsert({ ...input, internalToken: 'wrong-token' })).toThrow('invalid internal token');
  expect(() => controller.upsert({ ...input, authorizationContext: undefined, body: { ...body, actorId: 'manager-a' } }))
    .toThrow('session context is required');
  expect(() => controller.upsert({ ...input, principalType: 'device' })).toThrow('Invalid staff group carrier');
  expect(owner.upsert).not.toHaveBeenCalled();

  controller.upsert(input);
  expect(owner.upsert).toHaveBeenCalledWith({ tenantId: 'tenant-a', principalId: 'manager-a', sid: 'session-a' }, body);
});
