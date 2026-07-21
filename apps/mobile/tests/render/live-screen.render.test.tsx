import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

import {
  LiveScreen,
  calculateLiveGridLayout,
  reduceLiveViewablePreviewKeys,
} from '../../src/native/screens/LiveScreen';

jest.mock('../../src/native/hooks/useNativeSdPreview', () => ({
  useNativeSdPreview: () => ({ status: 'idle' }),
}));

jest.mock('react-native-webrtc', () => {
  const ReactRuntime = require('react');
  const { View } = require('react-native');
  return {
    RTCView: (props: Record<string, unknown>) => ReactRuntime.createElement(View, props),
  };
});

describe('LiveScreen rendered interactions', () => {
  it('reduces columns when content width or accessibility text cannot fit readable cards', () => {
    expect(calculateLiveGridLayout(390, 1)).toMatchObject({ columnCount: 2, cardWidth: 171 });
    expect(calculateLiveGridLayout(390, 1.5).columnCount).toBe(1);
    expect(calculateLiveGridLayout(768, 1.5).columnCount).toBe(2);
    expect(calculateLiveGridLayout(1180, 1).columnCount).toBe(4);
  });

  it('reduces transient and changed viewability reports without render churn', () => {
    const current = new Set(['camera-a', 'camera-b']);
    const identical = new Set(['camera-a', 'camera-b']);
    const transientEmpty = new Set<string>();
    const trueEmpty = new Set<string>();
    const changed = new Set(['camera-b', 'camera-c']);

    expect(reduceLiveViewablePreviewKeys(current, identical, 2)).toBe(current);
    expect(reduceLiveViewablePreviewKeys(current, transientEmpty, 2)).toBe(current);
    expect(reduceLiveViewablePreviewKeys(current, trueEmpty, 0)).toBe(trueEmpty);
    expect(reduceLiveViewablePreviewKeys(current, changed, 3)).toBe(changed);
  });

  it('clears camera search through an accessible deterministic control', () => {
    const onCameraPress = jest.fn();
    const result = render(
      <LiveScreen
        embedded
        onCameraPress={onCameraPress}
        previewEnabled={false}
        scopeLabel="Test site"
        zones={[
          {
            cameras: [
              {
                agentId: 'agent-1',
                cameraId: 'cam-1',
                id: 'resource-1',
                label: 'Lobby Camera',
                status: 'live',
              },
            ],
            id: 'zone-1',
            statusLabel: '1 ONLINE',
            title: 'Lobby',
          },
        ]}
      />,
    );

    const search = result.getByTestId('live.search.input');
    fireEvent.changeText(search, 'Lobby');
    expect(search.props.value).toBe('Lobby');

    fireEvent.press(result.getByTestId('live.search.clear'));
    expect(result.getByTestId('live.search.input').props.value).toBe('');

    fireEvent.press(result.getByTestId('live.camera.card.resource-1'));
    expect(onCameraPress).toHaveBeenCalledWith(
      expect.objectContaining({ cameraId: 'cam-1', id: 'resource-1', label: 'Lobby Camera' }),
    );
  });

  it('renders long camera identity separately from Preview Off state without duplicate connecting copy', () => {
    const result = render(
      <LiveScreen
        embedded
        previewMode="off"
        scopeLabel="Test site"
        zones={[
          {
            cameras: [
              {
                agentId: 'agent-1',
                cameraId: 'cam-1',
                id: 'resource-1',
                label: 'Extremely Long North Perimeter Loading Bay Security Camera Name',
                status: 'live',
              },
            ],
            id: 'zone-1',
            statusLabel: '1 ONLINE',
            title: 'North Perimeter Loading Bay With A Long Name',
          },
        ]}
      />,
    );

    expect(
      result.getByText('Extremely Long North Perimeter Loading Bay Security Camera Name'),
    ).toBeTruthy();
    expect(result.getByText('PREVIEW OFF')).toBeTruthy();
    expect(result.getByText('Previews are disabled.')).toBeTruthy();
    expect(result.queryByText('SECURE PREVIEW CONNECTING')).toBeNull();
  });

  it('keeps preview policy controls off the high-visibility live grid', () => {
    const result = render(
      <LiveScreen embedded previewMode="data-saver" scopeLabel="Test site" zones={[]} />,
    );

    expect(result.queryByText('Live preview policy')).toBeNull();
    expect(result.queryByLabelText('Use low-data still previews')).toBeNull();
  });
});

