// apps/mobile/tests/render/v2/use-recordings-paging.render.test.tsx
//
// Recordings stopped at whatever fit on page one and told the owner there was
// more with no way to reach it - the same "dead-end banner" the notifications
// list used to have. This proves the hook now behaves like its sibling: a
// full page offers "more", pressing it reaches page two, a failed page-two
// fetch can be retried without skipping it, and a pull-to-refresh starts back
// at page one instead of stacking a fresh page on top of what is already open.
import React from 'react';
import { BackHandler, Pressable, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { ScopeProvider, useScope } from '../../../src/redesign-v2/state/ScopeContext';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { RecordingsScreen, returnToRecordingOrigin } from '../../../src/redesign-v2/more/RecordingsScreen';
import { useRecordings } from '../../../src/redesign-v2/more/useRecordings';
import { getLastRequestId } from '../../../src/redesign-v2/more/supportReference';

// One full page's worth of otherwise-valid rows, so `capped` reads true the
// way the real port's DEFAULT_PAGE_LIMIT-sized page would.
function fullPage(prefix: string) {
  return Array.from({ length: 50 }, (_, index) => ({
    id: `${prefix}-${index}`,
    // Named one per row so a screen-level test can point at a single recording
    // and say "this one is still on screen".
    cameraName: `${prefix} camera ${index}`,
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
  let services = { api: { getRecordings }, session: { principalId: 'owner-a' }, activeWorkspaceId: 'first' };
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
    setWorkspace(activeWorkspaceId: string) {
      services = { ...services, activeWorkspaceId };
      view.rerender(
        <ServicesProvider value={services as never}>
          <Probe cameraId={cameraId} siteId={siteId} />
        </ServicesProvider>,
      );
    },
  });
}

describe('useRecordings paging', () => {
  it('starts at page one and hides old rows when the workspace changes with the same site filter', async () => {
    const getRecordings = jest.fn(async () => ({ ok: true, data: fullPage('old') }));
    const view = wrap(getRecordings, 'same-site');
    await waitFor(() => expect(view.getByText(/^old-0\|/)).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(getRecordings).toHaveBeenCalledTimes(2));

    getRecordings.mockResolvedValue({ ok: true, data: [fullPage('new')[0]] });
    view.setWorkspace('second');
    await waitFor(() => expect(view.getByText('new-0')).toBeTruthy());
    expect(view.queryByText(/^old-0\|/)).toBeNull();
    expect(getRecordings).toHaveBeenLastCalledWith(expect.anything(), 'same-site', 1, undefined, expect.any(AbortSignal));
  });

  it('clears denied rows and fetches pages one and two in order after losing page three', async () => {
    const getRecordings = jest.fn()
      .mockResolvedValueOnce({ ok: true, data: fullPage('old') })
      .mockResolvedValueOnce({ ok: true, data: fullPage('old-page-two') })
      .mockResolvedValueOnce({ ok: false, error: { status: 403, code: 'HTTP_403', message: 'Forbidden', retryable: false } })
      .mockResolvedValueOnce({ ok: true, data: [fullPage('fresh')[0]], meta: { total: 2 } })
      .mockResolvedValueOnce({ ok: true, data: [fullPage('fresh-second')[0]], meta: { total: 2 } });
    const view = wrap(getRecordings);
    await waitFor(() => expect(view.getByText(/^old-0\|/)).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText(/\|old-page-two-49$/)).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText('denied')).toBeTruthy());
    expect(view.queryByText(/^old-0\|/)).toBeNull();

    fireEvent.press(view.getByLabelText('load-more'));
    await waitFor(() => expect(view.getByText('fresh-0')).toBeTruthy());
    fireEvent.press(view.getByLabelText('load-more'));
    expect(await view.findByText('fresh-0|fresh-second-0')).toBeTruthy();
    expect(getRecordings.mock.calls.map((call) => call[2])).toEqual([1, 2, 3, 1, 2]);
  });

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
    expect(getRecordings).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      undefined,
      2,
      undefined,
      expect.any(AbortSignal),
    );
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
    expect(getRecordings).toHaveBeenLastCalledWith(
      expect.anything(),
      undefined,
      1,
      'camera-1',
      expect.any(AbortSignal),
    );

    view.setCamera(undefined);

    await waitFor(() => expect(view.getByText('all-row')).toBeTruthy());
    expect(view.queryByText('camera-1-row')).toBeNull();
    expect(getRecordings).toHaveBeenLastCalledWith(
      expect.anything(),
      undefined,
      1,
      undefined,
      expect.any(AbortSignal),
    );
  });

  // Being ignored on arrival is not the same as being stopped. The camera the
  // owner left used to go on downloading its whole page over their mobile data
  // before the rows were thrown away; the signal now reaches the network layer,
  // which already knew how to act on one.
  it('tells the network to stop fetching the camera the owner left', async () => {
    const signals: AbortSignal[] = [];
    const getRecordings = jest.fn(
      async (
        _session: unknown,
        _siteId: unknown,
        _page: number,
        _cameraId: string | undefined,
        signal: AbortSignal,
      ) => {
        signals.push(signal);
        return { ok: true, data: fullPage('p') };
      },
    );
    const view = wrap(getRecordings, undefined, 'camera-a');
    await waitFor(() => expect(signals).toHaveLength(1));
    expect(signals[0].aborted).toBe(false);

    view.setCamera('camera-b');

    await waitFor(() => expect(signals).toHaveLength(2));
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });

  // Help offers the last request id as a support reference. A request the owner
  // walked away from is not a failure they ever saw, so quoting its id down the
  // phone sends whoever picks up looking at the wrong thing.
  it('does not hand a cancelled request to Help as the support reference', async () => {
    const before = getLastRequestId();
    let failLeftBehind: () => void = () => undefined;
    const getRecordings = jest.fn(
      async (_session: unknown, _siteId: unknown, _page: number, cameraId?: string) => {
        if (cameraId === 'camera-a') {
          return new Promise((resolve) => {
            failLeftBehind = () =>
              resolve({
                ok: false,
                error: {
                  code: 'request_failed',
                  message: 'no',
                  retryable: true,
                  requestId: 'abandoned-request',
                },
              });
          });
        }
        return { ok: true, data: fullPage('b') };
      },
    );
    const view = wrap(getRecordings, undefined, 'camera-a');
    await waitFor(() => expect(getRecordings).toHaveBeenCalledTimes(1));

    view.setCamera('camera-b');
    await waitFor(() => expect(view.getByText(/^b-0\|/)).toBeTruthy());

    await act(async () => {
      failLeftBehind();
    });

    expect(getLastRequestId()).toBe(before);
  });

  // The camera the owner left answers a question nobody is asking any more. Its
  // rows are never put on screen directly - the hook knows they arrived too late
  // for that - but they were still being filed away in the pages this list is
  // built from, so the next "Show older" quietly rebuilt the list with one
  // camera's recordings sitting under another camera's name.
  it('does not let the camera switched away from file its rows into the list', async () => {
    let releaseLeftBehind: () => void = () => undefined;
    const getRecordings = jest.fn(
      async (_session: unknown, _siteId: unknown, page: number, cameraId?: string) => {
        if (cameraId === 'camera-a') {
          return new Promise((resolve) => {
            releaseLeftBehind = () => resolve({ ok: true, data: fullPage('a') });
          });
        }
        return { ok: true, data: fullPage(`b${page}`) };
      },
    );
    const view = wrap(getRecordings, undefined, 'camera-a');
    await waitFor(() => expect(getRecordings).toHaveBeenCalledTimes(1));

    view.setCamera('camera-b');
    await waitFor(() => expect(view.getByText(/^b1-0\|/)).toBeTruthy());

    await act(async () => {
      releaseLeftBehind();
    });

    fireEvent.press(view.getByLabelText('load-more'));

    await waitFor(() => expect(view.getByText(/\|b2-0\|/)).toBeTruthy());
    expect(view.queryByText(/(^|\|)a-0\|/)).toBeNull();
  });
});

