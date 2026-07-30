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
import { Alert } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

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
  biometric: { isEnabled: jest.fn().mockResolvedValue(false) },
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

describe('MoreHubScreen sign-out', () => {
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    services.onSignOut.mockClear();
    services.biometric.isEnabled.mockClear();
    services.biometric.isEnabled.mockResolvedValue(false);
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => alertSpy.mockRestore());

  // A tap used to sign the owner out immediately - no confirmation, no undo, and
  // (per useAuthController.signOut) a silent fingerprint un-enrolment with it.
  // The fingerprint check now runs at tap time (not once on mount, which used
  // to race a fast tap and go stale after a trip to Settings), so this has to
  // wait for that lookup to settle before the dialog appears.
  it('asks before signing out and only signs out once that is confirmed', async () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    fireEvent.press(view.getByLabelText('Sign out'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(alertSpy).toHaveBeenCalledWith(
      'Sign out?',
      "You'll need your password to sign in again.",
      expect.anything(),
    );
    expect(services.onSignOut).not.toHaveBeenCalled();

    const buttons = alertSpy.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
    buttons.find((button) => button.text === 'Sign out')?.onPress?.();

    expect(services.onSignOut).toHaveBeenCalledTimes(1);
  });

  it('names the fingerprint consequence when fingerprint unlock is on', async () => {
    services.biometric.isEnabled.mockResolvedValueOnce(true);
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    fireEvent.press(view.getByLabelText('Sign out'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());

    expect(alertSpy).toHaveBeenCalledWith(
      'Sign out?',
      "You'll need your password to sign in again, and fingerprint unlock will be turned off - you'll need to set it up again next time.",
      expect.anything(),
    );
  });

  // The workspace switcher sheet already asks "Yes, sign out" / "Stay signed
  // in" in place before it calls onSignOut. Wiring this screen's own
  // Alert.alert confirmation to that same callback used to mean answering
  // "yes" there popped a second, redundant system dialog on top.
  it('does not ask twice when sign-out is confirmed from the workspace switcher', () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    fireEvent.press(view.getByLabelText('Mehta Group. Switch business.'));
    // Two "Sign out" controls exist once the sheet is open: this screen's own
    // red button underneath, and the sheet's link above it - press the one
    // the sheet drew last.
    const signOutControls = view.getAllByText('Sign out');
    fireEvent.press(signOutControls[signOutControls.length - 1]);
    fireEvent.press(view.getByText('Yes, sign out'));

    expect(services.onSignOut).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();
  });
});
