import type {
  CameraCalibrationDraftInput,
  CameraCalibrationEntranceLine,
  CameraCalibrationFrame,
  CameraCalibrationFrameCreateInput,
  CameraCalibrationFrameRecord,
  CameraCalibrationLineRuleSchedule,
  CameraCalibrationModel,
  CameraCalibrationPerimeterPolygon,
  CameraCalibrationRuleCountBehavior,
  CameraCalibrationRuleIntent,
  CameraCalibrationRuleMetadata,
  CameraCalibrationRuleObjectClass,
} from '@veyviz/shared';

export type CalibrationPoint = {
  x: number;
  y: number;
};

export type CalibrationLineType = CameraCalibrationEntranceLine['lineType'];
export type CalibrationLineEnterFrom = CameraCalibrationEntranceLine['enterFrom'];
export type CalibrationRuleIntent = CameraCalibrationRuleIntent;
export type CalibrationRuleObjectClass = CameraCalibrationRuleObjectClass;
export type CalibrationRuleCountBehavior = CameraCalibrationRuleCountBehavior;
type CalibrationLineRuleIntent = Extract<
  CalibrationRuleIntent,
  'entry_line' | 'exit_line' | 'passage_line' | 'lpr_gate'
>;
type CalibrationCountZoneRuleIntent = Extract<CalibrationRuleIntent, 'count_zone' | 'queue_zone'>;
type CalibrationObjectZoneRuleIntent = Extract<
  CalibrationRuleIntent,
  'dwell_zone' | 'restricted_zone'
>;
type CalibrationIgnoreRegionRuleIntent = Extract<CalibrationRuleIntent, 'ignore_region'>;
type CameraCalibrationLineRuleMetadata = Extract<
  CameraCalibrationRuleMetadata,
  { intent: CalibrationLineRuleIntent }
>;
type CameraCalibrationCountZoneRuleMetadata = Extract<
  CameraCalibrationRuleMetadata,
  { intent: CalibrationCountZoneRuleIntent }
>;
type CameraCalibrationObjectZoneRuleMetadata = Extract<
  CameraCalibrationRuleMetadata,
  { intent: CalibrationObjectZoneRuleIntent }
>;
type CameraCalibrationIgnoreRegionRuleMetadata = Extract<
  CameraCalibrationRuleMetadata,
  { intent: CalibrationIgnoreRegionRuleIntent }
>;

export type CalibrationRoi = {
  id: string;
  type: 'polygon' | 'line';
  points: CalibrationPoint[];
  measurementTarget?: CameraCalibrationEntranceLine['measurementTarget'];
  enabled?: boolean;
  isMallEntry?: boolean;
  isFloorEntry?: boolean;
  isPassage?: boolean;
  isStallEntry?: boolean;
  areaType?: CameraCalibrationPerimeterPolygon['areaType'];
  isStall?: boolean;
  isCommonArea?: boolean;
  crowd?: CameraCalibrationPerimeterPolygon['crowd'];
  dwellThresholdSeconds?: number;
  priority?: number;
  gateDirection?: 'entry' | 'exit' | 'bidirectional';
  featureId?: string;
  name?: string;
  color?: string;
  lineType?: CalibrationLineType;
  enterFrom?: CalibrationLineEnterFrom;
  ruleId?: string;
  intent?: CalibrationRuleIntent;
  alertTypeKey?: string | null;
  objectClass?: CalibrationRuleObjectClass;
  countBehavior?: CalibrationRuleCountBehavior;
  lineSchedule?: CameraCalibrationLineRuleSchedule;
};

export type CapturedCalibrationFrame = {
  streamVariant: CameraCalibrationFrame['streamVariant'];
  width: number;
  height: number;
  rotationDegrees: CameraCalibrationFrame['rotationDegrees'];
  mirrored: boolean;
  capturedAt: string;
  mimeType: CameraCalibrationFrameCreateInput['mimeType'];
  imageBase64: string;
};

type CameraFrameSource = {
  id?: string;
  agentId?: string;
  cameraId?: string;
  streams?: {
    sd?: string;
    hd?: string;
    hd_ai?: string;
  };
  streamPolicy?: {
    aiHdEnabled?: boolean;
  };
};

