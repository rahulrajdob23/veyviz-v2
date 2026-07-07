import { RuntimeConfigRefreshService } from './runtime-config-refresh.service';

describe('RuntimeConfigRefreshService', () => {
  function createModel(overrides: Partial<Record<'findOneAndUpdate' | 'findById', jest.Mock>>) {
    return {
      findOneAndUpdate:
        overrides.findOneAndUpdate ??
        jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnThis(),
          exec: jest.fn().mockResolvedValue({
            _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
            generation: 1,
            appliedGeneration: 0,
            aclPending: true,
            processorPending: false,
            transcoderPending: false,
            requestedByActions: [],
            inProgress: false,
          }),
        }),
      findById:
        overrides.findById ??
        jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnThis(),
          exec: jest.fn().mockResolvedValue({
            _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
            generation: 1,
            appliedGeneration: 1,
            aclPending: false,
            processorPending: false,
            transcoderPending: false,
            requestedByActions: [],
            inProgress: false,
          }),
        }),
    };
  }

  it('queues acl refresh requests with generation bump', async () => {
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
        generation: 7,
        appliedGeneration: 0,
        aclPending: true,
        processorPending: false,
        transcoderPending: false,
        requestedByActions: ['device.mappings.replace'],
        inProgress: false,
      }),
    });
    const service = new RuntimeConfigRefreshService(createModel({ findOneAndUpdate }) as never);

    await service.requestAclRefresh('device.mappings.replace');

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID },
      expect.objectContaining({
        $set: expect.objectContaining({ aclPending: true }),
        $inc: { generation: 1 },
        $addToSet: { requestedByActions: 'device.mappings.replace' },
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  });

  it('queues both targets without duplication', async () => {
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
        generation: 8,
        appliedGeneration: 0,
        aclPending: true,
        processorPending: true,
        transcoderPending: true,
        requestedByActions: ['combined'],
        inProgress: false,
      }),
    });
    const service = new RuntimeConfigRefreshService(createModel({ findOneAndUpdate }) as never);

    await service.requestRefresh(['acl', 'processor', 'transcoder', 'acl'], 'combined');

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID },
      expect.objectContaining({
        $set: expect.objectContaining({
          aclPending: true,
          processorPending: true,
          transcoderPending: true,
        }),
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  });

  it('does not duplicate pending paths across $set and $setOnInsert', async () => {
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
        generation: 9,
        appliedGeneration: 0,
        aclPending: true,
        processorPending: false,
        transcoderPending: false,
        requestedByActions: ['device.mappings.add-cameras'],
        inProgress: false,
      }),
    });
    const service = new RuntimeConfigRefreshService(createModel({ findOneAndUpdate }) as never);

    await service.requestAclRefresh('device.mappings.add-cameras');

    const [, update] = findOneAndUpdate.mock.calls[0];
    expect(update.$set).toEqual(
      expect.objectContaining({
        aclPending: true,
      }),
    );
    expect(update.$setOnInsert).toEqual(
      expect.objectContaining({
        processorPending: false,
        transcoderPending: false,
      }),
    );
    expect(update.$setOnInsert).not.toHaveProperty('aclPending');
  });

  it('queues transcoder refresh requests with generation bump', async () => {
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
        generation: 10,
        appliedGeneration: 0,
        aclPending: false,
        processorPending: false,
        transcoderPending: true,
        requestedByActions: ['cameras.upsert'],
        inProgress: false,
      }),
    });
    const service = new RuntimeConfigRefreshService(createModel({ findOneAndUpdate }) as never);

    await service.requestTranscoderRefresh('cameras.upsert');

    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID },
      expect.objectContaining({
        $set: expect.objectContaining({ transcoderPending: true }),
        $inc: { generation: 1 },
        $addToSet: { requestedByActions: 'cameras.upsert' },
      }),
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  });

  it('waits for ACL application before returning from requestAclRefreshAndWait', async () => {
    const findOneAndUpdate = jest.fn().mockReturnValue({
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue({
        _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
        generation: 11,
        appliedGeneration: 0,
        aclPending: true,
        processorPending: false,
        transcoderPending: false,
        requestedByActions: ['device.enroll'],
        inProgress: false,
      }),
    });
    const findById = jest
      .fn()
      .mockReturnValueOnce({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
          generation: 11,
          appliedGeneration: 10,
          aclPending: true,
          processorPending: false,
          transcoderPending: false,
          requestedByActions: ['device.enroll'],
          inProgress: false,
        }),
      })
      .mockReturnValueOnce({
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue({
          _id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
          generation: 11,
          appliedGeneration: 11,
          aclPending: false,
          processorPending: false,
          transcoderPending: false,
          requestedByActions: [],
          inProgress: false,
        }),
      });
    const service = new RuntimeConfigRefreshService(
      createModel({ findOneAndUpdate, findById }) as never,
    );

    await expect(service.requestAclRefreshAndWait('device.enroll')).resolves.toEqual(
      expect.objectContaining({
        generation: 11,
        appliedGeneration: 11,
        aclPending: false,
      }),
    );
    expect(findById).toHaveBeenCalled();
  });

  it('delegates public refresh methods to the configured k8s backend', async () => {
    const k8sBackend = {
      requestRefresh: jest.fn().mockResolvedValue({
        id: RuntimeConfigRefreshService.GLOBAL_STATE_ID,
        generation: 12,
        appliedGeneration: 0,
        aclPending: false,
        processorPending: true,
        transcoderPending: false,
        requestedByActions: ['cameras.upsert'],
        inProgress: true,
      }),
      getState: jest.fn(),
      waitForAppliedGeneration: jest.fn(),
    };
    const mongoBackend = {
      requestRefresh: jest.fn(),
      getState: jest.fn(),
      waitForAppliedGeneration: jest.fn(),
    };
    const service = new RuntimeConfigRefreshService(
      createModel({}) as never,
      { backendName: 'k8s', mongoBackend, k8sBackend } as never,
    );

    await service.requestProcessorRefresh('cameras.upsert');

    expect(k8sBackend.requestRefresh).toHaveBeenCalledWith(['processor'], 'cameras.upsert');
    expect(mongoBackend.requestRefresh).not.toHaveBeenCalled();
  });
});
