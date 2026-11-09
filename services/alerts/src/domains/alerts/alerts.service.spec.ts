import {AlertsMediaOwnerService} from '../../services/media-owner.service';
import {ruleEpisodeHash} from '../../dto/rule-episode.dto';
import { AlertsDomainService } from './alerts.service';

describe('AlertsDomainService media ingest', () => {
  const originalToken = process.env.INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.INTERNAL_SERVICE_TOKEN = 'internal-test-token';
  });

  afterAll(() => {
    process.env.INTERNAL_SERVICE_TOKEN = originalToken;
  });

  it('resolves an opening only with the dedicated Ledger credential and strict scoped body', async () => {
    const ledgerFacts = { authorizeLedgerFact: jest.fn((token) => { if (token !== 'dedicated') throw new Error('denied'); }) };
    const triage = { resolveForLedger: jest.fn().mockResolvedValue({ version: 1 }) };
    const service = Object.create(AlertsDomainService.prototype) as AlertsDomainService;
    Object.assign(service, { ledgerFacts, triage });
    const input = { tenantId: 'tenant-a', internalToken: 'dedicated',
      body: { incidentId: 'incident-a', allowedCameraIds: ['cam-a'] } };
    await expect(service.resolveLedgerOpening(input)).resolves.toEqual({ version: 1 });
    expect(triage.resolveForLedger).toHaveBeenCalledWith({ tenantId: 'tenant-a', ...input.body });
    triage.resolveForLedger.mockClear();
    expect(() => service.resolveLedgerOpening({ ...input, internalToken: 'internal-test-token' })).toThrow('denied');
    expect(() => service.resolveLedgerOpening({ ...input, body: { ...input.body, openingAlertId: 'forged' } })).toThrow('Invalid Ledger opening request');
    expect(() => service.resolveLedgerOpening({ ...input, body: { ...input.body, allowedCameraIds: [] } })).toThrow('Invalid Ledger opening request');
    expect(triage.resolveForLedger).not.toHaveBeenCalled();
  });

  it('uses only the dedicated Ledger credential at the fact command boundary', async () => {
    const ledgerFacts = { authorizeLedgerFact: jest.fn((token) => { if (token !== 'dedicated') throw new Error('denied'); }), accept: jest.fn().mockResolvedValue({ accepted: true }) };
    const service = Object.create(AlertsDomainService.prototype) as AlertsDomainService;
    Object.assign(service, { ledgerFacts });
    const body = { tenantId: 'tenant-a' };
    expect(() => service.acceptLedgerFact({ tenantId: 'tenant-a', internalToken: 'internal-test-token', body })).toThrow('denied');
    expect(ledgerFacts.accept).not.toHaveBeenCalled();
    expect(() => service.acceptLedgerFact({ tenantId: 'tenant-a', internalToken: 'dedicated', body: { tenantId: 'tenant-b' } })).toThrow();
    await expect(service.acceptLedgerFact({ tenantId: 'tenant-a', internalToken: 'dedicated', body })).resolves.toEqual({ accepted: true });
    expect(ledgerFacts.accept).toHaveBeenCalledTimes(1);
  });

  it('advertises the existing v1 journal route without changing its native events or revision basis', async () => {
    const page = { events: [{ eventId: 'legacy-native', revision: 7 }], afterRevision: 6, nextCursor: 7, highWatermark: 7, retainedFromRevision: 1, hasMore: false, resetRequired: false };
    const appService = { readIncidentJournalPage: jest.fn(async () => page) };
    const service = new AlertsDomainService(appService as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    await expect(service.incidentJournalPage({ tenantId: 'tenant-a', internalToken: 'internal-test-token', afterRevision: 6, limit: 1, throughRevision: 7 })).resolves.toEqual({ ...page, sourceContractVersion: 'alerts.incidents.journal.page.v1' });
    expect(appService.readIncidentJournalPage).toHaveBeenCalledWith('tenant-a', 6, 1, 7);
    expect(page).not.toHaveProperty('sourceContractVersion');
  });

  it('accepts the existing owner-generated tenant alert object reference during preflight',async()=>{
    const originalBucket=process.env.GCS_ALERTS_BUCKET;process.env.GCS_ALERTS_BUCKET='fixture-bucket';
    try{const uploadGrantId='00000000-0000-4000-8000-000000000001',alertMedia={uploadGrantId,bucket:'fixture-bucket',objectKey:'tenants/tenant-a/alerts/alert-1/uploads/'+uploadGrantId+'/snapshot.jpg'},uploads={issue:jest.fn().mockResolvedValue({uploadGrantId,alertMedia})},mediaOwner=new AlertsMediaOwnerService(uploads as never),issued=await mediaOwner.createUploadUrl({alertId:'alert-1',camera:{id:'camera'},kind:'snapshot',contentType:'image/jpeg',ttlSeconds:900},'tenant-a');
      const body={alertId:'alert-1',type:'intrusion',timestamp:1,camera:{id:'camera'},floor:{id:'floor'},zone:{id:'zone'},snapshot:issued.alertMedia};const inputHash=ruleEpisodeHash(['alert-ingest-camera.v1','tenant-a',body]),preflight={version:1 as const,tenantId:'tenant-a',inputHash,canonicalRegistryId:'camera',resolutionIdentityHash:'a'.repeat(64)},appService={preflightAlertIngestCamera:jest.fn().mockResolvedValue(preflight)};
      const service=new AlertsDomainService(appService as any,{} as any,{} as any,{} as any,{} as any,mediaOwner);await expect(service.alertIngestCameraPreflight({tenantId:'tenant-a',internalToken:'internal-test-token',body})).resolves.toEqual(preflight);expect(issued.alertMedia).toEqual(alertMedia);expect(uploads.issue).toHaveBeenCalledWith('tenant-a',expect.objectContaining({alertId:'alert-1',camera:{id:'camera'}}));
    }finally{if(originalBucket===undefined)delete process.env.GCS_ALERTS_BUCKET;else process.env.GCS_ALERTS_BUCKET=originalBucket;}
  });

  it('holds inline media on both ingest entries while preserving the legacy owner tuple shape',async()=>{
    const body={alertId:'alert-1',type:'intrusion',timestamp:1,camera:{id:'camera'},floor:{id:'floor'},zone:{id:'zone'},snapshot:{bucket:'bucket',objectKey:'tenants/tenant-a/alerts/alert-1/snapshot.jpg',publicUrl:'data:image/jpeg;base64,AA=='}};
    const appService={preflightAlertIngestCamera:jest.fn(),create:jest.fn().mockResolvedValue({id:'alert-1'})};const service=new AlertsDomainService(appService as any,{} as any,{} as any,{} as any,{} as any,{assertIngestAllowed:jest.fn()} as any);
    await expect(service.alertIngestCameraPreflight({tenantId:'tenant-a',internalToken:'internal-test-token',body})).rejects.toThrow('alert_ingest_inline_media_unavailable');expect(appService.preflightAlertIngestCamera).not.toHaveBeenCalled();expect(appService.create).not.toHaveBeenCalled();
    await expect(service.alertsIngest({tenantId:'tenant-a',internalToken:'internal-test-token',body})).rejects.toThrow('alert_ingest_inline_media_unavailable');expect(appService.create).not.toHaveBeenCalled();
    const referenceBody={...body,snapshot:{bucket:body.snapshot.bucket,objectKey:body.snapshot.objectKey}};
    await expect(service.alertsIngest({tenantId:'tenant-a',internalToken:'internal-test-token',body:referenceBody})).resolves.toEqual({id:'alert-1'});expect(appService.create).toHaveBeenCalledWith(expect.objectContaining({snapshotUpload:referenceBody.snapshot,snapshotBucket:'bucket',snapshotObjectKey:body.snapshot.objectKey}),'tenant-a',undefined,'external');expect(appService.create.mock.calls[0][0].snapshotUrl).toBeUndefined();
  });

  it('binds the exact parsed ingest body to owner camera preflight and rejects mutation',async()=>{
    const body={alertId:'alert-1',type:'intrusion',timestamp:1,camera:{id:'short'},floor:{id:'floor'},zone:{id:'zone'},snapshot:{bucket:'bucket',objectKey:'tenant/file'},metadata:{score:0.9}};
    const inputHash=ruleEpisodeHash(['alert-ingest-camera.v1','tenant-a',body]),preflight={version:1 as const,tenantId:'tenant-a',inputHash,canonicalRegistryId:'floor-camera',resolutionIdentityHash:'a'.repeat(64)};
    const appService={preflightAlertIngestCamera:jest.fn().mockResolvedValue(preflight),create:jest.fn().mockResolvedValue({id:'alert-1'})};const service=new AlertsDomainService(appService as any,{} as any,{} as any,{} as any,{} as any,{assertIngestAllowed:jest.fn()} as any);
    await expect(service.alertIngestCameraPreflight({tenantId:'tenant-a',internalToken:'internal-test-token',body})).resolves.toEqual(preflight);
    expect(appService.preflightAlertIngestCamera).toHaveBeenCalledWith('tenant-a',expect.objectContaining({cameraId:'short',agentId:'floor',payload:expect.objectContaining({score:0.9})}),inputHash);
    const cameraAdmission={...preflight,principalType:'client' as const,principalId:'client-a'};
    await expect(service.alertsIngest({tenantId:'tenant-a',internalToken:'internal-test-token',body,cameraAdmission} as any)).resolves.toEqual({id:'alert-1'});expect(appService.create).toHaveBeenCalledTimes(1);
    await expect(service.alertsIngest({tenantId:'tenant-a',internalToken:'internal-test-token',body:{...body,camera:{id:'foreign'}},cameraAdmission} as any)).rejects.toThrow('alert_ingest_camera_admission_unavailable');expect(appService.create).toHaveBeenCalledTimes(1);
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
      undefined,
      'external',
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
      undefined,
      'external',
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
      undefined,
      'external',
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
      undefined,
      'external',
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

  it('passes exact list-only source IDs with tenant/domain scope and filters', async () => {
    const deliveryOutbox = { listForTenant: jest.fn().mockResolvedValue([{ id: 'job-1' }]) };
    const service = new AlertsDomainService({} as never, {} as never, {} as never, {} as never, deliveryOutbox as never);
    await expect(service.listNotificationDeliveries({ tenantId: 'tenant-a', internalToken: 'internal-test-token',
      sourceIds: ['open-event', 'Event-2', '_legacy', '.legacy', ':legacy', '-legacy'], channel: 'whatsapp', provider: 'meta', status: 'sent' }))
      .resolves.toEqual({ data: [{ id: 'job-1' }] });
    expect(deliveryOutbox.listForTenant).toHaveBeenCalledWith({ tenantId: 'tenant-a', sourceDomain: 'alerts',
      sourceId: undefined, sourceIds: ['open-event', 'Event-2', '_legacy', '.legacy', ':legacy', '-legacy'], deliveryJobId: undefined,
      channel: 'whatsapp', provider: 'meta', status: 'sent' });
  });

  it.each([
    { sourceIds: [] }, { sourceIds: [''] }, { sourceIds: ['bad/id'] },
    { sourceIds: [' padded '] }, { sourceIds: ['x'.repeat(201)] }, { sourceIds: 'event-1' },
    { sourceIds: Array.from({ length: 501 }, (_, i) => `event-${i}`) },
    { sourceIds: ['event-1'], sourceId: 'event-2' },
    { sourceIds: ['event-1'], sourceDomain: 'reports' },
  ])('refuses invalid multi-source delivery selectors before storage (%p)', async selector => {
    const deliveryOutbox = { listForTenant: jest.fn() };
    const service = new AlertsDomainService({} as never, {} as never, {} as never, {} as never, deliveryOutbox as never);
    await expect(service.listNotificationDeliveries({ tenantId: 'tenant-a', internalToken: 'internal-test-token',
      ...selector } as never)).rejects.toThrow('Invalid delivery source IDs');
    expect(deliveryOutbox.listForTenant).not.toHaveBeenCalled();
  });

  it.each([
    { tenantId: 'tenant-a', internalToken: 'wrong-token' },
    { tenantId: '', internalToken: 'internal-test-token' },
  ])('requires internal authentication and a tenant for multi-source reads (%p)', async envelope => {
    const deliveryOutbox = { listForTenant: jest.fn() };
    const service = new AlertsDomainService({} as never, {} as never, {} as never, {} as never, deliveryOutbox as never);
    await expect(service.listNotificationDeliveries({ ...envelope, sourceIds: ['event-1'] })).rejects.toThrow();
    expect(deliveryOutbox.listForTenant).not.toHaveBeenCalled();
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

  it('summarizes every retained alert in the exact camera and half-open time scope', async () => {
    const alertRows = Array.from({ length: 101 }, (_, index) => ({
      id: `alert-${index}`,
    }));
    const alertQuery = {
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(alertRows),
    };
    const alertModel = { find: jest.fn().mockReturnValue(alertQuery) };
    const deliveryOutbox = {
      summarizeForSources: jest.fn().mockResolvedValue({
        deliveryJobs: 1,
        counts: {
          test_only: 0,
          queued: 0,
          sending: 0,
          submitted: 1,
          delivered: 0,
          read: 0,
          retrying: 0,
          failed: 0,
          unknown: 0,
        },
        byChannel: { email: {}, whatsapp: {} },
      }),
    };
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deliveryOutbox as any,
      undefined,
      undefined,
      alertModel as any,
    );

    const result = await service.summarizeNotificationDeliveries({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      siteId: 'site-a',
      cameraIds: ['camera-a'],
      from: 100,
      to: 200,
    });

    expect(alertModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: { $in: ['camera-a'] },
      ts: { $gte: 100, $lt: 200 },
    });
    expect(deliveryOutbox.summarizeForSources).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceIds: alertRows.map((row) => row.id),
    });
    expect(result).toMatchObject({
      scope: {
        tenantId: 'tenant-a',
        siteId: 'site-a',
        cameraIds: ['camera-a'],
        from: 100,
        to: 200,
      },
      coverage: 'retained_owner_records',
      sourceAlertCount: 101,
      unlinkedSourceAlerts: 0,
      deliveryJobs: 1,
    });
  });

  it('returns zero delivery counts for an empty camera scope without a tenant-wide alert read', async () => {
    const alertModel = { find: jest.fn() };
    const deliveryOutbox = {
      summarizeForSources: jest
        .fn()
        .mockResolvedValue({ deliveryJobs: 0, counts: {}, byChannel: {} }),
    };
    const service = new AlertsDomainService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      deliveryOutbox as any,
      undefined,
      undefined,
      alertModel as any,
    );

    const result = await service.summarizeNotificationDeliveries({
      tenantId: 'tenant-a',
      internalToken: 'internal-test-token',
      siteId: 'site-empty',
      cameraIds: [],
      from: 100,
      to: 200,
    });

    expect(alertModel.find).not.toHaveBeenCalled();
    expect(deliveryOutbox.summarizeForSources).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      sourceDomain: 'alerts',
      sourceIds: [],
    });
    expect(result).toMatchObject({ sourceAlertCount: 0, deliveryJobs: 0 });
  });

  it('passes severity filters through to grouped incident analytics', async () => {
    const appService = {
      incidentAnalytics: jest.fn().mockResolvedValue({ total: 2 }),
    };
    const service = new AlertsDomainService(
      appService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.stats({
        tenantId: 'tenant-a',
        internalToken: 'internal-test-token',
        view: 'incidents',
        cameraIds: ['camera-a'],
        from: 100,
        to: 200,
        severity: 'medium',
      }),
    ).resolves.toEqual({ total: 2 });
    expect(appService.incidentAnalytics).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        cameraIds: ['camera-a'],
        from: 100,
        to: 200,
        severity: 'medium',
      }),
    );
  });
});
