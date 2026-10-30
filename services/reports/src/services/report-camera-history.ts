export type ReportCameraHistoryDimension = 'connectivity' | 'recording' | 'tamper';
export type ReportCameraHistoryState = 'online' | 'offline' | 'available' | 'unavailable' | 'suspected' | 'confirmed' | 'clear' | 'unknown';
export type ReportCameraHistoryScope = { tenantId: string; siteId: string; cameraIds: string[]; from: number; to: number };
export type ReportCameraHistoryEvent = {
  id: string; tenantId: string; siteId: string; cameraId: string;
  dimension: ReportCameraHistoryDimension; kind: 'transition' | 'detection';
  at: number; state: ReportCameraHistoryState; endAt?: number;
  source: string; ruleVersion?: string; closeReason?: string; lifecycle?: 'open' | 'closed';
};
/** A coverage interval is the owner's assertion of a complete transition log, not a detection span. */
export type ReportCameraHistoryCoverage = {
  cameraId: string; dimension: ReportCameraHistoryDimension; from: number; to: number;
  stateAtStart: ReportCameraHistoryState; source: string;
};
export type ReportCameraHistoryInterval = { from: number; to: number; state: ReportCameraHistoryState };
export type ReportCameraHistory = {
  schemaVersion: 'report.camera-history.v1'; scope: ReportCameraHistoryScope; capturedAt: string;
  status: 'available' | 'partial' | 'unavailable'; rejectedEvents: number; limitations: string[];
  cameras: Array<{ cameraId: string; dimensions: Array<{
    dimension: ReportCameraHistoryDimension; knownMs: number; unknownMs: number;
    durationsMs: Partial<Record<ReportCameraHistoryState, number>>;
    intervals: ReportCameraHistoryInterval[];
    detections: Array<{ id: string; from: number; to: number; state: ReportCameraHistoryState;
      lifecycle: 'open' | 'closed' | 'unknown'; clippedStart: boolean; clippedEnd: boolean;
      source: string; ruleVersion?: string; closeReason?: string }>;
  }> }>;
};

const dimensions: ReportCameraHistoryDimension[] = ['connectivity', 'recording', 'tamper'];
const states: Record<ReportCameraHistoryDimension, ReportCameraHistoryState[]> = {
  connectivity: ['online', 'offline', 'unknown'], recording: ['available', 'unavailable', 'unknown'],
  tamper: ['suspected', 'confirmed', 'clear', 'unknown'],
};
const validTime = (value: number) => Number.isFinite(value) && value >= 0;

