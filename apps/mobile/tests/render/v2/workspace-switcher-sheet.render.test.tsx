// apps/mobile/tests/render/v2/workspace-switcher-sheet.render.test.tsx
import React, { useState } from 'react';
import { Modal } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { WorkspaceSwitcherSheet } from '../../../src/redesign-v2/auth/WorkspaceSwitcherSheet';
import { ServicesProvider } from '../../../src/redesign-v2/state/ServicesContext';

const workspaces = [{ tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' }];

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

/** A rendered element's style, flattened - RN accepts an object or an array. */
const style = (element: { props: { style?: unknown } }): Record<string, unknown> => {
  const raw = element.props.style;
  return Object.assign({}, ...(Array.isArray(raw) ? raw.flat(Infinity) : [raw ?? {}]));
};

describe('v2 WorkspaceSwitcherSheet', () => {
  it('closes the workspace list during an access check and leaves it closed', () => {
    function Harness({ checking }: { checking: boolean }) {
      const [visible, setVisible] = useState(true);
      return (
        <ThemeProvider scheme="dark">
          <ServicesProvider value={{ checkingForegroundAccess: checking } as never}>
            <WorkspaceSwitcherSheet
              visible={visible}
              onClose={() => setVisible(false)}
              workspaces={workspaces}
              activeTenantId="tenant-uuid-1"
              onSwitchAccount={jest.fn()}
              onSignOut={jest.fn()}
            />
          </ServicesProvider>
        </ThemeProvider>
      );
    }
    const view = render(<Harness checking={false} />);
    expect(view.getByText('KGF Studio')).toBeTruthy();
    view.rerender(<Harness checking />);
    expect(view.UNSAFE_queryByType(Modal)).toBeNull();
    view.rerender(<Harness checking={false} />);
    expect(view.queryByText('KGF Studio')).toBeNull();
  });

  it('shows the design copy: title, subtitle, workspace name and the add/sign-out actions', () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );
    expect(view.getByText('Switch business')).toBeTruthy();
    expect(view.getByText('Each business has its own login.')).toBeTruthy();
    expect(view.getByText('KGF Studio')).toBeTruthy();
    // Workspace initials, derived from the workspace name - never the tenant id.
    expect(view.getByText('KS')).toBeTruthy();
    expect(view.queryByText('tenant-uuid-1')).toBeNull();
    expect(view.getByText('Add another account')).toBeTruthy();
    expect(view.getByText('Sign out')).toBeTruthy();

    // The explaining line sits below the heading it supports instead of
    // competing with it, and is drawn in the app's own typeface like everything
    // around it - it used to be set in the phone's default font, two sizes up.
    const heading = style(view.getByText('Switch business'));
    const subtitle = style(view.getByText('Each business has its own login.'));
    expect(subtitle.fontFamily).toBeTruthy();
    expect(subtitle.fontSize as number).toBeLessThan(heading.fontSize as number);
  });

  it('marks the active workspace and never renders a role or business count it was not given', () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );
    expect(view.getByLabelText('Current workspace')).toBeTruthy();
    // Discovery only carries { tenantId, displayLabel } - no role, no count.
    // ("business" itself legitimately appears once, in the fixed subtitle copy.)
    expect(view.queryByText(/Owner/)).toBeNull();
    expect(view.queryByText(/\d+ businesses/)).toBeNull();
  });

  it('routes both "Add another account" and signing out through the auth controller', () => {
    const onSwitchAccount = jest.fn();
    const onSignOut = jest.fn();
    const onClose = jest.fn();
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={onClose}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={onSwitchAccount}
        onSignOut={onSignOut}
      />,
    );

    fireEvent.press(view.getByLabelText('Add another account'));
    expect(onSwitchAccount).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Sign out asks first. The old assertion here - one press ends the session -
    // was the defect: this control drops the session and the fingerprint
    // enrolment with it, and the account sheet in RedesignV2App already confirms
    // the very same action. One thumb on a bottom sheet must not sign the owner out.
    fireEvent.press(view.getByLabelText('Sign out'));
    expect(onSignOut).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.press(view.getByLabelText('Yes, sign out'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('lets the owner back out of signing out, and forgets the question when reopened', () => {
    const onSignOut = jest.fn();
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={onSignOut}
      />,
    );

    fireEvent.press(view.getByLabelText('Sign out'));
    expect(
      view.getByText(
        'Signing out removes this account from the phone. You will need your password to come back in.',
      ),
    ).toBeTruthy();

    fireEvent.press(view.getByLabelText('Stay signed in'));
    expect(onSignOut).not.toHaveBeenCalled();
    expect(view.getByLabelText('Sign out')).toBeTruthy();

    // Dismissing the sheet mid-question must not leave it half-asked next time.
    fireEvent.press(view.getByLabelText('Sign out'));
    fireEvent.press(view.getByLabelText('Close account switcher'));
    expect(view.getByLabelText('Sign out')).toBeTruthy();
    expect(view.queryByLabelText('Yes, sign out')).toBeNull();
  });

  // This sheet is the fourth way out of the app, and it was the last one still saying only
  // "you will need your password". Signing out from here takes the fingerprint enrolment too,
  // and the owner agreed to half the cost.
  it('names the fingerprint before signing out when the owner has one', async () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
        isFingerprintEnrolled={async () => true}
      />,
    );

    fireEvent.press(view.getByLabelText('Sign out'));

    expect(await view.findByText(/Veyviz unlock will be turned off/)).toBeTruthy();
  });

  it('promises nothing about a fingerprint the owner never set up', async () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
        isFingerprintEnrolled={async () => false}
      />,
    );

    fireEvent.press(view.getByLabelText('Sign out'));

    expect(await view.findByLabelText('Yes, sign out')).toBeTruthy();
    expect(view.queryByText(/fingerprint/)).toBeNull();
  });

  // Codex review: proving this reads at tap time (not once at mount) needs the answer to
  // change between renders, the way a trip to Settings changes it without remounting the sheet.
  it('reads the fingerprint setting fresh on every "Sign out" tap, not once at mount', async () => {
    let enrolled = false;
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
        isFingerprintEnrolled={async () => enrolled}
      />,
    );

    fireEvent.press(view.getByLabelText('Sign out'));
    expect(await view.findByLabelText('Yes, sign out')).toBeTruthy();
    expect(view.queryByText(/fingerprint/)).toBeNull();

    fireEvent.press(view.getByLabelText('Stay signed in'));

    // Settings turned fingerprint unlock on in between - no remount here.
    enrolled = true;
    fireEvent.press(view.getByLabelText('Sign out'));
    expect(await view.findByText(/Veyviz unlock will be turned off/)).toBeTruthy();
  });

  it('fills the business you are in and outlines the ones you are not', () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={[
          { tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' },
          { tenantId: 'tenant-uuid-2', displayLabel: 'Mehta Group' },
        ]}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );

    // Each business is its own card, and the current one is filled in the brand
    // colour rather than being told apart only by a tick at the far right edge.
    const current = style(view.getByLabelText('KGF Studio'));
    const other = style(view.getByLabelText('Mehta Group'));
    expect(current.backgroundColor).not.toEqual(other.backgroundColor);
    expect(current.borderColor).not.toEqual(other.borderColor);
    // A card, not a flat row in a grey wall.
    expect(current.borderRadius as number).toBeGreaterThan(0);
    expect(other.borderRadius as number).toBeGreaterThan(0);
    expect(view.getByLabelText('KGF Studio').props.accessibilityState?.selected).toBe(true);
    expect(view.getByLabelText('Mehta Group').props.accessibilityState?.selected).toBe(false);
  });

  it('bounds the sheet so a long list scrolls instead of growing off the top of the phone', () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={Array.from({ length: 8 }, (_, index) => ({
          tenantId: `tenant-uuid-${index}`,
          displayLabel: `Business ${index}`,
        }))}
        activeTenantId="tenant-uuid-0"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );

    // Every business stays reachable - none are dropped to make the panel fit -
    // and the panel itself is bounded so the list inside it gets a viewport to
    // scroll in rather than growing off the top of the screen.
    expect(view.getByText('Business 0')).toBeTruthy();
    expect(view.getByText('Business 7')).toBeTruthy();
    expect(style(view.getByTestId('workspace-switcher-sheet')).maxHeight).toBe('70%');
    expect(style(view.getByTestId('workspace-switcher-list')).flexShrink).toBe(1);

    // The panel clears the phone's gesture bar, so "Sign out" is not sitting on
    // top of the home indicator.
    expect(
      style(view.getByTestId('workspace-switcher-sheet')).paddingBottom as number,
    ).toBeGreaterThan(0);
  });

  // The sheet is capped at 70% of the screen. The scrolling region used to hold only the
  // list of businesses, so "Add another account", "Sign out", and the two buttons the
  // sign-out question puts in their place sat outside any scroll at all - and on a small
  // phone, or at a large system font, that fixed block is taller than the cap. "Yes, sign
  // out" then goes off the bottom edge: the owner is asked a question they cannot answer.
  it('keeps every control inside the scrolling area, including the sign-out confirmation', () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );
    fireEvent.press(view.getByLabelText('Sign out'));

    const scrollable = view.getByTestId('workspace-switcher-list');
    for (const label of ['Add another account', 'Yes, sign out', 'Stay signed in']) {
      expect(within(scrollable).getByLabelText(label)).toBeTruthy();
    }
  });

  it('sends a tap on a different workspace through the same re-authentication path as adding one', () => {
    const onSwitchAccount = jest.fn();
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible
        onClose={jest.fn()}
        workspaces={[
          { tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' },
          { tenantId: 'tenant-uuid-2', displayLabel: 'Mehta Group' },
        ]}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={onSwitchAccount}
        onSignOut={jest.fn()}
      />,
    );

    // Tapping the already-active workspace does nothing beyond closing.
    fireEvent.press(view.getByLabelText('KGF Studio'));
    expect(onSwitchAccount).not.toHaveBeenCalled();

    // A different, not-yet-signed-into workspace has no seamless swap available.
    fireEvent.press(view.getByLabelText('Mehta Group'));
    expect(onSwitchAccount).toHaveBeenCalledTimes(1);
  });

  it('renders nothing visible when closed', () => {
    const view = wrap(
      <WorkspaceSwitcherSheet
        visible={false}
        onClose={jest.fn()}
        workspaces={workspaces}
        activeTenantId="tenant-uuid-1"
        onSwitchAccount={jest.fn()}
        onSignOut={jest.fn()}
      />,
    );
    expect(view.queryByText('Switch business')).toBeNull();
  });
});
