// apps/mobile/tests/render/v2/more-navigator.render.test.tsx
//
// Covers the fix for "the one word telling the owner which screen they're on
// is Roboto while everything else is Inter" - MoreNavigator's stack header
// now asks for theme.fontFamily.bold / theme.fontSize.section explicitly
// instead of falling back to React Navigation's platform default font.
//
// Asserted on the native-stack ScreenStackItem's headerConfig prop, not on a
// rendered header Text: on iOS, react-navigation only mounts a JS title
// element when a custom headerTitle render prop is given (it isn't here) -
// otherwise the title is handed to the native header as plain data
// (headerConfig.titleFontFamily / titleFontSize) with no JS text node to
// query. headerConfig itself is built the same way on every platform, so
// reading it here is the one assertion that does not depend on which branch
// react-navigation takes to actually paint the title.
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { render } from '@testing-library/react-native';
import { ScreenStackItem } from 'react-native-screens';

import { fontFamily, fontSize } from '../../../src/redesign-v2/design-system/tokens';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import MoreNavigator from '../../../src/redesign-v2/more/MoreNavigator';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const services = {
  api: {},
  session: {},
  sites: [],
  workspaces: [{ tenantId: 'kgf-studio', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'kgf-studio',
  accountLabel: 'kgf-studio-admin@veyviz.com',
  onOpenAccount: jest.fn(),
};

function wrap(node: React.ReactElement) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={services as never}>
        <CapabilityProvider granted={[]}>
          <NavigationContainer>{node}</NavigationContainer>
        </CapabilityProvider>
      </ServicesProvider>
    </ThemeProvider>,
  );
}

describe('MoreNavigator', () => {
  // The check that would fail if the fontFamily/fontSize lines were ever
  // deleted again: the header would fall back to react-navigation's default
  // (Platform.select({ ios: fonts.bold, default: fonts.medium })), which is
  // the OS system font, not Inter.
  it('asks the native header for the app’s own typeface on the "More" title', () => {
    const view = wrap(<MoreNavigator />);

    // The stack pre-registers every screen its capabilities allow (MoreHub,
    // Settings, Help here), so more than one ScreenStackItem exists - find
    // the one that is actually the "More" hub rather than assuming order.
    const items = view.UNSAFE_getAllByType(ScreenStackItem);
    const item = items.find((candidate) => candidate.props.headerConfig?.title === 'More');
    expect(item).toBeTruthy();
    expect(item!.props.headerConfig.title).toBe('More');
    expect(item.props.headerConfig.titleFontFamily).toBe(fontFamily.bold);
    expect(item.props.headerConfig.titleFontSize).toBe(fontSize.section);
  });
});