// The hook keeping its rows is only half of it: the owner presses "Show older",
// the spinner stops, and unless the screen says something the list simply looks
// as though the press did nothing at all. This is the screen, not the hook.
describe('the Recordings screen when an older page will not come', () => {
  it('keeps the recordings already listed and says the older ones did not arrive', async () => {
    const getRecordings = jest.fn(async (_session: unknown, _siteId: unknown, page: number) => {
      if (page === 1) return { ok: true, data: fullPage('p1'), meta: { total: 78 } };
      return { ok: false, error: { code: 'request_failed', message: 'no', retryable: true } };
    });
    const services = {
      api: { getRecordings },
      session: {},
      names: { camera: new Map(), site: new Map(), zone: new Map() },
      sites: [],
      onOpenAccount: jest.fn(),
    };
    const view = render(
      <ThemeProvider scheme="dark">
        <ServicesProvider value={services as never}>
          <ScopeProvider>
            <RecordingsScreen
              navigation={{ navigate: jest.fn(), setParams: jest.fn(), getParent: () => ({ setParams: jest.fn() }) } as never}
              route={{ params: undefined } as never}
            />
          </ScopeProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(view.getByText('p1 camera 0')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show older'));

    await waitFor(() =>
      expect(
        view.getByText('Could not load older recordings. The ones already here are still shown.'),
      ).toBeTruthy(),
    );
    // The fifty already pulled in are untouched - no error page over the top of
    // them, and no claim that they went out of date, because they did not.
    expect(view.getByText('p1 camera 0')).toBeTruthy();
    expect(view.queryByText('Could not load')).toBeNull();
    expect(view.queryByText(/Showing saved information/)).toBeNull();
  });
});

function ScopedRecordings({ initialCameraId, parentNavigation }: { initialCameraId?: string; parentNavigation?: { setParams: jest.Mock } }) {
  const parent = React.useMemo(() => parentNavigation ?? { setParams: jest.fn() }, [parentNavigation]);
  const { setScope } = useScope();
  const [params, setParams] = React.useState({ cameraId: initialCameraId, cameraName: 'Entrance' as string | undefined });
  return <>
    <Pressable accessibilityLabel="Select Aluva" onPress={() => setScope({ kind: 'site', siteId: 'aluva', siteName: 'Aluva' })}>
      <Text>Select Aluva</Text>
    </Pressable>
    <RecordingsScreen navigation={{ navigate: jest.fn(), setParams, getParent: () => parent } as never} route={{ params } as never} />
  </>;
}

describe('Recordings visible site scope', () => {
  function scopedScreen(cameraId?: string, parentNavigation?: { setParams: jest.Mock }) {
    const getRecordings = jest.fn(async (_session: unknown, _siteId: unknown, _page: number, _cameraId: unknown) => ({ ok: true, data: [] }));
    const services = { api: { getRecordings }, session: {}, names: { camera: new Map() }, sites: [{ id: 'aluva', name: 'Aluva' }] };
    const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><ScopeProvider><ScopedRecordings initialCameraId={cameraId} parentNavigation={parentNavigation} /></ScopeProvider></ServicesProvider></ThemeProvider>);
    fireEvent.press(view.getByLabelText('Select Aluva'));
    return { view, getRecordings };
  }

  it('labels an empty site query and clears that site through the real scope provider', async () => {
    const { view, getRecordings } = scopedScreen();
    await waitFor(() => expect(view.getByText('No recordings at Aluva match the selected site.')).toBeTruthy());
    expect(view.getByText('Showing recordings at Aluva only.')).toBeTruthy();
    expect(getRecordings.mock.calls.at(-1)?.[1]).toBe('aluva');
    fireEvent.press(view.getByLabelText('Show all sites'));
    await waitFor(() => expect(view.queryByText('Showing recordings at Aluva only.')).toBeNull());
    await waitFor(() => expect(getRecordings.mock.calls.at(-1)?.[1]).toBeUndefined());
  });

  it('clears the camera without promising or querying recordings from other sites', async () => {
    const { view, getRecordings } = scopedScreen('entrance');
    await waitFor(() => expect(view.getByText('No recordings from this camera at Aluva match the selected filters.')).toBeTruthy());
    expect(view.queryByLabelText('Show all recordings')).toBeNull();
    fireEvent.press(view.getByLabelText('Show all cameras at Aluva'));
    await waitFor(() => expect(view.getByText('No recordings at Aluva match the selected site.')).toBeTruthy());
    expect(view.getByText('Showing recordings at Aluva only.')).toBeTruthy();
    const lastCall = getRecordings.mock.calls.at(-1);
    expect(lastCall?.[1]).toBe('aluva');
    expect(lastCall?.[3]).toBeUndefined();
  });

  it('keeps the selected camera when showing all sites', async () => {
    const { view, getRecordings } = scopedScreen('entrance');
    await waitFor(() => expect(view.getByText('No recordings from this camera at Aluva match the selected filters.')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show all sites'));
    await waitFor(() => expect(view.getByText('This camera has no recordings yet.')).toBeTruthy());
    expect(view.getByText('Showing recordings from Entrance only.')).toBeTruthy();
    const lastCall = getRecordings.mock.calls.at(-1);
    expect(lastCall?.[1]).toBeUndefined();
    expect(lastCall?.[3]).toBe('entrance');
  });

  it('clearing cameras then sites removes the held tab intent that could restore the camera', async () => {
    let intent: Record<string, unknown> = { screen: 'Recordings', params: { cameraId: 'entrance', cameraName: 'Entrance', returnTab: 'Home' } };
    const parentNavigation = { setParams: jest.fn((patch) => { intent = { ...intent, ...patch }; }) };
    const { view, getRecordings } = scopedScreen('entrance', parentNavigation);
    await waitFor(() => expect(view.getByText('Showing recordings from Entrance only.')).toBeTruthy());
    fireEvent.press(view.getByLabelText('Show all cameras at Aluva'));
    await waitFor(() => expect(getRecordings.mock.calls.at(-1)?.[3]).toBeUndefined());
    fireEvent.press(view.getByLabelText('Show all sites'));
    await waitFor(() => expect(getRecordings.mock.calls.at(-1)?.[1]).toBeUndefined());
    expect(intent.params).toBeUndefined();
    expect(intent.screen).toBeUndefined();
    expect(getRecordings.mock.calls.at(-1)?.[3]).toBeUndefined();
  });
});

describe('Recordings origin Back', () => {
  it('returns to the held Home site screen and its parameters', () => {
    const params = { site: { id: 'aluva', name: 'Aluva' } };
    const parent = {
      setParams: jest.fn(),
      getState: () => ({ routeNames: ['Home', 'Live', 'More'], routes: [{ name: 'Home', state: { index: 1, routes: [{ name: 'PortfolioHome' }, { name: 'SiteOverview', params }] } }] }),
      navigate: jest.fn(),
    };
    returnToRecordingOrigin({ getParent: () => parent } as never, 'Home');
    expect(parent.navigate).toHaveBeenCalledWith('Home', { screen: 'SiteOverview', params, initial: false });
  });

  it('returns to the held Live camera rather than resetting the tab to its grid', () => {
    const params = { cameraId: 'entrance' };
    const parent = {
      setParams: jest.fn(),
      getState: () => ({ routeNames: ['Home', 'Live', 'More'], routes: [{ name: 'Live', state: { index: 1, routes: [{ name: 'LiveGrid' }, { name: 'CameraDetail', params }] } }] }),
      navigate: jest.fn(),
    };
    returnToRecordingOrigin({ getParent: () => parent } as never, 'Live');
    expect(parent.navigate).toHaveBeenCalledWith('Live', { screen: 'CameraDetail', params, initial: false });
  });

  it('handles hardware Back only while the Home-origin list is focused, then removes the handler', () => {
    let onBack: (() => boolean | null | undefined) | undefined;
    const remove = jest.fn();
    const listener = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, callback) => {
      onBack = callback;
      return { remove };
    });
    const parent = {
      setParams: jest.fn(),
      getState: () => ({ routeNames: ['Home', 'More'], routes: [{ name: 'Home', state: { index: 0, routes: [{ name: 'PortfolioHome' }] } }] }),
      navigate: jest.fn(),
    };
    const navigation = { getParent: () => parent, isFocused: jest.fn(() => true) };
    const services = { api: { getRecordings: jest.fn(async () => ({ ok: true, data: [] })) }, session: {}, names: { camera: new Map() }, sites: [] };
    try {
      const view = render(<ThemeProvider scheme="dark"><ServicesProvider value={services as never}><ScopeProvider>
        <RecordingsScreen navigation={navigation as never} route={{ params: { returnTab: 'Home' } } as never} />
      </ScopeProvider></ServicesProvider></ThemeProvider>);
      expect(onBack?.()).toBe(true);
      expect(parent.navigate).toHaveBeenCalledWith('Home', { screen: 'PortfolioHome', params: {}, initial: false });
      navigation.isFocused.mockReturnValue(false);
      expect(onBack?.()).toBe(false);
      expect(parent.navigate).toHaveBeenCalledTimes(1);
      view.unmount();
      expect(remove).toHaveBeenCalledTimes(1);
    } finally {
      listener.mockRestore();
    }
  });
});
