import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { AiRuleCriteriaService } from './ai-rule-criteria.service';

function query<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('AiRuleCriteriaService', () => {
  const camera = {
    id: 'agent-1-cam-01',
    tenantId: 'tenant-a',
    agentId: 'agent-1',
    cameraId: 'cam-01',
    siteId: 'site-1',
    zoneId: 'zone-1',
    name: 'Entrance Camera',
    lnprEnabled: true,
    gateControlEnabled: true,
    lprFlowRole: 'bidirectional',
    enabledAiRuleIntents: ['queue_zone', 'lpr_gate'],
  };

  const publishedCalibration = {
    id: 'agent-1-cam-01:calibration:v12',
    tenantId: 'tenant-a',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    agentId: 'agent-1',
    siteId: 'site-1',
    status: 'published',
    calibrationVersion: 12,
    entranceLines: [
      {
        id: 'cal_line_lpr_gate_1',
        lineType: 'lpr_gate',
        enabled: true,
        points: [
          { x: 0.1, y: 0.8 },
          { x: 0.9, y: 0.8 },
        ],
        rule: {
          ruleId: 'rule_lpr_gate_1',
          alertTypeKey: 'lobby_queue',
          intent: 'lpr_gate',
          objectClass: 'vehicle',
          gateDirection: 'entry',
        },
      },
    ],
    perimeterPolygons: [
      {
        id: 'cal_poly_queue_1',
        areaType: 'queue',
        enabled: true,
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.4, y: 0.1 },
          { x: 0.4, y: 0.4 },
        ],
        rule: {
          ruleId: 'rule_queue_1',
          alertTypeKey: 'lobby_queue',
          intent: 'queue_zone',
          objectClass: 'person',
          countBehavior: 'count_latest',
        },
      },
    ],
    ignoreRegions: [],
  };

  const queueCriteria = {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    calibrationVersion: 12,
    geometryId: 'cal_poly_queue_1',
    ruleId: 'rule_queue_1',
    criteriaRevisionId: 'crit-queue-1',
    alertTypeKey: 'lobby_queue',
    criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    active: true,
    enabled: true,
    intent: 'queue_zone',
    severity: 'medium',
    queueDepthThreshold: 10,
    countBehavior: 'count_latest',
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
  };

  const lprCriteria = {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    calibrationVersion: 12,
    geometryId: 'cal_line_lpr_gate_1',
    ruleId: 'rule_lpr_gate_1',
    criteriaRevisionId: 'crit-lpr-1',
    alertTypeKey: 'lobby_queue',
    criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    active: true,
    enabled: true,
    intent: 'lpr_gate',
    severity: 'high',
    gateFlowRole: 'entry',
    automationAllowed: true,
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
  };

  const countCriteria = {
    tenantId: 'tenant-a',
    siteId: 'site-1',
    registryId: 'agent-1-cam-01',
    cameraId: 'cam-01',
    calibrationVersion: 12,
    geometryId: 'cal_poly_count_1',
    ruleId: 'rule_count_1',
    criteriaRevisionId: 'crit-count-1',
    criteriaHash: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    active: true,
    enabled: true,
    intent: 'count_zone',
    severity: 'low',
    countBehavior: 'count_latest',
    schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
  };

  function makeService(input?: {
    cameraRow?: unknown;
    publishedRow?: unknown;
    createdRow?: unknown;
    listRows?: unknown[];
    activeCriteriaRow?: unknown;
  }) {
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(input?.cameraRow ?? camera)),
    };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(input?.publishedRow ?? publishedCalibration)),
    };
    const createdRow =
      input?.createdRow ??
      ({
        ...queueCriteria,
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        criteria: {
          ...queueCriteria,
          criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        },
        createdAt: new Date('2026-05-26T10:00:00.000Z'),
        updatedAt: new Date('2026-05-26T10:00:00.000Z'),
      } as Record<string, unknown>);
    const criteriaModel = {
      find: jest.fn().mockReturnValue(query(input?.listRows ?? [createdRow])),
      findOne: jest
        .fn()
        .mockReturnValue(
          query(
            Object.prototype.hasOwnProperty.call(input ?? {}, 'activeCriteriaRow')
              ? input?.activeCriteriaRow
              : createdRow,
          ),
        ),
      updateMany: jest.fn().mockReturnValue(query({ modifiedCount: 1 })),
      create: jest.fn().mockResolvedValue([createdRow]),
    };
    const outbox = {
      withTransaction: jest.fn((_label, operation) => operation(null)),
      appendAiRuleCriteriaDelete: jest.fn().mockResolvedValue(undefined),
      appendAiRuleCriteriaUpsert: jest.fn().mockResolvedValue(undefined),
    };
    const taxonomy = { resolve: jest.fn().mockResolvedValue({
      lobby_queue: { key: 'lobby_queue', enabled: true, scope: { siteIds: ['site-1'] } },
      crowd_alert: { key: 'crowd_alert', enabled: true, scope: { siteIds: ['site-1'] } },
      other_site_queue: { key: 'other_site_queue', enabled: true, scope: { siteIds: ['another-site'] } },
    }) };
    const service = new AiRuleCriteriaService(
      criteriaModel as unknown as ConstructorParameters<typeof AiRuleCriteriaService>[0],
      cameraModel as unknown as ConstructorParameters<typeof AiRuleCriteriaService>[1],
      calibrationModel as unknown as ConstructorParameters<typeof AiRuleCriteriaService>[2],
      outbox as never,
      taxonomy as never,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    return { service, criteriaModel, cameraModel, calibrationModel, outbox, taxonomy };
  }

  it('does not invent executable criteria on first publication and reports the missing count criterion', async () => {
    const published = { ...publishedCalibration, entranceLines: [], perimeterPolygons: [{ ...publishedCalibration.perimeterPolygons[0],
      rule: { ruleId: 'count-first', intent: 'count_zone', objectClass: 'person', countBehavior: 'count_latest' } }] };
    const f = makeService({ publishedRow: published, listRows: [] });
    await f.service.rebindForPublishedCalibration('tenant-a', camera as never, published as never, undefined, null);
    expect(f.criteriaModel.find).not.toHaveBeenCalled();
    expect(f.criteriaModel.create).not.toHaveBeenCalled();
    expect(f.outbox.appendAiRuleCriteriaUpsert).not.toHaveBeenCalled();
    expect(await f.service.validateCriteriaForPublishedCalibration('tenant-a', camera.id, 12)).toEqual({ data: { valid: false, missingRules: ['count-first'] } });
  });

  it('saves a verified Alert Type and readable rule name in the hashed criteria', async () => {
    const mappedCalibration = {
      ...publishedCalibration,
      perimeterPolygons: publishedCalibration.perimeterPolygons.map((polygon) => ({
        ...polygon,
        rule: { ...polygon.rule, alertTypeKey: 'lobby_queue' },
      })),
    };
    const { service, criteriaModel, outbox } = makeService({ publishedRow: mappedCalibration });
    await service.activateRevision(
      'tenant-a',
      'agent-1-cam-01',
      {
        ...queueCriteria,
        alertTypeKey: 'lobby_queue',
        ruleName: 'Lobby queue',
      },
      {},
      { key: 'lobby_queue', enabled: true, scope: { siteIds: ['site-1'] } },
    );
    expect(criteriaModel.create.mock.calls[0][0][0].criteria).toMatchObject({
      alertTypeKey: 'lobby_queue',
      ruleName: 'Lobby queue',
      criteriaHash: expect.stringMatching(/^sha256:/),
    });
    expect(outbox.appendAiRuleCriteriaUpsert).toHaveBeenCalledWith(
      null,
      'tenant-a',
      expect.objectContaining({
        criteria: expect.objectContaining({
          alertTypeKey: 'lobby_queue',
          ruleName: 'Lobby queue',
        }),
      }),
    );
  });

  it('refuses a condition-only edit of an unmapped historical alert rule without changing active criteria', async () => {
    const historical = { ...publishedCalibration, perimeterPolygons: publishedCalibration.perimeterPolygons.map(polygon => ({ ...polygon, rule: { ...polygon.rule, alertTypeKey: undefined } })) };
    const { service, criteriaModel, outbox } = makeService({ publishedRow: historical });
    await expect(service.activateRevision('tenant-a', camera.id, { ...queueCriteria, alertTypeKey: undefined })).rejects.toThrow('Alert Type is required for edited alert criteria');
    expect(criteriaModel.create).not.toHaveBeenCalled();
    expect(criteriaModel.updateMany).not.toHaveBeenCalled();
    expect(outbox.appendAiRuleCriteriaUpsert).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    null,
    { key: 'lobby_queue', enabled: false },
    { key: 'other_key', enabled: true },
    { key: 'lobby_queue', enabled: true, scope: { siteIds: ['another-site'] } },
  ])(
    'refuses unverified or incompatible Alert Type mapping before saving (%j)',
    async (alertType) => {
      const { service, criteriaModel, taxonomy } = makeService({ publishedRow: {
        ...publishedCalibration,
        perimeterPolygons: publishedCalibration.perimeterPolygons.map((polygon) => ({
          ...polygon, rule: { ...polygon.rule, alertTypeKey: 'lobby_queue' },
        })),
      } });
      taxonomy.resolve.mockResolvedValue({ lobby_queue: alertType });
      await expect(
        service.activateRevision(
          'tenant-a',
          'agent-1-cam-01',
          {
            ...queueCriteria,
            alertTypeKey: 'lobby_queue',
          },
          {},
          alertType,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(criteriaModel.updateMany).not.toHaveBeenCalled();
      expect(criteriaModel.create).not.toHaveBeenCalled();
    },
  );

  it('publishes all saved criteria against the new geometry version in the same transaction', async () => {
    const previous = {
      ...queueCriteria,
      createdAt: new Date(),
      updatedAt: new Date(),
      criteria: {
        ...queueCriteria,
        objectClass: 'person',
        alertTypeKey: 'lobby_queue',
        ruleName: 'Lobby queue needs attention',
      },
    };
    const { service, criteriaModel, outbox } = makeService({ listRows: [previous] });
    const session = {} as never;
    await service.rebindForPublishedCalibration(
      'tenant-a',
      camera as never,
      {
        ...publishedCalibration,
        calibrationVersion: 13,
        perimeterPolygons: publishedCalibration.perimeterPolygons.map((polygon) => ({
          ...polygon,
          rule: { ...polygon.rule, alertTypeKey: 'crowd_alert' },
        })),
      } as never,
      12,
      session,
      { actorId: 'admin' },
      { crowd_alert: { key: 'crowd_alert', enabled: true, scope: { siteIds: ['site-1'] } } },
    );
    const rebound = criteriaModel.create.mock.calls[0][0][0];
    expect(rebound.criteria).toMatchObject({
      calibrationVersion: 13,
      alertTypeKey: 'crowd_alert',
      ruleName: 'Lobby queue needs attention',
    });
    expect(rebound.criteriaRevisionId).not.toBe(previous.criteriaRevisionId);
    expect(rebound.criteriaHash).not.toBe(previous.criteriaHash);
    expect(criteriaModel.create.mock.calls[0][1]).toEqual({ session });
    expect(outbox.appendAiRuleCriteriaDelete).toHaveBeenCalledWith(session, 'tenant-a', previous);
    expect(outbox.appendAiRuleCriteriaUpsert).toHaveBeenCalledWith(session, 'tenant-a', rebound);
  });

  it('clears the active Alert Type when the published Drawing explicitly selects legacy behavior', async () => {
    const previous = {
      ...queueCriteria,
      criteria: { ...queueCriteria, objectClass: 'person', alertTypeKey: 'lobby_queue' },
    };
    const { service, criteriaModel } = makeService({ listRows: [previous] });
    await service.rebindForPublishedCalibration(
      'tenant-a',
      camera as never,
      {
        ...publishedCalibration,
        calibrationVersion: 13,
        perimeterPolygons: publishedCalibration.perimeterPolygons.map((polygon) => ({
          ...polygon,
          rule: { ...polygon.rule, alertTypeKey: null },
        })),
      } as never,
      12,
      null,
    );

    const rebound = criteriaModel.create.mock.calls[0][0][0];
    expect(rebound.criteria.alertTypeKey).toBeUndefined();
    expect(rebound.criteriaHash).not.toBe(previous.criteriaHash);
  });

  it('refuses to rebind a rule when its published Alert Type scope excludes the camera', async () => {
    const previous = {
      ...queueCriteria,
      criteria: { ...queueCriteria, objectClass: 'person' },
    };
    const { service, criteriaModel, outbox } = makeService({ listRows: [previous] });
    await expect(
      service.rebindForPublishedCalibration(
        'tenant-a',
        camera as never,
        {
          ...publishedCalibration,
          calibrationVersion: 13,
          perimeterPolygons: publishedCalibration.perimeterPolygons.map((polygon) => ({
            ...polygon,
            rule: { ...polygon.rule, alertTypeKey: 'other_site_queue' },
          })),
        } as never,
        12,
        null,
        {},
        {
          other_site_queue: {
            key: 'other_site_queue',
            enabled: true,
            scope: { siteIds: ['another-site'] },
          },
        },
      ),
    ).rejects.toThrow('alert type other_site_queue is scoped to other sites');
    expect(criteriaModel.create).not.toHaveBeenCalled();
    expect(outbox.appendAiRuleCriteriaUpsert).not.toHaveBeenCalled();
  });

  it('rejects publication when a saved rule has lost its geometry without deactivating it', async () => {
    const previous = { ...queueCriteria, criteria: queueCriteria };
    const { service, criteriaModel, outbox } = makeService({ listRows: [previous] });
    await expect(
      service.rebindForPublishedCalibration(
        'tenant-a',
        camera as never,
        {
          ...publishedCalibration,
          calibrationVersion: 13,
          perimeterPolygons: [],
        } as never,
        12,
        null,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(criteriaModel.updateMany).not.toHaveBeenCalled();
    expect(outbox.appendAiRuleCriteriaUpsert).not.toHaveBeenCalled();
  });

  it('rejects criteria against a superseded calibration before replacing active rules', async () => {
    const { service, criteriaModel } = makeService({
      publishedRow: { ...publishedCalibration, calibrationVersion: 13 },
    });
    await expect(
      service.activateRevision('tenant-a', 'agent-1-cam-01', queueCriteria),
    ).rejects.toThrow(ConflictException);
    expect(criteriaModel.updateMany).not.toHaveBeenCalled();
    expect(criteriaModel.create).not.toHaveBeenCalled();
  });

  it('creates immutable active queue criteria and stores a server-computed hash', async () => {
    const { service, criteriaModel } = makeService();

    const result = await service.activateRevision('tenant-a', 'agent-1-cam-01', queueCriteria, {
      actorId: 'admin-user',
    });

    expect(result.data.criteriaHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(criteriaModel.updateMany).toHaveBeenCalledWith(
      {
        tenantId: 'tenant-a',
        criteriaRevisionId: 'crit-queue-1',
        active: true,
      },
      expect.objectContaining({
        $set: expect.objectContaining({
          active: false,
          updatedBy: 'admin-user',
        }),
      }),
    );
    expect(criteriaModel.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          tenantId: 'tenant-a',
          registryId: 'agent-1-cam-01',
          cameraId: 'cam-01',
          calibrationVersion: 12,
          geometryId: 'cal_poly_queue_1',
          ruleId: 'rule_queue_1',
          criteriaRevisionId: 'crit-queue-1',
          criteriaHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
          intent: 'queue_zone',
          active: true,
          createdBy: 'admin-user',
          criteria: expect.objectContaining({
            intent: 'queue_zone',
            queueDepthThreshold: 10,
            criteriaHash: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
          }),
        }),
      ],
      {},
    );
    expect(JSON.stringify(result)).not.toContain('rtsp://');
  });

  it('rejects criteria for a rule not present in the published calibration', async () => {
    const { service, criteriaModel } = makeService();

    await expect(
      service.activateRevision(
        'tenant-a',
        'agent-1-cam-01',
        {
          ...queueCriteria,
          geometryId: 'missing-zone',
        },
        { actorId: 'admin-user' },
      ),
    ).rejects.toThrow(NotFoundException);
    expect(criteriaModel.create).not.toHaveBeenCalled();
  });

  it('accepts a crowd-only Alert Type on a second published geometry without metric contributions', async () => {
    const originalPolygon = publishedCalibration.perimeterPolygons[0];
    const secondPublishedCalibration = {
      ...publishedCalibration,
      perimeterPolygons: [
        originalPolygon,
        {
          ...originalPolygon,
          id: 'cal_poly_queue_2',
          points: [
            { x: 0.5, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.8, y: 0.4 },
          ],
          rule: {
            ...originalPolygon.rule,
            ruleId: 'rule_queue_2',
            alertTypeKey: 'crowd_alert',
          },
        },
      ],
    };
    const crowdOnlyCriteria = JSON.parse(
      JSON.stringify({
        ...queueCriteria,
        geometryId: 'cal_poly_queue_2',
        ruleId: 'rule_queue_2',
        criteriaRevisionId: 'crit-crowd-2',
        queueDepthThreshold: undefined,
        crowdThreshold: 25,
        alertTypeKey: 'crowd_alert',
        contributesToAnalytics: false,
        contributesToOccupancy: false,
      }),
    );
    const { service, criteriaModel } = makeService({
      publishedRow: secondPublishedCalibration,
    });

    await service.activateRevision(
      'tenant-a',
      'agent-1-cam-01',
      crowdOnlyCriteria,
      { actorId: 'admin-user' },
      { key: 'crowd_alert', enabled: true, scope: { siteIds: ['site-1'] } },
    );

    expect(criteriaModel.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          geometryId: 'cal_poly_queue_2',
          ruleId: 'rule_queue_2',
          criteria: expect.objectContaining({
            crowdThreshold: 25,
            contributesToAnalytics: false,
            contributesToOccupancy: false,
          }),
        }),
      ],
      {},
    );
    const stored = criteriaModel.create.mock.calls[0][0][0] as {
      criteria: Record<string, unknown>;
    };
    expect(stored.criteria).not.toHaveProperty('queueDepthThreshold');

    await expect(
      service.activateRevision(
        'tenant-a',
        'agent-1-cam-01',
        { ...crowdOnlyCriteria, crowdThreshold: undefined },
        { actorId: 'admin-user' },
        { key: 'crowd_alert', enabled: true, scope: { siteIds: ['site-1'] } },
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects URL-like and credential-like fields before storing criteria', async () => {
    const { service, criteriaModel } = makeService();

    await expect(
      service.activateRevision(
        'tenant-a',
        'agent-1-cam-01',
        {
          ...queueCriteria,
          webhookUrl: 'https://example.invalid/hook',
          secretToken: 'do-not-store',
        },
        { actorId: 'admin-user' },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(criteriaModel.updateMany).not.toHaveBeenCalled();
    expect(criteriaModel.create).not.toHaveBeenCalled();
  });

  it('rejects invalid overlapping schedules', async () => {
    const { service, criteriaModel } = makeService();

    await expect(
      service.activateRevision(
        'tenant-a',
        'agent-1-cam-01',
        {
          ...queueCriteria,
          schedule: {
            mode: 'windows',
            timezone: 'Asia/Kolkata',
            windows: [
              { daysOfWeek: ['mon'], startLocal: '09:00', endLocal: '12:00' },
              { daysOfWeek: ['mon'], startLocal: '11:00', endLocal: '13:00' },
            ],
          },
        },
        { actorId: 'admin-user' },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(criteriaModel.create).not.toHaveBeenCalled();
  });

  it('rejects LPR automation when camera gate control is disabled', async () => {
    const { service, criteriaModel } = makeService({
      cameraRow: {
        ...camera,
        gateControlEnabled: false,
      },
    });

    await expect(
      service.activateRevision('tenant-a', 'agent-1-cam-01', lprCriteria, {
        actorId: 'admin-user',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(criteriaModel.create).not.toHaveBeenCalled();
  });

  it('rejects criteria when the camera is not assigned that AI intent', async () => {
    const { service, criteriaModel } = makeService({
      cameraRow: {
        ...camera,
        enabledAiRuleIntents: ['lpr_gate'],
      },
    });

    await expect(
      service.activateRevision('tenant-a', 'agent-1-cam-01', queueCriteria, {
        actorId: 'admin-user',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(criteriaModel.create).not.toHaveBeenCalled();
  });

  it('lists active criteria for a published calibration', async () => {
    const { service, criteriaModel } = makeService();

    const result = await service.getActiveForCalibration('tenant-a', 'agent-1-cam-01', 12);

    expect(result.data).toHaveLength(1);
    expect(criteriaModel.find).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      calibrationVersion: 12,
      active: true,
    });
  });

  it('validates active AI measurements against the camera, published rule, and criteria hash', async () => {
    const activeCriteriaRow = {
      ...queueCriteria,
      criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      criteria: {
        ...queueCriteria,
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      },
    };
    const { service, criteriaModel } = makeService({ activeCriteriaRow });

    const result = await service.validateMeasurementIngest('tenant-a', {
      tenantId: 'spoofed-tenant',
      siteId: 'site-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      calibrationVersion: 12,
      topologyCursor: 'TS-12',
      geometryId: 'cal_poly_queue_1',
      ruleId: 'rule_queue_1',
      criteriaRevisionId: 'crit-queue-1',
      criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      eventId: 'evt-queue-1',
      observationId: 'observation-1',
      occurredAt: '2026-05-26T10:00:00.000+05:30',
      sourceStreamName: 'ai:queue',
      sourceMessageId: 'msg-1',
      kind: 'queue_data',
      intent: 'queue_zone',
      queueDepth: 12,
      occupancy: 18,
      subjectCount: 12,
    });

    expect(result.data.accepted).toBe(true);
    if (!result.data.accepted) {
      throw new Error('expected measurement to be accepted');
    }
    expect(result.data.event.tenantId).toBe('tenant-a');
    expect(result.data.event.registryId).toBe('agent-1-cam-01');
    expect(result.data.event.observationId).toBe('observation-1');
    expect(result.data.event.agentId).toBe('agent-1');
    expect(result.data.event.cameraName).toBe('Entrance Camera');
    expect(result.data.criteria.criteriaHash).toBe(activeCriteriaRow.criteriaHash);
    expect(criteriaModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 12,
      geometryId: 'cal_poly_queue_1',
      ruleId: 'rule_queue_1',
      criteriaRevisionId: 'crit-queue-1',
      criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      intent: 'queue_zone',
      active: true,
      enabled: true,
    });
  });

  it.each([true, false])(
    'acquires count measurements independently of alert enabled=%s',
    async (enabled) => {
      const activeCriteriaRow = {
        ...countCriteria,
        criteriaHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        criteria: {
          ...countCriteria,
          enabled,
          schedule: {
            mode: 'windows',
            timezone: 'UTC',
            windows: [{ daysOfWeek: ['sun'], startLocal: '00:00', endLocal: '01:00' }],
          },
          criteriaHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        },
      };
      const { service, criteriaModel } = makeService({
        cameraRow: {
          ...camera,
          enabledAiRuleIntents: ['count_zone'],
        },
        publishedRow: {
          ...publishedCalibration,
          perimeterPolygons: [
            ...publishedCalibration.perimeterPolygons,
            {
              id: 'cal_poly_count_1',
              areaType: 'count',
              enabled: true,
              points: [
                { x: 0.2, y: 0.2 },
                { x: 0.6, y: 0.2 },
                { x: 0.6, y: 0.6 },
              ],
              rule: {
                ruleId: 'rule_count_1',
                intent: 'count_zone',
                objectClass: 'person',
                countBehavior: 'count_latest',
              },
            },
          ],
        },
        activeCriteriaRow,
      });

      const result = await service.validateMeasurementIngest('tenant-a', {
        tenantId: 'tenant-a',
        siteId: 'site-1',
        registryId: 'agent-1-cam-01',
        cameraId: 'cam-01',
        agentId: 'agent-1',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
        geometryId: 'cal_poly_count_1',
        ruleId: 'rule_count_1',
        criteriaRevisionId: 'crit-count-1',
        criteriaHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        eventId: 'evt-count-1',
        occurredAt: '2026-05-26T10:00:00.000+05:30',
        sourceStreamName: 'ai:count',
        sourceMessageId: 'msg-count-1',
        kind: 'count_data',
        intent: 'count_zone',
        occupancy: 6,
        subjectCount: 6,
      });

      expect(result.data.accepted).toBe(true);
      if (!result.data.accepted) {
        throw new Error('expected count-zone measurement to be accepted');
      }
      expect(result.data.event.intent).toBe('count_zone');
      expect(result.data.criteria.enabled).toBe(false);
      expect(result.data.criteria).toEqual(
        expect.objectContaining({
          intent: 'count_zone',
          countBehavior: 'count_latest',
        }),
      );
      expect(criteriaModel.findOne).toHaveBeenCalledWith({
        tenantId: 'tenant-a',
        registryId: 'agent-1-cam-01',
        cameraId: 'cam-01',
        calibrationVersion: 12,
        geometryId: 'cal_poly_count_1',
        ruleId: 'rule_count_1',
        criteriaRevisionId: 'crit-count-1',
        criteriaHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        intent: 'count_zone',
        active: true,
      });
    },
  );

  it('does not fan out AI measurements outside an active criteria schedule', async () => {
    const activeCriteriaRow = {
      ...queueCriteria,
      criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      criteria: {
        ...queueCriteria,
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        schedule: {
          mode: 'windows',
          timezone: 'Asia/Kolkata',
          windows: [{ daysOfWeek: ['mon'], startLocal: '09:00', endLocal: '10:00' }],
        },
      },
    };
    const { service } = makeService({ activeCriteriaRow });

    const result = await service.validateMeasurementIngest('tenant-a', {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      calibrationVersion: 12,
      topologyCursor: 'TS-12',
      geometryId: 'cal_poly_queue_1',
      ruleId: 'rule_queue_1',
      criteriaRevisionId: 'crit-queue-1',
      criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      eventId: 'evt-queue-2',
      occurredAt: '2026-05-26T10:00:00.000+05:30',
      sourceStreamName: 'ai:queue',
      sourceMessageId: 'msg-2',
      kind: 'queue_data',
      intent: 'queue_zone',
      queueDepth: 12,
      occupancy: 18,
      subjectCount: 12,
    });

    expect(result).toEqual({
      data: {
        accepted: false,
        reason: 'outside_active_schedule',
        eventId: 'evt-queue-2',
      },
    });
  });

  it('uses restricted-zone windows to decide whether timed restriction measurements fan out', async () => {
    const restrictedCriteria = {
      ...queueCriteria,
      geometryId: 'cal_poly_restricted_1',
      ruleId: 'rule_restricted_1',
      criteriaRevisionId: 'crit-restricted-1',
      criteriaHash: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      intent: 'restricted_zone',
      severity: 'critical',
      presenceThreshold: 1,
      dwellThresholdSeconds: 30,
      schedule: {
        mode: 'windows',
        timezone: 'Asia/Kolkata',
        windows: [{ daysOfWeek: ['tue'], startLocal: '09:00', endLocal: '11:00' }],
      },
    };
    const activeCriteriaRow = {
      ...restrictedCriteria,
      criteria: restrictedCriteria,
    };
    const { service } = makeService({
      cameraRow: {
        ...camera,
        enabledAiRuleIntents: ['restricted_zone'],
      },
      publishedRow: {
        ...publishedCalibration,
        perimeterPolygons: [
          ...publishedCalibration.perimeterPolygons,
          {
            id: 'cal_poly_restricted_1',
            areaType: 'restricted',
            enabled: true,
            points: [
              { x: 0.5, y: 0.5 },
              { x: 0.8, y: 0.5 },
              { x: 0.8, y: 0.8 },
            ],
            rule: {
              ruleId: 'rule_restricted_1',
              intent: 'restricted_zone',
              objectClass: 'person',
            },
          },
        ],
      },
      activeCriteriaRow,
    });
    const measurement = {
      tenantId: 'tenant-a',
      siteId: 'site-1',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      calibrationVersion: 12,
      topologyCursor: 'TS-12',
      geometryId: 'cal_poly_restricted_1',
      ruleId: 'rule_restricted_1',
      criteriaRevisionId: 'crit-restricted-1',
      criteriaHash: 'sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd',
      sourceStreamName: 'ai:restricted',
      kind: 'restricted_presence_data',
      intent: 'restricted_zone',
      occupancy: 1,
      dwellSeconds: 45,
      subjectCount: 1,
    };

    await expect(
      service.validateMeasurementIngest('tenant-a', {
        ...measurement,
        eventId: 'evt-restricted-outside',
        occurredAt: '2026-05-26T12:00:00.000+05:30',
        sourceMessageId: 'msg-restricted-outside',
      }),
    ).resolves.toEqual({
      data: {
        accepted: false,
        reason: 'outside_active_schedule',
        eventId: 'evt-restricted-outside',
      },
    });

    const accepted = await service.validateMeasurementIngest('tenant-a', {
      ...measurement,
      eventId: 'evt-restricted-inside',
      occurredAt: '2026-05-26T10:00:00.000+05:30',
      sourceMessageId: 'msg-restricted-inside',
    });
    expect(accepted.data.accepted).toBe(true);
    if (!accepted.data.accepted) {
      throw new Error('expected restricted-zone measurement to be accepted inside schedule');
    }
    expect(accepted.data.criteria).toEqual(
      expect.objectContaining({
        intent: 'restricted_zone',
        dwellThresholdSeconds: 30,
      }),
    );
  });

  it('rejects AI measurements whose criteria hash is not active for the published rule', async () => {
    const { service } = makeService({ activeCriteriaRow: null });

    await expect(
      service.validateMeasurementIngest('tenant-a', {
        tenantId: 'tenant-a',
        siteId: 'site-1',
        registryId: 'agent-1-cam-01',
        cameraId: 'cam-01',
        agentId: 'agent-1',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
        geometryId: 'cal_poly_queue_1',
        ruleId: 'rule_queue_1',
        criteriaRevisionId: 'crit-queue-3',
        criteriaHash: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
        eventId: 'evt-queue-3',
        occurredAt: '2026-05-26T10:00:00.000+05:30',
        sourceStreamName: 'ai:queue',
        sourceMessageId: 'msg-3',
        kind: 'queue_data',
        intent: 'queue_zone',
        queueDepth: 12,
        occupancy: 18,
        subjectCount: 12,
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects AI measurements missing the active criteria revision id', async () => {
    const activeCriteriaRow = {
      ...queueCriteria,
      criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      criteria: {
        ...queueCriteria,
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      },
    };
    const { service } = makeService({ activeCriteriaRow });

    await expect(
      service.validateMeasurementIngest('tenant-a', {
        tenantId: 'tenant-a',
        siteId: 'site-1',
        registryId: 'agent-1-cam-01',
        cameraId: 'cam-01',
        calibrationVersion: 12,
        topologyCursor: 'TS-12',
        geometryId: 'cal_poly_queue_1',
        ruleId: 'rule_queue_1',
        criteriaHash: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        eventId: 'evt-queue-missing-revision',
        occurredAt: '2026-05-26T10:00:00.000+05:30',
        sourceStreamName: 'ai:queue',
        sourceMessageId: 'msg-missing-revision',
        kind: 'queue_data',
        intent: 'queue_zone',
        queueDepth: 12,
        occupancy: 18,
        subjectCount: 12,
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
