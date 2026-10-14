import type { MobileAnalyticsResponse } from '../../services/veyvizPorts';
import type { AnalyticsWindow } from './analyticsProjection';

export function analyticsMatchesRequest(data: MobileAnalyticsResponse, tenantId: string | undefined, siteId: string, window: AnalyticsWindow) {
  return Boolean(tenantId?.trim()) && data.scope.tenantId === tenantId?.trim() &&
    data.scope.siteId === siteId && data.scope.window === window;
}

// Analytics counts raw alert events; a grouped incident list has a different unit.
export function analyticsAlertIntent(data: MobileAnalyticsResponse) {
  const from = Date.parse(data.scope.from);
  const to = Date.parse(data.scope.to);
  if (!data.scope.siteId || !Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(to) || to <= from) return null;
  return { view: 'events', siteId: data.scope.siteId, from, to, status: undefined, cameraId: undefined };
}
