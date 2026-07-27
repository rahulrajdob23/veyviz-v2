import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';

const FULLY_ENTITLED_ACCOUNT = {
  principalType: 'user',
  principalIds: ['user-1'],
  roles: ['admin'],
  permissions: ['*'],
  scopedPermissions: [],
};

describe('RedesignV2App', () => {
  it('lets a fully-entitled account reach the Live tab', async () => {
    const view = render(<RedesignV2App access={FULLY_ENTITLED_ACCOUNT} />);

    expect(await view.findByText('Home is not built yet')).toBeTruthy();
    const liveTab = view.getByText('Live');
    expect(liveTab).toBeTruthy();

    fireEvent.press(liveTab);

    expect(await view.findByText('Live is not built yet')).toBeTruthy();
    expect(view.queryByText('Home is not built yet')).toBeNull();
  });

  it('does not present an account with no entitlements as a working app', () => {
    const view = render(
      <RedesignV2App
        access={{
          principalType: 'user',
          principalIds: ['user-2'],
          roles: ['viewer'],
          permissions: [],
          scopedPermissions: [],
        }}
      />,
    );

    expect(view.getByText('No mobile access')).toBeTruthy();
    expect(view.queryByText('Live')).toBeNull();
  });

  it('shows loading while account access is unresolved', () => {
    const view = render(<RedesignV2App />);

    expect(view.getByLabelText('Loading')).toBeTruthy();
    expect(view.queryByText('No mobile access')).toBeNull();
  });
});
