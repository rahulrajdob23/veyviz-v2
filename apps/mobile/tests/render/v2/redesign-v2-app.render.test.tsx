import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { HOME_HEADER_NAME, createEnvironment } from './authControllerHarness';

// The account circle in the Home header opens the sheet, but only once the app knows there
// is more than one business to switch between - which arrives from discovery a moment after
// Home does.
//
// Fingerprint unlock is switched on after the app has launched rather than before it,
// because this harness has no sensor: a launch that believes it is enrolled cannot reach
// Home at all. Switching it on afterwards is also the truer test - it is what a trip to
// Settings does, and reading the store at the moment of the tap is the behaviour under test.
async function openAccountSheet({ fingerprintEnrolled = false } = {}) {
  const environment = await createEnvironment({ storedSession: true });
  environment.api.discoverTenants.mockResolvedValue({
    ok: true as const,
    data: {
      tenants: [
        { tenantId: 'tenant-a', displayLabel: 'KGF Studio' },
        { tenantId: 'tenant-b', displayLabel: 'Mehta Group' },
      ],
    },
    meta: {},
  });
  const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
  expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
  if (fingerprintEnrolled) {
    // The sign-out warning asks `isEnabledOrAssumed`, not `isEnabled` - a storage read
    // that cannot be answered assumes the fingerprint IS enrolled, because staying quiet
    // about a real one is the dangerous direction to fail in when warning about removal.
    jest.spyOn(environment.biometric, 'isEnabledOrAssumed').mockResolvedValue(true);
  }
  fireEvent.press(await view.findByLabelText('KGF Studio. Business · switch'));
  return { environment, view };
}

describe('RedesignV2App', () => {
  it('lets a fully entitled authenticated account reach the Live tab', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    fireEvent.press(view.getByText('Live'));

    // Live is the real LiveGrid screen now, not the placeholder this test was
    // written against - the search field is the one piece of its chrome every
    // account sees regardless of how many sites/cameras it has.
    expect(await view.findByText('Search cameras or sites')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('does not present an account with no entitlements as a working app', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me.mockResolvedValue({
      ok: true,
      data: {
        principalType: 'user',
        principalIds: ['user-a'],
        roles: ['viewer'],
        permissions: [],
        scopedPermissions: [],
      },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('No mobile access')).toBeTruthy();
    expect(view.queryByText('Live')).toBeNull();
  });

  it('sends a signed-out launch to account discovery', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    expect(view.queryByText('No mobile access')).toBeNull();
  });
});

describe('RedesignV2App account sheet', () => {
  // Signing out from here removes the fingerprint enrolment too. The sheet asked before
  // doing it, but never said that part - so the owner agreed to "you will need your
  // password" and discovered the rest at the sensor that no longer worked.
  it('says the fingerprint goes with it before signing out', async () => {
    const { view } = await openAccountSheet({ fingerprintEnrolled: true });

    fireEvent.press(view.getByText('Sign out'));

    expect(await view.findByText(/fingerprint unlock will be turned off/)).toBeTruthy();
  });

  it('promises nothing about a fingerprint the owner never set up', async () => {
    const { view } = await openAccountSheet();

    fireEvent.press(view.getByText('Sign out'));

    expect(await view.findByText(/Signing out removes this account from the phone/)).toBeTruthy();
    expect(view.queryByText(/fingerprint/)).toBeNull();
  });

  // Changing business costs a password, so a stray thumb on the business list must not spend
  // one. It does NOT cost the fingerprint any more, so the question must not say it does -
  // the enrolment is carried through the switch and re-sealed onto the new business.
  it('asks before changing business, promises nothing about the fingerprint, and switches only once confirmed', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { view } = await openAccountSheet({ fingerprintEnrolled: true });

    fireEvent.press(view.getByLabelText('Mehta Group'));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    const [title, message, buttons] = alertSpy.mock.calls[0];
    expect(title).toBe('Switch to Mehta Group?');
    expect(message).toContain('you will need your password for Mehta Group');
    expect(message).not.toContain('ingerprint');
    // The tap alone changed nothing - the owner is still where they were.
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    buttons?.find((button) => button.text === 'Switch')?.onPress?.();
    await waitFor(() => expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull());

    alertSpy.mockRestore();
  });

  // The sheet opens from three places - the top bar, the scrolling shell, and Home's own
  // business selector - and it is the same sheet each time. Shutting it between the tap and
  // the phone's answer used to leave the question armed, so the next visit from any of the
  // three opened straight on "Yes, sign out" for something nobody had asked on that visit.
  it('does not reopen on a sign-out question the owner never asked this time', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.discoverTenants.mockResolvedValue({
      ok: true as const,
      data: {
        tenants: [
          { tenantId: 'tenant-a', displayLabel: 'KGF Studio' },
          { tenantId: 'tenant-b', displayLabel: 'Mehta Group' },
        ],
      },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    // The phone is slow to say whether a fingerprint is enrolled - held here until after the
    // owner has walked away from the question.
    let answer: (enrolled: boolean) => void = () => undefined;
    jest
      .spyOn(environment.biometric, 'isEnabledOrAssumed')
      .mockReturnValue(new Promise<boolean>((resolve) => (answer = resolve)));

    fireEvent.press(await view.findByLabelText('KGF Studio. Business · switch'));
    fireEvent.press(view.getByText('Sign out'));
    fireEvent.press(view.getByLabelText('Close account'));
    await act(async () => answer(true));

    fireEvent.press(await view.findByLabelText('KGF Studio. Business · switch'));
    expect(view.getByText('Sign out')).toBeTruthy();
    expect(view.queryByText('Yes, sign out')).toBeNull();
  });
});
