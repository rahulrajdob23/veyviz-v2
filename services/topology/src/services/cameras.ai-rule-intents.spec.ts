import { CamerasService } from './cameras.service';
import { cameraScopeUnitBoundary, fixtureAuthority } from './__fixtures__/camera-scope-command.fixture';

function createLeanExec<T>(value: T) {
  const exec = jest.fn().mockResolvedValue(value);
  const lean = jest.fn().mockReturnValue({ exec });
  return { lean, exec };
}

describe('CamerasService AI rule intent assignment', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('persists, audits, and syncs assigned AI rule intents per camera', async () => {
    const existingCamera = {
      id: 'agent-01-cam-01',
      tenantId: 'demo',
      agentId: 'agent-01',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Entrance Camera',
      permitted: true,
      rtspUrl: 'rtsp://camera',
      enabledAiRuleIntents: ['queue_zone'],
    };
    const updatedCamera = {
      ...existingCamera,
      enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
      aiRuleIntentsConfig: {
        intents: ['queue_zone', 'restricted_zone'],
        updatedAt: 1_717_171_717_000,
        updatedBy: 'admin@example.com',
        updatedBySubject: 'admin-user',
      },
    };
    const findOne = createLeanExec(existingCamera);
    const findOneAndUpdate = createLeanExec(updatedCamera);
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(findOne),
      findOneAndUpdate: jest.fn().mockReturnValue(findOneAndUpdate),
    };
    const aiRegistry = {
      upsert: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    const runtimeConfigRefresh = {
      requestProcessorRefresh: jest.fn().mockResolvedValue(undefined),
      requestTranscoderRefresh: jest.fn().mockResolvedValue(undefined),
      requestRefresh: jest.fn().mockResolvedValue(undefined),
    };
    const policyAudit = {
      record: jest.fn().mockResolvedValue(undefined),
    };
    const topologySyncOutbox = {
      withTransaction: jest.fn().mockRejectedValue(new Error('unexpected unguarded transaction')),
      appendCameraUpsert: jest.fn().mockResolvedValue(undefined),
      appendCameraDelete: jest.fn().mockResolvedValue(undefined),
    };
    jest.spyOn(Date, 'now').mockReturnValue(1_717_171_717_000);

    const boundary = cameraScopeUnitBoundary();
    const service = new CamerasService(
      cameraModel as unknown as ConstructorParameters<typeof CamerasService>[0],
      aiRegistry as unknown as ConstructorParameters<typeof CamerasService>[1],
      runtimeConfigRefresh as unknown as ConstructorParameters<typeof CamerasService>[2],
      policyAudit as unknown as ConstructorParameters<typeof CamerasService>[3],
      topologySyncOutbox as unknown as ConstructorParameters<typeof CamerasService>[4],
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never, undefined, undefined, undefined, boundary.commands as never, boundary.remote as never);

    await service.upsert(
      {
        id: 'agent-01-cam-01',
        agentId: 'agent-01',
        cameraId: 'cam-01',
        siteId: 'site-1',
        zoneId: 'zone-1',
        name: 'Entrance Camera',
        rtspUrl: 'rtsp://camera',
        enabledAiRuleIntents: ['restricted_zone', 'queue_zone', 'queue_zone'],
      },
      'demo',
      'admin-user',
      {
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
      },
      'admin@example.com', undefined, { ...fixtureAuthority, actorId: 'admin-user' },
    );

    expect(cameraModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'demo', id: 'agent-01-cam-01' },
      {
        $set: expect.objectContaining({
          enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
          aiRuleIntentsConfig: {
            intents: ['queue_zone', 'restricted_zone'],
            updatedAt: 1_717_171_717_000,
            updatedBy: 'admin@example.com',
            updatedBySubject: 'admin-user',
          },
        }),
      },
      expect.objectContaining({ upsert: true, new: true, setDefaultsOnInsert: true }),
    );
    expect(cameraModel.findOneAndUpdate.mock.calls[0][1]).not.toHaveProperty('$unset');
    expect(policyAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'demo',
        actorId: 'admin-user',
        action: 'camera.ai_rule_intents.update',
        decision: 'allow',
        requestId: 'req-123',
        sourceIp: '203.0.113.9',
        userAgent: 'jest',
        context: expect.objectContaining({
          cameraId: 'agent-01-cam-01',
          previousIntents: ['queue_zone'],
          nextIntents: ['queue_zone', 'restricted_zone'],
        }),
      }),
    );
    expect(topologySyncOutbox.appendCameraUpsert).toHaveBeenCalledWith(
      boundary.session,
      'demo',
      updatedCamera,
    );
    expect(aiRegistry.upsert).toHaveBeenCalledWith(updatedCamera);
  });
});
