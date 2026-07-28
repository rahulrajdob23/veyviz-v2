import { useCallback } from 'react';

import { PAGE_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectAlerts, type ProjectedAlert } from './alertProjection';
import { NO_ALERT_FACETS, type AlertFacetBuckets } from './alertFilters';
import type { MobileAlertFilters } from '../../services/veyvizPorts';

export function useAlerts(filters: MobileAlertFilters, siteId?: string) {
  const services = useServices();

  // The query object is rebuilt on every render by the caller, so it is spread
  // into primitives here. Depending on the object itself would refetch the list
  // on every keystroke of the parent's state, and useResource keys its effect on
  // the loader identity.
  const { severity, category, zoneId } = filters;

  const loader = useCallback(async () => {
    const result = await services.api.getAlerts(services.session, siteId, 1, {
      severity,
      category,
      zoneId,
    });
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
  }, [services, siteId, severity, category, zoneId]);

  return useResource<ProjectedAlert[]>(loader, { isEmpty: (data) => data.length === 0 });
}

// The chip rails' counts and the chips themselves both come from the server's
// rollup, never from the page above. Counting the loaded list would cap every
// count at one page and present it as a total.
//
// A rollup that could not be read stays `null` - "we do not know" - and never
// collapses to `[]`, which means "we asked and there are none". The two render
// as a dash and as a zero, and only one of them is a claim.
export function useAlertFacets(
  filters: MobileAlertFilters,
  siteId?: string,
  // The severity rail is counted inside the chosen category, the category rail
  // over the place alone. With no category chosen those are the same question,
  // and asking the server twice for one answer is a wasted round trip on the
  // view that is open by default. `enabled: false` skips the request and the
  // caller reuses the other rollup.
  enabled = true,
): AlertFacetBuckets {
  const services = useServices();
  const { severity, category, zoneId } = filters;

  const loader = useCallback(async () => {
    if (!enabled) return { ok: true as const, data: NO_ALERT_FACETS };
    const result = await services.api.getAlertAggregate(services.session, siteId, {
      severity,
      category,
      zoneId,
    });
    if (!result.ok) return result;
    return {
      ok: true as const,
      data: {
        bySeverity: result.data?.bySeverity ?? null,
        byCategory: result.data?.byCategory ?? null,
      } satisfies AlertFacetBuckets,
    };
  }, [services, siteId, severity, category, zoneId, enabled]);

  const state = useResource<AlertFacetBuckets>(loader);
  // data can be null even at ready; an unreadable rollup stays unknown.
  return state.status === 'ready' && state.data ? state.data : NO_ALERT_FACETS;
}
