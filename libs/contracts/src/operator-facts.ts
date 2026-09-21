import { z } from 'zod';

/** Additive outward projection. This does not replace the existing measurement-frame V2 wire contract. */
export const OPERATOR_FACT_CONTRACT = 'operator.fact.v1' as const;
const id = z.string().trim().min(1);
const utcInstant = z.string().datetime({ offset: false });
const safeCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const businessDate = z.string().refine((value) => {
  try {
    parseDate(value);
    return true;
  } catch {
    return false;
  }
}, 'A valid calendar date is required');
const metricUnits = {
  mall_occupancy_estimate: 'people',
  area_people_count: 'people',
  entry_crossings: 'crossings',
  exit_crossings: 'crossings',
  dwell_duration: 'seconds',
  queue_depth: 'people',
  availability_percent: 'percent',
} as const;

export function isIanaTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(0);
    return value.length > 0 && !/^[+-]/.test(value);
  } catch {
    return false;
  }
}

export const SiteBusinessTimePolicySchema = z
  .object({
    contractVersion: z.literal('site.business-time.v1'),
    tenantId: id,
    siteId: id,
    version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    ianaTimezone: z.string().refine(isIanaTimezone, 'A valid IANA timezone is required'),
    businessDayStartsAt: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    boundaryDisambiguation: z.enum(['reject', 'earlier', 'later']),
    source: z.literal('admin_confirmed'),
    effectiveFrom: utcInstant,
    confirmedBy: id,
  })
  .strict();
export type SiteBusinessTimePolicy = z.infer<typeof SiteBusinessTimePolicySchema>;

/** Public administrator input. Attribution, effective time and the new version belong to the owner. */
export const SiteReportingTimeInputSchema = SiteBusinessTimePolicySchema.pick({
  ianaTimezone: true,
  businessDayStartsAt: true,
  boundaryDisambiguation: true,
})
  .extend({
    // Zero confirms an unconfigured site; otherwise compare with the policy read by the editor.
    expectedPolicyVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 1),
  })
  .strict();
export type SiteReportingTimeInput = z.infer<typeof SiteReportingTimeInputSchema>;

/** Human-verified physical balance; never a site identity property or a coverage assertion. */
export const OccupancyCorrectionInputSchema = z.object({
  siteId: id.max(256),
  boundarySetId: id.max(256),
  correctionId: id.max(128),
  expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER - 1),
  configurationVersion: z.string().regex(/^[a-f0-9]{64}$/),
  value: safeCount,
  effectiveAt: utcInstant,
  reason: id.max(1000),
  evidence: id.max(2000),
}).strict();
export type OccupancyCorrectionInput = z.infer<typeof OccupancyCorrectionInputSchema>;
export const OccupancyCorrectionSchema = OccupancyCorrectionInputSchema.omit({ expectedRevision: true }).extend({
  tenantId: id.max(256),
  actor: id.max(256),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  recordedAt: utcInstant,
  previousBalance: safeCount.nullable(),
}).strict();
export const OccupancyCorrectionContextSchema = z.object({
  configurationVersion: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
  latest: OccupancyCorrectionSchema.nullable(),
}).strict();
export type OccupancyCorrection = z.infer<typeof OccupancyCorrectionSchema>;
export type OccupancyCorrectionContext = z.infer<typeof OccupancyCorrectionContextSchema>;

const operatorConfigurationIdentifier = id
  .max(256)
  .refine(
    (value) => !/[\u0000-\u001f\u007f]/u.test(value) && !/[\uD800-\uDFFF]/u.test(value),
    'Identifiers and labels must contain valid printable text',
  );

export const SiteOperatorFactDirectAreaSchema = z
  .object({
    cameraId: operatorConfigurationIdentifier,
    areaId: operatorConfigurationIdentifier,
    label: operatorConfigurationIdentifier,
  })
  .strict();

export const SiteOperatorFactBoundaryAssignmentSchema = z
  .object({
    cameraId: operatorConfigurationIdentifier,
    boundaryId: operatorConfigurationIdentifier,
  })
  .strict();

export const SiteOperatorFactBoundarySetSchema = z
  .object({
    id: operatorConfigurationIdentifier,
    label: operatorConfigurationIdentifier,
    assignments: z.array(SiteOperatorFactBoundaryAssignmentSchema).min(1).max(256),
    // These are explicit administrator confirmations. A missing/false value cannot activate an
    // estimate, even if the submitted geometry looks plausible.
    completeExteriorCoverage: z.literal(true),
    nonOverlapping: z.literal(true),
    openingBaseline: z
      .object({
        value: safeCount,
        asOf: utcInstant,
      })
      .strict(),
  })
  .strict();

