'use client';

import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useMessages, useTranslations } from 'next-intl';
import { AlertTypeDefinitionSchema, type AlertTypeDefinition } from '@veyviz/shared';
import type {
  AiRuleCriteria,
  AiRuleCriteriaSeverity,
  CameraCalibrationDraftInput,
  CameraCalibrationModel,
  CameraCalibrationValidationError,
} from '@veyviz/shared';
import type { CapturedVideoFrame } from '@/components/webrtc/WebRTCPlayer';
import {
  DrawingRuntimeCapabilitiesV2Schema,
  type DrawingRuntimeCapabilitiesV2,
  type DrawingRuleSetDraft,
} from '@veyviz/shared/dist/domain/measurement-v2';
import DrawingRuleSetEditor from './DrawingRuleSetEditor';
import { ResponsePolicyCameraWorkspace } from '@/components/alerts/response-policy/response-policy-camera-workspace';
import { drawingRequestErrorMessage } from './VideoCanvasOverlay.errors';
import { clearDrawingCheckpoint, drawingCheckpointMatches, drawingCheckpointStorage, drawingCheckpointStateSchema, readDrawingCheckpoint, writeDrawingCheckpoint } from '@/lib/calibration/drawing-checkpoint';
import { prepareDrawingPublicationDraft, retryUncertainDrawingPublication } from '@/lib/calibration/drawing-publication-recovery';
import {
  createDrawingRuleSet,
  addDrawingRule,
  duplicateDrawingRule,
  duplicateDrawingGeometry,
  deleteDrawingRule,
  deleteDrawingGeometry,
  validateDrawingRuleSet,
} from '@/lib/calibration/drawing-rule-set-editor';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { useCameras, useAgents, useZonesRegistry, useInventoryCameras } from '@/hooks/use-mock-data';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useToast } from '@/hooks/use-toast';
import {
  activateAiRuleCriteria,
  createCameraCalibrationFrame,
  getAiRuleCriteria,
  getCameraCalibration,
  getCameraCalibrationReadiness,
  getCameraCurrentOutput,
  publishCameraCalibration,
  saveCameraCalibrationDraft,
  readPendingCameraPublication,
  savePendingCameraPublication,
  clearPendingCameraPublication,
} from '@/lib/calibration/camera-calibration-client';
import {
  pickCameraCalibrationReadiness,
  pickCameraCalibrationRuleReadiness,
  pickPublishedMeasurementReadiness,
  publishedTopologyCursor,
  type CameraCalibrationReadinessState,
} from '@/lib/calibration/camera-calibration-readiness';
import {
  buildCalibrationFrameCreateInput,
  cameraCalibrationToRois,
  frameRecordToCalibrationFrame,
  resolveCalibrationRegistryId,
  roisToCameraCalibrationDraft,
  stablePrefixedId,
  type CalibrationLineEnterFrom,
  type CalibrationLineType,
  type CalibrationRuleIntent,
  type CalibrationRuleObjectClass,
  type CalibrationRoi,
} from '@/lib/calibration/camera-calibration-mapper';
import {
  listOperationsAreas,
  listOperationsRules,
  type OperationsArea,
  type OperationsRule,
} from '@/lib/operations-ledger';
import { canAccessAdminDrawingTools, hasDirectAccess } from '@/lib/access-control';
import { cn } from '@/lib/utils';
import { alertCategoryLabelKey } from '@/lib/alert-taxonomy';
import { PWA_QUEUE_EVENT } from '@/lib/pwa/events';
import {
  flushPolygonsQueue,
  getPolygonsQueueCount,
  getPolygonsSnapshot,
  queuePolygonsReplace,
  setPolygonsSnapshot,
} from '@/lib/pwa/polygons';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import {
  canReplaceCameraZones,
  zonesReadFrom,
  ZONES_NOT_READ,
  type ZonesReadForCamera,
} from '@/lib/zone-save-guard';
import {
  Trash2,
  Save,
  UploadCloud,
  Undo2,
  Redo2,
  Pencil,
  MousePointer,
  Monitor,
  Minus,
  X,
  ArrowRight,
  ArrowLeft,
  ArrowRightLeft,
  Hexagon,
  Clock,
  ShieldAlert,
  ScanLine,
  BriefcaseBusiness,
  Users,
  ChartNoAxesCombined,
  Bell,
  FileText,
  ClipboardList,
  Camera,
  Copy,
  CheckCircle2,
  XCircle,
  Info,
  type LucideIcon,
} from 'lucide-react';
import {
  WeekdaySelector,
  weekdayKeysToNumbers,
  weekdayNumbersToKeys,
  type WeekdayKey,
} from '@/components/scheduling/weekday-selector';

type DrawMode = 'select' | 'polygon' | 'line';
type LinePurposeValue = Extract<
  CalibrationLineType,
  'entrance' | 'exit' | 'passage' | 'generic_counter' | 'lpr_gate'
>;
type LineDirectionValue = Extract<CalibrationLineEnterFrom, 'bottom' | 'top' | 'left' | 'right'>;

interface Point {
  x: number;
  y: number;
}

type ROI = CalibrationRoi;

const DEFAULT_LINE_PURPOSE: LinePurposeValue = 'generic_counter';
const DEFAULT_LINE_DIRECTION: LineDirectionValue = 'bottom';
const DEFAULT_RULE_INTENT: CalibrationRuleIntent = 'entry_line';
const DEFAULT_RULE_OBJECT_CLASS: CalibrationRuleObjectClass = 'person';
const AI_RULE_CRITERIA_WRITE_ACCESS = {
  any: ['topology.ai_rule_criteria.write'],
};
const LINE_DIRECTION_OPTIONS: Array<{ value: LineDirectionValue; label: string }> = [
  { value: 'bottom', label: 'Bottom -> Top' },
  { value: 'top', label: 'Top -> Bottom' },
  { value: 'left', label: 'Left -> Right' },
  { value: 'right', label: 'Right -> Left' },
];
const RULE_INTENT_OPTIONS: Array<{
  value: CalibrationRuleIntent;
  label: string;
  geometry: 'line' | 'polygon';
}> = [
  { value: 'entry_line', label: 'Entry Line', geometry: 'line' },
  { value: 'exit_line', label: 'Exit Line', geometry: 'line' },
  { value: 'passage_line', label: 'Passage Line', geometry: 'line' },
  { value: 'count_zone', label: 'Count Zone', geometry: 'polygon' },
  { value: 'queue_zone', label: 'Queue Zone', geometry: 'polygon' },
  { value: 'dwell_zone', label: 'Dwell Zone', geometry: 'polygon' },
  { value: 'restricted_zone', label: 'Restricted Zone', geometry: 'polygon' },
  { value: 'lpr_gate', label: 'LPR Gate', geometry: 'line' },
  { value: 'ignore_region', label: 'Ignore Region', geometry: 'polygon' },
];
const RULE_OBJECT_CLASS_OPTIONS: Array<{ value: CalibrationRuleObjectClass; label: string }> = [
  { value: 'person', label: 'Person' },
  { value: 'vehicle', label: 'Vehicle' },
  { value: 'bag', label: 'Bag' },
  { value: 'any', label: 'Any' },
];
type IntentToolPresetId =
  | 'entry_line'
  | 'exit_line'
  | 'passage_line'
  | 'count_zone'
  | 'queue_zone'
  | 'dwell_zone'
  | 'restricted_zone'
  | 'lpr_gate'
  | 'ignore_region';
type IntentToolPreset = {
  id: IntentToolPresetId;
  label: string;
  shortcut: string;
  intent: CalibrationRuleIntent;
  geometry: 'line' | 'polygon';
  objectClass: CalibrationRuleObjectClass;
  countBehavior: NonNullable<ROI['countBehavior']>;
  lineDirection?: LineDirectionValue;
  defaultName: string;
  color: string;
  icon: LucideIcon;
};
type DeferredIntentPreset = {
  id: string;
  label: string;
  shortcut: string;
  color: string;
  icon: LucideIcon;
};
const INTENT_TOOLBOX_PRESETS: IntentToolPreset[] = [
  {
    id: 'entry_line',
    label: 'Entry Line',
    shortcut: 'E',
    intent: 'entry_line',
    geometry: 'line',
    objectClass: 'person',
    countBehavior: 'count_in',
    lineDirection: 'bottom',
    defaultName: 'line_main_entry',
    color: '#f97316',
    icon: ArrowRight,
  },
  {
    id: 'exit_line',
    label: 'Exit Line',
    shortcut: 'X',
    intent: 'exit_line',
    geometry: 'line',
    objectClass: 'person',
    countBehavior: 'count_out',
    lineDirection: 'top',
    defaultName: 'line_exit_1',
    color: '#fb923c',
    icon: ArrowLeft,
  },
  {
    id: 'passage_line',
    label: 'Passage Line',
    shortcut: 'P',
    intent: 'passage_line',
    geometry: 'line',
    objectClass: 'person',
    countBehavior: 'count_net',
    lineDirection: 'left',
    defaultName: 'line_passage_1',
    color: '#eab308',
    icon: ArrowRightLeft,
  },
  {
    id: 'count_zone',
    label: 'Count Zone',
    shortcut: 'C',
    intent: 'count_zone',
    geometry: 'polygon',
    objectClass: 'person',
    countBehavior: 'count_latest',
    defaultName: 'zone_count_1',
    color: '#22c55e',
    icon: Hexagon,
  },
  {
    id: 'queue_zone',
    label: 'Queue Zone',
    shortcut: 'Q',
    intent: 'queue_zone',
    geometry: 'polygon',
    objectClass: 'person',
    countBehavior: 'count_latest',
    defaultName: 'zone_queue_1',
    color: '#2563eb',
    icon: Hexagon,
  },
  {
    id: 'dwell_zone',
    label: 'Dwell Zone',
    shortcut: 'D',
    intent: 'dwell_zone',
    geometry: 'polygon',
    objectClass: 'person',
    countBehavior: 'none',
    defaultName: 'zone_dwell_1',
    color: '#06b6d4',
    icon: Clock,
  },
  {
    id: 'restricted_zone',
    label: 'Restricted Zone',
    shortcut: 'R',
    intent: 'restricted_zone',
    geometry: 'polygon',
    objectClass: 'person',
    countBehavior: 'none',
    defaultName: 'zone_restricted_1',
    color: '#ef4444',
    icon: ShieldAlert,
  },
  {
    id: 'lpr_gate',
    label: 'LPR Gate',
    shortcut: 'L',
    intent: 'lpr_gate',
    geometry: 'line',
    objectClass: 'vehicle',
    countBehavior: 'none',
    lineDirection: 'bottom',
    defaultName: 'gate_lpr_1',
    color: '#a855f7',
    icon: ScanLine,
  },
  {
    id: 'ignore_region',
    label: 'Ignore Region',
    shortcut: 'I',
    intent: 'ignore_region',
    geometry: 'polygon',
    objectClass: 'any',
    countBehavior: 'none',
    defaultName: 'ignore_region_1',
    color: '#94a3b8',
    icon: ScanLine,
  },
];
const DEFERRED_INTENT_PRESETS: DeferredIntentPreset[] = [
  {
    id: 'baggage_watch_zone',
    label: 'Baggage Watch Zone',
    shortcut: 'B',
    color: '#facc15',
    icon: BriefcaseBusiness,
  },
];
const LINE_PURPOSE_VALUES = new Set<CalibrationLineType>([
  'entrance',
  'exit',
  'passage',
  'generic_counter',
  'lpr_gate',
  'custom',
]);
const LINE_DIRECTION_VALUES = new Set<CalibrationLineEnterFrom>([
  'bottom',
  'top',
  'left',
  'right',
  'unknown',
]);
const RULE_INTENT_VALUES = new Set<CalibrationRuleIntent>(
  RULE_INTENT_OPTIONS.map((option) => option.value),
);
const RULE_OBJECT_CLASS_VALUES = new Set<CalibrationRuleObjectClass>(
  RULE_OBJECT_CLASS_OPTIONS.map((option) => option.value),
);
const DEFAULT_UI_TEXT = {
  savedDiagnosticsTitle: 'Last saved publication check',
  savedDiagnosticsRefresh: 'Recheck availability',
  savedDiagnosticsChanged: 'The saved draft changed elsewhere. Reselect the camera and review it before publishing.',
  savedDiagnosticsPreservesPublished: 'The previously published configuration, if any, remains in place. Retry publishing after resolving the issue.',
  savedHandoffDisabled: 'Drawing handoff is disabled. Ask an administrator to enable a compatible runtime, then retry publishing.',
  savedRuntimeUnavailable: 'Evaluator capabilities are unavailable. Check the runtime connection and retry publishing.',
  savedMeasurementUnsupported: 'A measurement is unsupported. Use a compatible worker or explicitly disable the affected binding.',
  savedPredicateUnsupported: 'An incident condition is unsupported. Use a compatible worker or explicitly disable the affected rule.',
  calibrationLoadRecovery: 'Could not load the saved drawing. Check your connection, then reselect the camera to try again.',
  calibrationCaptureRecovery: 'Could not capture a calibration frame. Your drawing is kept here. Wait for live video, then capture the frame again.',
  calibrationSaveRecovery: 'Could not confirm that the draft was saved. Your drawing is kept here. Check your connection and try Save Draft again.',
  calibrationCriteriaRecovery: 'Could not confirm that the criteria were saved. Your entries are kept here. Review the published rule and check your connection before trying again.',
  calibrationPublishRecovery: 'Could not publish this drawing. Your draft is kept here. Review the drawing and saved draft before trying Publish Calibration again.',
  calibrationPublishPendingRecovery: 'The publication outcome is not confirmed. Your draft is kept here. Use Publish Calibration to retry the same request before publishing further changes.',
  configuredNameUnavailable: 'Name unavailable',
  allZonesRemoved: 'All zones removed.',
  acknowledged: 'Acknowledged',
  calibrationDraftFailed: 'Calibration draft failed',
  calibrationDraftSaved: 'Calibration draft saved',
  calibrationDraftSavedDescription: '{lines} line(s), {polygons} polygon(s).',
  calibrationFrameCaptured: 'Calibration frame captured',
  calibrationPublishFailed: 'Calibration publish failed',
  calibrationPublished: 'Calibration published',
  calibrationPublishedVersion: 'Version {version} is now active.',
  captureFrame: 'Capture Frame',
  capturing: 'Capturing...',
  clickSaveToPersist: 'Click Save to persist.',
  cleared: 'Cleared',
  clearAll: 'Clear All',
  clearAllConfirm: 'Clear all shapes, unfinished drawing and rules from this draft?',
  clearAllSavedConfirm:
    "Clear all shapes and unfinished drawing? This immediately clears this camera's saved polygons.",
  criteriaActiveDescription: '{intent} criteria are active.',
  criteriaHashEcho: 'AI echo {hash}',
  criteriaRevision: 'Revision {revision}',
  couldNotSaveZones: 'Could not save zones to server.',
  zonesLoadFailed: 'Zones could not be loaded',
  zonesLoadFailedSaveBlocked:
    'This camera may already have zones. Saving is blocked until they load, so nothing is overwritten. Refresh to try again.',
  deleteSelected: 'Delete Selected',
  deleteSelectedConfirm: 'Delete the selected shape and its rules from this draft?',
  deleted: 'Deleted',
  defaultLineName: 'Line {number}',
  defaultZoneName: 'Zone {number}',
  aiIntentToolbox: 'AI Intent Toolbox',
  aiRuleCriteria: 'AI Rule Criteria',
  antiPatternTitle: 'Avoid naive setup (Anti-pattern)',
  draftValidationTitle: 'Draft validation',
  noBlockingValidationIssues: 'No blocking validation issues.',
  calibrationVersion: 'Calibration Version',
  countBehaviorTitle: 'Counting mode',
  countBehaviorHint:
    'This describes direct crossing or latest-count geometry. Criteria can still send AI measurements downstream.',
  countIn: 'Count in',
  countLatest: 'Latest count',
  countNet: 'Net crossing',
  countOut: 'Count out',
  deferredIntents: 'Deferred intents',
  deferredBaggageWatchZone: 'Baggage Watch Zone',
  deferredIntentUnavailable: '{label} unavailable in controlled V1',
  cameraAssignedIntents: 'Camera-assigned AI intents',
  calibrationCanvas: 'Calibration canvas',
  criteriaSidecarNote: 'Criteria are saved as an AI rule sidecar. Calibration keeps geometry only.',
  unavailableForCamera: 'Unavailable for selected camera',
  saveCriteria: 'Save Criteria',
  criteriaSaved: 'Criteria saved',
  criteriaSaveFailed: 'Criteria save failed',
  selectPublishedAdvancedRule:
    'Publish calibration and select an advanced rule before saving criteria.',
  queueDepthThreshold: 'Queue depth threshold (people)',
  crowdThreshold: 'Crowd threshold (people)',
  queueAlertMode: 'Queue rule triggers',
  queueOnly: 'Queue depth only',
  crowdOnly: 'Crowd size only',
  queueAndCrowd: 'Queue depth and crowd size',
  addIndependentQueueRule: 'Duplicate this area as an independent queue rule',
  duplicateQueueRuleDescription:
    'Adds an overlapping copy with its own rule name, Alert Type and trigger. The copy is excluded from Analytics and occupancy totals to avoid counting the same people twice.',
  additionalRuleName: '{name} — additional rule',
  selectDrawingRule: 'Select drawing rule',
  publishAreaBeforeSavingCriteria: 'Publish this area before saving its AI rule criteria.',
  dwellThreshold: 'Dwell threshold (seconds)',
  minTrackConfidence: 'Min track confidence (0-1)',
  presenceThreshold: 'Presence threshold (objects)',
  lineSchedule: 'Counting / alert schedule',
  lineScheduleAlways: 'Always (count all crossings)',
  lineScheduleTimed: 'Timed window',
  lineScheduleHint: 'Example: count mall entry during open hours; alert on after-hours crossing.',
  lineScheduleMode: 'Counting schedule mode',
  lineScheduleDays: 'Counting schedule days',
  lineScheduleStartTime: 'Counting schedule start time',
  lineScheduleEndTime: 'Counting schedule end time',
  restrictedSchedule: 'Restricted policy window',
  activeSchedule: 'Policy window',
  activeCriteria: 'Active criteria',
  advancedCriteriaMeasurementHint:
    'Criteria drive measurements and alerts. Physical enforcement or gate control needs a separate integration.',
  alertSeverity: 'Alert severity',
  off: 'Off',
  contributesToOccupancy: 'Send measurements to occupancy',
  contributesToAnalytics: 'Send measurements to analytics',
  gateFlowRole: 'Gate flow role',
  gateRoleEntry: 'Entry',
  gateRoleExit: 'Exit',
  gateRoleBidirectional: 'Bidirectional',
  automationAllowed: 'Gate automation request allowed',
  gateAutomationRequestHint:
    'Request flag only. Barrier or gate control requires a separate approved integration.',
  awaitingAi: 'Awaiting AI',
  blocked: 'Blocked',
  loading: 'Loading',
  noActiveCriteria: 'No active criteria',
  noChange: 'No change',
  none: 'None',
  noRules: 'No rules',
  scheduleAlways: 'Always',
  scheduleDays: 'Policy days',
  scheduleMode: 'Policy schedule mode',
  scheduleEndTime: 'Schedule end time',
  scheduleStartTime: 'Schedule start time',
  scheduleTimed: 'Timed',
  severityLow: 'Low',
  severityMedium: 'Medium',
  severityHigh: 'High',
  severityCritical: 'Critical',
  direction: 'Direction',
  experimental: 'Experimental',
  featureType: 'Feature Type',
  flowDirection: 'Flow direction',
  future: 'Future',
  frameCaptureFailed: 'Frame capture failed',
  frameCaptureUnavailable: 'Frame capture unavailable',
  integrationFlow: 'Integration Flow',
  chainStatus: 'Chain Status',
  chainRegisteredCamera: 'Registered camera',
  chainPublishedCalibration: 'Published calibration',
  chainAiReadiness: 'AI readiness',
  chainLedgerAreaMapping: 'Ledger area mapping',
  chainEnabledLedgerRule: 'Enabled Ledger rule',
  chainReportReadyProvenance: 'Report-ready provenance',
  chainSelectedCameraMissing: 'Select a registered camera.',
  chainPublishedCalibrationMissing: 'Publish calibration for this camera.',
  chainAiReadinessMissing: 'AI service has not acknowledged this published calibration.',
  chainLedgerAreaMissing: 'No enabled Operations Area contains this camera.',
  chainLedgerDrawingRefsMissing: 'Ledger blocked: no drawingRefs for this published calibration.',
  chainLedgerRuleMissing: 'Ledger blocked: no enabled ready rule for this area.',
  chainLedgerUnavailable: 'Operations Ledger status unavailable.',
  chainReportReady: 'Alerts, analytics, ledger, and reports can share provenance.',
  integrationStepPublish: 'Hub publishes calibration',
  integrationStepRead: 'AI reads topology sync',
  integrationCursorReported: 'Reported, not verified',
  integrationCursorReportedDetail: 'Reported cursor: {cursor}. Current application is not verified.',
  integrationCursorValidated: 'Publication cursor validated',
  integrationCursorValidatedDetail: 'Topology validated cursor {cursor} for the published calibration.',
  integrationStepValidate: 'AI validates rules',
  integrationStepCallback: 'AI reports readiness status',
  integrationStepEmit: 'AI emits events back to Hub',
  integrationOutputUnverified: 'Not verified',
  integrationOutputEvidenceUnavailable: 'A readiness report does not verify a committed output.',
  integrationOutputObserved: 'Output observed',
  integrationOutputObservedDetail: '{observed} of {total} bindings have a committed output at the owner snapshot.',
  integrationStatusIndicatorLabel:
    '{label}: {status}. Status indicator; select to inspect details.',
  intentCountZone: 'Count Zone',
  intentDwellZone: 'Dwell Zone',
  intentEntryLine: 'Entry Line',
  intentExitLine: 'Exit Line',
  intentIgnoreRegion: 'Ignore Region',
  intentLprGate: 'LPR Gate',
  intentPassageLine: 'Passage Line',
  intentQueueZone: 'Queue Zone',
  intentRestrictedZone: 'Restricted Zone',
  intentName: 'Intent Name',
  alertType: 'Alert Type',
  legacyAlertType: 'Legacy intent default',
  unavailableAlertType: 'unavailable',
  alertTypesLoadFailed: 'Alert Types could not be loaded. Retry to keep your draft.',
  alertTypesLoading: 'Loading Alert Types…',
  alertTypesRetry: 'Retry Alert Types',
  alertTypesEmpty: 'No enabled Alert Types. Create one in Settings.',
  alertTypesSettings: 'Open Alert Type Settings',
  alertTypesSettingsNewTab: 'Open Alert Type Settings in a new tab',
  alertTypeInvalid: 'This saved Alert Type is missing or disabled.',
  unsavedChangesConfirm: 'You have unsaved drawing changes. Leave this camera?',
  alertTypePolicy: 'Severity and recipients follow the saved Alert Type.',
  alertTypeSupportedIntents:
    'This Alert Type is saved with and published as part of the Drawing rule.',
  lastRun: 'Last run:',
  liveCalibrationCanvas: 'Live calibration canvas',
  managedByServiceClientReadiness: 'Reported by scoped service-client readiness.',
  moreCameraActions: 'More camera actions',
  name: 'Name',
  noAiRuleCriteria: 'No AI rule criteria',
  noAuditTrail: 'No audit trail',
  noPublishedVersion: 'No published version',
  noServiceCallbackReceived: 'No service readiness received',
  notReported: 'Not reported',
  objectClassTitle: 'Object Class',
  objectClassAny: 'Any',
  objectClassBag: 'Bag',
  objectClassPerson: 'Person',
  objectClassVehicle: 'Vehicle',
  readOnly: 'Read-only',
  ready: 'Ready',
  ruleId: 'Rule ID',
  ruleReadiness: 'Rule readiness',
  ruleReadinessSummary: 'Rule readiness by criteria',
  noRuleReadinessReported: 'No per-rule readiness reported',
  ruleName: 'Rule name',
  selectedSuffix: '(Selected)',
  serviceCallback: 'Service readiness',
  type: 'Type',
  untypedGeometry: 'Untyped geometry',
  validationState: 'Validation State',
  v1PrimitivesNote:
    'Calibration stores geometry. Criteria sidecars hold thresholds and policy windows; scoped service clients report readiness and measurements.',
  viewDetails: 'View details',
  countBehavior: 'Count behavior',
  ignored: 'No direct count',
  notSet: 'Not set',
  objectClass: 'Object class',
  ruleIntent: 'AI intent',
  aiIntentLabel: 'AI intent',
  downstreamImpact: 'Downstream Impact',
  downstreamDashboardOccupancy: 'Dashboard Occupancy',
  downstreamAnalytics: 'Analytics',
  downstreamLnprVisits: 'LNPR Visits',
  downstreamAlerts: 'Alerts',
  downstreamReports: 'Reports',
  downstreamAuditLog: 'Audit Log',
  downstreamStatusIndicatorLabel: '{label}: {status}. Status indicator; select to inspect details.',
  flowBlocked: 'Flow blocked by AI readiness.',
  readinessReportedHint:
    'Processor readiness reported. Live measurements and aggregate qualification are not verified here.',
  flowWaiting: 'Flow waiting for AI readiness.',
  noPublishedCalibration: 'No published calibration yet.',
  publishedCalibrationSummary:
    'Published calibration v{version}; downstream systems wait for AI readiness.',
  notRunYet: 'Not run yet',
  aiReadinessUnknown: 'AI readiness: Unknown',
  pending: 'Pending',
  publishCalibration: 'Publish Calibration',
  published: 'Published',
  publishedCalibration: 'Published calibration',
  publishing: 'Publishing...',
  rulesAffected: 'Rules affected',
  ruleDirectionRequired: '{label} needs a flow direction.',
  ruleIgnoreRegionCriteria: '{label} must not count or target a specific object class.',
  ruleIntentRequired: '{label} needs an AI intent.',
  ruleGeometryIntentMismatch: '{label} geometry does not match its selected AI intent.',
  ruleLinePointsRequired: '{label} needs two line points.',
  ruleNameRequired: '{label} needs a rule name.',
  rulePolygonPointsRequired: '{label} needs at least three polygon points.',
  ruleValidationFailed: 'Rule validation failed',
  shape: 'Shape',
  line: 'Line',
  linePurpose: 'Line purpose',
  measurementClassificationTitle: 'Physical measurement classification',
  measurementEnabled: 'Measurement enabled',
  measurementSiteExteriorEntry: 'Site exterior entry',
  measurementFloorEntry: 'Floor entry',
  measurementInternalPassage: 'Internal passage',
  measurementStoreEntry: 'Store entry',
  measurementStoreArea: 'Store area',
  measurementCommonArea: 'Common area',
  measurementAreaType: 'Area type',
  measurementAreaTypeAriaLabel: 'Measurement area type',
  measurementAreaTypePerimeter: 'Perimeter',
  measurementAreaTypeCrowd: 'Crowd',
  measurementAreaTypeDwell: 'Dwell',
  measurementAreaTypeQueue: 'Queue',
  measurementAreaTypeRestricted: 'Restricted',
  measurementAreaTypeGenericZone: 'Generic zone',
  measurementAreaTypeCustom: 'Custom',
  measurementFloor: 'Physical floor',
  measurementFloorAriaLabel: 'Measurement floor',
  measurementSelectRegisteredFloor: 'Select registered floor',
  measurementArea: 'Physical area / store',
  measurementAreaAriaLabel: 'Measurement area',
  measurementFloorScope: 'Floor scope',
  measurementClassificationHint:
    'Classify the physical scope. A door name does not classify the people using it.',
  measurementReviewTitle: 'Measurement configuration review',
  measurementReviewSummary:
    '{enabled} enabled / {configured} configured shapes. Published version: {version}. Last application receipt: {receipt}. Latest readiness is not proof of application.{unsaved}',
  measurementNotReported: 'not reported',
  measurementApplicationReceipt: 'v{version} at {appliedAt}',
  measurementUnsaved: ' Unsaved changes are not active measurements.',
  measurementPreviousVersionSummary:
    'Previous version report: v{version} — {status} at {checkedAt}. This does not establish which version is currently applied while replacement is pending.',
  measurementDrawingSource: 'Drawing / source',
  measurementPhysicalScopeDirection: 'Physical scope / direction',
  measurementConfiguration: 'Configuration',
  measurementPublishedProcessorReport: 'Published processor report',
  measurementNoRegisteredCamera: 'No registered camera',
  measurementUnclassifiedCrossing: 'Unclassified crossing',
  measurementUnclassifiedArea: 'Unclassified area',
  measurementNoRegisteredFloor: 'No registered floor',
  measurementEnterFrom: 'Enter from {direction}',
  measurementLatestAreaObservation: 'Latest area observation; no complete-coverage assumption',
  measurementPhysicalTargetNeedsReview: 'Physical target needs review',
  measurementTargetConfigured: 'Target configured',
  measurementPresentInPublishedVersion: 'Present in published v{version}',
  measurementDraftOnly: 'Draft only',
  measurementEditsPending: '; edits pending',
  measurementNotPublished: 'Not published',
  measurementNoMatchingReport: 'No matching per-measurement report',
  measurementApplicationReceiptRecorded: 'application receipt recorded',
  measurementApplicationUnconfirmed: 'application unconfirmed',
  measurementReadinessReport: '{status}; checked {checkedAt}; {applicationState}',
  measurementRequiredMetricNotReported: 'Required {metric} capability not reported',
  measurementLiveEvidenceDisclaimer:
    'Live observation freshness, continuity, physical completeness and overlapping-camera reconciliation are not verified by a save or readiness acknowledgement. Counts remain unqualified until those checks have evidence.',
  directionBottomToTop: 'Bottom -> Top',
  directionTopToBottom: 'Top -> Bottom',
  directionLeftToRight: 'Left -> Right',
  directionRightToLeft: 'Right -> Left',
  unknown: 'Unknown',
  readinessReported: 'Readiness reported',
  stale: 'Stale',
  tracked: 'Tracked',
  waiting: 'Waiting',
  noCamera: 'No camera',
  pickFeatureBeforeDrawing: 'Pick an AI intent before drawing.',
  polygon: 'Polygon',
  purpose: 'Purpose',
  registered: 'Registered',
  saveFailed: 'Save failed',
  saveQueued: 'Save queued',
  saved: 'Saved',
  saveDraft: 'Save Draft',
  savingDraft: 'Saving Draft...',
  saving: 'Saving...',
  sdDrawing: 'SD (Drawing)',
  select: 'Select',
  selectCamera: 'Select Camera',
  selectCameraFirst: 'Select a camera first.',
  selectCameraToBegin: 'Select a camera to begin drawing',
  selectFeatureType: 'Select Feature Type',
  selectRegisteredCameraCapture: 'Select a registered camera before capturing calibration frame.',
  selectRegisteredCameraPublish: 'Select a registered camera before publishing calibration.',
  selectRegisteredCameraSave: 'Select a registered camera before saving calibration.',
  shapeCreated: 'Shape Created',
  shapeRemoved: 'Shape removed.',
  temporaryPreviewFrame: 'Temporary UI preview frame',
  undo: 'Undo',
  redo: 'Redo',
  finishShape: 'Finish shape',
  unassigned: 'Unassigned',
  validationReady: 'Rules ready to publish',
  valid: 'Valid',
  needsFixes: 'Needs fixes',
  draftOnly: 'Draft only',
  draftChangesPending: 'Draft changes pending',
  draftUnsaved: 'Draft unsaved',
  draftSaved: 'Draft saved',
  aiReadiness: 'AI readiness',
  aiServiceAcknowledged: 'AI service acknowledged',
  lastTopologySyncCursor: 'Last topology sync cursor',
  fixRuleValidationErrors: 'Fix rule validation errors.',
  videoStreamNotReady: 'The video stream is not ready yet.',
  waitForFrame: 'Wait for the video stream to show a frame, then try again.',
  zoneName: 'Zone Name',
  zonesReplayAfterReconnect: 'The server is unavailable. Zones will replay after reconnect.',
  zonesSavedDescription: '{count} zone(s) saved to the server.',
  zonesSyncAfterReconnect: 'Zones will sync automatically once connectivity returns.',
} as const;

