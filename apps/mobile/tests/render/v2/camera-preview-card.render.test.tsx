// apps/mobile/tests/render/v2/camera-preview-card.render.test.tsx
import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import { FavouriteCameraButton } from '../../../src/redesign-v2/live/components/FavouriteCameraButton';
import { CameraPreviewCard } from '../../../src/redesign-v2/live/components/CameraPreviewCard';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { palette } from '../../../src/redesign-v2/design-system/tokens';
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

  it('keeps the site and zone caption on the tile in every state', () => {
    // The card used to delete the place line once the phone's text size passed
    // 1.3x - the size this test environment reports by default - so the line
    // that says which site and zone a camera sits in vanished for anyone who
    // had turned their text up, and for every tile in this suite. Nothing about
    // the caption depends on text size any more; it is capped, not dropped.
    const states: Array<[PreviewDecision, PreviewFeedStatus]> = [
      [streaming, 'live'],
      [streaming, 'idle'],
      [streaming, 'stale'],
      [streaming, 'unavailable'],
      [{ active: false, reason: 'offscreen' }, 'unavailable'],
    ];
    for (const [decision, feedStatus] of states) {
      const view = wrap(card(decision, feedStatus));
      expect(view.getByText('Loading Dock C')).toBeTruthy();
      expect(view.getByText('Apex Warehouse · Loading bay')).toBeTruthy();
      view.unmount();
    }
  });

  it('draws the caption in the app own colours when the tile has no video to darken', () => {
    // No tile has video until a session connects. The caption used to be drawn
    // for a dark video backdrop regardless, which left the place line at 2.4:1
    // over the card's pale surface in the light theme the app starts in.
    const view = wrap(card(streaming, 'idle'));
    expect(view.getByText('Loading Dock C').props.style).toEqual(
      expect.objectContaining({ color: palette.light.text }),
    );
    expect(view.getByText('Apex Warehouse · Loading bay').props.style).toEqual(
      expect.objectContaining({ color: palette.light.text2 }),
    );
  });

  it('keeps healthy video unobstructed with metadata in an ambient footer below it', () => {
    const view = render(
      <ThemeProvider scheme="light">
        <CameraPreviewCard
          name="Loading Dock C"
          location="Apex Warehouse · Loading bay"
          decision={streaming}
          feedStatus="live"
          healthLabel="Streaming"
          onPress={jest.fn()}
        >
          <View testID="media-surface" />
        </CameraPreviewCard>
      </ThemeProvider>,
    );
    expect(view.getByTestId('media-surface')).toBeTruthy();
    expect(view.getByText('Loading Dock C').props.style).toEqual(
      expect.objectContaining({ color: palette.light.text }),
    );
    expect(view.getByText('Apex Warehouse · Loading bay').props.style).toEqual(
      expect.objectContaining({ color: palette.light.text2 }),
    );
    const frame = view.getByTestId('camera-preview-media-frame');
    const footer = view.getByTestId('camera-preview-footer');
    expect(StyleSheet.flatten(frame.props.style).aspectRatio).toBe(16 / 9);
    expect(within(frame).queryByText('Loading Dock C')).toBeNull();
    expect(within(frame).queryByText('Apex Warehouse · Loading bay')).toBeNull();
    expect(within(footer).getByText('Loading Dock C')).toBeTruthy();
    expect(within(footer).getByText('Apex Warehouse · Loading bay')).toBeTruthy();
    const renderedCard = JSON.stringify(view.toJSON());
    expect(renderedCard.indexOf('"testID":"camera-preview-media-frame"')).toBeLessThan(
      renderedCard.indexOf('"testID":"camera-preview-footer"'),
    );
    expect(view.queryByText('Live')).toBeNull();
    expect(view.queryByText('Streaming')).toBeNull();
    expect(view.getByRole('button').props.accessibilityLabel).toContain('Live. Streaming.');
  });

  it('fits the whole still frame without cropping', () => {
    const view = wrap(
      <CameraPreviewCard
        name="Gate"
        location=""
        decision={streaming}
        feedStatus="live"
        imageUri="https://example.test/frame.jpg"
      />,
    );
    expect(view.UNSAFE_getByType(Image).props.resizeMode).toBe('contain');
  });

  it('keeps a recovering frame undimmed and puts its truthful state in the footer', () => {
    const view = wrap(
      <CameraPreviewCard name="Gate" location="" decision={streaming} feedStatus="stale">
        <View testID="stale-media" />
      </CameraPreviewCard>,
    );
    expect(view.getByTestId('stale-media')).toBeTruthy();
    const footer = view.getByTestId('camera-preview-footer');
    expect(within(footer).getByText('Recovering')).toBeTruthy();
    expect(within(view.getByTestId('camera-preview-media-frame')).queryByText('Recovering')).toBeNull();
    let styledAncestors = 0;
    for (
      let ancestor: ReturnType<typeof view.getByTestId> | null = view.getByTestId('stale-media');
      ancestor;
      ancestor = ancestor.parent
    ) {
      if (!ancestor.props.style || typeof ancestor.props.style === 'function') continue;
      styledAncestors += 1;
      const style = StyleSheet.flatten(ancestor.props.style ?? {});
      expect(style.opacity ?? 1).toBe(1);
    }
    expect(styledAncestors).toBeGreaterThan(0);
  });

  it('names slow startup once in the empty placeholder', () => {
    const view = wrap(
      <CameraPreviewCard
        name="Gate"
        location=""
        decision={streaming}
        feedStatus="connecting"
        startupSlow
      />,
    );
    expect(view.getAllByText('Connecting · taking longer than expected')).toHaveLength(1);
  });

  it('sets the place line smaller than the camera name so the two never read as one line', () => {
    const view = wrap(card(streaming, 'idle'));
    const name = view.getByText('Loading Dock C').props.style;
    const place = view.getByText('Apex Warehouse · Loading bay').props.style;
    expect(place.fontSize).toBeLessThan(name.fontSize);
  });

  it('preserves the camera suffix with middle ellipsis at the selected text size', () => {
    // "Gate Entrance North" and "Gate Entrance South" are told apart by exactly
    // the word a truncation eats first.
    const view = wrap(
      <CameraPreviewCard
        name="Gate Entrance North"
        location="Apex Warehouse · Gate"
        decision={streaming}
        feedStatus="idle"
        onPress={jest.fn()}
      />,
    );
    const name = view.getByText('Gate Entrance North');
    expect(name.props.adjustsFontSizeToFit).toBeUndefined();
    expect(name.props.maxFontSizeMultiplier).toBeUndefined();
    expect(name.props.numberOfLines).toBe(1);
    expect(name.props.ellipsizeMode).toBe("middle");
    expect(view.getByRole('button').props.accessibilityLabel).toContain('Gate Entrance North. Apex Warehouse · Gate.');
  });
});