/** Public administrator input. Attribution and the next revision belong to Topology. */
export const SiteOperatorFactConfigurationInputSchema = z
  .object({
    // Zero means the administrator reviewed an unconfigured site. Any later value is optimistic
    // concurrency control against the immutable revision history.
    expectedConfigurationRevision: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 1),
    expectedTimePolicyVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    directAreas: z.array(SiteOperatorFactDirectAreaSchema).max(256),
    boundarySets: z.array(SiteOperatorFactBoundarySetSchema).min(1).max(256),
  })
  .strict()
  .superRefine((input, ctx) => {
    const duplicate = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    const areaIds = new Set<string>();
    input.directAreas.forEach((area, index) => {
      if (areaIds.has(area.areaId))
        duplicate(['directAreas', index, 'areaId'], 'Area IDs must be unique');
      areaIds.add(area.areaId);
    });
    const setIds = new Set<string>();
    const boundaryOwners = new Map<string, string>();
    input.boundarySets.forEach((set, setIndex) => {
      if (setIds.has(set.id))
        duplicate(['boundarySets', setIndex, 'id'], 'Boundary set IDs must be unique');
      setIds.add(set.id);
      const assignmentIds = new Set<string>();
      set.assignments.forEach((assignment, assignmentIndex) => {
        if (assignmentIds.has(assignment.boundaryId)) {
          duplicate(
            ['boundarySets', setIndex, 'assignments', assignmentIndex, 'boundaryId'],
            'A boundary may appear only once in a set',
          );
        }
        assignmentIds.add(assignment.boundaryId);
        const existingCamera = boundaryOwners.get(assignment.boundaryId);
        if (existingCamera && existingCamera !== assignment.cameraId) {
          duplicate(
            ['boundarySets', setIndex, 'assignments', assignmentIndex],
            'A boundary cannot belong to different cameras',
          );
        }
        boundaryOwners.set(assignment.boundaryId, assignment.cameraId);
      });
    });
  });
export type SiteOperatorFactConfigurationInput = z.infer<
  typeof SiteOperatorFactConfigurationInputSchema
>;

const siteOperatorFactApproval = z
  .object({
    source: z.literal('operator_confirmed'),
    confirmedBy: operatorConfigurationIdentifier,
    confirmedAt: utcInstant,
    requestId: operatorConfigurationIdentifier.optional(),
  })
  .strict();

/** Exact administrator readback; customer-facing analytics uses the narrower owner snapshot. */
export const SiteOperatorFactConfigurationAdminResponseSchema = z
  .object({
    data: z.discriminatedUnion('status', [
      z
        .object({
          status: z.literal('configured'),
          tenantId: operatorConfigurationIdentifier,
          siteId: operatorConfigurationIdentifier,
          siteLabel: operatorConfigurationIdentifier,
          configurationRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          timePolicyVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
          directAreas: z.array(SiteOperatorFactDirectAreaSchema).max(256),
          boundarySets: z.array(SiteOperatorFactBoundarySetSchema).min(1).max(256),
          approval: siteOperatorFactApproval,
        })
        .strict(),
      z
        .object({
          status: z.literal('unavailable'),
          tenantId: operatorConfigurationIdentifier,
          siteId: operatorConfigurationIdentifier,
          siteLabel: operatorConfigurationIdentifier,
          configurationRevision: z
            .number()
            .int()
            .nonnegative()
            .max(Number.MAX_SAFE_INTEGER - 1),
          timePolicyVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable(),
          directAreas: z.array(SiteOperatorFactDirectAreaSchema).length(0),
          boundarySets: z.array(SiteOperatorFactBoundarySetSchema).length(0),
          reason: z.enum([
            'operator_fact_configuration_missing',
            'operator_fact_configuration_invalid',
          ]),
        })
        .strict(),
    ]),
  })
  .strict();
export type SiteOperatorFactConfigurationAdminResponse = z.infer<
  typeof SiteOperatorFactConfigurationAdminResponseSchema
>;

