/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { CameraCalibrationDraftInputSchema, CameraCalibrationPublishInputSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import { CameraCalibrationsService } from './camera-calibrations.service';

function query<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

function transactionFixture(outbox: any) {
  const execute = async (_label: string, operation: (session: string) => unknown) => operation('session');
  if (!outbox.withTransaction) outbox.withTransaction = jest.fn(execute);
  else if (jest.isMockFunction(outbox.withTransaction) && !outbox.withTransaction.getMockImplementation())
    outbox.withTransaction.mockImplementation(execute);
  return outbox;
}

describe('CameraCalibrationsService', () => {
  it('accepts only an explicit versioned compatibility receipt for reviewed legacy migration', () => {
    const publication = { expectedDraftUpdatedAt: '2026-01-01T00:00:00Z', publishRequestId: 'migration',
      legacyMigration: { expectedCalibrationVersion: 12, compatibilityHash: `sha256:${'a'.repeat(64)}` } };
    expect(CameraCalibrationPublishInputSchema.parse(publication).legacyMigration).toEqual(publication.legacyMigration);
    expect(CameraCalibrationPublishInputSchema.safeParse({ ...publication, legacyMigration: { ...publication.legacyMigration, force: true } }).success).toBe(false);
    expect(CameraCalibrationPublishInputSchema.safeParse({ ...publication, legacyMigration: { ...publication.legacyMigration, compatibilityHash: 'unreviewed' } }).success).toBe(false);
  });
  const reviewed = {
    expectedDraftUpdatedAt: '2026-04-15T10:00:00.000Z',
    publishRequestId: 'publication-1',
  };
  const camera = {
    id: 'agent-1-cam-01',
    tenantId: 'tenant-a',
    agentId: 'agent-1',
    cameraId: 'cam-01',
    siteId: 'site-1',
    zoneId: 'zone-1',
    name: 'Entrance Camera',
  };

  const draftInput = {
    frame: {
      streamVariant: 'hd_ai',
      width: 1920,
      height: 1080,
      rotationDegrees: 0,
      mirrored: false,
    },
    entranceLines: [
      {
        id: 'line-main',
        points: [
          { x: 0.1, y: 0.5 },
          { x: 0.9, y: 0.5 },
        ],
      },
    ],
    perimeterPolygons: [],
    ignoreRegions: [],
  };

  it('returns owner-reviewed migration preflight and missing legacy criteria without creating rules', async () => {
    const stamp = new Date('2026-04-15T10:00:00Z');
    const published = { ...draftInput, ...camera, registryId: camera.id, id: 'published-v1', status: 'published',
      calibrationVersion: 1, createdAt: stamp, updatedAt: stamp, publishedAt: stamp };
    const draft = { ...published, id: 'draft', status: 'draft', drawingRuleSet: { schemaVersion: '2', bindings: [], rules: [] } };
    const model = { findOne: jest.fn().mockReturnValueOnce(query(draft)).mockReturnValueOnce(query(published)) };
    const preflight = { compatible: false, expectedCalibrationVersion: 1, compatibilityHash: `sha256:${'a'.repeat(64)}`, issues: [{ code: 'legacy_measurement_not_compatible', geometryId: 'line-main' }] };
    const revisions = { readRuntimeCapabilities: jest.fn().mockResolvedValue(null), readLegacyMigrationPreflight: jest.fn().mockResolvedValue(preflight) };
    const criteria = { validateCriteriaForPublishedCalibration: jest.fn().mockResolvedValue({ data: { valid: false, missingRules: ['count-first'] } }), activateRevision: jest.fn() };
    const service = new CameraCalibrationsService(model as any, { findOne: () => query(camera) } as any, {} as any,
      {} as any, criteria as any, undefined, undefined, revisions as any);
    const result = await service.getForCamera('tenant-a', camera.id);
    expect(result.data).toMatchObject({ legacyMigrationPreflight: preflight, legacyCriteriaReadiness: { valid: false, missingRules: ['count-first'] } });
    expect(revisions.readLegacyMigrationPreflight).toHaveBeenCalledWith(camera, draft, published);
    expect(criteria.validateCriteriaForPublishedCalibration).toHaveBeenCalledWith('tenant-a', camera.id, 1);
    expect(criteria.activateRevision).not.toHaveBeenCalled();
  });

  it.each([undefined, '2026-04-14T10:00:00.000Z', reviewed.expectedDraftUpdatedAt])(
    'returns the published marker only if %s is the still-current draft revision', async (consumedStamp) => {
      const stamp = new Date(reviewed.expectedDraftUpdatedAt);
      const draft = { ...draftInput, ...camera, registryId: camera.id, id: 'draft', status: 'draft',
        createdAt: stamp, updatedAt: stamp, lastPublishedDraftUpdatedAt: consumedStamp };
      const model = { findOne: jest.fn().mockReturnValueOnce(query(draft)).mockReturnValueOnce(query(null)) };
      const service = new CameraCalibrationsService(model as any, { findOne: () => query(camera) } as any,
        {} as any, {} as any, {} as any);
      const result = await service.getForCamera('tenant-a', camera.id);
      expect(result.data).toHaveProperty('draft.audit.updatedAt', reviewed.expectedDraftUpdatedAt);
      if (consumedStamp === reviewed.expectedDraftUpdatedAt) {
        expect(result.data).toHaveProperty('publishedDraftUpdatedAt', consumedStamp);
      } else {
        expect(result.data).not.toHaveProperty('publishedDraftUpdatedAt');
      }
    },
  );

  it.each(['Mars/Olympus_Mons', 'Asia/Kolkataa'])('refuses canonical schedule %s before the draft CAS, revision, projection, or receipt writes', async (timezone) => {
    const draft = {
      schemaVersion: '1', frame: draftInput.frame, entranceLines: [], ignoreRegions: [],
      perimeterPolygons: [{ id: 'queue-area', name: 'Queue', enabled: true, areaType: 'queue', points: [{x:0.1,y:0.1},{x:0.8,y:0.1},{x:0.8,y:0.8}], rule: { ruleId:'queue-rule',intent:'queue_zone' } }],
      updatedAt: new Date(reviewed.expectedDraftUpdatedAt),
      drawingRuleSet: { schemaVersion:'2', bindings:[{measurementBindingId:'queue-binding',geometryId:'queue-area',measurementKind:'queue_depth',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:true,historyAnalyticsEnabled:true,siteOccupancyContribution:false,freshnessThresholdSeconds:30,enabled:true}], rules:[{ruleId:'queue-rule',name:'Queue rule',geometryId:'queue-area',measurementBindingIds:['queue-binding'],condition:{operator:'all',predicates:[{predicate:'queue_depth',comparison:'gte',value:12}]},schedule:{mode:'always_active',timezone,windows:[]},episodePolicy:{clearDurationSeconds:0,cooldownSeconds:0,evidenceLossGraceSeconds:0},enabled:true,reviewStatus:'approved'}] },
    };
    const model = {
      findOne: jest.fn()
        .mockReturnValueOnce(query(null)) // Receipt does not exist.
        .mockReturnValueOnce(query(draft))
        .mockReturnValueOnce(query(null)), // No previously published calibration.
      // If validation incorrectly accepts the timezone, capture the actual draft-CAS request.
      // Returning no matched row stops the fixture at that write attempt without persistence.
      findOneAndUpdate: jest.fn(() => query(null)),
      updateOne: jest.fn(),
    };
    const revisions = { assertRuntimeCapabilities:jest.fn().mockResolvedValue(undefined), publishCalibrationRuleSet:jest.fn() };
    const outbox = { withTransaction:jest.fn(async (_label, operation) => operation('session')), appendCameraCalibrationUpsert:jest.fn() };
    const service = new CameraCalibrationsService(model as any,{findOne:()=>query(camera)} as any,{} as any,transactionFixture(outbox as any),{} as any,undefined,undefined,revisions as any, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    const rejection = await service.publishDraft('tenant-a',camera.id,{},undefined,reviewed).catch(error => error);
    // Keep the attempted write first: a baseline failure prints the captured CAS operation.
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(rejection).toMatchObject({response:{message:'invalid camera calibration draft',issues:expect.arrayContaining([expect.objectContaining({path:'drawingRuleSet.rules.0.schedule.timezone'})])}});
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(revisions.assertRuntimeCapabilities).not.toHaveBeenCalled();
    expect(revisions.publishCalibrationRuleSet).not.toHaveBeenCalled();
    expect(outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('rejects a reviewed draft replaced by a second save before any publication writes', async () => {
    const model = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(
          query({
            ...draftInput,
            updatedAt: new Date('2026-04-15T10:01:00.000Z'),
          }),
        ),
      findOneAndUpdate: jest.fn(),
    };
    const outbox = { withTransaction: jest.fn(async (_label, operation) => operation('session')) };
    const service = new CameraCalibrationsService(
      model as any,
      { findOne: () => query(camera) } as any,
      {} as any,transactionFixture(outbox as any),
      {} as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(
      service.publishDraft('tenant-a', camera.id, {}, undefined, reviewed),
    ).rejects.toThrow('Drawing draft changed');
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('returns the committed publication for an exact retry without reading the changed draft', async () => {
    const committed = {
      ...camera,
      registryId: camera.id,
      frame: draftInput.frame,
      entranceLines: [],
      perimeterPolygons: [],
      status: 'published',
      calibrationVersion: 4,
      reviewedPublication: reviewed,
      publicationResult: { status: 'published', calibrationVersion: 4 },
      updatedAt: new Date(reviewed.expectedDraftUpdatedAt),
    };
    const model = { findOne: jest.fn(() => query(committed)), findOneAndUpdate: jest.fn() };
    const service = new CameraCalibrationsService(
      model as any,
      { findOne: () => query(camera) } as any,
      {} as any,transactionFixture({
        withTransaction: async (_label: string, operation: (session: string) => Promise<unknown>) =>
          operation('session'),
      } as any),
      {} as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    const result = await service.publishDraft('tenant-a', camera.id, {}, undefined, reviewed);
    expect(result.data.calibrationVersion).toBe(4);
    expect(model.findOne).toHaveBeenCalledTimes(1);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    await expect(
      service.publishDraft('tenant-a', camera.id, {}, undefined, {
        ...reviewed,
        expectedDraftUpdatedAt: '2026-04-15T10:02:00.000Z',
      }),
    ).rejects.toThrow('different reviewed draft');
    await expect(
      service.publishDraft('tenant-a', camera.id, {}, undefined, {
        ...reviewed,
        changeReason: 'altered',
      }),
    ).rejects.toThrow('different reviewed draft');
    const read = await service.getForCamera('tenant-a', camera.id, reviewed.publishRequestId);
    expect(read.data.publication?.result).toEqual(committed.publicationResult);
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('refuses reviewed publication in the explicit nontransactional fallback', async () => {
    const model = { findOne: jest.fn() };
    const service = new CameraCalibrationsService(
      model as any,
      {} as any,
      {} as any,transactionFixture({
        withTransaction: async (_label: string, operation: (session: null) => Promise<unknown>) =>
          operation(null),
      } as any),
      {} as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(
      service.publishDraft('tenant-a', camera.id, {}, undefined, reviewed),
    ).rejects.toThrow('requires MongoDB transaction support');
    expect(model.findOne).not.toHaveBeenCalled();
  });

  it('requires a reviewed draft token and request ID at the owner boundary', async () => {
    const outbox = { withTransaction: jest.fn() };
    const service = new CameraCalibrationsService(
      {} as any,
      {} as any,
      {} as any,transactionFixture(outbox as any),
      {} as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(service.publishDraft('tenant-a', camera.id)).rejects.toThrow(
      'Reviewed draft timestamp',
    );
    expect(outbox.withTransaction).not.toHaveBeenCalled();
  });

  it('saves a draft without appending a topology sync event', async () => {
    const savedDraft = {
      id: 'agent-1-cam-01:calibration:draft',
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      siteId: 'site-1',
      zoneId: 'zone-1',
      status: 'draft',
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
        rawStreamUrl: 'rtsp://must-be-stripped',
      },
      entranceLines: [
        {
          id: 'line-main',
          enabled: true,
          lineType: 'custom',
          enterFrom: 'unknown',
          points: [
            { x: 0.1, y: 0.5 },
            { x: 0.9, y: 0.5 },
          ],
        },
      ],
      perimeterPolygons: [],
      ignoreRegions: [],
      validationErrors: [],
      createdAt: new Date('2026-04-15T10:00:00.000Z'),
      updatedAt: new Date('2026-04-15T10:00:00.000Z'),
      createdBy: 'admin-user',
      updatedBy: 'admin-user',
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(camera)),
    };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(null)),
      findOneAndUpdate: jest.fn().mockReturnValue(query(savedDraft)),
    };
    const outbox = {
      withTransaction: jest.fn(),
      appendCameraCalibrationUpsert: jest.fn(),
      appendCameraCalibrationDelete: jest.fn(),
    };

    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture(outbox as any),
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    const result = await service.saveDraft('tenant-a', 'agent-1-cam-01', draftInput, {
      actorId: 'admin-user',
    });

    expect(result.data.status).toBe('draft');
    expect(result.data.frame).not.toHaveProperty('rawStreamUrl');
    expect(outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('persists the selected Alert Type in the same drawing draft as its named rule', async () => {
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(null)),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, record) => query(record)),
    };
    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture({ appendCameraCalibrationUpsert: jest.fn(), withTransaction: (_label: string, operation: (session: object) => unknown) => operation({}) } as any),
      { rebindForPublishedCalibration: jest.fn() } as any,
      undefined, undefined, undefined,
      { resolve: jest.fn().mockResolvedValue({ after_hours_entry: { key: 'after_hours_entry', enabled: true } }) } as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    const input = {
      ...draftInput,
      entranceLines: [
        {
          ...draftInput.entranceLines[0],
          name: 'Main resident entrance',
          lineType: 'entrance',
          enterFrom: 'bottom',
          rule: {
            ruleId: 'rule-main-entrance',
            intent: 'entry_line',
            alertTypeKey: 'after_hours_entry',
            objectClass: 'person',
            countBehavior: 'count_in',
          },
        },
      ],
    };
    await service.saveDraft('tenant-a', 'agent-1-cam-01', input);

    expect(calibrationModel.findOneAndUpdate.mock.calls[0][1].entranceLines[0]).toMatchObject({
      name: 'Main resident entrance',
      rule: { ruleId: 'rule-main-entrance', alertTypeKey: 'after_hours_entry' },
    });
  });

  it('accepts an explicit legacy Alert Type clear marker in a drawing draft', async () => {
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(null)),
      findOneAndUpdate: jest.fn().mockImplementation((_filter, record) => query(record)),
    };
    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture({ appendCameraCalibrationUpsert: jest.fn() } as any),
      { rebindForPublishedCalibration: jest.fn() } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await service.saveDraft('tenant-a', 'agent-1-cam-01', {
      ...draftInput,
      entranceLines: [
        {
          ...draftInput.entranceLines[0],
          lineType: 'entrance',
          rule: {
            ruleId: 'rule-main-entrance',
            intent: 'entry_line',
            alertTypeKey: null,
            objectClass: 'person',
            countBehavior: 'count_in',
          },
        },
      ],
    });

    expect(calibrationModel.findOneAndUpdate.mock.calls[0][1].entranceLines[0].rule).toMatchObject({
      alertTypeKey: null,
    });
  });

  it.each([null, undefined])('refuses cleared legacy mapping %s before publication writes', async (alertTypeKey) => {
    const line = { ...draftInput.entranceLines[0], rule: { ruleId: 'legacy-alert', intent: 'entry_line', alertTypeKey } };
    const draft = { ...draftInput, schemaVersion: '1', entranceLines: [line], updatedAt: new Date(reviewed.expectedDraftUpdatedAt), legacyAlertRuleIds: ['legacy-alert'] };
    const model = { findOne: jest.fn().mockReturnValueOnce(query(null)).mockReturnValueOnce(query(draft)).mockReturnValueOnce(query(null)), findOneAndUpdate: jest.fn(), updateOne: jest.fn() };
    const outbox = { withTransaction: jest.fn(async (_label, operation) => operation('session')), appendCameraCalibrationUpsert: jest.fn() };
    const service = new CameraCalibrationsService(model as any, { findOne: () => query(camera) } as any, {} as any,transactionFixture(outbox as any), {} as any, undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(service.publishDraft('tenant-a', camera.id, {}, undefined, reviewed)).rejects.toThrow('Alert Type is required for edited alert rule legacy-alert');
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(model.updateOne).not.toHaveBeenCalled();
    expect(outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('retains a previously mapped legacy rule requirement across saves that omit the key', async () => {
    const existing = { ...draftInput, entranceLines: [{ ...draftInput.entranceLines[0], rule: { ruleId: 'legacy-alert', intent: 'entry_line', alertTypeKey: 'mapped-type' } }], createdAt: new Date(0), updatedAt: new Date(0) };
    const model = { findOne: jest.fn().mockReturnValue(query(existing)), findOneAndUpdate: jest.fn().mockImplementation((_filter, record) => query(record)) };
    const service = new CameraCalibrationsService(model as any, { findOne: () => query(camera) } as any, { assertFrameReference: jest.fn() } as any,transactionFixture({} as any), {} as any, undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await service.saveDraft('tenant-a', camera.id, { ...draftInput, entranceLines: [{ ...draftInput.entranceLines[0], rule: { ruleId: 'legacy-alert', intent: 'entry_line' } }] });
    expect(model.findOneAndUpdate.mock.calls[0][1].legacyAlertRuleIds).toEqual(['legacy-alert']);
  });

  it('keeps unmapped counting-only legacy drafts outside the alert-mapping requirement', async () => {
    const model = { findOne: jest.fn().mockReturnValue(query(null)), findOneAndUpdate: jest.fn().mockImplementation((_filter, record) => query(record)) };
    const service = new CameraCalibrationsService(model as any, { findOne: () => query(camera) } as any, { assertFrameReference: jest.fn() } as any,transactionFixture({} as any), {} as any, undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    await service.saveDraft('tenant-a', camera.id, { ...draftInput, entranceLines: [{ ...draftInput.entranceLines[0], rule: { ruleId: 'count-only', intent: 'entry_line' } }] });
    expect(model.findOneAndUpdate.mock.calls[0][1].legacyAlertRuleIds).toEqual([]);
  });

  it('publishes a draft with the next calibration version and emits a sync event', async () => {
    const draft = {
      id: 'agent-1-cam-01:calibration:draft',
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      siteId: 'site-1',
      zoneId: 'zone-1',
      status: 'draft',
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [],
      perimeterPolygons: [
        {
          id: 'count-zone',
          enabled: true,
          areaType: 'generic_zone',
          isStall: false,
          isCommonArea: true,
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.8, y: 0.1 },
            { x: 0.8, y: 0.8 },
          ],
          rule: {
            ruleId: 'rule_count-zone',
            intent: 'count_zone',
            alertTypeKey: 'queue_alert',
            objectClass: 'person',
            countBehavior: 'count_latest',
          },
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
      createdAt: new Date('2026-04-15T10:00:00.000Z'),
      updatedAt: new Date('2026-04-15T10:00:00.000Z'),
    };
    const latest = {
      ...draft,
      frame: { ...draft.frame, rotationDegrees: 90 },
      status: 'published',
      calibrationVersion: 3,
    };
    const published = {
      ...draft,
      id: 'agent-1-cam-01:calibration:v4',
      status: 'published',
      calibrationVersion: 4,
      publishedAt: new Date('2026-04-15T10:05:00.000Z'),
      publishedBy: 'admin-user',
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(camera)),
    };
    const calibrationModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(query(draft))
        .mockReturnValueOnce(query(latest)),
      findOneAndUpdate: jest.fn().mockReturnValue(query(published)),
    };
    const outbox = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (_label, operation) => operation('session')),
      appendCameraCalibrationUpsert: jest.fn().mockResolvedValue(undefined),
      appendCameraCalibrationDelete: jest.fn(),
    };

    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture(outbox as any),
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
      undefined, undefined, undefined,
      { resolve: jest.fn(async () => resolvedAlertTypes) } as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    const resolvedAlertTypes = {
      queue_alert: {
        key: 'queue_alert',
        enabled: true,
        scope: { siteIds: ['site-1'] },
      },
    };
    const result = await service.publishDraft(
      'tenant-a',
      'agent-1-cam-01',
      { actorId: 'admin-user' },
      resolvedAlertTypes,
      reviewed,
    );

    expect(result.data.status).toBe('published');
    expect(result.data.calibrationVersion).toBe(4);
    expect(calibrationModel.findOneAndUpdate).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', id: 'agent-1-cam-01:calibration:v4' },
      expect.objectContaining({
        status: 'published',
        calibrationVersion: 4,
        publishedBy: 'admin-user',
      }),
      expect.objectContaining({ upsert: true, new: true, session: 'session' }),
    );
    expect(outbox.appendCameraCalibrationUpsert).toHaveBeenCalledWith(
      'session',
      'tenant-a',
      expect.objectContaining({
        perimeterPolygons: [
          expect.objectContaining({
            rule: expect.objectContaining({ alertTypeKey: 'queue_alert' }),
          }),
        ],
      }),
    );
    expect((service as any).aiRuleCriteria.rebindForPublishedCalibration).toHaveBeenCalledWith(
      'tenant-a',
      camera,
      published,
      3,
      'session',
      { actorId: 'admin-user' },
      resolvedAlertTypes,
    );
  });

  it('rejects an out-of-scope Alert Type on first publication even without saved criteria', async () => {
    const draft = {
      updatedAt: new Date(reviewed.expectedDraftUpdatedAt),
      ...draftInput,
      entranceLines: [
        {
          ...draftInput.entranceLines[0],
          lineType: 'entrance',
          enterFrom: 'bottom',
          rule: {
            ruleId: 'rule-main-entrance',
            intent: 'entry_line',
            alertTypeKey: 'other_site_entry',
            objectClass: 'person',
            countBehavior: 'count_in',
          },
        },
      ],
      validationErrors: [],
    };
    const cameraModel = { findOne: jest.fn().mockReturnValue(query(camera)) };
    const calibrationModel = {
      findOne: jest
        .fn()
        .mockReturnValueOnce(query(null))
        .mockReturnValueOnce(query(draft))
        .mockReturnValueOnce(query(null)),
      findOneAndUpdate: jest.fn(),
    };
    const outbox = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (_label, operation) => operation('session')),
      appendCameraCalibrationUpsert: jest.fn(),
    };
    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn() } as any,transactionFixture(outbox as any),
      { rebindForPublishedCalibration: jest.fn() } as any,
      undefined, undefined, undefined,
      { resolve: jest.fn().mockResolvedValue({ other_site_entry: { key: 'other_site_entry', enabled: true, scope: { siteIds: ['another-site'] } } }) } as any,
     { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await expect(
      service.publishDraft(
        'tenant-a',
        'agent-1-cam-01',
        {},
        {
          other_site_entry: {
            key: 'other_site_entry',
            enabled: true,
            scope: { siteIds: ['another-site'] },
          },
        },
        reviewed,
      ),
    ).rejects.toThrow('alert type other_site_entry is scoped to other sites');
    expect(calibrationModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('rejects publish when the persisted draft still has blocking rule validation errors', async () => {
    const draft = {
      id: 'agent-1-cam-01:calibration:draft',
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      siteId: 'site-1',
      zoneId: 'zone-1',
      status: 'draft',
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [
        {
          id: 'line-main',
          enabled: true,
          lineType: 'entrance',
          enterFrom: 'unknown',
          points: [
            { x: 0.1, y: 0.5 },
            { x: 0.9, y: 0.5 },
          ],
          rule: {
            ruleId: 'rule_line-main',
            intent: 'entry_line',
            objectClass: 'person',
            countBehavior: 'count_in',
          },
        },
      ],
      perimeterPolygons: [],
      ignoreRegions: [],
      validationErrors: [
        {
          code: 'rule_direction_required',
          message: 'Entry Line needs a flow direction.',
          path: ['entranceLines', '0', 'enterFrom'],
          severity: 'error',
        },
      ],
      createdAt: new Date('2026-04-15T10:00:00.000Z'),
      updatedAt: new Date('2026-04-15T10:00:00.000Z'),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(camera)),
    };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(draft)),
      findOneAndUpdate: jest.fn(),
    };
    const outbox = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (_label, operation) => operation('session')),
      appendCameraCalibrationUpsert: jest.fn(),
      appendCameraCalibrationDelete: jest.fn(),
    };

    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture(outbox as any),
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await expect(
      service.publishDraft(
        'tenant-a',
        'agent-1-cam-01',
        {
          actorId: 'admin-user',
        },
        undefined,
        reviewed,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(calibrationModel.findOneAndUpdate).not.toHaveBeenCalled();
    expect(outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('rejects publish when persisted geometry is not typed as an AI rule', async () => {
    const draft = {
      id: 'agent-1-cam-01:calibration:draft',
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      siteId: 'site-1',
      zoneId: 'zone-1',
      status: 'draft',
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [
        {
          id: 'legacy-line',
          enabled: true,
          lineType: 'custom',
          enterFrom: 'bottom',
          points: [
            { x: 0.1, y: 0.5 },
            { x: 0.9, y: 0.5 },
          ],
        },
      ],
      perimeterPolygons: [],
      ignoreRegions: [],
      validationErrors: [],
      createdAt: new Date('2026-04-15T10:00:00.000Z'),
      updatedAt: new Date('2026-04-15T10:00:00.000Z'),
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(camera)),
    };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(draft)),
      findOneAndUpdate: jest.fn(),
    };
    const outbox = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (_label, operation) => operation('session')),
      appendCameraCalibrationUpsert: jest.fn(),
      appendCameraCalibrationDelete: jest.fn(),
    };

    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture(outbox as any),
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await expect(
      service.publishDraft(
        'tenant-a',
        'agent-1-cam-01',
        {
          actorId: 'admin-user',
        },
        undefined,
        reviewed,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(calibrationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('rejects a draft with a mismatched immutable frame reference', async () => {
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(camera)),
    };
    const calibrationModel = {
      findOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
    };
    const calibrationFrames = {
      assertFrameReference: jest
        .fn()
        .mockRejectedValue(new UnprocessableEntityException('calibration frame hash mismatch')),
    };
    const outbox = {
      withTransaction: jest.fn(),
      appendCameraCalibrationUpsert: jest.fn(),
      appendCameraCalibrationDelete: jest.fn(),
    };
    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      calibrationFrames as any,transactionFixture(outbox as any),
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    await expect(
      service.saveDraft(
        'tenant-a',
        'agent-1-cam-01',
        {
          ...draftInput,
          frame: {
            ...draftInput.frame,
            sourceFrameId: 'frame-1',
            frameHash: 'sha256:wrong',
          },
        },
        { actorId: 'admin-user' },
      ),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(calibrationModel.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('deletes the latest published calibration and emits a topology tombstone', async () => {
    const published = {
      id: 'agent-1-cam-01:calibration:v4',
      tenantId: 'tenant-a',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      agentId: 'agent-1',
      siteId: 'site-1',
      zoneId: 'zone-1',
      status: 'published',
      calibrationVersion: 4,
      frame: {
        streamVariant: 'hd_ai',
        width: 1920,
        height: 1080,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [],
      perimeterPolygons: [],
      ignoreRegions: [],
      validationErrors: [],
    };
    const updated = {
      ...published,
      status: 'deleted',
      deletedAt: new Date('2026-04-15T10:10:00.000Z'),
      deletedBy: 'admin-user',
    };
    const cameraModel = {
      findOne: jest.fn().mockReturnValue(query(camera)),
    };
    const calibrationModel = {
      findOne: jest.fn().mockReturnValue(query(published)),
      findOneAndUpdate: jest.fn().mockReturnValue(query(updated)),
    };
    const outbox = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (_label, operation) => operation('session')),
      appendCameraCalibrationUpsert: jest.fn(),
      appendCameraCalibrationDelete: jest.fn().mockResolvedValue(undefined),
    };
    const service = new CameraCalibrationsService(
      calibrationModel as any,
      cameraModel as any,
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,transactionFixture(outbox as any),
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
     undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);

    const result = await service.deletePublished('tenant-a', 'agent-1-cam-01', {
      actorId: 'admin-user',
    });

    expect(result.data).toEqual({
      id: 'agent-1-cam-01:calibration:v4',
      registryId: 'agent-1-cam-01',
      cameraId: 'cam-01',
      calibrationVersion: 4,
      status: 'deleted',
    });
    expect(outbox.appendCameraCalibrationDelete).toHaveBeenCalledWith(
      'session',
      'tenant-a',
      'agent-1-cam-01:calibration:v4',
      result.data,
    );
  });
  function staleReplayFixture() {
    const input = {
      ...draftInput,
      perimeterPolygons: [{ id: 'queue-area', areaType: 'queue', points: [{x:0.1,y:0.1},{x:0.8,y:0.1},{x:0.8,y:0.8}] }],
      ignoreRegions: [{ id: 'ignore-area', points: [{x:0.1,y:0.1},{x:0.2,y:0.1},{x:0.2,y:0.2}] }],
      detectionGate: { enabled: false, minConfidence: 0.5 },
      drawingRuleSet: { schemaVersion:'2', bindings:[{measurementBindingId:'queue-binding',geometryId:'queue-area',measurementKind:'queue_depth',intent:'queue_zone',objectClass:'person',requiredCapabilities:[],currentAnalyticsEnabled:true,historyAnalyticsEnabled:true,siteOccupancyContribution:false,freshnessThresholdSeconds:30,enabled:true}], rules:[{ruleId:'queue-rule',name:'Queue rule',geometryId:'queue-area',measurementBindingIds:['queue-binding'],condition:{operator:'all',predicates:[{predicate:'queue_depth',comparison:'gte',value:12}]},schedule:{mode:'always_active',timezone:'UTC',windows:[]},episodePolicy:{clearDurationSeconds:0,cooldownSeconds:30,evidenceLossGraceSeconds:15},enabled:true,reviewStatus:'approved'}] },
      validationErrors: [],
    };
    const current = { ...CameraCalibrationDraftInputSchema.parse(input), id:camera.id+':calibration:draft', tenantId:'tenant-a', registryId:camera.id, cameraId:camera.cameraId, agentId:camera.agentId, siteId:camera.siteId, status:'draft', createdAt:new Date(reviewed.expectedDraftUpdatedAt), updatedAt:new Date('2026-04-15T10:01:00.000Z'), createdBy:'original-actor', updatedBy:'original-actor' };
    const model = { findOne:jest.fn(()=>query(current)), findOneAndUpdate:jest.fn(), updateOne:jest.fn() };
    const cameras = { findOne:jest.fn(()=>query(camera)) };
    const frames = { assertFrameReference:jest.fn().mockResolvedValue(undefined) };
    const service = new CameraCalibrationsService(model as any,cameras as any,frames as any,transactionFixture({} as any),{} as any, undefined, undefined, undefined, undefined, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
    return {input:{...input,expectedDraftUpdatedAt:reviewed.expectedDraftUpdatedAt},current,model,cameras,frames,service};
  }

  it('returns the complete current normalized draft on exact stale save replay without writes or audit changes', async () => {
    const f=staleReplayFixture(),before=JSON.stringify(f.current);
    const result=await f.service.saveDraft('tenant-a',camera.id,f.input,{actorId:'retry-actor'});
    expect(result.data.audit.updatedAt).toBe(f.current.updatedAt.toISOString());
    expect(result.data.audit.updatedBy).toBe('original-actor');
    expect(result.data.drawingRuleSet).toEqual(f.current.drawingRuleSet);
    expect(result.data.ignoreRegions).toEqual(f.current.ignoreRegions);
    expect(result.data.detectionGate).toEqual(f.current.detectionGate);
    expect(JSON.stringify(f.current)).toBe(before);
    expect(f.cameras.findOne).toHaveBeenCalledWith({tenantId:'tenant-a',id:camera.id});
    expect(f.frames.assertFrameReference).toHaveBeenCalledTimes(1);
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.model.updateOne).not.toHaveBeenCalled();
  });

  it.each(['frame','entranceLines','perimeterPolygons','ignoreRegions','detectionGate','drawingRuleSet','validationErrors'])('stale save with changed %s still conflicts and leaves current draft untouched', async field => {
    const f=staleReplayFixture(),before=JSON.stringify(f.current),input:any=JSON.parse(JSON.stringify(f.input));
    if(field==='frame')input.frame.width=1280;
    else if(field==='detectionGate')input.detectionGate.minConfidence=0.7;
    else if(field==='drawingRuleSet')input.drawingRuleSet.rules[0].condition.predicates[0].value=13;
    else if(field==='validationErrors')input.validationErrors=[{code:'warning',message:'Changed warning',severity:'warning'}];
    else input[field][0].name='Changed '+field;
    await expect(f.service.saveDraft('tenant-a',camera.id,input)).rejects.toMatchObject({status:409});
    expect(JSON.stringify(f.current)).toBe(before);
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('exact stale replay still validates schema version and immutable frame authority before returning', async () => {
    const f=staleReplayFixture();
    await expect(f.service.saveDraft('tenant-a',camera.id,{...f.input,schemaVersion:'2'})).rejects.toBeInstanceOf(BadRequestException);
    f.frames.assertFrameReference.mockRejectedValueOnce(new UnprocessableEntityException('calibration frame hash mismatch'));
    await expect(f.service.saveDraft('tenant-a',camera.id,f.input)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
  });

});


it.each([false,true])('compiled publication persists exact native projection in the same transaction before sync; persistenceFailure=%s', async failure => {
  const f=require('../../../../artifacts/workflow-recovery-20261001/execution/drawing/D07-retained-compiled-fixture.json');
  const session={},order:string[]=[],stamp=new Date(f.calibration.audit.updatedAt);
  const draft={...f.calibration,status:'draft',id:'native-draft',updatedAt:stamp};
  const published={...draft,status:'published',calibrationVersion:f.projection.calibrationVersion,id:f.calibration.id};
  const model={findOneAndUpdate:jest.fn().mockReturnValueOnce(query(draft)).mockReturnValueOnce(query(published)),
    updateOne:jest.fn(()=>({exec:async()=>{order.push('persist');if(failure)throw new Error('projection store failed');}}))};
  const outbox={withTransaction:jest.fn(async(_label,op)=>op(session)),appendCameraCalibrationUpsert:jest.fn(async()=>{order.push('sync');})};
  const revisions={assertRuntimeCapabilities:jest.fn().mockResolvedValue({schemaVersion:2,tenantId:f.calibration.tenantId,evaluatorVersion: "scalar-v2-1",available:true,supportedMeasurementKinds:["queue_depth","occupancy"],supportedPredicates:["queue_depth","occupancy_count"]}),publishCalibrationRuleSet:jest.fn(async()=>{order.push('compile');return f.projection;})};
  const service=new CameraCalibrationsService(model as any,{} as any,{} as any,transactionFixture(outbox as any),{deactivateForCalibration:jest.fn()} as any,
    undefined,undefined,revisions as any,{resolve:async()=>Object.fromEntries(f.calibration.drawingRuleSet.rules.filter((r: {alertTypeKey?: string})=>r.alertTypeKey).map((r: {alertTypeKey?: string})=>[r.alertTypeKey,{key:r.alertTypeKey,enabled:true,scope:{siteIds:[f.calibration.siteId]}}]))} as any, { assertActive: jest.fn().mockResolvedValue(undefined) } as never);
  jest.spyOn(service as any,'findPublication').mockResolvedValue(null);
  jest.spyOn(service as any,'resolveCamera').mockResolvedValue({id:f.calibration.registryId,cameraId:f.calibration.cameraId,agentId:f.calibration.agentId,siteId:f.calibration.siteId,tenantId:f.calibration.tenantId});
  jest.spyOn(service as any,'findDraft').mockResolvedValue(draft);
  jest.spyOn(service as any,'findLatestAnyVersion').mockResolvedValue({...published,calibrationVersion:f.projection.calibrationVersion-1});
  jest.spyOn(service as any,'assertMeasurementTargets').mockResolvedValue(undefined);
  const pending=service.publishDraft(f.calibration.tenantId,f.calibration.registryId,{},undefined,{expectedDraftUpdatedAt:stamp.toISOString(),publishRequestId:'compiled-regression'});
  if(failure){await expect(pending).rejects.toThrow('projection store failed');expect(outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();expect(order).toEqual(['compile','persist']);}
  else {const result=await pending;expect(order).toEqual(['compile','persist','sync']);expect(result.data).not.toHaveProperty('measurementConfigProjection');
    expect(model.updateOne).toHaveBeenCalledWith({tenantId:f.calibration.tenantId,id:f.calibration.id},{$set:{measurementConfigProjection:f.projection}},{session});
    expect(outbox.appendCameraCalibrationUpsert).toHaveBeenCalledWith(session,f.calibration.tenantId,expect.objectContaining({measurementConfigProjection:f.projection}));}
});
