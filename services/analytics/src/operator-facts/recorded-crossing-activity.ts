import { businessWindowForDate, businessWindowForInstant } from '@veyviz/contracts/dist/operator-facts';
import type { ExactCrossingAdapterConfig } from '../operator-first/exact-crossing-bridge-adapter';
import type { OperatorFactConfigurationOwner } from './operator-fact-site-reader';
import type { MongoCrossingProgressStore } from './crossing-progress.store';

export const RECORDED_CROSSING_ACTIVITY_READER = 'RECORDED_CROSSING_ACTIVITY_READER';
type Request = { tenantId: string; siteId: string; allowedCameraIds?: string[] };
/** Recorded observations are separate from complete, verified reporting-day totals. */
export class RecordedCrossingActivityReader {
  constructor(private readonly configuration: Pick<OperatorFactConfigurationOwner, 'read'>,
    private readonly progress: Pick<MongoCrossingProgressStore, 'recorded' | 'latest'> & Partial<Pick<MongoCrossingProgressStore, 'forRead'>>,
    private readonly config: ExactCrossingAdapterConfig, private readonly clock: () => Date = () => new Date()) {}

  async read(request: Request, range: string = 'day') {
    const unavailable = (reason: string) => ({ responseVersion: 'analytics.recorded-crossings.v1' as const,
      status: 'unavailable' as const, tenantId: request.tenantId, siteId: request.siteId, reason });
    const owner = await this.configuration.read(request);
    if (owner.authority.tenantId !== request.tenantId || owner.authority.siteId !== request.siteId ||
      !owner.authority.policy || this.config.contractVersion !== 2 || !['day', 'week', 'month'].includes(range))
      return unavailable('recorded_configuration_unavailable');
    const policy = owner.authority.policy;
    const sets = owner.authority.boundarySets.filter(set => (set.scope ? set.scope.kind === 'site' && set.scope.id === request.siteId : set.id === `site:${request.siteId}`));
    if (sets.length !== 1) return unavailable('recorded_site_scope_unavailable');
    const set = sets[0], approved = owner.approvals.find(item => item.boundarySetId === set.id);
    if (!approved || approved.tenantId !== request.tenantId || approved.siteId !== request.siteId || !approved.completeExteriorCoverage || !approved.nonOverlapping ||
      approved.timePolicyVersion !== policy.version || approved.assignments.length !== set.assignments.length ||
      !set.assignments.every(pair => approved.assignments.some(other => pair.cameraId === other.cameraId && pair.boundaryId === other.boundaryId)) ||
      !set.assignments.length || set.assignments.length > this.config.limits.maxAssignments ||
      new Set(set.assignments.map(pair => JSON.stringify(pair))).size !== set.assignments.length ||
      (request.allowedCameraIds && set.assignments.some(pair => !request.allowedCameraIds!.includes(pair.cameraId))))
      return unavailable('recorded_site_scope_unavailable');
    const accesses = set.assignments.map(pair => {
      const matches = this.config.assignments.filter(item => item.tenantId === request.tenantId &&
        item.canonicalCameraId === pair.cameraId && item.boundaryId === pair.boundaryId);
      return matches.length === 1 ? { tenantId: request.tenantId, publisherId: matches[0].publisherId,
        activeProducerGeneration: matches[0].publisherGeneration, cameraId: pair.cameraId, boundaryId: pair.boundaryId,
        allowedContractVersions: matches[0].allowedContractVersions } : null;
    });
    if (accesses.some(access => !access)) return unavailable('recorded_source_unavailable');
    const progress = this.progress.forRead?.() ?? this.progress;
    const cutoffs = await Promise.all(accesses.map(access => progress.latest(access!, request.siteId)));
    if (cutoffs.some(cutoff => !cutoff || !Number.isFinite(Date.parse(cutoff)))) return unavailable('recorded_source_unavailable');
    const now = this.clock().toISOString(), currentWindow = businessWindowForInstant(now, policy);
    const days = range === 'week' ? 6 : range === 'month' ? 29 : 0;
    const firstDate = new Date(Date.parse(currentWindow.businessDate + 'T00:00:00.000Z') - days * 86400000).toISOString().slice(0, 10);
    // Calendar boundaries may precede approval; the actual read is clamped to effectiveFrom.
    const calendarPolicy = { ...policy, effectiveFrom: '1970-01-01T00:00:00.000Z' };
    // Resolve calendar/DST boundaries once per selected reporting day, never per observation.
    const windows = range === 'day' ? [currentWindow] : Array.from({ length: days + 1 }, (_, index) =>
      businessWindowForDate(new Date(Date.parse(firstDate + 'T00:00:00.000Z') + index * 86400000).toISOString().slice(0, 10), calendarPolicy));
    const calendarWindows = windows.map(window => ({ window, start: Date.parse(window.startInclusive), end: Date.parse(window.endExclusive) }));
    const requestedFrom = windows[0].startInclusive;
    const from = Math.max(Date.parse(requestedFrom), Date.parse(policy.effectiveFrom));
    const to = Math.min(Date.parse(now), ...cutoffs.map(cutoff => Date.parse(cutoff!)));
    if (from >= to) return unavailable('no_recorded_crossings');
    const buckets = new Map<string, { fromInclusive: string; toExclusive: string; label: string; entries: number; exits: number }>();
    let entries = 0, exits = 0, observations = 0, complete = from === Date.parse(requestedFrom);
    const format = new Intl.DateTimeFormat('en-GB', { timeZone: policy.ianaTimezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (const access of accesses) {
      for (let start = from; start < to; start += this.config.limits.maxRangeMs) {
        const end = Math.min(to, start + this.config.limits.maxRangeMs);
        const recorded = await progress.recorded(access!, { fromInclusive: new Date(start).toISOString(), toExclusive: new Date(end).toISOString() }, request.siteId);
        if (!recorded) return unavailable('recorded_evidence_unavailable');
        complete = complete && recorded.complete;
        for (const row of recorded.records) {
          if (++observations > this.config.limits.maxAggregateEvents) return unavailable('recorded_history_limit');
          entries += row.entryDelta; exits += row.exitDelta;
          if (!Number.isSafeInteger(entries) || !Number.isSafeInteger(exits)) return unavailable('recorded_count_invalid');
          const at = Date.parse(row.observedAt), selected = calendarWindows.find(window => at >= window.start && at < window.end);
          if (!selected) return unavailable('recorded_evidence_unavailable');
          const { window } = selected;
          const first = range === 'day' ? selected.start + Math.floor((at - selected.start) / 3600000) * 3600000 : selected.start;
          const last = range === 'day' ? first + 3600000 : selected.end;
          const key = new Date(Math.max(from, first)).toISOString();
          const bucket = buckets.get(key) ?? { fromInclusive: key, toExclusive: new Date(Math.min(to, last)).toISOString(),
            label: range === 'day' ? format.format(new Date(first)) : window.businessDate, entries: 0, exits: 0 };
          bucket.entries += row.entryDelta; bucket.exits += row.exitDelta; buckets.set(key, bucket);
        }
      }
    }
    if (!observations) return unavailable('no_recorded_crossings');
    return { responseVersion: 'analytics.recorded-crossings.v1' as const, status: 'available' as const,
      tenantId: request.tenantId, siteId: request.siteId, fromInclusive: new Date(from).toISOString(), toExclusive: new Date(to).toISOString(),
      timezone: policy.ianaTimezone, observedAt: new Date(to).toISOString(), coverage: complete ? 'complete' as const : 'partial' as const,
      entries, exits, buckets: [...buckets.values()].sort((a, b) => a.fromInclusive.localeCompare(b.fromInclusive)) };
  }
}
