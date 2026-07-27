import { useCallback } from 'react';

import { PAGE_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectAlerts, type ProjectedAlert } from './alertProjection';
import type { AlertSeverityCounts } from './AlertsListScreen';

export function useAlerts(siteId?: string) {
  const services = useServices();

  const loader = useCallback(async () => {
    const result = await services.api.getAlerts(services.session, siteId, 1);
    if (!result.ok) return result;
    const items = projectAlerts(result.data, services.names);
    return {
      ok: true as const,
      data: items,
      // Page 1 at the API's own cap. "capped" means there may be more than fits
      // on one page - it is not a total, and the screen says so rather than
      // presenting the page length as the number of alerts that exist.
      truncation: { shown: items.length, capped: items.length >= PAGE_LIMIT },
    };
  }, [services, siteId]);

  return useResource<ProjectedAlert[]>(loader, { isEmpty: (data) => data.length === 0 });
}

// The headline count is the server's rollup, never a count of the page above.
// Counting the loaded list would silently cap the headline at one page and
// present it as the total. When the rollup cannot be read the count stays null,
// and formatCountLabel renders a dash - an unknown is never shown as zero.
export function useAlertSeverityCounts(siteId?: string): AlertSeverityCounts {
  const services = useServices();

  const loader = useCallback(async () => {
    const result = await services.api.getAlertAggregate(services.session, siteId);
    if (!result.ok) return result;
    const bySeverity = result.data?.bySeverity ?? [];
    const find = (name: string) =>
      bySeverity.find((entry: { severity: string }) => entry.severity === name)?.count ?? null;
    return {
      ok: true as const,
      data: { critical: find('critical'), high: find('high'), medium: find('medium') },
    };
  }, [services, siteId]);

  const state = useResource<AlertSeverityCounts>(loader);
  // data can be null even at ready; an unknown count stays null and renders a dash.
  return state.status === 'ready' && state.data
    ? state.data
    : { critical: null, high: null, medium: null };
}
