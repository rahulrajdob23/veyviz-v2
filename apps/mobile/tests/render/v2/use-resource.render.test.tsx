import React from 'react';
import { Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';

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
import { useResource, type LoaderResult } from '../../../src/redesign-v2/state/useResource';

function Probe<T>({
  loader,
  isEmpty,
}: {
  loader: (signal: AbortSignal) => Promise<LoaderResult<T>>;
  isEmpty?: (data: T) => boolean;
}) {
  const state = useResource(loader, { isEmpty });
  return (
    <>
      <Text>{state.status}</Text>
      <Text>{state.refreshing ? 'refreshing' : 'idle'}</Text>
      <Text>{state.truncated ? `shown:${state.truncated.shown}` : 'no-truncation'}</Text>
      <Text>{Array.isArray(state.data) ? (state.data as unknown[]).join('|') : 'no-data'}</Text>
    </>
  );
}

beforeEach(() => {
  mockNetInfoListeners = [];
  mockNetInfoFetchState = { isConnected: true, isInternetReachable: true };
});

describe('useResource - reachable states through the real hook', () => {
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

    function Wrapper({
      loader,
    }: {
      loader: (signal: AbortSignal) => Promise<LoaderResult<string[]>>;
    }) {
      return <Probe loader={loader} />;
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
  });
});
