import { z } from 'zod';

const count = z.number().int().nonnegative();
const breakdown = z.array(
  z.object({
    id: z.string(),
    name: z
      .string()
      .nullish()
      .transform((value) => value ?? undefined),
    count,
  }),
);
const buckets = z.array(
  z.object({ from: z.number(), to: z.number(), incidentCount: count, detectionCount: count }),
);
const reportWindow = z.object({
  tenantId: z.string().min(1),
  siteId: z.string().min(1),
  cameraIds: z.array(z.string().min(1)),
  from: z.number().finite(),
  to: z.number().finite(),
  timezone: z.string().min(1).optional(),
});
const timezoneFormatters = new Map<string, Intl.DateTimeFormat>();
const localDateBoundaries = new Map<string, number>();
const incidentJournalEvent = z.object({
  tenantId: z.string().min(1),
  revision: z.number().int().positive(),
  sourceEventId: z.string().min(1),
  sourceKind: z.literal('manual').optional(),
  incidentId: z.string().min(1),
  occurredAt: z.number().finite(),
  cameraId: z.string().min(1),
  siteId: z.string().optional(),
  floorId: z.string().optional(),
  floorName: z.string().optional(),
  zoneId: z.string().optional(),
  zoneName: z.string().optional(),
  type: z.string().min(1),
  category: z.string().optional(),
  severity: z.string().min(1),
  testReplay: z.boolean().optional(),
}).refine(value => (value.sourceKind === 'manual') === (value.type === 'manual_incident'), 'Manual source type mismatch');
const detectionFacts = z.object({
  sourceEventId: z.string().min(1),
  sourceKind: z.literal('manual').optional(),
  incidentId: z.string().min(1),
  occurredAt: z.number().finite(),
  cameraId: z.string().min(1),
  siteId: z.string().optional(),
  floorId: z.string().optional(),
  floorName: z.string().optional(),
  zoneId: z.string().optional(),
  zoneName: z.string().optional(),
  type: z.string().min(1),
  category: z.string().optional(),
  severity: z.string().min(1),
  testReplay: z.boolean().optional(),
}).refine(value => (value.sourceKind === 'manual') === (value.type === 'manual_incident'), 'Manual source type mismatch');
const incidentChange = z
  .object({
    tenantId: z.string().min(1),
    eventId: z.string().min(1),
    revision: z.number().int().positive(),
    sourceEventId: z.string().min(1),
    operation: z.enum(['create', 'correct', 'reassign', 'delete']),
    queueOperation: z.enum(['detection', 'incident_status', 'no_queue_change']).optional(),
    queueBefore: z.unknown().nullable().optional(), queueAfter: z.unknown().nullable().optional(),
    before: detectionFacts.nullable(),
    after: detectionFacts.nullable(),
  })
  .superRefine((event, context) => {
    const manual = event.before?.sourceKind === 'manual' || event.after?.sourceKind === 'manual';
    if (manual && (event.operation === 'reassign' || event.queueOperation !== 'no_queue_change' || event.queueBefore !== null || event.queueAfter !== null ||
        [event.before, event.after].some(fact => fact && (fact.sourceKind !== 'manual' || fact.type !== 'manual_incident'))))
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'manual source requires explicit no-queue change' });
    if (!manual && event.queueOperation === 'no_queue_change') context.addIssue({ code: z.ZodIssueCode.custom, message: 'no-queue change requires manual source' });
    if (event.before && event.before.sourceEventId !== event.sourceEventId) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'before sourceEventId mismatch' });
    }
    if (event.after && event.after.sourceEventId !== event.sourceEventId) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: 'after sourceEventId mismatch' });
    }
    if (
      (event.operation === 'create' && (event.before !== null || event.after === null)) ||
      ((event.operation === 'correct' || event.operation === 'reassign') &&
        (event.before === null || event.after === null)) ||
      (event.operation === 'delete' && (event.before === null || event.after !== null))
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'operation facts are inconsistent',
      });
    }
  });
