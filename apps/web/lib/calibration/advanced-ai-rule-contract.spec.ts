import {
  AiRuleCriteriaSchema,
  AiRuleMeasurementEventSchema,
  CameraCalibrationDraftInputSchema,
} from '@veyviz/shared';

const criteriaHash = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const queueCriteria = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  registryId: 'cam-reg-1',
  cameraId: 'cam-1',
  calibrationVersion: 12,
  geometryId: 'cal_poly_queue_1',
  ruleId: 'rule_queue_1',
  criteriaRevisionId: 'crit-queue-1',
  criteriaHash,
  active: true,
  enabled: true,
  intent: 'queue_zone',
  severity: 'medium',
  queueDepthThreshold: 10,
  countBehavior: 'count_latest',
  schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
} as const;

describe('advanced AI rule contracts', () => {
  it('accepts advanced calibration intents as geometry-only measurement semantics', () => {
    const draft = {
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1280,
        height: 720,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [
        {
          id: 'cal_line_lpr_gate_1',
          name: 'gate_lpr_1',
          enabled: true,
          lineType: 'lpr_gate',
          enterFrom: 'bottom',
          points: [
            { x: 0.1, y: 0.4 },
            { x: 0.8, y: 0.4 },
          ],
          rule: {
            ruleId: 'rule_lpr_gate_1',
            intent: 'lpr_gate',
            objectClass: 'vehicle',
            gateDirection: 'entry',
          },
        },
      ],
      perimeterPolygons: [
        {
          id: 'cal_poly_queue_1',
          name: 'zone_queue_1',
          enabled: true,
          areaType: 'queue',
          isStall: false,
          isCommonArea: true,
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
          ],
          rule: {
            ruleId: 'rule_queue_1',
            intent: 'queue_zone',
            objectClass: 'person',
            countBehavior: 'count_latest',
          },
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
    };

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
  });

  it('rejects policy fields in calibration geometry', () => {
    const rule = {
      ruleId: 'rule_queue_1',
      intent: 'queue_zone',
      objectClass: 'person',
      countBehavior: 'count_latest',
      queueDepthThreshold: 10,
    };

    const parsed = CameraCalibrationDraftInputSchema.safeParse({
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1280,
        height: 720,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [],
      perimeterPolygons: [
        {
          id: 'cal_poly_queue_1',
          enabled: true,
          areaType: 'queue',
          isStall: false,
          isCommonArea: true,
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
          ],
          rule,
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
    });

    expect(parsed.success).toBe(false);
  });

  it('accepts strict sidecar queue criteria and correlated queue measurement', () => {
    expect(
      AiRuleCriteriaSchema.safeParse({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'cam-reg-1',
        cameraId: 'cam-1',
        calibrationVersion: 12,
        geometryId: 'cal_poly_queue_1',
        ruleId: 'rule_queue_1',
        criteriaRevisionId: 'crit-queue-1',
        criteriaHash,
        active: true,
        enabled: true,
        intent: 'queue_zone',
        severity: 'medium',
        queueDepthThreshold: 10,
        countBehavior: 'count_latest',
        schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      }).success,
    ).toBe(true);

    expect(
      AiRuleMeasurementEventSchema.safeParse({
        kind: 'queue_data',
        tenantId: 'tenant-1',
        siteId: 'site-1',
        cameraId: 'cam-1',
        registryId: 'cam-reg-1',
        calibrationVersion: 12,
        topologyCursor: 'topo-abc',
        ruleId: 'rule_queue_1',
        geometryId: 'cal_poly_queue_1',
        intent: 'queue_zone',
        criteriaRevisionId: 'crit-queue-1',
        criteriaHash,
        eventId: 'evt-queue-1',
        occurredAt: '2026-05-26T10:00:00.000Z',
        sourceStreamName: 'analytics:queue',
        sourceMessageId: '1-0',
        agentId: 'agent-1',
        cameraName: 'Entrance Camera',
        zoneId: 'zone-1',
        zoneName: 'Entrance Zone',
        queueDepth: 11,
        occupancy: 13,
        subjectCount: 11,
        objectClass: 'person',
      }).success,
    ).toBe(true);
  });

  it('accepts count-zone sidecar criteria and correlated count measurement', () => {
    expect(
      AiRuleCriteriaSchema.safeParse({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'cam-reg-1',
        cameraId: 'cam-1',
        calibrationVersion: 12,
        geometryId: 'cal_poly_count_1',
        ruleId: 'rule_count_1',
        criteriaRevisionId: 'crit-count-1',
        criteriaHash,
        active: true,
        enabled: true,
        intent: 'count_zone',
        severity: 'low',
        countBehavior: 'count_latest',
        schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      }).success,
    ).toBe(true);

    expect(
      AiRuleMeasurementEventSchema.safeParse({
        kind: 'count_data',
        tenantId: 'tenant-1',
        siteId: 'site-1',
        cameraId: 'cam-1',
        agentId: 'agent-1',
        registryId: 'cam-reg-1',
        calibrationVersion: 12,
        topologyCursor: 'topo-count',
        ruleId: 'rule_count_1',
        geometryId: 'cal_poly_count_1',
        intent: 'count_zone',
        criteriaRevisionId: 'crit-count-1',
        criteriaHash,
        eventId: 'evt-count-1',
        occurredAt: '2026-05-26T10:00:00.000Z',
        sourceStreamName: 'analytics:count',
        sourceMessageId: '2-0',
        occupancy: 6,
        subjectCount: 6,
        objectClass: 'person',
      }).success,
    ).toBe(true);
  });

  it('rejects legacy policy fields on advanced calibration polygons', () => {
    const parsed = CameraCalibrationDraftInputSchema.safeParse({
      schemaVersion: '1',
      frame: {
        streamVariant: 'hd_ai',
        width: 1280,
        height: 720,
        rotationDegrees: 0,
        mirrored: false,
      },
      entranceLines: [],
      perimeterPolygons: [
        {
          id: 'cal_poly_dwell_1',
          enabled: true,
          areaType: 'dwell',
          isStall: false,
          isCommonArea: true,
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.4, y: 0.1 },
            { x: 0.4, y: 0.4 },
          ],
          dwellThresholdSeconds: 30,
          crowd: { enabled: true, threshold: 20 },
          rule: {
            ruleId: 'rule_dwell_1',
            intent: 'dwell_zone',
            objectClass: 'person',
          },
        },
      ],
      ignoreRegions: [],
      validationErrors: [],
    });

    expect(parsed.success).toBe(false);
  });

  it('rejects overlapping criteria schedule windows', () => {
    expect(
      AiRuleCriteriaSchema.safeParse({
        ...queueCriteria,
        schedule: {
          mode: 'windows',
          timezone: 'Asia/Kolkata',
          windows: [
            { daysOfWeek: ['mon'], startLocal: '09:00', endLocal: '12:00' },
            { daysOfWeek: ['mon'], startLocal: '11:00', endLocal: '13:00' },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it('keeps camera capability state out of immutable LPR criteria', () => {
    expect(
      AiRuleCriteriaSchema.safeParse({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'cam-reg-1',
        cameraId: 'cam-1',
        calibrationVersion: 12,
        geometryId: 'cal_line_lpr_gate_1',
        ruleId: 'rule_lpr_gate_1',
        criteriaRevisionId: 'crit-lpr-1',
        criteriaHash,
        active: true,
        enabled: true,
        intent: 'lpr_gate',
        severity: 'high',
        gateFlowRole: 'entry',
        automationAllowed: true,
        schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      }).success,
    ).toBe(true);

    expect(
      AiRuleCriteriaSchema.safeParse({
        tenantId: 'tenant-1',
        siteId: 'site-1',
        registryId: 'cam-reg-1',
        cameraId: 'cam-1',
        calibrationVersion: 12,
        geometryId: 'cal_line_lpr_gate_1',
        ruleId: 'rule_lpr_gate_1',
        criteriaRevisionId: 'crit-lpr-1',
        criteriaHash,
        active: true,
        enabled: true,
        intent: 'lpr_gate',
        severity: 'high',
        gateFlowRole: 'entry',
        automationAllowed: true,
        lnprEnabled: true,
        gateControlEnabled: true,
        schedule: { mode: 'always_active', timezone: 'Asia/Kolkata' },
      }).success,
    ).toBe(false);
  });

  it('rejects URL-like evidence references and Hub-derived decisions in AI events', () => {
    const baseQueueEvent = {
      kind: 'queue_data',
      tenantId: 'tenant-1',
      siteId: 'site-1',
      cameraId: 'cam-1',
      registryId: 'cam-reg-1',
      calibrationVersion: 12,
      topologyCursor: 'topo-abc',
      ruleId: 'rule_queue_1',
      geometryId: 'cal_poly_queue_1',
      intent: 'queue_zone',
      criteriaHash,
      eventId: 'evt-queue-1',
      occurredAt: '2026-05-26T10:00:00.000Z',
      sourceStreamName: 'analytics:queue',
      sourceMessageId: '1-0',
      queueDepth: 11,
      occupancy: 13,
      subjectCount: 11,
      objectClass: 'person',
    } as const;

    expect(
      AiRuleMeasurementEventSchema.safeParse({
        ...baseQueueEvent,
        evidenceRefs: { frameRefId: 's3://tenant-bucket/frame.jpg' },
      }).success,
    ).toBe(false);

    expect(
      AiRuleMeasurementEventSchema.safeParse({
        ...baseQueueEvent,
        gateDecision: 'open',
      }).success,
    ).toBe(false);
  });
});
