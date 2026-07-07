import type { CameraSample, DashboardHistory } from '@veyviz/shared';
import { timelineConfig } from '@veyviz/shared';

export type OccupancyHistoryEvent = {
  cameraId: string;
  floorId: string;
  zoneId?: string | null;
  peopleCount: number;
  ts: number;
};

export function normalizeHistoryId(value?: string | null) {
  return value?.trim().toLowerCase() ?? '';
}

export function bucketTimestamp(ts: number, bucketMs: number) {
  if (!Number.isFinite(ts) || ts <= 0) {
    return Date.now();
  }
  if (!Number.isFinite(bucketMs) || bucketMs <= 0) {
    return Math.trunc(ts);
  }
  return Math.floor(ts / bucketMs) * bucketMs;
}

export function appendBucketedSample(
  series: CameraSample[],
  ts: number,
  value: number,
  windowMs: number,
  bucketMs: number,
) {
  const bucketTs = bucketTimestamp(ts, bucketMs);
  const nextValue = Number.isFinite(value) && value > 0 ? value : 0;
  const last = series[series.length - 1];

  if (last && last.ts === bucketTs) {
    last.value = nextValue;
  } else {
    series.push({ ts: bucketTs, value: nextValue });
  }

  const cutoff = bucketTs - Math.max(0, windowMs);
  while (series.length && series[0].ts < cutoff) {
    series.shift();
  }
}

export function buildDashboardHistory(
  events: OccupancyHistoryEvent[],
): DashboardHistory {
  const mallSeries: CameraSample[] = [];
  const floorSeriesMap = new Map<string, CameraSample[]>();
  const zoneSeriesMap = new Map<string, CameraSample[]>();
  const cameraSeriesMap = new Map<string, CameraSample[]>();

  const cameraCounts = new Map<string, number>();
  const cameraFloors = new Map<string, string>();
  const cameraZones = new Map<string, string>();
  const floorTotals = new Map<string, number>();
  const zoneTotals = new Map<string, number>();
  let mallTotal = 0;

  events.forEach((event) => {
    const cameraId = normalizeHistoryId(event.cameraId);
    const floorId = normalizeHistoryId(event.floorId);
    const zoneId = normalizeHistoryId(event.zoneId);
    const peopleCount =
      Number.isFinite(event.peopleCount) && event.peopleCount > 0
        ? event.peopleCount
        : 0;

    if (!cameraId || !floorId || !Number.isFinite(event.ts) || event.ts <= 0) {
      return;
    }

    const prevValue = cameraCounts.get(cameraId);
    const prevFloor = cameraFloors.get(cameraId);
    const prevZone = cameraZones.get(cameraId);

    if (prevValue !== undefined) {
      mallTotal -= prevValue;
      if (prevFloor) {
        floorTotals.set(
          prevFloor,
          Math.max(0, (floorTotals.get(prevFloor) ?? 0) - prevValue),
        );
      }
      if (prevZone) {
        zoneTotals.set(
          prevZone,
          Math.max(0, (zoneTotals.get(prevZone) ?? 0) - prevValue),
        );
      }
    }

    cameraCounts.set(cameraId, peopleCount);
    cameraFloors.set(cameraId, floorId);
    if (zoneId) {
      cameraZones.set(cameraId, zoneId);
    } else {
      cameraZones.delete(cameraId);
    }

    mallTotal += peopleCount;
    floorTotals.set(floorId, (floorTotals.get(floorId) ?? 0) + peopleCount);
    if (zoneId) {
      zoneTotals.set(zoneId, (zoneTotals.get(zoneId) ?? 0) + peopleCount);
    }

    appendBucketedSample(
      mallSeries,
      event.ts,
      mallTotal,
      timelineConfig.mallWindowMs,
      timelineConfig.bucketMs.mall,
    );

    appendBucketedSample(
      getSeries(floorSeriesMap, floorId),
      event.ts,
      floorTotals.get(floorId) ?? 0,
      timelineConfig.floorWindowMs,
      timelineConfig.bucketMs.floor,
    );

    if (zoneId) {
      appendBucketedSample(
        getSeries(zoneSeriesMap, zoneId),
        event.ts,
        zoneTotals.get(zoneId) ?? 0,
        timelineConfig.zoneWindowMs,
        timelineConfig.bucketMs.zone,
      );
    }

    appendBucketedSample(
      getSeries(cameraSeriesMap, cameraId),
      event.ts,
      peopleCount,
      timelineConfig.cameraWindowMs,
      timelineConfig.bucketMs.camera,
    );
  });

  return {
    mall: mallSeries,
    floors: mapToObject(floorSeriesMap),
    zones: mapToObject(zoneSeriesMap),
    cameras: mapToObject(cameraSeriesMap),
  };
}

function getSeries(map: Map<string, CameraSample[]>, key: string) {
  const normalized = normalizeHistoryId(key);
  if (!map.has(normalized)) {
    map.set(normalized, []);
  }
  return map.get(normalized)!;
}

function mapToObject(
  map: Map<string, CameraSample[]>,
): Record<string, CameraSample[]> {
  const obj: Record<string, CameraSample[]> = {};
  map.forEach((value, key) => {
    obj[key] = value;
  });
  return obj;
}
