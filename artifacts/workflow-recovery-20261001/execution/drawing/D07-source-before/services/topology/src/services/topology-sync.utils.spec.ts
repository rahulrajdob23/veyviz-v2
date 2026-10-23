import { toTopologySyncCamera } from './topology-sync.utils';

describe('topology sync camera serialization', () => {
  it('publishes assigned AI rule intents without leaking stream secrets', () => {
    const camera = {
      id: 'agent-1-cam-01',
      agentId: 'agent-1',
      cameraId: 'cam-01',
      siteId: 'site-1',
      zoneId: 'zone-1',
      name: 'Entrance Camera',
      permitted: true,
      labels: ['entry'],
      rtspUrl: 'rtsp://must-not-leak',
      enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
      lnprEnabled: false,
      gateControlEnabled: false,
      lprFlowRole: 'bidirectional',
      streamPolicy: {
        aiHdEnabled: true,
        version: 3,
      },
    } as unknown as Parameters<typeof toTopologySyncCamera>[0];
    const result = toTopologySyncCamera(camera);

    expect(result).toEqual(
      expect.objectContaining({
        id: 'agent-1-cam-01',
        enabledAiRuleIntents: ['queue_zone', 'restricted_zone'],
        streamPolicy: expect.objectContaining({
          aiHdEnabled: true,
          version: 3,
        }),
      }),
    );
    expect(result).not.toHaveProperty('rtspUrl');
    expect(JSON.stringify(result)).not.toContain('rtsp://must-not-leak');
  });
});
