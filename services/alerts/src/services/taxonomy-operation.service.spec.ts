import { TaxonomyOperationService } from './taxonomy-operation.service';

describe('taxonomy durable mutation recovery', () => {
  it('rejects invalid owner input before persisting or reserving an operation', async () => {
    const operations = { updateOne: jest.fn() };
    const types = function () { return { validate: async () => { throw new Error('invalid schema'); } }; };
    const service = new TaxonomyOperationService(operations as never, types as never);
    await expect(service.mutate('tenant', { _id: '000000000000000000000001', key: 'queue' }, 'update', { scope: 'bad' })).rejects.toThrow('Invalid Alert Type mutation');
    expect(operations.updateOne).not.toHaveBeenCalled();
  });
  const receipt = { _id: 'op', tenantId: 'tenant', keys: ['queue'], status: 'applied', kind: 'update', expected: {}, result: { key: 'queue', enabled: false } };
  const setup = () => {
    const operations = {
      findById: jest.fn(() => ({ lean: () => ({ exec: async () => receipt }) })),
      updateOne: jest.fn(() => ({ exec: async () => ({ matchedCount: 1 }) })),
      db: { startSession: jest.fn() },
    };
    const types = { findOneAndUpdate: jest.fn() };
    const service = new TaxonomyOperationService(operations as never, types as never);
    return { service, operations, types };
  };

  it('recovery after commit retries only exact completion, never the mutation', async () => {
    const { service, operations, types } = setup();
    const send = jest.spyOn(service as any, 'send').mockResolvedValue({ ...receipt, operationId: 'op', status: 'finished' });
    await service.resume('op');
    expect(send).toHaveBeenCalledWith('taxonomy.mutation.finish', receipt);
    expect(operations.db.startSession).not.toHaveBeenCalled();
    expect(types.findOneAndUpdate).not.toHaveBeenCalled();
    expect(operations.updateOne).toHaveBeenCalledWith({ _id: 'op', status: 'applied' }, expect.objectContaining({ $set: { finishedAt: expect.any(Date) } }));
  });

  it('lost completion ACK retains the durable receipt for autonomous recovery', async () => {
    const { service, operations, types } = setup();
    jest.spyOn(service as any, 'send').mockRejectedValue(new Error('lost ACK'));
    await expect(service.resume('op')).rejects.toThrow('lost ACK');
    expect(operations.updateOne).not.toHaveBeenCalled();
    expect(types.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
