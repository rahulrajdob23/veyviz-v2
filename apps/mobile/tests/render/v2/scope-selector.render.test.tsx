// apps/mobile/tests/render/v2/scope-selector.render.test.tsx
import React from 'react';
import { Modal, StyleSheet } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { fireEvent, render, within } from '@testing-library/react-native';

// ScopeProvider remembers the chosen site in the device keystore, and reads it
// back on mount. There is no keystore under jest, so let the read fail the way
// it does on a device without one - the provider is written to keep the current
// choice when that happens. Left unmocked, a late-resolving read can land after
// a press in this file and silently undo it.
jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: () => Promise.reject(new Error('no keystore under test')),
  setItemAsync: () => Promise.resolve(),
  deleteItemAsync: () => Promise.resolve(),
}));

import { ScopeSelector } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { spacing } from '../../../src/redesign-v2/design-system/tokens';
import { ScopeProvider } from '../../../src/redesign-v2/state/ScopeContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/instance';

const sites = [
  { id: 'site-1', name: 'Warehouse' },
  { id: 'site-2', name: 'Showroom' },
];

// A phone with a gesture bar. Rendered without this the insets are absent, which
// is the case every other render suite exercises - the sheet must survive both.
const gestureBar = { top: 24, bottom: 48, left: 0, right: 0 };

function tree(insets: typeof gestureBar | null, checkingForegroundAccess = false) {
  const content = (
    <ThemeProvider scheme="light">
      <ServicesProvider value={{ sites, checkingForegroundAccess, onOpenAccount: jest.fn() } as never}>
        <ScopeProvider>
          <ScopeSelector />
        </ScopeProvider>
      </ServicesProvider>
    </ThemeProvider>
  );
  return insets
    ? <SafeAreaInsetsContext.Provider value={insets}>{content}</SafeAreaInsetsContext.Provider>
    : content;
}

function wrap(insets: typeof gestureBar | null = null) {
  return render(tree(insets));
}

function open(view: ReturnType<typeof wrap>) {
  fireEvent.press(view.getByLabelText('Change scope. Currently \u2068All sites\u2069'));
}

