import { OperationsLedgerDomainService } from '../../../operations-ledger/src/domain/operations-ledger-domain.service';

function modelMock() {
  return {
    find: jest.fn().mockReturnThis(),
    findOne: jest.fn().mockReturnThis(),
    findOneAndUpdate: jest.fn().mockReturnThis(),
    updateOne: jest.fn().mockResolvedValue({ acknowledged: true }),
    bulkWrite: jest.fn().mockResolvedValue({ upsertedCount: 1 }),
    insertMany: jest.fn().mockResolvedValue([]),
    create: jest.fn().mockResolvedValue({}),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue([]),
  };
}

function enabledSettingsModel() {
  const settingsModel = modelMock();
  settingsModel.findOne.mockReturnValue({
    lean: () => ({
      exec: () =>
        Promise.resolve({
          tenantId: 'tenant-1',
          enabled: true,
          enabledSiteIds: ['site-1'],
          rulePacks: ['petrol_pump_cash_office'],
          identityEnabled: false,
          reportsEnabled: true,
          updatedAt: '2026-05-08T00:00:00.000Z',
          updatedBy: 'ops-admin',
        }),
    }),
  });
  return settingsModel;
}

function disabledSettingsModel() {
  const settingsModel = modelMock();
  settingsModel.findOne.mockReturnValue({
    lean: () => ({
      exec: () =>
        Promise.resolve({
          tenantId: 'tenant-1',
          enabled: false,
          enabledSiteIds: [],
          rulePacks: [],
          identityEnabled: false,
          reportsEnabled: false,
          updatedAt: '2026-05-08T00:00:00.000Z',
          updatedBy: 'tenant-catalog',
        }),
    }),
  });
  return settingsModel;
}

function makeOperationsService(
  overrides: Partial<Record<string, ReturnType<typeof modelMock>>> = {},
) {
  const models = {
    settingsModel: enabledSettingsModel(),
    ingestionCheckpointModel: modelMock(),
    deadLetterModel: modelMock(),
    outboxModel: modelMock(),
    calibrationSyncModel: modelMock(),
    observationModel: modelMock(),
    areaModel: modelMock(),
    mappingModel: modelMock(),
    ruleModel: modelMock(),
    financialBasisModel: modelMock(),
    contextModel: modelMock(),
    capabilityModel: modelMock(),
    evidenceHealthSnapshotModel: modelMock(),
    eventModel: modelMock(),
    escalationModel: modelMock(),
    notificationAttemptModel: modelMock(),
    retentionPolicyModel: modelMock(),
    identityEnableRequestModel: modelMock(),
    reportModel: modelMock(),
    auditModel: modelMock(),
    ...overrides,
  };
  return {
    models,
    service: new OperationsLedgerDomainService(
      models.settingsModel as never,
      models.ingestionCheckpointModel as never,
      models.deadLetterModel as never,
      models.outboxModel as never,
      models.calibrationSyncModel as never,
      models.observationModel as never,
      models.areaModel as never,
      models.mappingModel as never,
      models.ruleModel as never,
      models.financialBasisModel as never,
      models.contextModel as never,
      models.capabilityModel as never,
      models.evidenceHealthSnapshotModel as never,
      models.eventModel as never,
      models.escalationModel as never,
      models.notificationAttemptModel as never,
      models.retentionPolicyModel as never,
      models.identityEnableRequestModel as never,
      models.reportModel as never,
      models.auditModel as never,
    ),
  };
}

