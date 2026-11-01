import {
  OperatorFactSchema,
  SiteBusinessTimePolicySchema,
  businessWindowForDate,
  businessWindowForInstant,
  calculateApprovedMallBalance,
  type OperatorFact,
  type SiteBusinessTimePolicy,
} from '@veyviz/contracts/dist/operator-facts';
import type {
  CrossingAssignment,
  CrossingRange,
  ExactCrossingLedger,
} from '../operator-first/exact-crossing-ledger';
import type {
  ReportingDayCheckpoint,
  ReportingDayCheckpointPort,
  ReportingDayCheckpointScope,
} from './reporting-day-checkpoint.store';

type Quality = 'good' | 'stale' | 'incomplete' | 'unknown';
type Scope = OperatorFact['scope'];
type Source = NonNullable<OperatorFact['source']>;
type Window = ReturnType<typeof businessWindowForDate>;
type Target = { tenantId: string; siteId: string };
type ExactTotals = Awaited<ReturnType<ExactCrossingLedger['totals']>>;
type ExactRangeResult =
  | {
      status: 'available';
      totals: ExactTotals;
      observedAt: string;
      methodVersion: string;
    }
  | { status: 'unavailable'; reason: string; state: Quality };
// One site reporting window can require a second slice on a DST fall-back day.
const MAX_REPORTING_WINDOW_SLICES = 2;
const MAX_CURRENT_CROSSING_LAG_MS = 5 * 60 * 1_000;
// A read can safely bootstrap a short missing checkpoint chain. Routine day rollover advances
// one checkpoint, while older retained chains resume from their latest durable checkpoint.
// This is an application-work bound, not a supplier throughput or retention promise.
const MAX_CHECKPOINT_ADVANCES_PER_READ = 32;
export type AreaAssignment = {
  cameraId: string;
  areaId: string;
  label: string;
  calibrationVersion?: number;
  calibrationId?: string;
  effectiveFrom?: string;
  objectClass?: 'person';
  measurementV2?: {
    measurementBindingId: string;
    bindingRevisionId: string;
    bindingHash: string;
    projectionSeq: number;
  };
};
export type BoundarySet = {
  id: string;
  label: string;
  assignments: CrossingAssignment[];
  scope?: Scope;
  configurationVersion?: string;
};

/** Loaded by an authenticated owner adapter, never accepted as a customer's request body. */
export type FactReadAuthority = Target & {
  siteLabel: string;
  policy: SiteBusinessTimePolicy | null;
  areas: AreaAssignment[];
  boundarySets: BoundarySet[];
};
export type DirectAreaObservation = Target & {
  calibrationVersion?: number;
  calibrationId?: string;
  cameraId: string;
  areaId: string;
  value: number;
  observedAt: string;
  quality: Quality;
  methodVersion: string;
};
export type CrossingEvidence = {
  range: CrossingRange;
  siteId: string;
  timePolicyVersion: number;
  observedAt: string;
  completeThrough: string;
  quality: Quality;
  methodVersion: string;
};
export type LatestCrossingObservation = {
  range: CrossingRange;
  observedAt: string;
  entryDelta: number;
  exitDelta: number;
  methodVersion: string;
};
/** Confirmation is an owner record, not a geometry inference or a client-supplied flag. */
export type MallEstimateApproval = Target & {
  source: 'operator_confirmed';
  confirmedBy: string;
  confirmedAt: string;
  timePolicyVersion: number;
  boundarySetId: string;
  assignments: CrossingAssignment[];
  completeExteriorCoverage: boolean;
  nonOverlapping: boolean;
  openingBaseline: { value: number; asOf: string } | null;
};
export type FactQueryPorts = {
  direct: {
    read(
      target: Target &
        Pick<AreaAssignment, 'cameraId' | 'areaId' | 'calibrationVersion' | 'calibrationId' | 'effectiveFrom' | 'measurementV2'>,
    ): Promise<DirectAreaObservation | null>;
  };
  crossings: Pick<ExactCrossingLedger, 'totals'>;
  latestCrossing: {
    read(range: CrossingRange): Promise<LatestCrossingObservation | null>;
  };
  checkpoints: ReportingDayCheckpointPort;
  /** Must attest the exact range/assignment set. Ledger emptiness is not this evidence. */
  coverage: {
    read(
      range: CrossingRange & { siteId: string; timePolicyVersion: number },
    ): Promise<CrossingEvidence | null>;
    latest?(
      range: CrossingRange & { siteId: string; timePolicyVersion: number },
    ): Promise<string | null>;
  };
};
export type FactQueryLimits = {
  maxIdentityBytes: number;
  maxNamedScopes: number;
  maxAssignments: number;
  /** Reuses the exact ledger's configured query bound; this is not a retention promise. */
  maxCrossingRangeMs: number;
  directFreshnessMs: number;
};
export class FactQueryError extends Error {
  constructor(readonly code: 'invalid_input' | 'forbidden' | 'scope_mismatch' | 'invalid_policy') {
    super(`Operator facts: ${code}`);
    this.name = 'FactQueryError';
  }
}
function fail(code: FactQueryError['code']): never {
  throw new FactQueryError(code);
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function instant(value: unknown): number {
  if (typeof value !== 'string') return fail('invalid_input');
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match) return fail('invalid_input');
  const normalized = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  const time = Date.parse(normalized);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== normalized)
    return fail('invalid_input');
  return time;
}
function quality(value: unknown): value is Quality {
  return ['good', 'stale', 'incomplete', 'unknown'].includes(value as string);
}
function samePairs(left: readonly CrossingAssignment[], right: readonly CrossingAssignment[]) {
  return (
    left.length === right.length &&
    left.every((a) => right.some((b) => a.cameraId === b.cameraId && a.boundaryId === b.boundaryId))
  );
}

/** Pure projections only: no registration, writes, policy defaults, timers or database connection. */
export class FactQueryCore {
  private readonly limits: Readonly<FactQueryLimits>;
  constructor(
    private readonly ports: FactQueryPorts,
    limits: FactQueryLimits,
    private readonly clock: () => Date,
  ) {
    for (const key of [
      'maxIdentityBytes',
      'maxNamedScopes',
      'maxAssignments',
      'maxCrossingRangeMs',
      'directFreshnessMs',
    ] as const) {
      if (!count(limits[key]) || limits[key] === 0) fail('invalid_input');
    }
    this.limits = Object.freeze({ ...limits });
  }