describe('compact camera caption actions', () => {
  it('keeps an independent favourite beside identity and below unobstructed footage', () => {
    const open = jest.fn();
    const favourite = jest.fn();
    const view = wrap(<CameraPreviewCard name="Gate North" location="Warehouse · Level 2 · Entrance"
      decision={streaming} feedStatus="live" onPress={open}
      favourite={<FavouriteCameraButton compact name="Gate North" selected={false} pending={false} onPress={favourite} />}>
      <View testID="healthy-footage" />
    </CameraPreviewCard>);
    const caption = view.getByTestId('camera-preview-footer');
    const media = view.getByTestId('camera-preview-media-frame');
    expect(within(caption).getByText('Gate North')).toBeTruthy();
    expect(within(caption).getByText('Warehouse · Level 2 · Entrance')).toBeTruthy();
    const star = within(caption).getByRole('checkbox', { name: 'Gate North. Add to favourites' });
    expect(StyleSheet.flatten(star.props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(StyleSheet.flatten(star.props.style).minWidth).toBeGreaterThanOrEqual(44);
    expect(within(media).queryByRole('checkbox')).toBeNull();
    expect(within(media).queryByText('Gate North')).toBeNull();
    expect(view.queryByTestId('camera-favourite-footer')).toBeNull();
    expect(view.queryByText('☆ Add favourite')).toBeNull();
    fireEvent.press(star);
    expect(favourite).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    fireEvent.press(view.getByText('Gate North'));
    expect(open).toHaveBeenCalledTimes(1);
    fireEvent.press(view.getByRole('button'));
    expect(open).toHaveBeenCalledTimes(2);
    expect(favourite).toHaveBeenCalledTimes(1);
  });

  it.each([
    { selected: null, pending: false, loading: true, label: 'Loading favourites' },
    { selected: null, pending: false, loading: false, label: 'Favourites unavailable' },
    { selected: false, pending: true, loading: false, label: 'Saving favourite' },
  ])('retains truthful disabled compact favourite state: %p', ({ label, ...state }) => {
    const save = jest.fn();
    const view = wrap(<FavouriteCameraButton compact name="Gate North" {...state} onPress={save} />);
    const control = view.getByRole('checkbox', { name: 'Gate North. ' + label });
    expect(control.props.accessibilityState.disabled).toBe(true);
    expect(view.queryByText('?')).toBeNull();
    if (state.selected === null && !state.loading) {
      expect(view.getByText('☆')).toBeTruthy();
      expect(control.props.accessibilityState.checked).toBeUndefined();
    }
    fireEvent.press(control);
    expect(save).not.toHaveBeenCalled();
  });
});
