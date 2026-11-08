// apps/mobile/tests/render/v2/camera-detail.render.test.tsx
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { RefreshControl, StyleSheet } from 'react-native';

// useConnectivity loads this lazily; the installed native module has no
// native side under jest, so it is stubbed to report "online" rather than
// throwing partway through every fetch (mirrors home-navigator.render.test.tsx).
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  addEventListener: () => () => undefined,
  fetch: () => Promise.resolve({ isConnected: true, isInternetReachable: true }),
}));

import { CameraDetailScreen } from '../../../src/redesign-v2/live/CameraDetailScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { fontFamily, fontSize } from '../../../src/redesign-v2/design-system/tokens';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { formatOccurredAt } from '../../../src/redesign-v2/alerts/alertProjection';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/translate';
import { age, whenExact } from '../../../src/redesign-v2/state/freshness';

const ALERT_OCCURRED_AT = '2026-10-14T10:00:00Z';

function apiResult<T>(data: T) {
  return Promise.resolve({ ok: true as const, data, meta: {} });
}

function buildApi(overrides: Partial<Record<string, jest.Mock>> = {}) {
  return {
    getCameraDetail: jest.fn(() =>
      apiResult({
        id: 'camera-1',
        name: 'Loading Dock C',
        siteId: 'site-1',
        zoneId: 'zone-1',
        status: 'online',
        updatedAt: new Date().toISOString(),
      }),
    ),
    listSites: jest.fn(() => apiResult([{ id: 'site-1', name: 'Central Distribution' }])),
    listZones: jest.fn(() => apiResult([{ id: 'zone-1', name: 'Loading bay' }])),
    getAlerts: jest.fn(() =>
      apiResult([
        {
          id: 'alert-1',
          title: 'Person detected after hours',
          severity: 'critical',
          status: 'open',
          occurredAt: ALERT_OCCURRED_AT,
        },
      ]),
    ),
    getRecordings: jest.fn(() =>
      apiResult([
        {
          id: 'rec-1',
          cameraId: 'camera-1',
          cameraName: 'Loading Dock C',
          startedAt: new Date().toISOString(),
          durationSeconds: 38,
          status: 'ready',
          hasClip: true,
        },
      ]),
    ),
    getLiveGroups: jest.fn(() =>
      apiResult([
        {
          identity: { resourceId: 'camera-1', cameraId: 'cam-01', siteId: 'site-1' },
          sourceStatus: 'online',
          healthState: 'streaming',
        },
      ]),
    ),
    ...overrides,
  };
}

