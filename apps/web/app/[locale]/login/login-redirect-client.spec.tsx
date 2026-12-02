/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import LoginRedirectClient from './login-redirect-client';
import { SESSION_EXPIRED_NOTICE_STORAGE_KEY } from '@/lib/auth/session-recovery';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
}));

it('consumes the session-expired notice once after returning from Keycloak', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.sessionStorage.setItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY, '1');
  const container = document.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(<LoginRedirectClient callbackUrl="/" />);
    });
    expect(container.textContent).toContain('auth.login.errorMessages.SessionExpired');
    expect(window.sessionStorage.getItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY)).toBeNull();

    await act(async () => {
      root.unmount();
    });
    const nextRoot = createRoot(container);
    await act(async () => {
      nextRoot.render(<LoginRedirectClient callbackUrl="/" />);
    });
    expect(container.textContent).not.toContain('auth.login.errorMessages.SessionExpired');
    await act(async () => {
      nextRoot.unmount();
    });
  } finally {
    window.sessionStorage.removeItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY);
  }
});

it('waits for manual sign-in and submits the one-time recovery destination', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const destination = '/ar/recordings?cameraId=camera-1#playback';
  const previousUrl = window.location.href;
  window.history.replaceState(null, '', '/ar/login');
  const previousFetch = globalThis.fetch;
  const fetchCsrf = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ csrfToken: 'test-csrf' }),
  });
  globalThis.fetch = fetchCsrf;
  const submit = jest.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => {});
  window.sessionStorage.setItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY, destination);
  const container = document.createElement('div');
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(<LoginRedirectClient callbackUrl="/" tenant="demo" />);
    });
    expect(fetchCsrf).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY)).toBeNull();
    expect(new URLSearchParams(window.location.search).get('callbackUrl')).toBe(destination);
    const button = Array.from(container.querySelectorAll('button'))
      .find((item) => item.textContent === 'auth.login.continue');
    expect(button).toBeDefined();
    await act(async () => {
      button?.click();
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    });
    expect(submit).toHaveBeenCalledTimes(1);
    const form = submit.mock.instances[0] as HTMLFormElement;
    expect(new FormData(form).get('callbackUrl')).toBe(destination);
  } finally {
    document.querySelector('form[action*="/api/auth/signin/keycloak"]')?.remove();
    submit.mockRestore();
    globalThis.fetch = previousFetch;
    window.history.replaceState(null, '', previousUrl);
    window.sessionStorage.removeItem(SESSION_EXPIRED_NOTICE_STORAGE_KEY);
    await act(async () => root.unmount());
  }
});
