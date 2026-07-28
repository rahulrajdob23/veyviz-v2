// apps/mobile/tests/render/v2/more-hub-screen.render.test.tsx
//
// Covers two fixes to the More hub's account card:
//
// 1. The account row's chevron used to be Material's filled triangle while
//    every row below it (SettingRow) already drew the design's own stroked
//    "forward" arrow - two icon systems on one screen. jest.setup.ts renders
//    a Material glyph as a <Text> carrying its name, so proving
//    queryByText('chevron-right') is null proves the design shape rendered
//    instead (same technique as icon.render.test.tsx).
//
// 2. "Switch" is furniture next to the account name, not content - so at
//    Android's largest font setting it must be the thing that shrinks, not
//    the name. Asserted directly on the Text's props rather than by
//    simulating a font-scale environment, because RNTL has no font-scale
//    simulation and the props are what actually caps/truncates it.
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { render } from '@testing-library/react-native';

import { MoreHubScreen } from '../../../src/redesign-v2/more/MoreHubScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { CapabilityProvider } from '../../../src/redesign-v2/state/CapabilityContext';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const services = {
  workspaces: [{ tenantId: 'kgf-studio', displayLabel: 'Mehta Group' }],
  activeWorkspaceId: 'kgf-studio',
  accountLabel: 'kgf-studio-admin@veyviz.com',
  onOpenAccount: jest.fn(),
  onSelectWorkspace: jest.fn(),
  onSignOut: jest.fn(),
};

const navigation = { navigate: jest.fn() };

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

describe('MoreHubScreen account card', () => {
  it('draws the design chevron on the account row, not the Material one SettingRow used to differ from', () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);
    expect(view.queryByText('chevron-right')).toBeNull();
  });

  it('caps and lets "Switch" shrink so the account name gets the room at large font scale', () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);
    const switchLabel = view.getByText('Switch');
    expect(switchLabel.props.maxFontSizeMultiplier).toBe(1.6);
    expect(switchLabel.props.numberOfLines).toBe(1);
    expect(switchLabel.props.style).toEqual(expect.objectContaining({ flexShrink: 1 }));
  });

  it('leaves the account name uncapped so it is never the thing forced to shrink', () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);
    const name = view.getByText('Mehta Group');
    expect(name.props.maxFontSizeMultiplier).toBeUndefined();
  });
});