const DEFAULT_LINE_TYPE: CalibrationLineType = 'generic_counter';
const DEFAULT_LINE_ENTER_FROM: CalibrationLineEnterFrom = 'bottom';
const CALIBRATION_LINE_TYPES = new Set<CalibrationLineType>([
  'entrance',
  'exit',
  'passage',
  'generic_counter',
  'lpr_gate',
  'custom',
]);
const CALIBRATION_LINE_ENTER_FROM_VALUES = new Set<CalibrationLineEnterFrom>([
  'left',
  'right',
  'top',
  'bottom',
  'unknown',
]);
const CALIBRATION_RULE_INTENTS = new Set<CalibrationRuleIntent>([
  'entry_line',
  'exit_line',
  'passage_line',
  'count_zone',
  'ignore_region',
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);
const CALIBRATION_RULE_OBJECT_CLASSES = new Set<CalibrationRuleObjectClass>([
  'person',
  'vehicle',
  'bag',
  'any',
]);
const CALIBRATION_RULE_COUNT_BEHAVIORS = new Set<CalibrationRuleCountBehavior>([
  'count_in',
  'count_out',
  'count_net',
  'count_latest',
  'none',
]);
const INTENT_COLORS: Record<CalibrationRuleIntent, string> = {
  entry_line: '#22c55e',
  exit_line: '#ef4444',
  passage_line: '#f59e0b',
  count_zone: '#38bdf8',
  ignore_region: '#94a3b8',
  queue_zone: '#2563eb',
  dwell_zone: '#06b6d4',
  restricted_zone: '#ef4444',
  lpr_gate: '#a855f7',
};

function clampCoordinate(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizePoint(point: CalibrationPoint): CalibrationPoint {
  return {
    x: clampCoordinate(point.x),
    y: clampCoordinate(point.y),
  };
}

/**
 * Geometry ids are derived here and in the drawing overlay, and the two have to agree or a
 * published rule stops matching the shape it was drawn from. Exported so there is one recipe.
 */
function stableSuffix(value: string | undefined, fallback: string) {
  const raw = value?.trim() || fallback;
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 96) || fallback
  );
}

export function stablePrefixedId(prefix: string, value: string | undefined, fallback: string) {
  const suffix = stableSuffix(value, fallback);
  const expectedPrefix = `${prefix}_`;
  return suffix.startsWith(expectedPrefix) ? suffix : `${expectedPrefix}${suffix}`;
}

function normalizeLineType(value: unknown): CalibrationLineType {
  return CALIBRATION_LINE_TYPES.has(value as CalibrationLineType)
    ? (value as CalibrationLineType)
    : DEFAULT_LINE_TYPE;
}

function normalizeLineEnterFrom(
  value: unknown,
  fallback: CalibrationLineEnterFrom = DEFAULT_LINE_ENTER_FROM,
): CalibrationLineEnterFrom {
  return CALIBRATION_LINE_ENTER_FROM_VALUES.has(value as CalibrationLineEnterFrom)
    ? (value as CalibrationLineEnterFrom)
    : fallback;
}

function normalizeRuleIntent(value: unknown): CalibrationRuleIntent | undefined {
  return CALIBRATION_RULE_INTENTS.has(value as CalibrationRuleIntent)
    ? (value as CalibrationRuleIntent)
    : undefined;
}

function normalizeRuleObjectClass(value: unknown): CalibrationRuleObjectClass | undefined {
  return CALIBRATION_RULE_OBJECT_CLASSES.has(value as CalibrationRuleObjectClass)
    ? (value as CalibrationRuleObjectClass)
    : undefined;
}

function normalizeRuleCountBehavior(value: unknown): CalibrationRuleCountBehavior | undefined {
  return CALIBRATION_RULE_COUNT_BEHAVIORS.has(value as CalibrationRuleCountBehavior)
    ? (value as CalibrationRuleCountBehavior)
    : undefined;
}

function intentForLineType(lineType: CalibrationLineType | undefined) {
  switch (lineType) {
    case 'entrance':
      return 'entry_line' as const;
    case 'exit':
      return 'exit_line' as const;
    case 'passage':
      return 'passage_line' as const;
    case 'lpr_gate':
      return 'lpr_gate' as const;
    default:
      return undefined;
  }
}

