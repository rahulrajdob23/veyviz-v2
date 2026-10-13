// apps/mobile/tests/render/v2/native-recording-video-surface.render.test.tsx
//
// cameraName, momentLabel and hideCloseButton are all optional, and the only
// caller in the app (redesign-v2's RecordingPlayerScreen) supplies none of
// them. Both halves are covered here on purpose: the bare call must stay
// usable - a titled header with a working Close button - and the props must
// still be honoured, because that call site gaining a camera name and a moment
// is the outstanding fix and these tests are what will hold it to shape.
jest.mock('expo-video', () => ({
  useVideoPlayer: (
    _source: unknown,
    setup?: (instance: {
      loop: boolean;
      showNowPlayingNotification: boolean;
      staysActiveInBackground: boolean;
      play: () => void;
    }) => void,
  ) => {
    const instance = {
      loop: false,
      showNowPlayingNotification: false,
      staysActiveInBackground: false,
      status: 'readyToPlay',
      play: jest.fn(),
    };
    setup?.(instance);
    return instance;
  },
  VideoView: () => null,
}));
jest.mock('expo', () => ({
  // The real useEvent subscribes to player status changes; the tests below
  // never exercise that transition, so returning the initial state the
  // component asked for is enough to drive every branch under test.
  useEvent: (_emitter: unknown, _name: string, initial: unknown) => initial,
}));

import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { NativeRecordingVideoSurface } from '../../../src/native/media/NativeRecordingVideoSurface';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import type { PrivateRecordingVideoSource } from '../../../src/services/mobileRecordingPlaybackRuntime';

const source: PrivateRecordingVideoSource = {
  uri: 'https://example.veyviz.test/recording.mp4',
  headers: { authorization: 'Bearer token', 'cache-control': 'no-store' },
  contentType: 'progressive',
  useCaching: false,
};

function wrap(node: React.ReactElement) {
  return render(<ThemeProvider scheme="light">{node}</ThemeProvider>);
}

describe('NativeRecordingVideoSurface', () => {
  it('never names the streaming transport - the old footer sentence is gone', () => {
    const view = wrap(
      <NativeRecordingVideoSurface
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        source={source}
      />,
    );
    expect(view.queryByText(/media proxy/i)).toBeNull();
    expect(view.getByText('This recording stops playing when you leave this screen.')).toBeTruthy();
  });

  it('falls back to a plain title and keeps the Close button for the legacy caller, who passes no new props', () => {
    const onClose = jest.fn();
    const view = wrap(
      <NativeRecordingVideoSurface onClose={onClose} onPlaybackError={jest.fn()} source={source} />,
    );
    expect(view.getByText('Recording')).toBeTruthy();
    expect(view.queryByText('SECURE RECORDING')).toBeNull();
    expect(view.queryByText('Protected playback')).toBeNull();
    fireEvent.press(view.getByText('Close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the camera name and the moment instead of a placeholder title, once a caller supplies them', () => {
    const view = wrap(
      <NativeRecordingVideoSurface
        cameraName="Loading Bay"
        momentLabel="2026-07-27 · 14:02"
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        source={source}
      />,
    );
    expect(view.getByText('Loading Bay')).toBeTruthy();
    expect(view.getByText('2026-07-27 · 14:02')).toBeTruthy();
    expect(view.queryByText('Recording')).toBeNull();
  });

  it('hides the redundant Close button when the caller already has a back header', () => {
    const view = wrap(
      <NativeRecordingVideoSurface
        hideCloseButton
        onClose={jest.fn()}
        onPlaybackError={jest.fn()}
        source={source}
      />,
    );
    expect(view.queryByText('Close')).toBeNull();
  });
});
