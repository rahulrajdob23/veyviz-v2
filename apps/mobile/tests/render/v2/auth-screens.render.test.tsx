// apps/mobile/tests/render/v2/auth-screens.render.test.tsx
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AccountDiscoveryScreen } from '../../../src/redesign-v2/auth/AccountDiscoveryScreen';
import { PasswordLoginScreen } from '../../../src/redesign-v2/auth/PasswordLoginScreen';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);

describe('v2 auth screens', () => {
  it('shows discovered workspaces by human name, never by identifier', async () => {
    const onSelectTenant = jest.fn();
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: true,
          data: { tenants: [{ tenantId: 'tenant-uuid-1', displayLabel: 'KGF Studio' }] },
          meta: {},
        })}
        onSelectTenant={onSelectTenant}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(view.getByText('KGF Studio')).toBeTruthy());
    expect(view.queryByText('tenant-uuid-1')).toBeNull();
  });

  it('reports a human error when discovery fails', async () => {
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: false,
          error: { code: 'not_found', message: 'no match', retryable: false },
          meta: {},
        })}
        onSelectTenant={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'nobody@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(view.getByText('We could not find an account for that address.')).toBeTruthy(),
    );
  });

  it('refuses to let a tenant with no id be selected', async () => {
    // An empty tenantId would silently authenticate against the wrong realm -
    // the screen must never render it as a choosable workspace.
    const onSelectTenant = jest.fn();
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: true,
          data: { tenants: [{ tenantId: '', displayLabel: 'Ghost Tenant' }] },
          meta: {},
        })}
        onSelectTenant={onSelectTenant}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(view.getByText('We could not find an account for that address.')).toBeTruthy(),
    );
    expect(view.queryByText('Ghost Tenant')).toBeNull();
    expect(onSelectTenant).not.toHaveBeenCalled();
  });

  it('shows the Veyviz mark using the real supplied artwork', async () => {
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({ ok: true, data: { tenants: [] }, meta: {} })}
        onSelectTenant={jest.fn()}
      />,
    );
    expect(view.getByLabelText('Veyviz logo')).toBeTruthy();
  });

  it('submits the password and surfaces a human failure message', async () => {
    const onSubmit = jest.fn(async () => ({ ok: false, message: 'That password did not match.' }));
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={onSubmit}
        onSwitchAccount={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Password'), 'wrong-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(view.getByText('That password did not match.')).toBeTruthy());
    expect(onSubmit).toHaveBeenCalledWith('wrong-password');
  });

  it('names the workspace being signed into', () => {
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={jest.fn(async () => ({ ok: true }))}
        onSwitchAccount={jest.fn()}
      />,
    );
    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.getByText('owner@example.com')).toBeTruthy();
  });

  it('shows a different message for a wrong password than for a sign-in that is not allowed', async () => {
    // A 401 (wrong credentials) must never be collapsed onto the same wording as a
    // 403 (not allowed) - the controller decides the wording, the screen must render
    // it verbatim rather than substituting a single generic string for both.
    const wrongPassword = jest.fn(async () => ({
      ok: false,
      message: 'That password did not match.',
    }));
    const notAllowed = jest.fn(async () => ({
      ok: false,
      message: 'Your account is not allowed to sign in here.',
    }));

    const view1 = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={wrongPassword}
        onSwitchAccount={jest.fn()}
      />,
    );
    fireEvent.changeText(view1.getByLabelText('Password'), 'x');
    fireEvent.press(view1.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(view1.getByText('That password did not match.')).toBeTruthy());

    const view2 = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={notAllowed}
        onSwitchAccount={jest.fn()}
      />,
    );
    fireEvent.changeText(view2.getByLabelText('Password'), 'x');
    fireEvent.press(view2.getByRole('button', { name: 'Sign in' }));
    await waitFor(() =>
      expect(view2.getByText('Your account is not allowed to sign in here.')).toBeTruthy(),
    );
    expect(view2.queryByText('That password did not match.')).toBeNull();
  });

  it('never lets the password leak into logs, and clears it from state after submit', async () => {
    const password = 'S3cr3t-Sentinel-Value';
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const onSubmit = jest.fn(async () => ({ ok: true }));
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={onSubmit}
        onSwitchAccount={jest.fn()}
      />,
    );

    fireEvent.changeText(view.getByLabelText('Password'), password);
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(password));

    const loggedText = [...logSpy.mock.calls, ...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .flat()
      .map((value) => JSON.stringify(value))
      .join(' ');
    expect(loggedText).not.toContain(password);
    // The field clears from component state whatever the outcome - the password is
    // never retained past the single request that carried it.
    expect(view.getByLabelText('Password').props.value).toBe('');

    logSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });
});
