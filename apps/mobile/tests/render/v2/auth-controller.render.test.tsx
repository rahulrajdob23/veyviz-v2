import { act, fireEvent, fireEventAsync, render, renderAsync, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert, AppState, BackHandler, Linking, NativeModules, Platform, Text } from 'react-native';
import { BaseNavigationContainer, createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import * as authControllerModule from '../../../src/redesign-v2/auth/useAuthController';
import type { AuthStackParamList } from '../../../src/redesign-v2/navigation/routes';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import { AuthNavigator } from '../../../src/redesign-v2/auth/AuthNavigator';
import { FingerprintUnlockScreen } from '../../../src/redesign-v2/auth/screens/FingerprintUnlockScreen';
import * as LocalAuthentication from 'expo-local-authentication';

import { ACCOUNT_CONTEXT_KEY } from '../../../src/redesign-v2/auth/authAccount';
import { captureLocaleSession } from '../../../src/redesign-v2/i18n/localeSession';
import { resolveMobileApiBaseUrl } from '../../../src/services/mobileServerEndpoints';
import {
  BIOMETRIC_ENABLED_KEY,
  BIOMETRIC_SESSION_KEY,
} from '../../../src/redesign-v2/auth/biometricStore';
import {
  useAuthController,
  type AuthController,
  type AuthControllerDependencies,
} from '../../../src/redesign-v2/auth/useAuthController';
import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import {
  ACCESS,
  EXPIRED_SESSION,
  GRACE_PERIOD_MS,
  HOME_HEADER_NAME,
  NOW,
  RENEWED_SESSION,
  SESSION,
  createEnvironment,
} from './authControllerHarness';

const REFUSED = {
  ok: false as const,
  error: { code: 'HTTP_401', message: 'expired', retryable: false, status: 401 },
  meta: {},
};

jest.mock('expo-local-authentication', () => ({
  __esModule: true,
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

const mockHasHardware = jest.mocked(LocalAuthentication.hasHardwareAsync);
const mockIsEnrolled = jest.mocked(LocalAuthentication.isEnrolledAsync);
const mockAuthenticate = jest.mocked(LocalAuthentication.authenticateAsync);

function ControllerProbe({
  dependencies,
  onController,
}: {
  dependencies: AuthControllerDependencies;
  onController: (controller: AuthController) => void;
}) {
  const controller = useAuthController(dependencies);
  onController(controller);
  return <Text>{controller.destination?.route ?? 'Splash'}</Text>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHasHardware.mockResolvedValue(true);
  mockIsEnrolled.mockResolvedValue(true);
});

describe('v2 auth controller bootstrap and unlock', () => {
  it('restores one active fingerprint-off session after the Arabic React restart through normal account validation', async () => {
    const originalPlatform = Platform.OS;
    const originalState = AppState.currentState;
    const originalBridge = NativeModules.VeyvizLocale;
    const first = await createEnvironment({ storedSession: true });
    const restarted = await createEnvironment();
    let controller!: AuthController;
    const onController = (next: AuthController) => { controller = next; };
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    AppState.currentState = 'active';
    try {
      const before = render(<ControllerProbe dependencies={first.dependencies} onController={onController} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
      const inMemoryHandoff = await captureLocaleSession();
      expect(inMemoryHandoff).not.toBeNull();
      before.unmount();

      const consume = jest.fn().mockResolvedValueOnce(inMemoryHandoff).mockResolvedValue(null);
      NativeModules.VeyvizLocale = { consumeApplicationLocaleSession: consume };
      const after = render(<ControllerProbe dependencies={restarted.dependencies} onController={onController} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
      expect(controller.session).toEqual(SESSION);
      expect(restarted.api.me).toHaveBeenCalledWith(SESSION);
      expect(restarted.api.signIn).not.toHaveBeenCalled();
      expect(restarted.secureStore.values.has('veyviz.mobile.session.v1')).toBe(false);
      expect(consume).toHaveBeenCalledTimes(1);
      await act(async () => { await controller.signOut(); });
      expect(await captureLocaleSession()).toBeNull();
      after.unmount();

      const later = await createEnvironment();
      const cold = render(<ControllerProbe dependencies={later.dependencies} onController={onController} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
      expect(later.api.me).not.toHaveBeenCalled();
      cold.unmount();
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
      AppState.currentState = originalState;
      NativeModules.VeyvizLocale = originalBridge;
    }
  });

  it.each(['wrong-account', 'wrong-tenant', 'wrong-server', 'expired', 'protected', 'server-revoked'] as const)(
    'refuses a %s locale handoff on a fresh runtime', async (reason) => {
      const originalPlatform = Platform.OS;
      const originalBridge = NativeModules.VeyvizLocale;
      const environment = await createEnvironment({ biometricEnabled: reason === 'protected' });
      if (reason === 'server-revoked') environment.api.me.mockResolvedValue(REFUSED);
      const raw = JSON.stringify({
        server: reason === 'wrong-server' ? 'https://other.example.invalid' : resolveMobileApiBaseUrl(),
        email: reason === 'wrong-account' ? 'other@example.invalid' : environment.account?.email,
        session: reason === 'expired' ? EXPIRED_SESSION : reason === 'wrong-tenant' ? { ...SESSION, tenantId: 'tenant-other' } : SESSION,
      });
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      NativeModules.VeyvizLocale = { consumeApplicationLocaleSession: jest.fn().mockResolvedValue(raw) };
      let controller!: AuthController;
      const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
      try {
        await waitFor(() => expect(controller.destination?.route).toBe(reason === 'protected' ? 'Unlock' : 'Discovery'));
        expect(environment.api.me).toHaveBeenCalledTimes(reason === 'server-revoked' ? 1 : 0);
        expect(controller.session).toBeNull();
      } finally {
        view.unmount();
        Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
        NativeModules.VeyvizLocale = originalBridge;
      }
    },
  );

  it('one owned unlock cancels before fallback and ignores a late protected read', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    let finish!: (value: Awaited<ReturnType<typeof environment.biometric.read>>) => void;
    const read = jest.spyOn(environment.biometric, 'read').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const cancel = jest.spyOn(environment.biometric, 'cancel');
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    let first!: Promise<void>;
    await act(async () => { first = controller.unlock(); void controller.unlock(); });
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { controller.usePassword(); });
    expect(cancel).toHaveBeenCalled();
    await act(async () => { finish({ status: 'ok', session: SESSION }); await first; });
    expect(environment.api.refreshSession).not.toHaveBeenCalled();
    expect(controller.session).toBeNull();
    expect(controller.unlockState.phase).toBe('password-fallback');
    view.unmount();
  });

  it('enrolled sign-out revokes held authority without an ordinary persisted copy', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    await act(async () => { await controller.unlock(); });
    expect(controller.session).toEqual(RENEWED_SESSION);
    expect(environment.secureStore.values.has('veyviz.mobile.session.v1')).toBe(false);
    await act(async () => { await controller.signOut(); });
    expect(environment.api.logout).toHaveBeenCalledWith(RENEWED_SESSION);
    expect(controller.session).toBeNull();
    view.unmount();
  });

  it('an overlapping password submit does not start a second backend login', async () => {
    const environment = await createEnvironment();
    let finish!: (value: Awaited<ReturnType<typeof environment.api.signIn>>) => void;
    environment.api.signIn.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
    let first!: ReturnType<AuthController['signIn']>;
    await act(async () => { first = controller.signIn('password'); });
    await act(async () => { expect((await controller.signIn('password')).ok).toBe(false); });
    expect(environment.api.signIn).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ ok: true, data: SESSION, meta: {} }); await first; });
    view.unmount();
  });

  it('a renewal write already in progress cannot overwrite a later password replacement through the real authority queue', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const replacement = { ...SESSION, accessToken: 'password-replacement-access', refreshToken: 'password-replacement-refresh' };
    const originalWrite = environment.secureStore.module.deleteItemAsync.getMockImplementation()!;
    let releaseWrite!: () => void;
    const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
    let renewalWriting = false;
    environment.secureStore.module.deleteItemAsync.mockImplementation(async (key) => {
      if (key === 'veyviz.mobile.session.v1' && environment.api.refreshSession.mock.calls.length > 0 && !renewalWriting) {
        renewalWriting = true;
        await writeGate;
      }
      await originalWrite(key);
    });
    const saves = jest.spyOn(environment.sessions, 'saveSession');
    environment.api.signIn.mockResolvedValueOnce({ ok: true, data: replacement, meta: {} });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
    let renewal!: ReturnType<AuthController['refreshSession']>;
    await act(async () => { renewal = controller.refreshSession(); });
    await waitFor(() => expect(renewalWriting).toBe(true));
    let password!: ReturnType<AuthController['signIn']>;
    await act(async () => { password = controller.signIn('replacement-password'); });
    await waitFor(() => expect(saves).toHaveBeenCalledTimes(2));
    await act(async () => { releaseWrite(); await Promise.all([renewal, password]); });
    expect(await renewal).toBe(false);
    expect(await password).toEqual({ ok: true });
    expect(controller.session).toEqual(replacement);
    expect(await environment.sessions.loadSession()).toEqual(replacement);
    view.unmount();
  });

  it('a completed renewal delivered after a same-session-id password replacement cannot publish its older token', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const replacement = { ...SESSION, accessToken: 'password-replacement-access', refreshToken: 'password-replacement-refresh' };
    const realRefresh = environment.sessions.refreshStoredSession.bind(environment.sessions);
    let releaseResult!: () => void;
    const resultGate = new Promise<void>((resolve) => { releaseResult = resolve; });
    let refreshCompleted = false;
    jest.spyOn(environment.sessions, 'refreshStoredSession').mockImplementationOnce(async () => {
      const result = await realRefresh();
      refreshCompleted = true;
      await resultGate;
      return result;
    });
    environment.api.signIn.mockResolvedValueOnce({ ok: true, data: replacement, meta: {} });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
    let pending!: ReturnType<AuthController['refreshSession']>;
    await act(async () => { pending = controller.refreshSession(); });
    await waitFor(() => expect(refreshCompleted).toBe(true));
    expect(await environment.sessions.loadSession()).toEqual(RENEWED_SESSION);
    await act(async () => { expect(await controller.signIn('replacement-password')).toEqual({ ok: true }); });
    await act(async () => { releaseResult(); await pending; });
    expect(await pending).toBe(false);
    expect(controller.session).toEqual(replacement);
    expect(await environment.sessions.loadSession()).toEqual(replacement);
    view.unmount();
  });

  it.each(['sign-out', 'newer-sign-in'] as const)(
    'a session write already in progress preserves the later %s authority mutation',
    async (change) => {
      const environment = await createEnvironment({ storedSession: false });
      const newer = { ...SESSION, sessionId: 'session-b', accessToken: 'newer-access', refreshToken: 'newer-refresh' };
      const originalWrite = environment.secureStore.module.deleteItemAsync.getMockImplementation()!;
      let releaseWrite!: () => void;
      const writeGate = new Promise<void>((resolve) => { releaseWrite = resolve; });
      let firstSessionWrite = true;
      environment.secureStore.module.deleteItemAsync.mockImplementation(async (key) => {
        if (key === 'veyviz.mobile.session.v1' && environment.api.signIn.mock.calls.length > 0 && firstSessionWrite) {
          firstSessionWrite = false;
          await writeGate;
        }
        await originalWrite(key);
      });
      const saves = jest.spyOn(environment.sessions, 'saveSession');
      environment.api.signIn.mockResolvedValueOnce({ ok: true, data: SESSION, meta: {} });
      environment.api.signIn.mockResolvedValueOnce({ ok: true, data: newer, meta: {} });
      let controller!: AuthController;
      const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
      let oldRequest!: ReturnType<AuthController['signIn']>;
      await act(async () => { oldRequest = controller.signIn('older-password'); });
      await waitFor(() => expect(firstSessionWrite).toBe(false));
      let laterRequest!: Promise<unknown>;
      await act(async () => {
        if (change === 'newer-sign-in') controller.usePassword();
        laterRequest = change === 'sign-out' ? controller.signOut() : controller.signIn('current-password');
      });
      if (change === 'newer-sign-in') await waitFor(() => expect(saves).toHaveBeenCalledTimes(2));
      await act(async () => { releaseWrite(); await Promise.all([oldRequest, laterRequest]); });
      expect(await oldRequest).toMatchObject({ ok: false });
      expect(controller.session).toEqual(change === 'sign-out' ? null : newer);
      expect(await environment.sessions.loadSession()).toEqual(change === 'sign-out' ? null : newer);
      view.unmount();
    },
  );

  it('a newer sign-in queued behind failed-login cleanup retains its live and stored authority', async () => {
    const environment = await createEnvironment({ storedSession: false });
    const newer = { ...SESSION, sessionId: 'session-b', accessToken: 'newer-access', refreshToken: 'newer-refresh' };
    const originalDelete = environment.secureStore.module.deleteItemAsync.getMockImplementation()!;
    let releaseClear!: () => void;
    const clearGate = new Promise<void>((resolve) => { releaseClear = resolve; });
    let clearing = false;
    environment.secureStore.module.deleteItemAsync.mockImplementation(async (key) => {
      if (key === 'veyviz.mobile.session.v1' && environment.api.signIn.mock.calls.length > 0 && !clearing) {
        clearing = true;
        await clearGate;
      }
      await originalDelete(key);
    });
    const saves = jest.spyOn(environment.sessions, 'saveSession');
    environment.api.signIn.mockRejectedValueOnce(new Error('Network failure'));
    environment.api.signIn.mockResolvedValueOnce({ ok: true, data: newer, meta: {} });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
    let failedRequest!: ReturnType<AuthController['signIn']>;
    await act(async () => { failedRequest = controller.signIn('older-password'); });
    await waitFor(() => expect(clearing).toBe(true));
    let currentRequest!: ReturnType<AuthController['signIn']>;
    await act(async () => { controller.usePassword(); currentRequest = controller.signIn('current-password'); });
    await waitFor(() => expect(saves).toHaveBeenCalledTimes(1));
    await act(async () => { releaseClear(); await Promise.all([failedRequest, currentRequest]); });
    expect(await failedRequest).toMatchObject({ ok: false });
    expect(await currentRequest).toEqual({ ok: true });
    expect(controller.session).toEqual(newer);
    expect(await environment.sessions.loadSession()).toEqual(newer);
    view.unmount();
  });

  it.each(['sign-out', 'workspace-change'] as const)(
    'a password response arriving after %s cannot restore the previous authority',
    async (change) => {
      const environment = await createEnvironment({ storedSession: false });
      type SignInResult = Awaited<ReturnType<typeof environment.api.signIn>>;
      let finish!: (value: SignInResult) => void;
      environment.api.signIn.mockImplementationOnce(
        () => new Promise<SignInResult>((resolve) => { finish = resolve; }),
      );
      let controller!: AuthController;
      const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
      await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
      let pending!: ReturnType<AuthController['signIn']>;
      await act(async () => { pending = controller.signIn('transient-password'); });
      await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
      await act(async () => {
        if (change === 'sign-out') await controller.signOut();
        else await controller.switchWorkspace({ tenantId: 'tenant-b', displayLabel: 'Second business' });
      });
      await act(async () => {
        finish({ ok: true, data: SESSION, meta: {} });
        await pending;
      });
      expect(await pending).toMatchObject({ ok: false });
      expect(controller.session).toBeNull();
      expect(await environment.sessions.loadSession()).toBeNull();
      expect(controller.account?.tenantId ?? null).toBe(change === 'sign-out' ? null : 'tenant-b');
      expect(controller.destination?.route).toBe(change === 'sign-out' ? 'Discovery' : 'Unlock');
      view.unmount();
    },
  );

  it('an older password failure cannot clear a newer successful sign-in', async () => {
    const environment = await createEnvironment({ storedSession: false });
    let rejectOld!: (reason: Error) => void;
    environment.api.signIn.mockImplementationOnce(
      () => new Promise((_, reject) => { rejectOld = reject; }),
    );
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
    let oldRequest!: ReturnType<AuthController['signIn']>;
    await act(async () => { oldRequest = controller.signIn('older-password'); });
    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    await act(async () => { controller.usePassword(); expect(await controller.signIn('current-password')).toEqual({ ok: true }); });
    await act(async () => { rejectOld(new Error('Superseded network failure')); await oldRequest; });
    expect(controller.session).toEqual(SESSION);
    expect(await environment.sessions.loadSession()).toEqual(SESSION);
    view.unmount();
  });

  it('a late launch discovery cannot restore workspace metadata after sign-out', async () => {
    const environment = await createEnvironment({ storedSession: true });
    type Discovery = Awaited<ReturnType<typeof environment.api.discoverTenants>>;
    let finish!: (value: Discovery) => void;
    environment.api.discoverTenants.mockImplementationOnce(
      () => new Promise<Discovery>((resolve) => { finish = resolve; }),
    );
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
    await waitFor(() => expect(environment.api.discoverTenants).toHaveBeenCalledTimes(1));
    await act(async () => { await controller.signOut(); });
    await act(async () => {
      finish({ ok: true, data: { tenants: [{ tenantId: 'old-tenant', displayLabel: 'Old business' }] }, meta: {} });
    });
    expect(controller.workspaces).toEqual([]);
    expect(controller.account).toBeNull();
    expect(controller.destination?.route).toBe('Discovery');
    view.unmount();
  });

  it('reversed discovery completions keep only the latest email workspace metadata', async () => {
    const environment = await createEnvironment({ storedSession: false, selectedAccount: false });
    type Discovery = Awaited<ReturnType<typeof environment.api.discoverTenants>>;
    let finishOld!: (value: Discovery) => void;
    let finishNew!: (value: Discovery) => void;
    environment.api.discoverTenants
      .mockImplementationOnce(() => new Promise<Discovery>((resolve) => { finishOld = resolve; }))
      .mockImplementationOnce(() => new Promise<Discovery>((resolve) => { finishNew = resolve; }));
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
    let oldRequest!: ReturnType<AuthController['discover']>;
    let newRequest!: ReturnType<AuthController['discover']>;
    await act(async () => {
      oldRequest = controller.discover('old@example.com');
      newRequest = controller.discover('new@example.com');
    });
    const latest = { ok: true as const, data: { tenants: [{ tenantId: 'new-tenant', displayLabel: 'New business' }] }, meta: {} };
    await act(async () => { finishNew(latest); await newRequest; });
    expect(await newRequest).toEqual(latest);
    await act(async () => {
      finishOld({ ok: true, data: { tenants: [{ tenantId: 'old-tenant', displayLabel: 'Old business' }] }, meta: {} });
      await oldRequest;
    });
    expect(await oldRequest).toMatchObject({ ok: false, error: { code: 'MOBILE_CONTEXT_CHANGED', message: 'Account discovery was superseded.' } });
    expect(controller.workspaces).toEqual(latest.data.tenants);
    expect(environment.api.discoverTenants.mock.calls).toEqual([
      [{ email: 'old@example.com' }], [{ email: 'new@example.com' }],
    ]);
    view.unmount();
  });

  it('a superseded discovery exception cannot replace the current result or expose the old error', async () => {
    const environment = await createEnvironment({ storedSession: false, selectedAccount: false });
    let rejectOld!: (reason: Error) => void;
    environment.api.discoverTenants.mockImplementationOnce(
      () => new Promise((_, reject) => { rejectOld = reject; }),
    );
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
    let oldRequest!: ReturnType<AuthController['discover']>;
    await act(async () => {
      oldRequest = controller.discover('old@example.com');
      await controller.discover('owner@example.com');
    });
    await act(async () => {
      rejectOld(new Error('Old account private error'));
      await oldRequest;
    });
    expect(await oldRequest).toMatchObject({ ok: false, error: { code: 'MOBILE_CONTEXT_CHANGED', message: 'Account discovery was superseded.' } });
    expect(controller.workspaces).toEqual([{ tenantId: 'tenant-a', displayLabel: 'KGF Studio' }]);
    view.unmount();
  });

  it('a completed fingerprint waits for refresh availability and retries without another sensor or password', async () => {
    const environment = await createEnvironment({
      storedSession: true, biometricEnabled: true, backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.api.refreshSession.mockResolvedValueOnce({
      ok: false,
      error: { code: 'mobile_api_unavailable', message: 'Unavailable.', retryable: false, status: 404 },
      meta: {},
    });
    const reads = () => environment.secureStore.module.getItemAsync.mock.calls.filter(
      ([key, options]) => key === BIOMETRIC_SESSION_KEY && options?.requireAuthentication,
    ).length;
    // This auth journey has no initial OS deep link; initialize that native seam explicitly.
    const initialURL = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(null);
    const readOutcomes: string[] = [];
    const realBiometricRead = environment.biometric.read.bind(environment.biometric);
    const biometricReadSpy = jest.spyOn(environment.biometric, 'read').mockImplementation(async () => {
      const result = await realBiometricRead();
      readOutcomes.push(result.status === 'retry' ? `${result.status}:${result.reason}` : result.status);
      return result;
    });
    const biometricCancelSpy = jest.spyOn(environment.biometric, 'cancel');
    const phaseTransitions: string[] = [];
    const realUseAuthController = authControllerModule.useAuthController;
    let observed: AuthController | undefined;
    const controllerSpy = jest.spyOn(authControllerModule, 'useAuthController').mockImplementation((dependencies) => {
      const controller = realUseAuthController(dependencies);
      observed = controller;
      const phase = `${controller.destination?.route ?? 'Splash'}:${controller.unlockState.phase}`;
      if (phaseTransitions[phaseTransitions.length - 1] !== phase) phaseTransitions.push(phase);
      return controller;
    });
    const view = await renderAsync(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    try {
      try {
        await waitFor(() => {
          expect(view.UNSAFE_queryAllByType(BaseNavigationContainer).length).toBeGreaterThan(0);
          expect(view.UNSAFE_queryAllByType(AuthNavigator).length).toBe(1);
          expect(view.UNSAFE_queryAllByType(FingerprintUnlockScreen).length).toBe(1);
          expect(observed).toMatchObject({ destination: { route: 'Unlock' }, unlockState: { phase: 'session-unavailable' } });
        });
      } catch (error) {
        const diagnostic = {
          destination: observed?.destination?.route,
          phase: observed?.unlockState.phase,
          protectedSensorReads: reads(),
          biometricReadCalls: biometricReadSpy.mock.calls.length,
          biometricReadOutcomes: readOutcomes,
          biometricCancelCalls: biometricCancelSpy.mock.calls.length,
          refreshCalls: environment.api.refreshSession.mock.calls.length,
          passwordSignInCalls: environment.api.signIn.mock.calls.length,
          baseContainerMounted: view.UNSAFE_queryAllByType(BaseNavigationContainer).length,
          authNavigatorMounted: view.UNSAFE_queryAllByType(AuthNavigator).length,
          fingerprintScreenMounted: view.UNSAFE_queryAllByType(FingerprintUnlockScreen).length,
          fingerprintScreenPhase: view.UNSAFE_queryAllByType(FingerprintUnlockScreen)[0]?.props.state.phase,
          initialURLCalls: initialURL.mock.calls.length,
          phaseTransitions,
        };
        throw new Error(`${String(error)}\nAUTH_RECOVERY_DIAGNOSTIC ${JSON.stringify(diagnostic)}`);
      }
      expect(environment.api.refreshSession).toHaveBeenCalledTimes(1);
      expect(await view.findByText('Your fingerprint worked. Check your connection and try again to resume Veyviz.')).toBeTruthy();
      expect(view.queryByLabelText('Password')).toBeNull();
      const completedGestures = reads();
      expect(completedGestures).toBe(1);
      await fireEventAsync.press(view.getByRole('button', { name: 'Try again' }));
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      expect(reads()).toBe(completedGestures);
      expect(environment.api.signIn).not.toHaveBeenCalled();
      expect(environment.api.refreshSession).toHaveBeenCalledTimes(2);
    } finally {
      await view.unmountAsync();
      controllerSpy.mockRestore();
      biometricReadSpy.mockRestore();
      biometricCancelSpy.mockRestore();
      initialURL.mockRestore();
    }
  });

  it('a fingerprint unlock with a valid refresh reaches an unavailable account shell without asking for a password', async () => {
    const environment = await createEnvironment({
      storedSession: true, biometricEnabled: true, backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.api.me.mockResolvedValue({
      ok: false,
      error: { code: 'mobile_api_unavailable', message: 'Unavailable.', retryable: false, status: 404 },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByText('Unable to load your account')).toBeTruthy();
    expect(view.queryByLabelText('Password')).toBeNull();
    expect(environment.api.signIn).not.toHaveBeenCalled();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    expect(environment.api.refreshSession).toHaveBeenCalledTimes(1);
  });

  it('a valid stored identity at cold start keeps the unavailable account shell gated without asking for password', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me.mockResolvedValue({
      ok: false,
      error: { code: 'mobile_api_unavailable', message: 'Unavailable.', retryable: false, status: 404 },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByText('Unable to load your account')).toBeTruthy();
    expect(view.queryByLabelText('Password')).toBeNull();
    expect(environment.api.signIn).not.toHaveBeenCalled();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('a cold start with no stored session lands on account discovery', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('a failed biometric capability probe fails closed to discovery', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    mockHasHardware.mockRejectedValueOnce(new Error('capability unavailable'));
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('a stored session without account context is cleared before discovery', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      selectedAccount: false,
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('Welcome back')).toBeTruthy();
    await waitFor(async () => expect(await environment.sessions.loadSession()).toBeNull());
  });

  it('a stored session within the grace period goes straight into the app', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Touch to unlock' })).toBeNull();
  });

  // The defect this guards: /me carries a human name but the app rendered the
  // sign-in email address to the user instead. More > Account is where that
  // label is shown whole, so it is the honest place to read it back.
  async function accountBlock(displayName: string | undefined) {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    environment.api.me.mockResolvedValue({
      ok: true as const,
      data: { ...ACCESS, displayName },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    fireEvent.press(await view.findByText('More'));
    // MoreHubScreen has no literal "Account" heading - Sign out is the stable,
    // always-present element that proves the hub actually mounted.
    expect(await view.findByLabelText('Sign out')).toBeTruthy();
    return view;
  }

  it('shows the signed-in owner by name instead of their email address', async () => {
    const view = await accountBlock('Rajan Mehta');

    expect(view.getByText('Rajan Mehta')).toBeTruthy();
    expect(view.queryByText('owner@example.com')).toBeNull();
  });

  it('falls back to the business name, never the raw email, when the server sends no display name', async () => {
    // MoreHubScreen.tsx's own guard: accountLabel resolves to the login email
    // when the server sends no displayName, but the card refuses to show an
    // email as a person's name - the business name (this account's
    // "KGF Studio") takes the primary line instead, and the email never
    // reaches the screen at all.
    const view = await accountBlock(undefined);

    expect(view.getByText('KGF Studio')).toBeTruthy();
    expect(view.queryByText('owner@example.com')).toBeNull();
  });

  it('a stored session past the grace period reaches Unlock', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // Past the grace period the app may not walk in on the strength of a stored session: it
    // has to pass the biometric gate. The gate is the protected read - the key requires a
    // per-use gesture - and the screen now opens that dialog on arrival rather than waiting
    // to be pressed, so this reaches the app through the gate without a tap.
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    await waitFor(() =>
      expect(environment.secureStore.module.getItemAsync).toHaveBeenCalledWith(
        BIOMETRIC_SESSION_KEY,
        expect.objectContaining({ requireAuthentication: true }),
      ),
    );
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    // One gesture, not two. The call that used to precede the protected read - and cost the
    // owner a second sensor dialog for the same unlock - must never come back.
    expect(mockAuthenticate).not.toHaveBeenCalled();
  });

  it('password fallback signs in only with the tenant selected during discovery', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // The owner dismisses the sensor dialog. That dialog belongs to the protected read now,
    // so this is where a cancellation enters the controller.
    environment.secureStore.failNextProtectedRead.message =
      'Could not Authenticate the user: User canceled the authentication';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.changeText(await view.findByLabelText('Password'), 'transient-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    expect(environment.api.signIn).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-a',
        email: 'owner@example.com',
        password: 'transient-password',
      }),
    );
  });

  it('a native prompt failure reaches password fallback instead of freezing', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // A failure the sensor cannot explain. The owner must still get in by password, and must
    // NOT be silently un-enrolled on the way - an unrecognised error is not evidence that
    // their fingerprints changed.
    environment.secureStore.failNextProtectedRead.message = 'native prompt unavailable';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByLabelText('Password')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    expect(
      view.queryByText('Your device fingerprints changed. Sign in with your password to continue.'),
    ).toBeNull();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));
  });

  it('the controller refuses an empty tenant before any sign-in call', async () => {
    const environment = await createEnvironment({ selectedAccount: false });
    let controller: AuthController | undefined;
    const view = render(
      <ControllerProbe
        dependencies={environment.dependencies}
        onController={(value) => {
          controller = value;
        }}
      />,
    );
    await view.findByText('Discovery');

    let selected;
    await act(async () => {
      selected = await controller?.selectAccount({
        tenantId: '',
        tenantLabel: 'Ghost workspace',
        email: 'owner@example.com',
      });
    });
    expect(selected).toBeNull();

    await act(async () => {
      expect(await controller?.signIn('transient-password')).toEqual({
        ok: false,
        messageKey: 'selectWorkspace', message: 'Select a workspace before signing in.',
      });
    });
    expect(environment.api.signIn).not.toHaveBeenCalled();
  });

  it('sign-in surfaces distinct messages for wrong password, forbidden account, and a malformed request', async () => {
    const environment = await createEnvironment({ selectedAccount: true });
    let controller: AuthController | undefined;
    const view = render(
      <ControllerProbe
        dependencies={environment.dependencies}
        onController={(value) => {
          controller = value;
        }}
      />,
    );
    await view.findByText('Splash');

    environment.api.signIn.mockResolvedValueOnce({
      ok: false,
      error: { code: 'HTTP_401', message: 'invalid credentials', retryable: false, status: 401 },
      meta: {},
    });
    let wrongPassword;
    await act(async () => {
      wrongPassword = await controller?.signIn('bad-password');
    });
    expect(wrongPassword).toEqual({ ok: false, messageKey: 'wrongPassword', message: 'That password did not match.' });

    environment.api.signIn.mockResolvedValueOnce({
      ok: false,
      error: { code: 'HTTP_403', message: 'not allowed', retryable: false, status: 403 },
      meta: {},
    });
    let notAllowed;
    await act(async () => {
      notAllowed = await controller?.signIn('some-password');
    });
    expect(notAllowed).toEqual({
      ok: false,
      messageKey: 'notAllowed', message: 'Your account is not allowed to sign in here.',
    });

    environment.api.signIn.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'HTTP_400',
        message: 'One or more validations failed.',
        retryable: false,
        status: 400,
      },
      meta: {},
    });
    let malformed;
    await act(async () => {
      malformed = await controller?.signIn('some-password');
    });
    expect(malformed).toEqual({
      ok: false,
      messageKey: 'invalidRequest', message:
        'The app sent a sign-in request the server could not read. Please update the app and try again.',
    });

    // The three messages must all read differently from one another - a 400
    // must never look like a 401, and neither may collapse onto the generic
    // network-failure string.
    const messages = [wrongPassword, notAllowed, malformed].map((result) => result?.message);
    expect(new Set(messages).size).toBe(3);
  });

  it('enrollment change clears local authority and forces reauthentication', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // The wording expo-secure-store itself produces (SecureStoreExceptions.kt). The
    // KeyPermanentlyInvalidatedException this used to fake never crosses the bridge on the
    // read path - the module catches it and returns null, which the storage-failure test
    // below covers instead.
    environment.secureStore.failNextProtectedRead.message = `Could not decrypt the value for key 'veyviz.mobile.v2.biometric-session' under keychain 'veyviz.mobile.v2.biometric'. Caused by: unknown`;
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    // The unlock screen starts the protected read on mount. With the protected
    // session missing, the real path moves directly to reauthentication; the
    // resting unlock button is only a transient render and is not user input.
    expect(
      await view.findByText(
        'Your device fingerprints changed. Sign in with your password to continue.',
      ),
    ).toBeTruthy();
    await waitFor(async () => {
      expect(await environment.sessions.loadSession()).toBeNull();
      expect(await environment.biometric.isEnabled()).toBe(false);
    });
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('a missing legacy protected entry reports storage failure and reaches clean re-enrollment', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.secureStore.values.set(BIOMETRIC_ENABLED_KEY, 'true');
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(
      await view.findByText(
        'Fingerprint unlock needs to be set up again on this phone. Sign in with your password to restore secure unlock.',
      ),
    ).toBeTruthy();
    expect(
      view.queryByText('Your device fingerprints changed. Sign in with your password to continue.'),
    ).toBeNull();
    await waitFor(async () => {
      expect(await environment.sessions.loadSession()).toBeNull();
      expect(await environment.biometric.isEnabled()).toBe(false);
    });

    fireEvent.changeText(view.getByLabelText('Password'), 'transient-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByText('Use fingerprint next time?')).toBeTruthy();
    expect(view.getByText('Fingerprint unlock needs to be set up again on this phone. Turn it on below to restore secure unlock.')).toBeTruthy();
  });

  // The session used to be left to die where it stood: nothing ever renewed it, so about a
  // quarter of an hour after signing in every screen started failing at once and the only way
  // back was to sign in again. These cover what happens instead.
  it('renews the session behind the scenes when the server stops accepting it', async () => {
    const environment = await createEnvironment({ storedSession: true });
    // The gateway refuses the token the app is holding. What ran out is the token, not the
    // permission - the account is perfectly fine.
    environment.api.getCameras.mockResolvedValueOnce(REFUSED);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    // Home, not a password box: the owner never finds out any of this happened.
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByText('Welcome back')).toBeNull();
  });

  it('keeps the current screen mounted while the renewal timer revalidates the account', async () => {
    jest.useFakeTimers();
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    try {
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      fireEvent.press(view.getByText('Alerts'));
      expect(await view.findByRole('header', { name: 'Alerts' })).toBeTruthy();

      const meCallsBeforeRenewal = environment.api.me.mock.calls.length;
      let finishRevalidation: (() => void) | undefined;
      const pendingRevalidation = new Promise<Awaited<ReturnType<typeof environment.api.me>>>(
        (resolve) => {
          finishRevalidation = () => resolve({ ok: true as const, data: ACCESS, meta: {} });
        },
      );
      environment.api.me.mockImplementationOnce(() => pendingRevalidation);

      // SESSION expires at 13:00 and the controller renews one minute early.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(59 * 60_000);
      });
      await waitFor(() => expect(environment.api.refreshSession).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect(environment.api.me).toHaveBeenCalledTimes(meCallsBeforeRenewal + 1),
      );

      // Revalidation is deliberately still pending. Replacing the ready payload with
      // loading here unmounts the navigator, so this assertion catches the original defect.
      expect(view.getByRole('header', { name: 'Alerts' })).toBeTruthy();

      await act(async () => {
        finishRevalidation?.();
        await pendingRevalidation;
      });
      await waitFor(() => expect(view.getByRole('header', { name: 'Alerts' })).toBeTruthy());
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('tries the renewal again after one is lost, instead of letting the login die', async () => {
    jest.useFakeTimers();
    const environment = await createEnvironment({ storedSession: true });
    // A lift, a tunnel, one dropped packet. Nothing is wrong with the login; the request
    // simply never got there. Then the connection comes back.
    environment.api.refreshSession
      .mockResolvedValueOnce({
        ok: false as const,
        error: {
          code: 'NETWORK_UNAVAILABLE',
          message: 'Network request failed.',
          retryable: true,
        },
        meta: {},
      })
      .mockResolvedValue({ ok: true as const, data: RENEWED_SESSION, meta: {} });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    try {
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      // SESSION expires at 13:00 and the controller renews one minute early.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(59 * 60_000);
      });
      await waitFor(() => expect(environment.api.refreshSession).toHaveBeenCalledTimes(1));

      // This is the whole defect: before, that was the last attempt the app ever made.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(5_000);
      });
      await waitFor(() => expect(environment.api.refreshSession).toHaveBeenCalledTimes(2));

      // The owner was never taken off the screen they were on and never asked for anything.
      expect(view.getByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      expect(view.queryByLabelText('Password')).toBeNull();
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  // The one thing the owner actually asked for: the fingerprint has to be a way IN.
  // It was not, by exactly one route. An owner who had turned fingerprint unlock on was sent
  // all the way back to "enter your email" whenever the phone's own sensor check happened to
  // answer no - and that check says no for a sensor that is merely busy just as readily as
  // for a phone whose fingerprints are gone. One unlucky moment at launch, and the sensor
  // they had set up was nowhere on screen and they typed an address and a password instead.
  it('an enrolled owner reaches the sensor even when the phone says it is unavailable', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.secureStore.module.canUseBiometricAuthentication.mockReturnValue(false);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    // Not the email screen.
    expect(
      await view.findByText('We could not read your fingerprint. Use your password to continue.'),
    ).toBeTruthy();
    expect(view.queryByText('Welcome back')).toBeNull();
    // And the sensor is still on offer, on this same screen, for the moment it frees up.
    expect(view.getByRole('button', { name: 'Use fingerprint instead' })).toBeTruthy();
    // Above all, the enrolment survives. Destroying it here cost a sign-in from scratch.
    expect(await environment.biometric.isEnabled()).toBe(true);
  });

  // A renewal the server REFUSES is not a renewal that got lost. The retry loop above must
  // not be pointed at it: the same answer comes back in five seconds and in a minute, so the
  // owner would carry on working inside an app that had quietly stopped being signed in.
  it('stops retrying a renewal the server refused, and does not offer a dead fingerprint', async () => {
    jest.useFakeTimers();
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    environment.api.refreshSession.mockResolvedValue(REFUSED);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    try {
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(59 * 60_000);
      });
      await waitFor(() => expect(environment.api.refreshSession).toHaveBeenCalledTimes(1));

      // Two minutes of backoff would have been four more attempts.
      await act(async () => {
        await jest.advanceTimersByTimeAsync(120_000);
      });
      expect(environment.api.refreshSession).toHaveBeenCalledTimes(1);

      // The owner is told, once, instead of being left inside a signed-out app.
      expect(await view.findByLabelText('Password')).toBeTruthy();
      // And the sensor is NOT offered: the token it is holding is the one just refused, so
      // a gesture would hand over the same dead credential and land back on this screen.
      expect(view.queryByRole('button', { name: 'Use fingerprint instead' })).toBeNull();
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  // The gesture worked. Saying "we could not read your fingerprint" here sends the owner
  // back to the sensor, harder, for a problem the sensor was never part of.
  it('does not blame the fingerprint when the fingerprint worked and the sign-in had ended', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.api.refreshSession.mockResolvedValue(REFUSED);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(
      await view.findByText(
        'Your fingerprint worked, but the sign-in it was holding has ended. Use your password to continue.',
      ),
    ).toBeTruthy();
    expect(
      view.queryByText('We could not read your fingerprint. Use your password to continue.'),
    ).toBeNull();
    expect(view.queryByRole('button', { name: 'Use fingerprint instead' })).toBeNull();
  });

  it('a proactive biometric renewal durably updates its encrypted envelope without a private read', async () => {
    jest.useFakeTimers();
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    environment.api.refreshSession.mockResolvedValue({
      ok: true,
      data: { ...RENEWED_SESSION, refreshToken: 'rotated-refresh-secret' },
      meta: {},
    });
    const protectedWrites = () =>
      environment.secureStore.module.setItemAsync.mock.calls.filter(
        (call) => call[0] === BIOMETRIC_SESSION_KEY,
      ).length;
    const writesBeforeRenewal = protectedWrites();
    const protectedReads = jest.spyOn(environment.biometric, 'read');
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    try {
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(59 * 60_000);
      });
      await waitFor(() => expect(environment.api.refreshSession).toHaveBeenCalledTimes(1));

      expect(protectedWrites()).toBe(writesBeforeRenewal + 1);
      expect(protectedReads).not.toHaveBeenCalled();
      expect(JSON.parse(environment.secureStore.values.get(BIOMETRIC_SESSION_KEY)!).refreshToken).toBe('rotated-refresh-secret');
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('a failed reseal tells the owner fingerprint unlock was turned off and requires re-enrollment', async () => {
    jest.useFakeTimers();
    let currentNow = NOW;
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    environment.dependencies.now = () => currentNow;
    environment.api.refreshSession.mockResolvedValue({
      ok: true,
      data: { ...RENEWED_SESSION, refreshToken: 'rotated-refresh-secret' },
      meta: {},
    });
    environment.secureStore.failNextProtectedWrite.message = 'injected protected write failure';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    try {
      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(59 * 60_000);
      });
      await waitFor(() => expect(environment.api.refreshSession).toHaveBeenCalledTimes(1));

      await act(async () => {
        environment.appState.emit('background');
        currentNow += GRACE_PERIOD_MS + 1;
        environment.appState.emit('active');
      });

      expect(
        await view.findByText(
          'Fingerprint unlock could not be set up on this phone, so it is off for now. Sign in with your password and you can try turning it on again.',
        ),
      ).toBeTruthy();
      await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(false));
      expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();

      fireEvent.changeText(view.getByLabelText('Password'), 'transient-password');
      fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

      expect(
        await view.findByText(
          'Fingerprint unlock could not be set up on this phone, so it stays off for now. Try turning it on again below.',
        ),
      ).toBeTruthy();
      expect(view.queryByRole('button', { name: 'Not now' })).toBeNull();
      fireEvent.press(view.getByRole('button', { name: 'Enable fingerprint' }));

      expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
      await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('checks the session is still good when the app is picked up again', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    // Put down, and while it was down the session was ended on the server.
    environment.api.me.mockResolvedValue(REFUSED);
    environment.api.refreshSession.mockResolvedValue(REFUSED);
    await act(async () => {
      environment.appState.emit('background');
      environment.appState.emit('active');
    });

    // Picked up to a password prompt, rather than into an app where nothing loads. Coming
    // back used to be taken as proof the session was still alive.
    expect(await view.findByLabelText('Password')).toBeTruthy();
  });

  it('a late foreground response cannot republish a signed-out account', async () => {
    const environment = await createEnvironment({ storedSession: true });
    let controller!: AuthController;
    let finish!: (value: Awaited<ReturnType<typeof environment.sessions.bootstrapForForeground>>) => void;
    const checking = jest.spyOn(environment.sessions, 'bootstrapForForeground').mockImplementation(
      () => new Promise((resolve) => { finish = resolve; }),
    );
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
    await act(async () => {
      environment.appState.emit('background');
      environment.appState.emit('active');
    });
    await waitFor(() => expect(checking).toHaveBeenCalledTimes(1));
    await act(async () => { await controller.signOut(); });
    await act(async () => { finish({ status: 'authenticated', session: SESSION, source: 'stored' }); });
    expect(controller.session).toBeNull();
    expect(controller.destination?.route).not.toBe('Tabs');
    view.unmount();
  });

  it('blocks the previous session before a slow biometric check on resume', async () => {
    const environment = await createEnvironment({ storedSession: true });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
    let finish!: (enabled: boolean) => void;
    jest.spyOn(environment.biometric, 'isEnabled').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { environment.appState.emit('background'); });
    expect(controller.foregroundValidationPending).toBe(true);
    await act(async () => { environment.appState.emit('active'); });
    expect(controller.foregroundValidationPending).toBe(true);
    await act(async () => { finish(false); });
    await waitFor(() => expect(controller.foregroundValidationPending).toBe(false));
    expect(controller.foregroundAccessCheck).toBe(1);
    view.unmount();
  });

  it('does not let an older resume dismiss a newer foreground check', async () => {
    const environment = await createEnvironment({ storedSession: true });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={(next) => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Tabs'));
    let finishFirst!: (enabled: boolean) => void;
    let finishSecond!: (enabled: boolean) => void;
    const checking = jest.spyOn(environment.biometric, 'isEnabled')
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
    await act(async () => { environment.appState.emit('background'); environment.appState.emit('active'); });
    await waitFor(() => expect(checking).toHaveBeenCalledTimes(1));
    await act(async () => { environment.appState.emit('background'); environment.appState.emit('active'); });
    await waitFor(() => expect(checking).toHaveBeenCalledTimes(2));
    await act(async () => { finishFirst(false); });
    expect(controller.foregroundValidationPending).toBe(true);
    expect(controller.foregroundAccessCheck).toBe(0);
    await act(async () => { finishSecond(false); });
    await waitFor(() => expect(controller.foregroundValidationPending).toBe(false));
    expect(controller.foregroundAccessCheck).toBe(1);
    view.unmount();
  });

  it('a second in another app and back does not throw away the screen the owner was on', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    // Nothing here answers from now on. If coming back restarts the load, the app is left on
    // a loading skeleton with the owner's screen gone - which is exactly what a slow moment
    // on a real network looked like every single time they switched apps.
    environment.api.listSites.mockImplementation(() => new Promise<never>(() => undefined));
    await act(async () => {
      environment.appState.emit('background');
      environment.appState.emit('active');
    });

    // The mounted screen keeps its state while access is checked, but its contents are
    // hidden from accessibility and interaction until the current scope is known.
    expect(view.getByRole('header', { name: HOME_HEADER_NAME, includeHiddenElements: true })).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  });

  it('offers the owner their other business after the app has been closed and reopened', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    // A login that reaches two businesses. Only the one signed into is remembered on the
    // phone, so before this the list was rebuilt from that single entry on every cold launch
    // and "Switch business" could never appear again after the app was closed.
    environment.api.discoverTenants.mockResolvedValue({
      ok: true as const,
      data: {
        tenants: [
          { tenantId: 'tenant-a', displayLabel: 'KGF Studio' },
          { tenantId: 'tenant-b', displayLabel: 'Pukalakkatt Builders' },
        ],
      },
      meta: {},
    });
    environment.api.signIn.mockResolvedValue({
      ok: true as const,
      data: { ...SESSION, tenantId: 'tenant-b' },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    fireEvent.press(view.getByText('Alerts'));
    fireEvent.press(await view.findByRole('button', { name: 'Account and workspace' }));
    // Picking a business is asked about before it happens: it costs a password, which is
    // not something a stray thumb on a list of names should spend.
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    fireEvent.press(await view.findByRole('button', { name: 'Pukalakkatt Builders' }));

    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(alertSpy.mock.calls[0][1]).toContain('you will need your password');
    alertSpy.mock.calls[0][2]?.find((button) => button.text === 'Switch')?.onPress?.();
    alertSpy.mockRestore();

    // The business being opened, and a password for it - not the email again, and not a
    // sign-in from scratch.
    expect(await view.findByLabelText('Password')).toBeTruthy();
    expect(view.getByText('Pukalakkatt Builders')).toBeTruthy();
    expect(view.queryByText('Welcome back')).toBeNull();

    fireEvent.changeText(view.getByLabelText('Password'), 'transient-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    // Straight into the app. No "turn on fingerprint unlock" screen, because it was never
    // turned off: the password re-sealed the protected entry onto the business they picked.
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByRole('button', { name: 'Not now' })).toBeNull();
    // Signed into the business they picked, never the one they were already in.
    expect(environment.api.signIn).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-b', email: 'owner@example.com' }),
    );
    // The thing the owner actually cares about, read out of the store rather than inferred
    // from a screen: fingerprint unlock is still on, and what it now opens is this business.
    expect(environment.secureStore.values.get(BIOMETRIC_ENABLED_KEY)).toBe('true');
    expect(
      JSON.parse(environment.secureStore.values.get(BIOMETRIC_SESSION_KEY) ?? '{}').tenantId,
    ).toBe('tenant-b');
  });

  it('keeps the server workspace label when its name is also its realm identifier', async () => {
    // Nothing remembered on this phone, so the first screen is the email box.
    const environment = await createEnvironment({ selectedAccount: false });
    environment.api.discoverTenants.mockResolvedValue({
      ok: true as const,
      data: { tenants: [{ tenantId: 'kgf-studio', displayLabel: 'kgf-studio' }] },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.changeText(await view.findByLabelText('Email or username'), 'owner@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    expect(await view.findByRole('button', { name: 'kgf-studio' })).toBeTruthy();
    expect(view.queryByText('Your business')).toBeNull();

    fireEvent.press(view.getByRole('button', { name: 'kgf-studio' }));

    // The password heading identifies the same workspace the owner selected.
    expect(await view.findByLabelText('Password')).toBeTruthy();
    expect(view.getAllByText('kgf-studio').length).toBeGreaterThan(0);
    expect(view.queryByText('Your business')).toBeNull();
  });

  it.each(['realmtesting', 'test-an'])('shows both workspace names and sends the shared-email password only to selected %s', async (tenantId) => {
    const environment = await createEnvironment({ selectedAccount: false });
    environment.api.discoverTenants.mockResolvedValue({
      ok: true as const,
      data: {
        tenants: [
          { tenantId: 'realmtesting', displayLabel: 'realmtesting' },
          { tenantId: 'test-an', displayLabel: 'test-an' },
        ],
      },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    environment.api.signIn.mockResolvedValue(REFUSED);
    fireEvent.changeText(await view.findByLabelText('Email or username'), 'shared@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));

    expect(await view.findByRole('button', { name: 'realmtesting' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'test-an' })).toBeTruthy();
    expect(view.queryByText('Your business 1')).toBeNull();
    expect(view.queryByText('Your business 2')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: tenantId }));
    fireEvent.changeText(await view.findByLabelText('Password'), 'realm-specific-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    expect(environment.api.signIn).toHaveBeenCalledWith(expect.objectContaining({
      tenantId, email: 'shared@example.com', password: 'realm-specific-password',
    }));
  });

  it('asks only for the password when the session cannot be renewed, and keeps the fingerprint', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    environment.api.getCameras.mockResolvedValue(REFUSED);
    environment.api.refreshSession.mockResolvedValue(REFUSED);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByLabelText('Password')).toBeTruthy();
    // Not back at the beginning. The app still knows the email and the business, so it does
    // not ask for either of them again.
    expect(view.queryByText('Welcome back')).toBeNull();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));
  });

  it('a hard kill before reseal asks for one password and restores fingerprint protection', async () => {
    const environment = await createEnvironment({
      biometricEnabled: true,
      biometricSession: EXPIRED_SESSION,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    environment.api.refreshSession.mockResolvedValue(REFUSED);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    // The fingerprint opened the phone; what came out of it was already expired. Being let
    // into an app where nothing loads is worse than being asked for a password.
    expect(await view.findByLabelText('Password')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    // The sensor did its job. Nothing about a dead token is the fingerprint's fault, and
    // un-enrolling here would cost the owner the whole feature.
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));

    fireEvent.changeText(view.getByLabelText('Password'), 'transient-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));
    expect(
      environment.secureStore.module.setItemAsync.mock.calls.filter(
        (call) => call[0] === BIOMETRIC_SESSION_KEY,
      ),
    ).toHaveLength(2);
  });

  it('renews a stale session on the way in rather than restoring it as it stood', async () => {
    const environment = await createEnvironment({
      biometricEnabled: true,
      biometricSession: EXPIRED_SESSION,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    // Home receives the renewed live token, but the refresh token has no second persistent
    // copy outside authentication-required storage.
    await waitFor(() =>
      expect(environment.api.listSites).toHaveBeenCalledWith(
        expect.objectContaining({ accessToken: 'renewed-access-secret' }),
      ),
    );
    expect(await environment.sessions.loadSession()).toBeNull();
  });

  it('mints a live access token from the refresh-only protected session without a second prompt', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    const { accessToken: _discarded, ...protectedSession } = EXPIRED_SESSION;
    environment.secureStore.values.set(BIOMETRIC_ENABLED_KEY, 'true');
    environment.secureStore.values.set(BIOMETRIC_SESSION_KEY, JSON.stringify(protectedSession));
    environment.api.refreshSession.mockResolvedValue({
      ok: true,
      data: { ...RENEWED_SESSION, refreshToken: 'rotated-refresh-secret' },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(environment.api.refreshSession).toHaveBeenCalledWith(
      expect.objectContaining({
        refreshToken: protectedSession.refreshToken,
        sessionId: protectedSession.sessionId,
        deviceId: protectedSession.deviceId,
        tenantId: protectedSession.tenantId,
      }),
    );
    await waitFor(() =>
      expect(environment.api.listSites).toHaveBeenCalledWith(
        expect.objectContaining({ accessToken: 'renewed-access-secret' }),
      ),
    );
    expect(await environment.sessions.loadSession()).toBeNull();
    expect(
      environment.secureStore.module.setItemAsync.mock.calls.filter(
        (call) => call[0] === BIOMETRIC_SESSION_KEY,
      ),
    ).toHaveLength(1);
    const stillSealed = JSON.parse(
      environment.secureStore.values.get(BIOMETRIC_SESSION_KEY) ?? '{}',
    ) as Record<string, unknown>;
    // The public-key envelope saves the replacement before Tabs without another private read.
    expect(stillSealed.refreshToken).toBe('rotated-refresh-secret');
    expect(stillSealed.accessToken).toBeUndefined();
  });

  it('encrypts the replacement after password fallback without another private unlock', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // Public-envelope writes encrypt current authority without unlocking the private key.
    const protectedWrites = () =>
      environment.secureStore.module.setItemAsync.mock.calls.filter(
        (call) => call[0] === BIOMETRIC_SESSION_KEY,
      ).length;
    expect(protectedWrites()).toBe(1);

    environment.secureStore.failNextProtectedRead.message =
      'Could not Authenticate the user: User canceled the authentication';
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.changeText(await view.findByLabelText('Password'), 'transient-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    // Password sign-in issued a replacement: its new encrypted envelope is durable.
    expect(protectedWrites()).toBe(2);
  });

  it('the account control opens a sheet instead of signing the owner out on one tap', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - 60_000,
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    // The account circle lives in the top bar every pushed screen carries.
    fireEvent.press(view.getByText('Alerts'));
    fireEvent.press(await view.findByRole('button', { name: 'Account and workspace' }));

    // It says who is signed in, by name.
    expect(await view.findByText('Rajan Mehta')).toBeTruthy();

    fireEvent.press(view.getByRole('button', { name: 'Sign out' }));
    // One tap is not an answer: still signed in, still enrolled.
    expect(view.queryByText('Welcome back')).toBeNull();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));

    fireEvent.press(view.getByRole('button', { name: 'Yes, sign out' }));
    expect(await view.findByText('Welcome back')).toBeTruthy();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(false));
  });

  it('sign-out clears protected state and returns to discovery', async () => {
    const environment = await createEnvironment({
      storedSession: true,
      biometricEnabled: true,
      backgroundedAt: NOW - GRACE_PERIOD_MS - 1,
    });
    // Switch account lives on the lock screen, so the owner has to still be on it. The
    // screen now opens the sensor dialog on arrival, and a successful read would take them
    // straight into the app - so this dismisses that dialog, which is exactly how someone
    // reaches "Switch account" in practice.
    environment.secureStore.failNextProtectedRead.message =
      'Could not Authenticate the user: User canceled the authentication';
    // Switch account takes the account off the phone, so it asks the handset to confirm
    // first. That question is drawn by the phone rather than by the app, so it leaves
    // nothing in the screen to press - answering it here is how the test follows the owner
    // through the same door they walk through.
    const confirmation = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    fireEvent.press(await view.findByRole('button', { name: 'Switch account' }));

    // One tap is not an answer. Until the question is answered the owner is still signed
    // in and still enrolled, exactly as the account sheet behaves.
    expect(view.queryByText('Welcome back')).toBeNull();
    await waitFor(async () => expect(await environment.biometric.isEnabled()).toBe(true));

    const options = confirmation.mock.calls.at(-1)?.[2] ?? [];
    const confirm = options.find((option) => option.text === 'Sign out');
    expect(confirm).toBeTruthy();
    await act(async () => {
      confirm?.onPress?.();
    });

    expect(await view.findByText('Welcome back')).toBeTruthy();
    await waitFor(async () => {
      expect(await environment.sessions.loadSession()).toBeNull();
      expect(await environment.biometric.isEnabled()).toBe(false);
    });
    expect(environment.secureStore.values.has(BIOMETRIC_SESSION_KEY)).toBe(false);
    expect(environment.secureStore.values.has(BIOMETRIC_ENABLED_KEY)).toBe(false);
    expect(environment.secureStore.values.has(ACCOUNT_CONTEXT_KEY)).toBe(false);
  });
});


