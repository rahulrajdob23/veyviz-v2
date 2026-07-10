import { AlertsDomainService } from './alerts.service';

describe('AlertsDomainService media ingest', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('stores AI severity and category as evidence instead of authoritative policy', async () => {
    const appService = {
      create: jest.fn().mockResolvedValue({ id: 'a-1001' }),
    };
    const service = new AlertsDomainService(
      appService as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await service.alertsIngest({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      body: {
        alertId: 'a-1001',
        type: 'watchlist_match',
        severity: 'critical',
        category: 'suspicious',
        timestamp: 1770000000000,
        camera: { id: 'cam-1', name: 'Main Entry' },
        floor: { id: 'floor-1', name: 'Ground Floor' },
        zone: { id: 'zone-1', name: 'Entry Zone' },
        snapshot: {
          bucket: 'tenant-alerts',
          objectKey: 'alerts/a-1001.jpg',
        },
        watchlistPerson: { id: 'person-123', name: 'John Doe' },
        metadata: { confidence: 0.93 },
      },
    });

    expect(appService.create).toHaveBeenCalledWith(
      expect.not.objectContaining({
        severity: expect.anything(),
        category: expect.anything(),
      }),
      'tenant-a',
    );
    expect(appService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({
          confidence: 0.93,
          aiReportedSeverity: 'critical',
          aiReportedCategory: 'suspicious',
          watchlistPersonName: 'John Doe',
        }),
      }),
      'tenant-a',
    );
  });

  it('maps media alert floor id to alert agent id for camera resolution', async () => {
    const appService = {
      create: jest.fn().mockResolvedValue({ id: 'kgf-cam03-test-0001' }),
    };
    const service = new AlertsDomainService(
      appService as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await service.alertsIngest({
      tenantId: 'kgf-studio',
      internalToken: 'internal-test-token',
      body: {
        alertId: 'kgf-cam03-test-0001',
        type: 'crowd_threshold_exceeded',
        severity: 'medium',
        category: 'operational',
        timestamp: 1780000000000,
        camera: { id: 'cam-03', name: 'cam-03' },
        floor: { id: 'full-screen-cinemas-ground', name: 'Ground' },
        zone: { id: 'kgf-entry-zone', name: 'Entrance' },
        snapshot: {
          bucket: 'tenant-alerts',
          objectKey: 'tenants/kgf-studio/alerts/kgf-cam03-test-0001.jpg',
        },
        metadata: { source: 'vendor-ai' },
      },
    });

    expect(appService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        cameraId: 'cam-03',
        agentId: 'full-screen-cinemas-ground',
        floorId: 'full-screen-cinemas-ground',
        zoneId: 'kgf-entry-zone',
      }),
      'kgf-studio',
    );
  });

  it('stores notification routing under the authenticated tenant only', async () => {
    const notificationRouting = {
      setSettings: jest.fn().mockResolvedValue({
        recipients: [
          {
            id: 'email-1',
            label: 'SOC',
            contact: 'soc@example.com',
            channel: 'email',
          },
        ],
      }),
    };
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      notificationRouting as any,
    );

    await service.setNotificationRouting({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      body: {
        tenantId: 'tenant-b',
        recipients: [
          {
            id: 'email-1',
            label: 'SOC',
            contact: 'soc@example.com',
            channel: 'email',
          },
        ],
      },
    });

    expect(notificationRouting.setSettings).toHaveBeenCalledWith('tenant-a', {
      tenantId: 'tenant-b',
      recipients: [
        {
          id: 'email-1',
          label: 'SOC',
          contact: 'soc@example.com',
          channel: 'email',
        },
      ],
    });
  });

  it('forwards alert acknowledgements with tenant and camera scope', async () => {
    const appService = {
      acknowledge: jest.fn().mockResolvedValue({
        id: 'alert-1',
        status: 'ack',
      }),
    };
    const service = new AlertsDomainService(
      appService as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await service.acknowledge({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      id: 'alert-1',
      body: {
        actorId: 'operator-1',
        idempotencyKey: 'ack-alert-1',
      },
      allowedCameraIds: ['cam-1'],
    });

    expect(appService.acknowledge).toHaveBeenCalledWith(
      'alert-1',
      'tenant-a',
      {
        actorId: 'operator-1',
        idempotencyKey: 'ack-alert-1',
      },
      ['cam-1'],
    );
  });
});
