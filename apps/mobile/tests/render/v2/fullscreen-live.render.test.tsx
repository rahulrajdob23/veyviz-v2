// apps/mobile/tests/render/v2/fullscreen-live.render.test.tsx
import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { FullscreenLiveScreen } from '../../../src/redesign-v2/live/FullscreenLiveScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { palette } from '../../../src/redesign-v2/design-system/tokens';
import type {
  PreviewDecision,
  PreviewFeedStatus,
} from '../../../src/redesign-v2/live/previewPolicy';

const streaming: PreviewDecision = { active: true, reason: 'streaming' };
const fixedNow = new Date('2026-07-26T21:04:37');

function screen(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
  overrides: Partial<React.ComponentProps<typeof FullscreenLiveScreen>> = {},
) {
  return (
    <FullscreenLiveScreen
      camera={{ name: 'Loading Dock C', location: 'Apex Warehouse · Loading bay' }}
      decision={decision}
      feedStatus={feedStatus}
      onClose={jest.fn()}
      onRetry={jest.fn()}
      onOpenRecordings={jest.fn()}
      onOpenAlerts={jest.fn()}
      onOpenDetails={jest.fn()}
      now={fixedNow}
      {...overrides}
    />
  );
}

// A phone with a gesture bar, same shape scope-selector.render.test.tsx uses.
const gestureBar = { top: 24, bottom: 48, left: 0, right: 0 };

describe('v2 FullscreenLiveScreen', () => {
  it('shows the camera name and its human location', () => {
    const view = render(screen(streaming, 'live'));
    expect(view.getByText('Loading Dock C')).toBeTruthy();
    expect(view.getByText('Apex Warehouse · Loading bay')).toBeTruthy();
  });

  it('shows LIVE and the clock while streaming, matching the design copy', () => {
    const view = render(screen(streaming, 'live'));
    expect(view.getByText('LIVE')).toBeTruthy();
    expect(view.getByText('2026-07-26 · 21:04:37')).toBeTruthy();
  });

  it('offers Try again only for a genuinely failed or stale feed', () => {
    const view = render(screen(streaming, 'unavailable'));
    expect(view.getByText('Try again')).toBeTruthy();
  });

  it('never offers retry for a pause the app itself chose', () => {
    const view = render(screen({ active: false, reason: 'offscreen' }, 'unavailable'));
    expect(view.queryByText('Try again')).toBeNull();
  });

  it('calls onRetry when Try again is pressed', () => {
    const onRetry = jest.fn();
    const view = render(screen(streaming, 'stale', { onRetry }));
    fireEvent.press(view.getByText('Try again'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the Recordings, Alerts and Details actions', () => {
    const view = render(screen(streaming, 'live'));
    expect(view.getByText('Recordings')).toBeTruthy();
    expect(view.getByText('Alerts')).toBeTruthy();
    expect(view.getByText('Details')).toBeTruthy();
  });

  it('calls each action handler on press', () => {
    const onOpenRecordings = jest.fn();
    const onOpenAlerts = jest.fn();
    const onOpenDetails = jest.fn();
    const view = render(
      screen(streaming, 'live', { onOpenRecordings, onOpenAlerts, onOpenDetails }),
    );
    fireEvent.press(view.getByText('Recordings'));
    fireEvent.press(view.getByText('Alerts'));
    fireEvent.press(view.getByText('Details'));
    expect(onOpenRecordings).toHaveBeenCalledTimes(1);
    expect(onOpenAlerts).toHaveBeenCalledTimes(1);
    expect(onOpenDetails).toHaveBeenCalledTimes(1);
  });

  it('exits fullscreen on hardware Back instead of leaving the tab', () => {
    const addEventListener = jest.spyOn(BackHandler, 'addEventListener');
    const onClose = jest.fn();
    render(screen(streaming, 'live', { onClose }));
    const handler = addEventListener.mock.calls.find(
      ([event]) => event === 'hardwareBackPress',
    )?.[1];
    expect(handler).toBeDefined();
    const consumed = (handler as () => boolean)();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(consumed).toBe(true); // consumed here, not bubbled to the tab underneath
    addEventListener.mockRestore();
  });

  it('pushes the exit control and the bottom action bar clear of the gesture bar', () => {
    const view = render(
      <SafeAreaInsetsContext.Provider value={gestureBar}>
        {screen(streaming, 'live')}
      </SafeAreaInsetsContext.Provider>,
    );
    const topRow = StyleSheet.flatten(view.getByTestId('fullscreen-top-row').props.style);
    const actionBar = StyleSheet.flatten(view.getByTestId('fullscreen-action-bar').props.style);
    // Without the inset, "Recordings" sits directly in the gesture-nav strip and
    // the exit control sits under the status bar.
    expect(topRow.top).toBe(14 + gestureBar.top);
    expect(actionBar.paddingBottom).toBe(16 + gestureBar.bottom);
  });

  it('still lays out with no safe-area provider mounted', () => {
    const view = render(screen(streaming, 'live'));
    const topRow = StyleSheet.flatten(view.getByTestId('fullscreen-top-row').props.style);
    const actionBar = StyleSheet.flatten(view.getByTestId('fullscreen-action-bar').props.style);
    expect(topRow.top).toBe(14);
    expect(actionBar.paddingBottom).toBe(16);
  });

  it('reads the location line and the clock in the same bright colour as the camera name', () => {
    const view = render(screen(streaming, 'live'));
    const location = StyleSheet.flatten(view.getByTestId('fullscreen-location').props.style);
    const clock = StyleSheet.flatten(view.getByTestId('fullscreen-clock').props.style);
    // Both used to render in the dimmer text2 grey, which a bright doorway in
    // the shot washes out; text is the same near-white the camera name already
    // proved legible in.
    expect(location.color).toBe(palette.dark.text);
    expect(clock.color).toBe(palette.dark.text);
    // 11px was the smallest type in the app, sitting on its least predictable
    // backdrop; 13px matches every other secondary label in the app.
    expect(clock.fontSize).toBe(13);
  });

  it('draws its status pill from the pinned dark palette, not whatever theme the rest of the app is in', () => {
    // The ambient app theme is light here - the same as a real owner who has
    // not switched to dark mode. Before this fix the pill still resolved
    // useTheme() against this ambient light provider, so a "Reconnecting" pill
    // appeared as a bright light-mode chip glaring out of a black player.
    const view = render(<ThemeProvider scheme="light">{screen(streaming, 'stale')}</ThemeProvider>);
    const pillLabel = view.getByText('Reconnecting');
    const pill = StyleSheet.flatten(pillLabel.props.style);
    expect(pill.color).toBe(palette.dark.warning);
    expect(pill.color).not.toBe(palette.light.warning);
  });
});
