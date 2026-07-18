import { BadRequestException } from '@nestjs/common';
import { AlertTypesService } from './alert-types.service';

function query(result: unknown) {
  return {
    lean: jest.fn().mockReturnValue({
      exec: jest.fn().mockResolvedValue(result),
    }),
  };
}

describe('AlertTypesService owned policy projection', () => {
  it('treats a replayed owner revision as an idempotent success', async () => {
    const existing = {
      tenantId: 'tenant-a',
      key: 'watchlist_match',
      label: 'Watchlist match',
      category: 'suspicious',
      defaultSeverity: 'critical',
      policyOwner: 'watchlist',
      policyRevision: 4,
    };
    const model = {
      findOne: jest.fn().mockReturnValue(query(existing)),
      findOneAndUpdate: jest.fn(),
    };
    const service = new AlertTypesService(model as never);

    const result = await service.upsertOwnedPolicy({
      tenantId: 'tenant-a',
      owner: 'watchlist',
      revision: 4,
      idempotencyKey: 'watchlist-policy:tenant-a:4',
      policy: { key: 'watchlist_match', label: 'ignored stale replay' },
    });

    expect(result.defaultSeverity).toBe('critical');
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a projection from a second policy owner', async () => {
    const model = {
      findOne: jest.fn().mockReturnValue(
        query({
          tenantId: 'tenant-a',
          key: 'watchlist_match',
          policyOwner: 'another-domain',
          policyRevision: 1,
        }),
      ),
    };
    const service = new AlertTypesService(model as never);

    await expect(
      service.upsertOwnedPolicy({
        tenantId: 'tenant-a',
        owner: 'watchlist',
        revision: 2,
        idempotencyKey: 'watchlist-policy:tenant-a:2',
        policy: { key: 'watchlist_match', label: 'Watchlist match' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects generic taxonomy mutation after Watchlist claims policy ownership', async () => {
    const model = {
      findOne: jest.fn().mockReturnValue(
        query({
          tenantId: 'tenant-a',
          key: 'watchlist_match',
          policyOwner: 'watchlist',
          policyRevision: 3,
        }),
      ),
      findOneAndUpdate: jest.fn(),
    };
    const service = new AlertTypesService(model as never);

    await expect(
      service.update('watchlist_match', { enabled: false }, 'tenant-a'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
