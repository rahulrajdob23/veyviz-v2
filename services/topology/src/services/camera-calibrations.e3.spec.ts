/* eslint-disable @typescript-eslint/no-explicit-any */
import { CameraCalibrationDraftInputSchema, CameraCalibrationSchema } from '@veyviz/shared/dist/domain/camera-calibration';
import type { DrawingRuntimeCapabilitiesV2 } from '@veyviz/shared/dist/domain/measurement-v2';
import { CameraCalibrationsService } from './camera-calibrations.service';
import { DrawingRevisionsService } from './drawing-revisions.service';

const tenantId = 'tenant', registryId = 'camera';
const stamp = '2026-11-02T01:00:00.000Z';
const reviewed = { expectedDraftUpdatedAt: stamp, publishRequestId: 'reviewed-publication' };
const capabilities: DrawingRuntimeCapabilitiesV2 = {
  schemaVersion: 2, tenantId, evaluatorVersion: 'scalar-v2-1', available: true,
  supportedMeasurementKinds: ['queue_depth'], supportedPredicates: ['queue_depth'],
};
function payload() {
  const binding = { measurementBindingId: 'queue', geometryId: 'area', measurementKind: 'queue_depth', intent: 'queue_zone',
    objectClass: 'person', requiredCapabilities: [], currentAnalyticsEnabled: true, historyAnalyticsEnabled: true,
    siteOccupancyContribution: false, freshnessThresholdSeconds: 30, enabled: true };
  return CameraCalibrationDraftInputSchema.parse({
    frame: { streamVariant: 'hd_ai', width: 1920, height: 1080, rotationDegrees: 0, mirrored: false },
    perimeterPolygons: [{ id: 'area', areaType: 'queue', points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.1 }, { x: 0.8, y: 0.8 }],
      rule: { ruleId: 'queue-rule', intent: 'queue_zone' } }],
    drawingRuleSet: { schemaVersion: '2', bindings: [binding, { ...binding, measurementBindingId: 'occupancy', measurementKind: 'occupancy' }], rules: [] },
  });
}
function query(read: () => any) {
  return { session: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis(), lean: jest.fn().mockReturnThis(), exec: jest.fn(async () => structuredClone(read())) };
}
function fixture(readScopedCapabilities?: jest.Mock) {
  const camera = { id: registryId, tenantId, cameraId: 'explicit-camera-ref', agentId: 'agent', siteId: 'site' };
  const state: any = {
    draft: { ...payload(), ...camera, id: 'camera:calibration:draft', registryId, status: 'draft',
      createdAt: new Date(stamp), updatedAt: new Date(stamp), createdBy: 'author', updatedBy: 'author' },
    published: { ...payload(), ...camera, id: 'camera:calibration:v7', registryId, status: 'published', calibrationVersion: 7,
      createdAt: new Date(stamp), updatedAt: new Date(stamp), publishedAt: new Date(stamp) },
    transaction: false, beforeDiagnostic: undefined,
  };
  state.published.drawingRuleSet.bindings.splice(1, 1); // Independently approved queue work remains live.
  const model = {
    findOne: jest.fn((filter: any) => query(() => filter['reviewedPublication.publishRequestId']
      ? state.published.reviewedPublication?.publishRequestId === filter['reviewedPublication.publishRequestId'] ? state.published : null
      : filter.status === 'draft' ? state.draft : state.published)),
    findOneAndUpdate: jest.fn((filter: any, update: any) => query(() => {
      if (filter.status === 'draft') { Object.assign(state.draft, update.$set); return state.draft; }
      if (filter.id.endsWith(':draft')) { state.draft = update; return state.draft; }
      state.published = update; return state.published;
    })),
    updateOne: jest.fn((filter: any, update: any, options: any) => ({ exec: jest.fn(async () => {
      if (update.$set.validationErrors) {
        expect(state.transaction).toBe(false);
        expect(options).toEqual({ timestamps: false });
        await state.beforeDiagnostic?.();
        if (filter.tenantId !== tenantId || filter.registryId !== registryId || filter.id !== state.draft.id ||
          filter.status !== 'draft' || filter.updatedAt.getTime() !== state.draft.updatedAt.getTime() ||
          (typeof filter.lastPublishedRequestId === 'string' ? filter.lastPublishedRequestId !== state.draft.lastPublishedRequestId : state.draft.lastPublishedRequestId !== undefined) ||
          (typeof filter.lastPublishedDraftUpdatedAt === 'string' ? filter.lastPublishedDraftUpdatedAt !== state.draft.lastPublishedDraftUpdatedAt : state.draft.lastPublishedDraftUpdatedAt !== undefined)) return { modifiedCount: 0 };
        state.draft.validationErrors = structuredClone(update.$set.validationErrors);
      }
      return { modifiedCount: 1 };
    }) })),
  };
  const revisions = Object.create(DrawingRevisionsService.prototype) as DrawingRevisionsService;
  revisions.readRuntimeCapabilities = jest.fn(async () => capabilities);
  if (readScopedCapabilities) Object.assign(revisions, { delivery: { readCapabilities: readScopedCapabilities } });
  revisions.publishCalibrationRuleSet = jest.fn(async () => ({ projectionSeq: 8 }) as any);
  const outbox = { withTransaction: jest.fn(async (_label: string, operation: any) => {
    state.transaction = true;
    try { return await operation('session'); } finally { state.transaction = false; }
  }), appendCameraCalibrationUpsert: jest.fn() };
  const service = new CameraCalibrationsService(model as any, { findOne: () => query(() => camera) } as any,
    { assertFrameReference: jest.fn() } as any, outbox as any,
    { deactivateForCalibration: jest.fn() } as any, undefined, undefined, revisions, undefined,
    { assertActive: jest.fn() } as any);
  return { service, state, model, outbox, revisions };
}