describe('v2 ScopeSelector', () => {
  it('removes the native scope picker while checking and waits for a new open gesture', () => {
    const view = wrap();
    open(view);
    expect(view.getByLabelText('Warehouse')).toBeTruthy();

    view.rerender(tree(null, true));
    expect(view.UNSAFE_queryByType(Modal)).toBeNull();
    expect(view.queryByLabelText('Warehouse')).toBeNull();

    view.rerender(tree(null));
    expect(view.queryByLabelText('Warehouse')).toBeNull();
    open(view);
    expect(view.getByLabelText('Warehouse')).toBeTruthy();
  });

  it('keeps Latin owner site names isolated and exact inside an Arabic accessibility sentence', async () => {
    await changeAppLanguage('ar', 'ar-EG');
    const view = wrap();
    fireEvent.press(view.getByLabelText('تغيير النطاق. النطاق الحالي \u2068كل المواقع\u2069'));
    fireEvent.press(view.getByLabelText('Warehouse'));
    expect(view.getByLabelText('تغيير النطاق. النطاق الحالي \u2068Warehouse\u2069')).toBeTruthy();
    expect(view.getByText('Warehouse')).toBeTruthy();
  });

  it('keeps the sheet open when the owner lands beside a row instead of on it', () => {
    const view = wrap();
    open(view);
    expect(view.getByLabelText('Warehouse')).toBeTruthy();

    // A press on the sheet's own heading is a press that missed a row. It used
    // to fall through to the backdrop and shut the whole sheet, so the owner
    // had to open it and aim again.
    fireEvent.press(view.getByText('Show'));
    expect(view.getByLabelText('Warehouse')).toBeTruthy();
  });

  it('still closes when the owner taps the dimmed area outside the sheet', () => {
    const view = wrap();
    open(view);
    fireEvent.press(view.getByLabelText('Close scope selection'));
    expect(view.queryByLabelText('Warehouse')).toBeNull();
  });

  // The dimmed area used to be the sheet's parent, and a labelled Pressable
  // groups everything inside it into one element - so a screen-reader owner
  // heard this whole sheet announced as a single button called "Close scope
  // selection" and could not reach a single site, let alone choose one.
  it('leaves every site reachable to a screen reader instead of one Close button', () => {
    const view = wrap();
    open(view);
    // The sheet is a sibling of the dimmed area, never inside it.
    expect(
      within(view.getByLabelText('Close scope selection')).queryByTestId('scope-sheet'),
    ).toBeNull();
    expect(view.getByTestId('scope-sheet')).toBeTruthy();
  });

  it('marks the scope already in force, and moves that mark when another is picked', () => {
    const view = wrap();
    open(view);
    // Exactly one row carries the tick, and it is the one the header names.
    expect(view.getAllByTestId('scope-current-check')).toHaveLength(1);
    expect(view.getByLabelText('All sites').props.accessibilityState.selected).toBe(true);
    expect(view.getByLabelText('Showroom').props.accessibilityState.selected).toBe(false);

    fireEvent.press(view.getByLabelText('Showroom'));
    fireEvent.press(view.getByLabelText('Change scope. Currently \u2068Showroom\u2069'));

    expect(view.getAllByTestId('scope-current-check')).toHaveLength(1);
    expect(view.getByLabelText('Showroom').props.accessibilityState.selected).toBe(true);
    expect(view.getByLabelText('All sites').props.accessibilityState.selected).toBe(false);
  });

  it('leaves room under the last row for the phone gesture bar', () => {
    const view = wrap(gestureBar);
    open(view);
    const sheet = StyleSheet.flatten(view.getByTestId('scope-sheet').props.style);
    // The sheet is its own window, so the app's outer safe area does not reach
    // it - without this the last site sits under the gesture bar.
    expect(sheet.paddingBottom).toBe(spacing.md + gestureBar.bottom);
  });

  it('caps the sheet height so a long list scrolls instead of growing off screen', () => {
    const view = wrap();
    open(view);
    const sheet = StyleSheet.flatten(view.getByTestId('scope-sheet').props.style);
    // Without a cap the sheet grew past the top of the phone, taking the "Show"
    // heading with it, and dragging the list did nothing.
    expect(sheet.maxHeight).toBe('80%');
    // The padding still applies with no safe-area provider mounted; a missing
    // provider costs the extra inset, never the whole screen.
    expect(sheet.paddingBottom).toBe(spacing.md);
  });

  it('draws the drag handle at the size the design draws it', () => {
    const view = wrap();
    open(view);
    // The only visible sign this panel can be dismissed - the way out is a tap
    // on the dimmed area behind it, which nothing else announces. Geometry is
    // pinned to the design's own "Switch site" sheet (prototype line 551), not
    // to whatever another sheet in this app happens to draw, so a change in one
    // component cannot quietly redefine what "the design's handle" means.
    const handle = StyleSheet.flatten(view.getByTestId('scope-sheet-handle').props.style);
    expect(handle.width).toBe(40);
    expect(handle.height).toBe(4);
    expect(handle.alignSelf).toBe('center');
  });

  it('keeps the buttons beside it reachable by shrinking and truncating the scope name', () => {
    const view = wrap();
    // Without both of these a real site name ("Central Distribution") widened
    // this button until the account button was pushed off the right edge of the
    // phone - and the name still did not truncate, it just ran into it.
    expect(view.getByText('All sites').props.numberOfLines).toBe(1);
    const button = StyleSheet.flatten(
      view.getByLabelText('Change scope. Currently \u2068All sites\u2069').props.style,
    );
    expect(button.flexShrink).toBe(1);
  });
});
