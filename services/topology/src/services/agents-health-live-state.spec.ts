import { AgentsService } from './agents.service';

function makeFindResult<T>(value: T) {
  return {
    lean: () => ({
      exec: async () => value,
    }),
  };
}

describe('AgentsService.health live-state reconciliation', () => {
  const now = 1_782_200_000_000;
  const realDateNow = Date.now;

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Date.now = realDateNow;
  });

  it('uses same-tenant fresh live state to report camera online counts when heartbeat reports zero', async () => {
    const heartbeatModel = {
      create: jest.fn(),
      aggregate: jest.fn(() => ({
        exec: async () => [
          {
            _id: 'full-screen-cinemas-ground',
            ts: now - 5_000,
            live: { camerasOnline: 0, status: 'online' },
          },
        ],
      })),
    };
    const agentModel = {
      find: jest.fn(() =>
        makeFindResult([
          {
            id: 'full-screen-cinemas-ground',
            name: 'Full Screen Cinemas Ground',
            siteId: 'full-screen-cinemas',
            lastSeen: now - 5_000,
          },
        ]),
      ),
    };
    const cameraModel = {
      find: jest.fn(({ tenantId }) =>
        makeFindResult(
          tenantId === 'kgf-studio'
            ? [
                {
                  id: 'full-screen-cinemas-ground-cam-01',
                  cameraId: 'cam-01',
                  agentId: 'full-screen-cinemas-ground',
                  tenantId: 'kgf-studio',
                },
                {
                  id: 'full-screen-cinemas-ground-cam-02',
                  cameraId: 'cam-02',
                  agentId: 'full-screen-cinemas-ground',
                  tenantId: 'kgf-studio',
                },
              ]
            : [],
        ),
      ),
    };
    const liveStateModel = {
      find: jest.fn(({ tenantId }) =>
        makeFindResult(
          tenantId === 'kgf-studio'
            ? [
                {
                  tenantId: 'kgf-studio',
                  cameraId: 'full-screen-cinemas-ground-cam-01',
                  status: 'online',
                  updatedAt: now - 3_000,
                },
                {
                  tenantId: 'kgf-studio',
                  cameraId: 'full-screen-cinemas-ground-cam-02',
                  status: 'online',
                  updatedAt: now - 4_000,
                },
              ]
            : [
                {
                  tenantId: 'other-tenant',
                  cameraId: 'full-screen-cinemas-ground-cam-01',
                  status: 'online',
                  updatedAt: now - 1_000,
                },
              ],
        ),
      ),
    };

    const service = new AgentsService(
      agentModel as never,
      cameraModel as never,
      {} as never,
      heartbeatModel as never,
      liveStateModel as never,
      {} as never,
      {} as never,
    );

    await expect(service.health(60_000, 'kgf-studio')).resolves.toEqual({
      data: [
        expect.objectContaining({
          id: 'full-screen-cinemas-ground',
          online: true,
          camerasOnline: 2,
          status: 'online',
        }),
      ],
      meta: { count: 1, thresholdMs: 60_000 },
    });
    expect(cameraModel.find).toHaveBeenCalledWith({ tenantId: 'kgf-studio' });
    expect(liveStateModel.find).toHaveBeenCalledWith({ tenantId: 'kgf-studio' });
  });
});
