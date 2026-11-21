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
