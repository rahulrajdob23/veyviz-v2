import { useCallback, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';

import { NOTIFICATION_LIMIT, useResource } from '../state/useResource';
import { useServices } from '../state/ServicesContext';
import { projectNotifications, type NotificationListItem } from './notificationProjection';
import { setLastRequestId } from './supportReference';

// The first page is fetched with no cursor at all; '' stands for it in the
// page map so the map key is always a string.
const FIRST_PAGE = '';

export function useNotifications() {
  const services = useServices();
  // Pages are kept keyed by the cursor that fetched them, in the order the
  // server handed them over. Keying by cursor rather than appending is what
  // makes a page that gets refetched (an aborted load that still resolved,
  // say) replace itself instead of appearing in the list twice.
  const pagesRef = useRef(new Map<string, NotificationListItem[]>());
  const nextCursorRef = useRef<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  // Ids the server has confirmed as read since these pages were fetched. Marking
  // one read used to refetch from page 1, which threw away every older page the
  // owner had pulled in - and tapping a row is the ordinary way to open a
  // notification, so the older pages disappeared on the next tap. The server's
  // answer is applied over the rows already on screen instead. Only ids it
  // actually confirmed go in here; a failed call leaves the row unread.
  const [readIds, setReadIds] = useState<readonly string[]>([]);

  const loader = useCallback(
    async (signal: AbortSignal) => {
      const result = await services.api.listNotifications(
        services.session,
        { limit: NOTIFICATION_LIMIT, ...(cursor === null ? {} : { cursor }) },
        // Given to the network, not only inspected on arrival - see useRecordings.
        signal,
      );
      if (!result.ok) {
        // A request already given up on must not leave its id behind as the
        // support reference for a failure the owner never saw.
        if (!signal.aborted) setLastRequestId(result.error.requestId);
        return result;
      }
      // Already given up on - a pull-to-refresh landed while "Show older" was
      // still in the air. These rows are discarded either way, but the clear
      // below would throw away the pages the newer request is filling, and the
      // "Show older" button reads its cursor from this same shared place.
      if (signal.aborted) {
        return { ok: true as const, data: Array.from(pagesRef.current.values()).flat() };
      }
      // Asking for the first page again means starting the list over - a refresh
      // must not stack a fresh page 1 on top of pages fetched before it.
      if (cursor === null) pagesRef.current.clear();
      pagesRef.current.set(cursor ?? FIRST_PAGE, projectNotifications(result.data, services.names));
      const nextCursor = result.meta.nextCursor;
      nextCursorRef.current = typeof nextCursor === 'string' && nextCursor ? nextCursor : null;
      const items = Array.from(pagesRef.current.values()).flat();
      return {
        ok: true as const,
        data: items,
        // The port only ever tells us there is more via nextCursor - a capped
        // page is never a fabricated total.
        truncation: { shown: items.length, capped: nextCursorRef.current !== null },
      };
    },
    [services, cursor],
  );

  const state = useResource<NotificationListItem[]>(loader, {
    isEmpty: (data) => data.length === 0,
    // There is only ever one question here - this phone's notifications - and
    // the cursor is a page of it, not a different one. Saying so is what stops
    // a failed "Show older" wiping the pages already on screen.
    key: 'notifications',
    // Asking for a page this list does not hold yet - what "Show older" does.
    // A cursor whose page is already on screen is being refreshed, not
    // extended, and a failure there means these rows may be out of date rather
    // than that older ones are missing.
    extending: cursor !== null && !pagesRef.current.has(cursor),
  });

  const data = useMemo(() => {
    if (state.data === null || readIds.length === 0) return state.data;
    const read = new Set(readIds);
    return state.data.map((item) =>
      item.read || !read.has(item.id) ? item : { ...item, read: true },
    );
  }, [state.data, readIds]);

  // A notification only stayed reachable while it sat inside the newest page,
  // so anything older - a report delivery in particular - became unreachable
  // for good. Following the cursor is the only way back to it.
  const loadMore = useCallback(() => {
    const next = nextCursorRef.current;
    if (!next) return;
    if (next !== cursor) {
      setCursor(next);
      return;
    }
    // `cursor` is set when the button is pressed, not when the page arrives, and
    // a page that arrived would have moved `next` on. So reaching here means the
    // fetch for this cursor settled without the page: pressing again has to be
    // able to ask for it a second time. Comparing cursors alone made every press
    // after a failure a silent no-op, and the only way out was a pull-to-refresh
    // that starts back at page one.
    if (!state.refreshing) state.reload();
  }, [cursor, state.refreshing, state.reload]);

  const reload = useCallback(() => {
    // Back to the top. Refetching whichever page happens to be last would leave
    // everything above it as stale as it was before the pull. The server answers
    // for what is read again, so the marks applied locally are dropped with it.
    setReadIds([]);
    if (cursor !== null) setCursor(null);
    else state.reload();
  }, [cursor, state.reload]);

  const markRead = useCallback(
    async (id: string) => {
      const result = await services.api.markNotificationsRead(services.session, [id]);
      if (!result.ok) {
        setLastRequestId(result.error.requestId);
        return;
      }
      setReadIds((ids) => (ids.includes(id) ? ids : [...ids, id]));
    },
    [services],
  );

  const markAllRead = useCallback(async () => {
    const result = await services.api.markAllNotificationsRead(services.session);
    if (!result.ok) {
      setLastRequestId(result.error.requestId);
      // "Read all" is a deliberate press, and a failed one used to leave the
      // screen exactly as it was with nothing said - indistinguishable from a
      // button that does not work. The rows correctly stay unread; this is the
      // only thing that tells the owner why. Same wording as the Settings
      // switches (usePreferences.ts), which had the same problem.
      Alert.alert(
        'Not marked as read',
        'These could not be marked as read. Check your connection and try again.',
      );
      return;
    }
    // Only what is loaded can be marked here; a page fetched later comes back
    // from the server already read, so nothing is being claimed on its behalf.
    setReadIds(
      Array.from(pagesRef.current.values())
        .flat()
        .map((item) => item.id),
    );
  }, [services]);

  return {
    ...state,
    data,
    reload,
    // A failed page keeps its place: the error screen's action re-asks for the
    // page that failed rather than resetting to page one, which would throw away
    // every older page the owner pulled in to get here.
    retry: state.reload,
    loadMore,
    hasMore: state.truncated !== null,
    markRead,
    markAllRead,
  };
}
