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
});