  async directArea(
    authority: FactReadAuthority,
    request: Target & { cameraId: string; areaId: string },
  ): Promise<OperatorFact> {
    const owner = this.authority(authority, request);
    this.id(request.cameraId);
    this.id(request.areaId);
    const area = owner.areas.find(
      (a) => a.cameraId === request.cameraId && a.areaId === request.areaId,
    );
    if (!area) fail('forbidden');
    const scope: Scope = { kind: 'named_area', id: area.areaId, label: area.label };
    const empty = (
      reason: string,
      state: Quality = 'unknown',
      observedAt: string | null = null,
      window: Window | null = null,
      source: Source | null = null,
    ) =>
      this.fact(owner, scope, 'area_people_count', null, reason, state, observedAt, window, source);
    let reading: DirectAreaObservation | null;
    try {
      reading = await this.ports.direct.read({
        tenantId: owner.tenantId,
        siteId: owner.siteId,
        cameraId: area.cameraId,
        areaId: area.areaId,
        ...(area.measurementV2 ? { measurementV2: { ...area.measurementV2 } } : {}),
        ...(area.calibrationVersion !== undefined
          ? {
              calibrationVersion: area.calibrationVersion,
              calibrationId: area.calibrationId,
              ...(area.effectiveFrom ? { effectiveFrom: area.effectiveFrom } : {}),
            }
          : {}),
      });
    } catch {
      return empty('direct_store_unavailable');
    }
    if (!reading) return empty('direct_reading_missing');
    if (!reading.tenantId || !reading.siteId || !reading.cameraId || !reading.areaId)
      return empty('direct_reading_scope_missing');
    if (
      reading.tenantId !== owner.tenantId ||
      reading.siteId !== owner.siteId ||
      reading.cameraId !== area.cameraId ||
      reading.areaId !== area.areaId
    )
      fail('scope_mismatch');
    if (
      area.calibrationVersion !== undefined &&
      (reading.calibrationVersion !== area.calibrationVersion ||
        reading.calibrationId !== area.calibrationId)
    )
      return empty('direct_configuration_mismatch');
    let observed: number;
    try {
      observed = instant(reading.observedAt);
    } catch {
      return empty('direct_observation_time_invalid');
    }
    if (observed > this.now()) return empty('direct_observation_in_future');
    if (area.effectiveFrom && observed < instant(area.effectiveFrom))
      return empty('direct_observation_before_application');
    let window: Window | null = null;
    try {
      // The shared helper requires policy coverage for an entire day. Direct observations
      // require coverage only at the instant checked above. Use a calendar-only copy with
      // the contract's earliest supported date to calculate the containing window; preserve
      // the real policy/version and all timezone/DST rules. No owner policy is changed.
      if (owner.policy && observed >= instant(owner.policy.effectiveFrom))
        window = businessWindowForInstant(reading.observedAt, {
          ...owner.policy,
          effectiveFrom: '0000-01-01T00:00:00Z',
        });
    } catch {
      // Reporting metadata may be unavailable while the physical observation remains valid.
      window = null;
    }
    if (!count(reading.value) || !quality(reading.quality))
      return empty('direct_reading_invalid', 'unknown', reading.observedAt, window);
    try {
      this.id(reading.methodVersion);
    } catch {
      return empty('direct_lineage_missing', 'unknown', reading.observedAt, window);
    }
    const source: Source = {
      perimeterOrBoundaryIds: [area.areaId],
      methodVersion: reading.methodVersion,
      exactness: 'direct_observation',
    };
    if (reading.quality !== 'good' && reading.quality !== 'stale')
      return empty(
        `direct_reading_${reading.quality}`,
        reading.quality,
        reading.observedAt,
        window,
        source,
      );
    if (this.now() - observed > this.limits.directFreshnessMs || reading.quality === 'stale')
      return this.fact(owner, scope, 'area_people_count', reading.value, 'direct_reading_stale',
        'stale', reading.observedAt, window, source);
    return this.fact(
      owner,
      scope,
      'area_people_count',
      reading.value,
      null,
      'good',
      reading.observedAt,
      window,
      source,
    );
  }