it('attaches the retained RTC handle and shows LIVE before start resolves', async () => {
  let resolveStart:
    | ((result: { ok: true; data: { cameraId: string; status: 'connected' }; meta: {} }) => void)
    | undefined;
  const onStartStreamPreview = jest.fn(
    (_camera, onRemoteStreamUrl: (streamUrl: string | undefined) => void) =>
      new Promise<{ ok: true; data: { cameraId: string; status: 'connected' }; meta: {} }>(
        (resolve) => {
          resolveStart = resolve;
          onRemoteStreamUrl('opaque-native-stream-handle');
        },
      ),
  );
  const result = render(
    <LiveScreen
      embedded
      onStartStreamPreview={onStartStreamPreview}
      previewMode="live"
      scopeLabel="Test site"
      zones={[
        {
          cameras: [
            {
              agentId: 'agent-1',
              cameraId: 'cam-1',
              id: 'resource-1',
              label: 'Lobby Camera',
              status: 'live',
            },
          ],
          id: 'zone-1',
          statusLabel: '1 ONLINE',
          title: 'Lobby',
        },
      ]}
    />,
  );

  await act(async () => {});
  expect(result.getByTestId('live.camera.rtc.resource-1').props.streamURL).toBe(
    'opaque-native-stream-handle',
  );
  expect(result.getByText('LIVE')).toBeTruthy();
  await act(async () =>
    resolveStart?.({ ok: true, data: { cameraId: 'cam-1', status: 'connected' }, meta: {} }),
  );
  expect(result.getByText('LIVE')).toBeTruthy();
});

it('accepts a retained callback only when the latest card state is active and mounted', async () => {
  const callbacks: Array<(streamUrl: string | undefined) => void> = [];
  const onStartStreamPreview = jest.fn(
    (_camera, onRemoteStreamUrl: (streamUrl: string | undefined) => void) =>
      new Promise<never>(() => {
        callbacks.push(onRemoteStreamUrl);
      }),
  );
  const telemetry = jest.spyOn(console, 'info').mockImplementation(() => undefined);
  const zones = [
    {
      cameras: [
        {
          agentId: 'agent-1',
          cameraId: 'cam-1',
          id: 'resource-1',
          label: 'Lobby Camera',
          status: 'live' as const,
        },
      ],
      id: 'zone-1',
      statusLabel: '1 ONLINE',
      title: 'Lobby',
    },
  ];
  const result = render(
    <LiveScreen
      embedded
      onStartStreamPreview={onStartStreamPreview}
      previewMode="live"
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => {});
  const retained = callbacks[0];
  expect(retained).toBeDefined();

  result.rerender(
    <LiveScreen
      embedded
      onStartStreamPreview={onStartStreamPreview}
      previewMode="off"
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => retained('must-be-ignored-while-offscreen'));
  expect(result.queryByTestId('live.camera.rtc.resource-1')).toBeNull();
  expect(telemetry).not.toHaveBeenCalled();

  result.rerender(
    <LiveScreen
      embedded
      onStartStreamPreview={onStartStreamPreview}
      previewMode="live"
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => retained('retained-native-stream-handle'));
  expect(result.getByTestId('live.camera.rtc.resource-1').props.streamURL).toBe(
    'retained-native-stream-handle',
  );
  expect(result.getByText('LIVE')).toBeTruthy();
  expect(telemetry).toHaveBeenCalledTimes(1);

  result.unmount();
  retained('must-be-ignored-after-unmount');
  expect(telemetry).toHaveBeenCalledTimes(1);
  telemetry.mockRestore();
});

