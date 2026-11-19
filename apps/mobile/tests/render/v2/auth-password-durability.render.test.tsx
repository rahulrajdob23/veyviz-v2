import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { NativeModules, Platform, Text } from 'react-native';
import { BIOMETRIC_SESSION_KEY } from '../../../src/redesign-v2/auth/biometricStore';
import { useAuthController, type AuthController, type AuthControllerDependencies } from '../../../src/redesign-v2/auth/useAuthController';
import { createEnvironment, SESSION, RENEWED_SESSION } from './authControllerHarness';
import { PasswordLoginScreen } from '../../../src/redesign-v2/auth/PasswordLoginScreen';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AccountDiscoveryScreen } from '../../../src/redesign-v2/auth/AccountDiscoveryScreen';
import { ACCOUNT_CONTEXT_KEY, SIGN_IN_HINT_KEY } from '../../../src/redesign-v2/auth/authAccount';

jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
}));

function Probe({ dependencies, onController }: { dependencies: AuthControllerDependencies; onController: (controller: AuthController) => void }) {
  const controller = useAuthController(dependencies);
  onController(controller);
  return <Text>{controller.destination?.route ?? 'Splash'}</Text>;
}

const replacement = { ...SESSION, sessionId: 'password-replacement-session', accessToken: 'password-replacement-access', refreshToken: 'password-replacement-refresh' };