describe('edited login username workspace handoff', () => {
  it.each(['Password', 'Unlock'] as const)('%s re-discovers an edited username and requires an explicit workspace before sending any password', async (path) => {
    const environment = await createEnvironment(path === 'Unlock' ? { storedSession: true, biometricEnabled: true, backgroundedAt: NOW - GRACE_PERIOD_MS - 1 } : { selectedAccount: false });
    environment.api.discoverTenants.mockImplementation(({ email }: { email: string }) => Promise.resolve({ ok: true as const, data: { tenants: email === 'new-user' ? [{ tenantId: 'tenant-b', displayLabel: 'Workspace B' }, { tenantId: 'tenant-c', displayLabel: 'Workspace C' }] : [{ tenantId: 'tenant-a', displayLabel: 'KGF Studio' }] }, meta: {} }));
    environment.api.signIn.mockResolvedValue(REFUSED);
    if (path === 'Unlock') environment.secureStore.failNextProtectedRead.message = 'Could not Authenticate the user: User canceled the authentication';
    const view = await renderAsync(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    if (path === 'Password') {
      fireEvent.changeText(await view.findByLabelText('Email or username'), 'owner@example.com');
      fireEvent.press(view.getByRole('button', { name: 'Continue' }));
      fireEvent.press(await view.findByRole('button', { name: 'KGF Studio' }));
    }
    await view.findByLabelText('Password');
    fireEvent.changeText(view.getByLabelText('Email or username'), 'new-user');
    fireEvent.changeText(view.getByLabelText('Password'), 'discarded-old-realm-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    expect(await view.findByRole('button', { name: 'Workspace B' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Workspace C' })).toBeTruthy();
    expect(view.getByLabelText('Email or username').props.value).toBe('new-user');
    expect(environment.api.discoverTenants).toHaveBeenCalledWith({ email: 'new-user' });
    expect(environment.api.signIn).not.toHaveBeenCalled();
    expect(view.queryByLabelText('Password')).toBeNull();
    expect(JSON.stringify(Array.from(environment.secureStore.values.entries()))).not.toContain('discarded-old-realm-password');
    fireEvent.press(view.getByRole('button', { name: 'Workspace C' }));
    expect((await view.findByLabelText('Password')).props.value).toBe('');
    fireEvent.changeText(view.getByLabelText('Password'), 'selected-realm-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    expect(environment.api.signIn).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'tenant-c', email: 'new-user', password: 'selected-realm-password' }));
    await view.unmountAsync();
  });

  it('a late biometric read cannot restore authority after the edited-username handoff', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    let finish!: (value: Awaited<ReturnType<typeof environment.biometric.read>>) => void;
    jest.spyOn(environment.biometric, 'read').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={next => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    let unlock!: Promise<void>;
    await act(async () => { unlock = controller.unlock(); });
    await act(async () => { controller.usePassword(); });
    await act(async () => { expect(await controller.signIn('unused-password', 'new-user')).toEqual({ ok: false, discoveryEmail: 'new-user' }); });
    await act(async () => { finish({ status: 'ok', session: SESSION }); await unlock; });
    expect(environment.api.signIn).not.toHaveBeenCalled();
    expect(environment.api.refreshSession).not.toHaveBeenCalled();
    expect(controller.session).toBeNull();
    expect(controller.destination?.route).not.toBe('Tabs');
    expect(controller.account?.email).toBe('owner@example.com');
    view.unmount();
  });

  it('a superseded edited-username biometric disable cannot navigate or replace a newer selected account', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={next => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    let finish!: () => void;
    const disable = jest.spyOn(environment.biometric, 'disable').mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    let edited!: ReturnType<AuthController['signIn']>;
    await act(async () => { edited = controller.signIn('unused-password', 'new-user'); });
    expect(disable).toHaveBeenCalledTimes(1);
    await act(async () => { await controller.selectAccount({ tenantId: 'tenant-c', tenantLabel: 'Workspace C', email: 'latest-user' }); });
    await act(async () => { finish(); await edited; });
    expect(await edited).toEqual({ ok: false, messageKey: 'signInFailure', message: 'We could not sign you in. Please try again.' });
    expect(controller.account).toMatchObject({ tenantId: 'tenant-c', email: 'latest-user' });
    expect(environment.api.signIn).not.toHaveBeenCalled();
    expect(controller.session).toBeNull();
    expect(controller.destination?.route).not.toBe('Tabs');
    view.unmount();
  });

  it('a late password response for the old account cannot restore authority after an edited-username handoff', async () => {
    const environment = await createEnvironment({ biometricEnabled: true });
    let finish!: (value: Awaited<ReturnType<typeof environment.api.signIn>>) => void;
    environment.api.signIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let controller!: AuthController;
    const view = render(<ControllerProbe dependencies={environment.dependencies} onController={next => { controller = next; }} />);
    await waitFor(() => expect(controller.destination?.route).toBe('Unlock'));
    let oldPassword!: ReturnType<AuthController['signIn']>;
    await act(async () => { oldPassword = controller.signIn('old-account-password'); });
    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    await act(async () => { controller.usePassword(); });
    await act(async () => { expect(await controller.signIn('unused-new-password', 'new-user')).toEqual({ ok: false, discoveryEmail: 'new-user' }); });
    await act(async () => { finish({ ok: true, data: SESSION, meta: {} }); await oldPassword; });
    expect((await oldPassword).ok).toBe(false);
    expect(environment.api.signIn).toHaveBeenCalledTimes(1);
    expect(controller.session).toBeNull();
    expect(controller.destination?.route).not.toBe('Tabs');
    expect(controller.account?.email).toBe('owner@example.com');
    view.unmount();
  });
});


