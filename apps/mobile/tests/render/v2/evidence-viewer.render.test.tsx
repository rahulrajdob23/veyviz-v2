// apps/mobile/tests/render/v2/evidence-viewer.render.test.tsx
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';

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
import { palette } from '../../../src/redesign-v2/design-system/tokens';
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
  it('holds evidence through foreground validation and discards the previous clip completion', async () => {
    const { services, previewDeferred, clipDeferred } = harness();
    const validatedClip = deferred<unknown>();
    services.evidenceRuntime.prepareClipPlayback.mockReturnValueOnce(clipDeferred.promise)
      .mockReturnValueOnce(validatedClip.promise);
    const screen = (checkingForegroundAccess: boolean) => <ThemeProvider scheme="dark">
      <ServicesProvider value={{ ...services, checkingForegroundAccess } as never}>
        <EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />
      </ServicesProvider>
    </ThemeProvider>;
    const view = render(screen(false));
    await act(async () => {
      previewDeferred.resolve({ ok: true, data: { alertId: 'alert-1', uri: 'file:///old.jpg', expiresAt: '' } });
    });
    expect(view.getByTestId('evidence-viewer.still')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Play video' }));
    expect(services.evidenceRuntime.prepareClipPlayback).toHaveBeenCalledTimes(1);

    view.rerender(screen(true));
    expect(view.queryByRole('header')).toBeNull();
    expect(view.queryByTestId('evidence-viewer.still')).toBeNull();
    expect(view.queryByTestId('evidence-viewer.video')).toBeNull();
    expect(services.evidenceRuntime.loadPreview).toHaveBeenCalledTimes(1);
    expect(services.evidenceRuntime.prepareClipPlayback).toHaveBeenCalledTimes(1);

    view.rerender(screen(false));
    expect(services.evidenceRuntime.prepareClipPlayback).toHaveBeenCalledTimes(2);
    const clip = (uri: string) => ({ ok: true, data: { alertId: 'alert-1', source: { uri }, expiresAt: '' } });
    await act(async () => { clipDeferred.resolve(clip('file:///stale.mp4')); });
    expect(view.queryByTestId('evidence-viewer.video')).toBeNull();
    await act(async () => { validatedClip.resolve(clip('file:///current.mp4')); });
    expect(view.getByTestId('evidence-viewer.video')).toBeTruthy();
  });

  it('discards a late still authorization from the previous session for the same alert', async () => {
    const old = harness();
    const current = harness();
    current.services.session = { ...current.services.session, accessToken: 'new-token', principalId: 'principal-b' };
    const screen = (services: unknown) => <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />
      </ServicesProvider>
    </ThemeProvider>;
    const view = render(screen(old.services));
    view.rerender(screen(current.services));

    await act(async () => {
      old.previewDeferred.resolve({ ok: true, data: { alertId: 'alert-1', uri: 'file:///old.jpg', expiresAt: '' } });
    });
    expect(view.queryByTestId('evidence-viewer.still')).toBeNull();

    await act(async () => {
      current.previewDeferred.resolve({ ok: true, data: { alertId: 'alert-1', uri: 'file:///current.jpg', expiresAt: '' } });
    });
    expect(view.getByTestId('evidence-viewer.still').props.source.uri).toBe('file:///current.jpg');
  });

  it('retains the exact English configured alert title independently of replay while media is unavailable', async () => {
    const { services, previewDeferred } = harness();
    const title = 'TEST REPLAY —   operator_code_01  ';
    const view = wrap(<EvidenceViewerScreen evidence={evidence({ title, testReplay: true })} onClose={jest.fn()} />, services);
    expect(view.getByRole('header').props.children).toBe(title);
    expect(view.getByLabelText('TEST REPLAY')).toBeTruthy();
    await act(async () => {
      previewDeferred.resolve({ ok: false, error: { status: 403, message: 'Denied', retryable: false } });
      await Promise.resolve();
    });
    expect(view.getByRole('header').props.children).toBe(title);
    expect(view.getByLabelText('TEST REPLAY')).toBeTruthy();
  });

  it('preserves the exact configured camera name in the evidence caption', async () => {
    const { services, previewDeferred } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence({ cameraName: '  camera_code-01  ' })} onClose={jest.fn()} />, services);
    await act(async () => {
      previewDeferred.resolve({ ok: true, data: { alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' }, meta: {} });
      await Promise.resolve();
    });
    const name = within(view.getByTestId('evidence-viewer.caption')).getByText(/camera_code-01/);
    expect(name.props.children).toBe('  camera_code-01  ');
  });

  it('retains the English replay warning while evidence loads or fails and never infers it from a camera name', async () => {
    const { services, previewDeferred } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence({ testReplay: true })} onClose={jest.fn()} />, services);
    expect(view.getByLabelText('TEST REPLAY')).toBeTruthy();
    await act(async () => {
      previewDeferred.resolve({ ok: false, error: { code: 'HTTP_503', status: 503, message: 'Unavailable', retryable: true } });
      await Promise.resolve();
    });
    expect(view.getByLabelText('TEST REPLAY')).toBeTruthy();
    view.unmount();
    const live = wrap(<EvidenceViewerScreen evidence={evidence({ cameraName: 'TEST REPLAY Camera' })} onClose={jest.fn()} />, harness().services);
    expect(live.queryByLabelText('TEST REPLAY')).toBeNull();
  });

  it('keeps metadata outside contained still and video viewports while retaining protected media and close behavior', async () => {
    const { services, previewDeferred, clipDeferred } = harness();
    const onClose = jest.fn();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={onClose} />, services);
    await act(async () => {
      previewDeferred.resolve({ ok: true, data: { alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' }, meta: {} });
      await Promise.resolve();
    });
    const assertSeparateCaption = () => {
      const frame = view.getByTestId('evidence-viewer.frame');
      const caption = view.getByTestId('evidence-viewer.caption');
      expect(within(frame).queryByText('Main Entrance')).toBeNull();
      expect(within(frame).queryByText('Apex Warehouse \u00B7 Loading bay')).toBeNull();
      expect(within(caption).getByText('Main Entrance')).toBeTruthy();
      expect(within(caption).getByText('Apex Warehouse \u00B7 Loading bay')).toBeTruthy();
      expect(StyleSheet.flatten(caption.props.style).position).not.toBe('absolute');
      expect(StyleSheet.flatten(caption.props.style).flexShrink).toBe(0);
      expect(StyleSheet.flatten(frame.props.style)).toMatchObject({ flex: 1, minHeight: 0, width: '100%' });
    };
    assertSeparateCaption();
    expect(view.getByTestId('evidence-viewer.still').props.resizeMode).toBe('contain');
    expect(view.getByTestId('evidence-viewer.still').props.source).toEqual({ uri: 'file:///still.jpg' });
    fireEvent.press(view.getByRole('button', { name: 'Play video' }));
    await act(async () => {
      clipDeferred.resolve({ ok: true, data: { alertId: 'alert-1', kind: 'clip', uri: 'file:///clip.mp4', source: { uri: 'file:///clip.mp4' }, expiresAt: '' }, meta: {} });
      await Promise.resolve();
    });
    await view.findByTestId('evidence-viewer.video');
    assertSeparateCaption();
    expect(services.evidenceRuntime.loadPreview).toHaveBeenCalledTimes(1);
    expect(services.evidenceRuntime.prepareClipPlayback).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByLabelText('Close evidence viewer'));
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(services.evidenceRuntime.handleNavigationAway).toHaveBeenCalledTimes(1);
  });

  it('shows the title and the real timestamp', () => {
    const { services } = harness();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />, services);
    expect(view.getByText('Evidence')).toBeTruthy();
    const expected = new Date('2026-07-26T21:04:37.000Z').toLocaleString('en-US');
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

  it('fills the portrait and landscape viewport while keeping media controls and the same evidence', async () => {
    const originalWindow = Dimensions.get('window');
    const originalScreen = Dimensions.get('screen');
    const landscape = { width: 720, height: 360, scale: 2, fontScale: 1.35 };
    try {
      const { services, previewDeferred } = harness();
      const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={jest.fn()} />, services);
      await act(async () => {
        previewDeferred.resolve({
          ok: true,
          data: { alertId: 'alert-1', kind: 'preview', uri: 'file:///still.jpg', expiresAt: '' },
          meta: {},
        });
      });
      expect(StyleSheet.flatten((await view.findByTestId('evidence-viewer.frame')).props.style).flex).toBe(1);
      act(() => Dimensions.set({ window: landscape, screen: landscape }));
      expect(StyleSheet.flatten(view.getByTestId('evidence-viewer.frame').props.style)).toMatchObject({ flex: 1, width: '100%' });
      expect(StyleSheet.flatten(view.getByTestId('evidence-viewer.caption').props.style).flexDirection).toBe('row');
      expect(view.getByTestId('evidence-viewer.still').props.resizeMode).toBe('contain');
      expect(view.getByRole('button', { name: 'Still image' })).toBeTruthy();
      expect(view.getByRole('button', { name: 'Play video' })).toBeTruthy();
      expect(view.getByLabelText('Close evidence viewer')).toBeTruthy();
      expect(services.evidenceRuntime.loadPreview).toHaveBeenCalledTimes(1);
    } finally {
      act(() => Dimensions.set({ window: originalWindow, screen: originalScreen }));
    }
  });

  // The metadata band keeps both lines readable independently of the image.
  it('writes both separate caption lines in the full text colour', async () => {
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

    const name = StyleSheet.flatten(view.getByText('Main Entrance').props.style);
    const place = StyleSheet.flatten(view.getByText('Apex Warehouse · Loading bay').props.style);
    expect(name.color).toBe(palette.dark.text);
    expect(place.color).toBe(palette.dark.text);
    // Same colour, so size and weight are what keep the two lines apart - the
    // place line must never end up reading as part of the camera's name.
    expect(place.fontSize).toBeLessThan(name.fontSize as number);
    expect(place.fontFamily).not.toBe(name.fontFamily);
  });

  it('stops the caption growing with the phone text setting, so it cannot swallow the picture', async () => {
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

    expect(view.getByText('Main Entrance').props.maxFontSizeMultiplier).toBeLessThanOrEqual(1.5);
    expect(
      view.getByText('Apex Warehouse · Loading bay').props.maxFontSizeMultiplier,
    ).toBeLessThanOrEqual(1.5);
    expect(view.getByText('Still image').props.maxFontSizeMultiplier).toBeLessThanOrEqual(1.5);
  });

  it('shows the whole "no evidence" sentence at the owner\'s own text size', () => {
    const { services } = harness();
    const view = wrap(
      <EvidenceViewerScreen
        evidence={evidence({ hasPreview: false, hasClip: false })}
        onClose={jest.fn()}
      />,
      services,
    );
    const message = view.getByText('No video was captured for this alert.');
    // This copy used to sit inside the fixed 16:9 crop, so it had to be capped or it
    // pushed the media buttons off the bottom. It now stands alone on a plain
    // scrolling background, and capping it there would shrink the text of exactly the
    // owner who asked their phone for larger text. No cap is the correct answer now.
    expect(message.props.maxFontSizeMultiplier).toBeUndefined();
    // Unchanged guarantee: never truncated. The sentence names what is missing, and
    // half of it names nothing.
    expect(message.props.numberOfLines).toBeUndefined();
  });

  it('calls onClose when the close button is pressed', () => {
    const { services } = harness();
    const onClose = jest.fn();
    const view = wrap(<EvidenceViewerScreen evidence={evidence()} onClose={onClose} />, services);
    fireEvent.press(view.getByLabelText('Close evidence viewer'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
