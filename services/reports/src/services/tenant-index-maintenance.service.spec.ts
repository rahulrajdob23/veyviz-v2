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

describe('TenantIndexMaintenanceService', () => {
  it('replaces legacy global report projection indexes with tenant-scoped unique indexes', async () => {
    const agentModel = modelWithIndexes([{ name: 'id_1', key: { id: 1 } }]);
    const liveStateModel = modelWithIndexes([{ name: 'cameraId_1', key: { cameraId: 1 } }]);

    const service = new TenantIndexMaintenanceService(agentModel as never, liveStateModel as never);

    await service.onModuleInit();

    expect(agentModel.collection.dropIndex).toHaveBeenCalledWith('id_1');
    expect(agentModel.collection.createIndex).toHaveBeenCalledWith(
      { tenantId: 1, id: 1 },
      { unique: true, name: 'tenantId_1_id_1_unique' },
    );
    expect(liveStateModel.collection.dropIndex).toHaveBeenCalledWith('cameraId_1');
    expect(liveStateModel.collection.createIndex).toHaveBeenCalledWith(
      { tenantId: 1, cameraId: 1 },
      { unique: true, name: 'tenantId_1_cameraId_1_unique' },
    );
  });
});
