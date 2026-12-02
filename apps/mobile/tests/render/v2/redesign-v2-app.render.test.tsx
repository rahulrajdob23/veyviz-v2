import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import React from 'react';
import { AccessibilityInfo, Alert, AppState, RefreshControl, StyleSheet, type AppStateStatus } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { ScreenStackItem } from 'react-native-screens';

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { ACCOUNT_CONTEXT_KEY } from '../../../src/redesign-v2/auth/authAccount';
import type { VeyvizApiPorts } from '../../../src/services/veyvizPorts';
import type { NativeSessionRefreshResult } from '../../../src/services/mobileSessionRuntime';
import { ACCESS, HOME_HEADER_NAME, SESSION, createEnvironment } from './authControllerHarness';
import * as serviceContext from '../../../src/redesign-v2/state/ServicesContext';

// The account circle in the Home header opens the sheet, but only once the app knows there
// is more than one business to switch between - which arrives from discovery a moment after
// Home does.
//
// Fingerprint unlock is switched on after the app has launched rather than before it,
// because this harness has no sensor: a launch that believes it is enrolled cannot reach
// Home at all. Switching it on afterwards is also the truer test - it is what a trip to
// Settings does, and reading the store at the moment of the tap is the behaviour under test.
async function openAccountSheet({ fingerprintEnrolled = false, bottomInset = 0 } = {}) {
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
  // A Modal draws in its own native window and gets none of the app's safe-area
  // padding, so the sheet has to take the gesture-bar inset itself. Supplied
  // here the way a phone with a gesture bar supplies it.
  const view = render(
    <SafeAreaInsetsContext.Provider value={{ top: 0, bottom: bottomInset, left: 0, right: 0 }}>
      <RedesignV2App auth={environment.dependencies} scheme={'dark'} />
    </SafeAreaInsetsContext.Provider>,
  );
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
  it('uses workspace inventory at startup and asks again when Home refreshes', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    await view.findByRole('header', { name: HOME_HEADER_NAME });
    await waitFor(() => expect(environment.api.getAlertAggregate).toHaveBeenCalled());
    expect(environment.api.listSites).toHaveBeenCalledTimes(1);
    expect(environment.api.listZones).toHaveBeenCalledTimes(1);
    expect(environment.api.getCameras).toHaveBeenCalledTimes(1);
    await act(async () => { view.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    await waitFor(() => expect(environment.api.getCameras).toHaveBeenCalledTimes(2));
    expect(environment.api.listSites).toHaveBeenCalledTimes(2);
    expect(environment.api.listZones).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it.each([true, false])('English shell preserves scoped camera naming and registry availability %s', async (available) => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.getCameras.mockResolvedValue(available ? { ok: true, data: [
      { id: 'registry-a', cameraId: 'registry-b', name: 'Other camera' },
      { id: 'registry-b', cameraId: 'local-code', name: '  camera_code-01  ' },
      { id: 'denied', name: 'Private camera', permitted: false },
    ], meta: { completeness: 'complete' } } as never : {
      ok: false, error: { status: 503, message: 'Unavailable', retryable: true }, meta: {},
    } as never);
    let names: serviceContext.ServiceNameMaps | undefined;
    const Provider = serviceContext.ServicesProvider;
    const capture = jest.spyOn(serviceContext, 'ServicesProvider').mockImplementation((props) => {
      names = props.value.names;
      return <Provider {...props} />;
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme="dark" />);
    try {
      await view.findByRole('header', { name: HOME_HEADER_NAME });
      expect(names?.cameraInventoryAvailable).toBe(available);
      expect(names?.camera.get('registry-b')).toBe(available ? '  camera_code-01  ' : undefined);
      expect(names?.camera.get('local-code')).toBe(available ? '  camera_code-01  ' : undefined);
      expect(names?.camera.get('denied')).toBeUndefined();
    } finally {
      view.unmount();
      capture.mockRestore();
    }
  });

  it('restores the selected tab and Settings detail after renewal of the same session', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    fireEvent.press(view.getByText('More'));
    fireEvent.press(await view.findByRole('button', { name: 'Settings' }));
    expect(await view.findByLabelText(/Theme,/)).toBeTruthy();

    const renewed = { ...SESSION, accessToken: 'renewed-access', refreshToken: 'renewed-refresh' };
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({
      status: 'authenticated', session: renewed, source: 'refreshed',
    });
    await act(async () => { environment.appState.emit('active'); });
    await waitFor(() => expect(environment.api.me).toHaveBeenLastCalledWith(renewed));
    expect(await view.findByLabelText(/Theme,/)).toBeTruthy();
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    view.unmount();
  });

  it('does not restore the previous detail for a different principal or tenant', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    fireEvent.press(view.getByText('More'));
    fireEvent.press(await view.findByRole('button', { name: 'Settings' }));
    expect(await view.findByLabelText(/Theme,/)).toBeTruthy();

    const replacement = { ...SESSION, accessToken: 'other-access', principalId: 'user-b', tenantId: 'tenant-b' };
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({
      status: 'authenticated', session: replacement, source: 'stored',
    });
    await act(async () => { environment.appState.emit('active'); });
    await waitFor(() => expect(environment.api.me).toHaveBeenLastCalledWith(replacement));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByLabelText(/Theme,/)).toBeNull();
    view.unmount();
  });

  it('does not restore a report route after the same session loses report access', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    fireEvent.press(view.getByText('More'));
    fireEvent.press(await view.findByRole('button', { name: 'Reports' }));
    expect(await view.findByText('No reports yet')).toBeTruthy();

    const renewed = { ...SESSION, accessToken: 'limited-access' };
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({
      status: 'authenticated', session: renewed, source: 'refreshed',
    });
    environment.api.me.mockResolvedValueOnce({
      ok: true,
      data: { ...ACCESS, permissions: ['camera.streams.read'] },
      meta: {},
    });
    await act(async () => { environment.appState.emit('active'); });
    await waitFor(() => expect(environment.api.me).toHaveBeenLastCalledWith(renewed));
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.queryByText('No reports yet')).toBeNull();
    view.unmount();
  });

  it('a superseded 401 refresh failure cannot request password reauthentication for the replacement session', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const replacement = { ...SESSION, accessToken: 'replacement-access', refreshToken: 'replacement-refresh', sessionId: 'session-b', principalId: 'user-b' };
    jest.spyOn(environment.dependencies.api!, 'me')
      .mockResolvedValueOnce({ ok: true, data: ACCESS, meta: {} })
      .mockResolvedValueOnce({ ok: false, error: { code: 'HTTP_401', message: 'Expired access', status: 401, retryable: false }, meta: {} });
    let finishRefresh!: (result: NativeSessionRefreshResult) => void;
    const refresh = jest.spyOn(environment.sessions, 'refreshStoredSession').mockImplementationOnce(
      () => new Promise<NativeSessionRefreshResult>((resolve) => { finishRefresh = resolve; }),
    );
    const clear = jest.spyOn(environment.sessions, 'clearLocalState');
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockImplementationOnce(async () => {
      await environment.sessions.saveSession(replacement);
      return { status: 'authenticated', session: replacement, source: 'stored' };
    });
    await act(async () => { environment.appState.emit('active'); });
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(environment.api.me).toHaveBeenLastCalledWith(replacement);
    await act(async () => {
      finishRefresh({ ok: false, error: { code: 'HTTP_503', message: 'Refresh unavailable', status: 503, retryable: true }, meta: {} });
    });
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(clear).not.toHaveBeenCalled();
    expect(await environment.sessions.loadSession()).toEqual(replacement);
    view.unmount();
  });

  it.each([403, 503])('withholds previous account capabilities while replacement /me is pending or fails with %s', async (status) => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    expect(view.getByText('Live')).toBeTruthy();
    const replacement = { ...SESSION, accessToken: 'replacement-access', principalId: 'user-b', sessionId: 'session-b' };
    jest.spyOn(environment.sessions, 'bootstrapForForeground').mockResolvedValueOnce({
      status: 'authenticated', session: replacement, source: 'refreshed',
    });
    type AccessResult = Awaited<ReturnType<VeyvizApiPorts['me']>>;
    let finish!: (result: AccessResult) => void;
    jest.spyOn(environment.dependencies.api!, 'me').mockImplementationOnce(
      () => new Promise<AccessResult>((resolve) => { finish = resolve; }),
    );
    await act(async () => { environment.appState.emit('active'); });
    await waitFor(() => expect(environment.api.me).toHaveBeenLastCalledWith(replacement));
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    expect(view.queryByText('Live')).toBeNull();
    await act(async () => {
      finish({ ok: false, error: { code: `HTTP_${status}`, message: 'Account unavailable', retryable: status === 503, status }, meta: {} });
    });
    expect(await view.findByText(status === 403 ? 'No mobile access' : 'Unable to load your account')).toBeTruthy();
    expect(view.queryByText('Live')).toBeNull();
    view.unmount();
  });

  it.each([404, 503, 403, 'no-grants'] as const)('can switch accounts after bootstrap returns %s, including with a late foreground response', async (status) => {
    const environment = await createEnvironment({ storedSession: true });
    jest.spyOn(environment.dependencies.api!, 'me').mockResolvedValue(status === 'no-grants'
      ? { ok: true, data: { ...ACCESS, permissions: [], scopedPermissions: [] }, meta: {} }
      : { ok: false, error: { code: `HTTP_${status}`, message: 'Account unavailable', retryable: status === 503, status }, meta: {} });
    const confirmation = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    const title = status === 403 || status === 'no-grants' ? 'No mobile access' : 'Unable to load your account';
    try {
      expect(await view.findByText(title)).toBeTruthy();
      const requests = environment.api.me.mock.calls.length;
      fireEvent.press(view.getByRole('button', { name: status === 403 || status === 'no-grants' ? 'Check access again' : 'Try again' }));
      await waitFor(() => expect(environment.api.me).toHaveBeenCalledTimes(requests + 1));
      expect(await view.findByText(title)).toBeTruthy();

      let finish!: (value: Awaited<ReturnType<typeof environment.sessions.bootstrapForForeground>>) => void;
      const checking = jest.spyOn(environment.sessions, 'bootstrapForForeground').mockImplementationOnce(
        () => new Promise((resolve) => { finish = resolve; }),
      );
      await act(async () => { environment.appState.emit('active'); });
      await waitFor(() => expect(checking).toHaveBeenCalledTimes(1));
      fireEvent.press(view.getByRole('button', { name: 'Switch account' }));
      await waitFor(() => expect(confirmation).toHaveBeenCalledWith('Switch account?', expect.any(String), expect.any(Array)));
      expect(view.queryByText('Welcome back')).toBeNull();
      const confirm = confirmation.mock.calls.at(-1)?.[2]?.find((option) => option.text === 'Switch');
      expect(confirm).toBeTruthy();
      await act(async () => { confirm!.onPress!(); });

      expect(await view.findByText('Welcome back')).toBeTruthy();
      await waitFor(async () => {
        expect(await environment.sessions.loadSession()).toBeNull();
        expect(environment.secureStore.values.has(ACCOUNT_CONTEXT_KEY)).toBe(false);
      });
      expect(environment.api.logout).toHaveBeenCalledWith(SESSION);
      await act(async () => { finish({ status: 'authenticated', session: SESSION, source: 'stored' }); });
      expect(view.getByText('Welcome back')).toBeTruthy();
      expect(view.queryByText(title)).toBeNull();
      expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull();
    } finally {
      view.unmount();
      confirmation.mockRestore();
    }
    const relaunched = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);
    expect(await relaunched.findByText('Welcome back')).toBeTruthy();
    expect(relaunched.queryByText(title)).toBeNull();
    relaunched.unmount();
  });

  it('keeps the selected tab inside the available parent height after a viewport change', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    const tabsFrame = () =>
      view.UNSAFE_getAllByType(ScreenStackItem).find((item) =>
        item.props.screenId?.startsWith('Tabs-'),
      )!;
    const routeKey = tabsFrame().props.screenId;
    const accountRequests = environment.api.me.mock.calls.length;

    fireEvent(view.getByTestId('navigation-viewport'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 360, height: 720 } },
    });
    expect(StyleSheet.flatten(view.getByTestId('tabs-content-frame').props.style).height).toBe(720);
    expect(view.getByTestId('tabs-content-frame').props.collapsable).toBe(false);
    fireEvent.press(view.getByText('Live'));
    expect(await view.findByText('Search cameras or sites')).toBeTruthy();

    fireEvent(view.getByTestId('navigation-viewport'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 0, width: 720, height: 360 } },
    });
    expect(StyleSheet.flatten(view.getByTestId('tabs-content-frame').props.style).height).toBe(360);
    expect(tabsFrame().props.screenId).toBe(routeKey);
    expect(view.getByText('Search cameras or sites')).toBeTruthy();
    expect(environment.api.me).toHaveBeenCalledTimes(accountRequests);
  });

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

    expect(await view.findByText(/Veyviz unlock will be turned off/)).toBeTruthy();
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
    expect(title).toBe('Switch business?');
    expect(message).toContain('you will need its password');
    expect(message).not.toContain('ingerprint');
    // The tap alone changed nothing - the owner is still where they were.
    expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();

    buttons?.find((button) => button.text === 'Switch')?.onPress?.();
    await waitFor(() => expect(view.queryByRole('header', { name: HOME_HEADER_NAME })).toBeNull());

    alertSpy.mockRestore();
  });

  it('ignores a business confirmation left open when the app backgrounds', async () => {
    const listeners: Array<(state: AppStateStatus) => void> = [];
    const appStateMock = AppState.addEventListener as jest.Mock;
    const originalSubscribe = appStateMock.getMockImplementation();
    appStateMock.mockImplementation((type, listener) => {
      if (type === 'change') listeners.push(listener as (state: AppStateStatus) => void);
      return originalSubscribe?.(type, listener) ?? { remove: jest.fn() };
    });
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    try {
      const { environment, view } = await openAccountSheet();
      fireEvent.press(view.getByLabelText('Mehta Group'));
      const buttons = alertSpy.mock.calls[0][2];
      await act(async () => { listeners.forEach((listener) => listener('background')); });
      await act(async () => { buttons?.find((button) => button.text === 'Switch')?.onPress?.(); });
      expect(environment.api.logout).not.toHaveBeenCalled();
      view.unmount();
    } finally {
      alertSpy.mockRestore();
      if (originalSubscribe) appStateMock.mockImplementation(originalSubscribe);
      else appStateMock.mockReset();
    }
  });

  // The dimmed area behind the sheet used to be the sheet's parent, and a labelled
  // Pressable groups everything inside it into a single element - so a screen-reader
  // owner heard the whole account sheet announced as one button called "Close account"
  // and could reach neither the other business nor Sign out.
  it('leaves the account sheet operable to a screen reader instead of one Close button', async () => {
    const { view } = await openAccountSheet();
    // The sheet is a sibling of the dimmed area, never inside it.
    expect(within(view.getByLabelText('Close account')).queryByTestId('account-sheet')).toBeNull();
    expect(view.getByTestId('account-sheet')).toBeTruthy();
    expect(view.getByLabelText('Mehta Group')).toBeTruthy();
    expect(view.getByText('Sign out')).toBeTruthy();
  });

  // The sign-out question and its two answers sit below the list of businesses,
  // outside it, so they stay under the thumb. At the phone's largest text
  // setting that block alone is taller than the sheet, and "Stay signed in" was
  // pushed past the bottom edge with nothing to drag - leaving agreeing to sign
  // out as the only reachable answer to a question about signing out.
  it('keeps both answers to the sign-out question reachable however tall they get', async () => {
    const { view } = await openAccountSheet({ fingerprintEnrolled: true });

    fireEvent.press(view.getByText('Sign out'));
    expect(await view.findByText(/Veyviz unlock will be turned off/)).toBeTruthy();

    const actions = view.getByTestId('account-sheet-actions');
    // A ScrollView, so a block taller than the space left can still be dragged.
    // contentContainerStyle exists on nothing else.
    expect(actions.props.contentContainerStyle).toBeDefined();
    expect(StyleSheet.flatten(actions.props.style).flexShrink).toBe(1);
    expect(within(actions).getByText('Yes, sign out')).toBeTruthy();
    expect(within(actions).getByText('Stay signed in')).toBeTruthy();
  });

  // The sheet is a Modal: it draws in its own native window and inherits none of
  // the app's safe-area padding, so "Sign out" sat inside the Android gesture
  // strip where a press either misses or triggers a system swipe.
  it('keeps the sheet clear of the phone gesture bar', async () => {
    const { view } = await openAccountSheet({ bottomInset: 34 });
    const sheet = StyleSheet.flatten(view.getByTestId('account-sheet').props.style);
    expect(sheet.paddingBottom).toBeGreaterThanOrEqual(34);
  });

  // accessibilityLiveRegion is an Android-only property and iOS gives the
  // "alert" role no VoiceOver trait, so on an iPhone one button silently became
  // two and nothing was said about what signing out costs.
  it('speaks what signing out costs where a live region alone says nothing', async () => {
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => undefined);
    const { view } = await openAccountSheet({ fingerprintEnrolled: true });

    fireEvent.press(view.getByText('Sign out'));
    await view.findByText(/Veyviz unlock will be turned off/);

    expect(announce).toHaveBeenCalledWith(
      expect.stringContaining('Veyviz unlock will be turned off'),
    );
    announce.mockRestore();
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
