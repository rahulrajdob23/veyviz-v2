import type {
  OperatorFact,
  OperatorFactCurrentRequest,
} from '@veyviz/contracts/dist/operator-facts';
import type {
  ExactCrossingLedger,
  CrossingAssignment,
} from '../operator-first/exact-crossing-ledger';
import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import {
  correctionConfigurationHash,
  MongoOccupancyCorrectionStore,
} from './occupancy-correction.store';
import type { OperatorFactConfigurationOwner } from './operator-fact-site-reader';
import type { OperatorFactSiteReader } from './operator-fact-site-reader';
import { CrossingCoverageOwner } from './crossing-coverage.owner';

export type SiteEstimateHistoryRequest = OperatorFactCurrentRequest & {
  from: string;
  to: string;
  limit: number;
};
export type SiteEstimateHistoryResponse = {
  tenantId: string;
  siteId: string;
  readAt: string;
  current: OperatorFact;
  points: { observedAt: string; value: number | null }[];
  truncated: boolean;
};

const instant = (value: string) => {
  const time = Date.parse(value);
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) ||
    !Number.isFinite(time) ||
    new Date(time).toISOString() !== value
  )
    throw new Error('Invalid site estimate history time');
  return time;
};
const samePairs = (left: readonly CrossingAssignment[], right: readonly CrossingAssignment[]) =>
  left.length === right.length &&
  left.every((item) =>
    right.some((other) => item.cameraId === other.cameraId && item.boundaryId === other.boundaryId),
  );

