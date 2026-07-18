import { of } from 'rxjs';
import { LiveStateService } from './live-state.service';

describe('LiveStateService forwarding contract', () => {
  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  it('forwards tenantId at the top level required by Analytics', async () => {
    const service = new LiveStateService();
    const send = jest.fn().mockReturnValue(of({ ok: true }));
    (service as any).analyticsClient = { send };

    await service.upsert({
      tenantId: 'pukalakkatt-builders',
      agentId: 'pukalakkatt-builders-edappally',
      cameraId: 'cam-01',
      status: 'online',
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'live_state.upsert' },
      expect.objectContaining({
        tenantId: 'pukalakkatt-builders',
        internalToken: 'test-internal-token',
        body: expect.objectContaining({ cameraId: 'cam-01' }),
      }),
    );
  });
});
