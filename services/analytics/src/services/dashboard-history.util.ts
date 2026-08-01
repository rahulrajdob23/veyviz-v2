import type { CameraSample, DashboardHistory } from '@veyviz/shared';
// By path, not the `@veyviz/shared` barrel: that barrel is `export *` CommonJS, so taking one
// symbol off it loads all 46 modules — roughly 14 MB RSS and 60-100 ms per process (RSS varies by host) (measured: require the
// barrel in a bare node process, diff process.memoryUsage().rss and require.cache size).
import { timelineConfig } from '@veyviz/shared/dist/config/timeline';

export type DashboardHistoryEvent = {
  cameraId: string;
  floorId: string;
  zoneId?: string | null;
  peopleCount: number;
  ts: number;
};

function normalizeId(value?: string | null) {
  return value?.trim().toLowerCase() ?? '';
}

function appendSample(
  series: CameraSample[],
  ts: number,
  value: number,
  windowMs: number,
  bucketMs: number,
) {
  const bucketTs = Math.floor(ts / bucketMs) * bucketMs;
  const nextValue = Number.isFinite(value) && value > 0 ? value : 0;
  const last = series[series.length - 1];
  if (last?.ts === bucketTs) {
    last.value = nextValue;
  } else {
    series.push({ ts: bucketTs, value: nextValue });
  }
  const cutoff = bucketTs - windowMs;
  while (series[0]?.ts < cutoff) series.shift();
}

function seriesFor(map: Map<string, CameraSample[]>, key: string) {
  const normalized = normalizeId(key);
  const current = map.get(normalized) ?? [];
  map.set(normalized, current);
  return current;
}

function toRecord(map: Map<string, CameraSample[]>) {
  return Object.fromEntries(map.entries());
}

export function buildDashboardHistory(events: DashboardHistoryEvent[]): DashboardHistory {
  const mall: CameraSample[] = [];
  const floors = new Map<string, CameraSample[]>();
  const zones = new Map<string, CameraSample[]>();
  const cameras = new Map<string, CameraSample[]>();
  const cameraCounts = new Map<string, number>();
  const cameraFloors = new Map<string, string>();
  const cameraZones = new Map<string, string>();
  const floorTotals = new Map<string, number>();
  const zoneTotals = new Map<string, number>();
  let mallTotal = 0;

  for (const event of events) {
    const cameraId = normalizeId(event.cameraId);
    const floorId = normalizeId(event.floorId);
    const zoneId = normalizeId(event.zoneId);
    if (!cameraId || !floorId || !Number.isFinite(event.ts) || event.ts <= 0) continue;

    const peopleCount = Number.isFinite(event.peopleCount) ? Math.max(0, event.peopleCount) : 0;
    const previous = cameraCounts.get(cameraId) ?? 0;
    const previousFloor = cameraFloors.get(cameraId);
    const previousZone = cameraZones.get(cameraId);
    mallTotal = Math.max(0, mallTotal - previous + peopleCount);
    if (previousFloor) {
      floorTotals.set(previousFloor, Math.max(0, (floorTotals.get(previousFloor) ?? 0) - previous));
    }
    if (previousZone) {
      zoneTotals.set(previousZone, Math.max(0, (zoneTotals.get(previousZone) ?? 0) - previous));
    }
    floorTotals.set(floorId, (floorTotals.get(floorId) ?? 0) + peopleCount);
    if (zoneId) zoneTotals.set(zoneId, (zoneTotals.get(zoneId) ?? 0) + peopleCount);
    cameraCounts.set(cameraId, peopleCount);
    cameraFloors.set(cameraId, floorId);
    if (zoneId) cameraZones.set(cameraId, zoneId);

    appendSample(
      mall,
      event.ts,
      mallTotal,
      timelineConfig.mallWindowMs,
      timelineConfig.bucketMs.mall,
    );
    appendSample(
      seriesFor(floors, floorId),
      event.ts,
      floorTotals.get(floorId) ?? 0,
      timelineConfig.floorWindowMs,
      timelineConfig.bucketMs.floor,
    );
    if (zoneId) {
      appendSample(
        seriesFor(zones, zoneId),
        event.ts,
        zoneTotals.get(zoneId) ?? 0,
        timelineConfig.zoneWindowMs,
        timelineConfig.bucketMs.zone,
      );
    }
    appendSample(
      seriesFor(cameras, cameraId),
      event.ts,
      peopleCount,
      timelineConfig.cameraWindowMs,
      timelineConfig.bucketMs.camera,
    );
  }

  return { mall, floors: toRecord(floors), zones: toRecord(zones), cameras: toRecord(cameras) };
}
