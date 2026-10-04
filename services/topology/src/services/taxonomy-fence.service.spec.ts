import { TaxonomyFenceService, calibrationAlertTypeKeys } from './taxonomy-fence.service';

describe('taxonomy transaction fence', () => {
  const read = (value: unknown) => ({ session: () => ({ lean: () => ({ exec: async () => value }) }) });

  it('includes V2-only and disabled draft mappings in the fence keys', () => {
    expect(calibrationAlertTypeKeys({ entranceLines: [], perimeterPolygons: [], drawingRuleSet: {
      rules: [{ alertTypeKey: 'queue', enabled: false }, { alertTypeKey: 'queue' }],
    } } as never)).toEqual(['queue']);
  });

  it('does not contact taxonomy for unmapped writes and refuses mapped writes without a transaction', async () => {
    const service = new TaxonomyFenceService({} as never, {} as never, {} as never, {} as never, {} as never);
    await expect(service.resolve(null, 'tenant', [])).resolves.toEqual({});
    await expect(service.resolve(null, 'tenant', ['queue'])).rejects.toThrow('require transactions');
  });

  it('does not reacquire a fence when a delayed reservation replays after completion', async () => {
    const fences = { findById: jest.fn(() => read({ keys: ['queue'], status: 'finished' })), updateOne: jest.fn() };
    const outbox = { withTransaction: (_label: string, callback: (session: object) => unknown) => callback({}) };
    const service = new TaxonomyFenceService(fences as never, {} as never, {} as never, {} as never, outbox as never);
    await expect(service.reserve({ tenantId: 'tenant', operationId: 'op', keys: ['queue'] })).resolves.toMatchObject({ status: 'finished' });
    expect(fences.updateOne).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { tenantId: 'tenant', operationId: 'op', keys: ['queue'], status: 'pending' },
    { tenantId: 'another', operationId: 'op', keys: ['queue'], status: 'applied' },
    { tenantId: 'tenant', operationId: 'op', keys: ['other'], status: 'applied' },
  ])('refuses premature or mismatched completion without changing a fence (%j)', async (receipt) => {
    const outbox = { withTransaction: jest.fn() };
    const service = new TaxonomyFenceService({} as never, {} as never, {} as never, {} as never, outbox as never);
    jest.spyOn(service as any, 'sendAlerts').mockResolvedValue(receipt);
    await expect(service.finish({ tenantId: 'tenant', operationId: 'op', keys: ['queue'] })).rejects.toThrow('no matching terminal');
    expect(outbox.withTransaction).not.toHaveBeenCalled();
  });
});
