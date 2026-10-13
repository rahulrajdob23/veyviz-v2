// apps/mobile/tests/render/v2/alert-filter-sheet.render.test.tsx
//
// The sheet draws in a Modal, its own native window outside the app's
// SafeAreaView, so "Apply filters" needs its own bottom padding on a phone
// with a gesture bar - otherwise a tap there can dismiss the app instead of
// applying the filter. Same shape as live-filter-sheet.render.test.tsx.
import React from 'react';
import { StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { render } from '@testing-library/react-native';

import { AlertFilterSheet } from '../../../src/redesign-v2/alerts/components/AlertFilterSheet';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { spacing } from '../../../src/redesign-v2/design-system/tokens';

const gestureBar = { top: 24, bottom: 48, left: 0, right: 0 };

function wrap(insets: typeof gestureBar | null = null) {
  const tree = (
    <ThemeProvider scheme="light">
      <AlertFilterSheet
        filters={{ siteId: null, zoneId: null, severity: null, category: null, cameraId: null }}
        onApply={jest.fn()}
        onClose={jest.fn()}
        sites={[{ id: 'site-1', name: 'HQ' }]}
        visible
        zones={[{ id: 'zone-1', name: 'Loading Bay' }]}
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

describe('v2 AlertFilterSheet', () => {
  it('leaves room under "Apply filters" for the phone gesture bar', () => {
    const view = wrap(gestureBar);
    const sheet = StyleSheet.flatten(view.getByTestId('alert-filter-sheet').props.style);
    expect(sheet.paddingBottom).toBe(spacing.lg + gestureBar.bottom);
  });

  it('falls back to the plain spacing with no safe-area context', () => {
    const view = wrap(null);
    const sheet = StyleSheet.flatten(view.getByTestId('alert-filter-sheet').props.style);
    expect(sheet.paddingBottom).toBe(spacing.lg);
  });
});