it.each([false, true])('password Back preserves the discovery email and both businesses, then requires a new explicit choice (edited-username entry: %s)', async (editedEntry) => {
  const environment = await createEnvironment(editedEntry ? { storedSession: true, biometricEnabled: true, backgroundedAt: NOW - GRACE_PERIOD_MS - 1 } : { selectedAccount: false });
  environment.api.discoverTenants.mockResolvedValue({ ok: true as const, data: { tenants: [{ tenantId: 'realmtesting', displayLabel: 'realmtesting' }, { tenantId: 'test-an', displayLabel: 'test-an' }] }, meta: {} });
  environment.api.signIn.mockResolvedValue(REFUSED);
  if (editedEntry) environment.secureStore.failNextProtectedRead.message = 'Could not Authenticate the user: User canceled the authentication';
  const view = await renderAsync(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
  if (editedEntry) {
    fireEvent.changeText(await view.findByLabelText('Email or username'), 'shared@example.com');
    fireEvent.changeText(view.getByLabelText('Password'), 'discarded-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
  } else {
    fireEvent.changeText(await view.findByLabelText('Email or username'), 'shared@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
  }
  fireEvent.press(await view.findByRole('button', { name: 'realmtesting' }));
  await view.findByLabelText('Password');
  fireEvent.changeText(view.getByLabelText('Password'), 'unsent-password');
  const discoveryCalls = environment.api.discoverTenants.mock.calls.length;
  fireEvent.press(view.getByRole('button', { name: 'Back' }));
  expect(await view.findByRole('button', { name: 'realmtesting' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'test-an' })).toBeTruthy();
  expect(view.getByLabelText('Email or username').props.value).toBe('shared@example.com');
  expect(view.queryByLabelText('Password')).toBeNull();
  expect(environment.api.discoverTenants).toHaveBeenCalledTimes(discoveryCalls);
  expect(environment.api.signIn).not.toHaveBeenCalled();
  expect(JSON.parse(environment.secureStore.values.get(ACCOUNT_CONTEXT_KEY) ?? '{}')).toMatchObject({ tenantId: 'realmtesting', email: 'shared@example.com' });
  fireEvent.press(view.getByRole('button', { name: 'test-an' }));
  expect((await view.findByLabelText('Password')).props.value).toBe('');
  fireEvent.changeText(view.getByLabelText('Password'), 'chosen-workspace-password');
  fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
  expect(environment.api.signIn).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'test-an', email: 'shared@example.com', password: 'chosen-workspace-password' }));
  await view.unmountAsync();
});