type DrawingCanvasMessages = Partial<Record<keyof typeof DEFAULT_UI_TEXT, string>>;

function isDrawingCanvasMessages(value: unknown): value is DrawingCanvasMessages {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatCanvasText(template: string, values: Record<string, string | number | undefined>) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value ?? '')),
    template,
  );
}

type AdvancedCriteriaIntent = Extract<
  CalibrationRuleIntent,
  'queue_zone' | 'dwell_zone' | 'restricted_zone' | 'lpr_gate'
>;

type ScheduleMode = 'always_active' | 'windows';
type GateFlowRole = 'entry' | 'exit' | 'bidirectional';
type LineRuleSchedule = NonNullable<ROI['lineSchedule']>;
type ScheduleDayKey = WeekdayKey;
type QueueCriteriaUiDraft = {
  alertTypeKey: string;
  severity: AiRuleCriteriaSeverity;
  queueAlertMode: 'queue' | 'crowd' | 'both';
  queueDepthThreshold: number;
  crowdThreshold?: number;
  contributesToAnalytics: boolean;
  contributesToOccupancy: boolean;
  scheduleMode: ScheduleMode;
  scheduleStartLocal: string;
  scheduleEndLocal: string;
  scheduleDays: ScheduleDayKey[];
};

const ADVANCED_CRITERIA_INTENTS = new Set<CalibrationRuleIntent>([
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);
const CAMERA_ASSIGNED_INTENTS = new Set<CalibrationRuleIntent>([
  'queue_zone',
  'dwell_zone',
  'restricted_zone',
  'lpr_gate',
]);
const CRITERIA_HASH_PLACEHOLDER =
  'sha256:0000000000000000000000000000000000000000000000000000000000000000';

function isAdvancedCriteriaIntent(
  intent: CalibrationRuleIntent | undefined,
): intent is AdvancedCriteriaIntent {
  return Boolean(intent && ADVANCED_CRITERIA_INTENTS.has(intent));
}

function isSchedulableLineIntent(
  intent: CalibrationRuleIntent | undefined,
): intent is Extract<CalibrationRuleIntent, 'entry_line' | 'exit_line'> {
  return intent === 'entry_line' || intent === 'exit_line';
}

const LINE_SCHEDULE_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

function normalizeScheduleDayKeys(days: readonly ScheduleDayKey[] | undefined): ScheduleDayKey[] {
  const selected = new Set(days?.length ? days : LINE_SCHEDULE_DAYS);
  const ordered = LINE_SCHEDULE_DAYS.filter((day) => selected.has(day));
  return ordered.length ? ordered : [...LINE_SCHEDULE_DAYS];
}

function resolveLocalTimezone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

function buildLineRuleSchedule(
  mode: ScheduleMode,
  startLocal: string,
  endLocal: string,
  daysOfWeek: readonly ScheduleDayKey[] = LINE_SCHEDULE_DAYS,
): LineRuleSchedule {
  const timezone = resolveLocalTimezone();
  if (mode === 'windows') {
    return {
      mode,
      timezone,
      windows: [
        {
          daysOfWeek: normalizeScheduleDayKeys(daysOfWeek),
          startLocal: startLocal || '09:00',
          endLocal: endLocal || '21:00',
        },
      ],
    };
  }
  return { mode: 'always_active', timezone };
}

function scheduleWindowForControl(schedule: LineRuleSchedule | undefined) {
  if (schedule?.mode === 'windows') {
    return {
      daysOfWeek: normalizeScheduleDayKeys(schedule.windows[0]?.daysOfWeek),
      startLocal: schedule.windows[0]?.startLocal ?? '09:00',
      endLocal: schedule.windows[0]?.endLocal ?? '21:00',
    };
  }
  return { daysOfWeek: [...LINE_SCHEDULE_DAYS], startLocal: '09:00', endLocal: '21:00' };
}

function normalizeLinePurpose(value: unknown): CalibrationLineType | undefined {
  return LINE_PURPOSE_VALUES.has(value as CalibrationLineType)
    ? (value as CalibrationLineType)
    : undefined;
}

function normalizeLineDirection(value: unknown): CalibrationLineEnterFrom | undefined {
  return LINE_DIRECTION_VALUES.has(value as CalibrationLineEnterFrom)
    ? (value as CalibrationLineEnterFrom)
    : undefined;
}

function lineDirectionForControl(value: CalibrationLineEnterFrom | undefined): LineDirectionValue {
  return LINE_DIRECTION_OPTIONS.some((option) => option.value === value)
    ? (value as LineDirectionValue)
    : DEFAULT_LINE_DIRECTION;
}

function normalizeRuleIntent(value: unknown): CalibrationRuleIntent | undefined {
  return RULE_INTENT_VALUES.has(value as CalibrationRuleIntent)
    ? (value as CalibrationRuleIntent)
    : undefined;
}

function normalizeRuleObjectClass(value: unknown): CalibrationRuleObjectClass | undefined {
  return RULE_OBJECT_CLASS_VALUES.has(value as CalibrationRuleObjectClass)
    ? (value as CalibrationRuleObjectClass)
    : undefined;
}

function linePurposeForIntent(intent: CalibrationRuleIntent): LinePurposeValue {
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
      return DEFAULT_LINE_PURPOSE;
  }
}

function drawModeForIntent(intent: CalibrationRuleIntent): Exclude<DrawMode, 'select'> {
  return RULE_INTENT_OPTIONS.find((option) => option.value === intent)?.geometry === 'line'
    ? 'line'
    : 'polygon';
}

function objectClassForIntent(intent: CalibrationRuleIntent): CalibrationRuleObjectClass {
  if (intent === 'lpr_gate') return 'vehicle';
  return intent === 'ignore_region' ? 'any' : DEFAULT_RULE_OBJECT_CLASS;
}