describe('E3 persistent commissioning publication boundary', () => {
  const flagNames = ['MEASUREMENT_V2_INGEST_ENABLED', 'MEASUREMENT_V2_RULE_ENGINE_MODE', 'MEASUREMENT_V2_TENANT_ALLOWLIST'];
  let previous: (string | undefined)[];
  beforeEach(() => {
    previous = flagNames.map((key) => process.env[key]);
    process.env.MEASUREMENT_V2_INGEST_ENABLED = 'true'; process.env.MEASUREMENT_V2_RULE_ENGINE_MODE = 'active';
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = tenantId;
  });
  afterEach(() => flagNames.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; }));

  function scopedCrossingFixture(authorizedRegistryId: string) {
    process.env.MEASUREMENT_V2_TENANT_ALLOWLIST = 'other-active-tenant';
    const readScopedCapabilities = jest.fn().mockResolvedValue({
      ...capabilities, available: false, acquisitionAvailable: true, ruleEvaluationAvailable: false,
      supportedMeasurementKinds: ['line_crossing'], supportedPredicates: [],
      exactCrossingScope: { registryId: authorizedRegistryId, boundaryIds: ['door'] },
    });
    const f = fixture(readScopedCapabilities);
    const base = payload();
    const crossing = CameraCalibrationDraftInputSchema.parse({
      ...base,
      perimeterPolygons: [],
      entranceLines: [{ id: 'door', lineType: 'entrance', enterFrom: 'left',
        points: [{ x: 0.1, y: 0.5 }, { x: 0.8, y: 0.5 }],
        rule: { ruleId: 'door-rule', intent: 'entry_line', objectClass: 'person' } }],
      drawingRuleSet: {
        schemaVersion: '2',
        bindings: [{ ...base.drawingRuleSet!.bindings[0], measurementBindingId: 'door-count',
          geometryId: 'door', measurementKind: 'line_crossing', intent: 'entry_line' }],
        rules: [{
          ruleId: 'door-rule', name: 'Disabled incident rule', geometryId: 'door',
          measurementBindingIds: ['door-count'], enabled: false, reviewStatus: 'review_required',
          condition: { operator: 'all', predicates: [
            { predicate: 'line_crossing_count', comparison: 'gte', value: 1, direction: 'either', rollingIntervalSeconds: 60 },
          ] },
          schedule: { mode: 'always_active', timezone: 'UTC', windows: [] },
          episodePolicy: { clearDurationSeconds: 0, cooldownSeconds: 0, evidenceLossGraceSeconds: 0 },
        }],
      },
    });
    Object.assign(f.state.draft, crossing);
    return { ...f, readScopedCapabilities };
  }

  it('publishes a count-only crossing with the disabled incident predicate kept as a warning', async () => {
    const f = scopedCrossingFixture(registryId);
    const result = await f.service.publishDraft(tenantId, registryId, { actorId: 'human' }, undefined, reviewed);

    expect(f.readScopedCapabilities).toHaveBeenCalledWith(tenantId, registryId);
    expect(result.data.calibrationVersion).toBe(8);
    expect(result.data.drawingRuleSet).toMatchObject({
      bindings: [{ measurementBindingId: 'door-count', enabled: true }],
      rules: [{ ruleId: 'door-rule', enabled: false }],
    });
    expect(result.data.validationErrors).toEqual([
      expect.objectContaining({ code: 'drawing_predicate_unsupported', severity: 'warning' }),
    ]);
    expect(f.revisions.publishCalibrationRuleSet).toHaveBeenCalledTimes(1);
    expect(f.outbox.appendCameraCalibrationUpsert).toHaveBeenCalledTimes(1);
  });

  it('rejects the same saved crossing when the granted acquisition is for a different camera', async () => {
    const f = scopedCrossingFixture('other-camera');
    await expect(f.service.publishDraft(tenantId, registryId, { actorId: 'human' }, undefined, reviewed))
      .rejects.toMatchObject({ status: 503 });

    expect(f.readScopedCapabilities).toHaveBeenCalledWith(tenantId, registryId);
    expect(f.state.draft.validationErrors).toEqual([
      expect.objectContaining({ code: 'drawing_handoff_disabled', severity: 'error' }),
    ]);
    expect(f.revisions.publishCalibrationRuleSet).not.toHaveBeenCalled();
    expect(f.outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('persists the exact blocked reason after transaction rejection and preserves separately approved work and audit', async () => {
    const f = fixture(), beforePublished = JSON.stringify(f.state.published), beforeDraft = structuredClone(f.state.draft);
    await expect(f.service.publishDraft(tenantId, registryId, { actorId: 'human' }, undefined, reviewed))
      .rejects.toMatchObject({ response: { reason: 'unsupported_evidence' } });
    expect(f.state.draft.validationErrors).toEqual([expect.objectContaining({ code: 'drawing_measurement_unsupported', severity: 'error',
      path: ['drawingRuleSet', 'bindings', '1', 'measurementKind'] })]);
    expect(JSON.stringify(f.state.published)).toBe(beforePublished);
    expect(f.state.draft.drawingRuleSet).toEqual(beforeDraft.drawingRuleSet);
    expect(f.state.draft.updatedAt).toEqual(beforeDraft.updatedAt);
    expect(f.state.draft.updatedBy).toBe('author');
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.revisions.publishCalibrationRuleSet).not.toHaveBeenCalled();
    expect(f.outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it.each([null, { ...capabilities, available: false }])('persists unavailable owner proof without inventing health ready', async (current) => {
    const f = fixture(); (f.revisions.readRuntimeCapabilities as jest.Mock).mockResolvedValue(current);
    await expect(f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed)).rejects.toMatchObject({ status: 503 });
    expect(f.state.draft.validationErrors).toEqual([expect.objectContaining({ code: 'drawing_runtime_unavailable' })]);
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
    expect(f.outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('rechecks current capabilities and clears old owner errors automatically on recovery, preserving strict old DTO shape', async () => {
    const f = fixture();
    await f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed).catch(() => undefined);
    (f.revisions.readRuntimeCapabilities as jest.Mock).mockResolvedValue({ ...capabilities, supportedMeasurementKinds: ['queue_depth', 'occupancy'] });
    const result = await f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed);
    expect(result.data.calibrationVersion).toBe(8);
    expect(f.state.draft.validationErrors).toEqual([]);
    expect(f.state.draft.updatedAt.toISOString()).toBe(stamp);
    expect(f.state.draft.updatedBy).toBe('author');
    expect(CameraCalibrationSchema.safeParse(result.data).success).toBe(true);
    expect(result.data.validationErrors).toEqual([]);
    expect(f.revisions.publishCalibrationRuleSet).toHaveBeenCalledTimes(1);
  });

  it('lets a concurrent human edit win the diagnostic CAS without overwriting its reason, configuration, or stamp', async () => {
    const f = fixture();
    f.state.beforeDiagnostic = () => {
      f.state.draft.updatedAt = new Date('2026-11-02T02:00:00Z'); f.state.draft.updatedBy = 'second-human';
      f.state.draft.validationErrors = [{ code: 'human_review', message: 'New geometry review', severity: 'warning' }];
      f.state.draft.drawingRuleSet.bindings[1].enabled = false;
    };
    await expect(f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed)).rejects.toMatchObject({ response: { reason: 'unsupported_evidence' } });
    expect(f.state.draft.validationErrors[0].code).toBe('human_review');
    expect(f.state.draft.drawingRuleSet.bindings[1].enabled).toBe(false);
    expect(f.state.draft.updatedBy).toBe('second-human');
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('requires explicit user disablement before publishing the otherwise supported sibling from this edit', async () => {
    const f = fixture(); f.state.draft.drawingRuleSet.bindings[1].enabled = false;
    const result = await f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed);
    expect(result.data.calibrationVersion).toBe(8);
    const publishedRules = result.data.drawingRuleSet;
    if (!publishedRules) throw new Error('Published Drawing bindings are required');
    expect(publishedRules.bindings.map(binding => binding.enabled)).toEqual([true, false]);
    expect(result.data.validationErrors).toEqual([expect.objectContaining({ code: 'drawing_measurement_unsupported', severity: 'warning' })]);
  });

  it('fences delayed rejected A after successful B publishes at the exact same draft wall-clock stamp', async () => {
    const f = fixture();
    let pause!: () => void, resume!: () => void;
    const paused = new Promise<void>((resolve) => { pause = resolve; });
    const resumed = new Promise<void>((resolve) => { resume = resolve; });
    f.state.beforeDiagnostic = async () => { pause(); await resumed; };
    const rejectedA = f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed).catch((error) => error);
    await paused;
    (f.revisions.readRuntimeCapabilities as jest.Mock).mockResolvedValue({ ...capabilities, supportedMeasurementKinds: ['queue_depth', 'occupancy'] });
    const publishedB = await f.service.publishDraft(tenantId, registryId, {}, undefined,
      { ...reviewed, publishRequestId: 'later-successful-publication' });
    expect(publishedB.data.calibrationVersion).toBe(8);
    expect(f.state.draft.updatedAt.toISOString()).toBe(stamp); // A timestamp-only fence would match.
    resume();
    expect(await rejectedA).toMatchObject({ response: { reason: 'unsupported_evidence' } });
    expect(f.state.draft.validationErrors).toEqual([]);
    expect(f.state.draft.lastPublishedRequestId).toBe('later-successful-publication');
  });

  it('advances a human edit stamp when the clock collides and prevents delayed rejected A overwriting that edit', async () => {
    const f = fixture();
    let pause!: () => void, resume!: () => void;
    const paused = new Promise<void>((resolve) => { pause = resolve; });
    const resumed = new Promise<void>((resolve) => { resume = resolve; });
    f.state.beforeDiagnostic = async () => { pause(); await resumed; };
    const rejectedA = f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed).catch((error) => error);
    await paused;
    jest.useFakeTimers(); jest.setSystemTime(new Date(stamp));
    try {
      const edit = payload();
      if (!edit.drawingRuleSet) throw new Error('Fixture requires canonical Drawing bindings');
      edit.drawingRuleSet.bindings[1].enabled = false;
      await f.service.saveDraft(tenantId, registryId, { ...edit, expectedDraftUpdatedAt: stamp }, { actorId: 'second-human' });
      expect(f.state.draft.updatedAt.getTime()).toBe(Date.parse(stamp) + 1);
      expect(f.state.draft.updatedBy).toBe('second-human');
      resume(); await rejectedA;
      expect(f.state.draft.validationErrors).toEqual([expect.objectContaining({ severity: 'warning' })]);
      expect(f.state.draft.drawingRuleSet.bindings[1].enabled).toBe(false);
    } finally { resume(); jest.useRealTimers(); }
  });

  it('returns an immutable publication replay without a fresh capability read or any diagnostic/configuration write', async () => {
    const f = fixture(); f.state.draft.drawingRuleSet.bindings[1].enabled = false;
    const first = await f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed);
    jest.clearAllMocks(); (f.revisions.readRuntimeCapabilities as jest.Mock).mockResolvedValue(null);
    const replay = await f.service.publishDraft(tenantId, registryId, {}, undefined, reviewed);
    expect(replay).toEqual(first);
    expect(f.revisions.readRuntimeCapabilities).not.toHaveBeenCalled();
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled(); expect(f.model.updateOne).not.toHaveBeenCalled();
    expect(f.outbox.appendCameraCalibrationUpsert).not.toHaveBeenCalled();
  });

  it('persists diagnostics on draft save and treats an exact stale body replay as unchanged despite owner diagnostics', async () => {
    const f = fixture();
    const input = { ...payload(), expectedDraftUpdatedAt: stamp };
    const result = await f.service.saveDraft(tenantId, registryId, input, { actorId: 'author' });
    expect(result.data.validationErrors[0].code).toBe('drawing_measurement_unsupported');
    const saved = JSON.stringify(f.state.draft); jest.clearAllMocks();
    const replay = await f.service.saveDraft(tenantId, registryId, input, { actorId: 'retry-actor' });
    expect(replay.data).toEqual(result.data); expect(JSON.stringify(f.state.draft)).toBe(saved);
    expect(f.model.findOneAndUpdate).not.toHaveBeenCalled(); expect(f.revisions.readRuntimeCapabilities).not.toHaveBeenCalled();
  });
});