export const ReportIncidentJournalPageSchema = z.object({
  sourceContractVersion: z.string().min(1).optional(),
  events: z.array(incidentJournalEvent),
  afterRevision: z.number().int().nonnegative(),
  nextCursor: z.number().int().nonnegative(),
  highWatermark: z.number().int().nonnegative(),
  retainedFromRevision: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  resetRequired: z.boolean(),
  baselineComplete: z.boolean().optional(),
});
export const ReportIncidentChangePageSchema = z.object({
  sourceContractVersion: z.string().min(1).optional(),
  events: z.array(incidentChange),
  afterRevision: z.number().int().nonnegative(),
  nextCursor: z.number().int().nonnegative(),
  highWatermark: z.number().int().nonnegative(),
  retainedFromRevision: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  resetRequired: z.boolean(),
});
export const AlertsIncidentSnapshotSchema = z.object({
  sourceContractVersion: z.string().min(1).optional(),
  tenantId: z.string().min(1),
  throughRevision: z.number().int().nonnegative(),
  capturedAt: z.string().datetime(),
  detections: z.array(detectionFacts),
  totalAlerts: z.number().int().nonnegative(),
  baselineComplete: z.boolean(),
  overflow: z.boolean(),
  resetRequired: z.boolean(),
  historyCoverage: z.object({
    checkpointId: z.string().uuid(), verifiedFrom: z.string().datetime(), retentionFloor: z.string().datetime(),
    completeThrough: z.string().datetime(), throughRevision: z.number().int().nonnegative().safe(), valid: z.boolean(),
    sourceContractVersion: z.literal('alerts.incidents.changes.page.v2'),
  }).strict().optional(),
});
export const AlertsIncidentSnapshotPageSchema = AlertsIncidentSnapshotSchema.extend({
  detections: z.array(detectionFacts).max(250),
  linkedAlerts: z.number().int().nonnegative(),
  nextCursor: z.string().regex(/^[a-f0-9]{24}$/).nullable(),
  hasMore: z.boolean(),
});
const journalCursor = z.object({
  fromRevision: z.number().int().nonnegative(),
  throughRevision: z.number().int().nonnegative(),
  baselineComplete: z.boolean(),
});

// New owner fields are optional during rollout; missing breakdowns remain absent, never inferred
// from the truncated items array or from the legacy detection mirror.
export const ReportIncidentFactsSchema = z.object({
  tenantId: z.string(),
  // Preserve the owner's calculation time in the frozen run; it is not an event watermark.
  generatedAt: z.string().datetime().optional(),
  from: z.number(),
  to: z.number(),
  metric: z.literal('grouped_incidents'),
  timeBasis: z.literal('detection_event_time'),
  completeness: z.enum(['complete', 'partial']),
  total: count,
  detectionTotal: count,
  byFloor: breakdown,
  byZone: breakdown,
  byCategory: z.array(z.object({ category: z.string(), count })).optional(),
  byType: z.array(z.object({ type: z.string(), count, testReplay: z.boolean().optional() })).optional(),
  hourly: buckets.optional(),
  daily: buckets.optional(),
  timezone: z.string().min(1).optional(),
  journalCursor,
});

// Reports freezes both derived facts and the Alerts cursor used to read them into reportRuns.
export const ReportIncidentSnapshotSchema = z.object({
  schemaVersion: z.enum(['reports.incident-summary.v1', 'reports.incident-summary.v2']),
  source: z.enum(['alerts.incidents.journal.page.v1', 'alerts.incidents.changes.page.v2']),
  scope: reportWindow,
  metric: z.literal('grouped_incidents'),
  timeBasis: z.literal('detection_event_time'),
  timezone: z.string().min(1),
  dimensions: z.array(z.string()).max(0),
  buckets: z.object({
    hourly: z.enum(['available', 'unavailable']),
    daily: z.enum(['available', 'unavailable']),
  }),
  capturedAt: z.string().datetime().optional(),
  journalCursor: journalCursor,
  completeness: z.enum(['complete', 'partial']),
  sourceContractVersion: z.string().min(1).optional(),
  freshness: z
    .object({
      status: z.enum(['current', 'recomputed', 'partial']),
      checkedAt: z.string().datetime(),
      ownerRevision: z.number().int().nonnegative(),
      recoveryReason: z.literal('bucket_projection_mismatch').optional(),
    })
    .optional(),
  missingData: z.array(z.enum(['alerts_baseline_incomplete', 'alerts_projection_not_caught_up'])).optional(),
  identityEvidence: z.object({
    revisionBasis:z.string().min(1),ownerRevision:z.number().int().nonnegative(),
    completeness:z.enum(['complete','partial']),overflow:z.boolean(),
    sourceEventIds:z.array(z.string().min(1)).max(50_000),incidentIds:z.array(z.string().min(1)).max(50_000),
  }).strict().optional(),
});

