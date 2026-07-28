import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { HOME_HEADER_NAME, createEnvironment } from './authControllerHarness';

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
