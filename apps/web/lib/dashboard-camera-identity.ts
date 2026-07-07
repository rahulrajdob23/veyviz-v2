type DashboardCameraIdentity = {
  id?: string | null;
  cameraId?: string | null;
  agentId?: string | null;
};

type DashboardCameraSeriesPoint = {
  v?: number | null;
};

function normalizeDashboardId(value?: string | null) {
  if (!value) return '';
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}

export function buildDashboardCameraLookupKeys(camera: DashboardCameraIdentity) {
  const keys = [
    camera.id,
    camera.cameraId,
    camera.agentId && camera.cameraId ? `${camera.agentId}-${camera.cameraId}` : undefined,
  ]
    .map((value) => normalizeDashboardId(value))
    .filter((value): value is string => Boolean(value));

  return Array.from(new Set(keys));
}

export function getDashboardCameraMapValue<T>(map: Map<string, T>, lookupKeys: string[]) {
  for (const key of lookupKeys) {
    const direct = map.get(key);
    if (direct !== undefined) {
      return direct;
    }
    const normalized = normalizeDashboardId(key);
    if (normalized && normalized !== key) {
      const normalizedValue = map.get(normalized);
      if (normalizedValue !== undefined) {
        return normalizedValue;
      }
    }
  }
  return undefined;
}

export function buildAnalyticsCameraUnitHistoryId(camera: DashboardCameraIdentity) {
  return (
    normalizeDashboardId(camera.id) ||
    normalizeDashboardId(
      camera.agentId && camera.cameraId ? `${camera.agentId}-${camera.cameraId}` : undefined,
    ) ||
    normalizeDashboardId(camera.cameraId)
  );
}

export function getDashboardCameraDisplayCount(
  snapshotPeopleCount: number | null | undefined,
  historySeries: DashboardCameraSeriesPoint[] | undefined,
) {
  if (typeof snapshotPeopleCount === 'number' && Number.isFinite(snapshotPeopleCount)) {
    if (snapshotPeopleCount !== 0) return snapshotPeopleCount;
  }
  const latestHistoryValue = historySeries
    ?.slice()
    .reverse()
    .find((point) => typeof point.v === 'number' && Number.isFinite(point.v))?.v;
  return typeof latestHistoryValue === 'number' ? latestHistoryValue : (snapshotPeopleCount ?? 0);
}