function countBehaviorForIntent(intent: CalibrationRuleIntent): NonNullable<ROI['countBehavior']> {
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

function intentForRoi(roi: ROI | null | undefined): CalibrationRuleIntent | undefined {
  if (!roi) return undefined;
  const explicit = normalizeRuleIntent(roi.intent);
  if (explicit) return explicit;
  if (roi.type === 'line') {
    switch (roi.lineType) {
      case 'entrance':
        return 'entry_line';
      case 'exit':
        return 'exit_line';
      case 'passage':
        return 'passage_line';
      case 'lpr_gate':
        return 'lpr_gate';
      default:
        return undefined;
    }
  }
  return undefined;
}

function toolPresetForRoi(roi: ROI | null | undefined): IntentToolPreset {
  if (!roi) return INTENT_TOOLBOX_PRESETS[0];
  return (
    INTENT_TOOLBOX_PRESETS.find((preset) => preset.intent === intentForRoi(roi)) ??
    INTENT_TOOLBOX_PRESETS[0]
  );
}

function normalizeRois(value: unknown): ROI[] {
  if (!Array.isArray(value)) return [];

  const normalized: Array<ROI | null> = value.map((entry) => {
    if (!entry || typeof entry !== 'object') return null;
    const item = entry as Record<string, unknown>;
    const points = Array.isArray(item.points)
      ? item.points
          .map((point) => {
            if (!point || typeof point !== 'object') return null;
            const candidate = point as { x?: unknown; y?: unknown };
            return typeof candidate.x === 'number' && typeof candidate.y === 'number'
              ? { x: candidate.x, y: candidate.y }
              : null;
          })
          .filter((point): point is Point => point !== null)
      : [];

    return {
      id: typeof item.id === 'string' && item.id.trim() ? item.id : crypto.randomUUID(),
      type: item.type === 'line' ? 'line' : 'polygon',
      points,
      ...Object.fromEntries(
        [
          'enabled',
          'isMallEntry',
          'isFloorEntry',
          'isPassage',
          'isStallEntry',
          'isStall',
          'isCommonArea',
        ]
          .filter((key) => typeof item[key] === 'boolean')
          .map((key) => [key, item[key]]),
      ),
      ...(item.measurementTarget && typeof item.measurementTarget === 'object'
        ? { measurementTarget: item.measurementTarget as ROI['measurementTarget'] }
        : {}),
      ...(typeof item.areaType === 'string' ? { areaType: item.areaType as ROI['areaType'] } : {}),
      ...(typeof item.priority === 'number' ? { priority: item.priority } : {}),
      ...(item.crowd && typeof item.crowd === 'object'
        ? { crowd: item.crowd as ROI['crowd'] }
        : {}),
      ...(typeof item.dwellThresholdSeconds === 'number'
        ? { dwellThresholdSeconds: item.dwellThresholdSeconds }
        : {}),
      ...(item.lineSchedule && typeof item.lineSchedule === 'object'
        ? { lineSchedule: item.lineSchedule as ROI['lineSchedule'] }
        : {}),
      ...(typeof item.gateDirection === 'string'
        ? { gateDirection: item.gateDirection as ROI['gateDirection'] }
        : {}),
      featureId:
        typeof item.featureId === 'string' && item.featureId.trim()
          ? item.featureId.trim()
          : undefined,
      name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : undefined,
      color: typeof item.color === 'string' && item.color.trim() ? item.color.trim() : undefined,
      lineType: item.type === 'line' ? normalizeLinePurpose(item.lineType) : undefined,
      enterFrom: item.type === 'line' ? normalizeLineDirection(item.enterFrom) : undefined,
      ruleId: typeof item.ruleId === 'string' && item.ruleId.trim() ? item.ruleId : undefined,
      intent: normalizeRuleIntent(item.intent),
      objectClass: normalizeRuleObjectClass(item.objectClass),
      countBehavior:
        item.countBehavior === 'count_in' ||
        item.countBehavior === 'count_out' ||
        item.countBehavior === 'count_net' ||
        item.countBehavior === 'count_latest' ||
        item.countBehavior === 'none'
          ? item.countBehavior
          : undefined,
    };
  });

  return normalized.filter((entry): entry is ROI => entry !== null);
}

function isRecoverableSaveError(error: unknown) {
  if (!error || typeof error !== 'object') return true;
  const status =
    typeof (error as { status?: unknown }).status === 'number'
      ? (error as { status: number }).status
      : undefined;
  if (typeof status === 'number') {
    return status >= 500;
  }
  const message = (error as Error).message?.toLowerCase() ?? '';
  return (
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('offline') ||
    message.includes('timeout')
  );
}

function pointInPolygon(test: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;
    const intersect =
      yi > test.y !== yj > test.y && test.x < ((xj - xi) * (test.y - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distanceToLineSegmentSquared(
  test: Point,
  start: Point,
  end: Point,
  size: { width: number; height: number },
) {
  if (size.width <= 0 || size.height <= 0) return Number.POSITIVE_INFINITY;
  const px = test.x * size.width;
  const py = test.y * size.height;
  const ax = start.x * size.width;
  const ay = start.y * size.height;
  const bx = end.x * size.width;
  const by = end.y * size.height;
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) {
    const pointDx = px - ax;
    const pointDy = py - ay;
    return pointDx * pointDx + pointDy * pointDy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const lineDx = px - cx;
  const lineDy = py - cy;
  return lineDx * lineDx + lineDy * lineDy;
}

function formatCalibrationTimestamp(value?: string) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

type OperationalTone = 'ready' | 'blocked' | 'stale' | 'waiting' | 'neutral';
type IntegrationFlowStepKey = 'publish' | 'read' | 'validate' | 'callback' | 'emit';
type DownstreamImpactKey = 'dashboard' | 'analytics' | 'lnpr' | 'alerts' | 'reports' | 'audit';

function operationalToneClasses(tone: OperationalTone, selected = false) {
  const base = selected ? 'ring-1 ring-blue-400/80' : '';
  if (tone === 'ready') {
    return cn(
      base,
      'border-emerald-700/70 bg-emerald-950/25 text-emerald-50 hover:border-emerald-500/80',
    );
  }
  if (tone === 'blocked') {
    return cn(base, 'border-red-700/70 bg-red-950/30 text-red-50 hover:border-red-500/80');
  }
  if (tone === 'stale') {
    return cn(base, 'border-amber-700/70 bg-amber-950/25 text-amber-50 hover:border-amber-500/80');
  }
  if (tone === 'waiting') {
    return cn(base, 'border-blue-800/70 bg-blue-950/20 text-blue-50 hover:border-blue-500/80');
  }
  return cn(base, 'border-slate-700/70 bg-slate-900/50 text-slate-100 hover:border-slate-500/80');
}

function operationalBadgeClasses(tone: OperationalTone) {
  if (tone === 'ready') return 'bg-emerald-500/15 text-emerald-200';
  if (tone === 'blocked') return 'bg-red-500/15 text-red-200';
  if (tone === 'stale') return 'bg-amber-500/15 text-amber-200';
  if (tone === 'waiting') return 'bg-blue-500/15 text-blue-200';
  return 'bg-slate-700/80 text-slate-200';
}

function geometryIdForRoi(roi: ROI) {
  return roi.id;
}

function ruleIdForRoi(roi: ROI) {
  return roi.ruleId ?? stablePrefixedId('rule', roi.id || roi.name, 'rule');
}

function isEditableKeyboardTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (target.isContentEditable) return true;
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  const role = target.getAttribute('role');
  return (
    role === 'textbox' || (role === 'combobox' && target.getAttribute('aria-expanded') === 'true')
  );
}

type SavedDiagnosticsCopy = Record<'savedDiagnosticsTitle' | 'savedDiagnosticsPreservesPublished' |
  'savedHandoffDisabled' | 'savedRuntimeUnavailable' | 'savedMeasurementUnsupported' | 'savedPredicateUnsupported' | 'savedDiagnosticsRefresh', string>;

export function SavedPublicationDiagnostics({ errors, dirty, copy, onRefresh, refreshing, runtimeUnknown }: {
  errors: CameraCalibrationValidationError[]; dirty: boolean; copy: SavedDiagnosticsCopy; onRefresh: () => void; refreshing: boolean; runtimeUnknown: boolean;
}) {
  const messages: Record<string, string> = {
    drawing_handoff_disabled: copy.savedHandoffDisabled,
    drawing_runtime_unavailable: copy.savedRuntimeUnavailable,
    drawing_measurement_unsupported: copy.savedMeasurementUnsupported,
    drawing_predicate_unsupported: copy.savedPredicateUnsupported,
  };
  const saved = dirty ? [] : errors.filter((error) => Object.hasOwn(messages, error.code));
  if (dirty || (!saved.length && !runtimeUnknown)) return null;
  return <section role="status" data-testid="saved-publication-diagnostics" className="rounded-lg border border-amber-700/60 bg-amber-950/20 p-4 text-xs text-amber-100">
    {saved.length ? <>
      <h2 className="mb-2 text-sm font-semibold">{copy.savedDiagnosticsTitle}</h2>
      <ul className="space-y-2">{saved.map((error, index) => <li key={`${error.code}:${error.path?.join('.') ?? index}`}>
        {messages[error.code]}
      </li>)}</ul>
      <p className="mt-2">{copy.savedDiagnosticsPreservesPublished}</p>
    </> : <p>{copy.savedRuntimeUnavailable}</p>}
    <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRefresh} disabled={refreshing}>
      {copy.savedDiagnosticsRefresh}
    </Button>
  </section>;
}

export function sameSavedDrawingDraft(left: CameraCalibrationModel | null, right: CameraCalibrationModel | null) {
  return Boolean(left && right && left.id === right.id && left.tenantId === right.tenantId &&
    left.registryId === right.registryId && left.audit.updatedAt === right.audit.updatedAt);
}

export function canRetryDrawingPublication(ruleSet: DrawingRuleSetDraft | null, shapeCount: number,
  advertisedRuntime: DrawingRuntimeCapabilitiesV2 | null, authorized: boolean, locallyValid: boolean) {
  if (!authorized || !locallyValid) return false;
  return ruleSet ? Boolean(advertisedRuntime) && ruleSet.rules.every((rule) => !rule.enabled || rule.reviewStatus === 'approved') : shapeCount > 0;
}

export default function VideoCanvasOverlay() {
  const { siteId: globalSiteId, requestSiteId, hasExplicitSite, setSiteId, registerSiteChangeGuard } = useGlobalSiteScope();
  const { cameras: cameraCatalog } = useInventoryCameras({ enabled: !hasExplicitSite, includeLiveStatus: false });
  const locale = useLocale();
  const tDashboard = useTranslations('dashboard');
  const { data: session, status: sessionStatus } = useSession();
  const { access, loading: accessLoading, error: accessError } = useEffectiveAccess();
  const { cameras: allCameras, loading: camerasLoading, error: camerasError, stale: camerasStale } = useCameras();
  const cameras = useMemo(() => allCameras.filter((camera) => !requestSiteId || camera.site === requestSiteId), [allCameras, requestSiteId]);
  const { agents: allAgents } = useAgents();
  const { zones: allZones } = useZonesRegistry();
  const agents = useMemo(() => allAgents.filter((agent) => !requestSiteId || agent.siteId === requestSiteId), [allAgents, requestSiteId]);
  const zones = useMemo(() => allZones.filter((zone) => !requestSiteId || agents.some((agent) => agent.id === zone.floorId)), [allZones, agents, requestSiteId]);
  const [sourceType, setSourceType] = useState<'camera' | 'rtsp'>('camera');
  const [selectedCameraId, setSelectedCameraId] = useState<string>('');
  const [rtspUrl, setRtspUrl] = useState<string>('');
  const [polygonName, setPolygonName] = useState<string>('');
  const [toolPresetId, setToolPresetId] = useState<IntentToolPresetId>('entry_line');
  const [ruleIntent, setRuleIntent] = useState<CalibrationRuleIntent>(DEFAULT_RULE_INTENT);
  const [ruleObjectClass, setRuleObjectClass] =
    useState<CalibrationRuleObjectClass>(DEFAULT_RULE_OBJECT_CLASS);
  const [lineDirection, setLineDirection] = useState<LineDirectionValue>(DEFAULT_LINE_DIRECTION);
  const [drawMode, setDrawMode] = useState<DrawMode>('select');
  const [rois, setRois] = useState<ROI[]>([]);
  const [drawingRuleSet, setDrawingRuleSet] = useState<DrawingRuleSetDraft | null>(null);
  const [canonicalRuntime, setCanonicalRuntime] = useState<DrawingRuntimeCapabilitiesV2 | null>(
    null,
  );
  const [selectedCanonicalRuleId, setSelectedCanonicalRuleId] = useState<string | null>(null);
  // Saving is a whole-camera replace. If the zones on screen did not come from the server or from
  // a stored snapshot FOR THIS CAMERA, an empty canvas is a read failure, not an empty camera — and
  // saving it deletes every zone the camera really has. This holds the camera key the canvas was
  // read from, not a boolean, so an in-flight read of a newly selected camera cannot inherit the
  // previous camera's verdict.
  const [roisReadForCamera, setRoisReadForCamera] = useState<ZonesReadForCamera>(ZONES_NOT_READ);
  const [currentPoints, setCurrentPoints] = useState<Point[]>([]);
  const [selectedRoiId, setSelectedRoiId] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<{ roiId: string; pointIndex: number } | null>(null);
  const activePointerRef = useRef<number | null>(null);
  const [mousePos, setMousePos] = useState<Point | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [, setVideoMeta] = useState<{ width: number; height: number } | null>(null);
  const [, setSaving] = useState(false);
  const [, setQueueCount] = useState(0);
  const [calibrationDraft, setCalibrationDraft] = useState<CameraCalibrationModel | null>(null);
  const publishedDraftUpdatedAtRef = useRef<string | undefined>(undefined);
  const [calibrationPublished, setCalibrationPublished] = useState<CameraCalibrationModel | null>(
    null,
  );
  const [loadingCalibration, setLoadingCalibration] = useState(false);
  const [savingCalibrationDraft, setSavingCalibrationDraft] = useState(false);
  const [publishingCalibration, setPublishingCalibration] = useState(false);
  const [checkingSavedDiagnostics, setCheckingSavedDiagnostics] = useState(false);
  const [calibrationDirty, setCalibrationDirtyState] = useState(false);
  const previousSiteId = useRef(globalSiteId);
  const editGenerationRef = useRef(0);
  const setCalibrationDirty = useCallback((dirty: boolean) => {
    if (dirty) editGenerationRef.current += 1;
    setCalibrationDirtyState(dirty);
  }, []);
  useEffect(() => {
    if (previousSiteId.current === globalSiteId) return;
    previousSiteId.current = globalSiteId;
    editGenerationRef.current += 1;
    setSelectedCameraId('');
    setRois([]);
    setCurrentPoints([]);
    setSelectedRoiId(null);
    setCalibrationDraft(null);
    setCalibrationPublished(null);
    setDrawingRuleSet(null);
    setCanonicalRuntime(null);
    setRoisReadForCamera(ZONES_NOT_READ);
    setCalibrationDirty(false);
  }, [globalSiteId, setCalibrationDirty]);
  const [, setCalibrationError] = useState<string | null>(null);
  const [capturedFrame, setCapturedFrame] = useState<CameraCalibrationModel['frame'] | null>(null);
  const [capturingFrame, setCapturingFrame] = useState(false);
  const [calibrationReadiness, setCalibrationReadiness] =
    useState<CameraCalibrationReadinessState | null>(null);
  const [currentOutput,setCurrentOutput]=useState<{scope:string;data:Awaited<ReturnType<typeof getCameraCurrentOutput>>}|null>(null);
  const [loadingCalibrationReadiness, setLoadingCalibrationReadiness] = useState(false);
  const [operationsAreas, setOperationsAreas] = useState<OperationsArea[]>([]);
  const [operationsRules, setOperationsRules] = useState<OperationsRule[]>([]);
  const [loadingOperationsChain, setLoadingOperationsChain] = useState(false);
  const [operationsChainError, setOperationsChainError] = useState<string | null>(null);
  const [activeCriteria, setActiveCriteria] = useState<AiRuleCriteria[]>([]);
  const [loadingCriteria, setLoadingCriteria] = useState(false);
  const [savingCriteria, setSavingCriteria] = useState(false);
  const [alertTypes, setAlertTypes] = useState<AlertTypeDefinition[]>([]);
  const [alertTypesError, setAlertTypesError] = useState(false);
  const [loadingAlertTypes, setLoadingAlertTypes] = useState(true);
  const [alertTypesAttempt, setAlertTypesAttempt] = useState(0);
  const [criteriaAlertTypeKey, setCriteriaAlertTypeKey] = useState('');
  const deepLinkCameraApplied = useRef(false);
  const deepLinkRuleApplied = useRef(false);
  const [criteriaSeverity, setCriteriaSeverity] = useState<AiRuleCriteriaSeverity>('medium');
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>('always_active');
  const [scheduleStartLocal, setScheduleStartLocal] = useState('09:00');
  const [scheduleEndLocal, setScheduleEndLocal] = useState('21:00');
  const [scheduleDays, setScheduleDays] = useState<ScheduleDayKey[]>([...LINE_SCHEDULE_DAYS]);
  const [lineScheduleMode, setLineScheduleMode] = useState<ScheduleMode>('always_active');
  const [lineScheduleStartLocal, setLineScheduleStartLocal] = useState('09:00');
  const [lineScheduleEndLocal, setLineScheduleEndLocal] = useState('21:00');
  const [lineScheduleDays, setLineScheduleDays] = useState<ScheduleDayKey[]>([
    ...LINE_SCHEDULE_DAYS,
  ]);
  const [queueDepthThreshold, setQueueDepthThreshold] = useState(10);
  const [crowdThreshold, setCrowdThreshold] = useState<number | undefined>(25);
  const [queueAlertMode, setQueueAlertMode] = useState<'queue' | 'crowd' | 'both'>('queue');
  const [dwellThresholdSeconds, setDwellThresholdSeconds] = useState<number | undefined>(30);
  const [minTrackConfidence, setMinTrackConfidence] = useState(0.7);
  const [presenceThreshold, setPresenceThreshold] = useState(1);
  const [contributesToOccupancy, setContributesToOccupancy] = useState(false);
  const [contributesToAnalytics, setContributesToAnalytics] = useState(true);
  const [gateFlowRole, setGateFlowRole] = useState<GateFlowRole>('bidirectional');
  const [automationAllowed, setAutomationAllowed] = useState(false);
  const [selectedIntegrationStep, setSelectedIntegrationStep] =
    useState<IntegrationFlowStepKey>('publish');
  const [selectedDownstreamImpact, setSelectedDownstreamImpact] =
    useState<DownstreamImpactKey>('dashboard');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const queueCriteriaDraftsRef = useRef(new Map<string, QueueCriteriaUiDraft>());
  const previousSelectedRoiIdRef = useRef<string | null>(null);
  const calibrationGeometryActiveRef = useRef(false);
  const captureFrameRef = useRef<(() => Promise<CapturedVideoFrame | null>) | null>(null);
  const { toast } = useToast();
  const scope = useAuthenticatedScope() ?? '';
  const pwaLifetime = useMemo(() => ({ scope, controller: new AbortController() }), [scope]);
  const pwaLifetimeRef = useRef(pwaLifetime);
  pwaLifetimeRef.current = pwaLifetime;
  const pwaCurrent = useCallback(() => Boolean(scope) && pwaLifetimeRef.current === pwaLifetime && !pwaLifetime.controller.signal.aborted, [scope, pwaLifetime]);
  useEffect(() => {
    if (pwaLifetime.controller.signal.aborted) pwaLifetime.controller = new AbortController();
    return () => pwaLifetime.controller.abort();
  }, [pwaLifetime]);
  const recoveryOwner = { user: session?.subject?.trim() ?? '', tenant: session?.tenant?.trim() ?? '' };
  const [recoveryAvailable, setRecoveryAvailable] = useState(false);
  const [recoveryCameraId, setRecoveryCameraId] = useState('');
  const [publicationPending, setPublicationPending] = useState(false);
  const calibrationReadReadyRef = useRef('');
  const recoveryCheckedRef = useRef('');
  const checkpointFingerprintRef = useRef('');
  const messages = useMessages() as {
    drawingTool?: {
      canvas?: unknown;
    };
  };
  const UI_TEXT = useMemo(() => {
    const canvasMessages = messages.drawingTool?.canvas;
    return {
      ...DEFAULT_UI_TEXT,
      ...(isDrawingCanvasMessages(canvasMessages) ? canvasMessages : {}),
    };
  }, [messages]);
  useEffect(() => registerSiteChangeGuard(() => {
    if (savingCalibrationDraft || publishingCalibration || savingCriteria) return false;
    const accepted = !(calibrationDirty || currentPoints.length) || window.confirm(UI_TEXT.unsavedChangesConfirm);
    if (accepted) { clearDrawingCheckpoint(drawingCheckpointStorage()); setRecoveryAvailable(false); }
    return accepted;
  }), [registerSiteChangeGuard, savingCalibrationDraft, publishingCalibration, savingCriteria, calibrationDirty, currentPoints.length, UI_TEXT.unsavedChangesConfirm]);
  useEffect(() => {
    if (hasExplicitSite || deepLinkCameraApplied.current) return;
    const cameraId = new URLSearchParams(window.location.search).get('cameraId');
    const camera = cameraCatalog.find((entry) => entry.id === cameraId || entry.cameraId === cameraId);
    if (camera?.site && camera.site !== globalSiteId) setSiteId(camera.site);
  }, [cameraCatalog, globalSiteId, hasExplicitSite, setSiteId]);
  const measurementAreaTypeLabels: Record<string, string> = {
    perimeter: UI_TEXT.measurementAreaTypePerimeter,
    crowd: UI_TEXT.measurementAreaTypeCrowd,
    dwell: UI_TEXT.measurementAreaTypeDwell,
    queue: UI_TEXT.measurementAreaTypeQueue,
    restricted: UI_TEXT.measurementAreaTypeRestricted,
    generic_zone: UI_TEXT.measurementAreaTypeGenericZone,
    custom: UI_TEXT.measurementAreaTypeCustom,
  };
  const intentLabel = useCallback(
    (intent: CalibrationRuleIntent | undefined) => {
      switch (intent) {
        case 'entry_line':
          return UI_TEXT.intentEntryLine;
        case 'exit_line':
          return UI_TEXT.intentExitLine;
        case 'passage_line':
          return UI_TEXT.intentPassageLine;
        case 'count_zone':
          return UI_TEXT.intentCountZone;
        case 'queue_zone':
          return UI_TEXT.intentQueueZone;
        case 'dwell_zone':
          return UI_TEXT.intentDwellZone;
        case 'restricted_zone':
          return UI_TEXT.intentRestrictedZone;
        case 'lpr_gate':
          return UI_TEXT.intentLprGate;
        case 'ignore_region':
          return UI_TEXT.intentIgnoreRegion;
        default:
          return UI_TEXT.unassigned;
      }
    },
    [UI_TEXT],
  );
  const objectClassLabel = useCallback(
    (value: CalibrationRuleObjectClass) => {
      switch (value) {
        case 'person':
          return UI_TEXT.objectClassPerson;
        case 'vehicle':
          return UI_TEXT.objectClassVehicle;
        case 'bag':
          return UI_TEXT.objectClassBag;
        case 'any':
          return UI_TEXT.objectClassAny;
      }
    },
    [UI_TEXT],
  );
  const lineDirectionLabel = useCallback(
    (value: CalibrationLineEnterFrom | undefined) => {
      switch (value) {
        case 'bottom':
          return UI_TEXT.directionBottomToTop;
        case 'top':
          return UI_TEXT.directionTopToBottom;
        case 'left':
          return UI_TEXT.directionLeftToRight;
        case 'right':
          return UI_TEXT.directionRightToLeft;
        case 'unknown':
          return UI_TEXT.unknown;
        default:
          return UI_TEXT.directionBottomToTop;
      }
    },
    [UI_TEXT],
  );
  const countBehaviorLabel = useCallback(
    (value: ROI['countBehavior']) => {
      switch (value) {
        case 'count_in':
          return UI_TEXT.countIn;
        case 'count_out':
          return UI_TEXT.countOut;
        case 'count_net':
          return UI_TEXT.countNet;
        case 'count_latest':
          return UI_TEXT.countLatest;
        case 'none':
          return UI_TEXT.ignored;
        default:
          return UI_TEXT.notSet;
      }
    },
    [UI_TEXT],
  );
  const localizedIntentToolboxPresets = useMemo(
    () =>
      INTENT_TOOLBOX_PRESETS.map((preset) => ({
        ...preset,
        label: intentLabel(preset.intent),
      })),
    [intentLabel],
  );
  const localizedDeferredIntentPresets = useMemo(
    () =>
      DEFERRED_INTENT_PRESETS.map((preset) => ({
        ...preset,
        label: UI_TEXT.deferredBaggageWatchZone,
      })),
    [UI_TEXT],
  );
  const localizedRuleIntentOptions = useMemo(
    () =>
      RULE_INTENT_OPTIONS.map((option) => ({
        ...option,
        label: intentLabel(option.value),
      })),
    [intentLabel],
  );
  const localizedRuleObjectClassOptions = useMemo(
    () =>
      RULE_OBJECT_CLASS_OPTIONS.map((option) => ({
        ...option,
        label: objectClassLabel(option.value),
      })),
    [objectClassLabel],
  );
  const localizedLineDirectionOptions = useMemo(
    () =>
      LINE_DIRECTION_OPTIONS.map((option) => ({
        ...option,
        label: lineDirectionLabel(option.value),
      })),
    [lineDirectionLabel],
  );

  const selectedCamera = useMemo(
    () => cameras.find((camera) => camera.id === selectedCameraId),
    [cameras, selectedCameraId],
  );
  const selectedCameraAssignedIntents = useMemo(() => {
    const intents = selectedCamera?.enabledAiRuleIntents;
    return new Set<CalibrationRuleIntent>(Array.isArray(intents) ? intents : []);
  }, [selectedCamera]);
  const isIntentAvailableForCamera = useCallback(
    (intent: CalibrationRuleIntent) => {
      if (intent === 'ignore_region') return true;
      if (!CAMERA_ASSIGNED_INTENTS.has(intent)) return true;
      if (!selectedCameraId) return false;
      if (!selectedCameraAssignedIntents.has(intent)) return false;
      if (intent === 'lpr_gate') {
        return selectedCamera?.lnprEnabled === true;
      }
      return true;
    },
    [selectedCamera, selectedCameraAssignedIntents, selectedCameraId],
  );
  const selectedRoi = useMemo(
    () => rois.find((roi) => roi.id === selectedRoiId) ?? null,
    [rois, selectedRoiId],
  );
  const selectedToolPreset = useMemo(
    () =>
      selectedRoi
        ? toolPresetForRoi(selectedRoi)
        : (INTENT_TOOLBOX_PRESETS.find((preset) => preset.id === toolPresetId) ??
          INTENT_TOOLBOX_PRESETS[0]),
    [selectedRoi, toolPresetId],
  );
  const selectedToolPresetLabel = intentLabel(selectedToolPreset.intent);
  const activeRuleIntent =
    intentForRoi(selectedRoi) ?? (selectedRoi?.type === 'polygon' ? 'count_zone' : ruleIntent);
  const activeRuleObjectClass =
    selectedRoi?.objectClass ??
    (selectedRoi ? objectClassForIntent(activeRuleIntent) : ruleObjectClass);
  const activeCountBehavior =
    selectedRoi?.countBehavior ?? countBehaviorForIntent(activeRuleIntent);
  const activeRuleName = selectedRoi?.name ?? polygonName;
  const intentOptionsForContext = useMemo(() => {
    const baseOptions = !selectedRoi
      ? localizedRuleIntentOptions
      : localizedRuleIntentOptions.filter((option) => option.geometry === selectedRoi.type);
    return baseOptions.filter(
      (option) => option.value === selectedRoi?.intent || isIntentAvailableForCamera(option.value),
    );
  }, [isIntentAvailableForCamera, localizedRuleIntentOptions, selectedRoi]);
  const showLineSettings = drawMode === 'line' || selectedRoi?.type === 'line';
  const showLineSchedule =
    isSchedulableLineIntent(activeRuleIntent) && (showLineSettings || !selectedRoi);

  const sdCameraId = selectedCamera?.cameraId?.trim() || selectedCamera?.id || '';
  const sdAgentId = selectedCamera?.agentId?.trim();
  const sdWhepUrl = selectedCamera?.streams?.sd;
  const hasSource = sourceType === 'camera' ? Boolean(selectedCameraId) : Boolean(rtspUrl);
  const calibrationRegistryId = useMemo(
    () => resolveCalibrationRegistryId(selectedCamera),
    [selectedCamera],
  );
  const requestContextRef = useRef({
    camera: '',
    epoch: 0,
    capture: 0,
    save: 0,
    criteria: 0,
    publish: 0,
    capability: 0,
  });
  const requestCamera = JSON.stringify([scope, sourceType, calibrationRegistryId ?? '']);
  if (requestContextRef.current.camera !== requestCamera) {
    requestContextRef.current.camera = requestCamera;
    requestContextRef.current.epoch += 1;
  }
  const beginRequest = useCallback((operation: 'capture' | 'save' | 'criteria' | 'publish' | 'capability') => {
    const context = requestContextRef.current;
    const epoch = context.epoch;
    const requestId = ++context[operation];
    const editGeneration = editGenerationRef.current;
    return {
      current: () =>
        pwaCurrent() &&
        requestContextRef.current.epoch === epoch &&
        requestContextRef.current[operation] === requestId,
      unchanged: () => editGenerationRef.current === editGeneration,
    };
  }, [pwaCurrent]);
  const displayCalibration = calibrationPublished ?? calibrationDraft;
  const calibrationVersion = calibrationPublished?.calibrationVersion;
  const publishedShapesById = useMemo(
    () => new Map(cameraCalibrationToRois(calibrationPublished).map((roi) => [roi.id, roi])),
    [calibrationPublished],
  );
  const calibrationUpdatedAt =
    calibrationPublished?.audit.publishedAt ??
    calibrationPublished?.audit.updatedAt ??
    calibrationDraft?.audit.updatedAt;
  const visibleOutput=currentOutput?.scope===scope&&currentOutput.data.registryId===calibrationRegistryId&&currentOutput.data.tenantId===session?.tenant&&currentOutput.data.calibrationVersion===calibrationVersion?currentOutput.data:null;
  const observedOutputCount=visibleOutput?.bindings.filter(binding=>binding.status==='observed').length??0;
  const activeReadiness = pickCameraCalibrationReadiness({
    data: {
      ...calibrationReadiness?.data,
      publishedCalibrationVersion: calibrationVersion ?? null,
    },
  });
  // Topology includes an aggregate application time only when all current assignments have receipts.
  const lastApplicationReceipt = activeReadiness?.appliedAt ? activeReadiness : null;
  const isAdvancedRuleSelected = isAdvancedCriteriaIntent(activeRuleIntent);
  const selectedRuleId = drawingRuleSet
    ? (selectedCanonicalRuleId ?? undefined)
    : selectedRoi
      ? ruleIdForRoi(selectedRoi)
      : undefined;
  useEffect(() => {
    if (!drawingRuleSet) return;
    if (
      drawingRuleSet.rules.some(
        (rule) => rule.ruleId === selectedCanonicalRuleId && rule.geometryId === selectedRoiId,
      )
    )
      return;
    const deepLink = new URLSearchParams(window.location.search).get('ruleId');
    const next =
      drawingRuleSet.rules.find(
        (rule) => rule.geometryId === selectedRoiId && rule.ruleId === deepLink,
      ) ?? drawingRuleSet.rules.find((rule) => rule.geometryId === selectedRoiId);
    setSelectedCanonicalRuleId(next?.ruleId ?? null);
  }, [drawingRuleSet, selectedRoiId, selectedCanonicalRuleId]);
  const activeSelectedCriteria = useMemo(() => {
    if (!selectedRuleId) return undefined;
    return activeCriteria.find((criteria) => criteria.ruleId === selectedRuleId);
  }, [activeCriteria, selectedRuleId]);
  const activeRuleAlertTypeKey =
    selectedRoi && Object.prototype.hasOwnProperty.call(selectedRoi, 'alertTypeKey')
      ? (selectedRoi.alertTypeKey ?? '')
      : (activeSelectedCriteria?.alertTypeKey ?? criteriaAlertTypeKey);
  const selectedAlertType = alertTypes.find((row) => row.key === activeRuleAlertTypeKey);
  const selectedRuleReadiness = pickCameraCalibrationRuleReadiness(activeReadiness, {
    ruleId: selectedRoi ? ruleIdForRoi(selectedRoi) : undefined,
    geometryId: selectedRoi ? geometryIdForRoi(selectedRoi) : undefined,
    intent: activeRuleIntent,
    criteriaRevisionId: activeSelectedCriteria?.criteriaRevisionId,
    criteriaHash: activeSelectedCriteria?.criteriaHash,
  });
  const selectedRuleReadinessStatus = selectedRuleReadiness?.status;
  const queueCriteriaUiDraft: QueueCriteriaUiDraft = {
    alertTypeKey: criteriaAlertTypeKey,
    severity: criteriaSeverity,
    queueAlertMode,
    queueDepthThreshold,
    crowdThreshold,
    contributesToAnalytics,
    contributesToOccupancy,
    scheduleMode,
    scheduleStartLocal,
    scheduleEndLocal,
    scheduleDays,
  };
  const queueCriteriaUiDraftRef = useRef(queueCriteriaUiDraft);
  queueCriteriaUiDraftRef.current = queueCriteriaUiDraft;
  const restoringSelectionRef = useRef(false);

  useEffect(() => {
    const previousRoiId = previousSelectedRoiIdRef.current;
    if (previousRoiId && previousRoiId !== selectedRoiId) {
      const previousRoi = rois.find((roi) => roi.id === previousRoiId);
      if (previousRoi && intentForRoi(previousRoi) === 'queue_zone') {
        queueCriteriaDraftsRef.current.set(
          ruleIdForRoi(previousRoi),
          queueCriteriaUiDraftRef.current,
        );
      }
    }
    previousSelectedRoiIdRef.current = selectedRoiId;
  }, [rois, selectedRoiId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingAlertTypes(true);
    setAlertTypesError(false);
    fetch('/web-api/alert-types', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Alert Types unavailable');
        const payload = await response.json();
        const rows = Array.isArray(payload) ? payload : payload.data;
        const parsed = AlertTypeDefinitionSchema.array().parse(rows);
        if (!cancelled) setAlertTypes(parsed);
      })
      .catch(() => {
        if (!cancelled) setAlertTypesError(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingAlertTypes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [alertTypesAttempt]);

  useEffect(() => {
    if (restoringSelectionRef.current) {
      restoringSelectionRef.current = false;
      return;
    }
    if (selectedRuleId && activeRuleIntent === 'queue_zone') {
      const draft = queueCriteriaDraftsRef.current.get(selectedRuleId);
      if (draft) {
        setCriteriaAlertTypeKey(draft.alertTypeKey);
        setCriteriaSeverity(draft.severity);
        setQueueAlertMode(draft.queueAlertMode);
        setQueueDepthThreshold(draft.queueDepthThreshold);
        setCrowdThreshold(draft.crowdThreshold);
        setContributesToAnalytics(draft.contributesToAnalytics);
        setContributesToOccupancy(draft.contributesToOccupancy);
        setScheduleMode(draft.scheduleMode);
        setScheduleStartLocal(draft.scheduleStartLocal);
        setScheduleEndLocal(draft.scheduleEndLocal);
        setScheduleDays([...draft.scheduleDays]);
        return;
      }
    }
    setCriteriaAlertTypeKey(activeSelectedCriteria?.alertTypeKey ?? '');
    setCriteriaSeverity(activeSelectedCriteria?.severity ?? 'medium');
    setContributesToAnalytics(activeSelectedCriteria?.contributesToAnalytics ?? true);
    setContributesToOccupancy(activeSelectedCriteria?.contributesToOccupancy ?? false);
    setScheduleMode(activeSelectedCriteria?.schedule.mode ?? 'always_active');
    if (activeSelectedCriteria?.schedule.mode === 'windows') {
      const window = activeSelectedCriteria.schedule.windows[0];
      setScheduleDays(window.daysOfWeek);
      setScheduleStartLocal(window.startLocal);
      setScheduleEndLocal(window.endLocal);
    } else {
      setScheduleDays([...LINE_SCHEDULE_DAYS]);
      setScheduleStartLocal('09:00');
      setScheduleEndLocal('21:00');
    }
    if (!activeSelectedCriteria && activeRuleIntent === 'queue_zone') {
      setQueueAlertMode('queue');
      setQueueDepthThreshold(10);
      setCrowdThreshold(25);
    } else if (activeSelectedCriteria?.intent === 'queue_zone') {
      setQueueDepthThreshold(activeSelectedCriteria.queueDepthThreshold ?? 10);
      setCrowdThreshold(activeSelectedCriteria.crowdThreshold);
      setQueueAlertMode(
        activeSelectedCriteria.queueDepthThreshold !== undefined &&
          activeSelectedCriteria.crowdThreshold !== undefined
          ? 'both'
          : activeSelectedCriteria.crowdThreshold !== undefined
            ? 'crowd'
            : 'queue',
      );
    }
    if (activeSelectedCriteria?.intent === 'dwell_zone') {
      setDwellThresholdSeconds(activeSelectedCriteria.dwellThresholdSeconds);
      setMinTrackConfidence(activeSelectedCriteria.minTrackConfidence ?? 0.5);
    }
    if (activeSelectedCriteria?.intent === 'restricted_zone') {
      setPresenceThreshold(activeSelectedCriteria.presenceThreshold);
      setDwellThresholdSeconds(activeSelectedCriteria.dwellThresholdSeconds);
    }
    if (activeSelectedCriteria?.intent === 'lpr_gate') {
      setGateFlowRole(activeSelectedCriteria.gateFlowRole);
      setAutomationAllowed(activeSelectedCriteria.automationAllowed);
    }
  }, [selectedRoiId, selectedRuleId, activeRuleIntent, activeSelectedCriteria]);

  useEffect(() => {
    if (deepLinkCameraApplied.current) return;
    const cameraId = new URLSearchParams(window.location.search).get('cameraId');
    const camera = cameras.find((entry) => entry.id === cameraId || entry.cameraId === cameraId);
    if (camera) {
      setSelectedCameraId(camera.id);
      deepLinkCameraApplied.current = true;
    }
  }, [cameras]);

  useEffect(() => {
    if (!deepLinkCameraApplied.current || deepLinkRuleApplied.current || loadingCalibration) return;
    const ruleId = new URLSearchParams(window.location.search).get('ruleId');
    const canonical = drawingRuleSet?.rules.find((rule) => rule.ruleId === ruleId);
    const roi = rois.find((entry) =>
      canonical ? entry.id === canonical.geometryId : ruleIdForRoi(entry) === ruleId,
    );
    if (roi) {
      setSelectedRoiId(roi.id);
      if (canonical) setSelectedCanonicalRuleId(canonical.ruleId);
      deepLinkRuleApplied.current = true;
    }
  }, [rois, drawingRuleSet, loadingCalibration]);

  const selectedRuleReadinessHash = selectedRuleReadiness?.criteriaHash;
  const selectedRuleReadinessEcho = selectedRuleReadinessHash
    ? formatCanvasText(UI_TEXT.criteriaHashEcho, {
        hash: `${selectedRuleReadinessHash.slice(0, 19)}...`,
      })
    : undefined;
  const selectedRuleReadinessLabel = loadingCalibrationReadiness
    ? UI_TEXT.loading
    : selectedRuleReadinessStatus === 'ready'
      ? UI_TEXT.ready
      : selectedRuleReadinessStatus === 'blocked' || selectedRuleReadinessStatus === 'error'
        ? UI_TEXT.blocked
        : selectedRuleReadinessStatus === 'stale'
          ? UI_TEXT.stale
          : UI_TEXT.notReported;
  const selectedRuleReadinessVariant =
    selectedRuleReadinessStatus === 'ready'
      ? 'default'
      : selectedRuleReadinessStatus === 'blocked' || selectedRuleReadinessStatus === 'error'
        ? 'destructive'
        : selectedRuleReadinessStatus === 'stale'
          ? 'secondary'
          : 'outline';
  const ruleReadinessRows = (activeReadiness?.ruleReadiness ?? []).slice(0, 6).map((rule) => {
    const statusLabel =
      rule.status === 'ready'
        ? UI_TEXT.ready
        : rule.status === 'blocked' || rule.status === 'error'
          ? UI_TEXT.blocked
          : rule.status === 'stale'
            ? UI_TEXT.stale
            : UI_TEXT.notReported;
    const variant =
      rule.status === 'ready'
        ? ('default' as const)
        : rule.status === 'blocked' || rule.status === 'error'
          ? ('destructive' as const)
          : rule.status === 'stale'
            ? ('secondary' as const)
            : ('outline' as const);
    const criteriaHashEcho = rule.criteriaHash
      ? formatCanvasText(UI_TEXT.criteriaHashEcho, {
          hash: `${rule.criteriaHash.slice(0, 19)}...`,
        })
      : undefined;
    return {
      key: `${rule.ruleId}:${rule.geometryId}:${rule.criteriaRevisionId ?? ''}`,
      label: `${rule.ruleId} / ${intentLabel(rule.intent)}`,
      statusLabel,
      variant,
      criteriaHash: rule.criteriaHash,
      criteriaHashEcho,
    };
  });
  const aiServiceAcknowledgement = loadingCalibrationReadiness
    ? UI_TEXT.loading
    : activeReadiness?.status === 'ready'
      ? UI_TEXT.acknowledged
      : activeReadiness?.status === 'blocked' || activeReadiness?.status === 'error'
        ? UI_TEXT.blocked
        : activeReadiness?.status === 'stale'
          ? UI_TEXT.stale
          : UI_TEXT.waiting;
  const downstreamImpactStatus = !calibrationVersion
    ? UI_TEXT.pending
    : activeReadiness?.status === 'ready'
      ? UI_TEXT.readinessReported
      : activeReadiness?.status === 'blocked' || activeReadiness?.status === 'error'
        ? UI_TEXT.blocked
        : activeReadiness?.status === 'stale'
          ? UI_TEXT.stale
          : UI_TEXT.awaitingAi;
  const downstreamImpactSummary = calibrationVersion
    ? formatCanvasText(UI_TEXT.publishedCalibrationSummary, { version: calibrationVersion })
    : UI_TEXT.noPublishedCalibration;
  const cursorEvidence = publishedTopologyCursor(calibrationReadiness, calibrationVersion);
  const latestTopologyCursor = cursorEvidence?.cursor;
  const topologyCursorVerified = cursorEvidence?.verified;
  const readinessTone: OperationalTone =
    activeReadiness?.status === 'ready'
      ? 'ready'
      : activeReadiness?.status === 'blocked' || activeReadiness?.status === 'error'
        ? 'blocked'
        : activeReadiness?.status === 'stale'
          ? 'stale'
          : 'waiting';
  const chainStatusItems = useMemo<
    Array<{ key: string; label: string; status: string; detail: string; tone: OperationalTone }>
  >(() => {
    const selectedCameraRecord = selectedCamera as
      | { id?: string; cameraId?: string; siteId?: string; site?: string }
      | undefined;
    const siteId = selectedCameraRecord?.siteId ?? selectedCameraRecord?.site;
    const cameraKeys = new Set(
      [calibrationRegistryId, selectedCameraRecord?.id, selectedCameraRecord?.cameraId].filter(
        (value): value is string => Boolean(value),
      ),
    );
    const matchingAreas = operationsAreas.filter((area) => {
      if (siteId && area.siteId && area.siteId !== siteId) return false;
      return (area.cameraIds ?? []).some((cameraId) => cameraKeys.has(cameraId));
    });
    const publishedGeometry = calibrationPublished
      ? cameraCalibrationToRois(calibrationPublished)
      : [];
    const publishedLineIds = new Set(
      publishedGeometry
        .filter((roi) => roi.enabled !== false && roi.type === 'line')
        .map((roi) => geometryIdForRoi(roi)),
    );
    const publishedPolygonIds = new Set(
      publishedGeometry
        .filter(
          (roi) =>
            roi.enabled !== false &&
            roi.type === 'polygon' &&
            intentForRoi(roi) !== 'ignore_region',
        )
        .map((roi) => geometryIdForRoi(roi)),
    );
    const publishedIgnoreRegionIds = new Set(
      publishedGeometry
        .filter(
          (roi) =>
            roi.enabled !== false &&
            roi.type === 'polygon' &&
            intentForRoi(roi) === 'ignore_region',
        )
        .map((roi) => geometryIdForRoi(roi)),
    );
    const hasPublishedGeometry =
      publishedLineIds.size > 0 ||
      publishedPolygonIds.size > 0 ||
      publishedIgnoreRegionIds.size > 0;
    const drawingMapped = matchingAreas.some((area) =>
      (area.drawingRefs ?? []).some((ref) => {
        if (ref.registryId !== calibrationRegistryId) return false;
        if (ref.calibrationVersion !== calibrationVersion) return false;
        if (!hasPublishedGeometry) return true;
        return (
          (ref.lineIds ?? []).some((id) => publishedLineIds.has(id)) ||
          (ref.polygonIds ?? []).some((id) => publishedPolygonIds.has(id)) ||
          (ref.ignoreRegionIds ?? []).some((id) => publishedIgnoreRegionIds.has(id))
        );
      }),
    );
    const matchingAreaIds = new Set(matchingAreas.map((area) => area.id));
    const readyRules = operationsRules.filter(
      (rule) =>
        matchingAreaIds.has(rule.areaId) &&
        rule.enabled &&
        String(rule.deployabilityStatus).toLowerCase() === 'ready',
    );
    const ledgerErrorDetail = operationsChainError
      ? UI_TEXT.chainLedgerUnavailable
      : loadingOperationsChain
        ? UI_TEXT.loading
        : '';
    const areaDetail =
      ledgerErrorDetail ||
      (matchingAreas.length > 0
        ? matchingAreas.map((area) => area.name?.trim() ? area.name : UI_TEXT.configuredNameUnavailable).join(', ')
        : UI_TEXT.chainLedgerAreaMissing);
    const mappingDetail =
      ledgerErrorDetail ||
      (drawingMapped
        ? `v${calibrationVersion}`
        : matchingAreas.length > 0
          ? UI_TEXT.chainLedgerDrawingRefsMissing
          : UI_TEXT.chainLedgerAreaMissing);
    const ruleDetail =
      ledgerErrorDetail ||
      (readyRules.length > 0
        ? readyRules.map((rule) => rule.name?.trim() ? rule.name : UI_TEXT.configuredNameUnavailable).join(', ')
        : UI_TEXT.chainLedgerRuleMissing);
    const chainReady =
      Boolean(selectedCamera) &&
      Boolean(calibrationVersion) &&
      activeReadiness?.status === 'ready' &&
      drawingMapped &&
      readyRules.length > 0;
    return [
      {
        key: 'registered-camera',
        label: UI_TEXT.chainRegisteredCamera,
        status: selectedCamera ? UI_TEXT.ready : UI_TEXT.blocked,
        detail: selectedCameraRecord?.id ?? UI_TEXT.chainSelectedCameraMissing,
        tone: selectedCamera ? 'ready' : 'blocked',
      },
      {
        key: 'published-calibration',
        label: UI_TEXT.chainPublishedCalibration,
        status: calibrationVersion ? UI_TEXT.published : UI_TEXT.blocked,
        detail: calibrationVersion
          ? `v${calibrationVersion}`
          : UI_TEXT.chainPublishedCalibrationMissing,
        tone: calibrationVersion ? 'ready' : 'blocked',
      },
      {
        key: 'ai-readiness',
        label: UI_TEXT.chainAiReadiness,
        status: aiServiceAcknowledgement,
        detail:
          activeReadiness?.workerId ??
          activeReadiness?.sourceSystem ??
          UI_TEXT.chainAiReadinessMissing,
        tone: activeReadiness ? readinessTone : 'waiting',
      },
      {
        key: 'ledger-area',
        label: UI_TEXT.chainLedgerAreaMapping,
        status:
          operationsChainError || loadingOperationsChain
            ? UI_TEXT.waiting
            : matchingAreas.length > 0
              ? UI_TEXT.tracked
              : UI_TEXT.blocked,
        detail: areaDetail,
        tone:
          operationsChainError || loadingOperationsChain
            ? 'waiting'
            : matchingAreas.length > 0
              ? 'ready'
              : 'blocked',
      },
      {
        key: 'ledger-drawing-refs',
        label: UI_TEXT.downstreamAuditLog,
        status:
          operationsChainError || loadingOperationsChain
            ? UI_TEXT.waiting
            : drawingMapped
              ? UI_TEXT.tracked
              : UI_TEXT.blocked,
        detail: mappingDetail,
        tone:
          operationsChainError || loadingOperationsChain
            ? 'waiting'
            : drawingMapped
              ? 'ready'
              : 'blocked',
      },
      {
        key: 'ledger-rule',
        label: UI_TEXT.chainEnabledLedgerRule,
        status:
          operationsChainError || loadingOperationsChain
            ? UI_TEXT.waiting
            : readyRules.length > 0
              ? UI_TEXT.ready
              : UI_TEXT.blocked,
        detail: ruleDetail,
        tone:
          operationsChainError || loadingOperationsChain
            ? 'waiting'
            : readyRules.length > 0
              ? 'ready'
              : 'blocked',
      },
      {
        key: 'report-provenance',
        label: UI_TEXT.chainReportReadyProvenance,
        status: chainReady ? UI_TEXT.ready : UI_TEXT.waiting,
        detail: chainReady ? UI_TEXT.chainReportReady : UI_TEXT.flowWaiting,
        tone: chainReady ? 'ready' : 'waiting',
      },
    ];
  }, [
    UI_TEXT,
    activeReadiness,
    aiServiceAcknowledgement,
    calibrationPublished,
    calibrationRegistryId,
    calibrationVersion,
    loadingOperationsChain,
    operationsAreas,
    operationsChainError,
    operationsRules,
    readinessTone,
    selectedCamera,
  ]);
  const integrationFlowSteps = useMemo<
    Array<{
      key: IntegrationFlowStepKey;
      label: string;
      status: string;
      detail: string;
      tone: OperationalTone;
    }>
  >(
    () => [
      {
        key: 'publish',
        label: UI_TEXT.integrationStepPublish,
        status: calibrationVersion ? UI_TEXT.published : UI_TEXT.pending,
        detail: calibrationVersion ? `v${calibrationVersion}` : UI_TEXT.draftOnly,
        tone: calibrationVersion ? 'ready' : 'neutral',
      },
      {
        key: 'read',
        label: UI_TEXT.integrationStepRead,
        status: topologyCursorVerified ? UI_TEXT.integrationCursorValidated
          : latestTopologyCursor ? UI_TEXT.integrationCursorReported : UI_TEXT.waiting,
        detail: latestTopologyCursor ? formatCanvasText(
          topologyCursorVerified ? UI_TEXT.integrationCursorValidatedDetail : UI_TEXT.integrationCursorReportedDetail,
          { cursor: latestTopologyCursor },
        ) : UI_TEXT.notReported,
        tone: topologyCursorVerified ? 'ready' : latestTopologyCursor ? 'neutral' : 'waiting',
      },
      {
        key: 'validate',
        label: UI_TEXT.integrationStepValidate,
        status: activeReadiness ? aiServiceAcknowledgement : UI_TEXT.notReported,
        detail: activeReadiness ? aiServiceAcknowledgement : UI_TEXT.notReported,
        tone: activeReadiness ? readinessTone : 'neutral',
      },
      {
        key: 'callback',
        label: UI_TEXT.integrationStepCallback,
        status: activeReadiness ? aiServiceAcknowledgement : UI_TEXT.waiting,
        detail: activeReadiness?.workerId ?? activeReadiness?.sourceSystem ?? UI_TEXT.notReported,
        tone: activeReadiness ? readinessTone : 'waiting',
      },
      {
        key: 'emit',
        label: UI_TEXT.integrationStepEmit,
        status: observedOutputCount ? UI_TEXT.integrationOutputObserved : UI_TEXT.integrationOutputUnverified,
        detail: observedOutputCount && visibleOutput ? formatCanvasText(UI_TEXT.integrationOutputObservedDetail,{observed:observedOutputCount,total:visibleOutput.bindings.length}) : UI_TEXT.integrationOutputEvidenceUnavailable,
        tone: 'neutral',
      },
    ],
    [
      UI_TEXT,
      activeReadiness,
      observedOutputCount,
      visibleOutput,
      aiServiceAcknowledgement,
      calibrationVersion,
      latestTopologyCursor,
      topologyCursorVerified,
      readinessTone,
    ],
  );
  const selectedIntegrationFlowStep =
    integrationFlowSteps.find((step) => step.key === selectedIntegrationStep) ??
    integrationFlowSteps[0];
  const downstreamImpactItems = useMemo<
    Array<{
      key: DownstreamImpactKey;
      label: string;
      status: string;
      tone: OperationalTone;
      icon: LucideIcon;
    }>
  >(
    () => [
      {
        key: 'dashboard',
        label: UI_TEXT.downstreamDashboardOccupancy,
        status: downstreamImpactStatus,
        tone: calibrationVersion ? readinessTone : 'neutral',
        icon: Users,
      },
      {
        key: 'analytics',
        label: UI_TEXT.downstreamAnalytics,
        status: downstreamImpactStatus,
        tone: calibrationVersion ? readinessTone : 'neutral',
        icon: ChartNoAxesCombined,
      },
      {
        key: 'lnpr',
        label: UI_TEXT.downstreamLnprVisits,
        status: activeRuleObjectClass === 'vehicle' ? downstreamImpactStatus : UI_TEXT.noChange,
        tone: activeRuleObjectClass === 'vehicle' && calibrationVersion ? readinessTone : 'neutral',
        icon: ScanLine,
      },
      {
        key: 'alerts',
        label: UI_TEXT.downstreamAlerts,
        status: rois.length > 0 ? UI_TEXT.rulesAffected : UI_TEXT.noRules,
        tone: rois.length > 0 ? (calibrationVersion ? readinessTone : 'waiting') : 'neutral',
        icon: Bell,
      },
      {
        key: 'reports',
        label: UI_TEXT.downstreamReports,
        status: downstreamImpactStatus,
        tone: calibrationVersion ? readinessTone : 'neutral',
        icon: FileText,
      },
      {
        key: 'audit',
        label: UI_TEXT.downstreamAuditLog,
        status: calibrationDirty ? UI_TEXT.pending : UI_TEXT.tracked,
        tone: calibrationDirty ? 'waiting' : 'ready',
        icon: ClipboardList,
      },
    ],
    [
      UI_TEXT,
      activeRuleObjectClass,
      calibrationDirty,
      calibrationVersion,
      downstreamImpactStatus,
      readinessTone,
      rois.length,
    ],
  );
  const selectedDownstreamImpactItem =
    downstreamImpactItems.find((item) => item.key === selectedDownstreamImpact) ??
    downstreamImpactItems[0];
  const ruleValidationErrors = useMemo<CameraCalibrationValidationError[]>(() => {
    const errors: CameraCalibrationValidationError[] = [];
    rois.forEach((roi, index) => {
      const intent = intentForRoi(roi);
      const label = roi.name?.trim() ? roi.name : `${UI_TEXT.shape} ${index + 1}`;
      if (!roi.name?.trim()) {
        errors.push({
          code: 'rule.name_required',
          message: formatCanvasText(UI_TEXT.ruleNameRequired, { label }),
          path: [`rois.${index}.name`],
          severity: 'error',
        });
      }
      if (!intent) {
        errors.push({
          code: 'rule.intent_required',
          message: formatCanvasText(UI_TEXT.ruleIntentRequired, { label }),
          path: [`rois.${index}.intent`],
          severity: 'error',
        });
      }
      if (intent && drawModeForIntent(intent) !== roi.type) {
        errors.push({
          code: 'rule.geometry_intent_mismatch',
          message: formatCanvasText(UI_TEXT.ruleGeometryIntentMismatch, { label }),
          path: [`rois.${index}.intent`],
          severity: 'error',
        });
      }
      if (roi.type === 'line' && roi.points.length < 2) {
        errors.push({
          code: 'rule.line_points_required',
          message: formatCanvasText(UI_TEXT.ruleLinePointsRequired, { label }),
          path: [`rois.${index}.points`],
          severity: 'error',
        });
      }
      if (roi.type === 'polygon' && roi.points.length < 3) {
        errors.push({
          code: 'rule.polygon_points_required',
          message: formatCanvasText(UI_TEXT.rulePolygonPointsRequired, { label }),
          path: [`rois.${index}.points`],
          severity: 'error',
        });
      }
      if (
        roi.type === 'line' &&
        intent &&
        ['entry_line', 'exit_line', 'passage_line'].includes(intent) &&
        !normalizeLineDirection(roi.enterFrom)
      ) {
        errors.push({
          code: 'rule.direction_required',
          message: formatCanvasText(UI_TEXT.ruleDirectionRequired, { label }),
          path: [`rois.${index}.enterFrom`],
          severity: 'error',
        });
      }
      if (intent === 'ignore_region') {
        const objectClass = roi.objectClass ?? objectClassForIntent(intent);
        const countBehavior = roi.countBehavior ?? countBehaviorForIntent(intent);
        if (objectClass !== 'any' || countBehavior !== 'none') {
          errors.push({
            code: 'rule.ignore_region_criteria',
            message: formatCanvasText(UI_TEXT.ruleIgnoreRegionCriteria, { label }),
            path: [`rois.${index}.intent`],
            severity: 'error',
          });
        }
      }
    });
    return errors;
  }, [UI_TEXT, rois]);
  const blockingRuleValidationErrors = ruleValidationErrors.filter(
    (error) => error.severity === 'error',
  );
  const canonicalPublishAvailable = Boolean(
    drawingRuleSet &&
      canonicalRuntime?.available &&
      drawingRuleSet.bindings.every(
        (binding) =>
          !binding.enabled ||
          canonicalRuntime.supportedMeasurementKinds.includes(binding.measurementKind),
      ) &&
      drawingRuleSet.rules.every(
        (rule) =>
          !rule.enabled ||
          (rule.reviewStatus === 'approved' &&
            rule.condition.predicates.every((predicate) =>
              (canonicalRuntime.supportedPredicates as readonly string[]).includes(
                predicate.predicate,
              ),
            )),
      ),
  );
  const hasMappedAlertType = rois.some((roi) => {
    const criteria = activeCriteria.find((item) => item.ruleId === ruleIdForRoi(roi));
    const alertTypeKey = Object.prototype.hasOwnProperty.call(roi, 'alertTypeKey')
      ? roi.alertTypeKey
      : criteria?.alertTypeKey;
    return Boolean(alertTypeKey);
  });
  const canPublishCalibration =
    canRetryDrawingPublication(drawingRuleSet, rois.length,
      canonicalRuntime?.tenantId === session?.tenant ? canonicalRuntime : null,
      canAccessAdminDrawingTools(access, session?.roles), blockingRuleValidationErrors.length === 0) &&
    sourceType === 'camera' &&
    Boolean(calibrationRegistryId) &&
    (!(loadingAlertTypes || alertTypesError) || !hasMappedAlertType);
  const publishedSelectedShape = selectedRoi ? publishedShapesById.get(selectedRoi.id) : undefined;
  const selectedGeometryMatchesPublished = Boolean(
    selectedRoi &&
      publishedSelectedShape &&
      publishedSelectedShape.type === selectedRoi.type &&
      ruleIdForRoi(publishedSelectedShape) === ruleIdForRoi(selectedRoi) &&
      intentForRoi(publishedSelectedShape) === intentForRoi(selectedRoi) &&
      (publishedSelectedShape.alertTypeKey ?? undefined) ===
        (activeRuleAlertTypeKey || undefined) &&
      JSON.stringify(publishedSelectedShape.points ?? []) ===
        JSON.stringify(selectedRoi.points ?? []),
  );
  const canEditCriteria =
    sourceType === 'camera' &&
    hasDirectAccess(access, AI_RULE_CRITERIA_WRITE_ACCESS) &&
    Boolean(calibrationRegistryId) &&
    Boolean(selectedRoi) &&
    isAdvancedRuleSelected &&
    isIntentAvailableForCamera(activeRuleIntent);
  const canSaveCriteria =
    canEditCriteria &&
    Boolean(calibrationPublished?.calibrationVersion) &&
    selectedGeometryMatchesPublished &&
    !loadingAlertTypes &&
    !alertTypesError &&
    (!activeRuleAlertTypeKey || selectedAlertType?.enabled === true) &&
    (activeRuleIntent !== 'queue_zone' ||
      ((queueAlertMode === 'crowd' || queueDepthThreshold > 0) &&
        (queueAlertMode === 'queue' || crowdThreshold !== undefined)));

  const resolveCameraKey = useCallback(
    (cameraId: string) => {
      const camera = cameras.find((entry) => entry.id === cameraId);
      return camera?.cameraId?.trim() || cameraId;
    },
    [cameras],
  );

  const refreshQueuedState = useCallback(
    async (cameraKey?: string) => {
      if (!pwaCurrent()) return;
      if (!cameraKey) {
        setQueueCount(0);
        return;
      }
      const count = await getPolygonsQueueCount(scope, cameraKey);
      if (pwaCurrent()) setQueueCount(count);
    },
    [scope, pwaCurrent],
  );

  useEffect(() => {
    const nextIntent = intentForRoi(selectedRoi);
    if (nextIntent) {
      setRuleIntent(nextIntent);
      setRuleObjectClass(selectedRoi?.objectClass ?? objectClassForIntent(nextIntent));
    }
    if (selectedRoi) {
      const preset = toolPresetForRoi(selectedRoi);
      setToolPresetId(preset.id);
      setPolygonName(selectedRoi.name ?? preset.defaultName);
    }
    if (selectedRoi?.type !== 'line') return;
    setLineDirection(lineDirectionForControl(selectedRoi.enterFrom));
    if (isSchedulableLineIntent(nextIntent)) {
      const scheduleModeForControl = selectedRoi.lineSchedule?.mode ?? 'always_active';
      const scheduleWindow = scheduleWindowForControl(selectedRoi.lineSchedule);
      setLineScheduleMode(scheduleModeForControl);
      setLineScheduleStartLocal(scheduleWindow.startLocal);
      setLineScheduleEndLocal(scheduleWindow.endLocal);
      setLineScheduleDays(scheduleWindow.daysOfWeek);
    } else {
      setLineScheduleMode('always_active');
      setLineScheduleStartLocal('09:00');
      setLineScheduleEndLocal('21:00');
      setLineScheduleDays([...LINE_SCHEDULE_DAYS]);
    }
  }, [
    selectedRoi,
    selectedRoi?.enterFrom,
    selectedRoi?.id,
    selectedRoi?.intent,
    selectedRoi?.lineSchedule,
    selectedRoi?.lineType,
    selectedRoi?.objectClass,
    selectedRoi?.type,
  ]);

  useEffect(() => {
    setVideoMeta(null);
    setCapturedFrame(null);
    calibrationGeometryActiveRef.current = false;
  }, [selectedCameraId]);

  useEffect(() => {
    if (!scope || !selectedCameraId || sourceType !== 'camera') {
      setRois([]);
      setRoisReadForCamera(ZONES_NOT_READ);
      void refreshQueuedState();
      return;
    }

    const cameraKey = resolveCameraKey(selectedCameraId);
    let cancelled = false;

    // Re-armed synchronously, BEFORE the first await: until this camera's own read lands, whatever
    // is on the canvas belongs to the camera that was selected a moment ago.
    setRoisReadForCamera(ZONES_NOT_READ);

    const loadRois = async () => {
      const snapshot = await getPolygonsSnapshot(scope, cameraKey);
      if (!pwaCurrent()) return;
      if (!cancelled && snapshot && !calibrationGeometryActiveRef.current) {
        setRois(snapshot.rois);
      }

      if (typeof window !== 'undefined' && !window.navigator.onLine) {
        if (!cancelled && !snapshot && !calibrationGeometryActiveRef.current) {
          setRois([]);
        }
        if (!cancelled) {
          setRoisReadForCamera(zonesReadFrom(cameraKey, Boolean(snapshot)));
          await refreshQueuedState(cameraKey);
        }
        return;
      }

      try {
        const response = await authenticatedFetch(scope, `/web-api/polygons?cameraId=${encodeURIComponent(cameraKey)}`, { signal: pwaLifetime.controller.signal });
        const payload = (await response.json()) as { data?: unknown; items?: unknown };
        if (!pwaCurrent()) return;
        if (!response.ok) {
          const error = new Error(`Status ${response.status}`) as Error & { status?: number };
          error.status = response.status;
          throw error;
        }
        const nextRois = normalizeRois(
          Array.isArray(payload) ? payload : (payload.items ?? payload.data),
        );
        if (!cancelled && !calibrationGeometryActiveRef.current) {
          setRois(nextRois);
        }
        if (!cancelled) {
          setRoisReadForCamera(zonesReadFrom(cameraKey, true));
        }
        await setPolygonsSnapshot(scope, cameraKey, {
          cameraId: cameraKey,
          pending: false,
          rois: nextRois,
          scope,
          source: 'server',
          updatedAt: Date.now(),
        });
      } catch (error) {
        if (!pwaCurrent()) return;
        if (!cancelled && !snapshot && !calibrationGeometryActiveRef.current) {
          setRois([]);
        }
        if (!cancelled) {
          // A locally cached snapshot may still be SHOWN, but it must never authorise a save.
          // Saving is a whole-camera replace, and the server has just said it could not read this
          // camera's zones - which topology now answers with a 500 when any stored zone is corrupt
          // (polygons.service.ts refuses rather than reporting a silently shortened list). Treating
          // the cache as a successful read here would hand that 500 straight back as "these are
          // this camera's zones" and let the next save delete the real ones. The cache is a copy;
          // the server is the authority, and it just declined to answer.
          setRoisReadForCamera(ZONES_NOT_READ);
        }
        console.warn('[Polygons] load failed', error);
      } finally {
        if (!cancelled) {
          await refreshQueuedState(cameraKey);
        }
      }
    };

    void loadRois();
    return () => {
      cancelled = true;
    };
  }, [refreshQueuedState, resolveCameraKey, scope, selectedCameraId, sourceType, pwaCurrent, pwaLifetime]);

  // Clear the previous camera's facts before the new selection can paint.
  useLayoutEffect(() => {
    setQueueCount(0);
    setSaving(false);
    setSavingCalibrationDraft(false);
    calibrationReadReadyRef.current = '';
    setPublishingCalibration(false);
    setCheckingSavedDiagnostics(false);
    setCapturingFrame(false);
    setSavingCriteria(false);
    setSelectedRoiId(null);
    setDrawingRuleSet(null);
    setCanonicalRuntime(null);
    setSelectedCanonicalRuleId(null);
    activePointerRef.current = null;
    setDragTarget(null);
    setCurrentPoints([]);
    setRois([]);
    setCalibrationDraft(null);
    publishedDraftUpdatedAtRef.current = undefined;
    setCalibrationPublished(null);
    setCalibrationDirty(false);
    setCalibrationReadiness(null);
    queueCriteriaDraftsRef.current.clear();
    previousSelectedRoiIdRef.current = null;
    if (!scope || !calibrationRegistryId || sourceType !== 'camera') {
      setPublicationPending(false);
      setCalibrationError(null);
      setLoadingCalibrationReadiness(false);
      calibrationGeometryActiveRef.current = false;
      return;
    }

    let cancelled = false;
    setLoadingCalibration(true);
    setCalibrationError(null);

    try { setPublicationPending(Boolean(readPendingCameraPublication(scope, calibrationRegistryId))); }
    catch { setPublicationPending(true); }
    getCameraCalibration(calibrationRegistryId, { scope, signal: pwaLifetime.controller.signal })
      .then((payload) => {
        if (cancelled || !pwaCurrent()) return;
        calibrationReadReadyRef.current = calibrationRegistryId;
        const draft = payload.data?.draft ?? null;
        const runtime = DrawingRuntimeCapabilitiesV2Schema.safeParse(
          payload.data?.canonicalRuntimeCapabilities,
        );
        setCanonicalRuntime(runtime.success ? runtime.data : null);
        const published = payload.data?.published ?? null;
        setCalibrationDraft(draft);
        publishedDraftUpdatedAtRef.current = payload.data?.publishedDraftUpdatedAt;
        setCalibrationPublished(published);
        setCalibrationDirty(false);

        const calibration = draft ?? published;
        if (calibration) {
          setDrawingRuleSet(calibration.drawingRuleSet ?? null);
          calibrationGeometryActiveRef.current = true;
          setCapturedFrame(calibration.frame.sourceFrameId ? calibration.frame : null);
          setRois(cameraCalibrationToRois(calibration));
        } else {
          calibrationGeometryActiveRef.current = false;
          setCapturedFrame(null);
        }
      })
      .catch((error) => {
        if (cancelled || !pwaCurrent()) return;
        const message = drawingRequestErrorMessage('load', UI_TEXT);
        setCalibrationDraft(null);
        setCalibrationPublished(null);
        setCalibrationError(message);
        calibrationGeometryActiveRef.current = false;
        if (process.env.NODE_ENV === 'development') {
          console.warn('[Calibration] load failed', error);
        }
      })
      .finally(() => {
        if (!cancelled && pwaCurrent()) setLoadingCalibration(false);
      });

    return () => {
      cancelled = true;
    };
  }, [calibrationRegistryId, sourceType, scope, UI_TEXT, pwaCurrent, pwaLifetime]);

  useEffect(() => {
    if (!calibrationDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const warnBeforeNavigation = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (
        !(link instanceof HTMLAnchorElement) ||
        link.target === '_blank' ||
        event.ctrlKey ||
        event.metaKey ||
        event.button !== 0
      )
        return;
      if (
        link.href === window.location.href ||
        link.href.startsWith(`${window.location.href.split('#')[0]}#`)
      )
        return;
      if (!window.confirm(UI_TEXT.unsavedChangesConfirm)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    document.addEventListener('click', warnBeforeNavigation, true);
    return () => {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      document.removeEventListener('click', warnBeforeNavigation, true);
    };
  }, [UI_TEXT.unsavedChangesConfirm, calibrationDirty]);

  useEffect(()=>{
    setCurrentOutput(null);
    const tenant=session?.tenant?.trim(),version=calibrationPublished?.calibrationVersion;
    if(!scope||!tenant||!calibrationRegistryId||!version||sourceType!=='camera')return;
    let cancelled=false,timer:number|undefined;
    const refresh=async()=>{
      if(!pwaCurrent())return;
      try{const data=await getCameraCurrentOutput(calibrationRegistryId,tenant,version,{scope,signal:pwaLifetime.controller.signal});
        if(!cancelled&&pwaCurrent())setCurrentOutput({scope,data});}
      catch{if(!cancelled&&pwaCurrent())setCurrentOutput(null);}
      finally{if(!cancelled&&pwaCurrent())timer=window.setTimeout(refresh,5000);}
    };
    void refresh();return()=>{cancelled=true;window.clearTimeout(timer);};
  },[scope,session?.tenant,calibrationRegistryId,calibrationPublished?.calibrationVersion,sourceType,pwaCurrent,pwaLifetime]);

  useEffect(() => {
    if (!scope || !calibrationRegistryId || sourceType !== 'camera') {
      setCalibrationReadiness(null);
      setLoadingCalibrationReadiness(false);
      return;
    }

    let cancelled = false;
    let timer: number | undefined;
    setLoadingCalibrationReadiness(true);

    const refreshReadiness = async () => {
      if (!pwaCurrent()) return;
      try {
        const payload = await getCameraCalibrationReadiness(calibrationRegistryId, { scope, signal: pwaLifetime.controller.signal });
        if (!cancelled && pwaCurrent()) setCalibrationReadiness(payload);
      } catch (error) {
        if (!cancelled && pwaCurrent()) setCalibrationReadiness(null);
        if (!cancelled && pwaCurrent() && process.env.NODE_ENV === 'development') {
          console.warn('[Calibration readiness] load failed', error);
        }
      } finally {
        if (!cancelled && pwaCurrent()) {
          setLoadingCalibrationReadiness(false);
          timer = window.setTimeout(refreshReadiness, 5_000);
        }
      }
    };
    void refreshReadiness();

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [calibrationRegistryId, sourceType, calibrationPublished?.calibrationVersion, scope, pwaCurrent, pwaLifetime]);

  useEffect(() => {
    if (!calibrationRegistryId || sourceType !== 'camera') {
      setOperationsAreas([]);
      setOperationsRules([]);
      setOperationsChainError(null);
      setLoadingOperationsChain(false);
      return;
    }

    let cancelled = false;
    setLoadingOperationsChain(true);
    setOperationsChainError(null);

    Promise.all([listOperationsAreas(), listOperationsRules()])
      .then(([areas, rules]) => {
        if (cancelled) return;
        setOperationsAreas(Array.isArray(areas) ? areas : []);
        setOperationsRules(Array.isArray(rules) ? rules : []);
      })
      .catch((error) => {
        if (cancelled) return;
        setOperationsAreas([]);
        setOperationsRules([]);
        setOperationsChainError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoadingOperationsChain(false);
      });

    return () => {
      cancelled = true;
    };
  }, [calibrationRegistryId, sourceType, calibrationPublished?.calibrationVersion]);

  useEffect(() => {
    if (!scope || !calibrationRegistryId || sourceType !== 'camera' || !calibrationVersion) {
      setActiveCriteria([]);
      setLoadingCriteria(false);
      return;
    }

    let cancelled = false;
    setLoadingCriteria(true);
    const editGeneration = editGenerationRef.current;

    getAiRuleCriteria(calibrationRegistryId, calibrationVersion, { scope, signal: pwaLifetime.controller.signal })
      .then((payload) => {
        if (cancelled || !pwaCurrent() || editGenerationRef.current !== editGeneration) return;
        setActiveCriteria(
          (payload.data ?? [])
            .filter((entry) => entry.active !== false && entry.criteria)
            .map((entry) => entry.criteria),
        );
      })
      .catch((error) => {
        if (!cancelled && pwaCurrent() && editGenerationRef.current === editGeneration) setActiveCriteria([]);
        if (process.env.NODE_ENV === 'development') {
          console.warn('[AI rule criteria] load failed', error);
        }
      })
      .finally(() => {
        if (!cancelled && pwaCurrent()) setLoadingCriteria(false);
      });

    return () => {
      cancelled = true;
    };
  }, [calibrationRegistryId, calibrationVersion, sourceType, scope, pwaCurrent, pwaLifetime]);

  useEffect(() => {
    if (!scope || sourceType !== 'camera' || !selectedCameraId) {
      return;
    }

    const cameraKey = resolveCameraKey(selectedCameraId);
    const handleOnline = () => {
      if (!pwaCurrent()) return;
      void flushPolygonsQueue(scope, cameraKey, pwaLifetime.controller.signal, pwaCurrent).then(() => refreshQueuedState(cameraKey));
    };
    const handleQueueChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ scope?: string }>).detail;
      if (!detail?.scope || detail.scope === scope) {
        void refreshQueuedState(cameraKey);
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener(PWA_QUEUE_EVENT, handleQueueChanged as EventListener);
    };
  }, [refreshQueuedState, resolveCameraKey, scope, selectedCameraId, sourceType, pwaCurrent, pwaLifetime]);

  useEffect(() => {
    if (!containerRef.current) return;
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width === 0 || height === 0) return;
        setCanvasSize({ width, height });
        if (canvasRef.current) {
          canvasRef.current.width = width;
          canvasRef.current.height = height;
        }
      }
    });
    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const { width, height } = canvas;

    context.clearRect(0, 0, width, height);
    const toPx = (point: Point) => ({ x: point.x * width, y: point.y * height });

    rois.forEach((roi) => {
      if (roi.points.length === 0) return;
      const isSelected = roi.id === selectedRoiId;
      const color = roi.color || '#00bcd4';

      context.beginPath();
      const start = toPx(roi.points[0]);
      context.moveTo(start.x, start.y);
      roi.points.slice(1).forEach((point) => {
        const px = toPx(point);
        context.lineTo(px.x, px.y);
      });
      if (roi.type === 'polygon') context.closePath();

      context.strokeStyle = color;
      context.lineWidth = isSelected ? 3 : 2;
      context.stroke();

      if (roi.type === 'polygon') {
        context.fillStyle = `${color}40`;
        context.fill();
      }

      if (isSelected || drawMode === 'select') {
        roi.points.forEach((point) => {
          const px = toPx(point);
          context.beginPath();
          context.arc(px.x, px.y, isSelected ? 6 : 4, 0, Math.PI * 2);
          context.fillStyle = isSelected ? '#fff' : '#ffffff99';
          context.fill();
          context.strokeStyle = color;
          context.lineWidth = 1.5;
          context.stroke();
        });
      }

      const labelText =
        roi.type === 'line'
          ? [roi.name, intentLabel(intentForRoi(roi)), lineDirectionLabel(roi.enterFrom)]
              .filter(Boolean)
              .join(' - ')
          : [roi.name, intentLabel(intentForRoi(roi))].filter(Boolean).join(' - ');
      if (labelText && roi.points.length > 0) {
        const centroid = roi.points.reduce(
          (acc, point) => ({ x: acc.x + point.x, y: acc.y + point.y }),
          { x: 0, y: 0 },
        );
        centroid.x /= roi.points.length;
        centroid.y /= roi.points.length;
        const cpx = toPx(centroid);
        context.font = '11px Inter, sans-serif';
        context.fillStyle = '#ffffffcc';
        context.textAlign = 'center';
        context.fillText(labelText, cpx.x, cpx.y - 8, Math.max(120, width * 0.35));
      }
    });

    if (currentPoints.length > 0) {
      context.beginPath();
      const start = toPx(currentPoints[0]);
      context.moveTo(start.x, start.y);
      currentPoints.slice(1).forEach((point) => {
        const px = toPx(point);
        context.lineTo(px.x, px.y);
      });

      if (mousePos) {
        const px = toPx(mousePos);
        context.lineTo(px.x, px.y);
      }

      context.strokeStyle = '#ffff00';
      context.lineWidth = 2;
      context.setLineDash([6, 3]);
      context.stroke();
      context.setLineDash([]);

      currentPoints.forEach((point, index) => {
        const px = toPx(point);
        context.beginPath();
        context.arc(px.x, px.y, 5, 0, Math.PI * 2);
        context.fillStyle = index === 0 ? '#00ff00' : '#ff00ff';
        context.fill();
        context.strokeStyle = '#fff';
        context.lineWidth = 1;
        context.stroke();
      });
    }
  }, [currentPoints, drawMode, intentLabel, lineDirectionLabel, mousePos, rois, selectedRoiId]);

  useEffect(() => {
    let animationId: number;
    const loop = () => {
      draw();
      animationId = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(animationId);
  }, [draw]);

  const getNormPos = (event: React.PointerEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!event.isPrimary || event.button !== 0 || activePointerRef.current !== null) return;
    event.preventDefault();
    // Focusing must not scroll the canvas between pointer coordinates and normalization.
    event.currentTarget.focus({ preventScroll: true });
    const pos = getNormPos(event);

    if (drawMode === 'select') {
      const selectionOrder = selectedRoi
        ? [selectedRoi, ...rois.filter((roi) => roi.id !== selectedRoi.id)]
        : rois;
      for (const roi of selectionOrder) {
        for (let index = 0; index < roi.points.length; index += 1) {
          const point = roi.points[index];
          const dx = (point.x - pos.x) * canvasSize.width;
          const dy = (point.y - pos.y) * canvasSize.height;
          if (dx * dx + dy * dy < 100) {
            activePointerRef.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragTarget({ roiId: roi.id, pointIndex: index });
            setSelectedRoiId(roi.id);
            return;
          }
        }
      }

      for (const roi of selectionOrder) {
        if (
          roi.type === 'line' &&
          roi.points.length >= 2 &&
          distanceToLineSegmentSquared(pos, roi.points[0], roi.points[1], canvasSize) < 100
        ) {
          setSelectedRoiId(roi.id);
          return;
        }
        if (roi.type === 'polygon' && roi.points.length >= 3 && pointInPolygon(pos, roi.points)) {
          setSelectedRoiId(roi.id);
          return;
        }
      }
      setSelectedRoiId(null);
      return;
    }

    if (event.button === 0 && drawMode === 'line') {
      if (currentPoints.length === 0) {
        setCurrentPoints([pos]);
      } else {
        finishShape('line', [currentPoints[0], pos]);
      }
      return;
    }

    if (event.button === 0 && drawMode === 'polygon') {
      if (currentPoints.length >= 3) {
        const first = currentPoints[0];
        const dx = (first.x - pos.x) * canvasSize.width;
        const dy = (first.y - pos.y) * canvasSize.height;
        if (dx * dx + dy * dy < 144) {
          finishShape('polygon');
          return;
        }
      }
      setCurrentPoints((prev) => [...prev, pos]);
    }
  };

  const handlePointerMove = (event: React.PointerEvent) => {
    const pos = getNormPos(event);
    setMousePos(pos);

    if (dragTarget && activePointerRef.current === event.pointerId) {
      setCalibrationDirty(true);
      setRois((prev) =>
        prev.map((roi) => {
          if (roi.id !== dragTarget.roiId) return roi;
          const nextPoints = [...roi.points];
          nextPoints[dragTarget.pointIndex] = pos;
          return { ...roi, points: nextPoints };
        }),
      );
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerRef.current !== event.pointerId) return;
    activePointerRef.current = null;
    setDragTarget(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };

  function finishShape(type: 'polygon' | 'line', points = currentPoints) {
    const intentGeometry = drawModeForIntent(ruleIntent);
    if (intentGeometry !== type) {
      toast({
        title: UI_TEXT.ruleValidationFailed,
        description: UI_TEXT.pickFeatureBeforeDrawing,
        variant: 'destructive',
      });
      return;
    }
    const shapePoints = type === 'line' ? points.slice(0, 2) : points;
    if (
      (type === 'line' && shapePoints.length < 2) ||
      (type === 'polygon' && shapePoints.length < 3)
    ) {
      return;
    }

    const newRoi: ROI = {
      id: crypto.randomUUID(),
      type,
      points: shapePoints,
      name:
        polygonName ||
        formatCanvasText(type === 'line' ? UI_TEXT.defaultLineName : UI_TEXT.defaultZoneName, {
          number: rois.length + 1,
        }),
      color: selectedToolPreset.color || '#00bcd4',
      intent: ruleIntent,
      objectClass:
        ruleIntent === 'ignore_region'
          ? 'any'
          : (ruleObjectClass ?? objectClassForIntent(ruleIntent)),
      countBehavior: countBehaviorForIntent(ruleIntent),
      lineType: type === 'line' ? linePurposeForIntent(ruleIntent) : undefined,
      enterFrom: type === 'line' ? lineDirection : undefined,
      lineSchedule:
        type === 'line' && isSchedulableLineIntent(ruleIntent)
          ? buildLineRuleSchedule(
              lineScheduleMode,
              lineScheduleStartLocal,
              lineScheduleEndLocal,
              lineScheduleDays,
            )
          : undefined,
    };
    setRois((prev) => [...prev, newRoi]);
    // Existing legacy cameras keep their current evaluator path. Empty drafts and
    // already canonical drafts author the complete rule set independently of geometry.
    if (
      drawingRuleSet ||
      (rois.length === 0 &&
        !calibrationPublished &&
        !calibrationDraft?.entranceLines.length &&
        !calibrationDraft?.perimeterPolygons.length)
    ) {
      const next = drawingRuleSet
        ? addDrawingRule(drawingRuleSet, newRoi, Intl.DateTimeFormat().resolvedOptions().timeZone)
        : createDrawingRuleSet(newRoi, Intl.DateTimeFormat().resolvedOptions().timeZone);
      setDrawingRuleSet(next);
      setSelectedCanonicalRuleId(next.rules.at(-1)?.ruleId ?? null);
    }
    setSelectedRoiId(newRoi.id);
    setCurrentPoints([]);
    setCalibrationDirty(true);
    toast({ title: UI_TEXT.shapeCreated, description: UI_TEXT.clickSaveToPersist });
  }

  const handleDoubleClick = () => {
    if (drawMode === 'polygon' && currentPoints.length >= 3) {
      finishShape('polygon');
    } else if (drawMode === 'line' && currentPoints.length >= 2) {
      finishShape('line');
    }
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    event.preventDefault();
    if (currentPoints.length > 0) {
      setCurrentPoints((prev) => prev.slice(0, -1));
    } else {
      setDrawMode('select');
    }
  };

  const deleteSelected = () => {
    if (!selectedRoiId) return;
    if (!window.confirm(UI_TEXT.deleteSelectedConfirm)) return;
    if (drawingRuleSet) {
      const next = deleteDrawingGeometry(rois, drawingRuleSet, selectedRoiId);
      setDrawingRuleSet(next.ruleSet);
      setSelectedCanonicalRuleId(null);
    }
    setRois((prev) => prev.filter((roi) => roi.id !== selectedRoiId));
    setSelectedRoiId(null);
    setCalibrationDirty(true);
    toast({ title: UI_TEXT.deleted, description: UI_TEXT.shapeRemoved });
  };

  const updateSelectedRoi = useCallback(
    (patch: Partial<ROI>) => {
      if (!selectedRoiId) return;
      setRois((prev) => prev.map((roi) => (roi.id === selectedRoiId ? { ...roi, ...patch } : roi)));
      setCalibrationDirty(true);
    },
    [selectedRoiId],
  );

  const handleRuleNameChange = useCallback(
    (value: string) => {
      setPolygonName(value);
      if (selectedRoiId) {
        updateSelectedRoi({ name: value });
      }
    },
    [selectedRoiId, updateSelectedRoi],
  );

  const handleDuplicateQueueRule = useCallback(() => {
    if (
      !selectedRoi ||
      selectedRoi.type !== 'polygon' ||
      intentForRoi(selectedRoi) !== 'queue_zone'
    ) {
      return;
    }
    const id = `roi_${crypto.randomUUID()}`;
    const newRuleId = `rule_${crypto.randomUUID()}`;
    const newCrowdThreshold = crowdThreshold ?? queueDepthThreshold;
    const copy: ROI = {
      ...selectedRoi,
      id,
      ruleId: newRuleId,
      name: formatCanvasText(UI_TEXT.additionalRuleName, {
        name: selectedRoi.name || UI_TEXT.defaultZoneName,
      }),
      color: '#a78bfa',
      points: selectedRoi.points.map((point) => ({ ...point })),
    };
    queueCriteriaDraftsRef.current.set(newRuleId, {
      ...queueCriteriaUiDraftRef.current,
      alertTypeKey: '',
      queueAlertMode: 'crowd',
      crowdThreshold: newCrowdThreshold,
      contributesToAnalytics: false,
      contributesToOccupancy: false,
    });
    setRois((previous) => [...previous, copy]);
    setSelectedRoiId(id);
    setCalibrationDirty(true);
    toast({
      title: UI_TEXT.addIndependentQueueRule,
      description: UI_TEXT.duplicateQueueRuleDescription,
    });
  }, [UI_TEXT, crowdThreshold, queueDepthThreshold, selectedRoi, toast]);

  const handleLineDirectionChange = useCallback(
    (value: LineDirectionValue) => {
      setLineDirection(value);
      if (selectedRoi?.type !== 'line') return;
      setRois((prev) =>
        prev.map((roi) => (roi.id === selectedRoi.id ? { ...roi, enterFrom: value } : roi)),
      );
      setCalibrationDirty(true);
    },
    [selectedRoi?.id, selectedRoi?.type],
  );

  const updateSelectedLineSchedule = useCallback(
    (mode: ScheduleMode, startLocal: string, endLocal: string, daysOfWeek: ScheduleDayKey[]) => {
      if (selectedRoi?.type !== 'line' || !isSchedulableLineIntent(activeRuleIntent)) return;
      updateSelectedRoi({
        lineSchedule: buildLineRuleSchedule(mode, startLocal, endLocal, daysOfWeek),
      });
    },
    [activeRuleIntent, selectedRoi?.type, updateSelectedRoi],
  );

  const handleLineScheduleModeChange = useCallback(
    (value: ScheduleMode) => {
      setLineScheduleMode(value);
      updateSelectedLineSchedule(
        value,
        lineScheduleStartLocal,
        lineScheduleEndLocal,
        lineScheduleDays,
      );
    },
    [lineScheduleDays, lineScheduleEndLocal, lineScheduleStartLocal, updateSelectedLineSchedule],
  );

  const handleLineScheduleStartChange = useCallback(
    (value: string) => {
      setLineScheduleStartLocal(value);
      updateSelectedLineSchedule(lineScheduleMode, value, lineScheduleEndLocal, lineScheduleDays);
    },
    [lineScheduleDays, lineScheduleEndLocal, lineScheduleMode, updateSelectedLineSchedule],
  );

  const handleLineScheduleEndChange = useCallback(
    (value: string) => {
      setLineScheduleEndLocal(value);
      updateSelectedLineSchedule(lineScheduleMode, lineScheduleStartLocal, value, lineScheduleDays);
    },
    [lineScheduleDays, lineScheduleMode, lineScheduleStartLocal, updateSelectedLineSchedule],
  );

  const handleLineScheduleDaysChange = useCallback(
    (days: ScheduleDayKey[]) => {
      const nextDays = normalizeScheduleDayKeys(days);
      setLineScheduleDays(nextDays);
      updateSelectedLineSchedule(
        lineScheduleMode,
        lineScheduleStartLocal,
        lineScheduleEndLocal,
        nextDays,
      );
    },
    [lineScheduleEndLocal, lineScheduleMode, lineScheduleStartLocal, updateSelectedLineSchedule],
  );

  const applyToolPreset = useCallback(
    (preset: IntentToolPreset) => {
      if (!isIntentAvailableForCamera(preset.intent)) {
        toast({
          title: UI_TEXT.unavailableForCamera,
          description: UI_TEXT.selectCameraFirst,
          variant: 'destructive',
        });
        return;
      }
      setToolPresetId(preset.id);
      setRuleIntent(preset.intent);
      setRuleObjectClass(preset.objectClass);
      setDrawMode(preset.geometry);
      setCurrentPoints([]);
      setPolygonName(preset.defaultName);
      if (preset.lineDirection) setLineDirection(preset.lineDirection);

      if (!selectedRoi) {
        return;
      }

      if (selectedRoi.type !== preset.geometry) {
        setSelectedRoiId(null);
        return;
      }

      updateSelectedRoi({
        name: selectedRoi.name ?? preset.defaultName,
        intent: preset.intent,
        objectClass: preset.objectClass,
        countBehavior: preset.countBehavior,
        color: preset.color,
        lineType: preset.geometry === 'line' ? linePurposeForIntent(preset.intent) : undefined,
        enterFrom: preset.geometry === 'line' ? (preset.lineDirection ?? lineDirection) : undefined,
        lineSchedule:
          preset.geometry === 'line' && isSchedulableLineIntent(preset.intent)
            ? buildLineRuleSchedule(
                lineScheduleMode,
                lineScheduleStartLocal,
                lineScheduleEndLocal,
                lineScheduleDays,
              )
            : undefined,
      });
    },
    [
      UI_TEXT,
      isIntentAvailableForCamera,
      lineDirection,
      lineScheduleEndLocal,
      lineScheduleDays,
      lineScheduleMode,
      lineScheduleStartLocal,
      selectedRoi,
      toast,
      updateSelectedRoi,
    ],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (isEditableKeyboardTarget(event.target)) return;

      if (event.key === 'Enter' && currentPoints.length >= 3 && drawMode === 'polygon') {
        event.preventDefault();
        finishShape('polygon');
        return;
      }

      if (event.key === 'Backspace' || event.key === 'Delete') {
        if (selectedRoiId) {
          event.preventDefault();
          deleteSelected();
        }
        return;
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        if (currentPoints.length > 0) {
          setCurrentPoints([]);
        } else {
          setDrawMode('select');
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey || event.key.length !== 1) return;
      const preset = INTENT_TOOLBOX_PRESETS.find(
        (candidate) => candidate.shortcut.toLowerCase() === event.key.toLowerCase(),
      );
      if (!preset) return;
      event.preventDefault();
      applyToolPreset(preset);
    },
    [
      UI_TEXT,
      applyToolPreset,
      currentPoints,
      drawMode,
      selectedRoiId,
      toast,
      rois,
      polygonName,
      ruleIntent,
      ruleObjectClass,
      selectedToolPreset,
      lineDirection,
      drawingRuleSet,
    ],
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  const handleRuleIntentChange = useCallback(
    (value: CalibrationRuleIntent) => {
      if (!isIntentAvailableForCamera(value)) return;
      const nextGeometry = drawModeForIntent(value);
      if (selectedRoi && selectedRoi.type !== nextGeometry) {
        toast({
          title: UI_TEXT.ruleValidationFailed,
          description: formatCanvasText(UI_TEXT.ruleGeometryIntentMismatch, {
            label: selectedRoi.name ?? UI_TEXT.shape,
          }),
          variant: 'destructive',
        });
        return;
      }
      const preset = INTENT_TOOLBOX_PRESETS.find(
        (candidate) => candidate.intent === value && candidate.geometry === nextGeometry,
      );
      if (preset) {
        setToolPresetId(preset.id);
        if (!selectedRoi) setPolygonName(preset.defaultName);
      }
      setRuleIntent(value);
      setDrawMode(nextGeometry);
      setCurrentPoints([]);
      setRuleObjectClass(objectClassForIntent(value));
      if (!selectedRoi) return;
      setRois((prev) =>
        prev.map((roi) => {
          if (roi.id !== selectedRoi.id) return roi;
          return {
            ...roi,
            intent: value,
            objectClass: objectClassForIntent(value),
            countBehavior: countBehaviorForIntent(value),
            lineType: roi.type === 'line' ? linePurposeForIntent(value) : roi.lineType,
            lineSchedule:
              roi.type === 'line' && isSchedulableLineIntent(value)
                ? (roi.lineSchedule ??
                  buildLineRuleSchedule(
                    lineScheduleMode,
                    lineScheduleStartLocal,
                    lineScheduleEndLocal,
                    lineScheduleDays,
                  ))
                : undefined,
          };
        }),
      );
      setCalibrationDirty(true);
    },
    [
      UI_TEXT,
      isIntentAvailableForCamera,
      lineScheduleEndLocal,
      lineScheduleDays,
      lineScheduleMode,
      lineScheduleStartLocal,
      selectedRoi,
      toast,
    ],
  );

  const handleRuleObjectClassChange = useCallback(
    (value: CalibrationRuleObjectClass) => {
      const nextValue = activeRuleIntent === 'ignore_region' ? 'any' : value;
      setRuleObjectClass(nextValue);
      if (!selectedRoi) return;
      setRois((prev) =>
        prev.map((roi) =>
          roi.id === selectedRoi.id
            ? {
                ...roi,
                objectClass: nextValue,
                countBehavior: countBehaviorForIntent(activeRuleIntent),
              }
            : roi,
        ),
      );
      setCalibrationDirty(true);
    },
    [activeRuleIntent, selectedRoi],
  );

  const persistRois = useCallback(
    async (nextRois: ROI[]) => {
      if (!pwaCurrent() || !hasSource || sourceType !== 'camera') return 'blocked' as const;
      const cameraKey = resolveCameraKey(selectedCameraId);
      if (!cameraKey) {
        toast({
          title: UI_TEXT.noCamera,
          description: UI_TEXT.selectCameraFirst,
          variant: 'destructive',
        });
        return 'blocked' as const;
      }

      if (!canReplaceCameraZones(roisReadForCamera, cameraKey)) {
        toast({
          title: UI_TEXT.zonesLoadFailed,
          description: UI_TEXT.zonesLoadFailedSaveBlocked,
          variant: 'destructive',
        });
        return 'blocked' as const;
      }

      setSaving(true);
      try {
        if (typeof window !== 'undefined' && !window.navigator.onLine) {
          await queuePolygonsReplace(scope, cameraKey, nextRois);
          if (!pwaCurrent()) return 'blocked' as const;
          await refreshQueuedState(cameraKey);
          if (!pwaCurrent()) return 'blocked' as const;
          toast({
            title: UI_TEXT.saveQueued,
            description: UI_TEXT.zonesSyncAfterReconnect,
          });
          return 'queued' as const;
        }

        const response = await authenticatedFetch(scope, '/web-api/polygons', {
          signal: pwaLifetime.controller.signal,
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            cameraId: cameraKey,
            rois: nextRois.map((roi) => ({
              ...roi,
              id: roi.id,
              type: roi.type,
              featureId: roi.featureId || '',
              name: roi.name || '',
              color: roi.color || '#00bcd4',
              lineType: roi.type === 'line' ? roi.lineType : undefined,
              enterFrom: roi.type === 'line' ? roi.enterFrom : undefined,
              ruleId: roi.ruleId,
              intent: roi.intent,
              objectClass: roi.objectClass,
              countBehavior: roi.countBehavior,
              points: roi.points,
            })),
          }),
        });
        if (!response.ok) {
          const error = new Error(`Status ${response.status}`) as Error & { status?: number };
          error.status = response.status;
          throw error;
        }

        const payload = (await response.json()) as { saved?: number };
        if (!pwaCurrent()) return 'blocked' as const;
        await setPolygonsSnapshot(scope, cameraKey, {
          cameraId: cameraKey,
          pending: false,
          rois: nextRois,
          scope,
          source: 'server',
          updatedAt: Date.now(),
        });
        await refreshQueuedState(cameraKey);
        if (!pwaCurrent()) return 'blocked' as const;
        toast({
          title: UI_TEXT.saved,
          description: formatCanvasText(UI_TEXT.zonesSavedDescription, {
            count: payload.saved ?? nextRois.length,
          }),
        });
        return 'saved' as const;
      } catch (error) {
        if (!pwaCurrent()) return 'blocked' as const;
        if (isRecoverableSaveError(error)) {
          await queuePolygonsReplace(scope, cameraKey, nextRois);
          if (!pwaCurrent()) return 'blocked' as const;
          await refreshQueuedState(cameraKey);
          if (!pwaCurrent()) return 'blocked' as const;
          toast({
            title: UI_TEXT.saveQueued,
            description: UI_TEXT.zonesReplayAfterReconnect,
          });
          return 'queued' as const;
        }

        console.error('Save failed', error);
        toast({
          title: UI_TEXT.saveFailed,
          description: UI_TEXT.couldNotSaveZones,
          variant: 'destructive',
        });
        return 'failed' as const;
      } finally {
        if (pwaCurrent()) setSaving(false);
      }
    },
    [
      UI_TEXT,
      hasSource,
      refreshQueuedState,
      resolveCameraKey,
      roisReadForCamera,
      scope,
      pwaCurrent,
      pwaLifetime,
      selectedCameraId,
      sourceType,
      toast,
    ],
  );

  const buildCalibrationDraft = useCallback(
    (frame: CameraCalibrationModel['frame']) => {
      const draft = roisToCameraCalibrationDraft(
        rois.map((roi) => {
          const criteria = activeCriteria.find((item) => item.ruleId === ruleIdForRoi(roi));
          return {
            ...roi,
            alertTypeKey: Object.prototype.hasOwnProperty.call(roi, 'alertTypeKey')
              ? roi.alertTypeKey
              : criteria?.alertTypeKey,
          };
        }),
        frame,
        drawingRuleSet ? validateDrawingRuleSet(drawingRuleSet, rois) : undefined,
      );
      return {
        ...draft,
        detectionGate: (calibrationDraft ?? calibrationPublished)?.detectionGate,
        drawingRuleSet: drawingRuleSet ? validateDrawingRuleSet(drawingRuleSet, rois) : undefined,
        expectedDraftUpdatedAt: calibrationDraft?.audit.updatedAt ?? null,
        validationErrors: ruleValidationErrors,
      };
    },
    [
      rois,
      drawingRuleSet,
      activeCriteria,
      ruleValidationErrors,
      calibrationDraft,
      calibrationPublished,
    ],
  );

  const handleCaptureCalibrationFrame = useCallback(async () => {
    if (sourceType !== 'camera' || !calibrationRegistryId) {
      toast({
        title: UI_TEXT.noCamera,
        description: UI_TEXT.selectRegisteredCameraCapture,
        variant: 'destructive',
      });
      return null;
    }

    const capture = captureFrameRef.current;
    if (!capture) {
      toast({
        title: UI_TEXT.frameCaptureUnavailable,
        description: UI_TEXT.videoStreamNotReady,
        variant: 'destructive',
      });
      return null;
    }

    const request = beginRequest('capture');
    setCapturingFrame(true);
    setCalibrationError(null);
    try {
      const captured = await capture();
      if (!request.current() || !request.unchanged()) return null;
      if (!captured) {
        toast({
          title: UI_TEXT.frameCaptureUnavailable,
          description: UI_TEXT.waitForFrame,
          variant: 'destructive',
        });
        return null;
      }
      const payload = await createCameraCalibrationFrame(
        calibrationRegistryId,
        buildCalibrationFrameCreateInput(captured),
        { scope, signal: pwaLifetime.controller.signal },
      );
      const frame = frameRecordToCalibrationFrame(payload.data);
      if (!request.current() || !request.unchanged()) return null;
      setCapturedFrame(frame);
      toast({
        title: UI_TEXT.calibrationFrameCaptured,
        description: `${frame.width}x${frame.height} ${frame.streamVariant}`,
      });
      return frame;
    } catch (error) {
      if (!request.current() || !request.unchanged()) return null;
      const message = drawingRequestErrorMessage('capture', UI_TEXT);
      setCalibrationError(message);
      toast({
        title: UI_TEXT.frameCaptureFailed,
        description: message,
        variant: 'destructive',
      });
      return null;
    } finally {
      if (request.current()) setCapturingFrame(false);
    }
  }, [UI_TEXT, beginRequest, calibrationRegistryId, sourceType, toast]);

  const buildCalibrationDraftWithCurrentFrame = useCallback(async () => {
    if (capturedFrame) {
      return buildCalibrationDraft(capturedFrame);
    }
    const frame = await handleCaptureCalibrationFrame();
    if (frame) {
      return buildCalibrationDraft(frame);
    }
    return null;
  }, [buildCalibrationDraft, capturedFrame, handleCaptureCalibrationFrame]);

  const handleSaveCalibrationDraft = useCallback(
    async (options?: { silent?: boolean; savedInput?: CameraCalibrationDraftInput }) => {
      if (sourceType !== 'camera' || !calibrationRegistryId) {
        toast({
          title: UI_TEXT.noCamera,
          description: UI_TEXT.selectRegisteredCameraSave,
          variant: 'destructive',
        });
        return null;
      }

      const request = beginRequest('save');
      setSavingCalibrationDraft(true);
      setCalibrationError(null);
      try {
        const draft = options?.savedInput ?? await buildCalibrationDraftWithCurrentFrame();
        if (!draft || !request.current() || !request.unchanged()) return null;
        const payload = await saveCameraCalibrationDraft(calibrationRegistryId, draft, { scope, signal: pwaLifetime.controller.signal });
        if (!request.current()) return null;
        setCalibrationDraft(payload.data);
        if (request.unchanged()) {
          setCalibrationDirty(false);
          clearDrawingCheckpoint(drawingCheckpointStorage());
          setRecoveryAvailable(false);
        }
        calibrationGeometryActiveRef.current = true;
        if (!options?.silent) {
          toast({
            title: UI_TEXT.calibrationDraftSaved,
            description: formatCanvasText(UI_TEXT.calibrationDraftSavedDescription, {
              lines: draft.entranceLines.length,
              polygons: draft.perimeterPolygons.length,
            }),
          });
        }
        return payload.data;
      } catch (error) {
        if (!request.current() || !request.unchanged()) return null;
        const message = drawingRequestErrorMessage('save', UI_TEXT);
        setCalibrationError(message);
        toast({
          title: UI_TEXT.calibrationDraftFailed,
          description: message,
          variant: 'destructive',
        });
        return null;
      } finally {
        if (request.current()) setSavingCalibrationDraft(false);
      }
    },
    [
      UI_TEXT,
      beginRequest,
      buildCalibrationDraftWithCurrentFrame,
      calibrationRegistryId,
      sourceType,
      toast,
    ],
  );

  const buildCriteriaPayload = useCallback(() => {
    if (!selectedRoi || !calibrationPublished?.calibrationVersion) return null;
    if (!isAdvancedCriteriaIntent(activeRuleIntent)) return null;

    const timezone =
      activeSelectedCriteria?.schedule.timezone ??
      (Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    const schedule =
      scheduleMode === 'windows'
        ? {
            mode: 'windows' as const,
            timezone,
            windows: [
              {
                daysOfWeek: normalizeScheduleDayKeys(scheduleDays),
                startLocal: scheduleStartLocal,
                endLocal: scheduleEndLocal,
              },
              ...(activeSelectedCriteria?.schedule.mode === 'windows'
                ? activeSelectedCriteria.schedule.windows.slice(1)
                : []),
            ],
          }
        : {
            mode: 'always_active' as const,
            timezone,
          };
    const selectedAlertTypeKey = Object.prototype.hasOwnProperty.call(selectedRoi, 'alertTypeKey')
      ? selectedRoi.alertTypeKey
      : criteriaAlertTypeKey;
    const base = {
      calibrationVersion: calibrationPublished.calibrationVersion,
      geometryId: geometryIdForRoi(selectedRoi),
      ruleId: ruleIdForRoi(selectedRoi),
      ruleName: activeRuleName.trim(),
      ...(selectedAlertTypeKey ? { alertTypeKey: selectedAlertTypeKey } : {}),
      criteriaRevisionId: `criteria_${Date.now()}_${crypto.randomUUID()}`,
      criteriaHash: CRITERIA_HASH_PLACEHOLDER,
      active: true,
      enabled: true,
      severity: criteriaSeverity,
      schedule,
      contributesToOccupancy,
      contributesToAnalytics,
      objectClass: activeRuleObjectClass,
    };

    if (activeRuleIntent === 'queue_zone') {
      return {
        ...base,
        intent: activeRuleIntent,
        ...(queueAlertMode !== 'crowd' ? { queueDepthThreshold } : {}),
        ...(queueAlertMode !== 'queue' && crowdThreshold !== undefined ? { crowdThreshold } : {}),
        countBehavior: 'count_latest' as const,
      };
    }
    if (activeRuleIntent === 'dwell_zone') {
      return {
        ...base,
        intent: activeRuleIntent,
        dwellThresholdSeconds,
        minTrackConfidence,
      };
    }
    if (activeRuleIntent === 'restricted_zone') {
      return {
        ...base,
        intent: activeRuleIntent,
        presenceThreshold,
        dwellThresholdSeconds,
        alwaysActive: scheduleMode === 'always_active',
      };
    }
    return {
      ...base,
      intent: activeRuleIntent,
      objectClass: 'vehicle' as const,
      gateFlowRole,
      automationAllowed,
      contributesToOccupancy: false,
    };
  }, [
    activeRuleIntent,
    activeRuleName,
    criteriaAlertTypeKey,
    activeSelectedCriteria,
    activeRuleObjectClass,
    automationAllowed,
    calibrationPublished?.calibrationVersion,
    contributesToAnalytics,
    contributesToOccupancy,
    criteriaSeverity,
    crowdThreshold,
    queueAlertMode,
    dwellThresholdSeconds,
    gateFlowRole,
    minTrackConfidence,
    presenceThreshold,
    queueDepthThreshold,
    scheduleDays,
    scheduleEndLocal,
    scheduleMode,
    scheduleStartLocal,
    selectedRoi,
  ]);

  const handleSaveCriteria = useCallback(async () => {
    if (!calibrationRegistryId || !canSaveCriteria) {
      toast({
        title: UI_TEXT.criteriaSaveFailed,
        description:
          selectedRoi &&
          calibrationPublished?.calibrationVersion &&
          !selectedGeometryMatchesPublished
            ? UI_TEXT.publishAreaBeforeSavingCriteria
            : UI_TEXT.selectPublishedAdvancedRule,
        variant: 'destructive',
      });
      return;
    }
    const payload = buildCriteriaPayload();
    if (!payload) return;

    const request = beginRequest('criteria');
    setSavingCriteria(true);
    try {
      const response = await activateAiRuleCriteria(calibrationRegistryId, payload, { scope, signal: pwaLifetime.controller.signal });
      if (!request.current() || !request.unchanged()) return;
      setActiveCriteria((previous) => [
        ...previous.filter((criteria) => criteria.ruleId !== response.data.criteria.ruleId),
        response.data.criteria,
      ]);
      queueCriteriaDraftsRef.current.delete(response.data.criteria.ruleId);
      toast({
        title: UI_TEXT.criteriaSaved,
        description: formatCanvasText(UI_TEXT.criteriaActiveDescription, {
          intent: intentLabel(response.data.criteria.intent),
        }),
      });
    } catch (error) {
      if (!request.current() || !request.unchanged()) return;
      const message = drawingRequestErrorMessage('criteria', UI_TEXT);
      toast({
        title: UI_TEXT.criteriaSaveFailed,
        description: message,
        variant: 'destructive',
      });
    } finally {
      if (request.current()) setSavingCriteria(false);
    }
  }, [
    UI_TEXT,
    buildCriteriaPayload,
    beginRequest,
    calibrationPublished?.calibrationVersion,
    calibrationRegistryId,
    canSaveCriteria,
    intentLabel,
    selectedGeometryMatchesPublished,
    selectedRoi,
    toast,
  ]);

  const handleRecheckSavedDiagnostics = useCallback(async () => {
    if (!pwaCurrent() || !calibrationRegistryId || !calibrationDraft || calibrationDirty || currentPoints.length || dragTarget ||
        savingCalibrationDraft || publishingCalibration || checkingSavedDiagnostics) return;
    const request = beginRequest('capability');
    setCheckingSavedDiagnostics(true);
    try {
      const latest = await getCameraCalibration(calibrationRegistryId, { scope, signal: pwaLifetime.controller.signal });
      if (!request.current() || !request.unchanged()) return;
      const nextDraft = latest.data?.draft ?? null;
      if (!sameSavedDrawingDraft(calibrationDraft, nextDraft)) {
        setCanonicalRuntime(null);
        setCalibrationError(UI_TEXT.savedDiagnosticsChanged);
        return;
      }
      const runtime = DrawingRuntimeCapabilitiesV2Schema.safeParse(latest.data?.canonicalRuntimeCapabilities);
      setCanonicalRuntime(runtime.success ? runtime.data : null);
      setCalibrationDraft(nextDraft);
      publishedDraftUpdatedAtRef.current = latest.data?.publishedDraftUpdatedAt;
      setCalibrationError(null);
    } catch {
      if (request.current() && request.unchanged()) setCanonicalRuntime(null);
    } finally {
      if (request.current()) setCheckingSavedDiagnostics(false);
    }
  }, [pwaCurrent, calibrationRegistryId, calibrationDraft, calibrationDirty, currentPoints.length, dragTarget, savingCalibrationDraft,
    publishingCalibration, checkingSavedDiagnostics, beginRequest, scope, pwaLifetime, UI_TEXT.savedDiagnosticsChanged]);

  const handlePublishCalibration = useCallback(async () => {
    if (!pwaCurrent()) return;
    if (sourceType !== 'camera' || !calibrationRegistryId) {
      toast({
        title: UI_TEXT.noCamera,
        description: UI_TEXT.selectRegisteredCameraPublish,
        variant: 'destructive',
      });
      return;
    }
    if (blockingRuleValidationErrors.length > 0) {
      toast({
        title: UI_TEXT.ruleValidationFailed,
        description: blockingRuleValidationErrors[0]?.message ?? UI_TEXT.fixRuleValidationErrors,
        variant: 'destructive',
      });
      return;
    }

    const request = beginRequest('publish');
    setPublishingCalibration(true);
    setCalibrationError(null);
    let attemptedPublishRequestId: string | null = null;
    try {
      const pending = readPendingCameraPublication(scope, calibrationRegistryId);
      let recovered: Awaited<ReturnType<typeof publishCameraCalibration>> | null = null;
      if (pending) {
        // Resolve the unknown outcome before saving a newer draft or creating another identity.
        attemptedPublishRequestId = pending.publishRequestId;
        recovered = await retryUncertainDrawingPublication(pending, input => {
          if (!request.current()) throw new DOMException('Aborted', 'AbortError');
          return publishCameraCalibration(calibrationRegistryId, input, { scope, signal: pwaLifetime.controller.signal });
        }, () => { if (request.current()) clearPendingCameraPublication(scope, calibrationRegistryId); });
        if (!request.current()) return;
        setPublicationPending(false);
      }
      const draft = await prepareDrawingPublicationDraft(
        calibrationDraft,
        calibrationDirty,
        publishedDraftUpdatedAtRef.current,
        recovered ? pending?.expectedDraftUpdatedAt : undefined,
        (savedInput) => handleSaveCalibrationDraft({ silent: true, savedInput }),
      );
      if (!draft || !request.current() || !request.unchanged()) return;
      const publication = {
        changeReason: 'operator-ui-calibration-v1',
        expectedDraftUpdatedAt: draft.audit.updatedAt,
        publishRequestId: crypto.randomUUID(),
      };
      if (!recovered || pending?.expectedDraftUpdatedAt !== draft.audit.updatedAt) {
        attemptedPublishRequestId = publication.publishRequestId;
        savePendingCameraPublication(scope, calibrationRegistryId, publication);
      }
      const payload =
        recovered && pending?.expectedDraftUpdatedAt === draft.audit.updatedAt
          ? recovered
          : await publishCameraCalibration(calibrationRegistryId, publication, { scope, signal: pwaLifetime.controller.signal });
      if (!request.current()) return;
      clearPendingCameraPublication(scope, calibrationRegistryId);
      setPublicationPending(false);
      publishedDraftUpdatedAtRef.current = draft.audit.updatedAt;
      setCalibrationPublished(payload.data);
      if (request.unchanged()) {
        setCalibrationDraft({ ...draft, validationErrors: payload.data.validationErrors });
        const publishedRois = cameraCalibrationToRois(payload.data);
        setRois(publishedRois);
        setSelectedRoiId((previous) =>
          publishedRois.some((roi) => roi.id === previous)
            ? previous
            : (publishedRois[0]?.id ?? null),
        );
        setCalibrationDirty(false);
        clearDrawingCheckpoint(drawingCheckpointStorage());
        setRecoveryAvailable(false);
      }
      calibrationGeometryActiveRef.current = true;
      toast({
        title: UI_TEXT.calibrationPublished,
        description: formatCanvasText(UI_TEXT.calibrationPublishedVersion, {
          version: payload.data.calibrationVersion ?? UI_TEXT.published,
        }),
      });
    } catch (error) {
      if (!request.current()) return;
      const status = (error as { status?: number }).status;
      if (
        attemptedPublishRequestId &&
        (status === 400 || status === 404 || status === 409)
      ) {
        const pending = readPendingCameraPublication(scope, calibrationRegistryId);
        if (pending?.publishRequestId === attemptedPublishRequestId)
          clearPendingCameraPublication(scope, calibrationRegistryId);
      }
      if (!request.current()) return;
      const pending = Boolean(readPendingCameraPublication(scope, calibrationRegistryId));
      setPublicationPending(pending);
      if (!request.unchanged()) return;
      void getCameraCalibration(calibrationRegistryId, { scope, signal: pwaLifetime.controller.signal })
        .then((latest) => {
          if (request.current() && request.unchanged()) {
            publishedDraftUpdatedAtRef.current = latest.data?.publishedDraftUpdatedAt;
            setCalibrationDraft((current) =>
              sameSavedDrawingDraft(current, latest.data?.draft ?? null) ? latest.data!.draft! : current);
          }
        }).catch(() => { /* Keep the existing saved snapshot when the refresh fails. */ });
      const message = drawingRequestErrorMessage('publish', UI_TEXT, pending);
      setCalibrationError(message);
      toast({
        title: UI_TEXT.calibrationPublishFailed,
        description: message,
        variant: 'destructive',
      });
    } finally {
      if (request.current()) setPublishingCalibration(false);
    }
  }, [
    scope,
    pwaCurrent,
    UI_TEXT,
    beginRequest,
    calibrationDirty,
    calibrationDraft,
    calibrationRegistryId,
    blockingRuleValidationErrors,
    handleSaveCalibrationDraft,
    sourceType,
    toast,
  ]);

  const handleClear = async () => {
    const confirmation =
      !drawingRuleSet && sourceType === 'camera' && selectedCameraId
        ? UI_TEXT.clearAllSavedConfirm
        : UI_TEXT.clearAllConfirm;
    if (!window.confirm(confirmation)) return;
    setRois([]);
    if (drawingRuleSet) setDrawingRuleSet({ schemaVersion: '2', bindings: [], rules: [] });
    setSelectedCanonicalRuleId(null);
    setCurrentPoints([]);
    setSelectedRoiId(null);
    setCalibrationDirty(true);

    if (drawingRuleSet) return;

    if (sourceType === 'camera' && selectedCameraId) {
      await persistRois([]);
      return;
    }

    toast({ title: UI_TEXT.cleared, description: UI_TEXT.allZonesRemoved });
  };

  const editorSnapshot = {
    rois,
    drawingRuleSet,
    selectedRoiId,
    selectedCanonicalRuleId,
    polygonName,
    criteriaAlertTypeKey,
    criteriaSeverity,
    scheduleMode,
    scheduleStartLocal,
    scheduleEndLocal,
    scheduleDays,
    queueDepthThreshold,
    crowdThreshold,
    queueAlertMode,
    dwellThresholdSeconds,
    minTrackConfidence,
    presenceThreshold,
    contributesToOccupancy,
    contributesToAnalytics,
    gateFlowRole,
    automationAllowed,
    queueDrafts: [...queueCriteriaDraftsRef.current.entries()],
  };
  type EditorSnapshot = typeof editorSnapshot;
  const validRecoveryState = (value: unknown): value is EditorSnapshot => drawingCheckpointStateSchema.safeParse(value).success;
  useEffect(() => {
    if (sessionStatus === 'authenticated' && (!recoveryOwner.user || !recoveryOwner.tenant)) {
      clearDrawingCheckpoint(drawingCheckpointStorage());
      setRecoveryAvailable(false);
      return;
    }
    if (sessionStatus !== 'authenticated' || session?.error || !recoveryOwner.user || !recoveryOwner.tenant || accessLoading || accessError || !canAccessAdminDrawingTools(access, session?.roles) || camerasLoading || camerasError || camerasStale) return;
    const storage = drawingCheckpointStorage();
    const ownerKey = JSON.stringify(recoveryOwner);
    if (recoveryCheckedRef.current !== ownerKey) {
      const saved = readDrawingCheckpoint(storage, recoveryOwner, validRecoveryState);
      const authorized = saved && cameras.find(camera => camera.id === saved.scope.camera && camera.site === saved.scope.site);
      if (saved && !authorized) clearDrawingCheckpoint(storage);
      recoveryCheckedRef.current = ownerKey;
      setRecoveryAvailable(Boolean(authorized));
      setRecoveryCameraId(authorized?.id ?? '');
      if (authorized) return;
    }
    if (recoveryAvailable) {
      const saved = readDrawingCheckpoint(storage, recoveryOwner, validRecoveryState);
      if (!saved || !cameras.some(camera => camera.id === saved.scope.camera && camera.site === saved.scope.site)) {
        clearDrawingCheckpoint(storage);
        setRecoveryAvailable(false);
      }
      return;
    }
    if (sourceType !== 'camera' || !selectedCamera || !calibrationRegistryId || loadingCalibration || calibrationReadReadyRef.current !== calibrationRegistryId) return;
    if (!recoveryAvailable && (calibrationDirty || currentPoints.length)) {
      const fingerprint = JSON.stringify({ camera: selectedCamera.id, state: editorSnapshot, points: currentPoints });
      if (checkpointFingerprintRef.current === fingerprint) return;
      if (writeDrawingCheckpoint(storage, { ...recoveryOwner, camera: selectedCamera.id, site: selectedCamera.site }, editorSnapshot, currentPoints)) {
        checkpointFingerprintRef.current = fingerprint;
      }
    }
  });
  const editorFingerprint = (snapshot: EditorSnapshot) =>
    JSON.stringify({
      ...snapshot,
      // Canonical calibration does not persist the canvas render color.
      rois: snapshot.drawingRuleSet
        ? snapshot.rois.map((roi) => ({ ...roi, color: undefined }))
        : snapshot.rois,
      selectedRoiId: undefined,
      selectedCanonicalRuleId: undefined,
      polygonName: undefined,
    });
  const historyRef = useRef({
    camera: requestContextRef.current.camera,
    generation: editGenerationRef.current,
    present: structuredClone(editorSnapshot),
    past: [] as EditorSnapshot[],
    future: [] as EditorSnapshot[],
    acknowledged: editorFingerprint(editorSnapshot),
  });
  const restoringHistoryRef = useRef(false);
  const [, refreshHistory] = useState(0);
  useEffect(() => {
    const history = historyRef.current;
    if (history.camera !== requestContextRef.current.camera || loadingCalibration) {
      history.camera = requestContextRef.current.camera;
      history.past = [];
      history.future = [];
      history.present = structuredClone(editorSnapshot);
      history.generation = editGenerationRef.current;
      history.acknowledged = editorFingerprint(editorSnapshot);
      return;
    }
    if (restoringHistoryRef.current) {
      restoringHistoryRef.current = false;
      history.generation = editGenerationRef.current;
      history.present = structuredClone(editorSnapshot);
      return;
    }
    // A drag is one edit regardless of the number of pointer samples.
    if (dragTarget) return;
    if (history.generation !== editGenerationRef.current) {
      if (editorFingerprint(history.present) !== editorFingerprint(editorSnapshot)) {
        history.past.push(structuredClone(history.present));
        history.future = [];
        refreshHistory((value) => value + 1);
      }
      history.generation = editGenerationRef.current;
    }
    history.present = structuredClone(editorSnapshot);
    if (!calibrationDirty) history.acknowledged = editorFingerprint(editorSnapshot);
  });
  const restoreEditor = (snapshot: EditorSnapshot) => {
    restoringHistoryRef.current = true;
    restoringSelectionRef.current = snapshot.selectedRoiId !== selectedRoiId;
    setRois(snapshot.rois);
    setDrawingRuleSet(snapshot.drawingRuleSet);
    setSelectedRoiId(snapshot.selectedRoiId);
    setSelectedCanonicalRuleId(snapshot.selectedCanonicalRuleId);
    setPolygonName(snapshot.polygonName);
    setCriteriaAlertTypeKey(snapshot.criteriaAlertTypeKey);
    setCriteriaSeverity(snapshot.criteriaSeverity);
    setScheduleMode(snapshot.scheduleMode);
    setScheduleStartLocal(snapshot.scheduleStartLocal);
    setScheduleEndLocal(snapshot.scheduleEndLocal);
    setScheduleDays(snapshot.scheduleDays);
    setQueueDepthThreshold(snapshot.queueDepthThreshold);
    setCrowdThreshold(snapshot.crowdThreshold);
    setQueueAlertMode(snapshot.queueAlertMode);
    setDwellThresholdSeconds(snapshot.dwellThresholdSeconds);
    setMinTrackConfidence(snapshot.minTrackConfidence);
    setPresenceThreshold(snapshot.presenceThreshold);
    setContributesToOccupancy(snapshot.contributesToOccupancy);
    setContributesToAnalytics(snapshot.contributesToAnalytics);
    setGateFlowRole(snapshot.gateFlowRole);
    setAutomationAllowed(snapshot.automationAllowed);
    queueCriteriaDraftsRef.current = new Map(snapshot.queueDrafts);
    previousSelectedRoiIdRef.current = snapshot.selectedRoiId;
    editGenerationRef.current += 1;
    setCalibrationDirtyState(editorFingerprint(snapshot) !== historyRef.current.acknowledged);
    refreshHistory((value) => value + 1);
  };
  const handleRestoreCheckpoint = () => {
    if (sessionStatus !== 'authenticated' || session?.error || accessLoading || accessError || !canAccessAdminDrawingTools(access, session?.roles) || camerasLoading || camerasError || camerasStale || loadingCalibration || !selectedCamera || calibrationReadReadyRef.current !== calibrationRegistryId) return;
    const saved = readDrawingCheckpoint(drawingCheckpointStorage(), recoveryOwner, validRecoveryState);
    if (!saved) { setRecoveryAvailable(false); return; }
    if (!drawingCheckpointMatches(saved.scope, { ...recoveryOwner, camera: selectedCamera.id, site: selectedCamera.site }, canAccessAdminDrawingTools(access, session?.roles))) return;
    restoreEditor(saved.state);
    calibrationGeometryActiveRef.current = true;
    setCurrentPoints(saved.points);
    setCalibrationDirty(true);
    setRecoveryAvailable(false);
  };
  const discardCheckpoint = () => {
    clearDrawingCheckpoint(drawingCheckpointStorage());
    setRecoveryAvailable(false);
  };
  const handleUndo = () => {
    if (currentPoints.length) {
      setCurrentPoints((prev) => prev.slice(0, -1));
      return;
    }
    const history = historyRef.current;
    const snapshot = history.past.pop();
    if (!snapshot) return;
    history.future.push(structuredClone(editorSnapshot));
    restoreEditor(snapshot);
  };
  const handleRedo = () => {
    const history = historyRef.current;
    const snapshot = history.future.pop();
    if (!snapshot) return;
    history.past.push(structuredClone(editorSnapshot));
    restoreEditor(snapshot);
  };
  const handleCanonicalAction = (
    action: 'addRule' | 'duplicateRule' | 'deleteRule' | 'duplicateShape' | 'deleteShape',
    kind?: import('@veyviz/shared/dist/domain/measurement-v2').MeasurementKind,
  ) => {
    if (!drawingRuleSet || !selectedRoi) return;
    if (action === 'addRule') {
      const next = addDrawingRule(
        drawingRuleSet,
        selectedRoi,
        Intl.DateTimeFormat().resolvedOptions().timeZone,
        undefined,
        kind,
      );
      setDrawingRuleSet(next);
      setSelectedCanonicalRuleId(next.rules.at(-1)?.ruleId ?? null);
    } else if (action === 'duplicateRule' && selectedCanonicalRuleId) {
      const next = duplicateDrawingRule(drawingRuleSet, selectedCanonicalRuleId);
      setDrawingRuleSet(next.ruleSet);
      setSelectedCanonicalRuleId(next.ruleId);
    } else if (action === 'deleteRule' && selectedCanonicalRuleId) {
      const next = deleteDrawingRule(drawingRuleSet, selectedCanonicalRuleId);
      setDrawingRuleSet(next);
      setSelectedCanonicalRuleId(
        next.rules.find((rule) => rule.geometryId === selectedRoiId)?.ruleId ?? null,
      );
    } else if (action === 'duplicateShape') {
      const next = duplicateDrawingGeometry(rois, drawingRuleSet, selectedRoi.id);
      setRois(next.geometries);
      setDrawingRuleSet(next.ruleSet);
      setSelectedRoiId(next.geometryId);
      setSelectedCanonicalRuleId(next.ruleId);
    } else if (action === 'deleteShape') {
      deleteSelected();
      return;
    }
    setCalibrationDirty(true);
  };

  return (
    <div className="flex min-h-full min-w-0 flex-col gap-3 overflow-x-hidden">
      {recoveryAvailable && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded border p-3">
          <span>{locale === 'ar' ? 'توجد مسودة رسم غير محفوظة. اختر الكاميرا الأصلية لاستعادتها.' : 'An unsaved drawing is available. Select its original camera to restore it.'}</span>
          <Button variant="outline" onClick={handleRestoreCheckpoint} disabled={!selectedCamera || selectedCamera.id !== recoveryCameraId || loadingCalibration}>{locale === 'ar' ? 'استعادة المسودة' : 'Restore draft'}</Button>
          <Button variant="outline" onClick={discardCheckpoint}>{locale === 'ar' ? 'تجاهل المسودة' : 'Discard draft'}</Button>
        </div>
      )}
      {publicationPending && <div role="status" className="rounded border p-3">{locale === 'ar' ? 'لم يتم تأكيد نتيجة النشر السابق. استخدم نشر لإعادة المحاولة بنفس الطلب.' : 'The previous publication result is unconfirmed. Use Publish to retry the same request.'}</div>}
      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-slate-700/60 bg-slate-950/95 pb-3 pt-1 backdrop-blur supports-[backdrop-filter]:bg-slate-950/80">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Select
            value={sourceType}
            onValueChange={(value: 'camera' | 'rtsp') => {
              if (
                value !== sourceType &&
                calibrationDirty &&
                !window.confirm(UI_TEXT.unsavedChangesConfirm)
              )
                return;
              if (value !== sourceType) discardCheckpoint();
              setSourceType(value);
            }}
          >
            <SelectTrigger className="h-9 w-full bg-slate-950/60 sm:w-[118px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="camera">{UI_TEXT.registered}</SelectItem>
              <SelectItem value="rtsp">RTSP</SelectItem>
            </SelectContent>
          </Select>
          {sourceType === 'camera' ? (
            <Select
              value={selectedCameraId}
              onValueChange={(id) => {
                if (
                  id !== selectedCameraId &&
                  calibrationDirty &&
                  !window.confirm(UI_TEXT.unsavedChangesConfirm)
                )
                  return;
                if (id !== selectedCameraId && (calibrationDirty || (recoveryAvailable && id !== recoveryCameraId))) discardCheckpoint();
                setSelectedCameraId(id);
              }}
            >
              <SelectTrigger className="h-9 w-full bg-slate-950/60 sm:w-[270px]">
                <Camera className="mr-2 h-4 w-4" />
                <SelectValue placeholder={UI_TEXT.selectCamera} />
              </SelectTrigger>
              <SelectContent>
                {cameras.map((camera) => (
                  <SelectItem key={camera.id} value={camera.id}>
                    {camera.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Input
              className="h-9 w-full bg-slate-950/60 sm:w-[300px]"
              placeholder="rtsp://..."
              value={rtspUrl}
              onChange={(event) => setRtspUrl(event.target.value)}
            />
          )}
          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9"
            aria-label={UI_TEXT.moreCameraActions}
            title={UI_TEXT.moreCameraActions}
          >
            <Info className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto sm:justify-end">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleCaptureCalibrationFrame()}
            disabled={
              capturingFrame ||
              savingCalibrationDraft ||
              publishingCalibration ||
              loadingCalibration ||
              sourceType !== 'camera' ||
              !calibrationRegistryId
            }
          >
            <Camera className="mr-2 h-4 w-4 shrink-0" />
            {capturingFrame ? UI_TEXT.capturing : UI_TEXT.captureFrame}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleSaveCalibrationDraft()}
            disabled={
              savingCalibrationDraft ||
              publishingCalibration ||
              checkingSavedDiagnostics ||
              loadingCalibration ||
              (rois.length === 0 && !drawingRuleSet) ||
              sourceType !== 'camera' ||
              !calibrationRegistryId
            }
          >
            <Save className="mr-2 h-4 w-4 shrink-0" />
            {savingCalibrationDraft ? UI_TEXT.savingDraft : UI_TEXT.saveDraft}
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => void handlePublishCalibration()}
            disabled={
              savingCalibrationDraft ||
              publishingCalibration ||
              checkingSavedDiagnostics ||
              loadingCalibration ||
              !canPublishCalibration
            }
          >
            <UploadCloud className="mr-2 h-4 w-4 shrink-0" />
            {publishingCalibration ? UI_TEXT.publishing : UI_TEXT.publishCalibration}
          </Button>
        </div>
      </div>

      <div className="grid min-h-0 min-w-0 flex-1 gap-3 xl:grid-cols-[240px_minmax(0,1fr)_360px]">
        <aside className="flex min-h-0 flex-col rounded-lg border border-slate-700/70 bg-slate-950/40 xl:max-h-[calc(100vh-11rem)] xl:overflow-y-auto">
          <div className="flex items-center justify-between border-b border-slate-700/70 px-4 py-3">
            <h2 className="text-sm font-semibold">{UI_TEXT.aiIntentToolbox}</h2>
            <Badge variant="outline" className="h-6">
              {rois.length}
            </Badge>
          </div>
          <div className="flex-1 divide-y divide-slate-800 overflow-y-auto">
            <div className="bg-slate-950/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-500">
              {UI_TEXT.cameraAssignedIntents}
            </div>
            {localizedIntentToolboxPresets.map((preset) => {
              const Icon = preset.icon;
              const selected = selectedToolPreset.id === preset.id;
              const enabled = isIntentAvailableForCamera(preset.intent);
              return (
                <Button
                  key={preset.id}
                  type="button"
                  variant="ghost"
                  className={`h-11 w-full justify-start rounded-none px-4 ${
                    !enabled
                      ? 'cursor-not-allowed text-slate-500'
                      : selected
                        ? 'bg-blue-500/15 text-blue-100'
                        : 'text-slate-200'
                  }`}
                  style={selected ? { borderLeft: `3px solid ${preset.color}` } : undefined}
                  disabled={!enabled}
                  aria-label={
                    enabled ? preset.label : `${preset.label} ${UI_TEXT.unavailableForCamera}`
                  }
                  onClick={() => applyToolPreset(preset)}
                >
                  <Icon
                    className="mr-3 h-4 w-4"
                    style={{ color: enabled ? preset.color : '#64748b' }}
                  />
                  <span className="flex-1 text-left">{preset.label}</span>
                  {enabled ? (
                    <span className="rounded border border-slate-600 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {preset.shortcut}
                    </span>
                  ) : (
                    <Badge
                      variant="outline"
                      className="border-slate-700 text-[10px] text-slate-500"
                    >
                      {UI_TEXT.off}
                    </Badge>
                  )}
                </Button>
              );
            })}
            <div className="bg-slate-950/30 px-4 py-2 text-[11px] font-medium uppercase tracking-wide text-slate-500">
              {UI_TEXT.deferredIntents}
            </div>
            {localizedDeferredIntentPresets.map((preset) => {
              const Icon = preset.icon;
              return (
                <Button
                  key={preset.id}
                  type="button"
                  variant="ghost"
                  className="h-11 w-full cursor-not-allowed justify-start rounded-none px-4 text-slate-500"
                  disabled
                  aria-label={formatCanvasText(UI_TEXT.deferredIntentUnavailable, {
                    label: preset.label,
                  })}
                >
                  <Icon className="mr-3 h-4 w-4 opacity-70" style={{ color: preset.color }} />
                  <span className="flex-1 text-left">{preset.label}</span>
                  <Badge variant="outline" className="border-slate-700 text-[10px] text-slate-500">
                    {UI_TEXT.future}
                  </Badge>
                </Button>
              );
            })}
          </div>
          <div className="border-t border-slate-700/70 px-4 py-3 text-xs text-slate-400">
            {UI_TEXT.criteriaSidecarNote}
          </div>
        </aside>

        <section className="flex min-w-0 flex-col gap-3">
          <div className="rounded-lg border border-slate-700/70 bg-slate-950/30 p-2">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge variant="secondary" className="h-7 bg-slate-900/80">
                <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {hasSource ? UI_TEXT.liveCalibrationCanvas : UI_TEXT.calibrationCanvas}
              </Badge>
              <div className="flex-1" />
              <Button
                variant={drawMode === 'select' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => {
                  setDrawMode('select');
                  setCurrentPoints([]);
                }}
              >
                <MousePointer className="mr-1 h-4 w-4" /> {UI_TEXT.select}
              </Button>
              <Button
                variant={drawMode === 'polygon' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => {
                  const preset = INTENT_TOOLBOX_PRESETS.find(
                    (candidate) => candidate.id === 'count_zone',
                  );
                  if (preset) applyToolPreset(preset);
                }}
              >
                <Pencil className="mr-1 h-4 w-4" /> {UI_TEXT.polygon}
              </Button>
              <Button
                variant={drawMode === 'line' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => {
                  const preset = INTENT_TOOLBOX_PRESETS.find(
                    (candidate) => candidate.id === 'entry_line',
                  );
                  if (preset) applyToolPreset(preset);
                }}
              >
                <Minus className="mr-1 h-4 w-4" /> {UI_TEXT.line}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={handleUndo}
                title={UI_TEXT.undo}
                disabled={!historyRef.current.past.length && !currentPoints.length}
              >
                <Undo2 className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={handleRedo}
                title={UI_TEXT.redo}
                disabled={!historyRef.current.future.length}
              >
                <Redo2 className="h-4 w-4" />
              </Button>
              {drawMode === 'polygon' && currentPoints.length >= 3 ? (
                <Button size="sm" variant="outline" onClick={() => finishShape('polygon')}>
                  {UI_TEXT.finishShape}
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => void handleClear()}
                title={UI_TEXT.clearAll}
              >
                <Trash2 className="h-4 w-4 text-red-400" />
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={deleteSelected}
                disabled={!selectedRoiId}
              >
                <X className="mr-1 h-4 w-4" /> {UI_TEXT.deleteSelected}
              </Button>
            </div>

            <div
              className="relative aspect-video min-h-[220px] w-full overflow-hidden rounded-lg border border-slate-700 bg-black sm:min-h-[320px]"
              ref={containerRef}
            >
              {hasSource && sourceType === 'camera' ? (
                <>
                  <SdPlaybackSurface
                    key={`sd-${sdCameraId}-${sdAgentId}`}
                    camera={selectedCamera}
                    cameraId={sdCameraId}
                    agentId={sdAgentId}
                    whepUrl={sdWhepUrl}
                    labelOverride="SD"
                    showStatusOverlay={false}
                    className="pointer-events-none absolute inset-0 h-full w-full"
                    fallbackSurface="drawing"
                    fallbackPriority="focused"
                    onVideoMeta={(width, height) => setVideoMeta({ width, height })}
                    onFrameCaptureReady={(capture) => {
                      captureFrameRef.current = capture;
                    }}
                  />
                  <canvas
                    ref={canvasRef}
                    data-testid="drawing-interaction-canvas"
                    className="absolute inset-0 z-10 touch-none"
                    style={{
                      width: '100%',
                      height: '100%',
                      cursor:
                        drawMode === 'select' ? (dragTarget ? 'grabbing' : 'default') : 'crosshair',
                    }}
                    tabIndex={0}
                    aria-label={UI_TEXT.calibrationCanvas}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    onLostPointerCapture={handlePointerUp}
                    onDoubleClick={handleDoubleClick}
                    onContextMenu={handleContextMenu}
                  />
                </>
              ) : (
                <div className="flex h-full items-center justify-center text-slate-400">
                  <div className="text-center">
                    <Monitor className="mx-auto mb-2 h-12 w-12 opacity-30" />
                    <p className="text-sm">{UI_TEXT.selectCameraToBegin}</p>
                  </div>
                </div>
              )}
              <Badge className="absolute bottom-3 right-3 bg-slate-950/90">100%</Badge>
            </div>
          </div>

          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
            {[
              {
                label: calibrationDirty
                  ? UI_TEXT.draftUnsaved
                  : calibrationDraft && calibrationPublished
                    ? UI_TEXT.draftChangesPending
                    : UI_TEXT.draftSaved,
                value: calibrationDirty
                  ? UI_TEXT.pending
                  : calibrationDraft || displayCalibration
                    ? UI_TEXT.tracked
                    : UI_TEXT.none,
                icon: CheckCircle2,
              },
              {
                label: UI_TEXT.publishedCalibration,
                value: calibrationVersion ? `v${calibrationVersion}` : UI_TEXT.none,
                icon: UploadCloud,
              },
              {
                label: UI_TEXT.aiReadiness,
                value: loadingCalibrationReadiness
                  ? UI_TEXT.loading
                  : activeReadiness?.status
                    ? aiServiceAcknowledgement
                    : UI_TEXT.notReported,
                icon: ChartNoAxesCombined,
              },
              {
                label: UI_TEXT.lastTopologySyncCursor,
                value: latestTopologyCursor ?? UI_TEXT.notReported,
                icon: Copy,
              },
              {
                label: UI_TEXT.aiServiceAcknowledged,
                value: aiServiceAcknowledgement,
                icon: CheckCircle2,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="rounded-lg border border-slate-700/70 bg-slate-950/40 p-3"
                >
                  <div className="mb-1 flex items-center gap-2 text-xs text-slate-400">
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </div>
                  <div className="text-sm font-medium">{item.value}</div>
                </div>
              );
            })}
          </div>
        </section>

        <aside className="flex min-h-0 flex-col gap-3 xl:max-h-[calc(100vh-11rem)] xl:overflow-y-auto xl:pr-1">
          {sourceType === 'camera' && calibrationRegistryId && <ResponsePolicyCameraWorkspace registryId={calibrationRegistryId}
            selectedGeometryId={selectedRoi?.id ?? null} selectedCalibrationVersion={calibrationVersion ?? null}
            geometryConfirmed={selectedGeometryMatchesPublished && !calibrationDirty && !loadingCalibration &&
              calibrationPublished?.registryId === calibrationRegistryId &&
              (globalSiteId === 'all' || calibrationPublished?.siteId === globalSiteId)} />}
          <SavedPublicationDiagnostics errors={calibrationDraft?.validationErrors ?? []} dirty={calibrationDirty || currentPoints.length > 0 || Boolean(dragTarget)} copy={UI_TEXT}
            runtimeUnknown={Boolean(drawingRuleSet && calibrationDraft && (!canonicalRuntime || canonicalRuntime.tenantId !== session?.tenant))} onRefresh={() => void handleRecheckSavedDiagnostics()}
            refreshing={checkingSavedDiagnostics || savingCalibrationDraft || publishingCalibration || loadingCalibration} />
          {drawingRuleSet ? (
            <DrawingRuleSetEditor
              value={drawingRuleSet}
              runtimeAvailable={canonicalRuntime?.available ?? false}
              publicationAvailable={canonicalPublishAvailable}
              geometries={rois}
              selectedGeometryId={selectedRoiId}
              selectedRuleId={selectedCanonicalRuleId}
              alertTypes={alertTypes}
              taxonomyReady={!loadingAlertTypes && !alertTypesError}
              taxonomyLoading={loadingAlertTypes}
              onRetryTaxonomy={() => setAlertTypesAttempt((attempt) => attempt + 1)}
              settingsHref={`/${locale}/settings`}
              onChange={(next) => {
                setDrawingRuleSet(next);
                setCalibrationDirty(true);
              }}
              onSelect={(id) => {
                const rule = drawingRuleSet.rules.find((item) => item.ruleId === id);
                if (!rule) return;
                setSelectedRoiId(rule.geometryId);
                setSelectedCanonicalRuleId(id);
              }}
              onAction={handleCanonicalAction}
              onGeometryName={(name) => updateSelectedRoi({ name })}
              floors={agents.map((floor) => ({ id: floor.id, name: floor.name }))}
              zones={zones.map((zone) => ({ id: zone.id, floorId: zone.floorId, name: zone.name }))}
              onGeometryTarget={(measurementTarget) => updateSelectedRoi({ measurementTarget })}
              onGeometryPatch={updateSelectedRoi}
            />
          ) : (
            <>
              <div className="rounded-lg border border-slate-700/70 bg-slate-950/40">
                <div className="flex items-center justify-between border-b border-slate-700/70 px-4 py-3">
                  <h2 className="text-sm font-semibold">{UI_TEXT.aiRuleCriteria}</h2>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {isAdvancedRuleSelected ? (
                      <Badge variant="secondary">{UI_TEXT.experimental}</Badge>
                    ) : null}
                    <Badge variant="outline">
                      {selectedToolPresetLabel} {UI_TEXT.selectedSuffix}
                    </Badge>
                  </div>
                </div>
                <div className="space-y-3 p-4 text-sm">
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.ruleId}</span>
                    <span className="truncate">{selectedRuleId ?? UI_TEXT.none}</span>
                  </div>
                  {rois.filter((roi) => intentForRoi(roi) === 'queue_zone').length > 1 ? (
                    <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                      <span className="text-slate-400">{UI_TEXT.selectDrawingRule}</span>
                      <select
                        aria-label={UI_TEXT.selectDrawingRule}
                        className="h-8 min-w-0 rounded border border-slate-700 bg-slate-950/60 px-2"
                        value={selectedRoiId ?? ''}
                        onChange={(event) => setSelectedRoiId(event.target.value)}
                      >
                        {rois
                          .filter((roi) => intentForRoi(roi) === 'queue_zone')
                          .map((roi) => (
                            <option key={roi.id} value={roi.id}>
                              {roi.name || UI_TEXT.defaultZoneName} · {ruleIdForRoi(roi).slice(-8)}
                            </option>
                          ))}
                      </select>
                    </label>
                  ) : null}
                  {selectedRoi && intentForRoi(selectedRoi) === 'queue_zone' ? (
                    <div className="space-y-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleDuplicateQueueRule}
                      >
                        {UI_TEXT.addIndependentQueueRule}
                      </Button>
                      <p className="text-xs text-slate-400">
                        {UI_TEXT.duplicateQueueRuleDescription}
                      </p>
                    </div>
                  ) : null}
                  <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.intentName}</span>
                    <Input
                      aria-label={UI_TEXT.ruleName}
                      className="h-8 bg-slate-950/60"
                      value={activeRuleName}
                      onChange={(event) => handleRuleNameChange(event.target.value)}
                    />
                  </label>
                  {selectedRoi && activeRuleIntent !== 'ignore_region' ? (
                    <div className="space-y-2">
                      <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                        <span className="text-slate-400">{UI_TEXT.alertType}</span>
                        <select
                          aria-label={UI_TEXT.alertType}
                          className="h-8 min-w-0 rounded border border-slate-700 bg-slate-950/60 px-2"
                          value={activeRuleAlertTypeKey}
                          disabled={loadingAlertTypes || alertTypesError}
                          onChange={(event) => {
                            const value = event.target.value;
                            updateSelectedRoi({ alertTypeKey: value || null });
                            setCriteriaAlertTypeKey(value);
                          }}
                        >
                          <option value="">{UI_TEXT.legacyAlertType}</option>
                          {activeRuleAlertTypeKey &&
                          !alertTypes.some(
                            (row) => row.key === activeRuleAlertTypeKey && row.enabled,
                          ) ? (
                            <option value={activeRuleAlertTypeKey}>
                              {activeRuleAlertTypeKey} ({UI_TEXT.unavailableAlertType})
                            </option>
                          ) : null}
                          {alertTypes
                            .filter((row) => row.enabled)
                            .map((row) => (
                              <option key={row.key} value={row.key}>
                                {row.label}
                              </option>
                            ))}
                        </select>
                      </label>
                      {!selectedRoi || !isAdvancedRuleSelected ? (
                        <p className="text-xs text-slate-400">
                          {UI_TEXT.alertTypeSupportedIntents}
                        </p>
                      ) : null}
                      {loadingAlertTypes ? (
                        <p role="status">{UI_TEXT.alertTypesLoading}</p>
                      ) : alertTypesError ? (
                        <div role="alert">
                          <p>{UI_TEXT.alertTypesLoadFailed}</p>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setAlertTypesAttempt((attempt) => attempt + 1)}
                          >
                            {UI_TEXT.alertTypesRetry}
                          </Button>
                        </div>
                      ) : alertTypes.filter((row) => row.enabled).length === 0 ? (
                        <p>
                          {UI_TEXT.alertTypesEmpty}{' '}
                          <a
                            className="underline"
                            href={`/${locale}/settings`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {UI_TEXT.alertTypesSettingsNewTab}
                          </a>
                        </p>
                      ) : null}
                      {!loadingAlertTypes &&
                      !alertTypesError &&
                      activeRuleAlertTypeKey &&
                      !alertTypes.some(
                        (row) => row.key === activeRuleAlertTypeKey && row.enabled,
                      ) ? (
                        <p role="alert">{UI_TEXT.alertTypeInvalid}</p>
                      ) : null}
                      {activeRuleAlertTypeKey ? (
                        <p className="text-xs text-slate-400">{UI_TEXT.alertTypePolicy}</p>
                      ) : null}
                      {selectedAlertType ? (
                        <p
                          className="text-xs text-slate-400"
                          data-testid="drawing-alert-type-summary"
                        >
                          {tDashboard(alertCategoryLabelKey(selectedAlertType.category))} ·{' '}
                          {
                            {
                              low: UI_TEXT.severityLow,
                              medium: UI_TEXT.severityMedium,
                              high: UI_TEXT.severityHigh,
                              critical: UI_TEXT.severityCritical,
                            }[selectedAlertType.defaultSeverity]
                          }{' '}
                          ·{' '}
                          {selectedAlertType.notifications?.notifyOnSeverities?.length
                            ? [
                                selectedAlertType.notifications.whatsapp?.length ? 'WhatsApp' : '',
                                selectedAlertType.notifications.email?.length ? 'Email' : '',
                              ]
                                .filter(Boolean)
                                .join(', ') || UI_TEXT.none
                            : UI_TEXT.none}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.aiIntentLabel}</span>
                    <Select
                      value={activeRuleIntent}
                      onValueChange={(value) =>
                        handleRuleIntentChange(value as CalibrationRuleIntent)
                      }
                    >
                      <SelectTrigger
                        className="h-8 bg-slate-950/60"
                        aria-label={UI_TEXT.ruleIntent}
                      >
                        <SelectValue placeholder={UI_TEXT.ruleIntent} />
                      </SelectTrigger>
                      <SelectContent>
                        {intentOptionsForContext.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.objectClassTitle}</span>
                    <Select
                      value={activeRuleObjectClass}
                      onValueChange={(value) =>
                        handleRuleObjectClassChange(value as CalibrationRuleObjectClass)
                      }
                      disabled={activeRuleIntent === 'ignore_region'}
                    >
                      <SelectTrigger
                        className="h-8 bg-slate-950/60"
                        aria-label={UI_TEXT.objectClass}
                      >
                        <SelectValue placeholder={UI_TEXT.objectClass} />
                      </SelectTrigger>
                      <SelectContent>
                        {localizedRuleObjectClassOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.direction}</span>
                    <Select
                      value={lineDirection}
                      onValueChange={(value) =>
                        handleLineDirectionChange(value as LineDirectionValue)
                      }
                      disabled={!showLineSettings}
                    >
                      <SelectTrigger
                        className="h-8 bg-slate-950/60"
                        aria-label={UI_TEXT.flowDirection}
                      >
                        <SelectValue placeholder={UI_TEXT.direction} />
                      </SelectTrigger>
                      <SelectContent>
                        {localizedLineDirectionOptions.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.countBehaviorTitle}</span>
                    <div className="min-w-0">
                      <Badge variant="outline" className="h-8 justify-start px-3">
                        {countBehaviorLabel(activeCountBehavior)}
                      </Badge>
                      {activeCountBehavior === 'none' && isAdvancedRuleSelected ? (
                        <p className="mt-1 text-[11px] leading-snug text-slate-500">
                          {UI_TEXT.countBehaviorHint}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {selectedRoi ? (
                    <fieldset className="space-y-2" data-testid="measurement-classification">
                      <legend className="text-slate-400">
                        {UI_TEXT.measurementClassificationTitle}
                      </legend>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedRoi.enabled !== false}
                          onChange={(event) => updateSelectedRoi({ enabled: event.target.checked })}
                        />
                        {UI_TEXT.measurementEnabled}
                      </label>
                      {(selectedRoi.type === 'line'
                        ? ([
                            ['isMallEntry', UI_TEXT.measurementSiteExteriorEntry],
                            ['isFloorEntry', UI_TEXT.measurementFloorEntry],
                            ['isPassage', UI_TEXT.measurementInternalPassage],
                            ['isStallEntry', UI_TEXT.measurementStoreEntry],
                          ] as const)
                        : ([
                            ['isStall', UI_TEXT.measurementStoreArea],
                            ['isCommonArea', UI_TEXT.measurementCommonArea],
                          ] as const)
                      ).map(([field, label]) => (
                        <label key={field} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedRoi[field] ?? field === 'isCommonArea'}
                            onChange={(event) =>
                              updateSelectedRoi({ [field]: event.target.checked })
                            }
                          />
                          {label}
                        </label>
                      ))}
                      {selectedRoi.type === 'polygon' && selectedRoi.intent !== 'ignore_region' ? (
                        <label className="block">
                          {UI_TEXT.measurementAreaType}
                          <select
                            aria-label={UI_TEXT.measurementAreaTypeAriaLabel}
                            className="w-full bg-slate-950 p-2"
                            value={selectedRoi.areaType ?? 'generic_zone'}
                            onChange={(event) =>
                              updateSelectedRoi({ areaType: event.target.value as ROI['areaType'] })
                            }
                          >
                            {Object.entries(measurementAreaTypeLabels).map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : null}
                      {selectedRoi.intent !== 'ignore_region' ? (
                        <>
                          <label className="block">
                            {UI_TEXT.measurementFloor}
                            <select
                              aria-label={UI_TEXT.measurementFloorAriaLabel}
                              className="w-full bg-slate-950 p-2"
                              value={selectedRoi.measurementTarget?.floorId ?? ''}
                              onChange={(event) =>
                                updateSelectedRoi({
                                  measurementTarget: event.target.value
                                    ? { floorId: event.target.value }
                                    : undefined,
                                })
                              }
                            >
                              <option value="">{UI_TEXT.measurementSelectRegisteredFloor}</option>
                              {agents
                                .filter((agent) => agent.siteId === selectedCamera?.site)
                                .map((agent) => (
                                  <option key={agent.id} value={agent.id}>
                                    {agent.name}
                                  </option>
                                ))}
                            </select>
                          </label>
                          <label className="block">
                            {UI_TEXT.measurementArea}
                            <select
                              aria-label={UI_TEXT.measurementAreaAriaLabel}
                              className="w-full bg-slate-950 p-2"
                              disabled={!selectedRoi.measurementTarget?.floorId}
                              value={selectedRoi.measurementTarget?.zoneId ?? ''}
                              onChange={(event) =>
                                updateSelectedRoi({
                                  measurementTarget: {
                                    floorId: selectedRoi.measurementTarget!.floorId,
                                    ...(event.target.value ? { zoneId: event.target.value } : {}),
                                  },
                                })
                              }
                            >
                              <option value="">{UI_TEXT.measurementFloorScope}</option>
                              {zones
                                .filter(
                                  (zone) => zone.floorId === selectedRoi.measurementTarget?.floorId,
                                )
                                .map((zone) => (
                                  <option key={zone.id} value={zone.id}>
                                    {zone.name}
                                  </option>
                                ))}
                            </select>
                          </label>
                        </>
                      ) : null}
                      <p className="text-[11px] text-slate-500">
                        {UI_TEXT.measurementClassificationHint}
                      </p>
                    </fieldset>
                  ) : null}
                  {showLineSchedule ? (
                    <div data-testid="line-rule-schedule" className="space-y-2">
                      <span className="block text-slate-400">{UI_TEXT.lineSchedule}</span>
                      <div className="grid grid-cols-2 gap-2">
                        <Select
                          value={lineScheduleMode}
                          onValueChange={(value) =>
                            handleLineScheduleModeChange(value as ScheduleMode)
                          }
                        >
                          <SelectTrigger
                            className="col-span-2 h-8 bg-slate-950/60"
                            aria-label={UI_TEXT.lineScheduleMode}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="always_active">
                              {UI_TEXT.lineScheduleAlways}
                            </SelectItem>
                            <SelectItem value="windows">{UI_TEXT.lineScheduleTimed}</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          aria-label={UI_TEXT.lineScheduleStartTime}
                          className="h-8 min-w-0 bg-slate-950/60"
                          type="time"
                          value={lineScheduleStartLocal}
                          disabled={lineScheduleMode !== 'windows'}
                          onChange={(event) => handleLineScheduleStartChange(event.target.value)}
                        />
                        <Input
                          aria-label={UI_TEXT.lineScheduleEndTime}
                          className="h-8 min-w-0 bg-slate-950/60"
                          type="time"
                          value={lineScheduleEndLocal}
                          disabled={lineScheduleMode !== 'windows'}
                          onChange={(event) => handleLineScheduleEndChange(event.target.value)}
                        />
                        <div className="col-span-2">
                          <WeekdaySelector
                            label={UI_TEXT.lineScheduleDays}
                            selectedDays={weekdayKeysToNumbers(lineScheduleDays)}
                            onChange={(days) =>
                              handleLineScheduleDaysChange(weekdayNumbersToKeys(days))
                            }
                            disabled={lineScheduleMode !== 'windows'}
                            testId="line-schedule-days"
                            compact
                          />
                        </div>
                        <p className="col-span-2 text-[11px] leading-snug text-slate-500">
                          {UI_TEXT.lineScheduleHint}
                        </p>
                      </div>
                    </div>
                  ) : null}
                  {isAdvancedRuleSelected ? (
                    <div
                      data-testid="advanced-rule-criteria"
                      onChangeCapture={() => setCalibrationDirty(true)}
                      className="space-y-3 rounded border border-slate-800 bg-slate-950/40 p-3"
                      title={UI_TEXT.advancedCriteriaMeasurementHint}
                    >
                      {!criteriaAlertTypeKey ? (
                        <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                          <span className="text-slate-400">{UI_TEXT.alertSeverity}</span>
                          <Select
                            value={criteriaSeverity}
                            onValueChange={(value) => {
                              setCriteriaSeverity(value as AiRuleCriteriaSeverity);
                              setCalibrationDirty(true);
                            }}
                          >
                            <SelectTrigger className="h-8 bg-slate-950/60">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="low">{UI_TEXT.severityLow}</SelectItem>
                              <SelectItem value="medium">{UI_TEXT.severityMedium}</SelectItem>
                              <SelectItem value="high">{UI_TEXT.severityHigh}</SelectItem>
                              <SelectItem value="critical">{UI_TEXT.severityCritical}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      ) : null}
                      <div className="space-y-2">
                        <span className="block text-slate-400">
                          {activeRuleIntent === 'restricted_zone'
                            ? UI_TEXT.restrictedSchedule
                            : UI_TEXT.activeSchedule}
                        </span>
                        <div className="grid grid-cols-2 gap-2">
                          <Select
                            value={scheduleMode}
                            onValueChange={(value) => {
                              setScheduleMode(value as ScheduleMode);
                              setCalibrationDirty(true);
                            }}
                          >
                            <SelectTrigger
                              className="col-span-2 h-8 bg-slate-950/60"
                              aria-label={UI_TEXT.scheduleMode}
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="always_active">
                                {UI_TEXT.scheduleAlways}
                              </SelectItem>
                              <SelectItem value="windows">{UI_TEXT.scheduleTimed}</SelectItem>
                            </SelectContent>
                          </Select>
                          <Input
                            aria-label={UI_TEXT.scheduleStartTime}
                            className="h-8 min-w-0 bg-slate-950/60"
                            type="time"
                            value={scheduleStartLocal}
                            disabled={scheduleMode !== 'windows'}
                            onChange={(event) => setScheduleStartLocal(event.target.value)}
                          />
                          <Input
                            aria-label={UI_TEXT.scheduleEndTime}
                            className="h-8 min-w-0 bg-slate-950/60"
                            type="time"
                            value={scheduleEndLocal}
                            disabled={scheduleMode !== 'windows'}
                            onChange={(event) => setScheduleEndLocal(event.target.value)}
                          />
                          <div className="col-span-2">
                            <WeekdaySelector
                              label={UI_TEXT.scheduleDays}
                              selectedDays={weekdayKeysToNumbers(scheduleDays)}
                              onChange={(days) => {
                                setScheduleDays(weekdayNumbersToKeys(days));
                                setCalibrationDirty(true);
                              }}
                              disabled={scheduleMode !== 'windows'}
                              testId="criteria-schedule-days"
                              compact
                            />
                          </div>
                        </div>
                      </div>
                      {activeRuleIntent === 'queue_zone' ? (
                        <>
                          <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.queueAlertMode}</span>
                            <select
                              aria-label={UI_TEXT.queueAlertMode}
                              className="h-8 min-w-0 rounded border border-slate-700 bg-slate-950/60 px-2"
                              value={queueAlertMode}
                              onChange={(event) =>
                                setQueueAlertMode(event.target.value as 'queue' | 'crowd' | 'both')
                              }
                            >
                              <option value="queue">{UI_TEXT.queueOnly}</option>
                              <option value="crowd">{UI_TEXT.crowdOnly}</option>
                              <option value="both">{UI_TEXT.queueAndCrowd}</option>
                            </select>
                          </label>
                          {queueAlertMode !== 'crowd' ? (
                            <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                              <span className="text-slate-400">{UI_TEXT.queueDepthThreshold}</span>
                              <Input
                                className="h-8 bg-slate-950/60"
                                type="number"
                                min={1}
                                value={queueDepthThreshold}
                                onChange={(event) =>
                                  setQueueDepthThreshold(
                                    Math.max(1, Number(event.target.value) || 1),
                                  )
                                }
                              />
                            </label>
                          ) : null}
                          {queueAlertMode !== 'queue' ? (
                            <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                              <span className="text-slate-400">{UI_TEXT.crowdThreshold}</span>
                              <Input
                                className="h-8 bg-slate-950/60"
                                type="number"
                                min={1}
                                value={crowdThreshold ?? ''}
                                onChange={(event) =>
                                  setCrowdThreshold(
                                    event.target.value === ''
                                      ? undefined
                                      : Math.max(1, Number(event.target.value) || 1),
                                  )
                                }
                              />
                            </label>
                          ) : null}
                        </>
                      ) : null}
                      {activeRuleIntent === 'dwell_zone' ? (
                        <>
                          <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.dwellThreshold}</span>
                            <Input
                              className="h-8 bg-slate-950/60"
                              type="number"
                              min={1}
                              value={dwellThresholdSeconds ?? ''}
                              onChange={(event) =>
                                setDwellThresholdSeconds(
                                  Math.max(1, Number(event.target.value) || 1),
                                )
                              }
                            />
                          </label>
                          <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.minTrackConfidence}</span>
                            <Input
                              className="h-8 bg-slate-950/60"
                              type="number"
                              min={0}
                              max={1}
                              step={0.05}
                              value={minTrackConfidence}
                              onChange={(event) =>
                                setMinTrackConfidence(
                                  Math.max(0, Math.min(1, Number(event.target.value) || 0)),
                                )
                              }
                            />
                          </label>
                        </>
                      ) : null}
                      {activeRuleIntent === 'restricted_zone' ? (
                        <>
                          <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.presenceThreshold}</span>
                            <Input
                              className="h-8 bg-slate-950/60"
                              type="number"
                              min={1}
                              value={presenceThreshold}
                              onChange={(event) =>
                                setPresenceThreshold(Math.max(1, Number(event.target.value) || 1))
                              }
                            />
                          </label>
                          <label className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.dwellThreshold}</span>
                            <Input
                              className="h-8 bg-slate-950/60"
                              type="number"
                              min={1}
                              value={dwellThresholdSeconds ?? ''}
                              onChange={(event) =>
                                setDwellThresholdSeconds(
                                  event.target.value === ''
                                    ? undefined
                                    : Math.max(1, Number(event.target.value) || 1),
                                )
                              }
                            />
                          </label>
                        </>
                      ) : null}
                      {activeRuleIntent === 'lpr_gate' ? (
                        <>
                          <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.gateFlowRole}</span>
                            <Select
                              value={gateFlowRole}
                              onValueChange={(value) => {
                                setGateFlowRole(value as GateFlowRole);
                                setCalibrationDirty(true);
                              }}
                            >
                              <SelectTrigger className="h-8 bg-slate-950/60">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="entry">{UI_TEXT.gateRoleEntry}</SelectItem>
                                <SelectItem value="exit">{UI_TEXT.gateRoleExit}</SelectItem>
                                <SelectItem value="bidirectional">
                                  {UI_TEXT.gateRoleBidirectional}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span
                              className="text-slate-400"
                              title={UI_TEXT.gateAutomationRequestHint}
                            >
                              {UI_TEXT.automationAllowed}
                            </span>
                            <Switch
                              aria-label={UI_TEXT.automationAllowed}
                              checked={automationAllowed}
                              disabled={selectedCamera?.gateControlEnabled !== true}
                              title={UI_TEXT.gateAutomationRequestHint}
                              onCheckedChange={(value) => {
                                setAutomationAllowed(value);
                                setCalibrationDirty(true);
                              }}
                            />
                          </div>
                        </>
                      ) : null}
                      {activeRuleIntent !== 'lpr_gate' ? (
                        <>
                          <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.contributesToOccupancy}</span>
                            <Switch
                              aria-label={UI_TEXT.contributesToOccupancy}
                              checked={contributesToOccupancy}
                              onCheckedChange={(value) => {
                                setContributesToOccupancy(value);
                                setCalibrationDirty(true);
                              }}
                            />
                          </div>
                          <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                            <span className="text-slate-400">{UI_TEXT.contributesToAnalytics}</span>
                            <Switch
                              aria-label={UI_TEXT.contributesToAnalytics}
                              checked={contributesToAnalytics}
                              onCheckedChange={(value) => {
                                setContributesToAnalytics(value);
                                setCalibrationDirty(true);
                              }}
                            />
                          </div>
                        </>
                      ) : null}
                      <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                        <span className="text-slate-400">{UI_TEXT.activeCriteria}</span>
                        <span className="text-xs text-slate-400">
                          {loadingCriteria
                            ? UI_TEXT.loading
                            : activeSelectedCriteria
                              ? formatCanvasText(UI_TEXT.criteriaRevision, {
                                  revision: activeSelectedCriteria.criteriaRevisionId,
                                })
                              : UI_TEXT.noActiveCriteria}
                        </span>
                      </div>
                      <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                        <span className="text-slate-400">{UI_TEXT.ruleReadiness}</span>
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={selectedRuleReadinessVariant} className="w-fit">
                            {selectedRuleReadinessLabel}
                          </Badge>
                          <Badge variant="outline" className="w-fit">
                            {UI_TEXT.experimental}
                          </Badge>
                          {selectedRuleReadinessEcho ? (
                            <span
                              className="max-w-full truncate text-xs text-slate-500"
                              title={selectedRuleReadinessHash}
                            >
                              {selectedRuleReadinessEcho}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <div className="grid grid-cols-[120px_minmax(0,1fr)] items-start gap-2">
                        <span className="pt-1 text-slate-400">{UI_TEXT.ruleReadinessSummary}</span>
                        <div className="min-w-0 space-y-1">
                          {ruleReadinessRows.length > 0 ? (
                            ruleReadinessRows.map((rule) => (
                              <div
                                key={rule.key}
                                className="grid min-h-7 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded border border-slate-800/80 bg-slate-950/40 px-2 py-1"
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-xs text-slate-200">
                                    {rule.label}
                                  </div>
                                  {rule.criteriaHashEcho ? (
                                    <div
                                      className="truncate text-[11px] text-slate-500"
                                      title={rule.criteriaHash}
                                    >
                                      {rule.criteriaHashEcho}
                                    </div>
                                  ) : null}
                                </div>
                                <Badge variant={rule.variant} className="w-fit">
                                  {rule.statusLabel}
                                </Badge>
                              </div>
                            ))
                          ) : (
                            <span className="text-xs text-slate-500">
                              {loadingCalibrationReadiness
                                ? UI_TEXT.loading
                                : UI_TEXT.noRuleReadinessReported}
                            </span>
                          )}
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleSaveCriteria()}
                        disabled={!canSaveCriteria || savingCriteria}
                      >
                        <Save className="mr-2 h-4 w-4" />
                        {savingCriteria ? UI_TEXT.saving : UI_TEXT.saveCriteria}
                      </Button>
                    </div>
                  ) : null}
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.serviceCallback}</span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="w-fit bg-emerald-500/20 text-emerald-200">
                        {UI_TEXT.readOnly}
                      </Badge>
                      <span className="text-xs text-slate-500">
                        {UI_TEXT.managedByServiceClientReadiness}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.calibrationVersion}</span>
                    <span>
                      {calibrationVersion
                        ? `v${calibrationVersion} (${UI_TEXT.published})`
                        : UI_TEXT.draftOnly}
                    </span>
                  </div>
                  <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-2">
                    <span className="text-slate-400">{UI_TEXT.validationState}</span>
                    <Badge
                      variant={
                        blockingRuleValidationErrors.length > 0 ? 'destructive' : 'secondary'
                      }
                      className="w-fit"
                    >
                      {blockingRuleValidationErrors.length > 0 ? UI_TEXT.needsFixes : UI_TEXT.valid}
                    </Badge>
                  </div>
                </div>
              </div>

              <div
                className={cn(
                  'rounded-lg border p-4',
                  blockingRuleValidationErrors.length > 0
                    ? 'border-red-900/60 bg-red-950/20'
                    : 'border-emerald-900/50 bg-emerald-950/10',
                )}
              >
                <h2
                  className={cn(
                    'mb-3 flex items-center gap-2 text-sm font-semibold',
                    blockingRuleValidationErrors.length > 0 ? 'text-red-100' : 'text-emerald-100',
                  )}
                >
                  {blockingRuleValidationErrors.length > 0 ? (
                    <XCircle className="h-4 w-4" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  {UI_TEXT.draftValidationTitle}
                </h2>
                {blockingRuleValidationErrors.length > 0 ? (
                  <ul className="space-y-2 text-xs text-red-100">
                    {blockingRuleValidationErrors.map((error, index) => (
                      <li key={`${error.code}:${error.path?.join('.') ?? index}`}>
                        {error.message}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-emerald-100">{UI_TEXT.noBlockingValidationIssues}</p>
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      <section
        data-testid="measurement-readiness-review"
        className="rounded-lg border border-slate-700/70 bg-slate-950/40 p-4"
      >
        <h2 className="text-sm font-semibold">{UI_TEXT.measurementReviewTitle}</h2>
        <p className="mt-2 text-xs text-slate-300">
          {formatCanvasText(UI_TEXT.measurementReviewSummary, {
            enabled: rois.filter((roi) => roi.enabled !== false).length,
            configured: rois.length,
            version: calibrationVersion ? `v${calibrationVersion}` : UI_TEXT.none,
            receipt: lastApplicationReceipt
              ? formatCanvasText(UI_TEXT.measurementApplicationReceipt, {
                  version: lastApplicationReceipt.calibrationVersion ?? UI_TEXT.unknown,
                  appliedAt: lastApplicationReceipt.appliedAt ?? UI_TEXT.unknown,
                })
              : UI_TEXT.measurementNotReported,
            unsaved: calibrationDirty ? UI_TEXT.measurementUnsaved : '',
          })}
        </p>
        {calibrationReadiness?.data?.items
          ?.filter((report) => report.calibrationVersion !== calibrationVersion)
          .map((report) => (
            <p
              key={`${report.calibrationVersion}:${report.streamVariant}`}
              className="mt-1 text-xs text-amber-200"
            >
              {formatCanvasText(UI_TEXT.measurementPreviousVersionSummary, {
                version: report.calibrationVersion ?? '?',
                status: report.status,
                checkedAt: report.checkedAt,
              })}
            </p>
          ))}
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <th className="p-2">{UI_TEXT.measurementDrawingSource}</th>
                <th className="p-2">{UI_TEXT.measurementPhysicalScopeDirection}</th>
                <th className="p-2">{UI_TEXT.measurementConfiguration}</th>
                <th className="p-2">{UI_TEXT.measurementPublishedProcessorReport}</th>
              </tr>
            </thead>
            <tbody>
              {rois.map((roi) => {
                const intent = intentForRoi(roi);
                const publishedShape = publishedShapesById.get(roi.id);
                const measurements = pickPublishedMeasurementReadiness(activeReadiness, {
                  ruleId: ruleIdForRoi(roi),
                  geometryId: roi.id,
                  intent,
                }, calibrationPublished?.drawingRuleSet);
                const expectedMetric = intent
                  ? (
                      {
                        entry_line: 'line_crossing',
                        exit_line: 'line_crossing',
                        passage_line: 'line_crossing',
                        count_zone: 'count',
                        queue_zone: 'queue_depth',
                        dwell_zone: 'dwell_seconds',
                        restricted_zone: 'restricted_presence',
                        lpr_gate: 'lpr_gate',
                        ignore_region: undefined,
                      } as const
                    )[intent]
                  : undefined;
                const scope = [
                  roi.isMallEntry && UI_TEXT.measurementSiteExteriorEntry,
                  roi.isFloorEntry && UI_TEXT.measurementFloorEntry,
                  roi.isPassage && UI_TEXT.measurementInternalPassage,
                  roi.isStallEntry && UI_TEXT.measurementStoreEntry,
                  roi.isStall && UI_TEXT.measurementStoreArea,
                  roi.isCommonArea && UI_TEXT.measurementCommonArea,
                ]
                  .filter(Boolean)
                  .join(', ');
                const floor = agents.find((agent) => agent.id === roi.measurementTarget?.floorId);
                const zone = zones.find((entry) => entry.id === roi.measurementTarget?.zoneId);
                const missingScope =
                  intent !== 'ignore_region' &&
                  (!roi.measurementTarget ||
                    ((roi.isStallEntry || roi.isStall) && !roi.measurementTarget.zoneId));
                return (
                  <tr key={roi.id} className="border-t border-slate-700">
                    <td className="p-2">
                      {roi.name || roi.id}
                      <br />
                      {selectedCamera?.name || UI_TEXT.measurementNoRegisteredCamera}
                      <br />
                      {intentLabel(intent)}
                    </td>
                    <td className="p-2">
                      {scope ||
                        (roi.type === 'line'
                          ? UI_TEXT.measurementUnclassifiedCrossing
                          : roi.areaType
                            ? (measurementAreaTypeLabels[roi.areaType] ??
                              UI_TEXT.measurementUnclassifiedArea)
                            : UI_TEXT.measurementUnclassifiedArea)}
                      <br />
                      {floor?.name || UI_TEXT.measurementNoRegisteredFloor}
                      {zone ? ` / ${zone.name}` : ''}
                      <br />
                      {roi.type === 'line'
                        ? formatCanvasText(UI_TEXT.measurementEnterFrom, {
                            direction: roi.enterFrom ?? UI_TEXT.unknown,
                          })
                        : UI_TEXT.measurementLatestAreaObservation}
                    </td>
                    <td className="p-2">
                      {roi.enabled === false
                        ? 'Disabled'
                        : missingScope
                          ? UI_TEXT.measurementPhysicalTargetNeedsReview
                          : UI_TEXT.measurementTargetConfigured}
                      <br />
                      {publishedShape
                        ? formatCanvasText(UI_TEXT.measurementPresentInPublishedVersion, {
                            version: calibrationVersion ?? '?',
                          })
                        : UI_TEXT.measurementDraftOnly}
                      {calibrationDirty ? UI_TEXT.measurementEditsPending : ''}
                    </td>
                    <td className="p-2">
                      {!publishedShape
                        ? UI_TEXT.measurementNotPublished
                        : measurements.map(({ id, objectClass, measurementKind, report }) => (
                            <div key={id}>
                              {measurements.length > 1 && objectClass && measurementKind && (
                                <div>{objectClassLabel(objectClass)} · {measurementKind.replaceAll('_', ' ')}</div>
                              )}
                              {report ? formatCanvasText(UI_TEXT.measurementReadinessReport, {
                                status: report.status,
                                checkedAt: report.checkedAt ?? activeReadiness?.checkedAt ?? UI_TEXT.unknown,
                                applicationState: lastApplicationReceipt
                                  ? UI_TEXT.measurementApplicationReceiptRecorded
                                  : UI_TEXT.measurementApplicationUnconfirmed,
                              }) : UI_TEXT.measurementNoMatchingReport}
                              {expectedMetric && report && !report.supportedMetricKinds.includes(expectedMetric) && (
                                <div>{formatCanvasText(UI_TEXT.measurementRequiredMetricNotReported, { metric: expectedMetric })}</div>
                              )}
                            </div>
                          ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-amber-200">{UI_TEXT.measurementLiveEvidenceDisclaimer}</p>
      </section>

      <div className="grid min-w-0 gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section className="rounded-lg border border-slate-700/70 bg-slate-950/40 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">{UI_TEXT.integrationFlow}</h2>
            <Button
              variant="link"
              size="sm"
              className="h-6 px-0 text-blue-300"
              onClick={() => setSelectedIntegrationStep('callback')}
            >
              {UI_TEXT.viewDetails}
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {integrationFlowSteps.map((step, index) => {
              const selected = selectedIntegrationFlowStep.key === step.key;
              return (
                <button
                  key={step.key}
                  type="button"
                  data-testid={`integration-step-${step.key}`}
                  aria-pressed={selected}
                  aria-label={formatCanvasText(UI_TEXT.integrationStatusIndicatorLabel, {
                    label: step.label,
                    status: step.status,
                  })}
                  className={cn(
                    'min-h-[112px] rounded-lg border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400',
                    operationalToneClasses(step.tone, selected),
                  )}
                  title={formatCanvasText(UI_TEXT.integrationStatusIndicatorLabel, {
                    label: step.label,
                    status: step.status,
                  })}
                  onClick={() => setSelectedIntegrationStep(step.key)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge className="h-5 w-5 justify-center rounded-full p-0">{index + 1}</Badge>
                    <Badge
                      variant="secondary"
                      className={cn(
                        'max-w-[92px] truncate text-[10px]',
                        operationalBadgeClasses(step.tone),
                      )}
                    >
                      {step.status}
                    </Badge>
                  </div>
                  <p className="mt-3 text-xs font-medium leading-snug">{step.label}</p>
                  <p className="mt-2 truncate text-[11px] text-slate-300">{step.detail}</p>
                </button>
              );
            })}
          </div>
          <div
            data-testid="integration-step-detail"
            className="mt-3 flex flex-wrap items-center gap-2 rounded border border-slate-700/70 bg-slate-950/60 px-3 py-2 text-xs text-slate-200"
          >
            <span className="font-medium text-white">{selectedIntegrationFlowStep.label}</span>
            <Badge
              variant="secondary"
              className={cn(
                'text-[10px]',
                operationalBadgeClasses(selectedIntegrationFlowStep.tone),
              )}
            >
              {selectedIntegrationFlowStep.status}
            </Badge>
            <span className="min-w-0 truncate text-slate-300">
              {selectedIntegrationFlowStep.detail}
            </span>
          </div>
          <div
            className={cn(
              'mt-3 rounded border px-3 py-2 text-xs',
              operationalToneClasses(activeReadiness ? readinessTone : 'waiting'),
            )}
          >
            {activeReadiness?.status === 'ready'
              ? UI_TEXT.readinessReportedHint
              : activeReadiness?.status === 'blocked' || activeReadiness?.status === 'error'
                ? UI_TEXT.flowBlocked
                : UI_TEXT.flowWaiting}{' '}
            {UI_TEXT.lastRun}{' '}
            {calibrationUpdatedAt
              ? formatCalibrationTimestamp(calibrationUpdatedAt)
              : UI_TEXT.notRunYet}
          </div>
        </section>

        <section className="rounded-lg border border-slate-700/70 bg-slate-950/40 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">{UI_TEXT.downstreamImpact}</h2>
            <span className="text-xs text-slate-400">{downstreamImpactSummary}</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
            {downstreamImpactItems.map((item) => {
              const Icon = item.icon;
              const selected = selectedDownstreamImpactItem.key === item.key;
              return (
                <button
                  key={item.label}
                  type="button"
                  data-testid={`downstream-impact-${item.key}`}
                  aria-pressed={selected}
                  aria-label={formatCanvasText(UI_TEXT.downstreamStatusIndicatorLabel, {
                    label: item.label,
                    status: item.status,
                  })}
                  className={cn(
                    'min-h-[112px] rounded-lg border p-3 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400',
                    operationalToneClasses(item.tone, selected),
                  )}
                  title={formatCanvasText(UI_TEXT.downstreamStatusIndicatorLabel, {
                    label: item.label,
                    status: item.status,
                  })}
                  onClick={() => setSelectedDownstreamImpact(item.key)}
                >
                  <Icon className="mx-auto mb-2 h-5 w-5 text-slate-300" />
                  <p className="min-h-8 text-xs">{item.label}</p>
                  <Badge
                    variant="secondary"
                    className={cn(
                      'mt-2 max-w-full truncate text-[10px]',
                      operationalBadgeClasses(item.tone),
                    )}
                  >
                    {item.status}
                  </Badge>
                </button>
              );
            })}
          </div>
          <div
            data-testid="downstream-impact-detail"
            className="mt-3 flex flex-wrap items-center gap-2 rounded border border-slate-700/70 bg-slate-950/60 px-3 py-2 text-xs text-slate-200"
          >
            <span className="font-medium text-white">{selectedDownstreamImpactItem.label}</span>
            <Badge
              variant="secondary"
              className={cn(
                'text-[10px]',
                operationalBadgeClasses(selectedDownstreamImpactItem.tone),
              )}
            >
              {selectedDownstreamImpactItem.status}
            </Badge>
            <span className="min-w-0 truncate text-slate-300">{downstreamImpactSummary}</span>
          </div>
        </section>
      </div>

      <section
        data-testid="drawing-chain-status"
        className="rounded-lg border border-slate-700/70 bg-slate-950/40 p-4"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{UI_TEXT.chainStatus}</h2>
          {loadingOperationsChain ? (
            <span className="text-xs text-slate-400">{UI_TEXT.loading}</span>
          ) : null}
        </div>
        <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
          {chainStatusItems.map((item) => (
            <div
              key={item.key}
              data-testid={`drawing-chain-status-${item.key}`}
              className={cn(
                'min-h-[96px] rounded-lg border p-3',
                operationalToneClasses(item.tone),
              )}
            >
              <div className="mb-2 flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-white">{item.label}</span>
                <Badge
                  variant="secondary"
                  className={cn(
                    'max-w-[120px] truncate text-[10px]',
                    operationalBadgeClasses(item.tone),
                  )}
                >
                  {item.status}
                </Badge>
              </div>
              <p className="line-clamp-2 text-xs text-slate-300" title={item.detail}>
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