  async crossingDay(
    authority: FactReadAuthority,
    request: Target & { boundarySetId: string; businessDate: string },
    approval: MallEstimateApproval | null = null,
  ): Promise<{
    window: Window | null;
    entries: OperatorFact;
    exits: OperatorFact;
    mallEstimate: OperatorFact;
  }> {
    const owner = this.authority(authority, request);
    this.id(request.boundarySetId);
    const set = owner.boundarySets.find((s) => s.id === request.boundarySetId);
    if (!set) fail('forbidden');
    const scope: Scope = { kind: 'boundary', id: set.id, label: set.label };
    const mallScope: Scope = set.scope ?? {
      kind: 'site',
      id: owner.siteId,
      label: owner.siteLabel,
    };
    let window: Window | null = null;
    const unavailable = (reason: string, state: Quality = 'unknown') => ({
      window,
      entries: this.fact(owner, scope, 'entry_crossings', null, reason, state, null, window, null),
      exits: this.fact(owner, scope, 'exit_crossings', null, reason, state, null, window, null),
      mallEstimate: this.fact(
        owner,
        mallScope,
        'mall_occupancy_estimate',
        null,
        reason,
        state,
        null,
        window,
        null,
      ),
    });
    if (!owner.policy) return unavailable('site_time_policy_missing');
    try {
      window = businessWindowForDate(request.businessDate, owner.policy);
    } catch {
      return unavailable('business_window_unavailable');
    }
    // Copy before awaits: caller mutation cannot change the approved baseline/assignment set mid-read.
    const approved = approval === null ? null : this.approval(approval, owner, set, window);
    const range: CrossingRange = {
      tenantId: owner.tenantId,
      assignments: set.assignments,
      fromInclusive: window.startInclusive,
      toExclusive: window.endExclusive,
    };
    const exact = await this.exactTotals(
      owner,
      set,
      range,
      window.timePolicyVersion,
      'crossing_window_incomplete',
    );
    if (exact.status === 'unavailable') return unavailable(exact.reason, exact.state);
    const totals = exact.totals;
    const source: Source = {
      perimeterOrBoundaryIds: set.assignments.map((a) => a.boundaryId),
      methodVersion: exact.methodVersion,
      exactness: 'exact_post_cutover',
    };
    const entries = this.fact(
      owner,
      scope,
      'entry_crossings',
      totals.entryCrossings,
      null,
      'good',
      exact.observedAt,
      window,
      source,
    );
    const exits = this.fact(
      owner,
      scope,
      'exit_crossings',
      totals.exitCrossings,
      null,
      'good',
      exact.observedAt,
      window,
      source,
    );
    let reason = this.estimateReason(approved);
    let estimateState: Quality = 'unknown';
    let balance: number | null = null;
    if (!reason && approved?.openingBaseline) {
      const estimateTotals =
        instant(approved.openingBaseline.asOf) > instant(range.fromInclusive)
          ? instant(approved.openingBaseline.asOf) === instant(range.toExclusive)
            ? { ...exact, totals: { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 } }
            : await this.exactTotals(
                owner,
                set,
                { ...range, fromInclusive: approved.openingBaseline.asOf },
                window.timePolicyVersion,
                'crossing_coverage_time_invalid',
              )
          : exact;
      const opening =
        estimateTotals.status === 'unavailable'
          ? estimateTotals
          : await this.openingBalance(owner, set, window, approved);
      if (opening.status === 'unavailable') {
        reason = opening.reason;
        estimateState = opening.state;
      } else {
        // The one aggregate covers precisely the confirmed pair set. No area sums or all-footfall fallback.
        const result = calculateApprovedMallBalance({
          openingBalance: opening.value,
          exteriorCoverageConfirmed: true,
          approvedBoundaryIds: [set.id],
          boundaries: [
            {
              boundaryId: set.id,
              entries:
                estimateTotals.status === 'available' ? estimateTotals.totals.entryCrossings : 0,
              exits:
                estimateTotals.status === 'available' ? estimateTotals.totals.exitCrossings : 0,
            },
          ],
        });
        if (result.status === 'available') balance = result.value;
        else reason = result.reason;
      }
    }
    if (!reason) estimateState = 'good';
    return {
      window,
      entries,
      exits,
      mallEstimate: this.fact(
        owner,
        mallScope,
        'mall_occupancy_estimate',
        balance,
        reason,
        estimateState,
        exact.observedAt,
        window,
        { ...source, methodVersion: 'operator-facts.confirmed-exterior-balance.v1' },
      ),
    };
  }