async function withEnv<T>(updates: Record<string, string | undefined>, fn: () => Promise<T>) {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(updates)) {
    previous.set(key, process.env[key]);
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    return await fn();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe('OperationsLedgerService', () => {
  it('upserts tenant-scoped operations areas with drawing references and audit trail', async () => {
    const areaModel = modelMock();
    areaModel.findOneAndUpdate.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve({ id: 'area-1', tenantId: 'tenant-1' }),
      }),
    });
    const auditModel = modelMock();
    const { service } = makeOperationsService({ areaModel, auditModel });

    await expect(
      service.upsertArea({
        tenantId: 'tenant-1',
        body: {
          id: 'area-1',
          siteId: 'site-1',
          name: 'Area 1',
          areaType: 'queue',
          cameraIds: ['cam-1'],
          drawingRefs: [
            {
              registryId: 'cam-1',
              calibrationVersion: 1,
              lineIds: [],
              polygonIds: ['poly-1'],
            },
          ],
          enabledRulePackIds: ['occupancy_above_limit'],
          enabled: true,
        },
        actorId: 'admin-1',
        actorRole: 'admin',
        requestId: 'request-1',
        allowedCameraIds: ['cam-1'],
      }),
    ).resolves.toEqual({ id: 'area-1', tenantId: 'tenant-1' });

    expect(areaModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'area-1' },
      {
        $set: expect.objectContaining({
          siteId: 'site-1',
          name: 'Area 1',
          areaType: 'queue',
          cameraIds: ['cam-1'],
          drawingRefs: [
            {
              registryId: 'cam-1',
              calibrationVersion: 1,
              lineIds: [],
              polygonIds: ['poly-1'],
            },
          ],
          enabledRulePackIds: ['occupancy_above_limit'],
          enabled: true,
        }),
      },
      { new: true, upsert: true },
    );
    expect(auditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        entityType: 'operations-area',
        entityId: 'area-1',
        action: 'area.upsert',
        actorId: 'admin-1',
        actorRole: 'admin',
        requestId: 'request-1',
      }),
    );
  });

  it('bootstraps tenant settings from Helm runtime values when enabled', async () => {
    const settingsModel = enabledSettingsModel();
    const { service } = makeOperationsService({ settingsModel });

    await withEnv(
      {
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
        OPERATIONS_LEDGER_TENANT_ID: 'veyviz-prod',
        OPERATIONS_LEDGER_ENABLED: 'true',
        OPERATIONS_LEDGER_ENABLED_SITE_IDS: '',
        OPERATIONS_LEDGER_RULE_PACKS:
          'controlled_area_entry_outside_window,restricted_area_presence',
        OPERATIONS_LEDGER_IDENTITY_ENABLED: 'false',
        OPERATIONS_LEDGER_REPORTS_ENABLED: 'true',
        OPERATIONS_LEDGER_UPDATED_BY: 'helm-bootstrap',
      },
      async () => {
        await service.onModuleInit();
      },
    );

    expect(settingsModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'veyviz-prod' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({ tenantId: 'veyviz-prod' }),
        $set: expect.objectContaining({
          enabled: true,
          enabledSiteIds: [],
          rulePacks: ['controlled_area_entry_outside_window', 'restricted_area_presence'],
          identityEnabled: false,
          reportsEnabled: true,
          updatedBy: 'helm-bootstrap',
        }),
      }),
      { upsert: true },
    );
  });

  it('bootstraps settings for every Helm-configured tenant', async () => {
    const settingsModel = enabledSettingsModel();
    const { service } = makeOperationsService({ settingsModel });

    await withEnv(
      {
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
        OPERATIONS_LEDGER_TENANT_ID: 'veyviz-prod',
        OPERATIONS_LEDGER_TENANT_IDS: 'veyviz-prod,veyviz-prod-b',
        OPERATIONS_LEDGER_ENABLED: 'true',
        OPERATIONS_LEDGER_ENABLED_SITE_IDS: '',
        OPERATIONS_LEDGER_RULE_PACKS: 'controlled_area_entry_outside_window',
        OPERATIONS_LEDGER_IDENTITY_ENABLED: 'false',
        OPERATIONS_LEDGER_REPORTS_ENABLED: 'true',
        OPERATIONS_LEDGER_UPDATED_BY: 'helm-bootstrap',
      },
      async () => {
        await service.onModuleInit();
      },
    );

    expect(settingsModel.updateOne).toHaveBeenCalledTimes(2);
    expect(settingsModel.updateOne).toHaveBeenNthCalledWith(
      1,
      { tenantId: 'veyviz-prod' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({ tenantId: 'veyviz-prod' }),
      }),
      { upsert: true },
    );
    expect(settingsModel.updateOne).toHaveBeenNthCalledWith(
      2,
      { tenantId: 'veyviz-prod-b' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({ tenantId: 'veyviz-prod-b' }),
      }),
      { upsert: true },
    );
  });

  it('bootstraps per-tenant Operations Ledger settings from the tenant catalog', async () => {
    const settingsModel = enabledSettingsModel();
    const { service } = makeOperationsService({ settingsModel });

    await withEnv(
      {
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
        OPERATIONS_LEDGER_TENANT_CONFIG_JSON: JSON.stringify({
          'lulu-mall': {
            enabled: false,
            enabledSiteIds: [],
            rulePacks: [],
            identityEnabled: false,
            reportsEnabled: false,
          },
          'oberon-mall': {
            enabled: true,
            enabledSiteIds: ['site-1'],
            rulePacks: ['controlled_area_entry_outside_window'],
            identityEnabled: true,
            reportsEnabled: true,
          },
        }),
        OPERATIONS_LEDGER_ENABLED: 'true',
        OPERATIONS_LEDGER_RULE_PACKS: 'restricted_area_presence',
        OPERATIONS_LEDGER_UPDATED_BY: 'tenant-catalog',
      },
      async () => {
        await service.onModuleInit();
      },
    );

    expect(settingsModel.updateOne).toHaveBeenCalledTimes(2);
    expect(settingsModel.updateOne).toHaveBeenNthCalledWith(
      1,
      { tenantId: 'lulu-mall' },
      expect.objectContaining({
        $set: expect.objectContaining({
          enabled: false,
          enabledSiteIds: [],
          rulePacks: [],
          identityEnabled: false,
          reportsEnabled: false,
          updatedBy: 'tenant-catalog',
        }),
      }),
      { upsert: true },
    );
    expect(settingsModel.updateOne).toHaveBeenNthCalledWith(
      2,
      { tenantId: 'oberon-mall' },
      expect.objectContaining({
        $set: expect.objectContaining({
          enabled: true,
          enabledSiteIds: ['site-1'],
          rulePacks: ['controlled_area_entry_outside_window'],
          identityEnabled: true,
          reportsEnabled: true,
          updatedBy: 'tenant-catalog',
        }),
      }),
      { upsert: true },
    );
  });

  it('falls back to the single legacy Operations Ledger tenant when no tenant list is set', async () => {
    const settingsModel = enabledSettingsModel();
    const { service } = makeOperationsService({ settingsModel });

    await withEnv(
      {
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
        OPERATIONS_LEDGER_TENANT_ID: 'veyviz-prod',
        OPERATIONS_LEDGER_TENANT_IDS: '',
      },
      async () => {
        await service.onModuleInit();
      },
    );

    expect(settingsModel.updateOne).toHaveBeenCalledTimes(1);
    expect(settingsModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'veyviz-prod' },
      expect.any(Object),
      { upsert: true },
    );
  });

  it('does not mutate tenant settings when Helm bootstrap is disabled', async () => {
    const settingsModel = enabledSettingsModel();
    const { service } = makeOperationsService({ settingsModel });

    await withEnv(
      {
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'false',
        OPERATIONS_LEDGER_TENANT_ID: 'veyviz-prod',
      },
      async () => {
        await service.onModuleInit();
      },
    );

    expect(settingsModel.updateOne).not.toHaveBeenCalled();
  });

  it('rejects invalid Operations Ledger rule pack bootstrap values', async () => {
    const settingsModel = enabledSettingsModel();
    const { service } = makeOperationsService({ settingsModel });

    await withEnv(
      {
        OPERATIONS_LEDGER_BOOTSTRAP_ENABLED: 'true',
        OPERATIONS_LEDGER_TENANT_ID: 'veyviz-prod',
        OPERATIONS_LEDGER_RULE_PACKS: 'not_a_real_pack',
      },
      async () => {
        await expect(service.onModuleInit()).rejects.toThrow('Invalid Operations Ledger rule pack');
      },
    );

    expect(settingsModel.updateOne).not.toHaveBeenCalled();
  });

  it('lists events with tenant and allowed camera filters', async () => {
    const eventModel = modelMock();
    const { service } = makeOperationsService({ eventModel });

    await service.listEvents({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      allowedCameraIds: ['C03'],
      status: 'open',
    });

    expect(eventModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      cameraId: { $in: ['C03'] },
      status: 'open',
    });
  });

  it('writes audit entry when an event is reviewed', async () => {
    const eventModel = modelMock();
    eventModel.findOneAndUpdate.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve({
            id: 'evt-1',
            tenantId: 'tenant-1',
            siteId: 'site-1',
            status: 'authorized',
          }),
      }),
    });
    const auditModel = modelMock();
    const { service } = makeOperationsService({ eventModel, auditModel });

    await service.reviewEvent({
      tenantId: 'tenant-1',
      eventId: 'evt-1',
      status: 'authorized',
      actorId: 'user-1',
      actorRole: 'supervisor',
      note: 'Supervisor verified cash audit.',
    });

    expect(auditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        entityType: 'operations-ledger-event',
        entityId: 'evt-1',
        action: 'event.review',
        actorId: 'user-1',
      }),
    );
  });

  it('blocks Operations Ledger mutations when the tenant catalog disables the module', async () => {
    const eventModel = modelMock();
    const auditModel = modelMock();
    const { service } = makeOperationsService({
      settingsModel: disabledSettingsModel(),
      eventModel,
      auditModel,
    });

    await expect(
      service.reviewEvent({
        tenantId: 'tenant-1',
        eventId: 'evt-1',
        status: 'authorized',
        actorId: 'user-1',
        actorRole: 'supervisor',
      }),
    ).rejects.toThrow('Operations Ledger is not enabled');

    expect(eventModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(auditModel.create).not.toHaveBeenCalled();
  });

  it('stores LPR visit decisions as visible ledger events with actor and evidence context', async () => {
    const eventModel = modelMock();
    const auditModel = modelMock();
    const { service } = makeOperationsService({ eventModel, auditModel });

    await service.recordLprVisitDecision({
      tenantId: 'tenant-a',
      siteId: 'site-1',
      zoneId: 'gate-zone',
      zoneName: 'Gate Zone',
      visitId: 'visit-1',
      actionId: 'decision-1',
      decision: 'denied_entry',
      decisionLabel: 'Denied entry',
      reason: 'Guard denied entry at gate',
      plateText: 'MH12AB7777',
      cameraId: 'gate-cam-01',
      cameraName: 'Gate Camera 01',
      actorId: 'operator-1',
      actorDisplayName: 'operator@example.test',
      occurredAt: new Date('2026-04-13T10:30:10.000Z'),
      evidenceRefs: { snapshotObjectId: 'https://example.test/entry.jpg' },
    });

    expect(eventModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        idempotencyKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-1',
      },
      {
        $setOnInsert: expect.objectContaining({
          id: 'op:tenant-a:lpr-visit-decision:decision-1',
          tenantId: 'tenant-a',
          siteId: 'site-1',
          areaId: 'gate-zone',
          ruleId: 'lpr.visit_decision',
          title: 'LPR visit decision: Denied entry',
          status: 'escalated',
          cameraId: 'gate-cam-01',
          evidenceRefs: { snapshotObjectId: 'https://example.test/entry.jpg' },
          sourceEventIds: ['visit-1'],
          sourceEventType: 'operations.ledger.decision_recorded.v1',
          review: expect.objectContaining({
            decision: 'denied_entry',
            plateText: 'MH12AB7777',
            visitId: 'visit-1',
            actorId: 'operator-1',
          }),
        }),
      },
      { upsert: true },
    );
    expect(auditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        entityId: 'op:tenant-a:lpr-visit-decision:decision-1',
        action: 'lpr.visit_decision',
        actorId: 'operator-1',
        note: 'Guard denied entry at gate',
      }),
    );
  });

  it('exposes generic rule templates without industry-specific hardcoding', async () => {
    const { service } = makeOperationsService();

    await expect(service.listRuleTemplates({ tenantId: 'tenant-1' })).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'controlled_area_entry_outside_window',
          label: 'Entry into controlled area outside allowed window',
        }),
        expect.objectContaining({
          id: 'selected_camera_identity_required',
          label: 'Identity required at selected camera',
        }),
      ]),
    );
  });

  it('gets a single exception only when the camera is in object scope', async () => {
    const eventModel = modelMock();
    eventModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve({
            id: 'evt-1',
            tenantId: 'tenant-1',
            siteId: 'site-1',
            cameraId: 'cam-allowed',
          }),
      }),
    });
    const { service } = makeOperationsService({ eventModel });

    await expect(
      service.getException({
        tenantId: 'tenant-1',
        exceptionId: 'evt-1',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).resolves.toMatchObject({ id: 'evt-1' });

    expect(eventModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      id: 'evt-1',
      cameraId: { $in: ['cam-allowed'] },
    });
  });

  it('treats empty allowed camera scope as deny-all', async () => {
    const eventModel = modelMock();
    const capabilityModel = modelMock();
    const { service } = makeOperationsService({ eventModel, capabilityModel });

    await service.listEvents({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      allowedCameraIds: [],
    });
    await service.getException({
      tenantId: 'tenant-1',
      exceptionId: 'evt-1',
      allowedCameraIds: [],
    });
    await service.listCameraCapabilities({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      allowedCameraIds: [],
    });

    expect(eventModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      cameraId: { $in: [] },
    });
    expect(eventModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      id: 'evt-1',
      cameraId: { $in: [] },
    });
    expect(capabilityModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      cameraId: { $in: [] },
    });
  });

  it('keeps camera capability writes scoped to the requested allowed camera', async () => {
    const capabilityModel = modelMock();
    capabilityModel.findOneAndUpdate.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve({ id: 'cap-1', cameraId: 'cam-allowed' }),
      }),
    });
    const { service } = makeOperationsService({ capabilityModel });

    await expect(
      service.updateCameraCapability({
        tenantId: 'tenant-1',
        cameraId: 'cam-allowed',
        body: { notes: 'Checked by supervisor' },
        actorId: 'user-1',
        actorRole: 'supervisor',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).resolves.toMatchObject({ cameraId: 'cam-allowed' });

    expect(capabilityModel.findOneAndUpdate.mock.calls[0][0]).toEqual({
      tenantId: 'tenant-1',
      cameraId: 'cam-allowed',
    });
  });

  it('rejects camera capability writes outside scoped camera access', async () => {
    const capabilityModel = modelMock();
    const { service } = makeOperationsService({ capabilityModel });

    await expect(
      service.updateCameraCapability({
        tenantId: 'tenant-1',
        cameraId: 'cam-denied',
        body: { notes: 'Should not write' },
        actorId: 'user-1',
        actorRole: 'supervisor',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).rejects.toThrow('Operations scope does not allow this camera.');

    expect(capabilityModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('allows scoped rule creation for current operations areas with allowed camera ids', async () => {
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve([{ id: 'area-current', cameraIds: ['cam-allowed'] }]),
      }),
    });
    const mappingModel = modelMock();
    mappingModel.find.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve([]),
      }),
    });
    const ruleModel = modelMock();
    ruleModel.create.mockResolvedValue({ id: 'rule-1', areaId: 'area-current' });
    const { service } = makeOperationsService({ areaModel, mappingModel, ruleModel });

    await expect(
      service.createRuleInstance({
        tenantId: 'tenant-1',
        body: {
          siteId: 'site-1',
          areaId: 'area-current',
          rulePackId: 'occupancy_above_limit',
          enabled: true,
        },
        actorId: 'user-1',
        actorRole: 'supervisor',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).resolves.toMatchObject({ id: 'rule-1', areaId: 'area-current' });

    expect(areaModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      siteId: 'site-1',
      id: 'area-current',
      cameraIds: { $in: ['cam-allowed'] },
    });
    expect(ruleModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        areaId: 'area-current',
        rulePackId: 'occupancy_above_limit',
        enabled: true,
      }),
    );
  });

  it('creates an operations report preview with no fake financial amount', async () => {
    const eventModel = modelMock();
    eventModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'evt-1',
                  tenantId: 'tenant-1',
                  siteId: 'site-1',
                  status: 'open',
                  ruleId: 'rule-1',
                  financialBasisStatus: 'not_configured',
                  evidenceHealth: { status: 'strong' },
                },
              ]),
          }),
        }),
      }),
    });
    const reportModel = modelMock();
    const { service } = makeOperationsService({ eventModel, reportModel });

    await service.createReport({
      tenantId: 'tenant-1',
      body: {
        siteId: 'site-1',
        from: '2026-05-01T00:00:00.000Z',
        to: '2026-05-08T00:00:00.000Z',
        areaIds: [],
        sections: ['exceptions', 'billing_pending'],
      },
      actorId: 'user-1',
      actorRole: 'owner',
    });

    expect(reportModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        module: 'operations_ledger',
        preview: expect.objectContaining({
          totalExceptions: 1,
          openExceptions: 1,
          billingPending: 1,
          amountStatus: 'not_configured',
        }),
      }),
    );
  });

  it('limits report preview counts to requested areas', async () => {
    const eventModel = modelMock();
    eventModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'evt-1',
                  tenantId: 'tenant-1',
                  siteId: 'site-1',
                  areaId: 'area-1',
                  status: 'open',
                  ruleId: 'rule-1',
                  financialBasisStatus: 'not_configured',
                  evidenceHealth: { status: 'strong' },
                },
                {
                  id: 'evt-2',
                  tenantId: 'tenant-1',
                  siteId: 'site-1',
                  areaId: 'area-2',
                  status: 'resolved',
                  ruleId: 'rule-2',
                  financialBasisStatus: 'rate_configured',
                  evidenceHealth: { status: 'weak' },
                },
              ]),
          }),
        }),
      }),
    });
    const reportModel = modelMock();
    const { service } = makeOperationsService({ eventModel, reportModel });

    await service.createReport({
      tenantId: 'tenant-1',
      body: {
        siteId: 'site-1',
        from: '2026-05-01T00:00:00.000Z',
        to: '2026-05-08T00:00:00.000Z',
        areaIds: ['area-1'],
        sections: ['exceptions', 'billing_pending'],
      },
      actorId: 'user-1',
      actorRole: 'owner',
    });

    expect(reportModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        areaIds: ['area-1'],
        preview: expect.objectContaining({
          totalExceptions: 1,
          openExceptions: 1,
          resolvedExceptions: 0,
          weakEvidence: 0,
          billingPending: 1,
        }),
      }),
    );
  });

  it('rejects report creation for scoped users when requested areas are outside scope', async () => {
    const reportModel = modelMock();
    const mappingModel = modelMock();
    mappingModel.find.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve([{ areaId: 'area-allowed' }]),
      }),
    });
    const { service } = makeOperationsService({ mappingModel, reportModel });

    await expect(
      service.createReport({
        tenantId: 'tenant-1',
        body: {
          siteId: 'site-1',
          from: '2026-05-01T00:00:00.000Z',
          to: '2026-05-08T00:00:00.000Z',
          areaIds: ['area-denied'],
          sections: ['exceptions'],
        },
        actorId: 'user-1',
        actorRole: 'owner',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).rejects.toThrow('Operations scope does not allow this area.');

    expect(reportModel.create).not.toHaveBeenCalled();
  });

  it('rejects context updates that add disallowed scoped areas', async () => {
    const contextModel = modelMock();
    contextModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve({
            id: 'ctx-1',
            tenantId: 'tenant-1',
            siteId: 'site-1',
            areaIds: ['area-allowed'],
          }),
      }),
    });
    const mappingModel = modelMock();
    mappingModel.find.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve([{ areaId: 'area-allowed' }]),
      }),
    });
    const { service } = makeOperationsService({ contextModel, mappingModel });

    await expect(
      service.updateContext({
        tenantId: 'tenant-1',
        contextId: 'ctx-1',
        body: {
          siteId: 'site-1',
          areaIds: ['area-allowed', 'area-denied'],
          startsAt: '2026-05-01T00:00:00.000Z',
          endsAt: '2026-05-01T01:00:00.000Z',
        },
        actorId: 'user-1',
        actorRole: 'supervisor',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).rejects.toThrow('Operations scope does not allow this area.');

    expect(contextModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects scoped report reads when the report includes cameras outside scope', async () => {
    const reportModel = modelMock();
    reportModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve({
            id: 'report-1',
            tenantId: 'tenant-1',
            scopedCameraIds: ['cam-allowed', 'cam-denied'],
          }),
      }),
    });
    const { service } = makeOperationsService({ reportModel });

    await expect(
      service.getReport({
        tenantId: 'tenant-1',
        reportId: 'report-1',
        allowedCameraIds: ['cam-allowed'],
      }),
    ).rejects.toThrow('Operations scope does not allow this report.');
  });

  it('dead-letters AI analytics events without full calibration correlation', async () => {
    const deadLetterModel = modelMock();
    const observationModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({
      deadLetterModel,
      observationModel,
      eventModel,
    });
    (service as unknown as { logger: { warn: jest.Mock } }).logger = {
      warn: jest.fn(),
    };

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
        eventId: 'ai-missing-calibration',
        type: 'footfall',
        countIn: 1,
        countOut: 0,
        snapshotUrl: 'https://example.test/snapshots/cash-entry.jpg',
        recordingUrl: 'https://example.test/recordings/cash-entry.mp4',
        ts: Date.parse('2026-05-08T17:13:00.000Z'),
      },
    ]);

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          payload: expect.objectContaining({ eventId: 'ai-missing-calibration' }),
          deadLetterReason: expect.stringContaining('missing calibrationVersion'),
        }),
      }),
      expect.anything(),
    );
    expect(observationModel.updateOne).not.toHaveBeenCalled();
    expect(eventModel.bulkWrite).not.toHaveBeenCalled();
    const warnings = (service as unknown as { logger: { warn: jest.Mock } }).logger.warn.mock.calls
      .flat()
      .join('\n');
    expect(warnings).toContain('operations_ledger_dead_letters_total');
    expect(warnings).toContain('"source":"analytics_ingest"');
    expect(warnings).not.toContain('tenant-1');
    expect(warnings).not.toContain('ai-missing-calibration');
  });

  it('dead-letters stale AI analytics events that do not match area drawing refs', async () => {
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-cash-entry',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              areaId: 'cash-office',
              rulePackId: 'petrol_pump_cash_office',
              enabled: true,
              deployabilityStatus: 'ready',
              financialBasisStatus: 'not_configured',
              parameters: { lineId: 'cash_office_entry_line' },
            },
          ]),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'cash-office',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C03'],
              drawingRefs: [
                {
                  registryId: 'reg-c03',
                  calibrationVersion: 7,
                  lineIds: ['cash_office_entry_line'],
                  polygonIds: [],
                },
              ],
            },
          ]),
      }),
    });
    const deadLetterModel = modelMock();
    const observationModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({
      areaModel,
      ruleModel,
      deadLetterModel,
      observationModel,
      eventModel,
    });

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 6,
        topologyCursor: 'cursor-6',
        lineId: 'cash_office_entry_line',
        eventId: 'ai-stale-calibration',
        type: 'footfall',
        countIn: 1,
        countOut: 0,
        snapshotUrl: 'https://example.test/snapshots/cash-entry.jpg',
        recordingUrl: 'https://example.test/recordings/cash-entry.mp4',
        ts: Date.parse('2026-05-08T17:13:00.000Z'),
      },
    ]);

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          payload: expect.objectContaining({ eventId: 'ai-stale-calibration' }),
          deadLetterReason: expect.stringContaining('does not match an enabled operations area'),
        }),
      }),
      expect.anything(),
    );
    expect(observationModel.updateOne).not.toHaveBeenCalled();
    expect(eventModel.bulkWrite).not.toHaveBeenCalled();
  });

  it('redacts sensitive values before storing rejected AI analytics events', async () => {
    const deadLetterModel = modelMock();
    const observationModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({
      deadLetterModel,
      observationModel,
      eventModel,
    });

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        topologyCursor: 'cursor-7',
        calibrationVersion: 7,
        lineId: 'missing_line',
        eventId: 'ai-sensitive-dead-letter',
        snapshotUrl: 'https://signed.example.test/snapshot?token=secret',
        credentials: {
          apiKey: 'secret-key',
          password: 'secret-password',
        },
        type: 'footfall',
        countIn: 1,
        countOut: 0,
        ts: Date.parse('2026-05-08T17:13:00.000Z'),
      },
    ]);

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          payload: expect.objectContaining({
            eventId: 'ai-sensitive-dead-letter',
            snapshotUrl: '[redacted]',
            credentials: '[redacted]',
          }),
        }),
      }),
      { upsert: true },
    );
    expect(observationModel.updateOne).not.toHaveBeenCalled();
    expect(eventModel.bulkWrite).not.toHaveBeenCalled();
  });

  it('derives a ledger event from a calibrated cash-office line crossing', async () => {
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-cash-entry',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              areaId: 'cash-office',
              rulePackId: 'petrol_pump_cash_office',
              enabled: true,
              deployabilityStatus: 'ready',
              financialBasisStatus: 'not_configured',
              parameters: {
                lineId: 'cash_office_entry_line',
                allowedStartLocal: '19:00',
                allowedEndLocal: '19:20',
                timezone: 'Asia/Calcutta',
              },
            },
          ]),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'cash-office',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C03'],
              drawingRefs: [
                {
                  registryId: 'reg-c03',
                  calibrationVersion: 7,
                  lineIds: ['cash_office_entry_line'],
                  polygonIds: [],
                },
              ],
            },
          ]),
      }),
    });
    const eventModel = modelMock();
    const observationModel = modelMock();
    const { service } = makeOperationsService({
      areaModel,
      ruleModel,
      eventModel,
      observationModel,
    });

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 7,
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
        eventId: 'ai-1',
        type: 'footfall',
        countIn: 1,
        countOut: 0,
        snapshotUrl: 'https://example.test/snapshots/cash-entry.jpg',
        recordingUrl: 'https://example.test/recordings/cash-entry.mp4',
        ts: Date.parse('2026-05-08T17:13:00.000Z'),
      },
    ]);

    expect(observationModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        idempotencyKey: expect.stringContaining(':observation:cash_office_entry_line'),
      }),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          siteId: 'fuel-1',
          cameraId: 'C03',
          lineId: 'cash_office_entry_line',
          topologyCursor: 'cursor-7',
        }),
      }),
      { upsert: true },
    );
    expect(eventModel.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: expect.objectContaining({
            update: {
              $setOnInsert: expect.objectContaining({
                tenantId: 'tenant-1',
                areaId: 'cash-office',
                ruleId: 'rule-cash-entry',
                lineId: 'cash_office_entry_line',
                topologyCursor: 'cursor-7',
                status: 'open',
              }),
            },
            upsert: true,
          }),
        },
      ],
      { ordered: false },
    );
  });

  it('marks weak after-hours restricted-zone evidence as needing review', async () => {
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-loading-bay-after-hours',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              areaId: 'loading-bay',
              rulePackId: 'restricted_area_presence',
              enabled: true,
              deployabilityStatus: 'ready',
              financialBasisStatus: 'not_configured',
              parameters: {
                areaLabel: 'Loading Bay',
                polygonId: 'loading_bay_restricted_zone',
                activeStartLocal: '20:00',
                activeEndLocal: '06:00',
                timezone: 'Asia/Calcutta',
              },
            },
          ]),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'loading-bay',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C07'],
              drawingRefs: [
                {
                  registryId: 'reg-c07',
                  calibrationVersion: 3,
                  lineIds: [],
                  polygonIds: ['loading_bay_restricted_zone'],
                },
              ],
            },
          ]),
      }),
    });
    const eventModel = modelMock();
    const observationModel = modelMock();
    const { service } = makeOperationsService({
      areaModel,
      ruleModel,
      eventModel,
      observationModel,
    });

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C07',
        registryId: 'reg-c07',
        calibrationVersion: 3,
        topologyCursor: 'cursor-3',
        polygonId: 'loading_bay_restricted_zone',
        eventId: 'restricted-after-hours-weak',
        type: 'restricted_zone',
        occupancy: 1,
        ts: Date.parse('2026-05-08T18:00:00.000Z'),
      },
    ]);

    expect(eventModel.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: expect.objectContaining({
            update: {
              $setOnInsert: expect.objectContaining({
                tenantId: 'tenant-1',
                areaId: 'loading-bay',
                ruleId: 'rule-loading-bay-after-hours',
                polygonId: 'loading_bay_restricted_zone',
                status: 'reviewing',
                measurement: expect.objectContaining({ occupancy: 1 }),
                evidenceHealth: expect.objectContaining({
                  status: 'weak',
                }),
                review: expect.objectContaining({
                  evidenceNeedsReview: true,
                  note: 'Evidence needs review before this exception is acted on.',
                }),
              }),
            },
            upsert: true,
          }),
        },
      ],
      { ordered: false },
    );
  });

  it('uses source stream metadata for idempotent replay-safe writes', async () => {
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-cash-entry',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              areaId: 'cash-office',
              rulePackId: 'petrol_pump_cash_office',
              enabled: true,
              deployabilityStatus: 'ready',
              financialBasisStatus: 'not_configured',
              parameters: { lineId: 'cash_office_entry_line' },
            },
          ]),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'cash-office',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C03'],
              drawingRefs: [
                {
                  registryId: 'reg-c03',
                  calibrationVersion: 7,
                  lineIds: ['cash_office_entry_line'],
                  polygonIds: [],
                },
              ],
            },
          ]),
      }),
    });
    const ingestionCheckpointModel = modelMock();
    ingestionCheckpointModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve(null),
      }),
    });
    const eventModel = modelMock();
    const observationModel = modelMock();
    const { service } = makeOperationsService({
      areaModel,
      ruleModel,
      eventModel,
      observationModel,
      ingestionCheckpointModel,
    });

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 7,
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
        eventId: 'ai-1',
        type: 'footfall',
        countIn: 1,
        countOut: 0,
        ts: Date.parse('2026-05-08T17:13:00.000Z'),
        sourceStreamName: 'analytics:footfall',
        sourceMessageId: '1710000000000-0',
      },
    ]);

    expect(observationModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: expect.stringContaining(
          'analytics:footfall:1710000000000-0:ai-1:observation',
        ),
      }),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          sourceStreamName: 'analytics:footfall',
          sourceMessageId: '1710000000000-0',
          topologyCursor: 'cursor-7',
        }),
      }),
      { upsert: true },
    );
    expect(eventModel.bulkWrite).toHaveBeenCalledWith(
      expect.arrayContaining([
        {
          updateOne: expect.objectContaining({
            filter: expect.objectContaining({
              idempotencyKey: expect.stringContaining(
                'analytics:footfall:1710000000000-0:ai-1:event',
              ),
            }),
            upsert: true,
          }),
        },
      ]),
      { ordered: false },
    );
    expect(ingestionCheckpointModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        sourceStreamName: 'analytics:footfall',
        sourceMessageId: '1710000000000-0',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          idempotencyKey: 'ops-ledger:tenant-1:checkpoint:analytics:footfall:1710000000000-0',
        }),
      }),
      { upsert: true },
    );
  });

  it('normalizes duplicate versioned queue envelopes into one tenant-scoped ledger write', async () => {
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-cash-entry',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              areaId: 'cash-office',
              rulePackId: 'petrol_pump_cash_office',
              enabled: true,
              deployabilityStatus: 'ready',
              financialBasisStatus: 'not_configured',
              parameters: { lineId: 'cash_office_entry_line' },
            },
          ]),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'cash-office',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C03'],
              drawingRefs: [
                {
                  registryId: 'reg-c03',
                  calibrationVersion: 7,
                  lineIds: ['cash_office_entry_line'],
                  polygonIds: [],
                },
              ],
            },
          ]),
      }),
    });
    const ingestionCheckpointModel = modelMock();
    ingestionCheckpointModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve(null),
      }),
    });
    const eventModel = modelMock();
    const observationModel = modelMock();
    const { service } = makeOperationsService({
      areaModel,
      ruleModel,
      eventModel,
      observationModel,
      ingestionCheckpointModel,
    });
    const envelope = {
      eventId: 'queue-envelope-1',
      eventType: 'analytics.queue_threshold_breached.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'analytics-service',
      occurredAt: '2026-05-08T17:13:00.000Z',
      receivedAt: '2026-05-08T17:13:01.000Z',
      dedupeKey: 'analytics:queue:1710000000000-0',
      sourceEventId: 'ai-queue-1',
      sourceStreamName: 'analytics:queue',
      sourceMessageId: '1710000000000-0',
      action: 'threshold_breached',
      correlation: {
        correlationId: 'corr-queue-1',
        causationId: 'criteria-eval-1',
        requestId: 'req-queue-1',
      },
      actor: {
        type: 'service',
        id: 'ai-rule-worker',
        role: 'analytics-publisher',
      },
      provenance: {
        siteId: 'fuel-1',
        areaId: 'cash-office',
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 7,
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
        ruleId: 'rule-cash-entry',
        policyRef: 'operations-rule:rule-cash-entry',
        scheduleRef: 'cash-office-hours:v1',
      },
      measurement: {
        count: 1,
        countIn: 1,
        countOut: 0,
      },
      evidence: {
        refs: {
          snapshotObjectId: 'snap-queue-1',
          recordingId: 'rec-queue-1',
        },
        lineage: ['ai-rule-worker', 'analytics-service'],
      },
      payload: {
        type: 'queue_data',
      },
    };

    expect(() => JSON.parse(JSON.stringify(envelope))).not.toThrow();

    await service.evaluateAnalyticsEvents([envelope, { ...envelope }]);

    expect(observationModel.updateOne).toHaveBeenCalledTimes(1);
    expect(observationModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        idempotencyKey: expect.stringContaining(
          'analytics:queue:1710000000000-0:queue-envelope-1:observation',
        ),
      }),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          siteId: 'fuel-1',
          cameraId: 'C03',
          registryId: 'reg-c03',
          lineId: 'cash_office_entry_line',
          sourceEventId: 'queue-envelope-1',
          sourceStreamName: 'analytics:queue',
          sourceMessageId: '1710000000000-0',
          evidenceRefs: {
            snapshotObjectId: 'snap-queue-1',
            recordingId: 'rec-queue-1',
          },
        }),
      }),
      { upsert: true },
    );
    expect(eventModel.bulkWrite).toHaveBeenCalledTimes(1);
    const bulkWriteOps = eventModel.bulkWrite.mock.calls[0][0];
    expect(bulkWriteOps).toHaveLength(1);
    expect(bulkWriteOps[0]).toEqual({
      updateOne: expect.objectContaining({
        filter: expect.objectContaining({
          tenantId: 'tenant-1',
          idempotencyKey: expect.stringContaining(
            'analytics:queue:1710000000000-0:queue-envelope-1:event',
          ),
        }),
        update: {
          $setOnInsert: expect.objectContaining({
            tenantId: 'tenant-1',
            sourceEventIds: ['queue-envelope-1'],
            sourceStreamName: 'analytics:queue',
            sourceMessageId: '1710000000000-0',
            evidenceRefs: {
              snapshotObjectId: 'snap-queue-1',
              recordingId: 'rec-queue-1',
            },
          }),
        },
        upsert: true,
      }),
    });
    expect(ingestionCheckpointModel.updateOne).toHaveBeenCalledTimes(1);
    expect(ingestionCheckpointModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        sourceStreamName: 'analytics:queue',
        sourceMessageId: '1710000000000-0',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          idempotencyKey: 'ops-ledger:tenant-1:checkpoint:analytics:queue:1710000000000-0',
        }),
      }),
      { upsert: true },
    );
  });

  it('does not create observations or ledger events when the module is disabled', async () => {
    const settingsModel = modelMock();
    settingsModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve({
            tenantId: 'tenant-1',
            enabled: false,
            enabledSiteIds: [],
            rulePacks: [],
            identityEnabled: false,
            reportsEnabled: false,
          }),
      }),
    });
    const observationModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({ settingsModel, observationModel, eventModel });

    await service.evaluateAnalyticsEvents([
      {
        tenantId: 'tenant-1',
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 7,
        lineId: 'cash_office_entry_line',
        eventId: 'ai-1',
        type: 'footfall',
        countIn: 1,
        countOut: 0,
        ts: Date.parse('2026-05-08T17:13:00.000Z'),
      },
    ]);

    expect(observationModel.updateOne).not.toHaveBeenCalled();
    expect(eventModel.bulkWrite).not.toHaveBeenCalled();
  });

  it('publishes duplicate queue breach envelopes into one tenant-scoped durable outbox row', async () => {
    const outboxModel = modelMock();
    const { service } = makeOperationsService({ outboxModel });
    const envelope = {
      eventId: 'queue-breach-1',
      eventType: 'analytics.queue_threshold_breached.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'analytics-service',
      occurredAt: '2026-05-08T17:13:00.000Z',
      dedupeKey: 'analytics:queue:1710000000000-0',
      sourceEventId: 'ai-queue-1',
      sourceStreamName: 'analytics:queue',
      sourceMessageId: '1710000000000-0',
      provenance: {
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 7,
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
      },
      measurement: { count: 1, countIn: 1, countOut: 0 },
      evidence: {
        refs: { snapshotObjectId: 'snap-queue-1' },
      },
      payload: { type: 'queue_data' },
    };

    await service.publishAnalyticsEvents('tenant-1', [envelope, { ...envelope }], { replayNow: false });

    expect(outboxModel.updateOne).toHaveBeenCalledTimes(1);
    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        idempotencyKey: 'analytics:queue:1710000000000-0',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          eventId: 'queue-breach-1',
          eventType: 'analytics.queue_threshold_breached.v1',
          sourceService: 'analytics-service',
          status: 'pending',
          envelope: expect.objectContaining({
            tenantId: 'tenant-1',
            eventType: 'analytics.queue_threshold_breached.v1',
          }),
        }),
      }),
      { upsert: true },
    );
  });

  it('dead-letters malformed durable outbox envelopes with redacted payloads', async () => {
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-malformed',
                  tenantId: 'tenant-1',
                  idempotencyKey: 'malformed-key',
                  status: 'pending',
                  envelope: {
                    eventId: 'malformed-event',
                    eventType: 'analytics.queue_threshold_breached.v1',
                    schemaVersion: 1,
                    sourceService: 'analytics-service',
                    bearerToken: 'secret-token',
                    payload: {
                      signedSnapshotUrl: 'https://signed.example.test/snapshot?token=secret',
                    },
                  },
                },
              ]),
          }),
        }),
      }),
    });
    const deadLetterModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({ outboxModel, deadLetterModel, eventModel });

    await expect(service.replayOperationsLedgerOutbox({ tenantId: 'tenant-1' })).resolves.toEqual({
      processed: 0,
      deadLettered: 1,
      failed: 0,
    });

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          sourceStreamName: 'operations-ledger-outbox',
          sourceMessageId: 'malformed-key',
          deadLetterReason: expect.stringContaining('malformed'),
          payload: expect.objectContaining({
            eventId: 'malformed-event',
            bearerToken: '[redacted]',
            payload: expect.objectContaining({
              signedSnapshotUrl: '[redacted]',
            }),
          }),
        }),
      }),
      { upsert: true },
    );
    expect(eventModel.bulkWrite).not.toHaveBeenCalled();
    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'outbox-malformed' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'dead_lettered' }),
      }),
    );
  });

  it('replays pending outbox rows into ledger events and checkpoints', async () => {
    const envelope = {
      eventId: 'queue-breach-replay-1',
      eventType: 'analytics.queue_threshold_breached.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'analytics-service',
      occurredAt: '2026-05-08T17:13:00.000Z',
      dedupeKey: 'analytics:queue:1710000000000-1',
      sourceEventId: 'ai-queue-replay-1',
      sourceStreamName: 'analytics:queue',
      sourceMessageId: '1710000000000-1',
      provenance: {
        siteId: 'fuel-1',
        areaId: null,
        ruleId: null,
        cameraId: 'C03',
        registryId: 'reg-c03',
        calibrationVersion: 7,
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
        polygonId: null,
      },
      measurement: { count: 1, countIn: 1, countOut: 0, occupancy: null },
      evidence: { refs: {} },
      payload: { type: 'queue_data' },
    };
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-1',
                  tenantId: 'tenant-1',
                  idempotencyKey: 'analytics:queue:1710000000000-1',
                  status: 'pending',
                  envelope,
                },
              ]),
          }),
        }),
      }),
    });
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-cash-entry',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              areaId: 'cash-office',
              rulePackId: 'petrol_pump_cash_office',
              enabled: true,
              deployabilityStatus: 'ready',
              financialBasisStatus: 'not_configured',
              parameters: { lineId: 'cash_office_entry_line' },
            },
          ]),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'cash-office',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C03'],
              drawingRefs: [
                {
                  registryId: 'reg-c03',
                  calibrationVersion: 7,
                  lineIds: ['cash_office_entry_line'],
                  polygonIds: [],
                },
              ],
            },
          ]),
      }),
    });
    const ingestionCheckpointModel = modelMock();
    ingestionCheckpointModel.findOne.mockReturnValue({
      lean: () => ({
        exec: () => Promise.resolve(null),
      }),
    });
    const eventModel = modelMock();
    const observationModel = modelMock();
    const { service } = makeOperationsService({
      outboxModel,
      areaModel,
      ruleModel,
      eventModel,
      observationModel,
      ingestionCheckpointModel,
    });

    await expect(service.replayOperationsLedgerOutbox({ tenantId: 'tenant-1' })).resolves.toEqual({
      processed: 1,
      deadLettered: 0,
      failed: 0,
    });

    expect(outboxModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      status: { $in: ['pending', 'failed'] },
      availableAt: { $lte: expect.any(Date) },
    });
    expect(eventModel.bulkWrite).toHaveBeenCalledTimes(1);
    expect(ingestionCheckpointModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        sourceStreamName: 'analytics:queue',
        sourceMessageId: '1710000000000-1',
      },
      expect.any(Object),
      { upsert: true },
    );
    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'outbox-1' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'processed' }),
      }),
    );
  });

  it('dead-letters replayed outbox rows with missing calibration metadata', async () => {
    const envelope = {
      eventId: 'queue-missing-calibration',
      eventType: 'analytics.queue_threshold_breached.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'analytics-service',
      occurredAt: '2026-05-08T17:13:00.000Z',
      dedupeKey: 'analytics:queue:missing-calibration',
      sourceStreamName: 'analytics:queue',
      sourceMessageId: 'missing-calibration',
      provenance: {
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        topologyCursor: 'cursor-7',
        lineId: 'cash_office_entry_line',
      },
      measurement: { count: 1 },
      evidence: { refs: { snapshotObjectId: 'snap-1' } },
      payload: { type: 'queue_data' },
    };
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-missing-calibration',
                  tenantId: 'tenant-1',
                  idempotencyKey: 'analytics:queue:missing-calibration',
                  status: 'pending',
                  envelope,
                },
              ]),
          }),
        }),
      }),
    });
    const deadLetterModel = modelMock();
    const observationModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({
      outboxModel,
      deadLetterModel,
      observationModel,
      eventModel,
    });

    await expect(service.replayOperationsLedgerOutbox({ tenantId: 'tenant-1' })).resolves.toEqual({
      processed: 0,
      deadLettered: 1,
      failed: 0,
    });

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          deadLetterReason: expect.stringContaining('missing calibrationVersion'),
        }),
      }),
      { upsert: true },
    );
    expect(eventModel.bulkWrite).not.toHaveBeenCalled();
    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'outbox-missing-calibration' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'dead_lettered' }),
      }),
    );
  });

  it('dead-letters replayed outbox rows with stale calibration metadata', async () => {
    const envelope = {
      eventId: 'restricted-stale-calibration',
      eventType: 'analytics.restricted_zone_presence.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'analytics-service',
      occurredAt: '2026-05-08T18:00:00.000Z',
      dedupeKey: 'analytics:restricted:stale',
      sourceStreamName: 'analytics:restricted',
      sourceMessageId: 'stale-calibration',
      provenance: {
        siteId: 'fuel-1',
        cameraId: 'C07',
        registryId: 'reg-c07',
        calibrationVersion: 2,
        topologyCursor: 'cursor-2',
        polygonId: 'loading_bay_restricted_zone',
      },
      measurement: { occupancy: 1 },
      evidence: { refs: {} },
      payload: { type: 'restricted_zone' },
    };
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-stale-calibration',
                  tenantId: 'tenant-1',
                  idempotencyKey: 'analytics:restricted:stale',
                  status: 'pending',
                  envelope,
                },
              ]),
          }),
        }),
      }),
    });
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'loading-bay',
              tenantId: 'tenant-1',
              siteId: 'fuel-1',
              cameraIds: ['C07'],
              drawingRefs: [
                {
                  registryId: 'reg-c07',
                  calibrationVersion: 3,
                  lineIds: [],
                  polygonIds: ['loading_bay_restricted_zone'],
                },
              ],
            },
          ]),
      }),
    });
    const deadLetterModel = modelMock();
    const observationModel = modelMock();
    const eventModel = modelMock();
    const { service } = makeOperationsService({
      outboxModel,
      areaModel,
      deadLetterModel,
      observationModel,
      eventModel,
    });

    await service.replayOperationsLedgerOutbox({ tenantId: 'tenant-1' });

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          tenantId: 'tenant-1',
          payload: expect.objectContaining({ eventId: 'restricted-stale-calibration' }),
          deadLetterReason: expect.stringContaining('does not match an enabled operations area'),
        }),
      }),
      { upsert: true },
    );
    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'outbox-stale-calibration' },
      expect.objectContaining({
        $set: expect.objectContaining({ status: 'dead_lettered' }),
      }),
    );
  });

  it('redacts sensitive payload fields when replay dead-letters an outbox event', async () => {
    const envelope = {
      eventId: 'queue-sensitive-dead-letter',
      eventType: 'analytics.queue_threshold_breached.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'analytics-service',
      occurredAt: '2026-05-08T17:13:00.000Z',
      dedupeKey: 'analytics:queue:sensitive',
      sourceStreamName: 'analytics:queue',
      sourceMessageId: 'sensitive',
      provenance: {
        siteId: 'fuel-1',
        cameraId: 'C03',
        registryId: 'reg-c03',
        topologyCursor: 'cursor-7',
        lineId: 'missing_line',
      },
      measurement: { count: 1 },
      evidence: { refs: {} },
      payload: {
        type: 'queue_data',
        snapshotUrl: 'https://signed.example.test/snapshot?token=secret',
        credentials: { apiKey: 'secret-key' },
      },
    };
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-sensitive',
                  tenantId: 'tenant-1',
                  idempotencyKey: 'analytics:queue:sensitive',
                  status: 'pending',
                  envelope,
                },
              ]),
          }),
        }),
      }),
    });
    const deadLetterModel = modelMock();
    const { service } = makeOperationsService({ outboxModel, deadLetterModel });

    await service.replayOperationsLedgerOutbox({ tenantId: 'tenant-1' });

    expect(deadLetterModel.updateOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          payload: expect.objectContaining({
            eventId: 'queue-sensitive-dead-letter',
            snapshotUrl: '[redacted]',
            credentials: '[redacted]',
          }),
        }),
      }),
      { upsert: true },
    );
  });

  it('keeps outbox replay tenant scoped', async () => {
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({ exec: () => Promise.resolve([]) }),
        }),
      }),
    });
    const { service } = makeOperationsService({ outboxModel });

    await service.replayOperationsLedgerOutbox({ tenantId: 'tenant-a', limit: 25 });

    expect(outboxModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      status: { $in: ['pending', 'failed'] },
      availableAt: { $lte: expect.any(Date) },
    });
  });

  it('replays LPR decision outbox events into a human decision trail', async () => {
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-lpr-decision',
                  tenantId: 'tenant-a',
                  idempotencyKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-1',
                  status: 'pending',
                  envelope: {
                    eventId: 'lpr-decision-1',
                    eventType: 'operations.ledger.decision_recorded.v1',
                    schemaVersion: 1,
                    tenantId: 'tenant-a',
                    sourceService: 'analytics-service',
                    occurredAt: '2026-04-13T10:30:10.000Z',
                    dedupeKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-1',
                    sourceEventId: 'visit-1',
                    action: 'decision_recorded',
                    actor: {
                      type: 'user',
                      id: 'operator-1',
                      displayName: 'operator@example.test',
                    },
                    provenance: {
                      siteId: 'site-1',
                      areaId: 'gate-zone',
                      cameraId: 'gate-cam-01',
                    },
                    evidence: {
                      refs: { snapshotObjectId: 'snap-lpr-1' },
                    },
                    payload: {
                      kind: 'lpr_visit_decision',
                      visitId: 'visit-1',
                      actionId: 'decision-1',
                      decision: 'denied_entry',
                      decisionLabel: 'Denied entry',
                      reason: 'Guard denied entry at gate',
                      plateText: 'MH12AB7777',
                      cameraName: 'Gate Camera 01',
                      zoneName: 'Gate Zone',
                    },
                  },
                },
              ]),
          }),
        }),
      }),
    });
    const eventModel = modelMock();
    const auditModel = modelMock();
    const { service } = makeOperationsService({ outboxModel, eventModel, auditModel });

    await service.replayOperationsLedgerOutbox({ tenantId: 'tenant-a' });

    expect(eventModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        idempotencyKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-1',
      },
      {
        $setOnInsert: expect.objectContaining({
          sourceEventType: 'operations.ledger.decision_recorded.v1',
          review: expect.objectContaining({
            decision: 'denied_entry',
            plateText: 'MH12AB7777',
            visitId: 'visit-1',
            actorId: 'operator-1',
          }),
        }),
      },
      { upsert: true },
    );
    expect(auditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        action: 'lpr.visit_decision',
        actorId: 'operator-1',
        note: 'Guard denied entry at gate',
      }),
    );
  });

  it('replays LPR visit decision event aliases into the same human decision trail', async () => {
    const outboxModel = modelMock();
    outboxModel.find.mockReturnValue({
      sort: () => ({
        limit: () => ({
          lean: () => ({
            exec: () =>
              Promise.resolve([
                {
                  id: 'outbox-lpr-visit-decision',
                  tenantId: 'tenant-a',
                  idempotencyKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-2',
                  status: 'pending',
                  envelope: {
                    eventId: 'lpr-visit-decision-2',
                    eventType: 'lpr.visit_decision_recorded.v1',
                    schemaVersion: 1,
                    tenantId: 'tenant-a',
                    sourceService: 'lpr-service',
                    occurredAt: '2026-04-13T10:35:10.000Z',
                    dedupeKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-2',
                    sourceEventId: 'visit-2',
                    action: 'decision_recorded',
                    actor: {
                      type: 'user',
                      id: 'operator-2',
                      displayName: 'operator2@example.test',
                    },
                    provenance: {
                      siteId: 'site-1',
                      areaId: 'gate-zone',
                      cameraId: 'gate-cam-01',
                    },
                    evidence: {
                      refs: { snapshotObjectId: 'snap-lpr-2' },
                    },
                    payload: {
                      kind: 'lpr_visit_decision',
                      visitId: 'visit-2',
                      actionId: 'decision-2',
                      decision: 'authorized_once',
                      decisionLabel: 'Authorized once',
                      reason: 'Guard allowed a one-time visit',
                      plateText: 'MH12AB7788',
                    },
                  },
                },
              ]),
          }),
        }),
      }),
    });
    const eventModel = modelMock();
    const auditModel = modelMock();
    const { service } = makeOperationsService({ outboxModel, eventModel, auditModel });

    await expect(service.replayOperationsLedgerOutbox({ tenantId: 'tenant-a' })).resolves.toEqual({
      processed: 1,
      deadLettered: 0,
      failed: 0,
    });

    expect(eventModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        idempotencyKey: 'ops-ledger:tenant-a:lpr-visit-decision:decision-2',
      },
      {
        $setOnInsert: expect.objectContaining({
          sourceEventType: 'lpr.visit_decision_recorded.v1',
          status: 'authorized',
          review: expect.objectContaining({
            decision: 'authorized_once',
            plateText: 'MH12AB7788',
            visitId: 'visit-2',
            actorId: 'operator-2',
          }),
        }),
      },
      { upsert: true },
    );
    expect(auditModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        action: 'lpr.visit_decision',
        actorId: 'operator-2',
        note: 'Guard allowed a one-time visit',
      }),
    );
  });

  it('publishes calibration readiness and drawing calibration events to durable outbox rows', async () => {
    const outboxModel = modelMock();
    const { service } = makeOperationsService({ outboxModel });

    await service.publishCalibrationReadinessEvent(
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'reg-c03',
        cameraId: 'C03',
        calibrationVersion: 7,
        calibrationSyncStatus: 'current',
        eventId: 'cal-ready-1',
        occurredAt: '2026-05-08T17:13:00.000Z',
      },
      { replayNow: false },
    );
    await service.publishDrawingCalibrationEvent(
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'reg-c03',
        cameraId: 'C03',
        calibrationVersion: 8,
        eventId: 'cal-published-1',
        occurredAt: '2026-05-08T17:15:00.000Z',
      },
      { replayNow: false },
    );

    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        idempotencyKey:
          'drawing.calibration_readiness_changed.v1:tenant-1:reg-c03:C03:7:cal-ready-1',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          eventType: 'drawing.calibration_readiness_changed.v1',
        }),
      }),
      { upsert: true },
    );
    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-1',
        idempotencyKey: 'drawing.calibration_published.v1:tenant-1:reg-c03:C03:8:cal-published-1',
      },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          eventType: 'drawing.calibration_published.v1',
        }),
      }),
      { upsert: true },
    );
  });

  it('syncs published calibration geometry into matching areas and unblocks drawing-ready rules', async () => {
    const areaModel = modelMock();
    areaModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'area-ground',
              tenantId: 'tenant-1',
              siteId: 'site-1',
              cameraIds: ['reg-c03', 'C03'],
              drawingRefs: [],
              enabled: true,
            },
          ]),
      }),
    });
    const ruleModel = modelMock();
    ruleModel.find.mockReturnValue({
      lean: () => ({
        exec: () =>
          Promise.resolve([
            {
              id: 'rule-needs-drawing',
              tenantId: 'tenant-1',
              siteId: 'site-1',
              areaId: 'area-ground',
              rulePackId: 'occupancy_above_limit',
              enabled: false,
              deployabilityStatus: 'needs_published_drawing',
            },
            {
              id: 'rule-paused',
              tenantId: 'tenant-1',
              siteId: 'site-1',
              areaId: 'area-ground',
              rulePackId: 'restricted_area_presence',
              enabled: false,
              deployabilityStatus: 'paused',
            },
          ]),
      }),
    });
    const { service } = makeOperationsService({ areaModel, ruleModel });

    await (
      service as unknown as {
        consumeCalibrationEnvelope(envelope: Record<string, unknown>): Promise<void>;
      }
    ).consumeCalibrationEnvelope({
      eventId: 'cal-published-geometry-1',
      eventType: 'drawing.calibration_published.v1',
      schemaVersion: 1,
      tenantId: 'tenant-1',
      sourceService: 'topology-service',
      occurredAt: '2026-07-06T07:56:51.770Z',
      dedupeKey: 'cal-published-geometry-1',
      correlation: {},
      provenance: {
        siteId: 'site-1',
        registryId: 'reg-c03',
        cameraId: 'C03',
        calibrationVersion: 8,
        topologyCursor: '81',
      },
      measurement: {
        calibrationVersion: 8,
      },
      evidence: {
        refs: {},
        lineage: ['topology-service', 'operations-ledger'],
      },
      payload: {
        lineIds: ['line-entry-1'],
        polygonIds: ['poly-queue-1'],
        ignoreRegionIds: ['ignore-1'],
      },
    });

    expect(areaModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'area-ground' },
      expect.objectContaining({
        $set: expect.objectContaining({
          drawingRefs: [
            {
              registryId: 'reg-c03',
              calibrationVersion: 8,
              lineIds: ['line-entry-1'],
              polygonIds: ['poly-queue-1'],
              ignoreRegionIds: ['ignore-1'],
            },
          ],
        }),
      }),
    );
    expect(ruleModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'rule-needs-drawing' },
      expect.objectContaining({
        $set: expect.objectContaining({
          deployabilityStatus: 'ready',
        }),
      }),
    );
    expect(ruleModel.updateOne).not.toHaveBeenCalledWith(
      { tenantId: 'tenant-1', id: 'rule-paused' },
      expect.anything(),
    );
  });

  it('publishes drawing calibration event with geometry ids for downstream area sync', async () => {
    const outboxModel = modelMock();
    const { service } = makeOperationsService({ outboxModel });

    await service.publishDrawingCalibrationEvent({
      tenantId: 'tenant-1',
      registryId: 'reg-c03',
      cameraId: 'cam-03',
      siteId: 'site-ground',
      zoneId: 'zone-reception',
      calibrationVersion: 6,
      lineIds: ['line-entry-1'],
      polygonIds: ['poly-queue-1'],
      ignoreRegionIds: ['ignore-1'],
      actorId: 'admin-1',
    });

    expect(outboxModel.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
      }),
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          envelope: expect.objectContaining({
            eventType: 'drawing.calibration_published.v1',
            payload: expect.objectContaining({
              lineIds: ['line-entry-1'],
              polygonIds: ['poly-queue-1'],
              ignoreRegionIds: ['ignore-1'],
            }),
          }),
        }),
      }),
      { upsert: true },
    );
  });
});