function wrap(node: React.ReactElement, api = buildApi()) {
  const services = {
    api,
    session: {},
    sites: [{ id: 'site-1', name: 'Central Distribution' }],
    workspaces: [{ tenantId: 'tenant-1', displayLabel: 'Apex Warehouse' }],
    activeWorkspaceId: 'tenant-1',
    onOpenAccount: jest.fn(),
  };
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <ScopeProvider>{node}</ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('CameraDetailScreen', () => {
  it('English camera detail preserves exact configured code-like camera and alert names', async () => {
    await changeAppLanguage('en', 'en-US');
    const api = buildApi({
      getCameraDetail: jest.fn(() => apiResult({ id: 'camera-1', name: '  camera-1  ', status: 'online' })),
      getAlerts: jest.fn(() => apiResult([{ id: 'configured-alert', title: 'Old producer title', typeLabel: '  operator_code_01  ', testReplay: true, severity: 'high', status: 'new' }])),
    });
    const view = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, api);
    expect((await view.findByRole('header', { name: /camera-1/ })).props.children).toBe('  camera-1  ');
    expect((await view.findByText(/operator_code_01/)).props.children).toBe('TEST REPLAY —   operator_code_01  ');
    view.unmount();
    const exactApi = buildApi({ getCameraDetail: jest.fn(() => apiResult({ id: 'camera-1', name: 'camera-1', status: 'online' })) });
    const exact = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, exactApi);
    expect((await exact.findByRole('header', { name: 'camera-1' })).props.children).toBe('camera-1');
  });

  it.each(['en', 'ar'] as const)('shows the matched aged receipt offline in %s', async (language) => {
    const locale = language === 'ar' ? 'ar-SA' : 'en-US';
    const receipt = '2026-10-01T07:00:00.123Z';
    await act(async () => { await changeAppLanguage(language, locale); });
    try {
      const api = buildApi({ getLiveGroups: jest.fn(() => apiResult([
        { identity: { resourceId: 'another-camera', cameraId: 'cam-01' }, lastFrameAt: '2026-10-15T07:00:00.000Z' },
        { identity: { resourceId: 'camera-1', cameraId: 'cam-01', siteId: 'site-1' }, sourceStatus: 'offline', lastFrameAt: receipt },
      ])) });
      const view = wrap(<CameraDetailScreen cameraId="cam-01" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, api);
      expect(await view.findByText(language === 'ar' ? 'آخر إطار تم استلامه' : 'Last frame received')).toBeTruthy();
      expect(await view.findByText(`${age(receipt, undefined, { locale })} · ${whenExact(receipt, undefined, { locale })}`)).toBeTruthy();
      expect(view.getByText(language === 'ar' ? 'غير متصلة' : 'Offline')).toBeTruthy();
      expect(api.getLiveGroups).toHaveBeenCalledWith({}, { siteId: 'site-1' });
    } finally {
      await act(async () => { await changeAppLanguage('en', 'en-US'); });
    }
  });

  it.each([
    ['en', undefined], ['en', 'invalid'], ['en', '2026-02-30T00:00:00.000Z'],
    ['ar', undefined], ['ar', 'invalid'], ['ar', '2026-02-30T00:00:00.000Z'],
  ] as const)('keeps an absent or invalid receipt honest in %s: %s', async (language, lastFrameAt) => {
    await act(async () => { await changeAppLanguage(language, language === 'ar' ? 'ar-SA' : 'en-US'); });
    try {
    const api = buildApi({ getLiveGroups: jest.fn(() => apiResult([
      { identity: { resourceId: 'camera-1', cameraId: 'cam-01' }, sourceStatus: 'online', healthState: 'streaming', lastFrameAt },
    ])) });
    const view = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, api);
    expect(await view.findByText(language === 'ar' ? 'آخر إطار تم استلامه' : 'Last frame received')).toBeTruthy();
    expect(view.getByText(language === 'ar' ? 'لم يتم الإبلاغ' : 'Not reported')).toBeTruthy();
    expect(view.queryByText(/Invalid Date/)).toBeNull();
    } finally {
      await act(async () => { await changeAppLanguage('en', 'en-US'); });
    }
  });

  it('translates the held camera detail without another request', async () => {
    const api = buildApi();
    const view = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()}
      onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, api);
    await view.findByText('Online');
    const reads = Object.values(api).map((call) => call.mock.calls.length);
    try {
      await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
      expect(view.getByText('متصلة')).toBeTruthy();
      expect(view.getByText('التنبيهات الأخيرة')).toBeTruthy();
      expect(view.getByText('عاجل')).toBeTruthy();
      expect(Object.values(api).map((call) => call.mock.calls.length)).toEqual(reads);
    } finally {
      await act(async () => { await changeAppLanguage('en', 'en-US'); });
    }
  });

  it('opens a recent alert by its genuine ID through an accessible row', async () => {
    const onOpenAlert = jest.fn();
    const view = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} onOpenAlert={onOpenAlert} />);
    fireEvent.press(await view.findByRole('button', { name: `Person detected after hours. Urgent. ${formatOccurredAt(ALERT_OCCURRED_AT)}. New. Open alert details` }));
    expect(onOpenAlert).toHaveBeenCalledWith('alert-1');
  });

  it('keeps offline incident workflow separate from current health and distinguishes repeated alert rows', async () => {
    const onOpenAlert = jest.fn();
    const rows = [
      { id: 'offline-new', title: 'Cameras Offline', severity: 'high', status: 'open', occurredAt: ALERT_OCCURRED_AT },
      { id: 'offline-closed', title: 'Cameras Offline', severity: 'high', status: 'resolved', occurredAt: '2026-10-13T10:00:00Z' },
      { id: 'offline-acknowledged', title: 'Cameras Offline', severity: 'high', status: 'acknowledged', occurredAt: '2026-10-12T10:00:00Z' },
    ];
    const view = wrap(
      <CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} onOpenAlert={onOpenAlert} />,
      buildApi({ getAlerts: jest.fn(() => apiResult(rows)) }),
    );
    await view.findByText('Online');
    expect(view.getByText('Streaming')).toBeTruthy();
    expect(view.getByText('Not reported')).toBeTruthy();
    for (const [index, row] of rows.entries()) {
      const label = `Cameras Offline. High priority. ${formatOccurredAt(row.occurredAt)}. ${['New', 'Closed', 'Acknowledged'][index]}. Open alert details`;
      fireEvent.press(view.getByRole('button', { name: label }));
      expect(onOpenAlert).toHaveBeenLastCalledWith(row.id);
    }
    expect(view.getAllByRole('button', { name: /Open alert details$/ })).toHaveLength(3);
    expect(view.queryByRole('text', { name: 'High priority' })).toBeNull();
    expect(view.queryByText(/Last seen/)).toBeNull();
  });

  it('states missing workflow and occurrence without treating the online camera as resolution', async () => {
    const view = wrap(
      <CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />,
      buildApi({ getAlerts: jest.fn(() => apiResult([{ id: 'unknown-status', title: 'Cameras Offline', occurredAt: 'invalid' }])) }),
    );
    expect(await view.findByText('Status not reported')).toBeTruthy();
    expect(view.getByText('Time unknown')).toBeTruthy();
    expect(view.getByText('Online')).toBeTruthy();
    expect(view.queryByText('Closed')).toBeNull();
    expect(view.queryByText('Acknowledged')).toBeNull();
  });

  it('keeps capped alerts and recordings notices in their respective sections', async () => {
    const api = buildApi({
      getAlerts: jest.fn(() => apiResult(Array.from({ length: 50 }, (_, index) => ({ id: `alert-${index}`, title: `Recent alert ${index}`, severity: 'high', occurredAt: '2026-10-14T10:00:00Z' })))),
      getRecordings: jest.fn(() => apiResult(Array.from({ length: 50 }, (_, index) => ({ id: `recording-${index}`, cameraId: 'camera-1', cameraName: 'Loading Dock C', startedAt: '2026-10-14T10:00:00Z', durationSeconds: 38, status: 'ready', hasClip: true })))),
    });
    const view = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} onOpenAlert={jest.fn()} />, api);
    expect(await view.findByText('Showing 50 recent alerts. More may be available for this camera.')).toBeTruthy();
    expect(view.getByText('Showing 50 recordings from this camera. More may be available.')).toBeTruthy();
    expect(view.queryByText(/more not loaded/)).toBeNull();
  });

  it('shows the location chain, health, recent alerts, and recordings using the design copy', async () => {
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
    );

    await waitFor(() => expect(view.getByRole('header', { name: 'Loading Dock C' })).toBeTruthy());

    expect(view.getByText('Apex Warehouse · Central Distribution · Loading bay')).toBeTruthy();
    expect(view.getByText('Source connection')).toBeTruthy();
    expect(view.getByText('Online')).toBeTruthy();
    expect(view.getByText('Stream status')).toBeTruthy();
    expect(view.getByText('Streaming')).toBeTruthy();
    expect(view.getByText('Not reported')).toBeTruthy();
    expect(view.getByText('Recent alerts')).toBeTruthy();
    expect(view.getByText('Person detected after hours')).toBeTruthy();
    expect(view.getByText(formatOccurredAt(ALERT_OCCURRED_AT))).toBeTruthy();
    expect(view.getByText('New')).toBeTruthy();
    expect(view.queryByText(/Last seen/)).toBeNull();
    expect(view.getByText('Urgent')).toBeTruthy();
    expect(view.getByText('Recordings from this camera')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy();
  });

  it('opens live view for this camera when the button is pressed', async () => {
    const onOpenLive = jest.fn();
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        onBack={jest.fn()}
        onOpenLive={onOpenLive}
        onOpenRecording={jest.fn()}
      />,
    );

    await waitFor(() => expect(view.getByRole('button', { name: 'Open live view' })).toBeTruthy());
    fireEvent.press(view.getByRole('button', { name: 'Open live view' }));
    expect(onOpenLive).toHaveBeenCalledWith('camera-1');
  });

  it('uses the unnamed camera header for a missing name and omits an unresolvable floor', async () => {
    await changeAppLanguage('en', 'en-US');
    const api = buildApi({
      getCameraDetail: jest.fn(() =>
        apiResult({
          id: 'camera-1',
          siteId: 'site-1',
          floorId: 'floor-1',
          status: 'offline',
        }),
      ),
      getLiveGroups: jest.fn(() =>
        apiResult([{ identity: { resourceId: 'camera-1', cameraId: 'cam-01' }, sourceStatus: 'offline' }]),
      ),
    });
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
      api,
    );

    await waitFor(() => expect(view.getByText('Offline')).toBeTruthy());
    expect(view.getByRole('header', { name: 'Unnamed camera' })).toBeTruthy();
    expect(view.queryByText('camera-1')).toBeNull();
    // No floor chip in the chain: there is no listFloors port to name floor-1.
    expect(view.queryByText(/floor-1/)).toBeNull();
  });

  it('uses the fresh scoped source answer over an older navigation value', async () => {
    const api = buildApi({
      getCameraDetail: jest.fn(() =>
        apiResult({ id: 'camera-1', name: 'Loading Dock C', siteId: 'site-1', zoneId: 'zone-1' }),
      ),
    });
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        liveCamera={{ cameraId: 'camera-1', health: 'offline' } as never}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
      api,
    );

    await waitFor(() => expect(view.getByText('Online')).toBeTruthy());
  });

  it('still says the status is not reported when the fresh live lookup has no matching row', async () => {
    // The fallback must not invent a state. With no live row and no status on
    // the detail row, the honest answer is that nobody said.
    const api = buildApi({
      getCameraDetail: jest.fn(() =>
        apiResult({ id: 'camera-1', name: 'Loading Dock C', siteId: 'site-1', zoneId: 'zone-1', status: 'online' }),
      ),
      getLiveGroups: jest.fn(() => apiResult([])),
    });
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
      api,
    );

    await waitFor(() => expect(view.getAllByText('Not reported').length).toBeGreaterThanOrEqual(2));
    expect(view.queryByText('Online')).toBeNull();
  });

  it('uses the canonical registry ID for recordings and the scoped live answer for a source-ID route', async () => {
    const api = buildApi({
      getCameraDetail: jest.fn(() =>
        apiResult({ id: 'camera-1', cameraId: 'cam-01', siteId: 'site-1', status: 'unknown' }),
      ),
      getAlerts: jest.fn((_session: unknown, _siteId: unknown, _page: unknown, filters: { cameraId: string }) =>
        apiResult(filters.cameraId === 'cam-01' ? [{ id: 'alert-source', title: 'Source alert' }] : []),
      ),
      getRecordings: jest.fn((_session: unknown, _siteId: unknown, _page: unknown, cameraId: string) =>
        apiResult(cameraId === 'camera-1' ? [{ id: 'recording-resource', cameraId: 'camera-1' }] : []),
      ),
    });
    const view = wrap(
      <CameraDetailScreen cameraId="cam-01" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />,
      api,
    );

    await waitFor(() => expect(view.getByText('Online')).toBeTruthy());
    expect(api.getLiveGroups).toHaveBeenCalledWith({}, { siteId: 'site-1' });
    expect(api.getAlerts).toHaveBeenCalledWith({}, 'site-1', 1, { cameraId: 'cam-01' });
    expect(api.getRecordings).toHaveBeenCalledWith({}, 'site-1', 1, 'camera-1');
    expect(view.getByText('Source alert')).toBeTruthy();
    expect(view.queryByText('No recordings for this camera yet.')).toBeNull();
  });

  it('matches the canonical live resource before an earlier camera with the same source ID', async () => {
    const api = buildApi({
      getLiveGroups: jest.fn(() =>
        apiResult([
          { identity: { resourceId: 'camera-other', cameraId: 'cam-01' }, sourceStatus: 'offline', healthState: 'stream_fault' },
          { identity: { resourceId: 'camera-1', cameraId: 'cam-01' }, sourceStatus: 'online', healthState: 'status_unavailable' },
        ]),
      ),
    });
    const view = wrap(
      <CameraDetailScreen cameraId="cam-01" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />,
      api,
    );
    await waitFor(() => expect(view.getByText('Online')).toBeTruthy());
    expect(view.getByText('Unavailable')).toBeTruthy();
    expect(view.queryByText('Offline')).toBeNull();
    expect(view.queryByText('Stream fault')).toBeNull();
    expect(view.queryByText('Live · healthy')).toBeNull();
  });

  it('does not infer stream health from an online source when the fresh row omits healthState', async () => {
    const api = buildApi({
      getLiveGroups: jest.fn(() => apiResult([
        { identity: { resourceId: 'camera-1', cameraId: 'cam-01' }, sourceStatus: 'online' },
      ])),
    });
    const view = wrap(
      <CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />,
      api,
    );
    await waitFor(() => expect(view.getByText('Online')).toBeTruthy());
    expect(view.getAllByText('Not reported')).toHaveLength(2); // stream and last frame
  });

  it.each(['SERVICE_UNAVAILABLE', 'FORBIDDEN'])('%s live lookup does not reuse stale health', async (code) => {
    const api = buildApi({
      getLiveGroups: jest.fn(() => Promise.resolve({
        ok: false as const,
        error: { code, message: 'Live lookup failed', retryable: code !== 'FORBIDDEN' },
      })),
    });
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        liveCamera={{ cameraId: 'camera-1', health: 'online' } as never}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
      api,
    );
    await waitFor(() => expect(view.getAllByText('Could not load')).toHaveLength(2));
    expect(view.queryByText('Online')).toBeNull();
  });

  it('a successful live row with unknown status does not reuse a previous online value', async () => {
    const api = buildApi({
      getLiveGroups: jest.fn(() => apiResult([
        { identity: { resourceId: 'camera-1', cameraId: 'cam-01' }, sourceStatus: 'unknown' },
      ])),
    });
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        liveCamera={{ cameraId: 'camera-1', health: 'online' } as never}
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
      api,
    );
    await waitFor(() => expect(view.getAllByText('Not reported').length).toBeGreaterThanOrEqual(2));
    expect(view.queryByText('Online')).toBeNull();
  });

  it('reloads this camera on a pull down, the same as backing out and back in', async () => {
    const api = buildApi();
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
      api,
    );

    await waitFor(() => expect(view.getByRole('header', { name: 'Loading Dock C' })).toBeTruthy());
    expect(api.getCameraDetail).toHaveBeenCalledTimes(1);

    view.UNSAFE_getByType(RefreshControl).props.onRefresh();
    await waitFor(() => expect(api.getCameraDetail).toHaveBeenCalledTimes(2));
  });

  it('shows source, stream and frame labels distinctly', async () => {
    const view = wrap(
      <CameraDetailScreen
        cameraId="camera-1"
        onBack={jest.fn()}
        onOpenLive={jest.fn()}
        onOpenRecording={jest.fn()}
      />,
    );

    await waitFor(() => expect(view.getByText('Not reported')).toBeTruthy());

    const statusLabel = StyleSheet.flatten(view.getByText('Source connection').props.style) as {
      fontSize?: number;
      fontFamily?: string;
    };
    const streamLabel = StyleSheet.flatten(view.getByText('Stream status').props.style) as {
      fontSize?: number;
      fontFamily?: string;
    };
    const frameLabel = StyleSheet.flatten(view.getByText('Last frame received').props.style) as {
      fontSize?: number;
      fontFamily?: string;
    };
    const frameValue = StyleSheet.flatten(view.getByText('Not reported').props.style) as {
      fontSize?: number;
      fontFamily?: string;
    };

    expect(statusLabel.fontSize).toBe(fontSize.caption);
    expect(statusLabel.fontFamily).toBe(fontFamily.semibold);
    expect(streamLabel.fontSize).toBe(fontSize.caption);
    expect(streamLabel.fontFamily).toBe(fontFamily.semibold);
    expect(frameLabel.fontSize).toBe(fontSize.caption);
    expect(frameLabel.fontFamily).toBe(fontFamily.semibold);
    // Unknown is the honest answer until a frame timestamp crosses the contract.
    expect(frameValue.fontSize).toBe(fontSize.section);
    expect(frameValue.fontFamily).toBe(fontFamily.bold);
    expect(frameValue.fontSize).toBeGreaterThan(frameLabel.fontSize as number);
  });
});


it.each(['01', '02'])('preserves the full camera identity and suffix %s in the Arabic single-line middle-ellipsis header', async suffix => {
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  let view: ReturnType<typeof wrap> | undefined;
  try {
    const name = `Performance A2 north entrance monitoring camera with a long shared prefix Camera ${suffix}`;
    const api = buildApi({ getCameraDetail: jest.fn(() => apiResult({ id: 'camera-1', name, siteId: 'site-1', status: 'online' })) });
    view = wrap(<CameraDetailScreen cameraId="camera-1" onBack={jest.fn()} onOpenLive={jest.fn()} onOpenRecording={jest.fn()} />, api);
    const header = await view.findByRole('header', { name: new RegExp(`Camera ${suffix}`) });
    expect(header.props.numberOfLines).toBe(1);
    expect(header.props.ellipsizeMode).toBe('middle');
    expect(header.props.accessibilityLabel).toBe(header.props.children);
    expect(header.props.accessibilityLabel).toContain(name);
  } finally {
    view?.unmount();
    await act(async () => { await changeAppLanguage('en', 'en-US'); });
  }
});