  /**
   * Current reporting-day facts, retaining an older qualified balance at its own reporting time.
   * The service clock and source cutoff, never a browser timestamp, select those windows.
   */
  async currentCrossings(
    authority: FactReadAuthority,
    request: Target & { boundarySetId: string },
    approval: MallEstimateApproval | null = null,
  ): Promise<{
    window: Window | null;
    latestEntries: OperatorFact;
    latestExits: OperatorFact;
    entries: OperatorFact;
    exits: OperatorFact;
    mallEstimate: OperatorFact;
  }> {
    const owner = this.authority(authority, request);
    this.id(request.boundarySetId);
    const set = owner.boundarySets.find((candidate) => candidate.id === request.boundarySetId);
    if (!set) fail('forbidden');
    const boundaryScope: Scope = { kind: 'boundary', id: set.id, label: set.label };
    const mallScope: Scope = set.scope ?? {
      kind: 'site',
      id: owner.siteId,
      label: owner.siteLabel,
    };
    let window: Window | null = null;
    const unavailable = (reason: string, state: Quality = 'unknown') => ({
      window,
      latestEntries: this.fact(
        owner,
        boundaryScope,
        'entry_crossings',
        null,
        reason,
        state,
        null,
        window,
        null,
      ),
      latestExits: this.fact(
        owner,
        boundaryScope,
        'exit_crossings',
        null,
        reason,
        state,
        null,
        window,
        null,
      ),
      entries: this.fact(
        owner,
        boundaryScope,
        'entry_crossings',
        null,
        reason,
        state,
        null,
        window,
        null,
      ),
      exits: this.fact(
        owner,
        boundaryScope,
        'exit_crossings',
        null,
        reason,
        state,
        null,
        window,
        null,
      ),
      mallEstimate: this.fact(
        owner,
        mallScope,
        'mall_occupancy_estimate',
        null,
        reason,
        state,
        null,
        window,
        null,
      ),
    });
    if (!owner.policy) return unavailable('site_time_policy_missing');
    const now = new Date(this.now()).toISOString();
    try {
      window = businessWindowForInstant(now, owner.policy);
    } catch {
      return unavailable('business_window_unavailable');
    }
    const approved = approval === null ? null : this.approval(approval, owner, set, window);
    let asOf = now;
    let sourceStale = false;
    let dayWithoutProgress: ReturnType<typeof unavailable> | undefined;
    if (this.ports.coverage.latest) {
      try {
        const cutoff = await this.ports.coverage.latest({
          tenantId: owner.tenantId,
          siteId: owner.siteId,
          timePolicyVersion: window.timePolicyVersion,
          assignments: set.assignments.map((assignment) => ({ ...assignment })),
          fromInclusive: window.startInclusive,
          toExclusive: now,
        });
        if (!cutoff || instant(cutoff) > this.now())
          return unavailable('crossing_coverage_missing');
        sourceStale = this.now() - instant(cutoff) > MAX_CURRENT_CROSSING_LAG_MS;
        if (instant(cutoff) <= instant(window.startInclusive)) {
          dayWithoutProgress = unavailable('crossing_coverage_missing');
          // Complete-through is exclusive: a cutoff at 07:00 still belongs to the prior window.
          try {
            window = businessWindowForInstant(new Date(instant(cutoff) - 1).toISOString(), owner.policy);
          } catch {
            return unavailable('business_window_unavailable');
          }
          sourceStale = true;
        }
        asOf = cutoff;
      } catch {
        return unavailable('crossing_coverage_store_unavailable');
      }
    }
    if (now === window.startInclusive) {
      const source: Source = {
        perimeterOrBoundaryIds: set.assignments.map((assignment) => assignment.boundaryId),
        methodVersion: 'operator-facts.empty-business-window.v1',
        exactness: 'exact_post_cutover',
      };
      const entries = this.fact(
        owner,
        boundaryScope,
        'entry_crossings',
        0,
        null,
        'good',
        now,
        window,
        source,
      );
      const exits = this.fact(
        owner,
        boundaryScope,
        'exit_crossings',
        0,
        null,
        'good',
        now,
        window,
        source,
      );
      let reason = this.estimateReason(approved);
      let estimateState: Quality = 'unknown';
      let balance: number | null = null;
      if (!reason && approved?.openingBaseline) {
        const opening = await this.openingBalance(owner, set, window, approved);
        if (opening.status === 'available') balance = opening.value;
        else {
          reason = opening.reason;
          estimateState = opening.state;
        }
      }
      if (!reason) estimateState = 'good';
      return {
        window,
        latestEntries: this.fact(
          owner,
          boundaryScope,
          'entry_crossings',
          null,
          'latest_crossing_missing',
          'unknown',
          null,
          window,
          null,
        ),
        latestExits: this.fact(
          owner,
          boundaryScope,
          'exit_crossings',
          null,
          'latest_crossing_missing',
          'unknown',
          null,
          window,
          null,
        ),
        entries,
        exits,
        mallEstimate: this.fact(
          owner,
          mallScope,
          'mall_occupancy_estimate',
          balance,
          reason,
          estimateState,
          now,
          window,
          { ...source, methodVersion: 'operator-facts.confirmed-exterior-balance.v1' },
        ),
      };
    }
    const range: CrossingRange = {
      tenantId: owner.tenantId,
      assignments: set.assignments.map((assignment) => ({ ...assignment })),
      fromInclusive: window.startInclusive,
      toExclusive: asOf,
    };
    const exact = await this.exactTotals(
      owner,
      set,
      range,
      window.timePolicyVersion,
      'crossing_coverage_time_invalid',
    );
    const latestMovement = await this.latestMovement(owner, set, range, window);
    if (sourceStale) for (const fact of Object.values(latestMovement)) {
      if (fact.status === 'available')
        fact.quality = { state: 'stale', reason: 'crossing_coverage_stale' };
    }
    if (exact.status === 'unavailable') {
      const partial = { ...unavailable(exact.reason, exact.state), ...latestMovement,
        ...(dayWithoutProgress ? { window: dayWithoutProgress.window,
          entries: dayWithoutProgress.entries, exits: dayWithoutProgress.exits } : {}) };
      const baseline = approved?.openingBaseline;
      if (this.estimateReason(approved) || !baseline ||
        instant(baseline.asOf) < instant(window.startInclusive) ||
        instant(baseline.asOf) > instant(asOf)) return partial;
      const estimate = instant(baseline.asOf) === instant(asOf)
        ? { status: 'available' as const, totals: { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 } }
        : await this.exactTotals(
            owner, set, { ...range, fromInclusive: baseline.asOf },
            window.timePolicyVersion, 'crossing_coverage_time_invalid',
          );
      if (estimate.status === 'unavailable') return partial;
      const balance = calculateApprovedMallBalance({
        openingBalance: baseline.value,
        exteriorCoverageConfirmed: true,
        approvedBoundaryIds: [set.id],
        boundaries: [{ boundaryId: set.id,
          entries: estimate.totals.entryCrossings, exits: estimate.totals.exitCrossings }],
      });
      return {
        ...partial,
        mallEstimate: this.fact(
          owner, mallScope, 'mall_occupancy_estimate',
          balance.status === 'available' ? balance.value : null,
          balance.status === 'available' ? sourceStale ? 'crossing_coverage_stale' : null : balance.reason,
          balance.status === 'available' ? sourceStale ? 'stale' : 'good' : 'unknown',
          asOf, window,
          { perimeterOrBoundaryIds: set.assignments.map((assignment) => assignment.boundaryId),
            methodVersion: 'operator-facts.confirmed-exterior-balance.v1',
            exactness: 'exact_post_cutover' },
        ),
      };
    }
    const totals = exact.totals;
    const source: Source = {
      perimeterOrBoundaryIds: set.assignments.map((assignment) => assignment.boundaryId),
      methodVersion: exact.methodVersion,
      exactness: 'exact_post_cutover',
    };
    const totalEntries = this.fact(
      owner,
      boundaryScope,
      'entry_crossings',
      totals.entryCrossings,
      sourceStale ? 'crossing_coverage_stale' : null,
      sourceStale ? 'stale' : 'good',
      exact.observedAt,
      window,
      source,
    );
    const totalExits = this.fact(
      owner,
      boundaryScope,
      'exit_crossings',
      totals.exitCrossings,
      sourceStale ? 'crossing_coverage_stale' : null,
      sourceStale ? 'stale' : 'good',
      exact.observedAt,
      window,
      source,
    );
    let reason = this.estimateReason(approved);
    if (!reason && approved?.openingBaseline &&
      instant(approved.openingBaseline.asOf) > instant(asOf))
      reason = 'opening_baseline_after_read';
    let estimateState: Quality = 'unknown';
    let balance: number | null = null;
    if (!reason && approved?.openingBaseline) {
      const estimateTotals =
        instant(approved.openingBaseline.asOf) > instant(range.fromInclusive)
          ? instant(approved.openingBaseline.asOf) === instant(range.toExclusive)
            ? { ...exact, totals: { acceptedEvents: 0, entryCrossings: 0, exitCrossings: 0 } }
            : await this.exactTotals(
                owner,
                set,
                { ...range, fromInclusive: approved.openingBaseline.asOf },
                window.timePolicyVersion,
                'crossing_coverage_time_invalid',
              )
          : exact;
      const opening =
        estimateTotals.status === 'unavailable'
          ? estimateTotals
          : await this.openingBalance(owner, set, window, approved);
      if (opening.status === 'unavailable') {
        reason = opening.reason;
        estimateState = opening.state;
      } else {
        const result = calculateApprovedMallBalance({
          openingBalance: opening.value,
          exteriorCoverageConfirmed: true,
          approvedBoundaryIds: [set.id],
          boundaries: [
            {
              boundaryId: set.id,
              entries:
                estimateTotals.status === 'available' ? estimateTotals.totals.entryCrossings : 0,
              exits:
                estimateTotals.status === 'available' ? estimateTotals.totals.exitCrossings : 0,
            },
          ],
        });
        if (result.status === 'available') balance = result.value;
        else reason = result.reason;
      }
    }
    if (!reason) {
      estimateState = sourceStale ? 'stale' : 'good';
      if (sourceStale) reason = 'crossing_coverage_stale';
    }
    return {
      window: dayWithoutProgress?.window ?? window,
      ...latestMovement,
      entries: dayWithoutProgress?.entries ?? totalEntries,
      exits: dayWithoutProgress?.exits ?? totalExits,
      mallEstimate: this.fact(
        owner,
        mallScope,
        'mall_occupancy_estimate',
        balance,
        reason,
        estimateState,
        exact.observedAt,
        window,
        { ...source, methodVersion: 'operator-facts.confirmed-exterior-balance.v1' },
      ),
    };
  }

