// apps/mobile/tests/render/v2/use-recordings-paging.render.test.tsx
//
// Recordings stopped at whatever fit on page one and told the owner there was
// more with no way to reach it - the same "dead-end banner" the notifications
// list used to have. This proves the hook now behaves like its sibling: a
// full page offers "more", pressing it reaches page two, a failed page-two
// fetch can be retried without skipping it, and a pull-to-refresh starts back
// at page one instead of stacking a fresh page on top of what is already open.
import React from 'react';
import { Pressable, Text } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { useRecordings } from '../../../src/redesign-v2/more/useRecordings';

// One full page's worth of otherwise-valid rows, so `capped` reads true the
// way the real port's DEFAULT_PAGE_LIMIT-sized page would.
function fullPage(prefix: string) {
  return Array.from({ length: 50 }, (_, index) => ({
    id: `${prefix}-${index}`,
    cameraName: 'Front door',
    startedAt: '2026-07-20T10:00:00.000Z',
    durationSeconds: 30,
    hasClip: true,
  }));
}

function Probe({ siteId, cameraId }: { siteId?: string; cameraId?: string }) {
  const state = useRecordings(siteId, cameraId);
  const ids = Array.isArray(state.data) ? state.data.map((item) => item.id).join('|') : 'no-data';
  return (
    <>
      <Text>{state.status}</Text>
      <Text>{state.hasMore ? 'has-more' : 'no-more'}</Text>
      <Text>{ids}</Text>
      <Pressable accessibilityLabel="load-more" onPress={state.loadMore}>
        <Text>load-more</Text>
      </Pressable>
      <Pressable accessibilityLabel="reload" onPress={state.reload}>
        <Text>reload</Text>
      </Pressable>
    </>
  );
}

function wrap(getRecordings: jest.Mock, siteId?: string, cameraId?: string) {
  const services = { api: { getRecordings }, session: {} };
  const view = render(
    <ServicesProvider value={services as never}>
      <Probe cameraId={cameraId} siteId={siteId} />
    </ServicesProvider>,
  );
  return Object.assign(view, {
    setCamera(next?: string) {
      view.rerender(
        <ServicesProvider value={services as never}>
          <Probe cameraId={next} siteId={siteId} />
        </ServicesProvider>,
      );
    },
  });
}

