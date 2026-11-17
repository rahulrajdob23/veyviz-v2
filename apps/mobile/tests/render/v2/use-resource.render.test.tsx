import React from 'react';
import { Pressable, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

// Manual mock of the connectivity module, controllable per test, so every
// reachable state of the hook is provable without a device.
//
// This used to be registered with `{ virtual: true }`, from back when
// @react-native-community/netinfo was not installed. It is installed now
// (package.json), and a virtual mock is keyed by the specifier resolved
// against THIS file's directory - a path that useConnectivity.ts's own
// require never produces. The mock therefore stopped applying as soon as any
// earlier suite in the same worker resolved the real module, and the offline
// case silently read as "unavailable" instead. Order-dependent, so it passed
// alone and failed in a full run. Keep this mock non-virtual.
type NetInfoListener = (state: { isConnected: boolean; isInternetReachable: boolean }) => void;

let mockNetInfoListeners: NetInfoListener[] = [];
let mockNetInfoFetchState = { isConnected: true, isInternetReachable: true };

// The factory below runs hoisted, above these declarations, so it may only
// close over identifiers starting with `mock` - babel-plugin-jest-hoist's
// allowlist for exactly this pattern.
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: (listener: NetInfoListener) => {
    mockNetInfoListeners.push(listener);
    return () => {
      mockNetInfoListeners = mockNetInfoListeners.filter((entry) => entry !== listener);
    };
  },
  fetch: () => Promise.resolve(mockNetInfoFetchState),
}));

function setConnectivity(state: { isConnected: boolean; isInternetReachable: boolean }) {
  mockNetInfoFetchState = state;
  mockNetInfoListeners.forEach((listener) => listener(state));
}

// Imported after the mock setup above so the connectivity module is already
// replaced when this module graph is first evaluated.
import {
  RESOURCE_TIMEOUT_MS,
  useResource,
  type LoaderResult,
} from '../../../src/redesign-v2/state/useResource';
import { statusForError } from '../../../src/redesign-v2/state/resourceState';

function Probe<T>({
  loader,
  isEmpty,
  resourceKey,
  onCommit,
}: {
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>;
  isEmpty?: (data: T) => boolean;
  resourceKey?: string;
  onCommit?: (data: T | null, refreshing: boolean) => void;
}) {
  const state = useResource(loader, { isEmpty, key: resourceKey });
  React.useLayoutEffect(() => { onCommit?.(state.data, state.refreshing); }, [onCommit, state.data, state.refreshing]);
  return (
    <>
      <Text>{state.status}</Text>
      <Text>{state.refreshing ? 'refreshing' : 'idle'}</Text>
      <Text>{state.truncated ? `shown:${state.truncated.shown}` : 'no-truncation'}</Text>
      <Text>{Array.isArray(state.data) ? (state.data as unknown[]).join('|') : 'no-data'}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Refresh" onPress={state.reload}>
        <Text>refresh</Text>
      </Pressable>
    </>
  );
}

beforeEach(() => {
  mockNetInfoListeners = [];
  mockNetInfoFetchState = { isConnected: true, isInternetReachable: true };
});