export type ReportIncidentFacts = z.infer<typeof ReportIncidentFactsSchema>;
export type ReportIncidentSnapshot = z.infer<typeof ReportIncidentSnapshotSchema>;
export type ReportIncidentFactsWithSnapshot = ReportIncidentFacts & {
  reportSnapshot: ReportIncidentSnapshot;
  sourceAudit?:import('./report-source-reconciliation').ReportIncidentSourceAudit;
};
export type ReportIncidentJournalEvent = z.infer<typeof incidentJournalEvent>;
export type ReportIncidentChange = z.infer<typeof incidentChange>;
export type ReportIncidentMetricEvent = z.infer<typeof detectionFacts> & {
  tenantId: string;
};
export function reportIncidentIdentityEvidence(events:Array<ReportIncidentJournalEvent|ReportIncidentMetricEvent>,scope:z.infer<typeof reportWindow>,revisionBasis:string,cursor:z.infer<typeof journalCursor>):NonNullable<ReportIncidentSnapshot['identityEvidence']>{
  const selected=events.filter(event=>event.sourceKind!=='manual'&&event.tenantId===scope.tenantId&&event.occurredAt>=scope.from&&event.occurredAt<scope.to&&(scope.siteId==='all'||event.siteId===scope.siteId||scope.cameraIds.includes(event.cameraId)));
  const sourceEventIds=[...new Set(selected.map(event=>event.sourceEventId))].sort(),incidentIds=[...new Set(selected.map(event=>event.incidentId))].sort();
  const overflow=sourceEventIds.length>50_000||incidentIds.length>50_000;
  return {revisionBasis,ownerRevision:cursor.throughRevision,completeness:cursor.baselineComplete?'complete':'partial',overflow,sourceEventIds:overflow?[]:sourceEventIds,incidentIds:overflow?[]:incidentIds};
}

function breakdownByIncident(
  events: Array<ReportIncidentJournalEvent | ReportIncidentMetricEvent>,
  keyFor: (event: ReportIncidentJournalEvent | ReportIncidentMetricEvent) => string | undefined,
  nameFor: (
    event: ReportIncidentJournalEvent | ReportIncidentMetricEvent,
    key: string,
  ) => string | undefined = (_event, key) => key,
) {
  const incidents = new Map<string, { ids: Set<string>; name?: string }>();
  for (const event of events) {
    const key = keyFor(event);
    if (!key) continue;
    const group = incidents.get(key) ?? { ids: new Set<string>() };
    group.ids.add(event.incidentId);
    group.name ??= nameFor(event, key);
    incidents.set(key, group);
  }
  return [...incidents.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, group]) => ({
      id,
      ...(group.name ? { name: group.name } : {}),
      count: group.ids.size,
    }));
}

export function deriveReportIncidentBuckets(
  events: Array<ReportIncidentJournalEvent | ReportIncidentMetricEvent>,
  durationMs: number,
  timezone = 'UTC',
) {
  const period = durationMs === 24 * 60 * 60 * 1000 ? 'day' : 'hour';
  const bucketsByStart = new Map<
    number,
    { to: number; incidents: Set<string>; detections: number }
  >();
  for (const event of events) {
    if (event.sourceKind === 'manual') continue;
    const { from, to } = getReportIncidentBucketBounds(event.occurredAt, timezone, period);
    const bucket = bucketsByStart.get(from) ?? { to, incidents: new Set<string>(), detections: 0 };
    bucket.incidents.add(event.incidentId);
    bucket.detections += 1;
    bucketsByStart.set(from, bucket);
  }
  return [...bucketsByStart.entries()]
    .sort(([left], [right]) => left - right)
    .map(([from, bucket]) => ({
      from,
      to: bucket.to,
      incidentCount: bucket.incidents.size,
      detectionCount: bucket.detections,
    }));
}