const commonFact = {
  responseVersion: z.literal(OPERATOR_FACT_CONTRACT),
  contractVersion: z.literal(2),
  tenantId: id,
  metric: z.enum([
    'mall_occupancy_estimate',
    'area_people_count',
    'entry_crossings',
    'exit_crossings',
    'dwell_duration',
    'queue_depth',
    'availability_percent',
  ]),
  unit: z.enum(['people', 'crossings', 'seconds', 'percent']),
  calculation: z.enum(['direct_reading', 'entry_exit_balance']),
  scope: z
    .object({ kind: z.enum(['mall', 'site', 'floor', 'named_area', 'boundary']), id, label: id })
    .strict(),
  observedAt: utcInstant,
  businessDate,
  timezone: z.string().refine(isIanaTimezone),
  timePolicyVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  quality: z
    .object({
      state: z.enum(['good', 'stale', 'incomplete', 'unknown']),
      inputCoverage: z.number().finite().min(0).max(100).optional(),
      reason: id.optional(),
    })
    .strict(),
  source: z
    .object({
      perimeterOrBoundaryIds: z
        .array(id)
        .min(1)
        .refine((ids) => new Set(ids).size === ids.length, 'Source IDs must be unique'),
      methodVersion: id,
      exactness: z.enum(['direct_observation', 'exact_post_cutover', 'sampled_legacy']),
    })
    .strict(),
};

