jest.mock('../../common/internal-tcp-client', () => ({
  createInternalTcpClient: jest.fn(() => ({
    send: jest.fn(),
  })),
}));
jest.mock('../../common/production-observability', () => ({
  recordQueueBreachIngestion: jest.fn(),
}));

import { of } from 'rxjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createInternalTcpClient } from '../../common/internal-tcp-client';
import { recordQueueBreachIngestion } from '../../common/production-observability';
import { AiRuleMeasurementsService } from './ai-rule-measurements.service';

describe('AiRuleMeasurementsService gateway client', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;
  const originalTokenFile = process.env.INTERNAL_SERVICE_TOKEN_FILE;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-token';
  });

  afterEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
    process.env.INTERNAL_SERVICE_TOKEN_FILE = originalTokenFile;
    jest.clearAllMocks();
  });

  it('validates measurements through topology before forwarding accepted events to analytics', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-1',
            tenantId: 'tenant-a',
            intent: 'queue_zone',
          },
          criteria: { ruleId: 'rule_queue_1', contributesToAnalytics: true },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    expect(createInternalTcpClient).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        hostEnvKeys: ['TOPOLOGY_SERVICE_HOST', 'TOPOLOGY_HOST'],
        portEnvKeys: ['TOPOLOGY_SERVICE_PORT', 'TOPOLOGY_PORT'],
      }),
    );
    expect(createInternalTcpClient).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        hostEnvKeys: ['ANALYTICS_SERVICE_HOST', 'ANALYTICS_HOST'],
        portEnvKeys: ['ANALYTICS_SERVICE_PORT', 'ANALYTICS_PORT'],
      }),
    );
    expect(createInternalTcpClient).toHaveBeenCalledTimes(2);

    await expect(
      service.ingest('tenant-a', {
        tenantId: 'spoofed-tenant',
        eventId: 'evt-1',
      }),
    ).resolves.toEqual({
      data: {
        accepted: true,
        eventId: 'evt-1',
        downstream: { persisted: true },
      },
    });

    expect(topologySend).toHaveBeenCalledWith(
      { cmd: 'ai-rule-measurements.validate' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { tenantId: 'spoofed-tenant', eventId: 'evt-1' },
        internalToken: 'internal-token',
      }),
    );
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: { eventId: 'evt-1', tenantId: 'tenant-a', intent: 'queue_zone' },
        criteria: { ruleId: 'rule_queue_1', contributesToAnalytics: true },
        internalToken: 'internal-token',
      }),
    );
    expect(recordQueueBreachIngestion).toHaveBeenCalledWith(
      { eventId: 'evt-1', tenantId: 'tenant-a', intent: 'queue_zone' },
      'accepted',
    );
  });

  it('forwards LPR gate measurements through canonical analytics ingestion after topology validation', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-lpr-1',
            tenantId: 'tenant-a',
            intent: 'lpr_gate',
            plateText: 'MH12AB1234',
          },
          criteria: { ruleId: 'rule_lpr_1' },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    await expect(
      service.ingest('tenant-a', { eventId: 'evt-lpr-1' }),
    ).resolves.toEqual({
      data: {
        accepted: true,
        eventId: 'evt-lpr-1',
        downstream: { persisted: true },
      },
    });

    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: {
          eventId: 'evt-lpr-1',
          tenantId: 'tenant-a',
          intent: 'lpr_gate',
          plateText: 'MH12AB1234',
        },
        criteria: { ruleId: 'rule_lpr_1' },
        internalToken: 'internal-token',
      }),
    );
    expect(createInternalTcpClient).toHaveBeenCalledTimes(2);
  });

  it('does not depend on native LPR availability for accepted LPR gate measurements', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-lpr-native-down',
            tenantId: 'tenant-a',
            intent: 'lpr_gate',
            plateText: 'MH12AB1234',
          },
          criteria: { ruleId: 'rule_lpr_1' },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    await expect(
      service.ingest('tenant-a', { eventId: 'evt-lpr-native-down' }),
    ).resolves.toEqual({
      data: {
        accepted: true,
        eventId: 'evt-lpr-native-down',
        downstream: { persisted: true },
      },
    });
    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        body: expect.objectContaining({
          eventId: 'evt-lpr-native-down',
          intent: 'lpr_gate',
        }),
        criteria: { ruleId: 'rule_lpr_1' },
        internalToken: 'internal-token',
      }),
    );
    expect(createInternalTcpClient).toHaveBeenCalledTimes(2);
    expect(createInternalTcpClient).not.toHaveBeenCalledWith(
      expect.objectContaining({
        hostEnvKeys: ['LPR_SERVICE_HOST', 'LPR_HOST'],
      }),
    );
  });

  it('reads the internal service token from the mounted token file when env token is absent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'veyviz-api-token-'));
    const tokenPath = join(dir, 'INTERNAL_SERVICE_TOKEN');
    writeFileSync(tokenPath, 'file-token\n', 'utf8');
    process.env.INTERNAL_SERVICE_TOKEN = '';
    process.env.INTERNAL_SERVICE_TOKEN_FILE = tokenPath;
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: true,
          event: {
            eventId: 'evt-lpr-file-token',
            tenantId: 'tenant-a',
            intent: 'lpr_gate',
            plateText: 'MH12AB1234',
          },
          criteria: { ruleId: 'rule_lpr_1' },
        },
      }),
    );
    const analyticsSend = jest
      .fn()
      .mockReturnValue(of({ data: { persisted: true } }));
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });

    try {
      const service = new AiRuleMeasurementsService();
      await service.ingest('tenant-a', { eventId: 'evt-lpr-file-token' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(analyticsSend).toHaveBeenCalledWith(
      { cmd: 'analytics.ai_rule_measurements.ingest' },
      expect.objectContaining({
        tenantId: 'tenant-a',
        internalToken: 'file-token',
        body: expect.objectContaining({
          eventId: 'evt-lpr-file-token',
          intent: 'lpr_gate',
        }),
      }),
    );
  });

  it('does not forward measurements that topology rejects by schedule', async () => {
    const topologySend = jest.fn().mockReturnValue(
      of({
        data: {
          accepted: false,
          reason: 'outside_active_schedule',
          eventId: 'evt-2',
        },
      }),
    );
    const analyticsSend = jest.fn();
    (createInternalTcpClient as jest.Mock)
      .mockReturnValueOnce({ send: topologySend })
      .mockReturnValueOnce({ send: analyticsSend });
    const service = new AiRuleMeasurementsService();

    await expect(
      service.ingest('tenant-a', { eventId: 'evt-2' }),
    ).resolves.toEqual({
      data: {
        accepted: false,
        reason: 'outside_active_schedule',
        eventId: 'evt-2',
      },
    });
    expect(analyticsSend).not.toHaveBeenCalled();
  });
});
