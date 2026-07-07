import 'reflect-metadata';
import { LprReadController } from './lpr-read.controller';

describe('LprReadController', () => {
  const originalInternalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-token';
  });

  afterEach(() => {
    if (originalInternalToken === undefined) {
      delete process.env.INTERNAL_SERVICE_TOKEN;
      return;
    }
    process.env.INTERNAL_SERVICE_TOKEN = originalInternalToken;
  });

  function makeController() {
    const service = {
      getLnprEvents: jest.fn().mockResolvedValue({ data: [] }),
      getLnprStats: jest.fn().mockResolvedValue({ totalDetections: 0 }),
      getLprVisitSessions: jest.fn().mockResolvedValue({ data: [] }),
      getLprVisitSession: jest.fn().mockResolvedValue({ id: 'session-1' }),
      getLprVisitSummary: jest.fn().mockResolvedValue({ totalVisits: 0 }),
    };
    return {
      controller: new LprReadController(service as never),
      service,
    };
  }

  it('declares the native read command contract switched from analytics compatibility', () => {
    expect(LprReadController.nativeReadCommands).toEqual([
      'lpr.lnpr_events',
      'lpr.lnpr_stats',
      'lpr.visit_sessions',
      'lpr.visit_session',
      'lpr.visit_summary',
      'lpr.vehicle_policies.list',
      'lpr.purposes.list',
    ]);
  });

  it('forwards native visit-session reads to the LPR query service with tenant scope', async () => {
    const { controller, service } = makeController();

    await controller.lprVisitSessions({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      plateText: 'MH12',
      from: '2026-04-13T00:00:00.000Z',
      to: '2026-04-13T23:59:59.999Z',
      page: '1',
      limit: '20',
      allowedCameraIds: ['cam-1'],
      internalToken: 'test-internal-token',
    });

    expect(service.getLprVisitSessions).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      agentId: 'floor-a',
      plateText: 'MH12',
      from: '2026-04-13T00:00:00.000Z',
      to: '2026-04-13T23:59:59.999Z',
      page: '1',
      limit: '20',
      allowedCameraIds: ['cam-1'],
      internalToken: 'test-internal-token',
    });
  });
});
