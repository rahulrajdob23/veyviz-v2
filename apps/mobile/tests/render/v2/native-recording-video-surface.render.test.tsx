// apps/mobile/tests/render/v2/native-recording-video-surface.render.test.tsx
//
// Detail context is optional. Bare/no-context callers retain their existing
// layout; supplied detail remains visible upright without changing the player.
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
import { Dimensions, StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { VideoView } from 'expo-video';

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
  it('keeps protected playback in the app window with native controls in both orientations', () => {
    for (const [width, height] of [[720, 1600], [1600, 720]]) {
      const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
        width, height, scale: 2, fontScale: 1,
      } as ReturnType<typeof Dimensions.get>);
      const view = wrap(<NativeRecordingVideoSurface embedded onClose={jest.fn()} onPlaybackError={jest.fn()} source={source} />);
      try {
        const video = view.UNSAFE_getByType(VideoView);
        expect(video.props.allowsFullscreen).toBe(false);
        expect(video.props.nativeControls).toBe(true);
        expect(video.props.contentFit).toBe('contain');
      } finally {
        view.unmount();
        dimensions.mockRestore();
      }
    }
  });
  it('uses the same native video frame and a safe 44dp Close in embedded landscape', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 1600, height: 720, scale: 2, fontScale: 1,
    } as ReturnType<typeof Dimensions.get>);
    try {
      const onClose = jest.fn();
      const view = wrap(
        <SafeAreaInsetsContext.Provider value={{ top: 0, bottom: 24, left: 0, right: 0 }}>
          <NativeRecordingVideoSurface embedded onClose={onClose} onPlaybackError={jest.fn()} source={source} />
        </SafeAreaInsetsContext.Provider>,
      );
      expect(StyleSheet.flatten(view.UNSAFE_getByProps({ testID: 'recording-surface-header' }).props.style).display).toBe('none');
      expect(StyleSheet.flatten(view.UNSAFE_getByProps({ testID: 'recording-surface-note' }).props.style).display).toBe('none');
      expect(StyleSheet.flatten(view.getByTestId('recording-video-frame').props.style).paddingBottom).toBe(24);
      expect(view.UNSAFE_getAllByType(VideoView).length).toBe(1);
      const close = view.getByTestId('recording-landscape-close');
      expect(StyleSheet.flatten(close.props.style).minHeight).toBeGreaterThanOrEqual(44);
      expect(StyleSheet.flatten(close.props.style).minWidth).toBeGreaterThanOrEqual(44);
      fireEvent.press(close);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      dimensions.mockRestore();
    }
  });

  it('keeps the header, note and original Close when mounted bare in landscape', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 1600, height: 720, scale: 2, fontScale: 1,
    } as ReturnType<typeof Dimensions.get>);
    try {
      const view = wrap(<NativeRecordingVideoSurface onClose={jest.fn()} onPlaybackError={jest.fn()} source={source} />);
      expect(StyleSheet.flatten(view.getByTestId('recording-surface-header').props.style).display).toBeUndefined();
      expect(StyleSheet.flatten(view.getByTestId('recording-surface-note').props.style).display).toBeUndefined();
      expect(view.queryByTestId('recording-landscape-close')).toBeNull();
      expect(view.getByText('This recording stops playing when you leave this screen.')).toBeTruthy();
    } finally {
      dimensions.mockRestore();
    }
  });

  it('uses the navigator header when embedded upright and retains the playback note', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 720, height: 1600, scale: 2, fontScale: 1,
    } as ReturnType<typeof Dimensions.get>);
    try {
      const view = wrap(<NativeRecordingVideoSurface embedded onClose={jest.fn()} onPlaybackError={jest.fn()} source={source} />);
      expect(view.queryByTestId('recording-surface-header')).toBeNull();
      expect(StyleSheet.flatten(view.getByTestId('recording-surface-header', { includeHiddenElements: true }).props.style).display).toBe('none');
      expect(StyleSheet.flatten(view.getByTestId('recording-surface-note').props.style).display).toBeUndefined();
      expect(view.queryByTestId('recording-landscape-close')).toBeNull();
    } finally {
      dimensions.mockRestore();
    }
  });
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

  it('shows supported camera/time context upright without a duplicate Close or native fullscreen', () => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 720, height: 1600, scale: 2, fontScale: 1.3 } as ReturnType<typeof Dimensions.get>);
    try {
      const view = wrap(<NativeRecordingVideoSurface embedded hideCloseButton cameraName="Loading Bay" momentLabel="Started Yesterday 10:00; Ended Yesterday 10:05" onClose={jest.fn()} onPlaybackError={jest.fn()} source={source} />);
      expect(view.getByText('Loading Bay')).toBeTruthy();
      expect(view.getByText('Started Yesterday 10:00; Ended Yesterday 10:05')).toBeTruthy();
      expect(view.queryByText('Close')).toBeNull();
      expect(view.UNSAFE_getByType(VideoView).props.allowsFullscreen).toBe(false);
      expect(view.UNSAFE_getByType(VideoView).props.nativeControls).toBe(true);
    } finally { dimensions.mockRestore(); }
  });

  it('shows metadata unavailability separately and keeps the same full-frame landscape player', () => {
    for (const [width, height] of [[720, 1600], [1600, 720]]) {
      const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height, scale: 2, fontScale: 1 } as ReturnType<typeof Dimensions.get>);
      const view = wrap(<NativeRecordingVideoSurface embedded hideCloseButton contextUnavailable onClose={jest.fn()} onPlaybackError={jest.fn()} source={source} />);
      try {
        expect(view.UNSAFE_getAllByType(VideoView).length).toBe(1);
        expect(view.UNSAFE_getByType(VideoView).props.allowsFullscreen).toBe(false);
        if (width < height) expect(view.getByText('Recording details unavailable.')).toBeTruthy();
        else {
          expect(view.queryByText('Recording details unavailable.')).toBeNull();
          expect(view.getByTestId('recording-landscape-close')).toBeTruthy();
        }
      } finally { view.unmount(); dimensions.mockRestore(); }
    }
  });
});
