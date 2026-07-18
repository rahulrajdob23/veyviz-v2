import type { Model } from 'mongoose';
import { SessionRevocationsService } from './session-revocations.service';
import type { SessionRevocationEntity } from '../models/session-revocation.model';

describe('SessionRevocationsService', () => {
  it('persists only one-way SID hashes for new revocations', async () => {
    const model = modelMock();
    const service = new SessionRevocationsService(model as never, outboxMock() as never);
    await service.revoke({ tenantId: 'tenant-a', sid: 'session-secret' });
    const [query, update] = model.findOneAndUpdate.mock.calls[0];
    expect(query).toEqual({
      tenantId: 'tenant-a',
      sidHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
    });
    expect(JSON.stringify({ query, update })).not.toContain('session-secret');
  });

  it('checks an exact session hash with tenant and active-expiry scope', async () => {
    const model = modelMock();
    model.findOne.mockReturnValue(queryOne({ _id: 'revocation-a' }));
    const service = new SessionRevocationsService(model as never, outboxMock() as never);
    const sidHash = `sha256:${'a'.repeat(64)}`;
    await expect(service.isSessionHashRevoked('tenant-a', sidHash)).resolves.toBe(true);
    expect(model.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        sidHash,
        $or: expect.any(Array),
      }),
    );
  });

  it('keeps legacy raw SID rows read-compatible without persisting new raw identifiers', async () => {
    const model = modelMock();
    model.findOne.mockReturnValue(queryExec({ _id: 'legacy-revocation' }));
    const service = new SessionRevocationsService(model as never, outboxMock() as never);
    await expect(service.isRevoked('tenant-a', 'legacy-session')).resolves.toBe(true);
    expect(model.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        $and: expect.arrayContaining([
          expect.objectContaining({
            $or: expect.arrayContaining([
              { sid: 'legacy-session' },
              { sidHash: expect.stringMatching(/^sha256:/) },
            ]),
          }),
        ]),
      }),
    );
  });
});

function modelMock() {
  return {
    findOneAndUpdate: jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue({}) }),
    }),
    findOne: jest.fn().mockReturnValue(queryExec(null)),
    find: jest.fn().mockReturnValue({ sort: jest.fn().mockReturnValue({ lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue([]) }) }) }),
  };
}

function outboxMock() {
  const append = jest.fn(async (_session, input) => ({
    version: 1,
    eventId: 'event-1',
    type: input.type,
    tenantId: input.tenantId,
    occurredAt: new Date().toISOString(),
    authzVersion: Date.now(),
    reason: input.reason,
    sidHash: input.sidHash,
    jtiHash: input.jtiHash,
  }));
  return {
    append,
    withSecurityTransaction: jest.fn(async (_operation, handler) => handler('mongo-session')),
    enqueuePrincipalInvalidation: jest.fn(),
    enqueueTenantSessionsRevoked: jest.fn(),
  };
}

function queryOne(value: unknown) {
  const chain = { select: jest.fn(), lean: jest.fn().mockResolvedValue(value) };
  chain.select.mockReturnValue(chain);
  return chain;
}

function queryExec(value: unknown) {
  return { lean: jest.fn().mockReturnValue({ exec: jest.fn().mockResolvedValue(value) }) };
}