export function getReportIncidentBucketBounds(
  timestamp: number,
  timezone: string,
  period: 'hour' | 'day',
) {
  const formatter = getTimezoneFormatter(timezone);
  if (period === 'hour') {
    const from = Math.floor(timestamp / (60 * 60 * 1000)) * (60 * 60 * 1000);
    return { from, to: from + 60 * 60 * 1000 };
  }

  const parts = formatter.formatToParts(timestamp);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  const year = value('year');
  const month = value('month');
  const day = value('day');

  const from = firstInstantOnOrAfterLocalDate(year, month, day, timezone);
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1));
  const to = firstInstantOnOrAfterLocalDate(
    nextDate.getUTCFullYear(),
    nextDate.getUTCMonth() + 1,
    nextDate.getUTCDate(),
    timezone,
  );
  return { from, to };
}

function firstInstantOnOrAfterLocalDate(
  year: number,
  month: number,
  day: number,
  timezone: string,
) {
  const target = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const cacheKey = `${timezone}|${target}`;
  const cached = localDateBoundaries.get(cacheKey);
  if (cached !== undefined) return cached;
  const formatter = getTimezoneFormatter(timezone);
  const localDate = (timestamp: number) => {
    const parts = formatter.formatToParts(timestamp);
    return `${parts.find((part) => part.type === 'year')?.value}-${parts.find((part) => part.type === 'month')?.value}-${parts.find((part) => part.type === 'day')?.value}`;
  };
  const approximate = Date.UTC(year, month - 1, day);
  let low = approximate - 36 * 60 * 60 * 1000;
  let high = approximate + 36 * 60 * 60 * 1000;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (localDate(middle) >= target) high = middle;
    else low = middle;
  }
  if (localDateBoundaries.size >= 4096) {
    // ponytail: evicted dates recompute; keep this cache finite in long-lived report pods.
    const oldest = localDateBoundaries.keys().next().value;
    if (oldest) localDateBoundaries.delete(oldest);
  }
  localDateBoundaries.set(cacheKey, high);
  return high;
}

function getTimezoneFormatter(timezone: string) {
  const cached = timezoneFormatters.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  if (timezoneFormatters.size >= 32) {
    const oldest = timezoneFormatters.keys().next().value;
    if (oldest) timezoneFormatters.delete(oldest);
  }
  timezoneFormatters.set(timezone, formatter);
  return formatter;
}

