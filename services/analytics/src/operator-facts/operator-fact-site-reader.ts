import {
  OperatorSiteFactSnapshotSchema,
  businessWindowForInstant,
  type OperatorFactCurrentRequest,
  type OperatorSiteFactSnapshot,
} from '@veyviz/contracts/dist/operator-facts';
import {
  FactQueryCore,
  type BoundarySet,
  type FactQueryLimits,
  type FactQueryPorts,
  type FactReadAuthority,
  type MallEstimateApproval,
} from './fact-query-core';
import {
  MongoOccupancyCorrectionStore,
  OccupancyCorrectionError,
  correctionConfigurationHash,
  type CorrectionTarget,
  type OccupancyCorrectionInput,
  type OccupancyCorrection,
} from './occupancy-correction.store';
import { historyRequestProfile } from './history-request-profile';

export type OperatorFactOwnerSnapshot = {
  authority: FactReadAuthority;
  approvals: MallEstimateApproval[];
};

/**
 * The implementation must read Topology's saved site, named-area, boundary-set and approval
 * records. A request body is never an implementation of this port.
 */
export type OperatorFactConfigurationOwner = {
  coverage: FactQueryPorts['coverage'] & { forRead?(): FactQueryPorts['coverage'] };
  read(request: OperatorFactCurrentRequest): Promise<OperatorFactOwnerSnapshot>;
};

export type OperatorFactDataOwner = Pick<
  FactQueryPorts,
  'direct' | 'crossings' | 'latestCrossing' | 'checkpoints'
>;

function sameTarget(
  snapshot: OperatorFactOwnerSnapshot,
  request: OperatorFactCurrentRequest,
): boolean {
  return (
    snapshot.authority.tenantId === request.tenantId &&
    snapshot.authority.siteId === request.siteId &&
    snapshot.approvals.every(
      (approval) => approval.tenantId === request.tenantId && approval.siteId === request.siteId,
    )
  );
}

/** One read path for Dashboard, Analytics and Reports. */
export class OperatorFactSiteReader {
  constructor(
    private readonly configurationOwner: OperatorFactConfigurationOwner,
    private readonly dataOwner: OperatorFactDataOwner,
    private readonly limits: FactQueryLimits,
    private readonly clock: () => Date = () => new Date(),
    private readonly corrections?: MongoOccupancyCorrectionStore,
  ) {}

  async current(
    input: OperatorFactCurrentRequest,
    coverage?: FactQueryPorts['coverage'],
    readContext?: { ownerSnapshot: OperatorFactOwnerSnapshot; includeAreas?: false },
  ): Promise<OperatorSiteFactSnapshot> {
    return historyRequestProfile.total('current', () => this.readCurrent(input, coverage, readContext));
  }

