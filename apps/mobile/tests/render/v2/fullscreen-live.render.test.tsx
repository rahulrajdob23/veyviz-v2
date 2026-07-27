// apps/mobile/tests/render/v2/fullscreen-live.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { BackHandler } from 'react-native';

import { FullscreenLiveScreen } from '../../../src/redesign-v2/live/FullscreenLiveScreen';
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
});