function isLineRuleIntent(
  intent: CalibrationRuleIntent | undefined,
): intent is CalibrationLineRuleIntent {
  return (
    intent === 'entry_line' ||
    intent === 'exit_line' ||
    intent === 'passage_line' ||
    intent === 'lpr_gate'
  );
}

function isSchedulableLineRuleIntent(
  intent: CalibrationRuleIntent | undefined,
): intent is Extract<CalibrationLineRuleIntent, 'entry_line' | 'exit_line'> {
  return intent === 'entry_line' || intent === 'exit_line';
}

function isCountZoneRuleIntent(
  intent: CalibrationRuleIntent | undefined,
): intent is CalibrationCountZoneRuleIntent {
  return intent === 'count_zone' || intent === 'queue_zone';
}

function isObjectZoneRuleIntent(
  intent: CalibrationRuleIntent | undefined,
): intent is CalibrationObjectZoneRuleIntent {
  return intent === 'dwell_zone' || intent === 'restricted_zone';
}

function resolveRoiIntent(roi: CalibrationRoi): CalibrationRuleIntent | undefined {
  const explicit = normalizeRuleIntent(roi.intent);
  if (explicit) return explicit;
  if (roi.type === 'line') {
    return intentForLineType(normalizeLineType(roi.lineType));
  }
  return undefined;
}

function defaultCountBehaviorForIntent(
  intent: CalibrationRuleIntent,
): CalibrationRuleCountBehavior {
  switch (intent) {
    case 'entry_line':
      return 'count_in';
    case 'exit_line':
      return 'count_out';
    case 'passage_line':
      return 'count_net';
    case 'count_zone':
    case 'queue_zone':
      return 'count_latest';
    case 'dwell_zone':
    case 'restricted_zone':
    case 'lpr_gate':
    case 'ignore_region':
      return 'none';
  }
}

function lineTypeForIntent(
  intent: CalibrationRuleIntent | undefined,
  fallback: unknown,
): CalibrationLineType {
  switch (intent) {
    case 'entry_line':
      return 'entrance';
    case 'exit_line':
      return 'exit';
    case 'passage_line':
      return 'passage';
    case 'lpr_gate':
      return 'lpr_gate';
    default:
      return normalizeLineType(fallback);
  }
}

function buildRuleMetadata(
  roi: CalibrationRoi,
  intent: CalibrationLineRuleIntent,
): CameraCalibrationLineRuleMetadata;
function buildRuleMetadata(
  roi: CalibrationRoi,
  intent: CalibrationCountZoneRuleIntent,
): CameraCalibrationCountZoneRuleMetadata;
function buildRuleMetadata(
  roi: CalibrationRoi,
  intent: CalibrationObjectZoneRuleIntent,
): CameraCalibrationObjectZoneRuleMetadata;
function buildRuleMetadata(
  roi: CalibrationRoi,
  intent: CalibrationIgnoreRegionRuleIntent,
): CameraCalibrationIgnoreRegionRuleMetadata;
function buildRuleMetadata(
  roi: CalibrationRoi,
  intent: CalibrationRuleIntent,
): CameraCalibrationRuleMetadata;
function buildRuleMetadata(
  roi: CalibrationRoi,
  intent: CalibrationRuleIntent,
): CameraCalibrationRuleMetadata {
  const ruleId = roi.ruleId ?? stablePrefixedId('rule', roi.id || roi.name, 'rule');
  if (intent === 'ignore_region') {
    return {
      ruleId,
      intent,
    };
  }

  const objectClass = normalizeRuleObjectClass(roi.objectClass) ?? 'person';
  const normalizedCountBehavior =
    normalizeRuleCountBehavior(roi.countBehavior) ?? defaultCountBehaviorForIntent(intent);
  const alertTypeMetadata =
    roi.alertTypeKey === null
      ? { alertTypeKey: null }
      : roi.alertTypeKey?.trim()
        ? { alertTypeKey: roi.alertTypeKey.trim() }
        : {};

  if (intent === 'lpr_gate') {
    return {
      ruleId,
      intent,
      ...alertTypeMetadata,
      objectClass: 'vehicle',
      gateDirection: roi.gateDirection ?? 'bidirectional',
    };
  }

  if (intent === 'count_zone' || intent === 'queue_zone') {
    return {
      ruleId,
      intent,
      ...alertTypeMetadata,
      objectClass,
      countBehavior: 'count_latest',
    };
  }

  if (intent === 'dwell_zone' || intent === 'restricted_zone') {
    return {
      ruleId,
      intent,
      ...alertTypeMetadata,
      objectClass,
    };
  }

  const lineCountBehavior: 'count_in' | 'count_out' | 'count_net' =
    normalizedCountBehavior === 'count_in' ||
    normalizedCountBehavior === 'count_out' ||
    normalizedCountBehavior === 'count_net'
      ? normalizedCountBehavior
      : intent === 'entry_line'
        ? 'count_in'
        : intent === 'exit_line'
          ? 'count_out'
          : 'count_net';

  return {
    ruleId,
    intent,
    ...alertTypeMetadata,
    objectClass,
    countBehavior: lineCountBehavior,
    ...(isSchedulableLineRuleIntent(intent) && roi.lineSchedule
      ? { schedule: roi.lineSchedule }
      : {}),
  };
}

