// apps/mobile/tests/render/v2/camera-preview-card.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { CameraPreviewCard } from '../../../src/redesign-v2/live/components/CameraPreviewCard';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import type {
  PreviewDecision,
  PreviewFeedStatus,
} from '../../../src/redesign-v2/live/previewPolicy';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="light">{node}</ThemeProvider>);

const streaming: PreviewDecision = { active: true, reason: 'streaming' };

function card(
  decision: PreviewDecision,
  feedStatus: PreviewFeedStatus,
  onPress = jest.fn(),
  cameraKnownOffline = false,
) {
  return (
    <CameraPreviewCard
      name="Loading Dock C"
      location="Apex Warehouse · Loading bay"
      cameraKnownOffline={cameraKnownOffline}
      decision={decision}
      feedStatus={feedStatus}
      onPress={onPress}
    />
  );
}

describe('v2 CameraPreviewCard', () => {
  it('shows the camera name and human location whatever the state', () => {
    const view = wrap(card(streaming, 'live'));
    expect(view.getByText('Loading Dock C')).toBeTruthy();
    expect(view.getByText('Apex Warehouse · Loading bay')).toBeTruthy();
  });

  it('reads Live when the feed is healthy', () => {
    const view = wrap(card(streaming, 'live'));
    expect(view.getByText('Live')).toBeTruthy();
  });

  it('reads Connecting before the first frame, not as a failure', () => {
    const view = wrap(card(streaming, 'idle'));
    expect(view.getByText('Connecting')).toBeTruthy();
  });

  it('reads Live view paused when the app itself stopped the preview', () => {
    const view = wrap(card({ active: false, reason: 'offscreen' }, 'unavailable'));
    expect(view.getByText('Live view paused')).toBeTruthy();
  });

  it("renders the design copy's word Recovering, not the policy's internal Reconnecting", () => {
    const view = wrap(card(streaming, 'stale'));
    expect(view.getByText('Recovering')).toBeTruthy();
    expect(view.queryByText('Reconnecting')).toBeNull();
  });

  it('blames the camera only when the camera itself reported offline', () => {
    // The tile is told, separately, whether the CAMERA is down. Without that it
    // reported every failure of this phone's own video connection as a broken
    // camera - a false alarm in the one product that must not raise them.
    const failedConnection = wrap(card(streaming, 'unavailable'));
    expect(failedConnection.getByText('Unable to connect right now')).toBeTruthy();
    expect(failedConnection.queryByText('Camera unavailable')).toBeNull();
  });

  it('reads Camera unavailable for a camera the server says is offline', () => {
    const view = wrap(card(streaming, 'unavailable', jest.fn(), true));
    expect(view.getByText('Camera unavailable')).toBeTruthy();
  });

  it('never shows a frame for a preview the policy marked inactive, even if one is passed in', () => {
    const view = wrap(
      <CameraPreviewCard
        name="Loading Dock C"
        location="Apex Warehouse"
        decision={{ active: false, reason: 'offscreen' }}
        feedStatus="live"
        imageUri="https://example.test/frame.jpg"
        onPress={jest.fn()}
      />,
    );
    expect(view.queryByRole('image')).toBeNull();
    expect(view.getByText('Live view paused')).toBeTruthy();
  });

  it('opens the camera on tap', () => {
    const onPress = jest.fn();
    const view = wrap(card(streaming, 'live', onPress));
    fireEvent.press(view.getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
