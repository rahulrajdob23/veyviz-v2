// apps/mobile/tests/render/v2/live-filter-sheet.render.test.tsx
import React from 'react';
import { AccessibilityInfo, Modal, StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { render } from '@testing-library/react-native';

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
