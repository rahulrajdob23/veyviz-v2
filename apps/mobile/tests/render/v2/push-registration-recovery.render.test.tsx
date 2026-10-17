import { act, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { MobileApiResult } from '../../../src/services/mobileApiClient';
import type { AuthSession, MobileDeviceInfo } from '../../../src/services/veyvizPorts';
import { useAuthController, type AuthController, type AuthControllerDependencies } from '../../../src/redesign-v2/auth/useAuthController';
import { createEnvironment, RENEWED_SESSION, SESSION } from './authControllerHarness';

jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: jest.fn(async () => true),
  isEnrolledAsync: jest.fn(async () => true),
}));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  setNotificationChannelAsync: jest.fn(async () => undefined),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getExpoPushTokenAsync: jest.fn(async () => ({ data: 'ExponentPushToken[test-phone]' })),
}));

const success: MobileApiResult<unknown> = { ok: true, data: {}, meta: {} };
const temporary: MobileApiResult<unknown> = {
  ok: false, error: { code: 'HTTP_503', message: 'temporarily unavailable', retryable: true }, meta: {},
};
const originalEnabled = process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED;
const originalProject = process.env.EXPO_PUBLIC_EAS_PROJECT_ID;

function Probe({ dependencies, receive }: { dependencies: AuthControllerDependencies; receive: (value: AuthController) => void }) {
  const controller = useAuthController(dependencies);
  receive(controller);
  return <Text>{controller.destination?.route ?? 'Splash'}</Text>;
}

async function mount() {
  const environment = await createEnvironment({ storedSession: true });
  const registerDevice = jest.fn(async (_session: AuthSession, _device: MobileDeviceInfo): Promise<MobileApiResult<unknown>> => success);
  Object.assign(environment.api, { registerDevice, unregisterDevice: jest.fn(async () => success) });
  let controller!: AuthController;
  const view = render(<Probe dependencies={environment.dependencies} receive={(value) => { controller = value; }} />);
  await waitFor(() => expect(controller.session).not.toBeNull());
  return { ...environment, registerDevice, view, controller: () => controller };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted' } as Notifications.NotificationPermissionsStatus);
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValue({ status: 'granted' } as Notifications.NotificationPermissionsStatus);
  process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED = 'true';
  process.env.EXPO_PUBLIC_EAS_PROJECT_ID = 'test-project';
});
afterAll(() => {
  if (originalEnabled === undefined) delete process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED;
  else process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED = originalEnabled;
  if (originalProject === undefined) delete process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  else process.env.EXPO_PUBLIC_EAS_PROJECT_ID = originalProject;
});