describe('password replacement biometric durability', () => {
  it('keeps the sign-in email after logout and relaunch without restoring account authority', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    environment.secureStore.values.delete(SIGN_IN_HINT_KEY);
    let controller!: AuthController;
    const probe = () => <Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />;
    const view = render(probe());
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    expect(controller.rememberedEmail).toBe('owner@example.com');
    await act(async () => { await controller.signOut(); });
    expect(controller.destination?.route).toBe('Discovery');
    expect(controller.account).toBeNull();
    expect(controller.session).toBeNull();
    expect(environment.secureStore.values.has(ACCOUNT_CONTEXT_KEY)).toBe(false);
    view.unmount();
    const relaunched = render(probe());
    await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
    expect(controller.rememberedEmail).toBe('owner@example.com');
    expect(controller.account).toBeNull();
    expect(controller.session).toBeNull();
    relaunched.unmount();
    const discover = jest.fn(async () => ({ ok: true as const, data: { tenants: [] }, meta: {} }));
    const form = render(<ThemeProvider scheme="light"><AccountDiscoveryScreen
      rememberedEmail={controller.rememberedEmail ?? undefined} onDiscover={discover} onSelectTenant={jest.fn()}
    /></ThemeProvider>);
    expect(form.getByLabelText('Email or username').props.value).toBe('owner@example.com');
    expect(discover).not.toHaveBeenCalled();
    fireEvent.press(form.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(discover).toHaveBeenCalledWith('owner@example.com'));
  });

  it('shows branded progress during credential lookup and restores the password form after failure', async () => {
    let finishLookup!: (value: string | null) => void;
    let finishSignIn!: (value: { ok: boolean; messageKey: string }) => void;
    const getSavedPassword = jest.fn(() => new Promise<string | null>((resolve) => { finishLookup = resolve; }));
    const onSubmit = jest.fn(() => new Promise<{ ok: boolean; messageKey: string }>((resolve) => { finishSignIn = resolve; }));
    const view = render(<ThemeProvider scheme="light"><PasswordLoginScreen
      email="owner@example.com" tenantLabel="Workspace A" getSavedPassword={getSavedPassword}
      onSubmit={onSubmit} onSwitchAccount={jest.fn()}
    /></ThemeProvider>);
    expect(view.getByTestId('auth-progress')).toBeTruthy();
    expect(view.getByLabelText('Veyviz')).toBeTruthy();
    await waitFor(() => expect(getSavedPassword).toHaveBeenCalledTimes(1));
    await act(async () => { finishLookup(null); });
    expect(view.queryByTestId('auth-progress')).toBeNull();
    fireEvent.changeText(view.getByLabelText('Password'), 'fixture-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(view.getByTestId('auth-progress')).toBeTruthy();
    await act(async () => { finishSignIn({ ok: false, messageKey: 'signInFailure' }); });
    expect(view.queryByTestId('auth-progress')).toBeNull();
    expect(view.getByLabelText('Password. We could not sign you in. Please try again.').props.value).toBe('');
    expect(view.getByRole('button', { name: 'Sign in' })).toBeTruthy();
  });

  it('fills a masked password from Android and waits for the normal sign-in action', async () => {
    const email = 'owner@example.com';
    const getSavedPassword = jest.fn(async () => 'fixture-password');
    const submit = jest.fn(async () => ({ ok: true }));
    const view = render(<ThemeProvider scheme="light"><PasswordLoginScreen
      email={email} tenantLabel="Workspace A" getSavedPassword={getSavedPassword} onSubmit={submit} onSwitchAccount={jest.fn()}
    /></ThemeProvider>);
    await waitFor(() => expect(view.getByLabelText('Password').props.value).toBe('fixture-password'));
    expect(getSavedPassword).toHaveBeenCalledWith(email);
    expect(view.getByLabelText('Password').props.secureTextEntry).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    fireEvent.changeText(view.getByLabelText('Email or username'), 'other@example.com');
    expect(view.getByLabelText('Password').props.value).toBe('');
    fireEvent.changeText(view.getByLabelText('Email or username'), email);
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(submit).toHaveBeenCalledWith('fixture-password', email, true));
  });

  it('can retry an interrupted password lookup without overwriting a manual edit', async () => {
    let finishFirst!: (password: string) => void;
    let finishSecond!: (password: string) => void;
    const getSavedPassword = jest.fn()
      .mockReturnValueOnce(new Promise<string>(resolve => { finishFirst = resolve; }))
      .mockReturnValueOnce(new Promise<string>(resolve => { finishSecond = resolve; }));
    const form = (focused: boolean) => <ThemeProvider scheme="light"><PasswordLoginScreen
      email="owner@example.com" tenantLabel="Workspace A" getSavedPassword={focused ? getSavedPassword : undefined}
      onSubmit={jest.fn()} onSwitchAccount={jest.fn()}
    /></ThemeProvider>;
    const view = render(form(true));
    await waitFor(() => expect(getSavedPassword).toHaveBeenCalledTimes(1));
    view.rerender(form(false));
    await act(async () => { finishFirst('discarded-password'); });
    expect(view.getByLabelText('Password').props.value).toBe('');
    view.rerender(form(true));
    await waitFor(() => expect(getSavedPassword).toHaveBeenCalledTimes(2));
    fireEvent.changeText(view.getByLabelText('Password', { includeHiddenElements: true }), 'manually-typed');
    await act(async () => { finishSecond('saved-password'); });
    expect(view.getByLabelText('Password').props.value).toBe('manually-typed');
  });

  it('scopes password-manager entries to the selected workspace and keeps sign-in when saving is declined', async () => {
    const originalOS = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    const originalNative = NativeModules.VeyvizSecureSession;
    const offerPasswordSave = jest.fn(async () => false);
    const selectSavedPassword = jest.fn(async () => 'fixture-password');
    Object.defineProperty(Platform, 'OS', { ...originalOS, value: 'android' });
    NativeModules.VeyvizSecureSession = { offerPasswordSave, selectSavedPassword };
    try {
      const environment = await createEnvironment({ biometricEnabled: true });
      environment.api.signIn.mockResolvedValueOnce({ ok: true, data: replacement, meta: {} });
      let controller!: AuthController;
      const view = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
      await act(async () => {
        controller.usePassword();
        expect((await controller.signIn('fixture-password')).ok).toBe(true);
      });
      expect(offerPasswordSave).toHaveBeenCalledWith('["tenant-a","owner@example.com"]', 'fixture-password');
      expect(await controller.getSavedPassword?.('other@example.com')).toBeNull();
      expect(selectSavedPassword).not.toHaveBeenCalled();
      expect(await controller.getSavedPassword?.('owner@example.com')).toBe('fixture-password');
      expect(selectSavedPassword).toHaveBeenLastCalledWith('["tenant-a","owner@example.com"]');
      await act(async () => {
        await controller.selectAccount({ tenantId: 'tenant-b', tenantLabel: 'Second workspace', email: 'owner@example.com' });
      });
      await controller.getSavedPassword?.('owner@example.com');
      expect(selectSavedPassword).toHaveBeenLastCalledWith('["tenant-b","owner@example.com"]');
      view.unmount();
    } finally {
      Object.defineProperty(Platform, 'OS', originalOS);
      NativeModules.VeyvizSecureSession = originalNative;
    }
  });

  it('allows password sign-in when Android never replies to either password-provider call', async () => {
    const originalOS = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    const originalNative = NativeModules.VeyvizSecureSession;
    let finishLookup!: (password: string) => void;
    const selectSavedPassword = jest.fn(() => new Promise<string>(resolve => { finishLookup = resolve; }));
    const offerPasswordSave = jest.fn(() => new Promise(() => {}));
    Object.defineProperty(Platform, 'OS', { ...originalOS, value: 'android' });
    NativeModules.VeyvizSecureSession = { selectSavedPassword, offerPasswordSave };
    try {
      const environment = await createEnvironment({ biometricEnabled: true });
      environment.api.signIn.mockResolvedValueOnce({ ok: true, data: replacement, meta: {} });
      let controller!: AuthController;
      const view = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
      jest.useFakeTimers();
      act(() => { controller.usePassword(); });
      const lookup = controller.getSavedPassword?.('owner@example.com');
      expect(selectSavedPassword).toHaveBeenCalledTimes(1);
      await act(async () => { await jest.advanceTimersByTimeAsync(32_000); });
      expect(await lookup).toBeNull();

      let signIn!: ReturnType<AuthController['signIn']>;
      await act(async () => {
        signIn = controller.signIn('fixture-password');
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(offerPasswordSave).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishLookup('late-fixture-password');
        await jest.advanceTimersByTimeAsync(32_000);
      });
      expect((await signIn).ok).toBe(true);
      expect(controller.session?.sessionId).toBe(replacement.sessionId);
      view.unmount();
    } finally {
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', originalOS);
      NativeModules.VeyvizSecureSession = originalNative;
    }
  });

  it('commits a cold-unlock rotation before Tabs and restores that replacement after controller restart', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    const originalUpdate = environment.biometric.update.bind(environment.biometric);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const update = jest.spyOn(environment.biometric, 'update').mockImplementationOnce(async (session, isCurrent) => {
      await gate;
      await originalUpdate(session, isCurrent);
    });
    const read = jest.spyOn(environment.biometric, 'read');
    let controller!: AuthController;
    const first = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    let unlocking!: Promise<void>;
    await act(async () => { unlocking = controller.unlock(); });
    expect(update).toHaveBeenCalledWith(RENEWED_SESSION, expect.any(Function));
    expect(controller.destination?.route).toBe('Unlock');
    expect(controller.session).toBeNull();
    await act(async () => { release(); await unlocking; });
    expect(controller.destination?.route).toBe('Tabs');
    expect(read).toHaveBeenCalledTimes(1);
    expect(JSON.parse(environment.secureStore.values.get(BIOMETRIC_SESSION_KEY)!).refreshToken).toBe(RENEWED_SESSION.refreshToken);
    first.unmount();
    await environment.sessions.clearLocalState();
    environment.api.refreshSession.mockImplementationOnce(async (input) => {
      expect(input.refreshToken).toBe(RENEWED_SESSION.refreshToken);
      return { ok: true, data: RENEWED_SESSION, meta: {} };
    });
    const cold = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    await act(async () => { await controller.unlock(); });
    expect(controller.destination?.route).toBe('Tabs');
    expect(read).toHaveBeenCalledTimes(2);
    expect(environment.secureStore.values.has('veyviz.mobile.session.v1')).toBe(false);
    cold.unmount();
  });

  it('manual password fallback during a delayed encrypted update cannot publish biometric authority', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    const originalUpdate = environment.biometric.update.bind(environment.biometric);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const update = jest.spyOn(environment.biometric, 'update').mockImplementationOnce(async (session, isCurrent) => {
      await gate;
      await originalUpdate(session, isCurrent);
    });
    let controller!: AuthController;
    const view = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    let unlocking!: Promise<void>;
    await act(async () => { unlocking = controller.unlock(); });
    expect(update).toHaveBeenCalledTimes(1);
    await act(async () => { controller.usePassword(); release(); await unlocking; });
    expect(controller.unlockState.phase).toBe('password-fallback');
    expect(controller.destination?.route).not.toBe('Tabs');
    expect(controller.session).toBeNull();
    expect(JSON.parse(environment.secureStore.values.get(BIOMETRIC_SESSION_KEY)!).refreshToken).toBe(SESSION.refreshToken);
    view.unmount();
  });

  it('a failed cold-unlock encrypted commit gates Tabs and reports memory-only recovery', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    jest.spyOn(environment.biometric, 'update').mockRejectedValueOnce(new Error('encrypted commit refused'));
    let controller!: AuthController;
    const view = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    await act(async () => { await controller.unlock(); });
    expect(controller.destination?.route).not.toBe('Tabs');
    expect(controller.session).toEqual(RENEWED_SESSION);
    expect(controller.unlockState).toEqual({ phase: 'reauthenticate-required', reason: 'protection-lost' });
    expect(controller.biometricRecoveryMessage).toBeTruthy();
    expect(await environment.biometric.isEnabled()).toBe(false);
    expect(environment.secureStore.values.has(BIOMETRIC_SESSION_KEY)).toBe(false);
    expect(environment.secureStore.values.has('veyviz.mobile.session.v1')).toBe(false);
    view.unmount();
  });

  it('waits for the encrypted replacement commit before entering Tabs and saves only refresh context', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    environment.api.signIn.mockResolvedValueOnce({ ok: true, data: replacement, meta: {} });
    const originalUpdate = environment.biometric.update.bind(environment.biometric);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const update = jest.spyOn(environment.biometric, 'update').mockImplementationOnce(async (session, isCurrent) => {
      await gate;
      await originalUpdate(session, isCurrent);
    });
    let controller!: AuthController;
    const view = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    await act(async () => { controller.usePassword(); expect((await controller.signIn('password')).ok).toBe(true); });
    let completing!: ReturnType<AuthController['completePasswordFallback']>;
    await act(async () => { completing = controller.completePasswordFallback(); });
    expect(update).toHaveBeenCalledWith(replacement, expect.any(Function));
    expect(controller.destination?.route).not.toBe('Tabs');
    expect(JSON.parse(environment.secureStore.values.get(BIOMETRIC_SESSION_KEY)!).refreshToken).toBe(SESSION.refreshToken);
    await act(async () => { release(); expect(await completing).toBe('completed'); });
    expect(controller.destination?.route).toBe('Tabs');
    const sealed = JSON.parse(environment.secureStore.values.get(BIOMETRIC_SESSION_KEY)!);
    expect(sealed.refreshToken).toBe(replacement.refreshToken);
    expect(sealed.sessionId).toBe(replacement.sessionId);
    expect(sealed.accessToken).toBeUndefined();
    expect(environment.secureStore.values.has('veyviz.mobile.session.v1')).toBe(false);
    expect((await environment.biometric.read()).status).toBe('ok');
    view.unmount();
  });

  it('a cancelled replacement write cannot claim a current seal or enter Tabs', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    environment.api.signIn.mockResolvedValueOnce({ ok: true, data: replacement, meta: {} });
    const update = jest.spyOn(environment.biometric, 'update').mockRejectedValueOnce({ code: 'cancelled' });
    let controller!: AuthController;
    const view = render(<Probe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    await act(async () => { controller.usePassword(); expect((await controller.signIn('password')).ok).toBe(true); });
    await act(async () => { expect(await controller.completePasswordFallback()).toBe('enrollment-required'); });
    expect(update).toHaveBeenCalledWith(replacement, expect.any(Function));
    expect(controller.destination?.route).not.toBe('Tabs');
    expect(controller.session).toEqual(replacement);
    expect(controller.biometricRecoveryMessage).toBeTruthy();
    expect(await environment.biometric.isEnabled()).toBe(false);
    expect(environment.secureStore.values.has(BIOMETRIC_SESSION_KEY)).toBe(false);
    expect(environment.secureStore.values.has('veyviz.mobile.session.v1')).toBe(false);
    view.unmount();
  });
});
