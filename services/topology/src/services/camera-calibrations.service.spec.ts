/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { CameraCalibrationsService } from './camera-calibrations.service';

function query<T>(value: T) {
  return {
    session: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('CameraCalibrationsService', () => {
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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      { appendCameraCalibrationUpsert: jest.fn() } as any,
      { rebindForPublishedCalibration: jest.fn() } as any,
    );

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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      { appendCameraCalibrationUpsert: jest.fn() } as any,
      { rebindForPublishedCalibration: jest.fn() } as any,
    );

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
      findOne: jest.fn().mockReturnValueOnce(query(draft)).mockReturnValueOnce(query(latest)),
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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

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
      findOne: jest.fn().mockReturnValueOnce(query(draft)).mockReturnValueOnce(query(null)),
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
      { assertFrameReference: jest.fn() } as any,
      outbox as any,
      { rebindForPublishedCalibration: jest.fn() } as any,
    );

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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

    await expect(
      service.publishDraft('tenant-a', 'agent-1-cam-01', {
        actorId: 'admin-user',
      }),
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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

    await expect(
      service.publishDraft('tenant-a', 'agent-1-cam-01', {
        actorId: 'admin-user',
      }),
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
      calibrationFrames as any,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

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
      { assertFrameReference: jest.fn().mockResolvedValue(undefined) } as any,
      outbox as any,
      {
        rebindForPublishedCalibration: jest.fn().mockResolvedValue(undefined),
        deactivateForCalibration: jest.fn().mockResolvedValue(undefined),
      } as any,
    );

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
});
