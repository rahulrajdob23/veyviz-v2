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
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/instance';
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
  biometric: { isEnabledOrAssumed: jest.fn().mockResolvedValue(false) },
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
    services.biometric.isEnabledOrAssumed.mockClear();
    services.biometric.isEnabledOrAssumed.mockResolvedValue(false);
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });

  afterEach(() => alertSpy.mockRestore());

  it('explains the fingerprint consequence in Arabic before asking for confirmation', async () => {
    await changeAppLanguage('ar', 'ar');
    services.biometric.isEnabledOrAssumed.mockResolvedValueOnce(true);
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);
    fireEvent.press(view.getByLabelText('تسجيل الخروج'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(
      'تسجيل الخروج؟',
      'يؤدي تسجيل الخروج إلى إزالة هذا الحساب من الهاتف وتعطيل الفتح بالبصمة. ستحتاج إلى كلمة المرور للدخول وإعداد البصمة مجددًا في المرة القادمة.',
      expect.anything(),
    ));
    expect(services.onSignOut).not.toHaveBeenCalled();
  });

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
      'Signing out removes this account from the phone. You will need your password to come back in.',
      expect.anything(),
    );
    expect(services.onSignOut).not.toHaveBeenCalled();

    const buttons = alertSpy.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
    buttons.find((button) => button.text === 'Sign out')?.onPress?.();

    expect(services.onSignOut).toHaveBeenCalledTimes(1);
  });

  // Codex review: this store-backed reading was cached at mount and could go stale between
  // a Settings toggle and the next sign-out tap. It is read fresh on every tap, not once.
  it('reads the fingerprint setting fresh on every tap, not once at mount', async () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    services.biometric.isEnabledOrAssumed.mockResolvedValueOnce(false);
    fireEvent.press(view.getByLabelText('Sign out'));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        'Sign out?',
        'Signing out removes this account from the phone. You will need your password to come back in.',
        expect.anything(),
      ),
    );
    alertSpy.mockClear();

    // Settings turned fingerprint unlock on in between - no remount here.
    services.biometric.isEnabledOrAssumed.mockResolvedValueOnce(true);
    fireEvent.press(view.getByLabelText('Sign out'));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        'Sign out?',
        "Signing out removes this account from the phone. You will need your password to come back in, and fingerprint unlock will be turned off - you'll need to set it up again next time.",
        expect.anything(),
      ),
    );
  });

  it('names the fingerprint consequence when fingerprint unlock is on', async () => {
    services.biometric.isEnabledOrAssumed.mockResolvedValueOnce(true);
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    fireEvent.press(view.getByLabelText('Sign out'));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());

    expect(alertSpy).toHaveBeenCalledWith(
      'Sign out?',
      "Signing out removes this account from the phone. You will need your password to come back in, and fingerprint unlock will be turned off - you'll need to set it up again next time.",
      expect.anything(),
    );
  });

  // The workspace switcher sheet already asks "Yes, sign out" / "Stay signed
  // in" in place before it calls onSignOut. Wiring this screen's own
  // Alert.alert confirmation to that same callback used to mean answering
  // "yes" there popped a second, redundant system dialog on top.
  it('does not ask twice when sign-out is confirmed from the workspace switcher', async () => {
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    fireEvent.press(view.getByLabelText('Mehta Group. Switch business.'));
    // Two "Sign out" controls exist once the sheet is open: this screen's own
    // red button underneath, and the sheet's link above it - press the one
    // the sheet drew last.
    const signOutControls = view.getAllByText('Sign out');
    fireEvent.press(signOutControls[signOutControls.length - 1]);
    // The sheet now reads fingerprint enrolment at tap time (same rule as this
    // screen's own button), so the confirmation text arrives after a promise
    // settles rather than in the same tick as the press.
    await waitFor(() => expect(view.queryByText('Yes, sign out')).not.toBeNull());
    fireEvent.press(view.getByText('Yes, sign out'));

    expect(services.onSignOut).toHaveBeenCalledTimes(1);
    expect(alertSpy).not.toHaveBeenCalled();
  });

  // The sheet used to be given no way to ask, so it always took its
  // not-enrolled branch here regardless of the real setting - an owner with
  // fingerprint unlock on was never told signing out from the sheet would
  // turn it off.
  it('tells the sheet the real fingerprint setting, not always "off"', async () => {
    services.biometric.isEnabledOrAssumed.mockResolvedValueOnce(true);
    const view = wrap(<MoreHubScreen navigation={navigation as never} />);

    fireEvent.press(view.getByLabelText('Mehta Group. Switch business.'));
    const signOutControls = view.getAllByText('Sign out');
    fireEvent.press(signOutControls[signOutControls.length - 1]);

    await waitFor(() =>
      expect(view.queryByText(/fingerprint unlock will be turned off/)).not.toBeNull(),
    );
  });
});
