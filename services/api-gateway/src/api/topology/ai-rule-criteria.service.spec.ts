jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: jest.fn(),
  })),
}));

import { of } from 'rxjs';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { AiRuleCriteriaService } from './ai-rule-criteria.service';

describe('AiRuleCriteriaService gateway client', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    jest.clearAllMocks();
  });

  it('forwards criteria list requests to topology with the tenant from the principal', async () => {
    const send = jest.fn().mockReturnValue(of({ data: [] }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new AiRuleCriteriaService();

    await expect(
      service.list('tenant-a', 'agent-1-cam-01', 12),
    ).resolves.toEqual({
      data: [],
    });

    expect(send).toHaveBeenCalledWith(
      { cmd: 'ai-rule-criteria.list' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        calibrationVersion: 12,
        internalToken: 'internal-token',
      }),
    );
  });

  it('forwards activation requests with actor identity and an untrusted body sidecar', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of({ data: { ruleId: 'rule_queue_1' } }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new AiRuleCriteriaService();

    await service.activate(
      'tenant-a',
      'agent-1-cam-01',
      {
        tenantId: 'spoofed-tenant',
        ruleId: 'rule_queue_1',
      },
      'admin-user',
    );

    expect(send).toHaveBeenCalledWith(
      { cmd: 'ai-rule-criteria.activate' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        actorId: 'admin-user',
        body: expect.objectContaining({
          tenantId: 'spoofed-tenant',
          ruleId: 'rule_queue_1',
        }),
        internalToken: 'internal-token',
      }),
    );
  });

  it('forwards active calibration reads for topology sync consumers', async () => {
    const send = jest
      .fn()
      .mockReturnValue(of({ data: [{ ruleId: 'rule_queue_1' }] }));
    (createInternalTcpClient as jest.Mock).mockReturnValue({ send });
    const service = new AiRuleCriteriaService();

    await service.activeForCalibration('tenant-a', 'agent-1-cam-01', 12);

    expect(send).toHaveBeenCalledWith(
      { cmd: 'ai-rule-criteria.active-for-calibration' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        calibrationVersion: 12,
        internalToken: 'internal-token',
      }),
    );
  });

  it('fails closed when the internal service token is missing', async () => {
    delete process.env.INTERNAL_SERVICE_TOKEN;
    const service = new AiRuleCriteriaService();

    await expect(service.list('tenant-a', 'agent-1-cam-01')).rejects.toThrow(
      'INTERNAL_SERVICE_TOKEN is required for internal service calls.',
    );
  });
});