function ruleObjectClass(rule: CameraCalibrationRuleMetadata | undefined) {
  return rule && 'objectClass' in rule ? rule.objectClass : undefined;
}

function ruleCountBehavior(rule: CameraCalibrationRuleMetadata | undefined) {
  return rule && 'countBehavior' in rule ? rule.countBehavior : undefined;
}

function ruleMetadataToRoiFields(
  rule: CameraCalibrationRuleMetadata | undefined,
  fallbackIntent?: CalibrationRuleIntent,
): Pick<
  CalibrationRoi,
  | 'ruleId'
  | 'intent'
  | 'alertTypeKey'
  | 'objectClass'
  | 'countBehavior'
  | 'lineSchedule'
  | 'gateDirection'
> {
  const intent = normalizeRuleIntent(rule?.intent) ?? fallbackIntent;
  if (!intent) return {};
  const fields: Pick<
    CalibrationRoi,
    | 'ruleId'
    | 'intent'
    | 'alertTypeKey'
    | 'objectClass'
    | 'countBehavior'
    | 'lineSchedule'
    | 'gateDirection'
  > = {
    intent,
    objectClass:
      rule?.intent === 'ignore_region'
        ? 'any'
        : rule?.intent === 'lpr_gate'
          ? 'vehicle'
          : (normalizeRuleObjectClass(ruleObjectClass(rule)) ??
            (intent === 'ignore_region' ? 'any' : intent === 'lpr_gate' ? 'vehicle' : 'person')),
  };
  const countBehavior =
    rule?.intent === 'ignore_region'
      ? 'none'
      : (normalizeRuleCountBehavior(ruleCountBehavior(rule)) ??
        (intent === 'count_zone' ||
        intent === 'queue_zone' ||
        intent === 'entry_line' ||
        intent === 'exit_line' ||
        intent === 'passage_line'
          ? defaultCountBehaviorForIntent(intent)
          : undefined));
  if (countBehavior) {
    fields.countBehavior = countBehavior;
  }
  if (
    rule &&
    isSchedulableLineRuleIntent(intent) &&
    rule.intent === intent &&
    'schedule' in rule &&
    rule.schedule
  ) {
    fields.lineSchedule = rule.schedule;
  }
  if (rule?.intent === 'lpr_gate') fields.gateDirection = rule.gateDirection;
  if (rule?.ruleId) fields.ruleId = rule.ruleId;
  if (rule && 'alertTypeKey' in rule && rule.alertTypeKey !== undefined) {
    fields.alertTypeKey = rule.alertTypeKey;
  }
  return fields;
}

export function resolveCalibrationRegistryId(camera: CameraFrameSource | null | undefined) {
  if (!camera) return '';
  if (camera.id?.trim()) return camera.id.trim();
  const agentId = camera.agentId?.trim();
  const cameraId = camera.cameraId?.trim();
  if (agentId && cameraId) return `${agentId}-${cameraId}`;
  return cameraId || '';
}

