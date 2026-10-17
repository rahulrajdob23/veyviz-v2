// apps/mobile/tests/render/v2/live-filter-sheet.render.test.tsx
import React from 'react';
import {
  AccessibilityInfo,
  DeviceEventEmitter,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { act, fireEvent, render } from '@testing-library/react-native';

import {
  LiveFilterSheet,
  NO_LIVE_FILTER,
} from '../../../src/redesign-v2/live/components/LiveFilterSheet';
import { ReduceMotionProvider } from '../../../src/redesign-v2/state/ReduceMotionContext';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { spacing } from '../../../src/redesign-v2/design-system/tokens';
import type { LiveCamera } from '../../../src/redesign-v2/live/liveProjection';

const cameras = [
  { site: 'Warehouse', floor: null, zone: 'Entrance' },
  { site: 'Showroom', floor: null, zone: 'Reception' },
] as unknown as LiveCamera[];

// A phone with a gesture bar. A Modal is its own native window, so the app's
// outer safe area never reaches it - this is the value that must show up as
// extra bottom padding on the sheet.
const gestureBar = { top: 24, bottom: 48, left: 0, right: 0 };

function wrap(insets: typeof gestureBar | null = null) {
  const tree = (
    <ThemeProvider scheme="light">
      <LiveFilterSheet
        cameras={cameras}
        filter={NO_LIVE_FILTER}
        onChange={jest.fn()}
        onClose={jest.fn()}
        visible
      />
    </ThemeProvider>
  );
  return render(
    insets ? (
      <SafeAreaInsetsContext.Provider value={insets}>{tree}</SafeAreaInsetsContext.Provider>
    ) : (
      tree
    ),
  );
}

describe('v2 LiveFilterSheet', () => {
  it('leaves room under "Apply filters" for the phone gesture bar', () => {
    const view = wrap(gestureBar);
    const sheet = StyleSheet.flatten(view.getByTestId('live-filter-sheet').props.style);
    // Without this, the button that applies the filter sits under the gesture
    // bar and a press can swipe the app away instead of applying anything.
    expect(sheet.paddingBottom).toBe(spacing.md + gestureBar.bottom);
  });

  it('still pads the bottom when no safe-area provider is mounted', () => {
    const view = wrap();
    const sheet = StyleSheet.flatten(view.getByTestId('live-filter-sheet').props.style);
    // A missing provider should cost only the extra inset, never the base
    // padding around the sheet.
    expect(sheet.paddingBottom).toBe(spacing.md);
  });

  it('searches every place group without changing the selected scope and can recover from no matches', () => {
    const onChange = jest.fn();
    const filter = { site: 'Warehouse', floor: null, zone: null };
    const view = render(
      <ThemeProvider scheme="light">
        <LiveFilterSheet
          cameras={[
            ...cameras,
            { site: 'North depot', floor: 'North mezzanine', zone: 'North gate' } as LiveCamera,
          ]}
          filter={filter}
          onChange={onChange}
          onClose={jest.fn()}
          visible
        />
      </ThemeProvider>,
    );
    const search = view.getByLabelText('Search sites, floors, or zones');
    fireEvent.changeText(search, '  nOrTh  ');
    expect(view.getByRole('button', { name: 'North depot' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'North mezzanine' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'North gate' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Warehouse' })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.changeText(search, 'missing place');
    expect(view.getByText('No matching sites, floors, or zones.')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Clear scope search' }));
    expect(view.queryByText('No matching sites, floors, or zones.')).toBeNull();
    expect(view.getByRole('button', { name: 'Warehouse' }).props.accessibilityState.selected).toBe(
      true,
    );
    fireEvent.changeText(search, 'entrance');
    fireEvent.press(view.getByRole('button', { name: 'Entrance' }));
    expect(onChange).toHaveBeenCalledWith({ ...filter, zone: 'Entrance' });
  });

  it.each(['Back', 'Close filter', 'Apply filters'])(
    '%s dismisses search and keyboard without clearing the selected scope',
    (action) => {
      const onChange = jest.fn();
      const onClose = jest.fn();
      const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => undefined);
      const view = render(
        <ThemeProvider scheme="light">
          <LiveFilterSheet
            cameras={cameras}
            filter={{ site: 'Warehouse', floor: null, zone: null }}
            onChange={onChange}
            onClose={onClose}
            visible
          />
        </ThemeProvider>,
      );
      try {
        fireEvent.changeText(view.getByLabelText('Search sites, floors, or zones'), 'showroom');
        if (action === 'Back') fireEvent(view.UNSAFE_getByType(Modal), 'requestClose');
        else fireEvent.press(view.getByRole('button', { name: action }));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(onChange).not.toHaveBeenCalled();
        expect(view.getByLabelText('Search sites, floors, or zones').props.value).toBe('');
        expect(
          view.getByRole('button', { name: 'Warehouse' }).props.accessibilityState.selected,
        ).toBe(true);
      } finally {
        view.unmount();
        dismiss.mockRestore();
      }
    },
  );

  it('keeps full similar labels available to wrap and choices tappable with the keyboard open', async () => {
    const labels = [
      'Warehouse — loading and dispatch, north entrance',
      'Warehouse — loading and dispatch, south entrance',
    ];
    const onChange = jest.fn();
    const view = render(
      <ThemeProvider scheme="light">
        <LiveFilterSheet
          cameras={labels.map((site) => ({ site, floor: null, zone: null }) as LiveCamera)}
          filter={NO_LIVE_FILTER}
          onChange={onChange}
          onClose={jest.fn()}
          visible
        />
      </ThemeProvider>,
    );
    await act(async () => {
      const event = {
        duration: 0,
        easing: 'keyboard',
        endCoordinates: { screenX: 0, screenY: 420, width: 360, height: 300 },
      };
      DeviceEventEmitter.emit('keyboardWillShow', event);
      DeviceEventEmitter.emit('keyboardDidShow', event);
    });
    try {
      for (const label of labels) {
        const text = view.getByText(label);
        expect(text.props.numberOfLines).toBeUndefined();
        expect(text.props.allowFontScaling).not.toBe(false);
        const choice = view.getByRole('button', { name: label });
        expect(StyleSheet.flatten(choice.props.style).maxWidth).toBe('100%');
        expect(StyleSheet.flatten(choice.props.style).height).toBeUndefined();
        fireEvent.press(choice);
        expect(onChange).toHaveBeenLastCalledWith({ ...NO_LIVE_FILTER, site: label });
      }
      expect(view.UNSAFE_getByType(ScrollView).props.keyboardShouldPersistTaps).toBe('handled');
      expect(view.UNSAFE_getByType(KeyboardAvoidingView).props.behavior).toBeTruthy();
    } finally {
      await act(async () => {
        DeviceEventEmitter.emit('keyboardWillHide', { duration: 0 });
        DeviceEventEmitter.emit('keyboardDidHide', { duration: 0 });
      });
      view.unmount();
    }
  });

  it('drops the slide when the phone has "remove animations" turned on', async () => {
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true as never);
    const view = render(
      <ReduceMotionProvider>
        <ThemeProvider scheme="light">
          <LiveFilterSheet
            cameras={cameras}
            filter={NO_LIVE_FILTER}
            onChange={jest.fn()}
            onClose={jest.fn()}
            visible
          />
        </ThemeProvider>
      </ReduceMotionProvider>,
    );
    await view.findByTestId('live-filter-sheet');
    const modal = view.UNSAFE_getByType(Modal);
    expect(modal.props.animationType).toBe('none');
  });
});