  private async latestMovement(owner: FactReadAuthority, set: BoundarySet, range: CrossingRange, window: Window) {
    const scope: Scope = { kind: 'boundary', id: set.id, label: set.label };
    const missing = (reason: string, state: Quality = 'unknown') => ({
      latestEntries: this.fact(owner, scope, 'entry_crossings', null, reason, state, null, window, null),
      latestExits: this.fact(owner, scope, 'exit_crossings', null, reason, state, null, window, null),
    });
    let latest: LatestCrossingObservation | null;
    try {
      latest = await this.ports.latestCrossing.read(range);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      if (code === 'forbidden') fail('forbidden');
      return missing(code === 'query_limit' ? 'crossing_aggregate_limit' :
        code === 'unsafe_total' ? 'crossing_total_out_of_range' : 'crossing_store_unavailable');
    }
    if (!latest) return missing('latest_crossing_missing');
    if (!latest.range || !Array.isArray(latest.range.assignments) ||
        latest.range.tenantId !== range.tenantId ||
        latest.range.fromInclusive !== range.fromInclusive ||
        latest.range.toExclusive !== range.toExclusive ||
        !samePairs(latest.range.assignments, range.assignments)) fail('scope_mismatch');
    let observedAt: number;
    try {
      observedAt = instant(latest.observedAt);
      this.id(latest.methodVersion);
    } catch {
      return missing('latest_crossing_invalid');
    }
    if (!count(latest.entryDelta) || !count(latest.exitDelta) ||
        observedAt < instant(range.fromInclusive) || observedAt >= instant(range.toExclusive))
      return missing('latest_crossing_invalid');
    // A recent movement needs its own covered suffix, independently of full-day totals or a balance.
    const evidence = await this.exactTotals(owner, set, { ...range, fromInclusive: latest.observedAt },
      window.timePolicyVersion, 'crossing_coverage_time_invalid');
    if (evidence.status === 'unavailable') return missing(evidence.reason, evidence.state);
    const source: Source = { perimeterOrBoundaryIds: set.assignments.map(row => row.boundaryId),
      methodVersion: latest.methodVersion, exactness: 'exact_post_cutover' };
    return {
      latestEntries: this.fact(owner, scope, 'entry_crossings', latest.entryDelta, null, 'good',
        latest.observedAt, window, source),
      latestExits: this.fact(owner, scope, 'exit_crossings', latest.exitDelta, null, 'good',
        latest.observedAt, window, source),
    };
  }

  private estimateReason(approved: MallEstimateApproval | null): string | null {
    return !approved
      ? 'exterior_configuration_missing'
      : !approved.completeExteriorCoverage
        ? 'exterior_coverage_unconfirmed'
        : !approved.nonOverlapping
          ? 'exterior_overlap_unconfirmed'
          : !approved.openingBaseline
            ? 'opening_baseline_missing'
            : null;
  }