it('recovers a temporary gateway failure, renews device expiry with the same session, and skips unchanged foreground repeats', async () => {
  jest.mocked(Notifications.getPermissionsAsync).mockResolvedValueOnce({ status: 'undetermined' } as Notifications.NotificationPermissionsStatus);
  // Hold token acquisition so the first gateway response can be assigned before registration.
  let token!: (value: Notifications.ExpoPushToken) => void;
  jest.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise((resolve) => { token = resolve; }));
  const env = await mount();
  env.registerDevice.mockResolvedValueOnce(temporary);
  await act(async () => { token({ type: 'expo', data: 'ExponentPushToken[test-phone]' }); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  expect(env.registerDevice.mock.calls[0][0]).toEqual(SESSION);
  expect(env.controller().session).not.toBeNull();
  await act(async () => { env.appState.emit('active'); env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(2);
  await act(async () => { env.appState.emit('active'); await env.controller().refreshSession(); env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(3);
  expect(env.registerDevice.mock.calls[2][0]).toEqual(RENEWED_SESSION);
  expect(env.registerDevice.mock.calls[2][0].sessionId).toBe(SESSION.sessionId);
  expect(Date.parse(env.registerDevice.mock.calls[2][0].expiresAt)).toBeGreaterThan(Date.parse(SESSION.expiresAt));
  await act(async () => { await env.controller().refreshSession(); env.appState.emit('active'); env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(3);
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(env.api.signIn).not.toHaveBeenCalled();
  env.view.unmount();
});

it('recovers a token provider exception on foreground', async () => {
  jest.mocked(Notifications.getExpoPushTokenAsync).mockRejectedValueOnce(new Error('provider offline'));
  const env = await mount();
  expect(env.registerDevice).not.toHaveBeenCalled();
  await act(async () => { env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  env.view.unmount();
});

it('keeps one registration in flight and ignores success arriving after logout', async () => {
  let token!: (value: Notifications.ExpoPushToken) => void;
  jest.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise((resolve) => { token = resolve; }));
  const env = await mount();
  let finish!: (value: MobileApiResult<unknown>) => void;
  env.registerDevice.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await act(async () => { token({ type: 'expo', data: 'ExponentPushToken[test-phone]' }); env.appState.emit('active'); env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  await act(async () => { await env.controller().signOut(); });
  expect(env.controller().session).toBeNull();
  await act(async () => {
    await env.controller().selectAccount({ tenantId: SESSION.tenantId, tenantLabel: 'KGF Studio', email: 'owner@example.com' });
    expect((await env.controller().signIn('password')).ok).toBe(true);
  });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  await act(async () => { finish(success); });
  expect(env.registerDevice).toHaveBeenCalledTimes(2);
  env.view.unmount();
});

it('cancels delayed token work and queued expiry renewal when the selected tenant changes before API send', async () => {
  let token!: (value: Notifications.ExpoPushToken) => void;
  jest.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise((resolve) => { token = resolve; }));
  const env = await mount();
  await act(async () => { expect(await env.controller().refreshSession()).toBe(true); });
  expect(env.controller().session).toEqual(RENEWED_SESSION);
  expect(env.registerDevice).not.toHaveBeenCalled();
  await act(async () => {
    await env.controller().switchWorkspace({ tenantId: 'tenant-b', displayLabel: 'Other business' });
    token({ type: 'expo', data: 'ExponentPushToken[test-phone]' });
  });
  expect(env.registerDevice).not.toHaveBeenCalled();
  expect(env.controller().session).toBeNull();
  env.api.signIn.mockResolvedValueOnce({ ok: true, data: { ...SESSION, tenantId: 'tenant-b' }, meta: {} });
  await act(async () => { expect((await env.controller().signIn('password')).ok).toBe(true); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  expect(env.registerDevice.mock.calls[0][0].tenantId).toBe('tenant-b');
  await act(async () => { env.appState.emit('active'); env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  env.view.unmount();
});

it('does not retry disabled push on foreground', async () => {
  process.env.EXPO_PUBLIC_MOBILE_PUSH_ENABLED = 'false';
  const env = await mount();
  await act(async () => { env.appState.emit('active'); env.appState.emit('active'); });
  expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();
  expect(env.registerDevice).not.toHaveBeenCalled();
  env.view.unmount();
});

it('rechecks refused permission without prompting and recovers an external Settings grant on foreground', async () => {
  let permission: 'undetermined' | 'denied' | 'granted' = 'undetermined';
  jest.mocked(Notifications.getPermissionsAsync).mockImplementation(async () => ({ status: permission } as Notifications.NotificationPermissionsStatus));
  jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce({ status: 'denied' } as Notifications.NotificationPermissionsStatus);
  const env = await mount();
  permission = 'denied';
  await act(async () => { env.appState.emit('active'); env.appState.emit('active'); });
  await act(async () => { env.appState.emit('active'); });
  expect(Notifications.getPermissionsAsync).toHaveBeenCalledTimes(3);
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(Notifications.getExpoPushTokenAsync).not.toHaveBeenCalled();
  expect(env.registerDevice).not.toHaveBeenCalled();
  permission = 'granted';
  await act(async () => { env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  expect(Notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  await act(async () => { env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  expect(env.api.signIn).not.toHaveBeenCalled();
  expect(env.controller().session).not.toBeNull();
  env.view.unmount();
});

it('does not retry a permanent gateway refusal on foreground', async () => {
  let token!: (value: Notifications.ExpoPushToken) => void;
  jest.mocked(Notifications.getExpoPushTokenAsync).mockImplementationOnce(() => new Promise((resolve) => { token = resolve; }));
  const env = await mount();
  env.registerDevice.mockResolvedValueOnce({ ok: false, error: { code: 'HTTP_403', message: 'not allowed', retryable: false }, meta: {} });
  await act(async () => { token({ type: 'expo', data: 'ExponentPushToken[test-phone]' }); });
  await act(async () => { env.appState.emit('active'); env.appState.emit('active'); });
  expect(env.registerDevice).toHaveBeenCalledTimes(1);
  expect(env.controller().session).not.toBeNull();
  env.view.unmount();
});