export function deriveReportIncidentFacts(input: {
  events: Array<ReportIncidentJournalEvent | ReportIncidentMetricEvent>;
  scope: z.infer<typeof reportWindow>;
  generatedAt: string;
  journalCursor: z.infer<typeof journalCursor>;
}): ReportIncidentFacts {
  const uniqueEvents = new Map<string, ReportIncidentJournalEvent | ReportIncidentMetricEvent>();
  for (const event of input.events) {
    if (
      event.sourceKind === 'manual' ||
      event.tenantId !== input.scope.tenantId ||
      event.occurredAt < input.scope.from ||
      event.occurredAt >= input.scope.to ||
      (input.scope.siteId !== 'all' &&
        event.siteId !== input.scope.siteId &&
        !input.scope.cameraIds.includes(event.cameraId))
    ) {
      continue;
    }
    uniqueEvents.set(event.sourceEventId, event);
  }
  const events = [...uniqueEvents.values()];
  const incidents = new Set(events.map((event) => event.incidentId));
  const byCategory = new Map<string, Set<string>>();
  const byType = new Map<string, Set<string>>();
  const replayTypes = new Set(events.filter(event => event.testReplay === true).map(event => event.type));
  events.forEach((event) => {
    if (event.category) {
      const ids = byCategory.get(event.category) ?? new Set<string>();
      ids.add(event.incidentId);
      byCategory.set(event.category, ids);
    }
    const ids = byType.get(event.type) ?? new Set<string>();
    ids.add(event.incidentId);
    byType.set(event.type, ids);
  });
  const facts = {
    tenantId: input.scope.tenantId,
    from: input.scope.from,
    to: input.scope.to,
    generatedAt: input.generatedAt,
    metric: 'grouped_incidents' as const,
    timeBasis: 'detection_event_time' as const,
    completeness: input.journalCursor.baselineComplete
      ? ('complete' as const)
      : ('partial' as const),
    total: incidents.size,
    detectionTotal: events.length,
    byFloor: breakdownByIncident(
      events,
      (event) => event.floorId ?? 'unknown',
      (event) => event.floorName ?? event.floorId ?? 'Unknown',
    ),
    byZone: breakdownByIncident(
      events,
      (event) => event.zoneId ?? 'unknown',
      (event) => event.zoneName ?? event.zoneId ?? 'Unknown',
    ),
    byCategory: [...byCategory.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([category, ids]) => ({ category, count: ids.size })),
    byType: [...byType.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([type, ids]) => ({ type, count: ids.size, ...(replayTypes.has(type) ? {testReplay: true} : {}) })),
    hourly: deriveReportIncidentBuckets(events, 60 * 60 * 1000, input.scope.timezone),
    daily: deriveReportIncidentBuckets(events, 24 * 60 * 60 * 1000, input.scope.timezone),
    timezone: input.scope.timezone ?? 'UTC',
    journalCursor: input.journalCursor,
  };
  return ReportIncidentFactsSchema.parse(facts);
}

export function materializeReportIncidentFacts(
  facts: ReportIncidentFacts,
  scope: z.infer<typeof reportWindow>,
  snapshot: {
    schemaVersion?: 'reports.incident-summary.v1' | 'reports.incident-summary.v2';
    source?: 'alerts.incidents.journal.page.v1' | 'alerts.incidents.changes.page.v2';
    capturedAt?: string;
    sourceContractVersion?: string;
    freshness?: {
      status: 'current' | 'recomputed' | 'partial';
      checkedAt: string;
      ownerRevision: number;
      recoveryReason?: 'bucket_projection_mismatch';
    };
    missingData?: Array<'alerts_baseline_incomplete' | 'alerts_projection_not_caught_up'>;
    identityEvidence?:ReportIncidentSnapshot['identityEvidence'];
  } = {},
): ReportIncidentFactsWithSnapshot {
  const reportSnapshot = ReportIncidentSnapshotSchema.parse({
    schemaVersion: snapshot.schemaVersion ?? 'reports.incident-summary.v1',
    source: snapshot.source ?? 'alerts.incidents.journal.page.v1',
    scope,
    metric: facts.metric,
    timeBasis: facts.timeBasis,
    timezone: facts.timezone ?? scope.timezone ?? 'UTC',
    dimensions: [],
    buckets: {
      hourly: facts.hourly === undefined ? 'unavailable' : 'available',
      daily: facts.daily === undefined ? 'unavailable' : 'available',
    },
    ...((snapshot.capturedAt ?? facts.generatedAt)
      ? { capturedAt: snapshot.capturedAt ?? facts.generatedAt }
      : {}),
    journalCursor: facts.journalCursor,
    completeness: facts.completeness,
    ...(snapshot.sourceContractVersion
      ? { sourceContractVersion: snapshot.sourceContractVersion }
      : {}),
    ...(snapshot.freshness ? { freshness: snapshot.freshness } : {}),
    ...(snapshot.missingData ? { missingData: snapshot.missingData } : {}),
    ...(snapshot.identityEvidence ? {identityEvidence:snapshot.identityEvidence}:{}),
  });
  return { ...facts, to: scope.to, reportSnapshot };
}
