/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { AuthenticatedLifetime } from './authenticated-lifetime';
import { AUTHENTICATED_SCOPE_CHANGED_EVENT } from '@/lib/authenticated-scope';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope: string | null = 'tenant-a/user-a/session-a';
const mockInstall = jest.fn((_scope: string | null, _locale?: string) => jest.fn());
const mockUpdate = jest.fn();
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('@/lib/authenticated-fetch-adapter', () => ({ installAuthenticatedFetch: (scope: string | null, locale?: string) => mockInstall(scope, locale) }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ update: mockUpdate }) }));
jest.mock('next-intl', () => ({ useLocale: () => 'en', useTranslations: () => (key: string) => key }));

it('installs request binding before child effects and discards local state for every new login', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  let mounted = 0;
  const Child = () => {
    const [value] = React.useState(() => ++mounted);
    React.useEffect(() => { expect(mockInstall).toHaveBeenLastCalledWith(mockScope, 'en'); }, []);
    return <div>{value}</div>;
  };
  try {
    for (const scope of ['tenant-a/user-a/session-a', 'tenant-b/user-a/session-a', 'tenant-b/user-b/session-a', 'tenant-b/user-b/session-b', null]) {
      mockScope = scope;
      await act(async () => { root.render(<AuthenticatedLifetime><Child /></AuthenticatedLifetime>); });
      expect(container.textContent).toBe(String(mounted));
    }
    expect(mounted).toBe(5);
  } finally { await act(async () => root.unmount()); }
});

it('blocks old content and deduplicates session reconciliation on mismatched cookies', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  let resolve!: () => void;
  mockScope = 'tenant-a/user-a/session-a';
  mockUpdate.mockReturnValue(new Promise<void>(done => { resolve = done; }));
  try {
    await act(async () => { root.render(<AuthenticatedLifetime><div>protected</div></AuthenticatedLifetime>); });
    await act(async () => {
      window.dispatchEvent(new Event(AUTHENTICATED_SCOPE_CHANGED_EVENT));
      window.dispatchEvent(new Event(AUTHENTICATED_SCOPE_CHANGED_EVENT));
    });
    expect(container.textContent).not.toContain('protected');
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    mockScope = 'tenant-b/user-b/session-b';
    await act(async () => { resolve(); root.render(<AuthenticatedLifetime><div>new protected</div></AuthenticatedLifetime>); });
    expect(container.textContent).toBe('new protected');
  } finally { await act(async () => root.unmount()); }
});
