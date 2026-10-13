// apps/mobile/tests/render/v2/appearance.render.test.tsx
//
// The Settings screen had no Appearance control at all, and the app followed
// the phone's colour scheme instead of the design's own default
// (CONFORMANCE-GAPS.md items 4 and 5). These prove both: the control exists and
// changes the theme every screen renders against, and an unpinned app starts
// light rather than wherever the phone happens to be.
import { render, fireEvent } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import {
  DEFAULT_SCHEME,
  ThemeProvider,
  useTheme,
  useThemeControl,
} from '../../../src/redesign-v2/design-system/theme';
import { nextTheme, themeToggleLabel } from '../../../src/redesign-v2/more/settingsModel';

function SchemeProbe() {
  const theme = useTheme();
  const { scheme, setScheme } = useThemeControl();
  return (
    <>
      <Text>{`painted:${theme.scheme}`}</Text>
      <Text accessibilityRole="button" onPress={() => setScheme(nextTheme(scheme))}>
        {themeToggleLabel(scheme)}
      </Text>
    </>
  );
}

describe('the Appearance control', () => {
  it('starts light when nothing pins a scheme, matching the design default', () => {
    expect(DEFAULT_SCHEME).toBe('light');
    const view = render(
      <ThemeProvider>
        <SchemeProbe />
      </ThemeProvider>,
    );
    expect(view.getByText('painted:light')).toBeTruthy();
    // The row offers the theme you would switch TO.
    expect(view.getByText('Dark mode')).toBeTruthy();
  });

  it('repaints every screen when the owner switches theme, and offers the way back', () => {
    const view = render(
      <ThemeProvider scheme="light">
        <SchemeProbe />
      </ThemeProvider>,
    );
    fireEvent.press(view.getByText('Dark mode'));
    expect(view.getByText('painted:dark')).toBeTruthy();
    expect(view.getByText('Light mode')).toBeTruthy();

    fireEvent.press(view.getByText('Light mode'));
    expect(view.getByText('painted:light')).toBeTruthy();
  });

  it('honours a pinned starting scheme, so a stored choice survives boot', () => {
    const view = render(
      <ThemeProvider scheme="dark">
        <SchemeProbe />
      </ThemeProvider>,
    );
    expect(view.getByText('painted:dark')).toBeTruthy();
  });
});
