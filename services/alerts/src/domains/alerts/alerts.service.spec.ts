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
      {} as any,
      { assertIngestAllowed: jest.fn() } as any,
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

  it('normalizes watchlist person ids from documented metadata aliases', async () => {
    const appService = {
      create: jest.fn().mockResolvedValue({ id: 'a-1002' }),
    };
    const service = new AlertsDomainService(
      appService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { assertIngestAllowed: jest.fn() } as any,
    );

    await service.alertsIngest({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      body: {
        alertId: 'a-1002',
        type: 'watchlist_match',
        severity: 'high',
        category: 'suspicious',
        timestamp: 1770000000001,
        camera: { id: 'cam-1', name: 'Main Entry' },
        floor: { id: 'floor-1', name: 'Ground Floor' },
        zone: { id: 'zone-1', name: 'Entry Zone' },
        snapshot: {
          bucket: 'tenant-alerts',
          objectKey: 'alerts/a-1002.jpg',
        },
        metadata: {
          score: 0.6,
          watchlist: { personId: 'person-123' },
          matchedPerson: { id: 'person-ignored', name: 'Known Person' },
        },
      },
    });

    expect(appService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        watchlistPersonId: 'person-123',
        payload: expect.objectContaining({
          watchlistPersonId: 'person-123',
          watchlistPersonName: 'Known Person',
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
      {} as any,
      { assertIngestAllowed: jest.fn() } as any,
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

  it('rejects an alert-type recipient that is not in the Settings address book', async () => {
    const notificationRouting = {
      getSettings: jest.fn().mockResolvedValue({ recipients: [] }),
    };
    const alertTypes = { update: jest.fn() };
    const service = new AlertsDomainService(
      {} as any,
      alertTypes as any,
      {} as any,
      notificationRouting as any,
      {} as any,
    );

    await expect(
      service.updateAlertType({
        tenantId: 'tenant-a',
        internalToken: 'internal-test-token',
        id: 'fire',
        body: {
          notifications: { whatsapp: ['+15559998888'], email: [] },
        },
      } as never),
    ).rejects.toThrow('WhatsApp recipients must be selected');
    expect(alertTypes.update).not.toHaveBeenCalled();
  });

  it('accepts alert-type recipients that match book entries across contact formats', async () => {
    const notificationRouting = {
      getSettings: jest.fn().mockResolvedValue({
        recipients: [
          {
            id: 'wa',
            label: 'SOC',
            contact: '+15550001111',
            channel: 'whatsapp',
          },
          {
            id: 'em',
            label: 'SOC',
            contact: 'SOC@Example.com',
            channel: 'email',
          },
        ],
      }),
    };
    const alertTypes = {
      create: jest.fn().mockResolvedValue({ key: 'fire' }),
    };
    const service = new AlertsDomainService(
      {} as any,
      alertTypes as any,
      {} as any,
      notificationRouting as any,
      {} as any,
    );

    await service.createAlertType({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      body: {
        key: 'fire',
        notifications: {
          whatsapp: ['whatsapp:+15550001111'],
          email: ['soc@example.com'],
        },
      },
    } as never);

    expect(alertTypes.create).toHaveBeenCalled();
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
      {} as any,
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

  it('lists notification deliveries only inside the authenticated tenant', async () => {
    const deliveryOutbox = {
      listForTenant: jest.fn().mockResolvedValue([{ id: 'delivery-1' }]),
    };
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deliveryOutbox as any,
    );

    await expect(
      service.listNotificationDeliveries({
        tenantId: 'tenant-a',
        internalToken: 'internal-test-token',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        channel: 'whatsapp',
        provider: 'aisensy',
        status: 'sent',
      }),
    ).resolves.toEqual({ data: [{ id: 'delivery-1' }] });
    expect(deliveryOutbox.listForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      deliveryJobId: undefined,
      channel: 'whatsapp',
      provider: 'aisensy',
      status: 'sent',
    });
  });

  it('requeues retryable notification deliveries inside the authenticated tenant', async () => {
    const deliveryOutbox = {
      retryForTenant: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deliveryOutbox as any,
    );

    await expect(
      service.retryNotificationDeliveries({
        tenantId: 'tenant-a',
        internalToken: 'internal-test-token',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        deliveryJobId: 'job-1',
      }),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(deliveryOutbox.retryForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      deliveryJobId: 'job-1',
      retryAfter: expect.any(Date),
    });
  });

  it('resends notification deliveries through the same tenant-scoped requeue path', async () => {
    const deliveryOutbox = {
      retryForTenant: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deliveryOutbox as any,
    );

    await expect(
      service.resendNotificationDeliveries({
        tenantId: 'tenant-a',
        internalToken: 'internal-test-token',
        sourceDomain: 'alerts',
        sourceId: 'alert-1',
        deliveryJobId: 'job-1',
      }),
    ).resolves.toEqual({ modifiedCount: 1 });
    expect(deliveryOutbox.retryForTenant).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceId: 'alert-1',
      deliveryJobId: 'job-1',
      retryAfter: expect.any(Date),
    });
  });
});
