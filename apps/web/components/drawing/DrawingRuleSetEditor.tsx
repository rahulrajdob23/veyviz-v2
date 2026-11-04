'use client';

import { useLocale, useMessages } from 'next-intl';
import { drawingValidationMessage } from './DrawingRuleSetEditor.validation';
import { drawingOptionLabel } from './DrawingRuleSetEditor.presentation';
import { operatorTerm, resolveAlertDisplayLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import type { AlertTypeDefinition } from '@veyviz/shared';
import type {
  DrawingRuleSetDraft,
  DrawingRulePredicate,
  MeasurementKind,
} from '@veyviz/shared/dist/domain/measurement-v2';
import { DRAWING_INTENT_MEASUREMENT_KINDS } from '@veyviz/shared/dist/domain/measurement-v2';
import type { CalibrationRoi } from '@/lib/calibration/camera-calibration-mapper';
import {
  WeekdaySelector,
  weekdayKeysToNumbers,
  weekdayNumbersToKeys,
} from '@/components/scheduling/weekday-selector';
import { Button } from '@/components/ui/button';
import { validateDrawingRuleSet } from '@/lib/calibration/drawing-rule-set-editor';

export const RULE_SET_LABELS = {
  comparisonAtLeast: 'Greater than or equal to',
  comparisonGreaterThan: 'Greater than',
  comparisonAtMost: 'Less than or equal to',
  comparisonLessThan: 'Less than',
  comparisonEqual: 'Equal to',
  crossingIn: 'Inward',
  crossingOut: 'Outward',
  crossingEither: 'Either direction',
  policyAllowed: 'Allowed',
  policyDenied: 'Denied',
  policyUnknown: 'Unknown',
  plateRecognition: 'Number-plate recognition',
  objectPerson: 'Person',
  objectVehicle: 'Vehicle',
  objectBag: 'Bag',
  objectAny: 'Any object',
  numericSetting: 'Numeric setting',
  settingUnavailable: 'Setting unavailable',
  ruleSetTitle: 'Rules and shared shapes',
  ruleList: 'Select drawing rule',
  ruleName: 'Rule name',
  ruleId: 'Rule ID',
  geometryId: 'Shape ID',
  shapeName: 'Shape name',
  addRule: 'Add rule to shape',
  duplicateRule: 'Duplicate rule',
  deleteRule: 'Delete rule',
  duplicateShape: 'Duplicate shape',
  deleteShape: 'Delete shape and rules',
  sharedShapeNotice: 'Moving this shape updates every rule that references it.',
  activationUnsupported:
    'This complete draft can be saved. Activation is unavailable until evaluator and worker compatibility is established.',
  selectShapeForRule: 'Select a shape to add a rule.',
  enabled: 'Rule enabled',
  review: 'Review status',
  reviewRequired: 'Review required',
  approved: 'Approved',
  alertType: 'Alert Type',
  noAlert: 'No alert',
  severity: 'Severity override',
  defaultSeverity: 'Alert Type default',
  conditions: 'Conditions',
  conditionOperator: 'Condition operator',
  allConditions: 'All conditions',
  anyConditions: 'Any condition',
  addCondition: 'Add condition',
  removeCondition: 'Remove condition',
  predicate: 'Condition kind',
  occupancy_count: 'Occupancy count',
  queue_depth: 'Queue depth',
  line_crossing_count: 'Line crossing count',
  presence_count: 'Presence count',
  individual_dwell: 'Individual dwell',
  detection_confidence: 'Detection confidence',
  lpr_policy_outcome: 'LPR policy outcome',
  comparison: 'Comparison',
  value: 'Threshold',
  minimumSubjects: 'Minimum subjects',
  minimumDwellSeconds: 'Minimum dwell seconds',
  minimumTrackConfidence: 'Minimum track confidence',
  minimumConfidence: 'Minimum confidence',
  predicateDirection: 'Crossing direction',
  rollingIntervalSeconds: 'Rolling interval seconds',
  outcome: 'Policy outcome',
  schedule: 'Incident schedule',
  alwaysActive: 'Always active',
  windows: 'Scheduled windows',
  timezone: 'Timezone',
  addWindow: 'Add schedule window',
  removeWindow: 'Remove schedule window',
  startTime: 'Start time',
  endTime: 'End time',
  episodePolicy: 'Episode policy',
  clearDurationSeconds: 'Clear duration seconds',
  cooldownSeconds: 'Cooldown seconds',
  evidenceLossGraceSeconds: 'Evidence loss grace seconds',
  measurement: 'Measurement binding',
  measurementKind: 'Measurement kind',
  objectClass: 'Object class',
  bindingEnabled: 'Binding enabled',
  currentAnalyticsEnabled: 'Current analytics',
  historyAnalyticsEnabled: 'History analytics',
  siteOccupancyContribution: 'Site occupancy contribution',
  freshnessThresholdSeconds: 'Freshness threshold seconds',
  requiredCapabilities: 'Required capabilities (comma separated)',
  validationError: 'Draft validation',
  measuredFloor: 'Measured floor',
  measuredZone: 'Measured zone',
  noTarget: 'No explicit target',
  addBinding: 'Add measurement binding',
  removeBinding: 'Remove measurement binding',
  alertTypesLoading: 'Loading Alert Types…',
  alertTypesLoadFailed: 'Alert Types could not be loaded.',
  alertTypesRetry: 'Retry',
  alertTypesEmpty: 'No enabled Alert Types are available.',
  alertTypesSettings: 'Open Settings',
  alertTypeInvalid: 'The saved Alert Type is missing or disabled.',
  mappingSummary: 'Mapping summary',
  channels: 'Channels',
  noChannels: 'No notification channels',
  geometryEnabled: 'Measurement enabled',
  geometrySiteEntry: 'Site exterior entry',
  geometryFloorEntry: 'Floor entry',
  geometryStoreEntry: 'Store entry',
  geometryPassage: 'Passage',
  geometryDirection: 'Direction',
  geometryCountingBehavior: 'Counting mode',
  geometryCountingSchedule: 'Counting / alert schedule',
  geometryScheduleMode: 'Counting schedule mode',
  geometryScheduleStart: 'Counting schedule start time',
  geometryScheduleEnd: 'Counting schedule end time',
  geometryScheduleDays: 'Counting schedule days',
  activationReady: 'Reviewed queue and occupancy rules can be published.',
  activationReviewRequired: 'Approve enabled rules and use supported conditions before publishing.',
  alwaysCount: 'Always (count all crossings)',
  timedWindow: 'Timed window',
};

type Rule = DrawingRuleSetDraft['rules'][number];
type Binding = DrawingRuleSetDraft['bindings'][number];
type Action = 'addRule' | 'duplicateRule' | 'deleteRule' | 'duplicateShape' | 'deleteShape';
type Props = {
  runtimeAvailable: boolean;
  publicationAvailable: boolean;
  value: DrawingRuleSetDraft;
  geometries: CalibrationRoi[];
  selectedGeometryId: string | null;
  selectedRuleId: string | null;
  alertTypes: AlertTypeDefinition[];
  taxonomyReady: boolean;
  taxonomyLoading: boolean;
  onRetryTaxonomy: () => void;
  settingsHref: string;
  onChange: (value: DrawingRuleSetDraft) => void;
  onSelect: (ruleId: string) => void;
  onAction: (action: Action, kind?: MeasurementKind) => void;
  onGeometryName: (value: string) => void;
  floors: Array<{ id: string; name: string }>;
  zones: Array<{ id: string; floorId?: string; name: string }>;
  onGeometryTarget: (target: CalibrationRoi['measurementTarget']) => void;
  onGeometryPatch: (patch: Partial<CalibrationRoi>) => void;
};

function initialPredicate(kind: DrawingRulePredicate['predicate']): DrawingRulePredicate {
  if (kind === 'individual_dwell')
    return {
      predicate: kind,
      minimumSubjects: 1,
      minimumDwellSeconds: 30,
      minimumTrackConfidence: 0.7,
    };
  if (kind === 'detection_confidence') return { predicate: kind, minimumConfidence: 0.7 };
  if (kind === 'lpr_policy_outcome') return { predicate: kind, outcome: 'denied' };
  if (kind === 'line_crossing_count')
    return {
      predicate: kind,
      comparison: 'gte',
      value: 1,
      direction: 'either',
      rollingIntervalSeconds: 60,
    };
  return { predicate: kind, comparison: 'gte', value: 1 };
}
const kindsByMeasurement: Record<MeasurementKind, DrawingRulePredicate['predicate']> = {
  occupancy: 'occupancy_count',
  queue_depth: 'queue_depth',
  line_crossing: 'line_crossing_count',
  dwell: 'individual_dwell',
  restricted_presence: 'presence_count',
  lpr_recognition: 'lpr_policy_outcome',
};
const minutesToTime = (value: number) =>
  `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
const timeToMinutes = (value: string) => {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
};

export default function DrawingRuleSetEditor(props: Props) {
  const locale = useLocale();
  const messages = useMessages() as { drawingTool?: { canvas?: Record<string, string> } };
  const labels = { ...RULE_SET_LABELS, ...messages.drawingTool?.canvas };
  const rule = props.value.rules.find((item) => item.ruleId === props.selectedRuleId);
  const geometry = props.geometries.find(
    (item) => item.id === (rule?.geometryId ?? props.selectedGeometryId),
  );
  const bindings = rule
    ? props.value.bindings.filter((item) =>
        rule.measurementBindingIds.includes(item.measurementBindingId),
      )
    : [];
  const mappedType = props.alertTypes.find((item) => item.key === rule?.alertTypeKey);
  const alertTypeLabel = (key: string) => resolveAlertDisplayLabel({
    key,
    configuredLabel: props.alertTypes.find((item) => item.key === key)?.label,
    locale,
  });
  let validationMessages: string[] = [];
  try {
    validateDrawingRuleSet(props.value, props.geometries);
  } catch (error) {
    const issues = (error as { issues?: Parameters<typeof drawingValidationMessage>[0][] }).issues;
    validationMessages = issues?.map((issue) => drawingValidationMessage(issue, labels, locale)) ?? [
      locale.startsWith('ar') ? 'راجع القواعد والأشكال وأعد المحاولة.' : 'Review the rules and shapes, then try again.',
    ];
  }
  const updateRule = (patch: Partial<Rule>) => {
    if (!rule) return;
    props.onChange({
      ...props.value,
      rules: props.value.rules.map((item) =>
        item.ruleId === rule.ruleId ? { ...item, ...patch } : item,
      ),
    });
  };
  const updateBinding = (binding: Binding, patch: Partial<Binding>) =>
    props.onChange({
      ...props.value,
      bindings: props.value.bindings.map((item) =>
        item.measurementBindingId === binding.measurementBindingId ? { ...item, ...patch } : item,
      ),
    });
  const field = (label: string, control: React.ReactNode) => (
    <label className="grid gap-1 text-xs">
      <span className="text-slate-400">{label}</span>
      {control}
    </label>
  );
  const input = (
    label: string,
    value: string | number,
    change: (value: string) => void,
    type = 'text',
  ) =>
    field(
      label,
      <input
        aria-label={label}
        className="min-w-0 rounded border border-slate-700 bg-slate-950 p-2"
        type={type}
        value={value}
        onChange={(event) => change(event.target.value)}
      />,
    );
  const select = (
    label: string,
    value: string,
    options: Array<[string, string]>,
    change: (value: string) => void,
    disabled = false,
  ) =>
    field(
      label,
      <select
        aria-label={label}
        className="min-w-0 rounded border border-slate-700 bg-slate-950 p-2"
        value={value}
        disabled={disabled}
        onChange={(event) => change(event.target.value)}
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>,
    );
  const checkbox = (label: string, value: boolean, change: (value: boolean) => void) => (
    <label className="flex items-center gap-2 text-xs">
      <input
        type="checkbox"
        aria-label={label}
        checked={value}
        onChange={(event) => change(event.target.checked)}
      />
      {label}
    </label>
  );
  const setPredicate = (index: number, predicate: DrawingRulePredicate) =>
    rule &&
    updateRule({
      condition: {
        ...rule.condition,
        predicates: rule.condition.predicates.map((item, at) => (at === index ? predicate : item)),
      },
    });
  const allowedPredicates = [
    ...new Set([
      ...bindings.map((binding) => kindsByMeasurement[binding.measurementKind]),
      'detection_confidence' as const,
    ]),
  ];
  return (
    <section
      data-testid="drawing-rule-set-editor"
      className="space-y-4 rounded-lg border border-slate-700 bg-slate-950/40 p-4"
    >
      <h2 className="text-sm font-semibold">{labels.ruleSetTitle}</h2>
      <p role="status" className="text-xs text-amber-300">
        {props.publicationAvailable
          ? labels.activationReady
          : props.runtimeAvailable
            ? labels.activationReviewRequired
            : labels.activationUnsupported}
      </p>
      {validationMessages.length ? (
        <div role="alert" className="text-xs text-red-300">
          {labels.validationError}
          <ul>
            {validationMessages.map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {select(
        labels.ruleList,
        rule?.ruleId ?? '',
        [
          ['', '—'],
          ...props.value.rules.map((item): [string, string] => [
            item.ruleId,
            item.name,
          ]),
        ],
        props.onSelect,
      )}
      {geometry ? (
        <>
          {input(labels.shapeName, geometry.name ?? '', props.onGeometryName)}
          <fieldset data-testid="measurement-classification" className="space-y-2">
            {checkbox(labels.geometryEnabled, geometry.enabled !== false, (enabled) =>
              props.onGeometryPatch({ enabled }),
            )}
            {geometry.type === 'line' ? (
              <>
                {checkbox(labels.geometrySiteEntry, geometry.isMallEntry ?? false, (isMallEntry) =>
                  props.onGeometryPatch({ isMallEntry }),
                )}
                {checkbox(
                  labels.geometryFloorEntry,
                  geometry.isFloorEntry ?? false,
                  (isFloorEntry) => props.onGeometryPatch({ isFloorEntry }),
                )}
                {checkbox(
                  labels.geometryStoreEntry,
                  geometry.isStallEntry ?? false,
                  (isStallEntry) => props.onGeometryPatch({ isStallEntry }),
                )}
                {checkbox(labels.geometryPassage, geometry.isPassage ?? false, (isPassage) =>
                  props.onGeometryPatch({ isPassage }),
                )}
                {select(
                  labels.geometryDirection,
                  geometry.enterFrom ?? 'unknown',
                  [
                    ['unknown', '—'],
                    ['bottom', 'Bottom → Top'],
                    ['top', 'Top → Bottom'],
                    ['left', 'Left → Right'],
                    ['right', 'Right → Left'],
                  ],
                  (enterFrom) =>
                    props.onGeometryPatch({ enterFrom: enterFrom as CalibrationRoi['enterFrom'] }),
                )}
                {select(
                  labels.geometryCountingBehavior,
                  geometry.countBehavior ?? 'count_in',
                  ['count_in', 'count_out', 'count_net', 'count_latest', 'none'].map((key) => [
                    key,
                    key,
                  ]),
                  (countBehavior) =>
                    props.onGeometryPatch({
                      countBehavior: countBehavior as CalibrationRoi['countBehavior'],
                    }),
                )}
                {geometry.lineSchedule ? (
                  <fieldset className="space-y-2">
                    <legend>{labels.geometryCountingSchedule}</legend>
                    {select(
                      labels.geometryScheduleMode,
                      geometry.lineSchedule.mode,
                      [
                        ['always_active', labels.alwaysCount],
                        ['windows', labels.timedWindow],
                      ],
                      (mode) =>
                        props.onGeometryPatch({
                          lineSchedule:
                            mode === 'always_active'
                              ? { mode: 'always_active', timezone: geometry.lineSchedule!.timezone }
                              : {
                                  mode: 'windows',
                                  timezone: geometry.lineSchedule!.timezone,
                                  windows: [
                                    {
                                      daysOfWeek: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
                                      startLocal: '09:00',
                                      endLocal: '21:00',
                                    },
                                  ],
                                },
                        }),
                    )}
                    {geometry.lineSchedule.mode === 'windows'
                      ? geometry.lineSchedule.windows.map((window, index) => {
                          const patchWindow = (patch: Partial<typeof window>) => {
                            const schedule = geometry.lineSchedule;
                            if (schedule?.mode === 'windows')
                              props.onGeometryPatch({
                                lineSchedule: {
                                  ...schedule,
                                  windows: schedule.windows.map((item, at) =>
                                    at === index ? { ...item, ...patch } : item,
                                  ),
                                },
                              });
                          };
                          return (
                            <div key={index} className="space-y-2">
                              {input(
                                labels.geometryScheduleStart,
                                window.startLocal,
                                (startLocal) => patchWindow({ startLocal }),
                                'time',
                              )}
                              {input(
                                labels.geometryScheduleEnd,
                                window.endLocal,
                                (endLocal) => patchWindow({ endLocal }),
                                'time',
                              )}
                              <WeekdaySelector
                                label={labels.geometryScheduleDays}
                                selectedDays={weekdayKeysToNumbers(window.daysOfWeek)}
                                onChange={(days) =>
                                  patchWindow({ daysOfWeek: weekdayNumbersToKeys(days) })
                                }
                              />
                            </div>
                          );
                        })
                      : null}
                  </fieldset>
                ) : null}
              </>
            ) : null}
          </fieldset>
          {select(
            labels.measuredFloor,
            geometry.measurementTarget?.floorId ?? '',
            [
              ['', labels.noTarget],
              ...props.floors.map((floor): [string, string] => [floor.id, floor.name]),
            ],
            (floorId) => props.onGeometryTarget(floorId ? { floorId } : undefined),
          )}
          {geometry.measurementTarget
            ? select(
                labels.measuredZone,
                geometry.measurementTarget.zoneId ?? '',
                [
                  ['', labels.noTarget],
                  ...props.zones
                    .filter((zone) => zone.floorId === geometry.measurementTarget?.floorId)
                    .map((zone): [string, string] => [zone.id, zone.name]),
                ],
                (zoneId) =>
                  props.onGeometryTarget({
                    floorId: geometry.measurementTarget!.floorId,
                    ...(zoneId ? { zoneId } : {}),
                  }),
              )
            : null}
          <p className="text-xs text-slate-400">{labels.sharedShapeNotice}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => props.onAction('addRule')}>
              {labels.addRule}
            </Button>
            {geometry.intent === 'queue_zone' || geometry.intent === 'restricted_zone' ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  props.onAction(
                    'addRule',
                    geometry.intent === 'queue_zone' ? 'occupancy' : 'dwell',
                  )
                }
              >
                {labels.addRule} ·{' '}
                {geometry.intent === 'queue_zone'
                  ? labels.occupancy_count
                  : labels.individual_dwell}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => props.onAction('duplicateShape')}>
              {labels.duplicateShape}
            </Button>
            <Button size="sm" variant="destructive" onClick={() => props.onAction('deleteShape')}>
              {labels.deleteShape}
            </Button>
          </div>
        </>
      ) : (
        <p className="text-xs">{labels.selectShapeForRule}</p>
      )}
      {rule ? (
        <>
          {input(labels.ruleName, rule.name, (name) => updateRule({ name }))}
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => props.onAction('duplicateRule')}>
              {labels.duplicateRule}
            </Button>
            <Button size="sm" variant="destructive" onClick={() => props.onAction('deleteRule')}>
              {labels.deleteRule}
            </Button>
          </div>
          {checkbox(labels.enabled, rule.enabled, (enabled) => updateRule({ enabled }))}
          {select(
            labels.review,
            rule.reviewStatus,
            [
              ['review_required', labels.reviewRequired],
              ['approved', labels.approved],
            ],
            (reviewStatus) => updateRule({ reviewStatus: reviewStatus as Rule['reviewStatus'] }),
          )}
          {select(
            labels.alertType,
            rule.alertTypeKey ?? '',
            [
              ['', labels.noAlert],
              ...props.alertTypes
                .filter((item) => props.taxonomyReady && item.enabled)
                .map((item): [string, string] => [item.key, alertTypeLabel(item.key)]),
              ...(rule.alertTypeKey &&
              (!props.taxonomyReady || !props.alertTypes.some((item) => item.key === rule.alertTypeKey && item.enabled))
                ? [
                    [rule.alertTypeKey, `${alertTypeLabel(rule.alertTypeKey)}${props.taxonomyReady ? ` (${labels.validationError})` : ''}`] as [
                      string,
                      string,
                    ],
                  ]
                : []),
            ],
            (key) => {
              if (props.taxonomyReady || !key || key === rule.alertTypeKey) updateRule({ alertTypeKey: key || undefined });
            },
          )}
          {props.taxonomyLoading ? (
            <p role="status" className="text-xs">
              {labels.alertTypesLoading}
            </p>
          ) : !props.taxonomyReady ? (
            <div role="alert" className="space-y-2 text-xs">
              <p>{labels.alertTypesLoadFailed}</p>
              <Button size="sm" variant="outline" onClick={props.onRetryTaxonomy}>
                {labels.alertTypesRetry}
              </Button>
            </div>
          ) : !props.alertTypes.some((item) => item.enabled) ? (
            <p className="text-xs">
              {labels.alertTypesEmpty}{' '}
              <a className="underline" href={props.settingsHref}>
                {labels.alertTypesSettings}
              </a>
            </p>
          ) : null}
          {rule.alertTypeKey && props.taxonomyReady && !mappedType?.enabled ? (
            <p role="alert" className="text-xs text-red-300">
              {labels.alertTypeInvalid} ({alertTypeLabel(rule.alertTypeKey)})
            </p>
          ) : null}
          {mappedType ? (
            <p data-testid="drawing-mapping-summary" className="text-xs text-slate-400">
              {labels.mappingSummary}: {operatorTerm(mappedType.category, locale)} · {operatorTerm(mappedType.defaultSeverity, locale)} ·{' '}
              {labels.channels}:{' '}
              {[
                mappedType.notifications?.whatsapp?.length ? 'WhatsApp' : '',
                mappedType.notifications?.email?.length ? 'Email' : '',
              ]
                .filter(Boolean)
                .join(', ') || labels.noChannels}
            </p>
          ) : null}
          {select(
            labels.severity,
            rule.severityOverride ?? '',
            [
              ['', labels.defaultSeverity],
              ...['low', 'medium', 'high', 'critical'].map((key): [string, string] => [key, operatorTerm(key, locale)]),
            ],
            (severity) =>
              updateRule({ severityOverride: (severity as Rule['severityOverride']) || undefined }),
          )}
          <fieldset className="space-y-3">
            <legend className="text-sm">{labels.conditions}</legend>
            {select(
              labels.conditionOperator,
              rule.condition.operator,
              [
                ['all', labels.allConditions],
                ['any', labels.anyConditions],
              ],
              (operator) =>
                updateRule({
                  condition: { ...rule.condition, operator: operator as 'all' | 'any' },
                }),
            )}
            {rule.condition.predicates.map((predicate, index) => (
              <div
                key={index}
                className="space-y-2 rounded border border-slate-700 p-2"
                data-testid="drawing-condition"
              >
                {select(
                  labels.predicate,
                  predicate.predicate,
                  allowedPredicates.map((key) => [key, labels[key]]),
                  (kind) =>
                    setPredicate(
                      index,
                      initialPredicate(kind as DrawingRulePredicate['predicate']),
                    ),
                )}
                {'comparison' in predicate
                  ? select(
                      labels.comparison,
                      predicate.comparison,
                      ['gte', 'gt', 'lte', 'lt', 'eq'].map((key) => [key, drawingOptionLabel(key, labels)]),
                      (comparison) =>
                        setPredicate(index, {
                          ...predicate,
                          comparison: comparison as typeof predicate.comparison,
                        }),
                    )
                  : null}
                {Object.entries(predicate)
                  .filter(([key, value]) => typeof value === 'number')
                  .map(([key, value]) => (
                    <div key={key}>
                      {input(
                        labels[key as keyof typeof RULE_SET_LABELS] ?? labels.numericSetting,
                        value as number,
                        (text) =>
                          setPredicate(index, {
                            ...predicate,
                            [key]: Number(text),
                          } as DrawingRulePredicate),
                        'number',
                      )}
                    </div>
                  ))}
                {'direction' in predicate
                  ? select(
                      labels.predicateDirection,
                      predicate.direction,
                      ['in', 'out', 'either'].map((key) => [key, drawingOptionLabel(key, labels)]),
                      (direction) =>
                        setPredicate(index, {
                          ...predicate,
                          direction: direction as typeof predicate.direction,
                        }),
                    )
                  : null}
                {'outcome' in predicate
                  ? select(
                      labels.outcome,
                      predicate.outcome,
                      ['allowed', 'denied', 'unknown'].map((key) => [key, drawingOptionLabel(key, labels)]),
                      (outcome) =>
                        setPredicate(index, {
                          ...predicate,
                          outcome: outcome as typeof predicate.outcome,
                        }),
                    )
                  : null}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rule.condition.predicates.length <= 1}
                  onClick={() =>
                    updateRule({
                      condition: {
                        ...rule.condition,
                        predicates: rule.condition.predicates.filter((_, at) => at !== index),
                      },
                    })
                  }
                >
                  {labels.removeCondition}
                </Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              disabled={rule.condition.predicates.length >= 16}
              onClick={() =>
                updateRule({
                  condition: {
                    ...rule.condition,
                    predicates: [
                      ...rule.condition.predicates,
                      initialPredicate(allowedPredicates[0]),
                    ],
                  },
                })
              }
            >
              {labels.addCondition}
            </Button>
          </fieldset>
          <fieldset className="space-y-3">
            <legend className="text-sm">{labels.schedule}</legend>
            {select(
              labels.schedule,
              rule.schedule.mode,
              [
                ['always_active', labels.alwaysActive],
                ['windows', labels.windows],
              ],
              (mode) =>
                updateRule({
                  schedule: { ...rule.schedule, mode: mode as Rule['schedule']['mode'] },
                }),
            )}
            {input(labels.timezone, rule.schedule.timezone, (timezone) =>
              updateRule({ schedule: { ...rule.schedule, timezone } }),
            )}
            {rule.schedule.mode === 'windows' ? (
              <>
                {rule.schedule.windows.map((window, index) => {
                  const updateWindow = (patch: Partial<typeof window>) =>
                    updateRule({
                      schedule: {
                        ...rule.schedule,
                        windows: rule.schedule.windows.map((item, at) =>
                          at === index ? { ...item, ...patch } : item,
                        ),
                      },
                    });
                  return (
                    <div key={index} className="space-y-2 rounded border border-slate-700 p-2">
                      <WeekdaySelector
                        label={labels.schedule}
                        selectedDays={weekdayKeysToNumbers(window.days)}
                        onChange={(days) => updateWindow({ days: weekdayNumbersToKeys(days) })}
                      />
                      {input(
                        labels.startTime,
                        minutesToTime(window.startMinuteOfDay),
                        (text) => updateWindow({ startMinuteOfDay: timeToMinutes(text) }),
                        'time',
                      )}
                      {input(
                        labels.endTime,
                        minutesToTime(window.endMinuteOfDay),
                        (text) => updateWindow({ endMinuteOfDay: timeToMinutes(text) }),
                        'time',
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          updateRule({
                            schedule: {
                              ...rule.schedule,
                              windows: rule.schedule.windows.filter((_, at) => at !== index),
                            },
                          })
                        }
                      >
                        {labels.removeWindow}
                      </Button>
                    </div>
                  );
                })}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={rule.schedule.windows.length >= 32}
                  onClick={() =>
                    updateRule({
                      schedule: {
                        ...rule.schedule,
                        windows: [
                          ...rule.schedule.windows,
                          {
                            days: ['mon', 'tue', 'wed', 'thu', 'fri'],
                            startMinuteOfDay: 540,
                            endMinuteOfDay: 1260,
                          },
                        ],
                      },
                    })
                  }
                >
                  {labels.addWindow}
                </Button>
              </>
            ) : null}
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm">{labels.episodePolicy}</legend>
            {Object.entries(rule.episodePolicy).map(([key, value]) => (
              <div key={key}>
                {input(
                  labels[key as keyof typeof RULE_SET_LABELS],
                  value,
                  (text) =>
                    updateRule({ episodePolicy: { ...rule.episodePolicy, [key]: Number(text) } }),
                  'number',
                )}
              </div>
            ))}
          </fieldset>
          {bindings[0]
            ? select(
                labels.addBinding,
                '',
                [
                  ['', '—'],
                  ...DRAWING_INTENT_MEASUREMENT_KINDS[bindings[0].intent].map(
                    (kind): [string, string] => [kind, drawingOptionLabel(kind, labels)],
                  ),
                ],
                (kind) => {
                  if (!kind || rule.measurementBindingIds.length >= 16) return;
                  const binding = {
                    ...structuredClone(bindings[0]),
                    measurementBindingId: `mb_${crypto.randomUUID()}`,
                    measurementKind: kind as MeasurementKind,
                    currentAnalyticsEnabled: false,
                    historyAnalyticsEnabled: false,
                    siteOccupancyContribution: false,
                  };
                  delete binding.baseRevisionId;
                  props.onChange({
                    ...props.value,
                    bindings: [...props.value.bindings, binding],
                    rules: props.value.rules.map((item) =>
                      item.ruleId === rule.ruleId
                        ? {
                            ...item,
                            measurementBindingIds: [
                              ...item.measurementBindingIds,
                              binding.measurementBindingId,
                            ],
                          }
                        : item,
                    ),
                  });
                },
                rule.measurementBindingIds.length >= 16,
              )
            : null}
          {bindings.map((binding) => (
            <fieldset
              key={binding.measurementBindingId}
              className="space-y-2 rounded border border-slate-700 p-3"
            >
              <legend className="text-sm">{labels.measurement}</legend>
              {select(
                labels.measurementKind,
                binding.measurementKind,
                DRAWING_INTENT_MEASUREMENT_KINDS[binding.intent].map((key) => [key, drawingOptionLabel(key, labels)]),
                (measurementKind) =>
                  updateBinding(binding, { measurementKind: measurementKind as MeasurementKind }),
              )}
              {select(
                labels.objectClass,
                binding.objectClass,
                ['person', 'vehicle', 'bag', 'any'].map((key) => [key, drawingOptionLabel(key, labels)]),
                (objectClass) =>
                  updateBinding(binding, { objectClass: objectClass as Binding['objectClass'] }),
              )}
              {checkbox(labels.bindingEnabled, binding.enabled, (enabled) =>
                updateBinding(binding, { enabled }),
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={rule.measurementBindingIds.length <= 1}
                onClick={() => {
                  const rules = props.value.rules.map((item) =>
                    item.ruleId === rule.ruleId
                      ? {
                          ...item,
                          measurementBindingIds: item.measurementBindingIds.filter(
                            (id) => id !== binding.measurementBindingId,
                          ),
                        }
                      : item,
                  );
                  const used = rules.some((item) =>
                    item.measurementBindingIds.includes(binding.measurementBindingId),
                  );
                  props.onChange({
                    ...props.value,
                    rules,
                    bindings: used
                      ? props.value.bindings
                      : props.value.bindings.filter(
                          (item) => item.measurementBindingId !== binding.measurementBindingId,
                        ),
                  });
                }}
              >
                {labels.removeBinding}
              </Button>
              {(
                [
                  'currentAnalyticsEnabled',
                  'historyAnalyticsEnabled',
                  'siteOccupancyContribution',
                ] as const
              ).map((key) => (
                <div key={key}>
                  {checkbox(labels[key], binding[key], (checked) =>
                    updateBinding(binding, { [key]: checked }),
                  )}
                </div>
              ))}
              {input(
                labels.freshnessThresholdSeconds,
                binding.freshnessThresholdSeconds,
                (text) => updateBinding(binding, { freshnessThresholdSeconds: Number(text) }),
                'number',
              )}
              {input(labels.requiredCapabilities, binding.requiredCapabilities.join(', '), (text) =>
                updateBinding(binding, {
                  requiredCapabilities: text
                    .split(',')
                    .map((value) => value.trim())
                    .filter(Boolean),
                }),
              )}
            </fieldset>
          ))}
        </>
      ) : null}
    </section>
  );
}
