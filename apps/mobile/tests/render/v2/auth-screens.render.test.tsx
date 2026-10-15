// apps/mobile/tests/render/v2/auth-screens.render.test.tsx
import React from 'react';
import { Keyboard } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AccountDiscoveryScreen } from '../../../src/redesign-v2/auth/AccountDiscoveryScreen';
import { PasswordLoginScreen } from '../../../src/redesign-v2/auth/PasswordLoginScreen';
import type { MobileApiResult } from '../../../src/services/mobileApiClient';
import type { MobileTenantDiscovery } from '../../../src/services/veyvizPorts';
import { changeAppLanguage } from '../../../src/redesign-v2/i18n/instance';

const wrap = (node: React.ReactElement) =>
  render(<ThemeProvider scheme="dark">{node}</ThemeProvider>);
const LOOKUP_ERROR = 'Something went wrong at our end and we could not look up that account. Trying again now will not help - please come back in a few minutes.';

afterEach(async () => { await changeAppLanguage('en', 'en-US'); });

it('switches a mounted password form to Arabic without changing credentials or the submitted values', async () => {
  const onSubmit = jest.fn(async () => ({ ok: false, messageKey: 'wrongPassword', message: 'That password did not match.' }));
  const view = wrap(<PasswordLoginScreen tenantLabel="Acme" email="owner@example.com" onSubmit={onSubmit} onSwitchAccount={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('Password'), ' Aب9! ');
  await act(async () => { await changeAppLanguage('ar', 'ar-SA'); });
  expect(view.getByDisplayValue('owner@example.com')).toBeTruthy();
  expect(view.getByDisplayValue(' Aب9! ')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: 'تسجيل الدخول' }));
  await waitFor(() => expect(view.getByText('كلمة المرور غير صحيحة.')).toBeTruthy());
  expect(onSubmit).toHaveBeenCalledWith(' Aب9! ', 'owner@example.com');
  expect(view.queryByDisplayValue(' Aب9! ')).toBeNull();
});

it('renders Arabic discovery failures and recovery controls without exposing a server error', async () => {
  await changeAppLanguage('ar', 'ar-SA');
  const view = wrap(<AccountDiscoveryScreen onDiscover={async () => ({ ok: false, error: { code: 'HTTP_503', message: 'problem.internal', retryable: true }, meta: {} })} onSelectTenant={jest.fn()} />);
  fireEvent.changeText(view.getByLabelText('البريد الإلكتروني أو اسم المستخدم'), 'owner@example.com');
  fireEvent.press(view.getByRole('button', { name: 'متابعة' }));
  await waitFor(() => expect(view.getByRole('button', { name: 'حاول مجددًا' })).toBeTruthy());
  expect(view.getByText('تعذّر الاتصال بـ Veyviz. تحقق من اتصالك وحاول مجددًا.')).toBeTruthy();
  expect(view.queryByText('problem.internal')).toBeNull();
});

