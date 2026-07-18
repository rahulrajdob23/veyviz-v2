import { LiveReaderSecurityOutboxService, SecurityEnforcementIncompleteError } from './live-reader-security-outbox.service';

describe('LiveReaderSecurityOutboxService', () => {
  it('commits the security mutation and outbox row in one Mongo transaction', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    const result = await service.withSecurityTransaction('binding_deleted', async (session) => {
      const event = await service.append(session, {
        type: 'iam.live-reader.principal-authorization-invalidated.v1',
        tenantId: 'tenant-a',
        principalType: 'user',
        principalIdHash: `sha256:${'a'.repeat(64)}`,
        reason: 'binding_deleted',
      });
      return event.eventId;
    });

    expect(result).toEqual(expect.any(String));
    expect(model.db.startSession).toHaveBeenCalledTimes(1);
    expect(model.create).toHaveBeenCalledWith(
      [expect.objectContaining({ tenantId: 'tenant-a', status: 'pending' })],
      { session: model.session },
    );
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('fails closed and reports incomplete enforcement when durable enqueue cannot commit', async () => {
    const model = modelMock();
    model.session.withTransaction.mockRejectedValueOnce(new Error('mongo unavailable'));
    const service = new LiveReaderSecurityOutboxService(model as never);

    await expect(
      service.withSecurityTransaction('user_disabled', async () => 'should-not-succeed'),
    ).rejects.toBeInstanceOf(SecurityEnforcementIncompleteError);
  });

  it('commits a valid void security mutation without mistaking it for an aborted transaction', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);

    await expect(
      service.withSecurityTransaction('role_deleted', async (session) => {
        await service.appendMany(session, []);
      }),
    ).resolves.toBeUndefined();
    expect(model.session.withTransaction).toHaveBeenCalledTimes(1);
    expect(model.session.endSession).toHaveBeenCalledTimes(1);
  });

  it('hashes principal identity and never persists the raw principal', async () => {
    const model = modelMock();
    const service = new LiveReaderSecurityOutboxService(model as never);
    await service.enqueuePrincipalInvalidation({
      tenantId: 'tenant-a',
      principalType: 'user',
      principalId: 'raw-user-id',
      reason: 'admin_user_disabled',
    });

    const serialized = JSON.stringify(model.create.mock.calls);
    expect(serialized).not.toContain('raw-user-id');
    expect(serialized).toContain(`sha256:`);
  });
});

function modelMock() {
  const session = {
    withTransaction: jest.fn(async (handler) => handler()),
    endSession: jest.fn().mockResolvedValue(undefined),
  };
  return {
    session,
    db: { startSession: jest.fn().mockResolvedValue(session) },
    create: jest.fn().mockResolvedValue([]),
    insertMany: jest.fn().mockResolvedValue([]),
  };
}