  private async readCurrent(
    input: OperatorFactCurrentRequest,
    coverage?: FactQueryPorts['coverage'],
    readContext?: { ownerSnapshot: OperatorFactOwnerSnapshot; includeAreas?: false },
  ): Promise<OperatorSiteFactSnapshot> {
    const request = this.request(input);
    if (readContext?.ownerSnapshot) historyRequestProfile.count('config_snapshot_reuse');
    // Internal history context is loaded by the owner, never accepted through HTTP/RPC input.
    const ownerSnapshot = readContext?.ownerSnapshot ?? await this.configurationOwner.read(request);
    if (!ownerSnapshot || !sameTarget(ownerSnapshot, request)) {
      throw new Error('Operator fact owner returned a mismatched customer or site');
    }
    if (
      ownerSnapshot.authority.areas.length > this.limits.maxNamedScopes ||
      ownerSnapshot.authority.boundarySets.length > this.limits.maxNamedScopes
    )
      throw new Error('Operator fact scope limit exceeded');
    const allowed =
      request.allowedCameraIds === undefined ? null : new Set(request.allowedCameraIds);
    const authority: FactReadAuthority = {
      ...ownerSnapshot.authority,
      areas: ownerSnapshot.authority.areas.filter(
        (area) => allowed === null || allowed.has(area.cameraId),
      ),
      // A partly visible exterior set cannot support a whole-site estimate. Omitting it also
      // prevents a restricted viewer learning totals from cameras they cannot access.
      boundarySets: ownerSnapshot.authority.boundarySets.filter(
        (set) => allowed === null || set.assignments.every((item) => allowed.has(item.cameraId)),
      ),
    };
    const approvals = ownerSnapshot.approvals.filter((approval) =>
      authority.boundarySets.some((set) => set.id === approval.boundarySetId),
    );
    if (this.corrections) {
      for (const set of authority.boundarySets) {
        let latest: OccupancyCorrection | null;
        try {
          latest = await this.corrections.latest({ ...request, boundarySetId: set.id });
        } catch {
          // A correction-store outage must not suppress unrelated direct observations.
          const previous = approvals.findIndex((item) => item.boundarySetId === set.id);
          if (previous >= 0) approvals.splice(previous, 1);
          continue;
        }
        const correction = this.correctionApproval(
          authority, set, latest,
          approvals.find((item) => item.boundarySetId === set.id) ?? null,
        );
        if (correction) {
          const previous = approvals.findIndex((item) => item.boundarySetId === set.id);
          if (previous >= 0) approvals.splice(previous, 1);
          approvals.push(correction);
        }
      }
    }
    const core = new FactQueryCore(
      {
        direct: this.dataOwner.direct,
        crossings: this.dataOwner.crossings,
        latestCrossing: this.dataOwner.latestCrossing,
        checkpoints: this.dataOwner.checkpoints,
        coverage: coverage ?? this.configurationOwner.coverage.forRead?.() ??
          this.configurationOwner.coverage,
      },
      this.limits,
      this.clock,
    );
    const areaFacts = readContext?.includeAreas === false ? [] : await Promise.all(
      authority.areas.map((area) =>
        core.directArea(authority, {
          tenantId: authority.tenantId,
          siteId: authority.siteId,
          cameraId: area.cameraId,
          areaId: area.areaId,
        }),
      ),
    );
    const boundaries = await Promise.all(
      authority.boundarySets.map(async (set) => {
        const result = await core.currentCrossings(
          authority,
          {
            tenantId: authority.tenantId,
            siteId: authority.siteId,
            boundarySetId: set.id,
          },
          approvals.find((approval) => approval.boundarySetId === set.id) ?? null,
        );
        return {
          boundarySetId: set.id,
          label: set.label,
          latestActivity: { entries: result.latestEntries, exits: result.latestExits },
          businessDayTotals: { entries: result.entries, exits: result.exits },
          mallOccupancyEstimate: result.mallEstimate,
        };
      }),
    );
    const reportingTime = this.reportingTime(authority);
    return OperatorSiteFactSnapshotSchema.parse({
      responseVersion: 'operator.site-facts.v1',
      tenantId: authority.tenantId,
      siteId: authority.siteId,
      siteLabel: authority.siteLabel,
      reportingTime,
      areas: areaFacts,
      boundaries,
    });
  }

  private configurationVersion(authority: FactReadAuthority, set: BoundarySet) {
    return correctionConfigurationHash([
      authority.tenantId,
      authority.siteId,
      set.id,
      set.configurationVersion ?? null,
      set.scope?.kind ?? 'site',
      set.scope?.id ?? authority.siteId,
      [...set.assignments].map((a) => [a.cameraId, a.boundaryId]).sort(),
    ]);
  }

  private correctionApproval(
    authority: FactReadAuthority,
    set: BoundarySet,
    latest: OccupancyCorrection | null,
    base: MallEstimateApproval | null = null,
  ): MallEstimateApproval | null {
    if (
      !latest ||
      !authority.policy ||
      latest.configurationVersion !== this.configurationVersion(authority, set)
    )
      return null;
    if (base?.openingBaseline) {
      const times = [
        base.openingBaseline.asOf, base.confirmedAt, latest.effectiveAt, latest.recordedAt,
      ].map(Date.parse);
      if (times.some((time) => !Number.isFinite(time)) ||
          times[2] < times[0] || times[3] < times[1]) return null;
    }
    const structuralApproval = base !== null && base.tenantId === authority.tenantId &&
      base.siteId === authority.siteId && base.boundarySetId === set.id &&
      base.timePolicyVersion === authority.policy.version &&
      base.assignments.length === set.assignments.length &&
      set.assignments.every((item) => base.assignments.some((approved) =>
        approved.cameraId === item.cameraId && approved.boundaryId === item.boundaryId));
    return {
      tenantId: authority.tenantId,
      siteId: authority.siteId,
      boundarySetId: set.id,
      source: 'operator_confirmed',
      confirmedBy: latest.actor,
      confirmedAt: latest.recordedAt,
      timePolicyVersion: authority.policy.version,
      assignments: set.assignments,
      // Verifying one balance is not proof of complete or non-overlapping live coverage.
      completeExteriorCoverage: structuralApproval && base!.completeExteriorCoverage,
      nonOverlapping: structuralApproval && base!.nonOverlapping,
      openingBaseline: { value: latest.value, asOf: latest.effectiveAt },
    };
  }

