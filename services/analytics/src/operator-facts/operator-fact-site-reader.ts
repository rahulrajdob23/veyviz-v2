import {
  OperatorSiteFactSnapshotSchema,
  businessWindowForInstant,
  type OperatorFactCurrentRequest,
  type OperatorSiteFactSnapshot,
} from '@veyviz/contracts/dist/operator-facts';
import {
  FactQueryCore,
  type FactQueryLimits,
  type FactQueryPorts,
  type FactReadAuthority,
  type MallEstimateApproval,
} from './fact-query-core';

export type OperatorFactOwnerSnapshot = {
  authority: FactReadAuthority;
  approvals: MallEstimateApproval[];
};

/**
 * The implementation must read Topology's saved site, named-area, boundary-set and approval
 * records. A request body is never an implementation of this port.
 */
export type OperatorFactConfigurationOwner = Pick<FactQueryPorts, 'coverage'> & {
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
  ) {}

  async current(input: OperatorFactCurrentRequest): Promise<OperatorSiteFactSnapshot> {
    const request = this.request(input);
    const ownerSnapshot = await this.configurationOwner.read(request);
    if (!ownerSnapshot || !sameTarget(ownerSnapshot, request)) {
      throw new Error('Operator fact owner returned a mismatched customer or site');
    }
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
    const core = new FactQueryCore(
      {
        direct: this.dataOwner.direct,
        crossings: this.dataOwner.crossings,
        latestCrossing: this.dataOwner.latestCrossing,
        checkpoints: this.dataOwner.checkpoints,
        coverage: this.configurationOwner.coverage,
      },
      this.limits,
      this.clock,
    );
    const areaFacts = await Promise.all(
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
      input.allowedCameraIds.length > this.limits.maxAssignments ||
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
