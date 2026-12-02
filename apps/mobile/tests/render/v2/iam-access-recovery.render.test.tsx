import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Alert } from 'react-native';
import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { NativeLiveGridPlaybackPool } from '../../../src/native/media/nativeLiveGridPlaybackPool';
import { ACCESS, HOME_HEADER_NAME, SESSION, createEnvironment } from './authControllerHarness';

describe('IAM account recovery and identity boundary', () => {
  it('keeps zero-permission actors gated but lets an authoritative access recheck recover', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me.mockResolvedValue({ ok: true, data: { ...ACCESS, permissions: [], scopedPermissions: [] }, meta: {} });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    expect(await view.findByText('No mobile access')).toBeTruthy();
    expect(view.queryByText('Live')).toBeNull();
    expect(view.getByRole('button', { name: 'Switch account' })).toBeTruthy();
    environment.api.me.mockResolvedValue({ ok: true, data: ACCESS, meta: {} });
    fireEvent.press(view.getByRole('button', { name: 'Check access again' }));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    view.unmount();
  });

  it('a denied actor can confirm account switching through existing authority cleanup and logout', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me.mockResolvedValue({ ok: false, error: { code: 'HTTP_403', message: 'Denied', status: 403, retryable: false }, meta: {} });
    const question = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    expect(await view.findByText('No mobile access')).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: 'Switch account' }));
    await waitFor(() => expect(question).toHaveBeenCalledWith('Switch account?', expect.any(String), expect.any(Array)));
    expect(environment.api.logout).not.toHaveBeenCalled();
    const confirm = question.mock.calls.at(-1)?.[2]?.find((button) => button.text === 'Switch');
    expect(confirm).toBeTruthy();
    await act(async () => { confirm?.onPress?.(); });
    expect(await view.findByText('Welcome back')).toBeTruthy();
    await waitFor(() => expect(environment.api.logout).toHaveBeenCalledWith(SESSION));
    expect(await environment.sessions.loadSession()).toBeNull();
    view.unmount();
    question.mockRestore();
  });

  it('checks current permissions when the app resumes with the same session', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({
      status: 'authenticated', session: { ...SESSION }, source: 'stored',
    });
    environment.api.me.mockResolvedValue({ ok: true, data: { ...ACCESS, permissions: [], scopedPermissions: [] }, meta: {} });
    await act(async () => { environment.appState.emit('active'); });
    expect(await view.findByText('No mobile access')).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    view.unmount();
  });

  it('retains same-session Settings navigation but remounts and stops old media for another authority', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me.mockImplementation(async (session) => ({ ok: true, data: { ...ACCESS, principalIds: [session.principalId!] }, meta: {} }));
    const stop = jest.spyOn(NativeLiveGridPlaybackPool.prototype, 'stopAll');
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    fireEvent.press(view.getByText('More'));
    fireEvent.press(await view.findByRole('button', { name: 'Settings' }));
    expect(await view.findByLabelText(/Theme,/)).toBeTruthy();
    const renewed = { ...SESSION, accessToken: 'renewed-fixture-access', refreshToken: 'renewed-fixture-refresh' };
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({ status: 'authenticated', session: renewed, source: 'refreshed' });
    await act(async () => { environment.appState.emit('active'); });
    await waitFor(() => expect(environment.api.me).toHaveBeenLastCalledWith(renewed));
    expect(await view.findByLabelText(/Theme,/)).toBeTruthy();
    expect(stop).not.toHaveBeenCalled();
    const other = { ...renewed, tenantId: 'tenant-b', principalId: 'user-b', deviceId: 'device-b', sessionId: 'session-b' };
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({ status: 'authenticated', session: other, source: 'stored' });
    await act(async () => { environment.appState.emit('active'); });
    await waitFor(() => expect(environment.api.me).toHaveBeenLastCalledWith(other));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByLabelText(/Theme,/)).toBeNull();
    expect(stop).toHaveBeenCalled();
    view.unmount();
    stop.mockRestore();
  });
});
