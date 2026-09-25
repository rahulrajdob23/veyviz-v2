import { OperatorFactSchema, type OperatorFact } from '@veyviz/contracts/dist/operator-facts';

export type AreaHistoryPoint = {
  changeId: string;
  perimeterId: string;
  cameraId: string;
  siteId: string;
  observedAt: string;
  count: number;
  observationConflict: boolean;
};

export type DashboardStatsData = {
  areas: OperatorFact[];
  points: AreaHistoryPoint[];
  siteEstimateHistory?: {
    readAt: string;
    current: OperatorFact;
    points: { observedAt: string; value: number | null }[];
    truncated: boolean;
  };
};

export type DashboardStatsFrame = Record<string, unknown> & {
  kind: string;
  subscriptionId: string;
  generation: number;
  streamEpoch: string;
  deliverySeq: number;
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

export function parseDashboardStatsFrame(raw: unknown): DashboardStatsFrame | null {
  if (
    !record(raw) ||
    raw.protocolVersion !== 1 ||
    typeof raw.kind !== 'string' ||
    typeof raw.subscriptionId !== 'string' ||
    !raw.subscriptionId ||
    !Number.isSafeInteger(raw.generation) ||
    (raw.generation as number) < 1 ||
    typeof raw.streamEpoch !== 'string' ||
    !raw.streamEpoch ||
    !Number.isSafeInteger(raw.deliverySeq) ||
    (raw.deliverySeq as number) < 0 ||
    typeof raw.emittedAt !== 'string' ||
    !Number.isFinite(Date.parse(raw.emittedAt))
  )
    return null;
  return raw as DashboardStatsFrame;
}

export function parseDashboardStatsPayload(
  section: unknown,
  payload: unknown,
  siteId: string,
): Partial<DashboardStatsData> | null {
  if (!record(payload)) return null;
  if (section === 'areas' && Array.isArray(payload.areas) && payload.areas.length <= 200) {
    const parsed = OperatorFactSchema.array().safeParse(payload.areas);
    if (
      !parsed.success ||
      parsed.data.some(
        (fact) =>
          fact.metric !== 'area_people_count' || !['named_area', 'floor'].includes(fact.scope.kind),
      )
    )
      return null;
    return { areas: parsed.data };
  }
  if (section === 'area-history' && Array.isArray(payload.points) && payload.points.length <= 500) {
    const points: AreaHistoryPoint[] = [];
    for (const value of payload.points) {
      if (
        !record(value) ||
        typeof value.changeId !== 'string' ||
        !value.changeId ||
        typeof value.perimeterId !== 'string' ||
        typeof value.cameraId !== 'string' ||
        value.siteId !== siteId ||
        typeof value.observedAt !== 'string' ||
        !Number.isFinite(Date.parse(value.observedAt)) ||
        !Number.isSafeInteger(value.count) ||
        (value.count as number) < 0 ||
        typeof value.observationConflict !== 'boolean'
      )
        return null;
      points.push(value as AreaHistoryPoint);
    }
    return { points };
  }
  if (section === 'site-estimate-history' && Array.isArray(payload.points) && payload.points.length <= 500) {
    const current = OperatorFactSchema.safeParse(payload.current);
    if (
      !current.success ||
      current.data.metric !== 'mall_occupancy_estimate' ||
      !['site', 'mall'].includes(current.data.scope.kind) ||
      (current.data.scope.kind === 'site' && current.data.scope.id !== siteId) ||
      typeof payload.readAt !== 'string' ||
      !Number.isFinite(Date.parse(payload.readAt)) ||
      typeof payload.truncated !== 'boolean' ||
      (current.data.observedAt !== null && Date.parse(current.data.observedAt) > Date.parse(payload.readAt))
    ) return null;
    const points: { observedAt: string; value: number | null }[] = [];
    for (const value of payload.points) {
      if (
        !record(value) ||
        typeof value.observedAt !== 'string' ||
        !Number.isFinite(Date.parse(value.observedAt)) ||
        Date.parse(value.observedAt) > Date.parse(payload.readAt) ||
        !(value.value === null || (Number.isSafeInteger(value.value) && (value.value as number) >= 0)) ||
        (points.length > 0 && Date.parse(value.observedAt) <= Date.parse(points.at(-1)!.observedAt))
      ) return null;
      points.push({ observedAt: value.observedAt, value: value.value as number | null });
    }
    return { siteEstimateHistory: { readAt: payload.readAt, current: current.data, points, truncated: payload.truncated } };
  }
  return null;
}
