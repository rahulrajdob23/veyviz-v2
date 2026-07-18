import { TenantIndexMaintenanceService } from './tenant-index-maintenance.service';

function modelWithIndexes(
  indexes: Array<{ name: string; key: Record<string, unknown> }>,
) {
  return {
    collection: {
      indexes: jest.fn().mockResolvedValue(indexes),
      dropIndex: jest.fn().mockResolvedValue(undefined),
      createIndex: jest.fn().mockResolvedValue('created'),
    },
  };
}

function modelWithMissingCollection() {
  const missingNamespace = Object.assign(new Error('ns does not exist'), {
    code: 26,
    codeName: 'NamespaceNotFound',
  });
  return {
    collection: {
      indexes: jest.fn().mockRejectedValue(missingNamespace),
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
  it('replaces legacy global projection IDs with tenant-scoped unique indexes', async () => {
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

  it('creates tenant-scoped indexes when clean-install collections do not exist yet', async () => {
    const agentModel = modelWithMissingCollection();
    const cameraModel = modelWithMissingCollection();
    const zoneModel = modelWithMissingCollection();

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

  it('fails startup for index errors other than a missing clean-install namespace', async () => {
    const databaseError = Object.assign(new Error('not authorized'), {
      code: 13,
    });
    const agentModel = modelWithIndexError(databaseError);
    const service = new TenantIndexMaintenanceService(
      agentModel as never,
      modelWithIndexes([]) as never,
      modelWithIndexes([]) as never,
    );

    await expect(service.onModuleInit()).rejects.toBe(databaseError);
    expect(agentModel.collection.createIndex).not.toHaveBeenCalled();
  });
});
