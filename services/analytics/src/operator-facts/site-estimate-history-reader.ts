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
import { historyRequestProfile } from './history-request-profile';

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
    return historyRequestProfile.run({ from: input.from, to: input.to, limit: input.limit },
      () => this.readHistory(input, from, to));
  }

  private async readHistory(input: SiteEstimateHistoryRequest, from: number, to: number): Promise<SiteEstimateHistoryResponse> {
    const request = {
      tenantId: input.tenantId,
      siteId: input.siteId,
      ...(input.allowedCameraIds ? { allowedCameraIds: input.allowedCameraIds } : {}),
    };
    const coverage = this.coverage.forRead?.() ?? this.coverage;
    const owner = await this.configurationOwner.read(request);
    const snapshot = await this.currentReader.current(request, coverage, {
      ownerSnapshot: owner, includeAreas: false,
    });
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
    const configurationVersion = correctionConfigurationHash([
      input.tenantId,
      input.siteId,
      set.id,
      set.configurationVersion ?? null,
      set.scope?.kind ?? 'site',
      set.scope?.id ?? input.siteId,
      [...set.assignments].map((row) => [row.cameraId, row.boundaryId]).sort(),
    ]);
    const end = new Date(Math.min(to, instant(readAt), current.observedAt ? instant(current.observedAt) : Infinity)).toISOString();
    if (input.from >= end) return empty();
    historyRequestProfile.count('correction_history_queries');
    const history = await historyRequestProfile.phase('correction_history', () => this.corrections.history({ ...request, boundarySetId: set.id }, {
      configurationVersion, fromInclusive: input.from, toInclusive: end, limit: 32,
    }));
    historyRequestProfile.count('correction_history_items', history.items.length);
    const anchors = [...(approved.openingBaseline ? [approved.openingBaseline] : [])];
    for (const correction of history.items) {
      if (correction.configurationVersion !== configurationVersion) return empty();
      if (approved.openingBaseline && (correction.effectiveAt < approved.openingBaseline.asOf ||
        !Number.isFinite(Date.parse(approved.confirmedAt)) || correction.recordedAt < approved.confirmedAt)) continue;
      anchors.push({ value: correction.value, asOf: correction.effectiveAt });
    }
    anchors.sort((left, right) => left.asOf.localeCompare(right.asOf));
    const distinct = anchors.filter((anchor, index) => anchor.asOf !== anchors[index + 1]?.asOf);
    const windowStart = new Date(Math.max(from, instant(end) - this.config.limits.maxRangeMs)).toISOString();
    const access = { tenantId: input.tenantId, allowedAssignments: set.assignments };
    const baseRange = { tenantId: input.tenantId, assignments: set.assignments.map((row) => ({ ...row })) };
    const evidence = { siteId: input.siteId, timePolicyVersion: current.timePolicyVersion! };
    const qualified: SiteEstimateHistoryResponse['points'] = [];
    let truncated = history.truncated || windowStart > input.from, reads = 0, eventCount = 0;
    for (let anchorIndex = 0; anchorIndex < distinct.length; anchorIndex++) {
      const anchor = distinct[anchorIndex];
      const target = [end, distinct[anchorIndex + 1]?.asOf, history.nextEffectiveAt].filter((time): time is string => !!time).sort()[0];
      const start = anchor.asOf > windowStart ? anchor.asOf : windowStart;
      if (start >= target) continue;
      if (!Number.isSafeInteger(anchor.value) || anchor.value < 0) return empty();
      let balance = anchor.value, cutoff = target;
      const live = current.status === 'available' && target === current.observedAt && anchorIndex === distinct.length - 1;
      if (!live) {
        let at = anchor.asOf;
        while (at < start) {
          if (++reads > 31) { truncated = true; break; }
          const through = new Date(Math.min(instant(start), instant(at) + this.config.limits.maxRangeMs)).toISOString();
          const part = { ...baseRange, fromInclusive: at, toExclusive: through };
          if (await coverage.contiguousThrough({ ...part, ...evidence }) !== through) break;
          const totals = await this.ledger.totals(access, part);
          balance += totals.entryCrossings - totals.exitCrossings;
          if (!Number.isSafeInteger(balance) || balance < 0) return empty();
          at = through;
        }
        if (at < start) continue;
        if (++reads > 31) { truncated = true; break; }
        const through = await coverage.contiguousThrough({ ...baseRange, ...evidence, fromInclusive: start, toExclusive: target });
        if (!through || through <= start || through > target) continue;
        cutoff = through;
      }
      const range = { ...baseRange, fromInclusive: start, toExclusive: cutoff };
      const events: Awaited<ReturnType<ExactCrossingLedger['list']>>['items'] = [];
      let cursor: string | undefined;
      do {
        const page = await this.ledger.list(access, { ...range, pageSize: this.config.limits.maxPageSize, ...(cursor ? { cursor } : {}) });
        events.push(...page.items);eventCount += page.items.length;
        if (eventCount > this.config.limits.maxAggregateEvents) return empty(true);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      const times = await coverage.times({ ...range, ...evidence });
      if (!times) continue;
      if (live) {
        let entries = 0, exits = 0;
        for (const event of events) {
          entries += event.entryDelta;exits += event.exitDelta;
          if (!Number.isSafeInteger(entries) || !Number.isSafeInteger(exits)) return empty();
        }
        balance = current.value! - entries + exits;
      }
      if (!Number.isSafeInteger(balance) || balance < 0 || (start === anchor.asOf && balance !== anchor.value)) return empty();
      const points: SiteEstimateHistoryResponse['points'] = [];
      if (start === anchor.asOf) points.push({ observedAt: start, value: balance });
      const correctionBoundary = cutoff === target &&
        (target === distinct[anchorIndex + 1]?.asOf || target === history.nextEffectiveAt);
      const timeline = [...new Set([...times, ...events.map((event) => event.observedAt), cutoff])]
        .filter((time) => time >= start && time <= cutoff && (!correctionBoundary || time < cutoff)).sort();
      let index = 0;
      for (const time of timeline) {
        if (time === anchor.asOf) {
          if (events.some((event) => event.observedAt === time)) return empty();
          continue;
        }
        let entries = 0, exits = 0;
        while (index < events.length && events[index].observedAt <= time) {
          entries += events[index].entryDelta;exits += events[index].exitDelta;index++;
          if (!Number.isSafeInteger(entries) || !Number.isSafeInteger(exits)) return empty();
        }
        balance += entries - exits;
        if (!Number.isSafeInteger(balance) || balance < 0) return empty();
        points.push({ observedAt: time, value: balance });
      }
      if (index !== events.length || (live && balance !== current.value)) return empty();
      if (correctionBoundary) points.push({ observedAt: cutoff, value: null });
      if (points.some((point) => point.value !== null)) {
        if (qualified.length && qualified[qualified.length - 1].value === null) qualified.pop();
        // The consumer requires unique increasing timestamps, including explicit gap separators.
        while (qualified.length && instant(points[0].observedAt) - instant(qualified[qualified.length - 1].observedAt) <= 1) {
          qualified.pop();truncated = true;
        }
        if (qualified.length) qualified.push({ observedAt: new Date(instant(qualified[qualified.length - 1].observedAt) + 1).toISOString(), value: null });
        qualified.push(...points);
      }
    }
    if (qualified.length <= input.limit) return { ...empty(truncated), points: qualified };
    if (input.limit === 1) return { ...empty(true), points: qualified.filter((point) => point.value !== null).slice(-1) };
    const required = new Set<number>([0, qualified.length - 1]);
    qualified.forEach((point, index) => {
      if (point.value === null) { required.add(index);if (index) required.add(index - 1);if (index + 1 < qualified.length) required.add(index + 1); }
      const previous = qualified[index - 1];
      if (previous && previous.value !== null && point.value !== null &&
          (previous.value === 0) !== (point.value === 0)) {
        required.add(index - 1);required.add(index);
      }
    });
    // A contiguous suffix retains every transition and gap within its timestamped coverage.
    if (required.size > input.limit) return { ...empty(true), points: qualified.slice(-input.limit) };
    const buckets = Math.floor((input.limit - required.size) / 2);
    for (let bucket = 0; bucket < buckets; bucket++) {
      const start = Math.floor(bucket * qualified.length / buckets);
      const end = Math.floor((bucket + 1) * qualified.length / buckets);
      let min: number | undefined, max: number | undefined;
      for (let index = start; index < end; index++) {
        const value = qualified[index].value;
        if (value === null) continue;
        if (min === undefined || value < qualified[min].value!) min = index;
        if (max === undefined || value > qualified[max].value!) max = index;
      }
      if (min !== undefined) required.add(min);
      if (max !== undefined) required.add(max);
    }
    const remaining = qualified.map((_, index) => index).filter((index) => !required.has(index));
    const slots = input.limit - required.size;
    for (let index = 0; index < slots; index++) {
      required.add(remaining[slots === 1 ? Math.floor((remaining.length - 1) / 2) :
        Math.floor(index * (remaining.length - 1) / (slots - 1))]);
    }
    return { ...empty(true), points: [...required].sort((left, right) => left - right).map((index) => qualified[index]) };
  }
}
