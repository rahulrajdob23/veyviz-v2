// apps/mobile/tests/render/v2/ds-resource-boundary-reauth.render.test.tsx
//
// When the session ended, Home, Alerts, Notifications, Recordings and Reports
// all showed the words "Sign in again" with no button underneath them: the
// owner was told what to do and given no way to do it, and the app stayed a
// dead end until the phone force-quit it. Nine screens, none of which passed an
// onReauthenticate. These prove the boundary now finds the way back in for
// itself, from the same services context every signed-in screen already sits
// under, without any of those nine screens changing.
import { fireEvent, render } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { ResourceBoundary } from '../../../src/redesign-v2/design-system/components';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import type { ResourceState } from '../../../src/redesign-v2/state/resourceState';
import { ServicesProvider, type Services } from '../../../src/redesign-v2/state/ServicesContext';

const EXPIRED: ResourceState<string[]> = {
  status: 'reauthenticate',
  data: null,
  error: { code: 'HTTP_401', message: 'expired', retryable: false },
  truncated: null,
};

function boundary(state: ResourceState<string[]>, onReauthenticate?: () => void) {
  return (
    <ResourceBoundary
      state={state}
      emptyTitle="All clear"
      emptyBody="Nothing needs your attention."
      onReauthenticate={onReauthenticate}
    >
      {(rows: string[]) => <Text>{`rows:${rows.length}`}</Text>}
    </ResourceBoundary>
  );
}

function withServices(node: React.ReactElement, onRequestReauth: () => Promise<boolean>) {
  return render(
    <ThemeProvider scheme="dark">
      <ServicesProvider value={{ onRequestReauth } as unknown as Services}>{node}</ServicesProvider>
    </ThemeProvider>,
  );
}

describe('ResourceBoundary after the session ends', () => {
  it('offers a working way back in on a screen that never wired one up', () => {
    const onRequestReauth = jest.fn(async () => true);
    const view = withServices(boundary(EXPIRED), onRequestReauth);

    expect(view.getByText('Sign in again')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(onRequestReauth).toHaveBeenCalledTimes(1);
  });

  it('leaves a screen that has its own route back in charge of it', () => {
    const onRequestReauth = jest.fn(async () => true);
    const ownRoute = jest.fn();
    const view = withServices(boundary(EXPIRED, ownRoute), onRequestReauth);

    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(ownRoute).toHaveBeenCalledTimes(1);
    expect(onRequestReauth).not.toHaveBeenCalled();
  });

  it('still says the session ended when there is no way back to offer', () => {
    // Rendered outside the signed-in tree there is nothing to press, and the
    // panel must degrade to the honest message rather than crash the screen.
    const view = render(<ThemeProvider scheme="dark">{boundary(EXPIRED)}</ThemeProvider>);

    expect(view.getByText('Sign in again')).toBeTruthy();
    expect(view.queryByText('Sign in')).toBeNull();
    expect(view.queryByText('Not available to you')).toBeNull();
  });

  it('admits a capped list is also out of date instead of choosing one or the other', () => {
    const view = render(
      <ThemeProvider scheme="dark">
        {boundary({
          status: 'partial',
          data: ['a'],
          error: null,
          truncated: { shown: 1 },
          stale: true,
        })}
      </ThemeProvider>,
    );

    expect(view.getByText('Showing saved information · may be out of date')).toBeTruthy();
    expect(view.getByText('Showing 1 · more not loaded')).toBeTruthy();
    expect(view.getByText('rows:1')).toBeTruthy();
  });
});
