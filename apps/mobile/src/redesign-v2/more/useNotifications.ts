import { useCallback } from 'react';

import { NOTIFICATION_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectNotifications, type NotificationListItem } from './notificationProjection';
import { setLastRequestId } from './supportReference';

export function useNotifications() {
  const services = useServices();

  const loader = useCallback(async () => {
    const result = await services.api.listNotifications(services.session, {
      limit: NOTIFICATION_LIMIT,
    });
    if (!result.ok) {
      setLastRequestId(result.error.requestId);
      return result;
    }
    const items = projectNotifications(result.data, services.names);
    return {
      ok: true as const,
      data: items,
      // The port only ever tells us there is more via nextCursor - a capped
      // page is never a fabricated total.
      truncation: { shown: items.length, capped: Boolean(result.meta.nextCursor) },
    };
  }, [services]);

  const state = useResource<NotificationListItem[]>(loader, {
    isEmpty: (data) => data.length === 0,
  });

  const markRead = useCallback(
    async (id: string) => {
      const result = await services.api.markNotificationsRead(services.session, [id]);
      if (!result.ok) setLastRequestId(result.error.requestId);
      state.reload();
    },
    [services, state],
  );

  const markAllRead = useCallback(async () => {
    const result = await services.api.markAllNotificationsRead(services.session);
    if (!result.ok) setLastRequestId(result.error.requestId);
    state.reload();
  }, [services, state]);

  return { ...state, markRead, markAllRead };
}
