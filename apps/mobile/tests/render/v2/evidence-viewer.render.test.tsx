// apps/mobile/tests/render/v2/evidence-viewer.render.test.tsx
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';

jest.mock('../../../src/native/media/NativeAlertEvidenceVideoSurface', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return {
    NativeAlertEvidenceVideoSurface: (props: { label: string }) =>
      ReactLib.createElement(View, {
        accessibilityLabel: `${props.label} protected video evidence`,
        testID: 'evidence-viewer.video',
      }),
  };
});

import {
  EvidenceViewerScreen,
  type EvidenceViewerAlert,
} from '../../../src/redesign-v2/alerts/EvidenceViewerScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

function evidence(overrides: Partial<EvidenceViewerAlert> = {}): EvidenceViewerAlert {
  return {
    alertId: 'alert-1',
    cameraName: 'Main Entrance',
    location: 'Apex Warehouse · Loading bay',
    occurredAt: '2026-07-26T21:04:37.000Z',
    hasPreview: true,
    hasClip: true,
    ...overrides,
  };
}

function harness(
  overrides: {
    loadPreview?: () => ReturnType<typeof deferred<unknown>>['promise'];
    prepareClipPlayback?: () => ReturnType<typeof deferred<unknown>>['promise'];
  } = {},
) {
  const previewDeferred = deferred<unknown>();
  const clipDeferred = deferred<unknown>();
  const services = {
    session: { accessToken: 'token', tenantId: 'tenant-a', principalId: 'principal-a' },
    evidenceRuntime: {
      loadPreview: jest.fn(overrides.loadPreview ?? (() => previewDeferred.promise)),
      prepareClipPlayback: jest.fn(overrides.prepareClipPlayback ?? (() => clipDeferred.promise)),
      handleNavigationAway: jest.fn(async () => undefined),
    },
  };
  return { services, previewDeferred, clipDeferred };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function wrap(node: React.ReactElement, services: unknown) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>{node}</ServicesProvider>
    </ThemeProvider>,
  );
}

describe('EvidenceViewerScreen', () => {
  it('shows the title and the real timestamp', () => {
    const { services } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />, services);
    expect(view.getByText('Evidence')).toBeTruthy();
    // Computed the same way the screen does (local-time getters), rather than a
    // hardcoded literal, so the test does not depend on the runner's timezone.
    const occurred = new Date('2026-07-26T21:04:37.000Z');
    const pad = (n: number) => String(n).padStart(2, '0');
    const expected =
      `${occurred.getFullYear()}-${pad(occurred.getMonth() + 1)}-${pad(occurred.getDate())}` +
      ` · ${pad(occurred.getHours())}:${pad(occurred.getMinutes())}:${pad(occurred.getSeconds())}`;
    expect(view.getByText(expected)).toBeTruthy();
  });

  it('shows an em dash, never a fabricated time, when occurredAt is missing', () => {
    const { services } = harness();
    const view = wrap(
      <EvidenceViewerScreen evidence={evidence({ occurredAt: null })} onClose={jest.fn()} />,
      services,
    );
    expect(view.getByText('—')).toBeTruthy();
  });

  it('shows "Evidence is being prepared" while the still is loading, not a bare spinner', async () => {
    const { services, previewDeferred } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />, services);
    expect(view.getByText('Evidence is being prepared')).toBeTruthy();

    await act(async () => {
      previewDeferred.resolve({
        ok: true,
        data: { alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' },
        meta: {},
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(view.getByTestId('evidence-viewer.still')).toBeTruthy());
  });

  it('shows the camera name and human location over the media, in a scrim', async () => {
    const { services, previewDeferred } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />, services);
    await act(async () => {
      previewDeferred.resolve({
        ok: true,
        data: { alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' },
        meta: {},
      });
      await Promise.resolve();
    });
    expect(view.getByText('Main Entrance')).toBeTruthy();
    expect(view.getByText('Apex Warehouse · Loading bay')).toBeTruthy();
  });

  it('offers Sign in again on a 401, not a generic error', async () => {
    const { services, previewDeferred } = harness();
    const view = wrap(
      <EvidenceViewerScreen
        evidence={evidence()}
        onClose={jest.fn()}
        onReauthenticate={jest.fn()}
      />,
      services,
    );
    await act(async () => {
      previewDeferred.resolve({
        ok: false,
        error: {
          code: 'MOBILE_SESSION_EXPIRED',
          message: 'expired',
          retryable: false,
          status: 401,
        },
        meta: {},
      });
      await Promise.resolve();
    });
    expect(view.getByText('Sign in again')).toBeTruthy();
  });

  it('switches to video and plays the clip when "Play video" is pressed', async () => {
    const { services, previewDeferred, clipDeferred } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />, services);
    await act(async () => {
      previewDeferred.resolve({
        ok: true,
        data: { alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' },
        meta: {},
      });
      await Promise.resolve();
    });

    fireEvent.press(view.getByLabelText('Play video'));
    expect(view.getByText('Evidence is being prepared')).toBeTruthy();

    await act(async () => {
      clipDeferred.resolve({
        ok: true,
        data: {
          alertId: 'alert-1',
          kind: 'clip',
          uri: 'file:///clip.mp4',
          source: { uri: 'file:///clip.mp4' },
          expiresAt: '',
        },
        meta: {},
      });
      await Promise.resolve();
    });

    await waitFor(() => expect(view.getByTestId('evidence-viewer.video')).toBeTruthy());
  });

  it('names the missing evidence rather than showing a blank card when there is no clip', () => {
    const { services } = harness();
    const view = wrap(
      <EvidenceViewerScreen
        evidence={evidence({ hasPreview: false, hasClip: false })}
        onClose={jest.fn()}
      />,
      services,
    );
    expect(view.getByText('No video was captured for this alert.')).toBeTruthy();
  });

  it('calls onClose when the close button is pressed', () => {
    const { services } = harness();
    const onClose = jest.fn();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={onClose} />, services);
    fireEvent.press(view.getByLabelText('Close evidence viewer'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