  private async correctionOwner(input: CorrectionTarget) {
    const request = this.request(input);
    const snapshot = await this.configurationOwner.read(request);
    if (!sameTarget(snapshot, request))
      throw new Error('Operator fact owner returned a mismatched customer or site');
    const set = snapshot.authority.boundarySets.find((item) => item.id === input.boundarySetId);
    if (
      !set ||
      (request.allowedCameraIds &&
        set.assignments.some((a) => !request.allowedCameraIds!.includes(a.cameraId)))
    )
      throw new Error('Forbidden correction scope');
    if (!set.configurationVersion) throw new Error('Correction configuration version unavailable');
    if (!this.corrections) throw new Error('Correction store unavailable');
    return { request, authority: snapshot.authority, set, approvals: snapshot.approvals };
  }

  async correctionContext(input: CorrectionTarget) {
    const { authority, set } = await this.correctionOwner(input);
    const latest = await this.corrections!.latest(input);
    return {
      configurationVersion: this.configurationVersion(authority, set),
      revision: latest?.revision ?? 0,
      latest,
    };
  }

  async correct(input: OccupancyCorrectionInput) {
    const { authority, set, approvals } = await this.correctionOwner(input);
    const validText = (value: unknown, max: number) =>
      typeof value === 'string' &&
      value.length > 0 &&
      value === value.trim() &&
      value.length <= max &&
      !/[\u0000-\u001f\u007f]/.test(value);
    if (
      !validText(input.correctionId, 128) ||
      !validText(input.actor, 256) ||
      !validText(input.reason, 1000) ||
      !validText(input.evidence, 2000) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0 ||
      !Number.isSafeInteger(input.value) ||
      input.value < 0 ||
      typeof input.effectiveAt !== 'string' ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(input.effectiveAt) ||
      !Number.isFinite(Date.parse(input.effectiveAt)) ||
      new Date(input.effectiveAt).toISOString() !== input.effectiveAt ||
      Date.parse(input.effectiveAt) > this.clock().getTime()
    )
      throw new OccupancyCorrectionError('invalid_input');
    if (input.configurationVersion !== this.configurationVersion(authority, set))
      throw new OccupancyCorrectionError('revision_conflict');
    // Read the previous balance at the correction instant, never substitute today's balance.
    const latest = await this.corrections!.latest(input);
    const priorApproval =
      this.correctionApproval(
        authority, set, latest,
        approvals.find((item) => item.boundarySetId === set.id) ?? null,
      ) ??
      approvals.find((item) => item.boundarySetId === set.id) ??
      null;
    const core = new FactQueryCore(
      { ...this.dataOwner, coverage: this.configurationOwner.coverage },
      this.limits,
      () => new Date(input.effectiveAt),
    );
    let previousBalance: number | null = null;
    try {
      const previous = (await core.currentCrossings(authority, input, priorApproval)).mallEstimate;
      if (previous.status === 'available') previousBalance = previous.value;
    } catch {
      // Earlier policy or evidence may be unavailable; that uncertainty is part of the audit record.
    }
    return this.corrections!.append(input, previousBalance);
  }

  private reportingTime(authority: FactReadAuthority) {
    if (!authority.policy) {
      return {
        status: 'unavailable' as const,
        ianaTimezone: null,
        businessDayStartsAt: null,
        window: null,
        reason: 'site_time_policy_missing',
      };
    }
    try {
      const window = businessWindowForInstant(this.now(), authority.policy);
      return {
        status: 'available' as const,
        ianaTimezone: authority.policy.ianaTimezone,
        businessDayStartsAt: authority.policy.businessDayStartsAt,
        window: {
          businessDate: window.businessDate,
          startInclusive: window.startInclusive,
          endExclusive: window.endExclusive,
          timezone: window.timezone,
          timePolicyVersion: window.timePolicyVersion,
        },
      };
    } catch {
      return {
        status: 'unavailable' as const,
        ianaTimezone: null,
        businessDayStartsAt: null,
        window: null,
        reason: 'business_window_unavailable',
      };
    }
  }

  private request(input: OperatorFactCurrentRequest): OperatorFactCurrentRequest {
    const id = (value: unknown) => {
      if (
        typeof value !== 'string' ||
        !value ||
        value !== value.trim() ||
        Buffer.byteLength(value, 'utf8') > this.limits.maxIdentityBytes
      )
        throw new Error('Invalid operator fact target');
      return value;
    };
    const tenantId = id(input?.tenantId);
    const siteId = id(input?.siteId);
    if (input.allowedCameraIds === undefined) return { tenantId, siteId };
    if (
      !Array.isArray(input.allowedCameraIds) ||
      input.allowedCameraIds.length > Math.max(256, this.limits.maxAssignments) ||
      new Set(input.allowedCameraIds).size !== input.allowedCameraIds.length
    )
      throw new Error('Invalid operator fact camera scope');
    return {
      tenantId,
      siteId,
      allowedCameraIds: input.allowedCameraIds.map(id),
    };
  }

  private now(): string {
    const now = this.clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
      throw new Error('Invalid operator fact clock');
    return now.toISOString();
  }
}