export const OperatorFactSchema = z
  .discriminatedUnion('status', [
    z
      .object({ ...commonFact, status: z.literal('available'), value: z.number().finite(),
        businessDate: commonFact.businessDate.nullable(),
        timezone: commonFact.timezone.nullable(),
        timePolicyVersion: commonFact.timePolicyVersion.nullable(),
      })
      .strict(),
    z
      .object({
        ...commonFact,
        status: z.literal('unavailable'),
        value: z.null(),
        reason: id,
        // Keep the fields explicit without fabricating an observation, policy or
        // lineage when the unavailable reason is missing configuration/evidence.
        observedAt: commonFact.observedAt.nullable(),
        businessDate: commonFact.businessDate.nullable(),
        timezone: commonFact.timezone.nullable(),
        timePolicyVersion: commonFact.timePolicyVersion.nullable(),
        source: commonFact.source.nullable(),
      })
      .strict(),
  ])
  .superRefine((fact, ctx) => {
    const fail = (path: string[], message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    if (metricUnits[fact.metric] !== fact.unit) fail(['unit'], 'Unit must match the metric');
    if (fact.metric === 'mall_occupancy_estimate') {
      if (fact.calculation !== 'entry_exit_balance')
        fail(['calculation'], 'Mall estimate requires an entry/exit balance');
      if (!['mall', 'site', 'floor', 'named_area'].includes(fact.scope.kind))
        fail(['scope'], 'Occupancy estimate requires a physical place scope');
    } else if (fact.calculation === 'entry_exit_balance') {
      fail(['calculation'], 'An entry/exit balance is not a direct reading');
    }
    if (fact.metric.endsWith('_crossings') && fact.scope.kind !== 'boundary') {
      fail(['scope'], 'Crossings require a boundary scope');
    }
    if (fact.status === 'available') {
      const reporting = [fact.businessDate, fact.timezone, fact.timePolicyVersion];
      if (reporting.some(value => value === null) &&
          (fact.metric !== 'area_people_count' || reporting.some(value => value !== null))) {
        fail(['timePolicyVersion'], 'Only direct area observations may omit all reporting metadata');
      }
      if (
        fact.value < 0 ||
        ((fact.unit === 'people' || fact.unit === 'crossings') && !Number.isSafeInteger(fact.value))
      ) {
        fail(['value'], 'Counts must be nonnegative safe integers');
      }
      if (fact.unit === 'percent' && fact.value > 100)
        fail(['value'], 'Percentage cannot exceed 100');
      if (fact.quality.state === 'unknown')
        fail(['quality'], 'Unknown facts cannot claim an available number');
      if (fact.quality.state !== 'good' && !fact.quality.reason)
        fail(['quality', 'reason'], 'Degraded facts require a reason');
    } else if (fact.quality.state === 'good') {
      fail(['quality'], 'Unavailable facts cannot claim good quality');
    }
  });
export type OperatorFact = z.infer<typeof OperatorFactSchema>;

export const OPERATOR_SITE_FACT_SNAPSHOT_CONTRACT = 'operator.site-facts.v1' as const;
export const OPERATOR_FACT_COMMANDS = {
  current: 'analytics.operator_facts.current',
} as const;

export const OperatorFactCurrentRequestSchema = z
  .object({
    tenantId: id,
    siteId: id,
    allowedCameraIds: z.array(id).optional(),
  })
  .strict();
export type OperatorFactCurrentRequest = z.infer<typeof OperatorFactCurrentRequestSchema>;

const reportingWindow = z
  .object({
    businessDate,
    startInclusive: utcInstant,
    endExclusive: utcInstant,
    timezone: z.string().refine(isIanaTimezone),
    timePolicyVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  })
  .strict();

const crossingFacts = z
  .object({
    entries: OperatorFactSchema,
    exits: OperatorFactSchema,
  })
  .strict();

export const OperatorBoundaryFactSnapshotSchema = z
  .object({
    boundarySetId: id,
    label: id,
    latestActivity: crossingFacts,
    businessDayTotals: crossingFacts,
    mallOccupancyEstimate: OperatorFactSchema,
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    const fail = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
    if (snapshot.latestActivity.entries.metric !== 'entry_crossings')
      fail(['latestActivity', 'entries', 'metric'], 'Latest entries require entry_crossings');
    if (snapshot.latestActivity.exits.metric !== 'exit_crossings')
      fail(['latestActivity', 'exits', 'metric'], 'Latest exits require exit_crossings');
    if (snapshot.businessDayTotals.entries.metric !== 'entry_crossings')
      fail(['businessDayTotals', 'entries', 'metric'], 'Day entries require entry_crossings');
    if (snapshot.businessDayTotals.exits.metric !== 'exit_crossings')
      fail(['businessDayTotals', 'exits', 'metric'], 'Day exits require exit_crossings');
    if (snapshot.mallOccupancyEstimate.metric !== 'mall_occupancy_estimate')
      fail(['mallOccupancyEstimate', 'metric'], 'Mall estimate requires mall_occupancy_estimate');
    for (const [path, fact] of [
      [['latestActivity', 'entries'], snapshot.latestActivity.entries],
      [['latestActivity', 'exits'], snapshot.latestActivity.exits],
      [['businessDayTotals', 'entries'], snapshot.businessDayTotals.entries],
      [['businessDayTotals', 'exits'], snapshot.businessDayTotals.exits],
    ] as const) {
      if (fact.scope.id !== snapshot.boundarySetId)
        fail([...path, 'scope', 'id'], 'Crossing fact must match its boundary set');
    }
  });
export type OperatorBoundaryFactSnapshot = z.infer<typeof OperatorBoundaryFactSnapshotSchema>;

export const OperatorSiteFactSnapshotSchema = z
  .object({
    responseVersion: z.literal(OPERATOR_SITE_FACT_SNAPSHOT_CONTRACT),
    tenantId: id,
    siteId: id,
    siteLabel: id,
    reportingTime: z.discriminatedUnion('status', [
      z
        .object({
          status: z.literal('available'),
          ianaTimezone: z.string().refine(isIanaTimezone),
          businessDayStartsAt: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
          window: reportingWindow,
        })
        .strict(),
      z
        .object({
          status: z.literal('unavailable'),
          ianaTimezone: z.null(),
          businessDayStartsAt: z.null(),
          window: z.null(),
          reason: id,
        })
        .strict(),
    ]),
    areas: z.array(OperatorFactSchema),
    boundaries: z.array(OperatorBoundaryFactSnapshotSchema),
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    const check = (fact: OperatorFact, path: (string | number)[]) => {
      if (fact.tenantId !== snapshot.tenantId)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [...path, 'tenantId'],
          message: 'Fact tenant must match its snapshot',
        });
    };
    snapshot.areas.forEach((fact, index) => {
      check(fact, ['areas', index]);
      if (fact.metric !== 'area_people_count')
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['areas', index, 'metric'],
          message: 'Area rows require area_people_count',
        });
    });
    snapshot.boundaries.forEach((boundary, index) => {
      check(boundary.latestActivity.entries, ['boundaries', index, 'latestActivity', 'entries']);
      check(boundary.latestActivity.exits, ['boundaries', index, 'latestActivity', 'exits']);
      check(boundary.businessDayTotals.entries, [
        'boundaries',
        index,
        'businessDayTotals',
        'entries',
      ]);
      check(boundary.businessDayTotals.exits, ['boundaries', index, 'businessDayTotals', 'exits']);
      check(boundary.mallOccupancyEstimate, ['boundaries', index, 'mallOccupancyEstimate']);
    });
  });
export type OperatorSiteFactSnapshot = z.infer<typeof OperatorSiteFactSnapshotSchema>;

type LocalParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};
function localParts(instant: number, timezone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}
function nominal(parts: LocalParts): number {
  // setUTCFullYear avoids Date.UTC interpreting years 00–99 as 1900–1999.
  const date = new Date(0);
  date.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  date.setUTCHours(parts.hour, parts.minute, parts.second, 0);
  return date.getTime();
}
function parseDate(date: string): LocalParts {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid business date');
  const [year, month, day] = date.split('-').map(Number);
  const parts = { year, month, day, hour: 0, minute: 0, second: 0 };
  if (new Date(nominal(parts)).toISOString().slice(0, 10) !== date)
    throw new Error('Invalid business date');
  return parts;
}
function adjacentDate(date: string, days: number): string {
  return new Date(nominal(parseDate(date)) + days * 86400000).toISOString().slice(0, 10);
}
function localBoundary(date: string, policy: SiteBusinessTimePolicy): number {
  const parts = parseDate(date);
  [parts.hour, parts.minute] = policy.businessDayStartsAt.split(':').map(Number);
  const target = nominal(parts);
  const offsets = new Set<number>();
  // Enumerate surrounding offsets, then verify candidates by round-trip. Do not add
  // 24 hours to an actual boundary: DST business days may last 23, 24 or 25 hours.
  for (let hours = -36; hours <= 36; hours += 6) {
    const sample = target + hours * 3600000;
    offsets.add(nominal(localParts(sample, policy.ianaTimezone)) - sample);
  }
  const candidates = [...offsets]
    .map((offset) => target - offset)
    .filter((instant) => nominal(localParts(instant, policy.ianaTimezone)) === target)
    .sort((a, b) => a - b);
  if (!candidates.length) throw new Error('Nonexistent local business-day boundary');
  if (candidates.length > 1 && policy.boundaryDisambiguation === 'reject') {
    throw new Error('Ambiguous local business-day boundary requires explicit disambiguation');
  }
  return policy.boundaryDisambiguation === 'later'
    ? candidates[candidates.length - 1]
    : candidates[0];
}

export function businessWindowForDate(date: string, input: SiteBusinessTimePolicy) {
  const policy = SiteBusinessTimePolicySchema.parse(input);
  const start = localBoundary(date, policy);
  const end = localBoundary(adjacentDate(date, 1), policy);
  if (start < Date.parse(policy.effectiveFrom))
    throw new Error('Policy not effective for this business date');
  if (end <= start) throw new Error('Business window must advance');
  return {
    businessDate: date,
    startInclusive: new Date(start).toISOString(),
    endExclusive: new Date(end).toISOString(),
    timezone: policy.ianaTimezone,
    timePolicyVersion: policy.version,
    tenantId: policy.tenantId,
    siteId: policy.siteId,
  };
}

export function businessWindowForInstant(instant: string, input: SiteBusinessTimePolicy) {
  utcInstant.parse(instant);
  const policy = SiteBusinessTimePolicySchema.parse(input);
  const time = Date.parse(instant);
  const local = localParts(time, policy.ianaTimezone);
  let date = `${String(local.year).padStart(4, '0')}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
  if (time < localBoundary(date, policy)) date = adjacentDate(date, -1);
  return businessWindowForDate(date, policy);
}

/** A missing approved exterior set/baseline is unavailable, never an invented zero. */
export function calculateApprovedMallBalance(input: {
  openingBalance: number | null;
  exteriorCoverageConfirmed: boolean;
  approvedBoundaryIds: readonly string[];
  boundaries: readonly { boundaryId: string; entries: number; exits: number }[];
}):
  | { status: 'available'; value: number }
  | { status: 'unavailable'; value: null; reason: string } {
  if (input.openingBalance === null)
    return { status: 'unavailable', value: null, reason: 'opening_baseline_missing' };
  safeCount.parse(input.openingBalance);
  const approved = new Set(input.approvedBoundaryIds.map((boundaryId) => id.parse(boundaryId)));
  const actual = new Set(input.boundaries.map((b) => id.parse(b.boundaryId)));
  if (
    !input.exteriorCoverageConfirmed ||
    !approved.size ||
    approved.size !== input.approvedBoundaryIds.length ||
    actual.size !== input.boundaries.length ||
    actual.size !== approved.size ||
    [...actual].some((b) => !approved.has(b))
  ) {
    return { status: 'unavailable', value: null, reason: 'exterior_coverage_unconfirmed' };
  }
  let balance = BigInt(input.openingBalance);
  for (const boundary of input.boundaries) {
    safeCount.parse(boundary.entries);
    safeCount.parse(boundary.exits);
    balance += BigInt(boundary.entries) - BigInt(boundary.exits);
  }
  if (balance > BigInt(Number.MAX_SAFE_INTEGER))
    return { status: 'unavailable', value: null, reason: 'balance_out_of_range' };
  const value = Number(balance);
  return value < 0
    ? { status: 'unavailable', value: null, reason: 'negative_balance_requires_reconciliation' }
    : { status: 'available', value };
}
