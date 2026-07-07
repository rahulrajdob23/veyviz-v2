import { LiveStateService } from './live-state.service';

function makeFindResult<T>(value: T) {
  return {
    lean: () => ({
      exec: async () => value,
    }),
  };
}

describe('Topology LiveStateService.list', () => {
  it('advertises SD and viewer HD paths from connector runtime state', async () => {
    const cameraModel = {
      find: jest.fn(() =>
        makeFindResult([
          {
            id: 'full_screen_cinemas_ground-Gate-cam-02',
            tenantId: 'demo',
            agentId: 'full_screen_cinemas_ground',
            cameraId: 'Gate-cam-02',
            siteId: 'full_screen_cinemas',
            name: 'Gate Cam 02',
            rtspUrl: 'rtsp://camera',
            floorLabel: 'Ground Floor',
            zoneLabel: 'Lobby',
            lnprEnabled: true,
            gateControlEnabled: true,
            lprFlowRole: 'entry',
            enabledAiRuleIntents: [
              'restricted_zone',
              'queue_zone',
              'queue_zone',
              'unexpected_intent',
            ],
            streamRuntime: {
              sdRunning: true,
              viewerHdRunning: true,
            },
          },
        ]),
      ),
    };
    const liveStateModel = {
      find: jest.fn(() =>
        makeFindResult([
          {
            tenantId: 'demo',
            cameraId: 'full_screen_cinemas_ground-Gate-cam-02',
            status: 'online',
            fps: 15,
            updatedAt: Date.now(),
          },
        ]),
      ),
    };

    const service = new LiveStateService(
      cameraModel as never,
      liveStateModel as never,
      {} as never,
      {} as never,
      {
        getState: jest.fn().mockResolvedValue({
          id: 'global',
          aclPending: false,
          processorPending: false,
          transcoderPending: false,
          requestedByActions: [],
          generation: 0,
          appliedGeneration: 0,
          inProgress: false,
        }),
      } as never,
    );

    await expect(service.list('demo')).resolves.toEqual([
      expect.objectContaining({
        id: 'full_screen_cinemas_ground-Gate-cam-02',
        status: 'online',
        streams: {
          sd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/sd',
          hd: 'tenants/demo/agents/full_screen_cinemas_ground/Gate-cam-02/hd_hevc',
        },
        lnprEnabled: true,
        gateControlEnabled: true,
        lprFlowRole: 'entry',
        enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
      }),
    ]);
  });
});
describe('Topology LiveStateService tenant isolation indexes', () => {
  it('drops legacy global cameraId index and creates tenant-scoped unique index', async () => {
    const collection = {
      indexes: jest.fn().mockResolvedValue([
        { name: '_id_', key: { _id: 1 } },
        { name: 'cameraId_1', key: { cameraId: 1 } },
        { name: 'tenantId_1_status_1', key: { tenantId: 1, status: 1 } },
      ]),
      dropIndex: jest.fn().mockResolvedValue(undefined),
      createIndex: jest.fn().mockResolvedValue('tenantId_1_cameraId_1_unique'),
    };
    const service = new LiveStateService(
      {} as never,
      { collection } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.onModuleInit();

    expect(collection.dropIndex).toHaveBeenCalledWith('cameraId_1');
    expect(collection.createIndex).toHaveBeenCalledWith(
      { tenantId: 1, cameraId: 1 },
      expect.objectContaining({
        name: 'tenantId_1_cameraId_1_unique',
        unique: true,
      }),
    );
  });
});
