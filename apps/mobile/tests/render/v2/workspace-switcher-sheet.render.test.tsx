// apps/mobile/tests/render/v2/workspace-switcher-sheet.render.test.tsx
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { WorkspaceSwitcherSheet } from '../../../src/redesign-v2/auth/WorkspaceSwitcherSheet';

const workspaces = [{ tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' }];

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 WorkspaceSwitcherSheet', () => {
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
    expect(view.getByText('Switch tenant')).toBeTruthy();
    expect(view.getByText('Each business is a separate tenant with its own login.')).toBeTruthy();
    expect(view.getByText('KGF Studio')).toBeTruthy();
    // Workspace initials, derived from the workspace name - never the tenant id.
    expect(view.getByText('KS')).toBeTruthy();
    expect(view.queryByText('tenant-uuid-1')).toBeNull();
    expect(view.getByText('Add another account')).toBeTruthy();
    expect(view.getByText('Sign out')).toBeTruthy();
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

    fireEvent.press(view.getByLabelText('Sign out'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(2);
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
    expect(view.queryByText('Switch tenant')).toBeNull();
  });
});
