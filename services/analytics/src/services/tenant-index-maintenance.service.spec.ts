import { TenantIndexMaintenanceService } from './tenant-index-maintenance.service';

function modelWithIndexes(indexes: Array<{ name: string; key: Record<string, unknown> }>) {
  return {
    collection: {
      indexes: jest.fn().mockResolvedValue(indexes),
      dropIndex: jest.fn().mockResolvedValue(undefined),
      createIndex: jest.fn().mockResolvedValue('created'),
    },
  };
}

function modelWithIndexError(error: Error) {
  return {
    collection: {
      indexes: jest.fn().mockRejectedValue(error),
      dropIndex: jest.fn().mockResolvedValue(undefined),
      createIndex: jest.fn().mockResolvedValue('created'),
    },
  };
}

describe('TenantIndexMaintenanceService', () => {
  it('replaces legacy global Analytics projection indexes with tenant-scoped indexes', async () => {
    const agentModel = modelWithIndexes([{ name: 'id_1', key: { id: 1 } }]);
    const cameraModel = modelWithIndexes([{ name: 'id_1', key: { id: 1 } }]);
    const zoneModel = modelWithIndexes([{ name: 'id_1', key: { id: 1 } }]);
    const service = new TenantIndexMaintenanceService(
      agentModel as never,
      cameraModel as never,
      zoneModel as never,
    );

    await service.onModuleInit();

    for (const model of [agentModel, cameraModel, zoneModel]) {
      expect(model.collection.dropIndex).toHaveBeenCalledWith('id_1');
      expect(model.collection.createIndex).toHaveBeenCalledWith(
        { tenantId: 1, id: 1 },
        { unique: true, name: 'tenantId_1_id_1_unique' },
      );
    }
  });

  it.each([
    ['error code', Object.assign(new Error('ns does not exist'), { code: 26 })],
    [
      'error code name',
      Object.assign(new Error('ns does not exist'), { codeName: 'NamespaceNotFound' }),
    ],
  ])('creates tenant-scoped indexes when clean-install collections report %s', async (_, error) => {
    const agentModel = modelWithIndexError(error);
    const cameraModel = modelWithIndexError(error);
    const zoneModel = modelWithIndexError(error);
    const service = new TenantIndexMaintenanceService(
      agentModel as never,
      cameraModel as never,
      zoneModel as never,
    );

    await expect(service.onModuleInit()).resolves.toBeUndefined();

    for (const model of [agentModel, cameraModel, zoneModel]) {
      expect(model.collection.dropIndex).not.toHaveBeenCalled();
      expect(model.collection.createIndex).toHaveBeenCalledWith(
        { tenantId: 1, id: 1 },
        { unique: true, name: 'tenantId_1_id_1_unique' },
      );
    }
  });

  it('rethrows unrelated index-listing errors', async () => {
    const unrelatedError = Object.assign(new Error('not authorized'), { code: 13 });
    const agentModel = modelWithIndexError(unrelatedError);
    const cameraModel = modelWithIndexes([]);
    const zoneModel = modelWithIndexes([]);
    const service = new TenantIndexMaintenanceService(
      agentModel as never,
      cameraModel as never,
      zoneModel as never,
    );

    await expect(service.onModuleInit()).rejects.toBe(unrelatedError);
    expect(agentModel.collection.createIndex).not.toHaveBeenCalled();
  });
});