export function buildTemporaryCalibrationFrame(
  camera: CameraFrameSource | null | undefined,
  canvasSize: { width: number; height: number },
  capturedAt = new Date().toISOString(),
): CameraCalibrationFrame {
  const width = Math.max(1, Math.round(canvasSize.width || 0)) || 1280;
  const height = Math.max(1, Math.round(canvasSize.height || 0)) || 720;

  // TODO: replace this UI-preview metadata with an immutable calibration-frame API.
  return {
    streamVariant: camera?.streams?.hd_ai || camera?.streamPolicy?.aiHdEnabled ? 'hd_ai' : 'sd',
    width,
    height,
    rotationDegrees: 0,
    mirrored: false,
    capturedAt,
  };
}

export function frameRecordToCalibrationFrame(
  record: CameraCalibrationFrameRecord,
): CameraCalibrationFrame {
  return {
    sourceFrameId: record.frameId,
    streamVariant: record.streamVariant,
    width: record.width,
    height: record.height,
    rotationDegrees: record.rotationDegrees,
    mirrored: record.mirrored,
    crop: record.crop,
    letterbox: record.letterbox,
    capturedAt: record.capturedAt,
    frameHash: record.frameHash,
  };
}

export function buildCalibrationFrameCreateInput(
  captured: CapturedCalibrationFrame,
): CameraCalibrationFrameCreateInput {
  return {
    streamVariant: captured.streamVariant,
    width: captured.width,
    height: captured.height,
    rotationDegrees: captured.rotationDegrees,
    mirrored: captured.mirrored,
    capturedAt: captured.capturedAt,
    mimeType: captured.mimeType,
    imageBase64: captured.imageBase64,
  };
}

export function roisToCameraCalibrationDraft(
  rois: CalibrationRoi[],
  frame: CameraCalibrationFrame,
  drawingRuleSet?: CameraCalibrationDraftInput['drawingRuleSet'],
): CameraCalibrationDraftInput {
  const entranceLines = rois
    .filter((roi) => roi.type === 'line' && roi.points.length >= 2)
    .map((roi) => {
      const intent = resolveRoiIntent(roi);
      const lineIntent = isLineRuleIntent(intent) ? intent : undefined;
      const lineType = lineTypeForIntent(lineIntent, roi.lineType);
      const rule = lineIntent ? buildRuleMetadata(roi, lineIntent) : undefined;
      return {
        id: roi.id || stablePrefixedId('cal_line', roi.name, 'line'),
        name: roi.name?.trim() || undefined,
        enabled: roi.enabled ?? true,
        ...(roi.measurementTarget ? { measurementTarget: roi.measurementTarget } : {}),
        lineType,
        enterFrom: normalizeLineEnterFrom(roi.enterFrom),
        isMallEntry: roi.isMallEntry ?? false,
        isFloorEntry: roi.isFloorEntry ?? false,
        isPassage: roi.isPassage ?? lineType === 'passage',
        isStallEntry: roi.isStallEntry ?? false,
        points: [normalizePoint(roi.points[0]), normalizePoint(roi.points[1])] as [
          CalibrationPoint,
          CalibrationPoint,
        ],
        ...(roi.priority !== undefined ? { priority: roi.priority } : {}),
        ...(rule ? { rule } : {}),
      };
    });

  const completePolygonRois = rois.filter(
    (roi) => roi.type === 'polygon' && roi.points.length >= 3,
  );

  const perimeterPolygons = completePolygonRois
    .filter((roi) => resolveRoiIntent(roi) !== 'ignore_region')
    .map((roi) => {
      const intent = resolveRoiIntent(roi);
      let rule:
        | CameraCalibrationCountZoneRuleMetadata
        | CameraCalibrationObjectZoneRuleMetadata
        | undefined;
      if (isCountZoneRuleIntent(intent)) {
        rule = buildRuleMetadata(roi, intent);
      } else if (isObjectZoneRuleIntent(intent)) {
        rule = buildRuleMetadata(roi, intent);
      }
      return {
        id: roi.id || stablePrefixedId('cal_poly', roi.name, 'polygon'),
        name: roi.name?.trim() || undefined,
        enabled: roi.enabled ?? true,
        ...(roi.measurementTarget ? { measurementTarget: roi.measurementTarget } : {}),
        areaType: roi.areaType ?? 'generic_zone',
        isStall: roi.isStall ?? false,
        isCommonArea: roi.isCommonArea ?? true,
        ...(roi.crowd && !isObjectZoneRuleIntent(intent) && intent !== 'queue_zone'
          ? { crowd: roi.crowd }
          : {}),
        ...(roi.dwellThresholdSeconds !== undefined &&
        !isObjectZoneRuleIntent(intent) &&
        intent !== 'queue_zone'
          ? { dwellThresholdSeconds: roi.dwellThresholdSeconds }
          : {}),
        points: roi.points.map(normalizePoint),
        ...(roi.priority !== undefined ? { priority: roi.priority } : {}),
        ...(rule ? { rule } : {}),
      };
    });

  const ignoreRegions = completePolygonRois
    .filter((roi) => resolveRoiIntent(roi) === 'ignore_region')
    .map((roi) => ({
      id: roi.id || stablePrefixedId('cal_ignore', roi.name, 'ignore'),
      name: roi.name?.trim() || undefined,
      enabled: roi.enabled ?? true,
      points: roi.points.map(normalizePoint),
      rule: buildRuleMetadata(roi, 'ignore_region'),
    }));

  return {
    schemaVersion: '1',
    frame,
    entranceLines,
    perimeterPolygons,
    ignoreRegions,
    ...(drawingRuleSet ? { drawingRuleSet: structuredClone(drawingRuleSet) } : {}),
    validationErrors: [],
  };
}