/** Bounded, qualified history of one currently approved whole-site exterior set. */
export class SiteEstimateHistoryReader {
  constructor(
    private readonly currentReader: Pick<OperatorFactSiteReader, 'current'>,
    private readonly configurationOwner: OperatorFactConfigurationOwner,
    private readonly corrections: MongoOccupancyCorrectionStore,
    private readonly ledger: Pick<ExactCrossingLedger, 'list' | 'totals'>,
    private readonly coverage: CrossingCoverageOwner,
    private readonly config: ExactCrossingAdapterConfig,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async read(input: SiteEstimateHistoryRequest): Promise<SiteEstimateHistoryResponse> {
    const from = instant(input.from),
      to = instant(input.to);
    if (from > to || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > 500)
      throw new Error('Invalid site estimate history range');
    const request = {
      tenantId: input.tenantId,
      siteId: input.siteId,
      ...(input.allowedCameraIds ? { allowedCameraIds: input.allowedCameraIds } : {}),
    };
    const coverage = this.coverage.forRead?.() ?? this.coverage;
    const snapshot = await this.currentReader.current(request, coverage);
    const candidates = snapshot.boundaries.filter(
      (boundary) =>
        boundary.mallOccupancyEstimate.scope.kind === 'site' &&
        boundary.mallOccupancyEstimate.scope.id === input.siteId,
    );
    if (candidates.length !== 1) throw new Error('Site estimate scope unavailable');
    const selected = candidates[0];
    const current = selected.mallOccupancyEstimate;
    const readAt = this.clock().toISOString();
    const empty = (truncated = false): SiteEstimateHistoryResponse => ({
      tenantId: input.tenantId,
      siteId: input.siteId,
      readAt,
      current,
      points: [],
      truncated,
    });
    const historical =
      current.status === 'unavailable' &&
      (current.reason === 'crossing_coverage_stale' ||
        current.reason === 'crossing_coverage_missing');
    if (
      (!historical && (current.status !== 'available' || !current.observedAt)) ||
      (current.observedAt && instant(current.observedAt) > instant(readAt)) ||
      this.config.contractVersion !== 2
    )
      return empty();
    const owner = await this.configurationOwner.read(request);
    const set = owner.authority.boundarySets.find((row) => row.id === selected.boundarySetId);
    const approved = owner.approvals.find((row) => row.boundarySetId === selected.boundarySetId);
    if (
      owner.authority.tenantId !== input.tenantId ||
      owner.authority.siteId !== input.siteId ||
      !set ||
      !approved ||
      !owner.authority.policy ||
      (set.scope && (set.scope.kind !== 'site' || set.scope.id !== input.siteId)) ||
      (request.allowedCameraIds &&
        set.assignments.some((row) => !request.allowedCameraIds!.includes(row.cameraId))) ||
      approved.tenantId !== input.tenantId ||
      approved.siteId !== input.siteId ||
      !approved.completeExteriorCoverage ||
      !approved.nonOverlapping ||
      approved.timePolicyVersion !== current.timePolicyVersion ||
      !samePairs(approved.assignments, set.assignments)
    )
      return empty();
    const correction = await this.corrections.latest({ ...request, boundarySetId: set.id });
    const configurationVersion = correctionConfigurationHash([
      input.tenantId,
      input.siteId,
      set.id,
      set.configurationVersion ?? null,
      set.scope?.kind ?? 'site',
      set.scope?.id ?? input.siteId,
      [...set.assignments].map((row) => [row.cameraId, row.boundaryId]).sort(),
    ]);
    let baseline = approved.openingBaseline;
    if (correction?.configurationVersion === configurationVersion) {
      const times = baseline
        ? [baseline.asOf, approved.confirmedAt, correction.effectiveAt, correction.recordedAt].map(
            Date.parse,
          )
        : [];
      if (
        !baseline ||
        (times.every(Number.isFinite) && times[2] >= times[0] && times[3] >= times[1])
      )
        baseline = { value: correction.value, asOf: correction.effectiveAt };
    }
    if (!baseline) return empty();
    const baselineAt = baseline.asOf;
    let cutoff = current.observedAt;
    if (historical) {
      try {
        cutoff = await coverage.latest({
          tenantId: input.tenantId,
          siteId: input.siteId,
          timePolicyVersion: current.timePolicyVersion!,
          assignments: set.assignments.map((row) => ({ ...row })),
          fromInclusive: baselineAt,
          toExclusive: readAt,
        });
      } catch {
        return empty(true);
      }
    }
    if (!cutoff || instant(baselineAt) >= instant(cutoff) || instant(cutoff) > instant(readAt))
      return empty();
    if (from > instant(cutoff)) return empty();
    // A live fact proves its own balance. A stopped feed must prove the saved baseline-to-cutoff
    // coverage below before reconstructing that balance from the ledger.
    const windowStart = new Date(
      Math.max(from, instant(baselineAt), instant(cutoff) - this.config.limits.maxRangeMs),
    ).toISOString();
    const shortened = windowStart > input.from;
    const range = {
      tenantId: input.tenantId,
      assignments: set.assignments.map((row) => ({ ...row })),
      fromInclusive: windowStart,
      toExclusive: cutoff,
    };
    const events: Awaited<ReturnType<ExactCrossingLedger['list']>>['items'] = [];
    let cursor: string | undefined;
    while (windowStart < cutoff) {
      const page = await this.ledger.list(
        { tenantId: input.tenantId, allowedAssignments: range.assignments },
        { ...range, pageSize: this.config.limits.maxPageSize, ...(cursor ? { cursor } : {}) },
      );
      events.push(...page.items);
      if (events.length > this.config.limits.maxAggregateEvents) return empty(true);
      cursor = page.nextCursor ?? undefined;
      if (!cursor) break;
    }
    let times: string[] | null;
    try {
      times =
        windowStart < cutoff
          ? await coverage.times({
              ...range,
              siteId: input.siteId,
              timePolicyVersion: current.timePolicyVersion!,
            })
          : [];
    } catch {
      return empty(true);
    }
    if (!times) return empty();
    const timeline = [...new Set([...times, ...events.map((event) => event.observedAt), cutoff])]
      .filter((time) => time >= windowStart && time <= cutoff)
      .sort();
    let netEntries = 0,
      netExits = 0;
    for (const event of events) {
      netEntries += event.entryDelta;
      netExits += event.exitDelta;
      if (!Number.isSafeInteger(netEntries) || !Number.isSafeInteger(netExits)) return empty();
    }
    let balance = historical ? baseline.value : current.value! - netEntries + netExits;
    if (historical) {
      // Verify the saved source progress from the approved baseline before using old crossings.
      // ponytail: bounded to 31 range reads; a durable balance checkpoint is needed for older baselines.
      if (Math.ceil((instant(cutoff) - instant(baselineAt)) / this.config.limits.maxRangeMs) > 31)
        return empty(true);
      for (let start = instant(baselineAt); start < instant(cutoff); ) {
        const end = Math.min(start + this.config.limits.maxRangeMs, instant(cutoff));
        const part = {
          ...range,
          fromInclusive: new Date(start).toISOString(),
          toExclusive: new Date(end).toISOString(),
        };
        try {
          if (
            !(await coverage.read({
              ...part,
              siteId: input.siteId,
              timePolicyVersion: current.timePolicyVersion!,
            }))
          )
            return empty();
          if (start < instant(windowStart)) {
            const totals = await this.ledger.totals(
              { tenantId: input.tenantId, allowedAssignments: range.assignments },
              { ...part, toExclusive: new Date(Math.min(end, instant(windowStart))).toISOString() },
            );
            balance += totals.entryCrossings - totals.exitCrossings;
            if (!Number.isSafeInteger(balance) || balance < 0) return empty();
          }
        } catch {
          return empty(true);
        }
        start = end;
      }
    }
    if (!Number.isSafeInteger(balance) || balance < 0) return empty();
    if (windowStart === baselineAt && balance !== baseline.value) return empty();
    let index = 0;
    const qualified: SiteEstimateHistoryResponse['points'] = [];
    if (windowStart === baselineAt && baselineAt >= input.from && baselineAt <= input.to)
      qualified.push({ observedAt: baselineAt, value: balance });
    for (const time of timeline) {
      if (time === baselineAt && windowStart === baselineAt) {
        if (events.some((event) => event.observedAt === baselineAt)) return empty();
        continue;
      }
      let entries = 0,
        exits = 0;
      while (index < events.length && events[index].observedAt <= time) {
        entries += events[index].entryDelta;
        exits += events[index].exitDelta;
        if (!Number.isSafeInteger(entries) || !Number.isSafeInteger(exits)) return empty();
        index++;
      }
      const next = balance + entries - exits;
      if (!Number.isSafeInteger(next) || next < 0) return empty();
      balance = next;
      if (time >= input.from && time <= input.to)
        qualified.push({ observedAt: time, value: balance });
    }
    if (index !== events.length || (!historical && balance !== current.value)) return empty();
    if (qualified.length <= input.limit) return { ...empty(shortened), points: qualified };
    const points =
      input.limit === 1
        ? [qualified[qualified.length - 1]]
        : Array.from(
            { length: input.limit },
            (_, index) =>
              qualified[Math.floor((index * (qualified.length - 1)) / (input.limit - 1))],
          );
    return { ...empty(true), points };
  }
}