describe('v2 auth screens', () => {
  type Discovery = MobileApiResult<MobileTenantDiscovery>;
  const oldSuccess: Discovery = { ok: true, data: { tenants: [{ tenantId: 'old-tenant', displayLabel: 'Old business' }] }, meta: {} };
  const newSuccess: Discovery = { ok: true, data: { tenants: [{ tenantId: 'new-tenant', displayLabel: 'New business' }] }, meta: {} };
  const oldFailure: Discovery = { ok: false, error: { code: 'HTTP_400', message: 'Old account error', retryable: false }, meta: {} };

  it.each([oldSuccess, oldFailure])('an old email reply cannot replace the newer email result', async (oldResult) => {
    let finishOld!: (value: Discovery) => void;
    let finishNew!: (value: Discovery) => void;
    const onDiscover = jest.fn<Promise<Discovery>, [string]>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishNew = resolve; }));
    const onSelectTenant = jest.fn();
    const view = wrap(<AccountDiscoveryScreen onDiscover={onDiscover} onSelectTenant={onSelectTenant} />);
    fireEvent.changeText(view.getByLabelText('Email or username'), 'old@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    fireEvent.changeText(view.getByLabelText('Email or username'), 'new@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    await act(async () => { finishNew(newSuccess); });
    expect(view.getByText('New business')).toBeTruthy();
    await act(async () => { finishOld(oldResult); });
    expect(view.getByText('New business')).toBeTruthy();
    expect(view.queryByText('Old business')).toBeNull();
    expect(view.queryByText(LOOKUP_ERROR)).toBeNull();
    fireEvent.press(view.getByText('New business'));
    expect(onSelectTenant).toHaveBeenCalledWith({ tenantId: 'new-tenant', tenantLabel: 'New business', email: 'new@example.com' });
    expect(onDiscover.mock.calls).toEqual([['old@example.com'], ['new@example.com']]);
  });

  it('an old email completion leaves the latest discovery busy until its own response arrives', async () => {
    let finishOld!: (value: Discovery) => void;
    let finishNew!: (value: Discovery) => void;
    const onDiscover = jest.fn<Promise<Discovery>, [string]>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishNew = resolve; }));
    const view = wrap(<AccountDiscoveryScreen onDiscover={onDiscover} onSelectTenant={jest.fn()} />);
    fireEvent.changeText(view.getByLabelText('Email or username'), 'old@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    fireEvent.changeText(view.getByLabelText('Email or username'), 'new@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    await act(async () => { finishOld(oldSuccess); });
    expect(view.getByRole('button', { name: 'Continue' }).props.accessibilityState.busy).toBe(true);
    expect(view.queryByText('Old business')).toBeNull();
    await act(async () => { finishNew(newSuccess); });
    expect(view.getByRole('button', { name: 'Continue' }).props.accessibilityState.busy).toBe(false);
    expect(view.getByText('New business')).toBeTruthy();
  });

  it('a context-changed discovery cancellation stays neutral', async () => {
    const view = wrap(<AccountDiscoveryScreen onDiscover={async () => ({ ok: false, error: { code: 'MOBILE_CONTEXT_CHANGED', message: 'Account discovery was superseded.', retryable: false }, meta: {} })} onSelectTenant={jest.fn()} />);
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(view.getByRole('button', { name: 'Continue' }).props.accessibilityState.busy).toBe(false));
    expect(view.queryByText(LOOKUP_ERROR)).toBeNull();
    expect(view.queryByText('We could not find an account for that address.')).toBeNull();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('an unmounted discovery cannot publish its reply into the next account screen', async () => {
    let finishOld!: (value: Discovery) => void;
    const oldView = wrap(<AccountDiscoveryScreen onDiscover={() => new Promise((resolve) => { finishOld = resolve; })} onSelectTenant={jest.fn()} />);
    fireEvent.changeText(oldView.getByLabelText('Email or username'), 'old@example.com');
    fireEvent.press(oldView.getByRole('button', { name: 'Continue' }));
    oldView.unmount();
    const view = wrap(<AccountDiscoveryScreen onDiscover={async () => newSuccess} onSelectTenant={jest.fn()} />);
    await act(async () => { finishOld(oldFailure); });
    expect(view.queryByText('Old business')).toBeNull();
    expect(view.queryByText(LOOKUP_ERROR)).toBeNull();
    expect(view.getByRole('button', { name: 'Continue' }).props.accessibilityState.busy).toBe(false);
  });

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
    // Workspace initials, derived from the workspace name - never the tenant id.
    expect(view.getByText('KS')).toBeTruthy();
    // The app's own voice says "businesses" everywhere else (the field label,
    // the subtitle) - "tenant" is an engineering word that has no business
    // being the one place this screen breaks its own vocabulary.
    expect(view.getByText('1 business found for this login')).toBeTruthy();
  });

  it('dismisses the keyboard on submit so the results are not hidden behind it', () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss');
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({ ok: true, data: { tenants: [] }, meta: {} })}
        onSelectTenant={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    expect(dismissSpy).toHaveBeenCalled();
    dismissSpy.mockRestore();
  });

  it('shows the welcome heading, subtitle and footer from the design reference', () => {
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({ ok: true, data: { tenants: [] }, meta: {} })}
        onSelectTenant={jest.fn()}
      />,
    );
    expect(view.getByText('Welcome back')).toBeTruthy();
    expect(view.getByText('Enter your email to find the businesses you can access.')).toBeTruthy();
    expect(view.getByText('Protected by end-to-end encryption')).toBeTruthy();
  });

  it('counts multiple discovered tenants with the plural form', async () => {
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: true,
          data: {
            tenants: [
              { tenantId: 'tenant-1', displayLabel: 'Mehta Group' },
              { tenantId: 'tenant-2', displayLabel: 'Sunrise Retail' },
            ],
          },
          meta: {},
        })}
        onSelectTenant={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(view.getByText('2 businesses found for this login')).toBeTruthy());
  });

  it('blames a broken login only when the login is actually the problem, and never guesses that instead', async () => {
    // The server call itself failed - a bad connection, a timeout, anything
    // that never reached an actual answer about the address. The screen must
    // say so, not show the generic "we could not find an account" line, which
    // would send the owner off re-typing an address that was never wrong.
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({
          ok: false,
          // What the client really hands over on a flat network: the phone's own
          // words, written for whoever is reading a log.
          error: {
            code: 'NETWORK_UNAVAILABLE',
            message: 'Network request failed.',
            retryable: true,
          },
          meta: {},
        })}
        onSelectTenant={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(
        view.getByText('We could not reach Veyviz. Check your connection and try again.'),
      ).toBeTruthy(),
    );
    expect(view.queryByText('We could not find an account for that address.')).toBeNull();
    expect(view.queryByText('Network request failed.')).toBeNull();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('never prints the server own words at the owner on the very first screen', async () => {
    // The real shape of a refused lookup, captured from the gateway: the "message"
    // is a translation key. Printed as it stands, the first screen of the app reads
    // "problem.detail.validationFailed" at a business owner.
    const onDiscover = jest.fn(async () => ({
      ok: false as const,
      error: {
        code: 'HTTP_400',
        message: 'problem.detail.validationFailed',
        retryable: false,
        status: 400,
      },
      meta: {},
    }));
    const view = wrap(
      <AccountDiscoveryScreen onDiscover={onDiscover} onSelectTenant={jest.fn()} />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'nobody@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(
        view.getByText(
          'Something went wrong at our end and we could not look up that account. Trying again now will not help - please come back in a few minutes.',
        ),
      ).toBeTruthy(),
    );
    expect(view.queryByText('problem.detail.validationFailed')).toBeNull();
    // A refusal is not evidence that the address is wrong, so it must not claim to be.
    expect(view.queryByText('We could not find an account for that address.')).toBeNull();

    // And it must not offer an action that cannot work. The server refused this request;
    // asking it the same thing again brings back the same refusal, so a "Try again" button
    // here is a promise the app cannot keep - the owner presses it, watches nothing change,
    // and is left believing they have done something wrong.
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('does not offer a retry for an address nobody uses', async () => {
    // The server answered, and the answer was "no account here". The address is the thing
    // to change, and the field holding it is directly above; replaying it is not a way out.
    const view = wrap(
      <AccountDiscoveryScreen
        onDiscover={async () => ({ ok: true as const, data: { tenants: [] }, meta: {} })}
        onSelectTenant={jest.fn()}
      />,
    );
    fireEvent.changeText(view.getByLabelText('Email or username'), 'nobody@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    await waitFor(() =>
      expect(view.getByText('We could not find an account for that address.')).toBeTruthy(),
    );
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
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
    const onSubmit = jest.fn(async () => ({ ok: false, messageKey: 'wrongPassword', message: 'That password did not match.' }));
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
    expect(onSubmit).toHaveBeenCalledWith('wrong-password', 'owner@example.com');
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
    expect(view.getByText('KS')).toBeTruthy();
    expect(view.getByText('Enter your password')).toBeTruthy();
  });

  it('makes "Enter your password" the headline and the business name the smaller subhead', () => {
    // The business name was already chosen a screen ago; what the owner needs
    // right now is the instruction. It must read bigger than the business name,
    // not the other way round.
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={jest.fn(async () => ({ ok: true }))}
        onSwitchAccount={jest.fn()}
      />,
    );
    const instructionSize = view.getByText('Enter your password').props.style.fontSize;
    const tenantSize = view.getByText('KGF Studio').props.style.fontSize;
    expect(instructionSize).toBeGreaterThan(tenantSize);
  });

  it('sends the workspace picker back through the same back action as switch account', () => {
    const onSwitchAccount = jest.fn();
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={jest.fn(async () => ({ ok: true }))}
        onSwitchAccount={onSwitchAccount}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Back' }));
    expect(onSwitchAccount).toHaveBeenCalledTimes(1);
  });

  it('offers a forgot-password link without claiming a reset flow that does not exist', () => {
    const onForgotPassword = jest.fn();
    const view = wrap(
      <PasswordLoginScreen
        tenantLabel="KGF Studio"
        email="owner@example.com"
        onSubmit={jest.fn(async () => ({ ok: true }))}
        onSwitchAccount={jest.fn()}
        onForgotPassword={onForgotPassword}
      />,
    );
    fireEvent.press(view.getByRole('button', { name: 'Forgot password?' }));
    expect(onForgotPassword).toHaveBeenCalledTimes(1);
  });

  it('shows a different message for a wrong password than for a sign-in that is not allowed', async () => {
    // A 401 (wrong credentials) must never be collapsed onto the same wording as a
    // 403 (not allowed) - the controller decides the wording, the screen must render
    // it verbatim rather than substituting a single generic string for both.
    const wrongPassword = jest.fn(async () => ({
      ok: false,
      messageKey: 'wrongPassword', message: 'That password did not match.',
    }));
    const notAllowed = jest.fn(async () => ({
      ok: false,
      messageKey: 'notAllowed', message: 'Your account is not allowed to sign in here.',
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
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(password, 'owner@example.com'));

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


describe('partial account discovery', () => {
  type Discovery = MobileApiResult<MobileTenantDiscovery>;
  const warning = 'Some businesses could not be checked. You can choose a listed business or try again.';
  const partial: Discovery = { ok: true, data: { tenants: [{ tenantId: 'known-id', displayLabel: 'Known business' }] }, meta: { warnings: ['discovery_incomplete'] } };
  const complete: Discovery = { ok: true, data: { tenants: [{ tenantId: 'new-id', displayLabel: 'New business' }] }, meta: {} };

  it.each([{ warnings: ['discovery_incomplete'] }, { warnings: ['catalog_unavailable', 'discovery_incomplete'] }, { warnings: ['catalog_unavailable'] }])('retains known choices and offers an honest warning and retry for $warnings', async ({ warnings }) => {
    const onDiscover = jest.fn<Promise<Discovery>, [string]>().mockResolvedValue({ ...partial, meta: { warnings } });
    const onSelectTenant = jest.fn();
    const view = wrap(<AccountDiscoveryScreen onDiscover={onDiscover} onSelectTenant={onSelectTenant} />);
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner-user');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    expect(await view.findByRole('button', { name: 'Known business' })).toBeTruthy();
    expect(view.getByText(warning)).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(view.queryByText('We could not find an account for that address.')).toBeNull();
    expect(view.queryByText(LOOKUP_ERROR)).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Known business' }));
    expect(onSelectTenant).toHaveBeenCalledWith({ tenantId: 'known-id', tenantLabel: 'Known business', email: 'owner-user' });
    view.unmount();
  });

  it.each([{ warnings: ['discovery_incomplete'] }, { warnings: ['catalog_unavailable'] }, { warnings: ['catalog_unavailable', 'discovery_incomplete'] }])('an empty incomplete answer offers a retryable lookup error rather than account-not-found for $warnings', async ({ warnings }) => {
    const incomplete: Discovery = { ok: true, data: { tenants: [] }, meta: { warnings } };
    const onDiscover = jest.fn<Promise<Discovery>, [string]>().mockResolvedValueOnce(incomplete).mockResolvedValueOnce(complete);
    const view = wrap(<AccountDiscoveryScreen onDiscover={onDiscover} onSelectTenant={jest.fn()} />);
    fireEvent.changeText(view.getByLabelText('Email or username'), 'owner-user');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    expect(await view.findByText('We could not finish checking businesses for this login. Try again.')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(view.queryByText('We could not find an account for that address.')).toBeNull();
    expect(view.queryByText(warning)).toBeNull();
    expect(view.queryByText(LOOKUP_ERROR)).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Try again' }));
    expect(await view.findByRole('button', { name: 'New business' })).toBeTruthy();
    expect(view.queryByText('We could not finish checking businesses for this login. Try again.')).toBeNull();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(onDiscover.mock.calls).toEqual([['owner-user'], ['owner-user']]);
    view.unmount();
  });

  it('retries the same edited username through guarded discovery, retaining choices and clearing the warning while loading', async () => {
    let finish!: (result: Discovery) => void;
    const onDiscover = jest.fn<Promise<Discovery>, [string]>().mockResolvedValueOnce(partial).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = wrap(<AccountDiscoveryScreen initialEmail="edited-user" onDiscover={onDiscover} onSelectTenant={jest.fn()} />);
    await view.findByText(warning);
    fireEvent.press(view.getByRole('button', { name: 'Try again' }));
    expect(view.queryByText(warning)).toBeNull();
    expect(view.getByRole('button', { name: 'Known business' })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(view.getByRole('button', { name: 'Continue' }).props.accessibilityState.busy).toBe(true);
    await act(async () => { finish(complete); });
    expect(view.getByRole('button', { name: 'New business' })).toBeTruthy();
    expect(view.queryByText(warning)).toBeNull();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(onDiscover.mock.calls).toEqual([['edited-user'], ['edited-user']]);
    view.unmount();
  });

  it('editing during a partial retry clears the warning and choices, and an old partial reply cannot revive them', async () => {
    let finishOld!: (result: Discovery) => void;
    const onDiscover = jest.fn<Promise<Discovery>, [string]>().mockResolvedValueOnce(partial).mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; })).mockResolvedValueOnce(complete);
    const view = wrap(<AccountDiscoveryScreen onDiscover={onDiscover} onSelectTenant={jest.fn()} />);
    fireEvent.changeText(view.getByLabelText('Email or username'), 'old-user');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    await view.findByText(warning);
    fireEvent.press(view.getByRole('button', { name: 'Try again' }));
    fireEvent.changeText(view.getByLabelText('Email or username'), 'new-user');
    expect(view.queryByText(warning)).toBeNull();
    expect(view.queryByText('Known business')).toBeNull();
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    await view.findByRole('button', { name: 'New business' });
    await act(async () => { finishOld(partial); });
    expect(view.getByRole('button', { name: 'New business' })).toBeTruthy();
    expect(view.queryByText(warning)).toBeNull();
    expect(view.queryByText('Known business')).toBeNull();
    expect(onDiscover.mock.calls).toEqual([['old-user'], ['old-user'], ['new-user']]);
    view.unmount();
  });
});


it('password Back uses its own navigation callback while Switch account keeps its deliberate action', () => {
  const onBack = jest.fn();
  const onSwitchAccount = jest.fn();
  const view = wrap(<PasswordLoginScreen tenantLabel="Workspace A" email="shared@example.com" onSubmit={jest.fn(async () => ({ ok: false }))} onBack={onBack} onSwitchAccount={onSwitchAccount} />);
  fireEvent.press(view.getByRole('button', { name: 'Back' }));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(onSwitchAccount).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: 'Switch account' }));
  expect(onSwitchAccount).toHaveBeenCalledTimes(1);
  expect(onBack).toHaveBeenCalledTimes(1);
  view.unmount();
});