it('password Back cancels a late sign-in result without clearing the selected account or business choices', async () => {
  const environment = await createEnvironment({ selectedAccount: false });
  environment.api.discoverTenants.mockResolvedValue({ ok: true as const, data: { tenants: [{ tenantId: 'realmtesting', displayLabel: 'realmtesting' }, { tenantId: 'test-an', displayLabel: 'test-an' }] }, meta: {} });
  let finish!: (result: Awaited<ReturnType<typeof environment.api.signIn>>) => void;
  environment.api.signIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = await renderAsync(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
  fireEvent.changeText(await view.findByLabelText('Email or username'), 'shared@example.com');
  fireEvent.press(view.getByRole('button', { name: 'Continue' }));
  fireEvent.press(await view.findByRole('button', { name: 'realmtesting' }));
  fireEvent.changeText(await view.findByLabelText('Password'), 'pending-password');
  fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
  fireEvent.press(view.getByRole('button', { name: 'Back' }));
  await view.findByRole('button', { name: 'realmtesting' });
  await act(async () => { finish({ ok: true, data: { ...SESSION, tenantId: 'realmtesting' }, meta: {} }); });
  expect(view.getByRole('button', { name: 'realmtesting' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'test-an' })).toBeTruthy();
  expect(view.getByLabelText('Email or username').props.value).toBe('shared@example.com');
  expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  expect(view.queryByLabelText('Password')).toBeNull();
  expect(JSON.parse(environment.secureStore.values.get(ACCOUNT_CONTEXT_KEY) ?? '{}')).toMatchObject({ tenantId: 'realmtesting', email: 'shared@example.com' });
  expect(environment.api.signIn).toHaveBeenCalledTimes(1);
  await view.unmountAsync();
});


it('focused Android Back cancels a late password response and preserves the original business choices', async () => {
  const handlers = new Set<() => boolean | null | undefined>();
  const subscription = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => { handlers.add(handler); return { remove: () => { handlers.delete(handler); } }; });
  let view: Awaited<ReturnType<typeof renderAsync>> | undefined;
  try {
    const environment = await createEnvironment({ selectedAccount: false });
    environment.api.discoverTenants.mockResolvedValue({ ok: true as const, data: { tenants: [{ tenantId: 'realmtesting', displayLabel: 'realmtesting' }, { tenantId: 'test-an', displayLabel: 'test-an' }] }, meta: {} });
    let finish!: (result: Awaited<ReturnType<typeof environment.api.signIn>>) => void;
    environment.api.signIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    view = await renderAsync(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    fireEvent.changeText(await view.findByLabelText('Email or username'), 'shared@example.com');
    fireEvent.press(view.getByRole('button', { name: 'Continue' }));
    fireEvent.press(await view.findByRole('button', { name: 'realmtesting' }));
    fireEvent.changeText(await view.findByLabelText('Password'), 'pending-password');
    fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
    await act(async () => { expect(Array.from(handlers).reverse().some(handler => handler() === true)).toBe(true); });
    await view.findByRole('button', { name: 'realmtesting' });
    await act(async () => { finish({ ok: true, data: { ...SESSION, tenantId: 'realmtesting' }, meta: {} }); });
    expect(view.getByRole('button', { name: 'realmtesting' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'test-an' })).toBeTruthy();
    expect(view.getByLabelText('Email or username').props.value).toBe('shared@example.com');
    expect(view.queryByRole('button', { name: 'Not now' })).toBeNull();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
  } finally { await view?.unmountAsync(); subscription.mockRestore(); }
});

it('Back during pending password fallback completion cannot navigate to Enrollment after leaving Password', async () => {
  const environment = await createEnvironment({ selectedAccount: false });
  environment.api.discoverTenants.mockResolvedValue({ ok: true as const, data: { tenants: [{ tenantId: 'realmtesting', displayLabel: 'realmtesting' }, { tenantId: 'test-an', displayLabel: 'test-an' }] }, meta: {} });
  environment.api.signIn.mockResolvedValueOnce({ ok: true, data: { ...SESSION, tenantId: 'realmtesting' }, meta: {} });
  const view = await renderAsync(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
  fireEvent.changeText(await view.findByLabelText('Email or username'), 'shared@example.com');
  fireEvent.press(view.getByRole('button', { name: 'Continue' }));
  fireEvent.press(await view.findByRole('button', { name: 'realmtesting' }));
  await view.findByLabelText('Password');
  let finish!: (enabled: boolean) => void;
  const enabled = jest.spyOn(environment.biometric, 'isEnabled').mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.changeText(view.getByLabelText('Password'), 'accepted-password');
  fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(enabled).toHaveBeenCalledTimes(1));
  fireEvent.press(view.getByRole('button', { name: 'Back' }));
  await view.findByRole('button', { name: 'realmtesting' });
  await act(async () => { finish(false); });
  expect(view.getByRole('button', { name: 'realmtesting' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'test-an' })).toBeTruthy();
  expect(view.getByLabelText('Email or username').props.value).toBe('shared@example.com');
  expect(view.queryByRole('button', { name: 'Not now' })).toBeNull();
  expect(view.queryByLabelText('Password')).toBeNull();
  await view.unmountAsync();
});

it('a native navigation pop preserves the existing discovery state and invalidates the pending Password route', async () => {
  const environment = await createEnvironment({ selectedAccount: false });
  environment.api.discoverTenants.mockResolvedValue({ ok: true as const, data: { tenants: [{ tenantId: 'realmtesting', displayLabel: 'realmtesting' }, { tenantId: 'test-an', displayLabel: 'test-an' }] }, meta: {} });
  let finish!: (result: Awaited<ReturnType<typeof environment.api.signIn>>) => void;
  environment.api.signIn.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const navigation = createNavigationContainerRef<AuthStackParamList>();
  let controller!: AuthController;
  function MountedAuth() {
    controller = useAuthController(environment.dependencies);
    return <ThemeProvider scheme="dark"><NavigationContainer ref={navigation}><AuthNavigator controller={controller} /></NavigationContainer></ThemeProvider>;
  }
  const view = await renderAsync(<MountedAuth />);
  await waitFor(() => expect(controller.destination?.route).toBe('Discovery'));
  fireEvent.changeText(view.getByLabelText('Email or username'), 'shared@example.com');
  fireEvent.press(view.getByRole('button', { name: 'Continue' }));
  fireEvent.press(await view.findByRole('button', { name: 'realmtesting' }));
  fireEvent.changeText(await view.findByLabelText('Password'), 'pending-password');
  fireEvent.press(view.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(environment.api.signIn).toHaveBeenCalledTimes(1));
  await act(async () => { navigation.goBack(); });
  await view.findByRole('button', { name: 'realmtesting' });
  await act(async () => { finish({ ok: true, data: { ...SESSION, tenantId: 'realmtesting' }, meta: {} }); });
  expect(navigation.getCurrentRoute()?.name).toBe('Discovery');
  expect(view.getByRole('button', { name: 'test-an' })).toBeTruthy();
  expect(view.getByLabelText('Email or username').props.value).toBe('shared@example.com');
  expect(controller.session).toBeNull();
  expect(controller.account).toMatchObject({ tenantId: 'realmtesting', email: 'shared@example.com' });
  await view.unmountAsync();
});
