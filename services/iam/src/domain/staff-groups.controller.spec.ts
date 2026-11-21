import { StaffGroupsController } from './staff-groups.controller';

const original = process.env.IAM_INTERNAL_SERVICE_TOKEN;
const originalTicketing = process.env.TICKETING_GROUP_ROUTING_ENABLED;
const carrier = {
  internalToken: 'fixture-owner-token', tenantId: 'tenant-a', actorId: 'manager-a', principalType: 'user',
  authorizationContext: { sessionKind: 'sid', sessionId: 'session-a', sessionVersion: 0 },
};

beforeEach(() => {
  process.env.IAM_INTERNAL_SERVICE_TOKEN = 'fixture-owner-token';
  process.env.TICKETING_GROUP_ROUTING_ENABLED = 'true';
});
afterEach(() => {
  if (original === undefined) delete process.env.IAM_INTERNAL_SERVICE_TOKEN;
  else process.env.IAM_INTERNAL_SERVICE_TOKEN = original;
  if (originalTicketing === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
  else process.env.TICKETING_GROUP_ROUTING_ENABLED = originalTicketing;
});

it('refuses all four staff group commands unless explicitly enabled', async () => {
  const owner = { list: jest.fn(), read: jest.fn(), upsert: jest.fn(), archive: jest.fn() };
  const controller = new StaffGroupsController(owner as never);
  const input = { ...carrier, body: {} };
  for (const flag of [undefined, 'false', 'TRUE', '1']) {
    if (flag === undefined) delete process.env.TICKETING_GROUP_ROUTING_ENABLED;
    else process.env.TICKETING_GROUP_ROUTING_ENABLED = flag;
    for (const command of ['list', 'read', 'upsert', 'archive'] as const) {
      await expect(Promise.resolve().then(async () => {
        await controller[command](input);
      })).rejects.toMatchObject({ status: 404 });
      expect(owner[command]).not.toHaveBeenCalled();
    }
  }
});

it('binds human identity to the authenticated carrier and refuses a body-supplied actor', async () => {
  const owner = { list: jest.fn().mockResolvedValue({ groups: [] }), read: jest.fn(), upsert: jest.fn(), archive: jest.fn() };
  const controller = new StaffGroupsController(owner as never);
  const body = { commandId: 'create-a' };
  const input = { ...carrier, body };
  expect(() => controller.upsert({ ...input, internalToken: 'wrong-token' })).toThrow('invalid internal token');
  expect(() => controller.upsert({ ...input, authorizationContext: undefined, body: { ...body, actorId: 'manager-a' } }))
    .toThrow('session context is required');
  expect(() => controller.upsert({ ...input, principalType: 'device' })).toThrow('Invalid staff group carrier');
  expect(owner.upsert).not.toHaveBeenCalled();

  const actor = { tenantId: 'tenant-a', principalId: 'manager-a', sid: 'session-a' };
  for (const command of ['list', 'read', 'upsert', 'archive'] as const) {
    await controller[command](input);
    expect(owner[command]).toHaveBeenCalledWith(actor, body);
  }
});
