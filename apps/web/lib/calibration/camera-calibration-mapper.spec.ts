import { CameraCalibrationDraftInputSchema } from '@veyviz/shared';
import { createDrawingRuleSet, addDrawingRule } from './drawing-rule-set-editor';
import {
  buildTemporaryCalibrationFrame,
  buildCalibrationFrameCreateInput,
  cameraCalibrationToRois,
  frameRecordToCalibrationFrame,
  roisToCameraCalibrationDraft,
  type CapturedCalibrationFrame,
  type CalibrationRoi,
} from './camera-calibration-mapper';

describe('camera calibration ROI mapper', () => {
  const frame = {
    streamVariant: 'sd' as const,
    width: 1280,
    height: 720,
    rotationDegrees: 0 as const,
    mirrored: false,
    capturedAt: '2026-04-28T00:00:00.000Z',
  };

  it('maps one shared geometry and the entire independent rule/binding draft without dropping unselected values', () => {
    const geometry: CalibrationRoi = {
      id: 'shared-queue',
      type: 'polygon',
      intent: 'queue_zone',
      name: 'Shared queue',
      points: [
        { x: 0.1, y: 0.1 },
        { x: 0.6, y: 0.1 },
        { x: 0.6, y: 0.6 },
      ],
      measurementTarget: { floorId: 'floor-1', zoneId: 'zone-1' },
    };
    let sequence = 0;
    let set = createDrawingRuleSet(geometry, 'Asia/Kolkata', () => String(++sequence));
    set = addDrawingRule(set, geometry, 'Asia/Kolkata', () => String(++sequence), 'occupancy');
    set.rules[0].episodePolicy.cooldownSeconds = 300;
    set.rules[1].condition = {
      operator: 'any',
      predicates: [{ predicate: 'occupancy_count', comparison: 'gt', value: 33 }],
    };
    set.rules[1].alertTypeKey = 'crowd_alert';
    set.bindings[1].historyAnalyticsEnabled = true;
    const draft = CameraCalibrationDraftInputSchema.parse(
      roisToCameraCalibrationDraft([geometry], frame, set),
    );
    const cold = JSON.parse(JSON.stringify(draft));
    expect(cold.perimeterPolygons).toHaveLength(1);
    expect(cold.drawingRuleSet).toEqual(set);
    expect(cameraCalibrationToRois(cold)[0].measurementTarget).toEqual(geometry.measurementTarget);
    expect(
      roisToCameraCalibrationDraft(cameraCalibrationToRois(cold), frame, cold.drawingRuleSet)
        .drawingRuleSet,
    ).toEqual(set);
  });

  it('maps ROI lines into entrance lines', () => {
    const rois: CalibrationRoi[] = [
      {
        id: 'line-main-entry',
        type: 'line',
        name: 'Main Entry',
        color: '#00bcd4',
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.9, y: 0.2 },
          { x: 0.5, y: 0.5 },
        ],
      },
      {
        id: 'line-incomplete',
        type: 'line',
        points: [{ x: 0.1, y: 0.2 }],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.entranceLines).toEqual([
      {
        id: 'line-main-entry',
        name: 'Main Entry',
        enabled: true,
        lineType: 'generic_counter',
        enterFrom: 'bottom',
        isMallEntry: false,
        isFloorEntry: false,
        isPassage: false,
        isStallEntry: false,
        points: [
          { x: 0.1, y: 0.2 },
          { x: 0.9, y: 0.2 },
        ],
      },
    ]);
    expect(draft.perimeterPolygons).toEqual([]);
  });

  it('maps configured entrance lines into entrance calibration metadata', () => {
    const rois: CalibrationRoi[] = [
      {
        id: 'main-entrance-line',
        type: 'line',
        name: 'Main Entrance',
        lineType: 'entrance',
        enterFrom: 'bottom',
        points: [
          { x: 0.2, y: 0.8 },
          { x: 0.8, y: 0.8 },
        ],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.entranceLines[0]).toMatchObject({
      lineType: 'entrance',
      enterFrom: 'bottom',
      isMallEntry: false,
      isFloorEntry: false,
      isPassage: false,
      isStallEntry: false,
    });
  });

  it('maps configured passage and exit lines into their calibration metadata', () => {
    const rois: CalibrationRoi[] = [
      {
        id: 'passage-line',
        type: 'line',
        lineType: 'passage',
        enterFrom: 'left',
        points: [
          { x: 0.3, y: 0.1 },
          { x: 0.3, y: 0.9 },
        ],
      },
      {
        id: 'exit-line',
        type: 'line',
        lineType: 'exit',
        enterFrom: 'top',
        points: [
          { x: 0.4, y: 0.1 },
          { x: 0.4, y: 0.9 },
        ],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.entranceLines).toEqual([
      expect.objectContaining({
        lineType: 'passage',
        enterFrom: 'left',
        isMallEntry: false,
        isPassage: true,
      }),
      expect.objectContaining({
        lineType: 'exit',
        enterFrom: 'top',
        isMallEntry: false,
        isPassage: false,
      }),
    ]);
  });

  it('maps ROI polygons into perimeter polygons', () => {
    const rois: CalibrationRoi[] = [
      {
        id: 'food-court',
        type: 'polygon',
        name: 'Food Court',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.9, y: 0.1 },
          { x: 0.8, y: 0.8 },
          { x: 0.2, y: 0.8 },
        ],
      },
      {
        id: 'too-short',
        type: 'polygon',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.2, y: 0.2 },
        ],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.perimeterPolygons).toEqual([
      {
        id: 'food-court',
        name: 'Food Court',
        enabled: true,
        areaType: 'generic_zone',
        isStall: false,
        isCommonArea: true,
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.9, y: 0.1 },
          { x: 0.8, y: 0.8 },
          { x: 0.2, y: 0.8 },
        ],
      },
    ]);
    expect(draft.entranceLines).toEqual([]);
  });

  it('maps core AI rule intents into calibration metadata and ignore regions', () => {
    const rois = [
      {
        id: 'main-entry',
        type: 'line',
        name: 'Main Entry',
        intent: 'entry_line',
        objectClass: 'person',
        countBehavior: 'count_in',
        enterFrom: 'bottom',
        points: [
          { x: 0.1, y: 0.8 },
          { x: 0.9, y: 0.8 },
        ],
      },
      {
        id: 'lobby-count',
        type: 'polygon',
        name: 'Lobby Count',
        intent: 'count_zone',
        objectClass: 'person',
        countBehavior: 'count_latest',
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.8, y: 0.8 },
        ],
      },
      {
        id: 'glass-reflection',
        type: 'polygon',
        name: 'Glass Reflection',
        intent: 'ignore_region',
        objectClass: 'any',
        countBehavior: 'none',
        points: [
          { x: 0.01, y: 0.01 },
          { x: 0.15, y: 0.01 },
          { x: 0.15, y: 0.2 },
        ],
      },
    ] as unknown as CalibrationRoi[];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.entranceLines).toEqual([
      expect.objectContaining({
        id: 'main-entry',
        name: 'Main Entry',
        lineType: 'entrance',
        enterFrom: 'bottom',
        rule: {
          ruleId: 'rule_main-entry',
          intent: 'entry_line',
          objectClass: 'person',
          countBehavior: 'count_in',
        },
      }),
    ]);
    expect(draft.perimeterPolygons).toEqual([
      expect.objectContaining({
        id: 'lobby-count',
        name: 'Lobby Count',
        areaType: 'generic_zone',
        rule: {
          ruleId: 'rule_lobby-count',
          intent: 'count_zone',
          objectClass: 'person',
          countBehavior: 'count_latest',
        },
      }),
    ]);
    expect(draft.ignoreRegions).toEqual([
      expect.objectContaining({
        id: 'glass-reflection',
        name: 'Glass Reflection',
        rule: {
          ruleId: 'rule_glass-reflection',
          intent: 'ignore_region',
        },
      }),
    ]);
  });

  it('keeps the operator rule name and Alert Type together through publication mapping', () => {
    const rois: CalibrationRoi[] = [
      {
        id: 'queue-west',
        type: 'polygon',
        name: 'West lobby queue',
        intent: 'queue_zone',
        alertTypeKey: 'lobby_queue',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.8, y: 0.1 },
          { x: 0.8, y: 0.8 },
        ],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);
    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.perimeterPolygons[0]).toMatchObject({
      name: 'West lobby queue',
      rule: { ruleId: 'rule_queue-west', alertTypeKey: 'lobby_queue' },
    });
    expect(cameraCalibrationToRois(draft)[0]).toMatchObject({
      name: 'West lobby queue',
      alertTypeKey: 'lobby_queue',
    });
  });

  it('preserves an explicit legacy Alert Type clear marker through Drawing mapping', () => {
    const rois: CalibrationRoi[] = [
      {
        id: 'queue-west',
        type: 'polygon',
        name: 'West lobby queue',
        intent: 'queue_zone',
        alertTypeKey: null,
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.8, y: 0.1 },
          { x: 0.8, y: 0.8 },
        ],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);
    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.perimeterPolygons[0].rule).toMatchObject({ alertTypeKey: null });
    expect(cameraCalibrationToRois(draft)[0].alertTypeKey).toBeNull();
  });

  it('maps advanced AI rule geometry while keeping thresholds in the criteria sidecar', () => {
    const rois = [
      {
        id: 'queue-zone',
        type: 'polygon',
        name: 'Queue Zone',
        intent: 'queue_zone',
        objectClass: 'person',
        countBehavior: 'count_latest',
        dwellThresholdSeconds: 30,
        crowdThreshold: 10,
        points: [
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.2 },
          { x: 0.8, y: 0.8 },
        ],
      },
      {
        id: 'dwell-zone',
        type: 'polygon',
        name: 'Dwell Zone',
        intent: 'dwell_zone',
        objectClass: 'person',
        dwellThresholdSeconds: 45,
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.5, y: 0.1 },
          { x: 0.5, y: 0.6 },
        ],
      },
      {
        id: 'restricted-zone',
        type: 'polygon',
        name: 'Restricted Zone',
        intent: 'restricted_zone',
        objectClass: 'person',
        points: [
          { x: 0.12, y: 0.12 },
          { x: 0.32, y: 0.12 },
          { x: 0.32, y: 0.42 },
        ],
      },
      {
        id: 'lpr-gate-east',
        type: 'line',
        name: 'LPR Gate East',
        intent: 'lpr_gate',
        objectClass: 'vehicle',
        points: [
          { x: 0.15, y: 0.72 },
          { x: 0.55, y: 0.72 },
        ],
      },
    ] as unknown as CalibrationRoi[];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);
    expect(draft.entranceLines).toEqual([
      expect.objectContaining({
        id: 'lpr-gate-east',
        lineType: 'lpr_gate',
        rule: {
          ruleId: 'rule_lpr-gate-east',
          intent: 'lpr_gate',
          objectClass: 'vehicle',
          gateDirection: 'bidirectional',
        },
      }),
    ]);
    expect(draft.perimeterPolygons).toEqual([
      expect.objectContaining({
        id: 'queue-zone',
        areaType: 'generic_zone',
        rule: {
          ruleId: 'rule_queue-zone',
          intent: 'queue_zone',
          objectClass: 'person',
          countBehavior: 'count_latest',
        },
      }),
      expect.objectContaining({
        id: 'dwell-zone',
        areaType: 'generic_zone',
        rule: {
          ruleId: 'rule_dwell-zone',
          intent: 'dwell_zone',
          objectClass: 'person',
        },
      }),
      expect.objectContaining({
        id: 'restricted-zone',
        areaType: 'generic_zone',
        rule: {
          ruleId: 'rule_restricted-zone',
          intent: 'restricted_zone',
          objectClass: 'person',
        },
      }),
    ]);
    expect(draft.perimeterPolygons[0]).not.toHaveProperty('dwellThresholdSeconds');
    expect(draft.perimeterPolygons[0]).not.toHaveProperty('crowd');
    expect(draft.perimeterPolygons[1]).not.toHaveProperty('dwellThresholdSeconds');
    expect(draft.perimeterPolygons[1]).not.toHaveProperty('crowd');

    expect(
      cameraCalibrationToRois({
        entranceLines: draft.entranceLines,
        perimeterPolygons: draft.perimeterPolygons,
      }),
    ).toEqual([
      expect.objectContaining({
        id: 'lpr-gate-east',
        intent: 'lpr_gate',
        objectClass: 'vehicle',
      }),
      expect.objectContaining({
        id: 'queue-zone',
        intent: 'queue_zone',
        objectClass: 'person',
        countBehavior: 'count_latest',
      }),
      expect.objectContaining({
        id: 'dwell-zone',
        intent: 'dwell_zone',
        objectClass: 'person',
      }),
      expect.objectContaining({
        id: 'restricted-zone',
        intent: 'restricted_zone',
        objectClass: 'person',
      }),
    ]);
  });

  it('rejects mismatched AI rule intent metadata for geometry type', () => {
    const invalidLineDraft = {
      schemaVersion: '1',
      frame,
      entranceLines: [
        {
          id: 'line-1',
          enabled: true,
          lineType: 'entrance',
          enterFrom: 'bottom',
          points: [
            { x: 0.1, y: 0.2 },
            { x: 0.9, y: 0.2 },
          ],
          rule: {
            ruleId: 'rule-wrong',
            intent: 'count_zone',
            objectClass: 'person',
            countBehavior: 'count_latest',
          },
        },
      ],
      perimeterPolygons: [],
      ignoreRegions: [],
    };
    const invalidIgnoreDraft = {
      schemaVersion: '1',
      frame,
      entranceLines: [],
      perimeterPolygons: [],
      ignoreRegions: [
        {
          id: 'ignore-1',
          enabled: true,
          points: [
            { x: 0.1, y: 0.2 },
            { x: 0.9, y: 0.2 },
            { x: 0.9, y: 0.8 },
          ],
          rule: {
            ruleId: 'rule-ignore',
            intent: 'ignore_region',
            objectClass: 'any',
            countBehavior: 'none',
          },
        },
      ],
    };

    expect(CameraCalibrationDraftInputSchema.safeParse(invalidLineDraft).success).toBe(false);
    expect(CameraCalibrationDraftInputSchema.safeParse(invalidIgnoreDraft).success).toBe(false);
  });

  it('converts existing calibration geometry back into display ROIs', () => {
    const rois = cameraCalibrationToRois({
      entranceLines: [
        {
          id: 'cal_line_main',
          isMallEntry: false,
          isFloorEntry: false,
          isPassage: false,
          isStallEntry: false,
          name: 'Main Entry',
          enabled: true,
          lineType: 'entrance',
          enterFrom: 'bottom',
          points: [
            { x: 0.2, y: 0.3 },
            { x: 0.7, y: 0.3 },
          ],
        },
      ],
      perimeterPolygons: [
        {
          id: 'cal_poly_zone',
          isStall: false,
          isCommonArea: false,
          name: 'Zone A',
          enabled: true,
          areaType: 'custom',
          points: [
            { x: 0.1, y: 0.1 },
            { x: 0.9, y: 0.1 },
            { x: 0.9, y: 0.9 },
          ],
        },
      ],
    });

    expect(rois).toEqual([
      {
        id: 'cal_line_main',
        isMallEntry: false,
        isFloorEntry: false,
        isPassage: false,
        isStallEntry: false,
        type: 'line',
        name: 'Main Entry',
        enabled: true,
        lineType: 'entrance',
        enterFrom: 'bottom',
        intent: 'entry_line',
        objectClass: 'person',
        countBehavior: 'count_in',
        color: '#22c55e',
        points: [
          { x: 0.2, y: 0.3 },
          { x: 0.7, y: 0.3 },
        ],
      },
      {
        id: 'cal_poly_zone',
        isStall: false,
        isCommonArea: false,
        type: 'polygon',
        name: 'Zone A',
        enabled: true,
        areaType: 'custom',
        color: '#22c55e',
        points: [
          { x: 0.1, y: 0.1 },
          { x: 0.9, y: 0.1 },
          { x: 0.9, y: 0.9 },
        ],
      },
    ]);
  });

  it('roundtrips calibration line purpose and direction through ROI draft mapping', () => {
    const rois = cameraCalibrationToRois({
      entranceLines: [
        {
          id: 'cal_line_entry',
          name: 'Door Line',
          enabled: true,
          lineType: 'entrance',
          enterFrom: 'right',
          isMallEntry: true,
          isFloorEntry: false,
          isPassage: false,
          isStallEntry: false,
          points: [
            { x: 0.2, y: 0.2 },
            { x: 0.8, y: 0.2 },
          ],
        },
      ],
      perimeterPolygons: [],
    });

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(draft.entranceLines).toEqual([
      expect.objectContaining({
        id: 'cal_line_entry',
        name: 'Door Line',
        lineType: 'entrance',
        enterFrom: 'right',
        isMallEntry: true,
        rule: {
          ruleId: 'rule_cal_line_entry',
          intent: 'entry_line',
          objectClass: 'person',
          countBehavior: 'count_in',
        },
      }),
    ]);
  });

  it('persists optional counting schedule on entry and exit line rules', () => {
    const lineSchedule = {
      mode: 'windows' as const,
      timezone: 'Asia/Calcutta',
      windows: [
        {
          daysOfWeek: [...(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const)],
          startLocal: '09:00',
          endLocal: '21:00',
        },
      ],
    };
    const rois: Array<
      CalibrationRoi & {
        lineSchedule?: typeof lineSchedule;
      }
    > = [
      {
        id: 'line-main-entry',
        type: 'line',
        name: 'Main Entry',
        enabled: true,
        lineType: 'entrance',
        enterFrom: 'bottom',
        intent: 'entry_line',
        objectClass: 'person',
        countBehavior: 'count_in',
        lineSchedule,
        points: [
          { x: 0.2, y: 0.3 },
          { x: 0.8, y: 0.3 },
        ],
      },
    ];

    const draft = roisToCameraCalibrationDraft(rois, frame);

    expect(draft.entranceLines[0]?.rule).toMatchObject({
      ruleId: 'rule_line-main-entry',
      intent: 'entry_line',
      countBehavior: 'count_in',
      schedule: lineSchedule,
    });
    expect(CameraCalibrationDraftInputSchema.safeParse(draft).success).toBe(true);

    const roundtrip = cameraCalibrationToRois({
      entranceLines: draft.entranceLines,
      perimeterPolygons: [],
    });

    expect(roundtrip[0]).toMatchObject({
      id: 'line-main-entry',
      intent: 'entry_line',
      lineSchedule,
    });
  });

  it('preserves all physical classifications, disabled geometry, rule identities and polygon metadata through editing', () => {
    const points = [
      { x: 0.1, y: 0.1 },
      { x: 0.8, y: 0.1 },
      { x: 0.8, y: 0.8 },
    ];
    const draft = CameraCalibrationDraftInputSchema.parse({
      schemaVersion: '1',
      frame,
      entranceLines: ['isMallEntry', 'isFloorEntry', 'isPassage', 'isStallEntry'].map(
        (field, index) => ({
          id: `Legacy.Door:${index}`,
          name: 'Staff door',
          enabled: false,
          lineType: 'entrance',
          enterFrom: 'right',
          [field]: true,
          measurementTarget: { floorId: 'floor-a', zoneId: 'store-a' },
          points: points.slice(0, 2),
          priority: index,
          rule: {
            ruleId: `Rule.Exact:${index}`,
            intent: 'entry_line',
            objectClass: 'person',
            countBehavior: 'count_net',
          },
        }),
      ),
      perimeterPolygons: [
        {
          id: 'Zone.Mixed:ID',
          enabled: false,
          areaType: 'crowd',
          isStall: true,
          isCommonArea: false,
          priority: 2,
          crowd: { enabled: true, threshold: 5 },
          dwellThresholdSeconds: 30,
          points,
          rule: {
            ruleId: 'Rule.Zone:ID',
            intent: 'count_zone',
            objectClass: 'person',
            countBehavior: 'count_latest',
          },
        },
      ],
      ignoreRegions: [
        {
          id: 'Ignore.Mixed:ID',
          enabled: false,
          points,
          rule: { ruleId: 'Rule.Ignore:ID', intent: 'ignore_region' },
        },
      ],
    });
    const rois = cameraCalibrationToRois(draft);
    const saved = roisToCameraCalibrationDraft(rois, frame);
    expect(saved).toEqual(draft);
    rois[0].name = 'Renamed doorway';
    const renamed = roisToCameraCalibrationDraft(rois, frame);
    expect(renamed.entranceLines[0]).toEqual({
      ...draft.entranceLines[0],
      name: 'Renamed doorway',
    });
  });

  it.each(['entry', 'exit', 'bidirectional'] as const)(
    'preserves LPR %s direction and rule ID',
    (gateDirection) => {
      const draft = roisToCameraCalibrationDraft(
        [
          {
            id: 'Gate:Exact',
            type: 'line',
            intent: 'lpr_gate',
            ruleId: 'Rule:Exact',
            gateDirection,
            points: [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          },
        ],
        frame,
      );
      expect(roisToCameraCalibrationDraft(cameraCalibrationToRois(draft), frame)).toEqual(draft);
      expect(draft.entranceLines[0].rule).toMatchObject({ ruleId: 'Rule:Exact', gateDirection });
    },
  );

  it('builds temporary UI preview frame metadata without raw stream URLs', () => {
    const metadata = buildTemporaryCalibrationFrame(
      {
        id: 'agent-1-camera-1',
        agentId: 'agent-1',
        cameraId: 'camera-1',
        streams: {
          sd: 'https://signed.example.test/whep',
          hd: 'rtsp://user:password@example.test/raw',
        },
        ...{ rtspUrl: 'rtsp://user:password@example.test/raw' },
        streamPolicy: { aiHdEnabled: true },
      },
      { width: 800, height: 450 },
      '2026-04-28T00:00:00.000Z',
    );

    const serialized = JSON.stringify(metadata);

    expect(metadata).toMatchObject({
      streamVariant: 'hd_ai',
      width: 800,
      height: 450,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-04-28T00:00:00.000Z',
    });
    expect(serialized).not.toContain('rtsp://');
    expect(serialized).not.toContain('signed.example.test');
    expect(serialized).not.toContain('password');
  });

  it('maps immutable frame records into draft frame metadata without image bytes', () => {
    const frame = frameRecordToCalibrationFrame({
      frameId: 'frame-1',
      tenantId: 'tenant-a',
      siteId: 'site-1',
      agentId: 'agent-1',
      cameraId: 'camera-1',
      registryId: 'agent-1-camera-1',
      streamVariant: 'sd',
      width: 1280,
      height: 720,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-04-28T00:00:00.000Z',
      frameHash: 'sha256:abc',
      mimeType: 'image/png',
      sizeBytes: 128,
      createdAt: '2026-04-28T00:00:01.000Z',
      source: 'hub-ui',
      status: 'active',
    });

    expect(frame).toEqual({
      sourceFrameId: 'frame-1',
      streamVariant: 'sd',
      width: 1280,
      height: 720,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-04-28T00:00:00.000Z',
      frameHash: 'sha256:abc',
    });
    expect(JSON.stringify(frame)).not.toContain('imageBase64');
    expect(JSON.stringify(frame)).not.toContain('tenant-a');
  });

  it('builds frame create payload from captured frame without stream URLs', () => {
    const captured: CapturedCalibrationFrame & { rtspUrl?: string; whepUrl?: string } = {
      streamVariant: 'sd',
      width: 640,
      height: 360,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-04-28T00:00:00.000Z',
      mimeType: 'image/png',
      imageBase64: 'iVBORw0KGgo=',
      rtspUrl: 'rtsp://user:pass@example.test/raw',
      whepUrl: 'https://signed.example.test/whep',
    };

    const payload = buildCalibrationFrameCreateInput(captured);
    const serialized = JSON.stringify(payload);

    expect(payload).toEqual({
      streamVariant: 'sd',
      width: 640,
      height: 360,
      rotationDegrees: 0,
      mirrored: false,
      capturedAt: '2026-04-28T00:00:00.000Z',
      mimeType: 'image/png',
      imageBase64: 'iVBORw0KGgo=',
    });
    expect(serialized).not.toContain('rtsp://');
    expect(serialized).not.toContain('signed.example.test');
    expect(serialized).not.toContain('pass');
  });
});
