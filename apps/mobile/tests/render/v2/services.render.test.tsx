import { render, waitFor } from '@testing-library/react-native';
import React from 'react';
import { Text } from 'react-native';

import { RedesignV2App } from '../../../src/redesign-v2/RedesignV2App';
import { ThemeProvider } from '../../../src/redesign-v2/design-system/theme';
import {
  CapabilityProvider,
  useCapability,
} from '../../../src/redesign-v2/state/CapabilityContext';
import { resolveAccess } from '../../../src/redesign-v2/state/accessResolution';
import {
  ServicesProvider,
  useServices,
  type Services,
} from '../../../src/redesign-v2/state/ServicesContext';
import { ACCESS, HOME_HEADER_NAME, SESSION, createEnvironment } from './authControllerHarness';

function ServicesProbe() {
  const services = useServices();
  const live = useCapability('live');
  return (
    <>
      <Text>{services.accountLabel}</Text>
      <Text>{services.sites[0]?.name}</Text>
      <Text>{live ? 'Live granted' : 'Live denied'}</Text>
    </>
  );
}

describe('v2 services seam', () => {
  it('provides authenticated identity, names, and resolved capabilities together', () => {
    const value = {
      session: SESSION,
      accountLabel: 'owner@example.com',
      sites: [{ id: 'site-a', name: 'Head office' }],
      access: resolveAccess({
        permissions: ['camera.streams.read'],
        scopedPermissions: [],
      }),
    } as unknown as Services;
    const view = render(
      <ThemeProvider scheme={'dark'}>
        <ServicesProvider value={value}>
          <CapabilityProvider granted={value.access.granted}>
            <ServicesProbe />
          </CapabilityProvider>
        </ServicesProvider>
      </ThemeProvider>,
    );

    expect(view.getByText('owner@example.com')).toBeTruthy();
    expect(view.getByText('Head office')).toBeTruthy();
    expect(view.getByText('Live granted')).toBeTruthy();
  });

  it('RedesignV2App resolves access from api.me instead of holding at loading', async () => {
    const environment = await createEnvironment({ storedSession: true });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByRole('header', { name: HOME_HEADER_NAME })).toBeTruthy();
    await waitFor(() => expect(environment.api.me).toHaveBeenCalledWith(SESSION));
    expect(view.queryByLabelText('Loading')).toBeNull();
  });

  it('renders a 403 as denied without calling it reauthentication', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me
      .mockResolvedValueOnce({ ok: true, data: ACCESS, meta: {} })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'MOBILE_FORBIDDEN',
          message: 'forbidden',
          retryable: false,
          status: 403,
        },
        meta: {},
      });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    expect(await view.findByText('No mobile access')).toBeTruthy();
    expect(view.queryByText('Welcome back')).toBeNull();
  });

  it('routes a 401 to reauthentication instead of rendering denied', async () => {
    const environment = await createEnvironment({ storedSession: true });
    environment.api.me
      .mockResolvedValueOnce({ ok: true, data: ACCESS, meta: {} })
      .mockResolvedValueOnce({
        ok: false,
        error: {
          code: 'MOBILE_UNAUTHORIZED',
          message: 'unauthorized',
          retryable: false,
          status: 401,
        },
        meta: {},
      });
    // The renewal is refused too, so a password really is the only way back in. Left
    // succeeding, the owner would never be interrupted at all - which is the point of
    // renewing first, and is covered on its own in auth-controller.render.test.tsx.
    environment.api.refreshSession.mockResolvedValue({
      ok: false,
      error: {
        code: 'MOBILE_UNAUTHORIZED',
        message: 'unauthorized',
        retryable: false,
        status: 401,
      },
      meta: {},
    });
    const view = render(<RedesignV2App auth={environment.dependencies} scheme={'dark'} />);

    // Reauthentication means the password for the business already on this phone. It used to
    // mean the email screen ("Welcome back"), which threw away everything the app knew.
    expect(await view.findByLabelText('Password')).toBeTruthy();
    expect(view.queryByText('No mobile access')).toBeNull();
    expect(view.queryByText('Welcome back')).toBeNull();
  });
});