export function cameraCalibrationToRois(
  calibration:
    | Partial<Pick<CameraCalibrationModel, 'entranceLines' | 'perimeterPolygons' | 'ignoreRegions'>>
    | null
    | undefined,
): CalibrationRoi[] {
  if (!calibration) return [];

  const lineRois: CalibrationRoi[] = (calibration.entranceLines ?? [])
    .filter((line) => line.points.length >= 2)
    .map((line) => {
      const ruleFields = ruleMetadataToRoiFields(
        line.rule,
        intentForLineType(normalizeLineType(line.lineType)),
      );
      return {
        id: line.id,
        type: 'line',
        name: line.name,
        enabled: line.enabled,
        measurementTarget: line.measurementTarget,
        isMallEntry: line.isMallEntry,
        isFloorEntry: line.isFloorEntry,
        isPassage: line.isPassage,
        isStallEntry: line.isStallEntry,
        priority: line.priority,
        lineType: normalizeLineType(line.lineType),
        enterFrom: normalizeLineEnterFrom(line.enterFrom, 'unknown'),
        ...ruleFields,
        color: INTENT_COLORS[ruleFields.intent as CalibrationRuleIntent] ?? '#f59e0b',
        points: line.points.map(normalizePoint),
      };
    });

  const polygonRois: CalibrationRoi[] = (calibration.perimeterPolygons ?? [])
    .filter((polygon) => polygon.points.length >= 3)
    .map((polygon) => {
      const ruleFields = ruleMetadataToRoiFields(polygon.rule);
      return {
        id: polygon.id,
        type: 'polygon',
        name: polygon.name,
        enabled: polygon.enabled,
        measurementTarget: polygon.measurementTarget,
        areaType: polygon.areaType,
        isStall: polygon.isStall,
        isCommonArea: polygon.isCommonArea,
        crowd: polygon.crowd,
        dwellThresholdSeconds: polygon.dwellThresholdSeconds,
        priority: polygon.priority,
        ...ruleFields,
        color: INTENT_COLORS[ruleFields.intent as CalibrationRuleIntent] ?? '#22c55e',
        points: polygon.points.map(normalizePoint),
      };
    });

  const ignoreRegionRois: CalibrationRoi[] = (calibration.ignoreRegions ?? [])
    .filter((region) => region.points.length >= 3)
    .map((region) => ({
      id: region.id,
      type: 'polygon',
      name: region.name,
      enabled: region.enabled,
      ...ruleMetadataToRoiFields(region.rule, 'ignore_region'),
      color: INTENT_COLORS.ignore_region,
      points: region.points.map(normalizePoint),
    }));

  return [...lineRois, ...polygonRois, ...ignoreRegionRois];
}