it('restores an in-memory stream handle into a replacement card without logging it', async () => {
  const opaqueHandle = 'opaque-remount-stream-handle';
  const telemetry = jest.spyOn(console, 'info').mockImplementation(() => undefined);
  const zones = [
    {
      cameras: [
        {
          agentId: 'agent-1',
          cameraId: 'cam-1',
          id: 'resource-1',
          label: 'Lobby Camera',
          status: 'live' as const,
        },
      ],
      id: 'zone-1',
      statusLabel: '1 ONLINE',
      title: 'Lobby',
    },
  ];
  const onStartStreamPreview = jest.fn(() => new Promise<never>(() => undefined));
  const first = render(
    <LiveScreen
      embedded
      onStartStreamPreview={onStartStreamPreview}
      previewMode="live"
      remoteStreamUrls={{ 'resource-1': opaqueHandle }}
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => {});
  first.unmount();

  const replacement = render(
    <LiveScreen
      embedded
      onStartStreamPreview={onStartStreamPreview}
      previewMode="live"
      remoteStreamUrls={{ 'resource-1': opaqueHandle }}
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => {});
  expect(replacement.getByTestId('live.camera.rtc.resource-1').props.streamURL).toBe(opaqueHandle);
  expect(replacement.getByText('LIVE')).toBeTruthy();
  expect(telemetry.mock.calls.some((call) => JSON.stringify(call).includes(opaqueHandle))).toBe(
    false,
  );
  replacement.unmount();
  telemetry.mockRestore();
});
it('releases active card ownership through its exact owner-scoped cleanup', async () => {
  const firstStopStreamPreview = jest.fn();
  const secondStopStreamPreview = jest.fn();
  const startResult = Promise.resolve({
    ok: true as const,
    data: { cameraId: 'cam-1', status: 'connected' as const },
    meta: {},
  });
  const firstStart = jest.fn(() => startResult);
  const secondStart = jest.fn(() => startResult);
  const zones = [
    {
      cameras: [
        {
          agentId: 'agent-1',
          cameraId: 'cam-1',
          id: 'resource-1',
          label: 'Lobby Camera',
          status: 'live' as const,
        },
      ],
      id: 'zone-1',
      statusLabel: '1 ONLINE',
      title: 'Lobby',
    },
  ];
  const result = render(
    <LiveScreen
      embedded
      onStartStreamPreview={firstStart}
      onStopStreamPreview={firstStopStreamPreview}
      previewMode="live"
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  const equivalentZones = zones.map((zone) => ({
    ...zone,
    cameras: zone.cameras.map((camera) => ({ ...camera })),
  }));
  await act(async () => {});
  result.rerender(
    <LiveScreen
      embedded
      onStartStreamPreview={secondStart}
      onStopStreamPreview={secondStopStreamPreview}
      previewMode="live"
      scopeLabel="Test site"
      zones={equivalentZones}
    />,
  );
  await act(async () => {});
  expect(firstStart).toHaveBeenCalledTimes(1);
  expect(secondStart).not.toHaveBeenCalled();
  expect(firstStopStreamPreview).not.toHaveBeenCalled();
  expect(secondStopStreamPreview).not.toHaveBeenCalled();

  result.rerender(
    <LiveScreen
      embedded
      onStartStreamPreview={secondStart}
      onStopStreamPreview={secondStopStreamPreview}
      previewMode="off"
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => {});
  expect(secondStopStreamPreview).toHaveBeenCalledTimes(1);
  expect(secondStopStreamPreview).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'resource-1' }),
    expect.stringMatching(/^live-card-/),
  );
  result.unmount();

  const activeUnmount = render(
    <LiveScreen
      embedded
      onStartStreamPreview={firstStart}
      onStopStreamPreview={firstStopStreamPreview}
      previewMode="live"
      scopeLabel="Test site"
      zones={zones}
    />,
  );
  await act(async () => {});
  activeUnmount.unmount();
  expect(firstStopStreamPreview).toHaveBeenCalledTimes(1);
  expect(firstStopStreamPreview).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'resource-1' }),
    expect.stringMatching(/^live-card-/),
  );
});