  /**
   * Advance the approved opening balance through immutable daily checkpoints derived from the
   * exact ledger. Nothing depends on process memory or rewrites Topology, so restarts retain the
   * same balance after the earlier raw-event range is no longer queryable.
   */
  private async openingBalance(
    owner: FactReadAuthority,
    set: BoundarySet,
    window: Window,
    approved: MallEstimateApproval,
  ): Promise<
    | { status: 'available'; value: number }
    | { status: 'unavailable'; reason: string; state: Quality }
  > {
    const baseline = approved.openingBaseline;
    if (!baseline)
      return { status: 'unavailable', reason: 'opening_baseline_missing', state: 'unknown' };
    const target = instant(window.startInclusive);
    const baselineAt = instant(baseline.asOf);
    if (baselineAt >= target) return { status: 'available', value: baseline.value };
    const scope: ReportingDayCheckpointScope = {
      tenantId: owner.tenantId,
      siteId: owner.siteId,
      boundarySetId: set.id,
      assignments: set.assignments.map((assignment) => ({ ...assignment })),
      timePolicyVersion: window.timePolicyVersion,
      ianaTimezone: owner.policy!.ianaTimezone,
      businessDayStartsAt: owner.policy!.businessDayStartsAt,
      approvalConfirmedBy: approved.confirmedBy,
      approvalConfirmedAt: approved.confirmedAt,
      baselineValue: baseline.value,
      baselineAt: baseline.asOf,
    };
    let cursor = baselineAt;
    let balance = baseline.value;
    try {
      const latest = await this.ports.checkpoints.readLatest(scope, window.startInclusive);
      if (latest) {
        if (!this.validCheckpoint(latest, scope, target, owner.policy!))
          return {
            status: 'unavailable',
            reason: 'reporting_day_checkpoint_invalid',
            state: 'unknown',
          };
        cursor = instant(latest.checkpointAt);
        balance = latest.openingBalance;
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
      return {
        status: 'unavailable',
        reason:
          code === 'late_event'
            ? 'reporting_day_checkpoint_late_event'
            : code === 'content_conflict' || code === 'invalid_input' || code === 'unsafe_total'
              ? 'reporting_day_checkpoint_invalid'
              : 'reporting_day_checkpoint_store_unavailable',
        state: 'unknown',
      };
    }
    if (cursor === target) return { status: 'available', value: balance };

    for (let advance = 0; cursor < target; advance += 1) {
      if (advance >= MAX_CHECKPOINT_ADVANCES_PER_READ)
        return {
          status: 'unavailable',
          reason: 'reporting_day_checkpoint_advance_limit',
          state: 'unknown',
        };
      let priorWindow: Window;
      try {
        priorWindow = businessWindowForInstant(new Date(cursor + 1).toISOString(), {
          ...owner.policy!,
          effectiveFrom: '0000-01-01T00:00:00Z',
        });
      } catch {
        return {
          status: 'unavailable',
          reason: 'business_window_unavailable',
          state: 'unknown',
        };
      }
      if (instant(priorWindow.startInclusive) !== cursor && cursor !== baselineAt) {
        return {
          status: 'unavailable',
          reason: 'reporting_day_checkpoint_invalid',
          state: 'unknown',
        };
      }
      const next = instant(priorWindow.endExclusive);
      if (next > target || next <= cursor) {
        return {
          status: 'unavailable',
          reason: 'reporting_day_checkpoint_invalid',
          state: 'unknown',
        };
      }
      const exact = await this.exactTotals(
        owner,
        set,
        {
          tenantId: owner.tenantId,
          assignments: set.assignments.map((assignment) => ({ ...assignment })),
          fromInclusive: new Date(cursor).toISOString(),
          toExclusive: new Date(next).toISOString(),
        },
        window.timePolicyVersion,
        'crossing_coverage_time_invalid',
      );
      if (exact.status === 'unavailable') return exact;
      const carried = calculateApprovedMallBalance({
        openingBalance: balance,
        exteriorCoverageConfirmed: true,
        approvedBoundaryIds: [set.id],
        boundaries: [
          {
            boundaryId: set.id,
            entries: exact.totals.entryCrossings,
            exits: exact.totals.exitCrossings,
          },
        ],
      });
      if (carried.status === 'unavailable')
        return { status: 'unavailable', reason: carried.reason, state: 'unknown' };
      const checkpoint: ReportingDayCheckpoint = {
        ...scope,
        businessDate: priorWindow.businessDate,
        checkpointAt: new Date(next).toISOString(),
        previousCheckpointAt: new Date(cursor).toISOString(),
        startingBalance: balance,
        openingBalance: carried.value,
        acceptedEvents: exact.totals.acceptedEvents,
        entryCrossings: exact.totals.entryCrossings,
        exitCrossings: exact.totals.exitCrossings,
        evidenceObservedAt: exact.observedAt,
        exactMethodVersion: exact.methodVersion,
      };
      try {
        const sealed = await this.ports.checkpoints.seal(checkpoint);
        if (!this.sameCheckpoint(sealed, checkpoint)) {
          return {
            status: 'unavailable',
            reason: 'reporting_day_checkpoint_invalid',
            state: 'unknown',
          };
        }
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
        return {
          status: 'unavailable',
          reason:
            code === 'late_event'
              ? 'reporting_day_checkpoint_late_event'
              : code === 'content_conflict' || code === 'invalid_input' || code === 'unsafe_total'
                ? 'reporting_day_checkpoint_conflict'
                : 'reporting_day_checkpoint_store_unavailable',
          state: 'unknown',
        };
      }
      cursor = next;
      balance = carried.value;
    }
    return { status: 'available', value: balance };
  }

  private validCheckpoint(
    checkpoint: ReportingDayCheckpoint,
    scope: ReportingDayCheckpointScope,
    target: number,
    policy: SiteBusinessTimePolicy,
  ) {
    try {
      const checkpointAt = instant(checkpoint.checkpointAt);
      const previousAt = instant(checkpoint.previousCheckpointAt);
      const expectedOpening =
        checkpoint.startingBalance + checkpoint.entryCrossings - checkpoint.exitCrossings;
      const completedWindow = businessWindowForInstant(new Date(previousAt + 1).toISOString(), {
        ...policy,
        effectiveFrom: '0000-01-01T00:00:00Z',
      });
      this.id(checkpoint.exactMethodVersion);
      return (
        this.sameCheckpointScope(checkpoint, scope) &&
        checkpointAt > previousAt &&
        previousAt >= instant(scope.baselineAt) &&
        checkpointAt <= target &&
        completedWindow.businessDate === checkpoint.businessDate &&
        (instant(completedWindow.startInclusive) === previousAt ||
          previousAt === instant(scope.baselineAt)) &&
        instant(completedWindow.endExclusive) === checkpointAt &&
        count(checkpoint.startingBalance) &&
        (previousAt !== instant(scope.baselineAt) ||
          checkpoint.startingBalance === scope.baselineValue) &&
        count(checkpoint.openingBalance) &&
        count(checkpoint.acceptedEvents) &&
        count(checkpoint.entryCrossings) &&
        count(checkpoint.exitCrossings) &&
        count(expectedOpening) &&
        expectedOpening === checkpoint.openingBalance &&
        (checkpoint.acceptedEvents !== 0 ||
          (checkpoint.entryCrossings === 0 && checkpoint.exitCrossings === 0))
      );
    } catch {
      return false;
    }
  }

  private sameCheckpoint(left: ReportingDayCheckpoint, right: ReportingDayCheckpoint): boolean {
    return (
      this.sameCheckpointScope(left, right) &&
      left.checkpointAt === right.checkpointAt &&
      left.previousCheckpointAt === right.previousCheckpointAt &&
      left.businessDate === right.businessDate &&
      left.startingBalance === right.startingBalance &&
      left.openingBalance === right.openingBalance &&
      left.acceptedEvents === right.acceptedEvents &&
      left.entryCrossings === right.entryCrossings &&
      left.exitCrossings === right.exitCrossings &&
      left.evidenceObservedAt === right.evidenceObservedAt &&
      left.exactMethodVersion === right.exactMethodVersion
    );
  }

  private sameCheckpointScope(
    left: ReportingDayCheckpointScope,
    right: ReportingDayCheckpointScope,
  ): boolean {
    return (
      left.tenantId === right.tenantId &&
      left.siteId === right.siteId &&
      left.boundarySetId === right.boundarySetId &&
      samePairs(left.assignments, right.assignments) &&
      left.timePolicyVersion === right.timePolicyVersion &&
      left.ianaTimezone === right.ianaTimezone &&
      left.businessDayStartsAt === right.businessDayStartsAt &&
      left.approvalConfirmedBy === right.approvalConfirmedBy &&
      left.approvalConfirmedAt === right.approvalConfirmedAt &&
      left.baselineValue === right.baselineValue &&
      left.baselineAt === right.baselineAt
    );
  }

  private async exactTotals(
    owner: FactReadAuthority,
    set: BoundarySet,
    requested: CrossingRange,
    timePolicyVersion: number,
    incompleteReason: 'crossing_window_incomplete' | 'crossing_coverage_time_invalid',
  ): Promise<ExactRangeResult> {
    const from = instant(requested.fromInclusive);
    const to = instant(requested.toExclusive);
    if (to <= from) fail('invalid_input');
    const sliceCount = Math.ceil((to - from) / this.limits.maxCrossingRangeMs);
    if (!Number.isSafeInteger(sliceCount) || sliceCount > MAX_REPORTING_WINDOW_SLICES)
      return { status: 'unavailable', reason: 'crossing_aggregate_limit', state: 'unknown' };
    const readAt = this.now();
    const methods = new Set<string>();
    let observedAt = requested.fromInclusive;
    let observedTime = from;
    let acceptedEvents = 0;
    let entryCrossings = 0;
    let exitCrossings = 0;

    for (let cursor = from; cursor < to; ) {
      const end = Math.min(to, cursor + this.limits.maxCrossingRangeMs);
      const range: CrossingRange = {
        tenantId: owner.tenantId,
        assignments: set.assignments.map((assignment) => ({ ...assignment })),
        fromInclusive: new Date(cursor).toISOString(),
        toExclusive: new Date(end).toISOString(),
      };
      let evidence: CrossingEvidence | null;
      try {
        evidence = await this.ports.coverage.read({
          ...range,
          assignments: range.assignments.map((assignment) => ({ ...assignment })),
          siteId: owner.siteId,
          timePolicyVersion,
        });
      } catch {
        return {
          status: 'unavailable',
          reason: 'crossing_coverage_store_unavailable',
          state: 'unknown',
        };
      }
      if (!evidence)
        return { status: 'unavailable', reason: 'crossing_coverage_missing', state: 'unknown' };
      const evidenceRange = evidence.range;
      if (
        !evidenceRange ||
        !evidenceRange.tenantId ||
        !evidence.siteId ||
        !Array.isArray(evidenceRange.assignments)
      )
        return {
          status: 'unavailable',
          reason: 'crossing_coverage_scope_missing',
          state: 'unknown',
        };
      this.pairs(evidenceRange.assignments);
      if (
        evidenceRange.tenantId !== owner.tenantId ||
        evidence.siteId !== owner.siteId ||
        evidence.timePolicyVersion !== timePolicyVersion ||
        !samePairs(evidenceRange.assignments, range.assignments) ||
        evidenceRange.fromInclusive !== range.fromInclusive ||
        evidenceRange.toExclusive !== range.toExclusive
      )
        fail('scope_mismatch');
      if (!quality(evidence.quality))
        return { status: 'unavailable', reason: 'crossing_coverage_invalid', state: 'unknown' };
      if (evidence.quality !== 'good')
        return {
          status: 'unavailable',
          reason: `crossing_coverage_${evidence.quality}`,
          state: evidence.quality,
        };
      let evidenceObserved: number;
      let completeThrough: number;
      try {
        evidenceObserved = instant(evidence.observedAt);
        completeThrough = instant(evidence.completeThrough);
        this.id(evidence.methodVersion);
      } catch {
        return { status: 'unavailable', reason: 'crossing_coverage_invalid', state: 'unknown' };
      }
      if (
        evidenceObserved > readAt ||
        completeThrough > readAt ||
        evidenceObserved > completeThrough ||
        evidenceObserved < cursor
      )
        return {
          status: 'unavailable',
          reason: 'crossing_coverage_time_invalid',
          state: 'unknown',
        };
      if (completeThrough < end)
        return {
          status: 'unavailable',
          reason: incompleteReason,
          state: incompleteReason === 'crossing_window_incomplete' ? 'incomplete' : 'unknown',
        };
      let totals: ExactTotals;
      try {
        totals = await this.ports.crossings.totals(
          {
            tenantId: owner.tenantId,
            allowedAssignments: range.assignments.map((assignment) => ({ ...assignment })),
          },
          { ...range, assignments: range.assignments.map((assignment) => ({ ...assignment })) },
        );
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
        if (code === 'forbidden') fail('forbidden');
        return {
          status: 'unavailable',
          reason:
            code === 'query_limit'
              ? 'crossing_aggregate_limit'
              : code === 'unsafe_total'
                ? 'crossing_total_out_of_range'
                : 'crossing_store_unavailable',
          state: 'unknown',
        };
      }
      if (
        !totals ||
        !count(totals.acceptedEvents) ||
        !count(totals.entryCrossings) ||
        !count(totals.exitCrossings) ||
        (totals.acceptedEvents === 0 && (totals.entryCrossings !== 0 || totals.exitCrossings !== 0))
      )
        return { status: 'unavailable', reason: 'crossing_totals_invalid', state: 'unknown' };
      const nextAccepted = acceptedEvents + totals.acceptedEvents;
      const nextEntries = entryCrossings + totals.entryCrossings;
      const nextExits = exitCrossings + totals.exitCrossings;
      if (!count(nextAccepted) || !count(nextEntries) || !count(nextExits))
        return { status: 'unavailable', reason: 'crossing_total_out_of_range', state: 'unknown' };
      acceptedEvents = nextAccepted;
      entryCrossings = nextEntries;
      exitCrossings = nextExits;
      methods.add(evidence.methodVersion);
      if (evidenceObserved >= observedTime) {
        observedTime = evidenceObserved;
        observedAt = evidence.observedAt;
      }
      cursor = end;
    }
    return {
      status: 'available',
      totals: { acceptedEvents, entryCrossings, exitCrossings },
      observedAt,
      methodVersion:
        methods.size === 1 ? [...methods][0] : 'operator-facts.composed-exact-coverage.v1',
    };
  }

  private approval(
    input: MallEstimateApproval,
    owner: FactReadAuthority,
    set: BoundarySet,
    window: Window,
  ): MallEstimateApproval {
    this.id(input.confirmedBy);
    this.id(input.boundarySetId);
    this.pairs(input.assignments);
    if (
      input.source !== 'operator_confirmed' ||
      typeof input.completeExteriorCoverage !== 'boolean' ||
      typeof input.nonOverlapping !== 'boolean' ||
      instant(input.confirmedAt) > this.now()
    )
      fail('invalid_input');
    if (
      input.tenantId !== owner.tenantId ||
      input.siteId !== owner.siteId ||
      input.timePolicyVersion !== window.timePolicyVersion ||
      input.boundarySetId !== set.id ||
      !samePairs(input.assignments, set.assignments)
    )
      fail('scope_mismatch');
    if (
      input.openingBaseline !== null &&
      (!input.openingBaseline || !count(input.openingBaseline.value))
    )
      fail('invalid_input');
    if (input.openingBaseline) {
      const baselineAt = instant(input.openingBaseline.asOf);
      if (baselineAt >= instant(window.endExclusive) || baselineAt > this.now() || !owner.policy)
        fail('scope_mismatch');
      try {
        businessWindowForInstant(new Date(baselineAt).toISOString(), owner.policy);
      } catch (error) {
        if (error instanceof FactQueryError) throw error;
        fail('scope_mismatch');
      }
    }
    return {
      ...input,
      assignments: input.assignments.map((a) => ({ ...a })),
      openingBaseline: input.openingBaseline ? { ...input.openingBaseline } : null,
    };
  }
  private authority(input: FactReadAuthority, request: Target): FactReadAuthority {
    this.id(input.tenantId);
    this.id(input.siteId);
    this.id(input.siteLabel);
    this.id(request.tenantId);
    this.id(request.siteId);
    if (input.tenantId !== request.tenantId || input.siteId !== request.siteId) fail('forbidden');
    if (
      !Array.isArray(input.areas) ||
      input.areas.length > this.limits.maxNamedScopes ||
      !Array.isArray(input.boundarySets) ||
      input.boundarySets.length > this.limits.maxNamedScopes
    )
      fail('invalid_input');
    const areaIds = new Set<string>(),
      setIds = new Set<string>(),
      boundaryCameras = new Map<string, string>();
    for (const a of input.areas) {
      this.id(a.cameraId);
      this.id(a.areaId);
      this.id(a.label);
      if (a.effectiveFrom !== undefined) instant(a.effectiveFrom);
      if (a.measurementV2) {
        this.id(a.measurementV2.measurementBindingId);
        this.id(a.measurementV2.bindingRevisionId);
        this.id(a.measurementV2.bindingHash);
        if (!Number.isSafeInteger(a.measurementV2.projectionSeq) || a.measurementV2.projectionSeq <= 0)
          fail('invalid_input');
      }
      if (a.calibrationVersion !== undefined || a.calibrationId !== undefined) {
        if (!Number.isSafeInteger(a.calibrationVersion) || a.calibrationVersion! <= 0)
          fail('invalid_input');
        this.id(a.calibrationId);
      }
      if (areaIds.has(a.areaId)) fail('invalid_input');
      areaIds.add(a.areaId);
    }
    for (const s of input.boundarySets) {
      this.id(s.id);
      this.id(s.label);
      this.pairs(s.assignments);
      if (setIds.has(s.id)) fail('invalid_input');
      setIds.add(s.id);
      for (const a of s.assignments) {
        if (boundaryCameras.has(a.boundaryId) && boundaryCameras.get(a.boundaryId) !== a.cameraId)
          fail('invalid_input');
        boundaryCameras.set(a.boundaryId, a.cameraId);
      }
    }
    let policy: SiteBusinessTimePolicy | null = null;
    if (input.policy !== null) {
      const parsed = SiteBusinessTimePolicySchema.safeParse(input.policy);
      if (!parsed.success) fail('invalid_policy');
      policy = parsed.data;
      if (policy.tenantId !== input.tenantId || policy.siteId !== input.siteId)
        fail('scope_mismatch');
    }
    return {
      ...input,
      policy,
      areas: input.areas.map((a) => ({ ...a })),
      boundarySets: input.boundarySets.map((s) => ({
        ...s,
        assignments: s.assignments.map((a) => ({ ...a })),
      })),
    };
  }
  private pairs(assignments: readonly CrossingAssignment[]) {
    if (
      !Array.isArray(assignments) ||
      !assignments.length ||
      assignments.length > this.limits.maxAssignments
    )
      fail('invalid_input');
    const boundaries = new Set<string>();
    for (const a of assignments) {
      if (!a) fail('invalid_input');
      this.id(a.cameraId);
      this.id(a.boundaryId);
      if (boundaries.has(a.boundaryId)) fail('invalid_input');
      boundaries.add(a.boundaryId);
    }
  }
  private id(value: unknown) {
    if (
      typeof value !== 'string' ||
      !value ||
      value !== value.trim() ||
      /[\u0000-\u001f\u007f]/.test(value) ||
      /[\uD800-\uDFFF]/u.test(value) ||
      Buffer.byteLength(value, 'utf8') > this.limits.maxIdentityBytes
    )
      fail('invalid_input');
  }
  private now() {
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail('invalid_input');
    return now.getTime();
  }
  private fact(
    owner: FactReadAuthority,
    scope: Scope,
    metric: OperatorFact['metric'],
    value: number | null,
    reason: string | null,
    state: Quality,
    observedAt: string | null,
    window: Window | null,
    source: Source | null,
  ): OperatorFact {
    return OperatorFactSchema.parse({
      responseVersion: 'operator.fact.v1',
      contractVersion: 2,
      tenantId: owner.tenantId,
      metric,
      unit: metric.endsWith('_crossings') ? 'crossings' : 'people',
      calculation: metric === 'mall_occupancy_estimate' ? 'entry_exit_balance' : 'direct_reading',
      scope,
      observedAt,
      businessDate: window?.businessDate ?? null,
      timezone: window?.timezone ?? null,
      timePolicyVersion: window?.timePolicyVersion ?? null,
      quality: { state, ...(reason ? { reason } : {}) },
      source,
      ...(value === null
        ? { status: 'unavailable', value: null, reason }
        : { status: 'available', value }),
    });
  }
}
