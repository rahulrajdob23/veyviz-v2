import { useCallback } from 'react';

import { PAGE_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectRecordings, type RecordingListItem } from './recordingProjection';
import { setLastRequestId } from './supportReference';

// ponytail: recordings has no "load more" control yet, matching the plan's
// priority order (a working page-1 list beats an unbuilt pager). Page 1 at
// PAGE_LIMIT is the same bound the API itself already enforces
// (getRecordings -> DEFAULT_PAGE_LIMIT), so "capped" here means "there may be
// more than fits on one page", not a fabricated total.
export function useRecordings(siteId: string | undefined) {
  const services = useServices();

  const loader = useCallback(async () => {
    const result = await services.api.getRecordings(services.session, siteId, 1);
    if (!result.ok) {
      setLastRequestId(result.error.requestId);
      return result;
    }
    const items = projectRecordings(result.data);
    return {
      ok: true as const,
      data: items,
      truncation: { shown: items.length, capped: items.length >= PAGE_LIMIT },
    };
  }, [services, siteId]);

  return useResource<RecordingListItem[]>(loader, { isEmpty: (data) => data.length === 0 });
}
