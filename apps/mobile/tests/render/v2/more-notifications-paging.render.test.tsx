// apps/mobile/tests/render/v2/more-notifications-paging.render.test.tsx
//
// Paging back through notifications had two ways of quietly undoing itself.
// A page that failed to arrive could not be asked for again - the only action
// on offer sent the owner back to the newest page - and marking a notification
// read, which happens on every tap into one, refetched from page one and
// dropped every older page they had just pulled in.
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { FlatList } from 'react-native';
import React from 'react';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { NotificationsScreen } from '../../../src/redesign-v2/more/NotificationsScreen';

const names = { camera: new Map(), site: new Map(), zone: new Map() };

function alertNotification(id: string, title: string) {
  return {
    id,
    type: 'alert',
    title,
    message: 'Something happened.',
    source: 'mobile',
    resource: { resourceType: 'alert', resourceId: `${id}-resource` },
    scope: { cameraId: null },
    category: 'alert',
    occurredAt: '2026-07-20T10:00:00.000Z',
    severity: 'low',
    read: false,
  };
}

function wrap(api: Record<string, unknown>) {
  const services = { api, session: {}, names };
  const navigation = { getParent: () => ({ navigate: jest.fn() }) };
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <NotificationsScreen navigation={navigation as never} />
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('paging back through notifications', () => {
  it('does not offer Read all for an empty inbox, but keeps it for unread rows', async () => {
    const markAllNotificationsRead = jest.fn(async () => ({ ok: true }));
    const empty = wrap({
      listNotifications: jest.fn(async () => ({ ok: true, data: [], meta: {} })),
      markAllNotificationsRead,
    });
    await waitFor(() => expect(empty.getByText('No notifications')).toBeTruthy());
    expect(empty.queryByLabelText('Read all')).toBeNull();
    expect(markAllNotificationsRead).not.toHaveBeenCalled();
    empty.unmount();

    const unread = wrap({
      listNotifications: jest.fn(async () => ({
        ok: true,
        data: [alertNotification('n1', 'Someone at the gate')],
        meta: {},
      })),
      markAllNotificationsRead,
    });
    await waitFor(() => expect(unread.getByText('Someone at the gate')).toBeTruthy());
    fireEvent.press(unread.getByLabelText('Read all'));
    await waitFor(() => expect(markAllNotificationsRead).toHaveBeenCalledTimes(1));
  });

  it('can ask again for an older page that failed, keeping the pages already open', async () => {
    let olderPageAttempts = 0;
    const listNotifications = jest.fn(async (_session: unknown, query?: { cursor?: string }) => {
      if (!query?.cursor) {
        return {
          ok: true,
          data: [alertNotification('n1', 'Someone at the gate')],
          meta: { nextCursor: 'older-page' },
        };
      }
      olderPageAttempts += 1;
      // The first attempt at the older page drops on the floor the way any
      // flaky request does.
      if (olderPageAttempts === 1) {
        return { ok: false, error: { code: 'request_failed', message: 'no', retryable: true } };
      }
      return { ok: true, data: [alertNotification('n2', 'Someone at the back door')], meta: {} };
    });
    const view = wrap({ listNotifications });

    await waitFor(() => expect(view.getByText('Someone at the gate')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));
    // Waits for the attempt to finish, not merely to start: the control reads
    // "Still loading" and refuses presses until it has.
    await waitFor(() =>
      expect(view.getByLabelText('Show older').props.accessibilityState.disabled).toBe(false),
    );
    expect(listNotifications).toHaveBeenCalledTimes(2);

    // The older page that did not arrive must not take the notifications
    // already on screen with it: this used to hand the whole list over to
    // "Could not load" and the owner lost their place.
    expect(view.getByText('Someone at the gate')).toBeTruthy();
    expect(view.queryByText('Could not load')).toBeNull();

    // Keeping the rows is only half of it. Saying nothing about the page that
    // failed made the press look as though it had done nothing at all, so the
    // notice has to be there too - beside the control that asked, and worded
    // for what happened: nothing here went out of date, older ones are missing.
    expect(
      view.getByText('Could not load older notifications. The ones already here are still shown.'),
    ).toBeTruthy();

    // Pressing the same control again asks for the page that failed, not the
    // newest one - the way out of a flaky older page is not to walk the whole
    // history again.
    fireEvent.press(view.getByLabelText('Show older'));

    await waitFor(() => expect(view.getByText('Someone at the back door')).toBeTruthy());
    expect(view.getByText('Someone at the gate')).toBeTruthy();
    expect(listNotifications).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ cursor: 'older-page' }),
      expect.any(AbortSignal),
    );
    // Page one was fetched once. A retry that re-fetched it would mean the
    // older pages had been thrown away and re-walked.
    expect(listNotifications.mock.calls.filter(([, query]) => !query?.cursor)).toHaveLength(1);
  });

  it('keeps the older pages on screen when a notification is opened', async () => {
    const listNotifications = jest.fn(async (_session: unknown, query?: { cursor?: string }) =>
      query?.cursor
        ? { ok: true, data: [alertNotification('n2', 'Someone at the back door')], meta: {} }
        : {
            ok: true,
            data: [alertNotification('n1', 'Someone at the gate')],
            meta: { nextCursor: 'older-page' },
          },
    );
    const markNotificationsRead = jest.fn(async () => ({ ok: true }));
    const view = wrap({ listNotifications, markNotificationsRead });

    await waitFor(() => expect(view.getByText('Someone at the gate')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));
    await waitFor(() => expect(view.getByText('Someone at the back door')).toBeTruthy());

    // Tapping a notification is how one is opened, and it marks it read on the
    // way. That used to reset the list to the newest page.
    fireEvent.press(view.getByLabelText(/Someone at the back door/));

    await waitFor(() =>
      expect(markNotificationsRead).toHaveBeenCalledWith(expect.anything(), ['n2']),
    );
    expect(view.getByText('Someone at the back door')).toBeTruthy();
    expect(view.getByText('Someone at the gate')).toBeTruthy();
    // Two pages were fetched to build this list and neither was fetched again.
    expect(listNotifications).toHaveBeenCalledTimes(2);
  });

  it('spaces rows once, not twice', async () => {
    // A leftover ItemSeparatorComponent used to add a second gap on top of
    // contentContainerStyle's gap, spreading rows to double the design's
    // spacing so a third fewer notifications fit on a screenful.
    const listNotifications = jest.fn(async () => ({
      ok: true,
      data: [alertNotification('n1', 'Someone at the gate')],
      meta: {},
    }));
    const view = wrap({ listNotifications });

    await waitFor(() => expect(view.getByText('Someone at the gate')).toBeTruthy());
    const list = view.UNSAFE_getByType(FlatList);
    expect(list.props.ItemSeparatorComponent).toBeUndefined();
  });
});