describe('useResource - reachable states through the real hook', () => {
  it('keeps transport failures retryable without changing genuine unavailability or access decisions', () => {
    expect(statusForError({ code: 'NETWORK_UNAVAILABLE', message: 'offline', retryable: true })).toBe('error');
    expect(statusForError({ code: 'REQUEST_TIMEOUT', message: 'timed out', retryable: true })).toBe('error');
    expect(statusForError({ code: 'MOBILE_UNAVAILABLE', message: 'absent', retryable: false })).toBe('unavailable');
    expect(statusForError({ code: 'NETWORK_UNAVAILABLE', status: 404, message: 'absent', retryable: false })).toBe('unavailable');
    expect(statusForError({ code: 'HTTP_401', status: 401, message: 'sign in', retryable: false })).toBe('reauthenticate');
    expect(statusForError({ code: 'HTTP_403', status: 403, message: 'denied', retryable: false })).toBe('denied');
    expect(statusForError({ code: 'HTTP_428', status: 428, message: 'terms', retryable: false })).toBe('terms');
  });

  it('moves from loading to ready without ever claiming empty', async () => {
    const view = render(<Probe loader={async () => ({ ok: true as const, data: ['a'] })} />);
    expect(view.getByText('loading')).toBeTruthy();
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
  });

  it('reports partial, with what it actually showed, when the loader caps the list', async () => {
    const view = render(
      <Probe
        loader={async () => ({
          ok: true as const,
          data: Array.from({ length: 50 }, (_, index) => index),
          truncation: { shown: 50, capped: true },
        })}
      />,
    );
    await waitFor(() => expect(view.getByText('partial')).toBeTruthy());
    expect(view.getByText('shown:50')).toBeTruthy();
  });

  it('reports offline, not error, when the device has no connection', async () => {
    setConnectivity({ isConnected: false, isInternetReachable: false });
    const view = render(
      <Probe
        loader={async () => ({
          ok: false as const,
          error: { code: 'NETWORK_UNAVAILABLE', message: 'no network', retryable: true },
        })}
      />,
    );
    await waitFor(() => expect(view.getByText('offline')).toBeTruthy());
  });

  it('keeps previous data on screen while a new loader refetches', async () => {
    let resolveSecond: (value: LoaderResult<string[]>) => void = () => undefined;
    const firstLoader = async () => ({ ok: true as const, data: ['first'] });
    const secondLoader = () =>
      new Promise<LoaderResult<string[]>>((resolve) => {
        resolveSecond = resolve;
      });
    const onCommit = jest.fn();

    function Wrapper({
      loader,
    }: {
      loader: (signal: AbortSignal) => Promise<LoaderResult<string[]>>;
    }) {
      return <Probe loader={loader} resourceKey="same-question" onCommit={onCommit} />;
    }

    const view = render(<Wrapper loader={firstLoader} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('first')).toBeTruthy();

    view.rerender(<Wrapper loader={secondLoader} />);
    await waitFor(() => expect(view.getByText('refreshing')).toBeTruthy());
    // The old data is still on screen; the refetch has not wiped it.
    expect(view.getByText('first')).toBeTruthy();

    await act(async () => {
      resolveSecond({ ok: true, data: ['second'] });
    });
    await waitFor(() => expect(view.getByText('second')).toBeTruthy());
    expect(onCommit).toHaveBeenCalledWith(['second'], false);
    expect(onCommit).not.toHaveBeenCalledWith(['second'], true);
  });

  it('says the connection is gone instead of quietly keeping the last numbers', async () => {
    // A lift, a basement, a train. The rows already fetched used to stay up
    // under a small "may be out of date" caption that the owner has usually
    // scrolled past, so a security tab that had not heard from the server in an
    // hour still read as live. The app's own offline copy promises "showing
    // nothing rather than something out of date" - this is that promise kept.
    let outcome: LoaderResult<string[]> = { ok: true, data: ['a'] };
    // One loader identity throughout, so keeping the rows is genuinely on the
    // table: this is the same question being asked again, not a new one.
    const loader = async () => outcome;

    const view = render(<Probe loader={loader} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('a')).toBeTruthy();

    outcome = {
      ok: false,
      error: { code: 'request_failed', message: 'no route to host', retryable: true },
    };
    act(() => setConnectivity({ isConnected: false, isInternetReachable: false }));
    fireEvent.press(view.getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(view.getByText('offline')).toBeTruthy());
    expect(view.getByText('no-data')).toBeTruthy();
  });

  it('says the connection is gone even when no request had to fail to notice', async () => {
    // The commoner half of the same lie, and the one the earlier test could not
    // catch: the owner opens the tab, reads it, walks into a lift. Nothing is
    // fetching, so nothing fails, so nothing used to change on screen - an hour
    // later a security tab still showed those counts as though they were live.
    const loader = jest.fn(async () => ({ ok: true as const, data: ['a'] }));
    const view = render(<Probe loader={loader} />);
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('a')).toBeTruthy();
    expect(loader).toHaveBeenCalledTimes(1);

    act(() => setConnectivity({ isConnected: false, isInternetReachable: false }));

    await waitFor(() => expect(view.getByText('offline')).toBeTruthy());
    expect(view.getByText('no-data')).toBeTruthy();
    expect(loader).toHaveBeenCalledTimes(1);

    // The restored connection refetches once rather than treating old rows
    // as current merely because the phone has a signal again.
    act(() => setConnectivity({ isConnected: true, isInternetReachable: true }));
    await waitFor(() => expect(view.getByText('ready')).toBeTruthy());
    expect(view.getByText('a')).toBeTruthy();
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
  });

  it('recovers an offline failed Retry into a fresh row after the connection returns', async () => {
    let fresh = false;
    const loader = jest.fn(async (): Promise<LoaderResult<string[]>> => {
      if (!mockNetInfoFetchState.isConnected) {
        return { ok: false, error: { code: 'NETWORK_UNAVAILABLE', message: 'No network', retryable: true } };
      }
      return { ok: true, data: [fresh ? 'fresh-row' : 'old-row'] };
    });
    const view = render(<Probe loader={loader} resourceKey="recordings" />);
    await waitFor(() => expect(view.getByText('old-row')).toBeTruthy());
    expect(loader).toHaveBeenCalledTimes(1);

    act(() => setConnectivity({ isConnected: false, isInternetReachable: false }));
    await waitFor(() => expect(view.getByText('offline')).toBeTruthy());
    expect(loader).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(loader).toHaveBeenCalledTimes(2));
    expect(view.getByText('offline')).toBeTruthy();

    fresh = true;
    act(() => setConnectivity({ isConnected: true, isInternetReachable: true }));
    await waitFor(() => expect(view.getByText('fresh-row')).toBeTruthy());
    expect(view.getByText('ready')).toBeTruthy();
    expect(view.queryByText('unavailable')).toBeNull();
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it('stops waiting on a request that never answers and offers a way out', async () => {
    // A captive portal answers the connectivity check, so the offline screen
    // never appears; without a deadline the owner sat on a shimmering grey
    // placeholder with nothing to press and no way out but force-quitting.
    jest.useFakeTimers();
    try {
      const view = render(<Probe loader={() => new Promise<LoaderResult<string[]>>(() => {})} />);
      expect(view.getByText('loading')).toBeTruthy();

      await act(async () => {
        jest.advanceTimersByTime(RESOURCE_TIMEOUT_MS);
      });

      // 'error' is what puts "Could not load" and a working Try again on screen.
      expect(view.getByText('error')).toBeTruthy();
      expect(view.getByText('idle')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });
});