describe('useRecordings paging', () => {
  it('offers a way to reach recording 51 instead of stopping dead at page one', async () => {
    const getRecordings = jest.fn(async (_session: unknown, _siteId: unknown, page: number) =>
      page === 1
        ? { ok: true, data: fullPage('p1') }
        : {
            ok: true,
            data: [
              {
                id: 'p2-0',
                cameraName: null,
                startedAt: null,
                durationSeconds: null,
                hasClip: false,
              },
            ],
          },
    );
    const view = wrap(getRecordings);

    await waitFor(() => expect(view.getByText('has-more')).toBeTruthy());
    expect(view.getByText(/^p1-0\|/)).toBeTruthy();

    fireEvent.press(view.getByLabelText('load-more'));

    await waitFor(() => expect(view.getByText(/p2-0$/)).toBeTruthy());
    // Page two came back under the page limit, so there is nothing further -
    // the button has to disappear rather than invite a press that does nothing.
    await waitFor(() => expect(view.getByText('no-more')).toBeTruthy());
    expect(getRecordings).toHaveBeenCalledTimes(2);
  });

  it('retries the page that failed instead of skipping past the gap it would leave', async () => {
    let secondPageAttempts = 0;
    const getRecordings = jest.fn(async (_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) return { ok: true, data: fullPage('p1') };
      secondPageAttempts += 1;
      if (secondPageAttempts === 1) {
        return { ok: false, error: { code: 'request_failed', message: 'no', retryable: true } };
      }
      return {
        ok: true,
        data: [
          { id: 'p2-0', cameraName: null, startedAt: null, durationSeconds: null, hasClip: false },
        ],
      };
    });
    const view = wrap(getRecordings);

    await waitFor(() => expect(view.getByText('has-more')).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(getRecordings).toHaveBeenCalledTimes(2));

    // Pressing again after the failure must ask for page two again, not page
    // three - asking for page three would leave page two missing for good.
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText(/p2-0$/)).toBeTruthy());
    expect(getRecordings).toHaveBeenCalledTimes(3);
    // Fourth argument is the camera the list is scoped to - none here, since this
    // is the whole-business list.
    expect(getRecordings).toHaveBeenNthCalledWith(3, expect.anything(), undefined, 2, undefined);
  });

  it('starts back at page one on pull-to-refresh instead of stacking a new page on top', async () => {
    const getRecordings = jest.fn(async (_session: unknown, _siteId: unknown, page: number) =>
      page === 1
        ? { ok: true, data: fullPage('p1') }
        : {
            ok: true,
            data: [
              {
                id: 'p2-0',
                cameraName: null,
                startedAt: null,
                durationSeconds: null,
                hasClip: false,
              },
            ],
          },
    );
    const view = wrap(getRecordings);

    await waitFor(() => expect(view.getByText('has-more')).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText(/p2-0$/)).toBeTruthy());

    fireEvent.press(view.getByLabelText('reload'));

    await waitFor(() => expect(view.getByText(/^p1-0\|/)).toBeTruthy());
    // Page two is gone from the list again - refreshing rebuilt from page one,
    // it did not keep the second page stacked on top of a fresh first page.
    expect(view.queryByText(/p2-0$/)).toBeNull();
  });

  // A business whose recordings happen to land on an exact multiple of the page size used
  // to be offered "Show older" after its last one, because a full page was the only signal
  // the hook read. The server does send its own count; reading it means the control is
  // there when there is genuinely something older and gone when there is not. The count
  // itself is never put on screen.
  it('offers nothing older when the server says the full page was the last one', async () => {
    const getRecordings = jest.fn(async () => ({
      ok: true,
      data: fullPage('p1'),
      meta: { page: 1, limit: 50, total: 50 },
    }));
    const view = wrap(getRecordings);

    await waitFor(() => expect(view.getByText('no-more')).toBeTruthy());
    expect(getRecordings).toHaveBeenCalledTimes(1);
  });

  it('still offers more when the server says there is more behind a full page', async () => {
    const getRecordings = jest.fn(async () => ({
      ok: true,
      data: fullPage('p1'),
      meta: { page: 1, limit: 50, total: 78 },
    }));
    const view = wrap(getRecordings);

    await waitFor(() => expect(view.getByText('has-more')).toBeTruthy());
  });

  // Opening Recordings from a camera scopes the list to it, and leaving that
  // scope has to restart the list the same way switching site already did -
  // otherwise the pages already gathered for one camera stay on screen
  // underneath another camera's heading.
  it('restarts the list when the camera it is scoped to changes', async () => {
    const getRecordings = jest.fn(
      async (_session: unknown, _siteId: unknown, page: number, cameraId?: string) => ({
        ok: true,
        data:
          page === 1
            ? [
                {
                  id: `${cameraId ?? 'all'}-row`,
                  cameraName: 'Front door',
                  startedAt: '2026-07-20T10:00:00.000Z',
                  durationSeconds: 30,
                  hasClip: true,
                },
              ]
            : [],
      }),
    );
    const view = wrap(getRecordings, undefined, 'camera-1');

    await waitFor(() => expect(view.getByText('camera-1-row')).toBeTruthy());
    expect(getRecordings).toHaveBeenLastCalledWith(expect.anything(), undefined, 1, 'camera-1');

    view.setCamera(undefined);

    await waitFor(() => expect(view.getByText('all-row')).toBeTruthy());
    expect(view.queryByText('camera-1-row')).toBeNull();
    expect(getRecordings).toHaveBeenLastCalledWith(expect.anything(), undefined, 1, undefined);
  });
});
