import { LprRecognitionMaterializer } from './lpr-recognition-materializer.service';

describe('LprRecognitionMaterializer', () => {
  function createService() {
    const lnprEventModel = {
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    const visitSessionModel = {
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    return {
      service: new LprRecognitionMaterializer(lnprEventModel as never, visitSessionModel as never),
      lnprEventModel,
      visitSessionModel,
    };
  }

  it('materializes an AI-rule LPR recognition into private event and visit-session read models', async () => {
    const { service, lnprEventModel, visitSessionModel } = createService();

    await expect(
      service.materialize({
        tenantId: 'tenant-a',
        eventId: 'evt-lpr-1',
        occurredAt: '2026-06-12T00:00:00.000Z',
        siteId: 'site-1',
        registryId: 'camera-registry-1',
        cameraId: 'camera-1',
        agentId: 'agent-1',
        zoneId: 'zone-1',
        plateText: 'mh 12 ab 1234',
        confidence: 0.96,
        direction: 'inbound',
        ruleId: 'rule_lpr_gate_1',
        geometryId: 'line_lpr_gate_1',
        criteriaHash: 'hash',
        criteriaRevisionId: 'crit-lpr-1',
        calibrationVersion: 7,
        topologyCursor: 'cursor-1',
      }),
    ).resolves.toMatchObject({
      materialized: true,
      lnprUpserted: 1,
      visitSessionUpserted: 1,
    });

    expect(lnprEventModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          normalizedPlateText: 'MH12AB1234',
          cameraId: 'camera-registry-1',
          aiRuleId: 'rule_lpr_gate_1',
          criteriaRevisionId: 'crit-lpr-1',
        }),
      }),
      { upsert: true },
    );
    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          id: 'evt-lpr-1',
          plateText: 'mh 12 ab 1234',
          normalizedPlateText: 'MH12AB1234',
          sourceEventId: 'evt-lpr-1',
          aiRuleLineId: 'line_lpr_gate_1',
          status: 'open',
        }),
      }),
      { upsert: true },
    );
  });

  it('preserves legacy nested watchlist and evidence metadata as opaque owner references', async () => {
    const { service, lnprEventModel } = createService();

    await service.materialize({
      tenantId: 'tenant-a',
      eventId: 'evt-lpr-compat',
      occurredAt: '2026-06-12T00:00:00.000Z',
      cameraId: 'camera-1',
      agentId: 'agent-1',
      plateText: 'MH 12 AB 1234',
      watchlist: { status: 'blacklisted', label: 'High-risk vehicle' },
      evidence: { id: 'evidence-1', alertId: 'alert-1' },
      recording: { id: 'recording-1' },
    });

    expect(lnprEventModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-compat' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          watchlistStatus: 'blacklisted',
          watchlistLabel: 'High-risk vehicle',
          alertId: 'alert-1',
          snapshotId: 'evidence-1',
          recordingId: 'recording-1',
        }),
      }),
      { upsert: true },
    );
  });

  it('materializes a registered service private object pointer without a read URL', async () => {
    const { service, visitSessionModel } = createService();
    await service.materialize({
      tenantId: 'tenant-a',
      eventId: 'external-lpr-1',
      timestamp: 1_781_222_400_000,
      camera: { id: 'camera-1' },
      agent: { id: 'agent-1' },
      plate: { text: 'MH 12 AB 1234', confidence: 0.96 },
      snapshot: { bucket: 'private-evidence', objectKey: 'tenant-a/entry.jpg' },
    });

    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'external-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          snapshotUrl: 'gs://private-evidence/tenant-a/entry.jpg',
          entrySnapshot: expect.objectContaining({
            imageUrl: 'gs://private-evidence/tenant-a/entry.jpg',
          }),
        }),
      }),
      { upsert: true },
    );
  });

  it('does not write incomplete recognitions', async () => {
    const { service, lnprEventModel, visitSessionModel } = createService();

    await expect(service.materialize({ tenantId: 'tenant-a' })).resolves.toEqual({
      materialized: false,
      reason: 'missing-required-recognition-fields',
    });
    expect(lnprEventModel.updateOne).not.toHaveBeenCalled();
    expect(visitSessionModel.updateOne).not.toHaveBeenCalled();
  });

  it('applies matching tenant vehicle policies while materializing visit sessions', async () => {
    const lnprEventModel = {
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    const visitSessionModel = {
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    const vehiclePolicyModel = {
      findOne: jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({
          _id: 'policy-1',
          tenantId: 'tenant-a',
          normalizedPlateText: 'MH12AB1234',
          mode: 'restrict',
          enabled: true,
          alertOnDetection: true,
          restrictEntry: true,
          alertTypeKey: 'lpr_restricted_vehicle',
          severity: 'high',
          notes: 'Block at gate',
        }),
      }),
    };
    const service = new LprRecognitionMaterializer(
      lnprEventModel as never,
      visitSessionModel as never,
      vehiclePolicyModel as never,
    );

    await service.materialize({
      tenantId: 'tenant-a',
      eventId: 'evt-lpr-1',
      occurredAt: '2026-06-12T00:00:00.000Z',
      cameraId: 'camera-1',
      agentId: 'agent-1',
      plateText: 'MH 12 AB 1234',
      confidence: 0.96,
    });

    expect(vehiclePolicyModel.findOne).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      normalizedPlateText: 'MH12AB1234',
      enabled: { $ne: false },
      $or: [
        { expiresAt: { $exists: false } },
        { expiresAt: null },
        { expiresAt: { $gte: 1_781_222_400_000 } },
      ],
    });
    expect(visitSessionModel.updateOne).toHaveBeenCalledWith(
      { tenantId: 'tenant-a', sourceEventId: 'evt-lpr-1' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          policyStatus: 'restrict',
          policyId: 'policy-1',
          alertOnDetection: true,
          restrictEntry: true,
          alertTypeKey: 'lpr_restricted_vehicle',
          severity: 'high',
          policyNotes: 'Block at gate',
        }),
      }),
      { upsert: true },
    );
  });

  it('rebuilds tenant visit sessions from native LNPR events with scoped clearExisting', async () => {
    const events = [
      {
        tenantId: 'tenant-a',
        sourceEventId: 'evt-1',
        ts: 1_776_384_000_000,
        cameraId: 'cam-1',
        plateText: 'MH 12 AB 1234',
      },
      {
        tenantId: 'tenant-a',
        sourceEventId: 'evt-2',
        ts: 1_776_384_001_000,
        cameraId: 'cam-1',
        plateText: 'MH 12 AB 1234',
      },
    ];
    const cursor = async function* () {
      yield* events;
    };
    const findChain = {
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockReturnThis(),
      cursor: jest.fn().mockReturnValue(cursor()),
    };
    const lnprEventModel = {
      countDocuments: jest.fn().mockResolvedValue(events.length),
      find: jest.fn().mockReturnValue(findChain),
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 0, modifiedCount: 1 }),
    };
    const visitSessionModel = {
      countDocuments: jest.fn().mockResolvedValue(1),
      deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }),
      updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1, modifiedCount: 0 }),
    };
    const service = new LprRecognitionMaterializer(
      lnprEventModel as never,
      visitSessionModel as never,
    );

    await expect(
      service.rebuildVisitSessions({
        tenantId: 'tenant-a',
        cameraId: 'cam-1',
        fromTs: 1_776_384_000_000,
        toTs: 1_776_384_002_000,
        clearExisting: true,
        batchSize: 1,
      }),
    ).resolves.toEqual({
      existingSessionCount: 1,
      eventCount: 2,
      processed: 2,
      deletedSessionCount: 1,
      skipped: false,
      requiresClearExisting: false,
    });

    expect(lnprEventModel.countDocuments).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      ts: { $gte: 1_776_384_000_000, $lte: 1_776_384_002_000 },
    });
    expect(visitSessionModel.deleteMany).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      cameraId: 'cam-1',
      entryAt: { $gte: 1_776_384_000_000, $lte: 1_776_384_002_000 },
    });
    expect(visitSessionModel.updateOne).toHaveBeenCalledTimes(2);
  });
});