export function buildReportCameraHistory(input: {
  scope: ReportCameraHistoryScope; capturedAt: string; events: ReportCameraHistoryEvent[];
  coverage?: ReportCameraHistoryCoverage[];
}): ReportCameraHistory {
  const { scope } = input;
  if (!scope.tenantId || !scope.siteId || !validTime(scope.from) || !validTime(scope.to) || scope.to <= scope.from ||
      !Number.isFinite(Date.parse(input.capturedAt)) || scope.cameraIds.some(id => !id)) {
    throw new Error('Valid camera-history scope and capture time required');
  }
  const allowed = new Set(scope.cameraIds);
  const events = new Map<string, ReportCameraHistoryEvent>();
  const conflicting = new Set<string>();
  let rejectedEvents = 0;
  for (const event of input.events) {
    if (!event.id || event.tenantId !== scope.tenantId || !allowed.has(event.cameraId) ||
        (scope.siteId !== 'all' && event.siteId !== scope.siteId) || !event.siteId ||
        !dimensions.includes(event.dimension) || !states[event.dimension].includes(event.state) ||
        !['transition', 'detection'].includes(event.kind) || !validTime(event.at) || !event.source ||
        (event.lifecycle !== undefined && !['open', 'closed'].includes(event.lifecycle)) ||
        (event.endAt !== undefined && (!validTime(event.endAt) || event.endAt < event.at))) {
      rejectedEvents++; continue;
    }
    const previous = events.get(event.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(event)) {
      conflicting.add(event.id); rejectedEvents++; continue;
    }
    events.set(event.id, event);
  }
  for (const id of conflicting) events.delete(id);
  const coverage = (input.coverage ?? []).filter(row => allowed.has(row.cameraId) &&
    dimensions.includes(row.dimension) && states[row.dimension].includes(row.stateAtStart) &&
    validTime(row.from) && validTime(row.to) && row.to > row.from && Boolean(row.source));
  const cameras = [...allowed].sort().map(cameraId => ({ cameraId,
    dimensions: dimensions.map(dimension => {
      const selected = [...events.values()].filter(event => event.cameraId === cameraId && event.dimension === dimension);
      const transitions = selected.filter(event => event.kind === 'transition').sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
      const timeline: Array<{ at: number; state: ReportCameraHistoryState }> = [];
      for (const transition of transitions) {
        const previous = timeline[timeline.length - 1];
        if (previous?.at === transition.at) {
          if (previous.state !== transition.state) previous.state = 'unknown';
        } else timeline.push({ at: transition.at, state: transition.state });
      }
      const stateAt = (window: ReportCameraHistoryCoverage, at: number): ReportCameraHistoryState => {
        let low = 0, high = timeline.length - 1, latest = -1;
        while (low <= high) {
          const middle = Math.floor((low + high) / 2);
          if (timeline[middle].at <= at) { latest = middle; low = middle + 1; }
          else high = middle - 1;
        }
        return latest >= 0 && timeline[latest].at >= window.from ? timeline[latest].state : window.stateAtStart;
      };
      const windows = coverage.filter(row => row.cameraId === cameraId && row.dimension === dimension && row.from < scope.to && row.to > scope.from);
      const boundaries = [...new Set([scope.from, scope.to,
        ...windows.flatMap(row => [Math.max(scope.from, row.from), Math.min(scope.to, row.to)]),
        ...transitions.filter(row => row.at > scope.from && row.at < scope.to).map(row => row.at),
      ])].sort((a, b) => a - b);
      const intervals: ReportCameraHistoryInterval[] = [];
      const durationsMs: Partial<Record<ReportCameraHistoryState, number>> = {};
      let unknownMs = 0;
      for (let index = 0; index < boundaries.length - 1; index++) {
        const from = boundaries[index], to = boundaries[index + 1];
        const candidates = windows.filter(row => row.from <= from && row.to >= to).map(row => stateAt(row, from));
        const unique = new Set(candidates);
        const state: ReportCameraHistoryState = unique.size === 1 ? candidates[0] : 'unknown';
        const previous = intervals[intervals.length - 1];
        if (previous?.state === state && previous.to === from) previous.to = to;
        else intervals.push({ from, to, state });
        if (state === 'unknown') unknownMs += to - from;
        else durationsMs[state] = (durationsMs[state] ?? 0) + to - from;
      }
      const detections = selected.filter(event => event.kind === 'detection' && event.at < scope.to &&
        (event.endAt ?? event.at) >= scope.from).map(event => ({
          id: event.id, from: Math.max(scope.from, event.at), to: Math.min(scope.to, event.endAt ?? event.at),
          state: event.state, lifecycle: event.lifecycle ?? ('unknown' as const),
          clippedStart: event.at < scope.from, clippedEnd: (event.endAt ?? event.at) > scope.to,
          source: event.source,
          ...(event.ruleVersion ? { ruleVersion: event.ruleVersion } : {}),
          ...(event.closeReason ? { closeReason: event.closeReason } : {}),
        })).sort((a, b) => a.from - b.from || a.id.localeCompare(b.id));
      return { dimension, knownMs: scope.to - scope.from - unknownMs, unknownMs, durationsMs, intervals, detections };
    }),
  }));
  const all = cameras.flatMap(camera => camera.dimensions);
  const known = all.some(row => row.knownMs > 0);
  const detected = all.some(row => row.detections.length > 0);
  const incomplete = all.some(row => row.unknownMs > 0) || rejectedEvents > 0;
  return { schemaVersion: 'report.camera-history.v1', scope: { ...scope, cameraIds: [...allowed].sort() },
    capturedAt: input.capturedAt, status: !known && !detected ? 'unavailable' : incomplete ? 'partial' : 'available',
    rejectedEvents, cameras,
    limitations: [
      ...(incomplete ? ['Continuous camera history is incomplete; unknown time is not counted as online, offline or tampered.'] : []),
      ...(detected ? ['Detection spans describe retained observations, not continuous condition duration.'] : []),
      ...(rejectedEvents ? ['Invalid or conflicting history records were excluded.'] : []),
    ],
  };
}
