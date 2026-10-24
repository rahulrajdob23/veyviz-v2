/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useLocale } from 'next-intl';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { AUTHENTICATED_SCOPE_CHANGED_EVENT, AUTHENTICATED_SCOPE_HEADER } from '@/lib/authenticated-scope';
import { AuthenticatedLifetime } from './authenticated-lifetime';
import { LocaleProvider } from './locale-provider';

// Align the real renderer with web React when the shared install includes mobile React.
jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
let mockScope: string | null = 'tenant-a/user-a/session-a';
let mockLocale = 'en';
const mockUpdate = jest.fn();
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ update: mockUpdate }) }));
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale, useTranslations: () => (key: string) => key,
}));

describe('authenticated lifetime with the real locale provider and request adapter', () => {
  const originalFetch = Object.getOwnPropertyDescriptor(window, 'fetch');
  const originalLanguage = document.documentElement.lang;
  const originalDirection = document.documentElement.dir;
  const nativeFetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    status: 200, ok: true, headers: { get: () => null },
  }) as unknown as Response);
  let root: Root | null;
  let container: HTMLDivElement;
  let instanceCount = 0;

  function Child() {
    const scope = useAuthenticatedScope();
    const locale = useLocale();
    const [instance] = React.useState(() => ++instanceCount);
    React.useLayoutEffect(() => {
      void window.fetch('/web-api/sites', { headers: { 'x-test-caller': 'child-layout' } });
    }, [scope, locale]);
    return <div data-testid="protected-child" data-instance={instance}>protected</div>;
  }

  const tree = (strict = false) => {
    const providers = <LocaleProvider><AuthenticatedLifetime><Child /></AuthenticatedLifetime></LocaleProvider>;
    return strict ? <React.StrictMode>{providers}</React.StrictMode> : providers;
  };
  const render = async (strict = false) => {
    await act(async () => { root!.render(tree(strict)); });
  };
  const expectHeaders = (scope: string, locale: string) => {
    expect(nativeFetch.mock.calls.length).toBeGreaterThan(0);
    for (const [input, init] of nativeFetch.mock.calls) {
      expect(input).toBe('/web-api/sites');
      expect(init?.headers).toEqual(expect.objectContaining({
        [AUTHENTICATED_SCOPE_HEADER]: scope, 'accept-language': locale,
      }));
    }
  };

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mockScope = 'tenant-a/user-a/session-a';
    mockLocale = 'en';
    mockUpdate.mockReset().mockResolvedValue(undefined);
    nativeFetch.mockClear();
    instanceCount = 0;
    Object.defineProperty(window, 'fetch', { configurable: true, writable: true, value: nativeFetch });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    if (root) await act(async () => { root!.unmount(); });
    expect(window.fetch).toBe(nativeFetch);
    container.remove();
    if (originalFetch) Object.defineProperty(window, 'fetch', originalFetch);
    else Reflect.deleteProperty(window, 'fetch');
    document.documentElement.lang = originalLanguage;
    document.documentElement.dir = originalDirection;
  });

  it('installs before child layout requests and keeps a plain A-to-B request bound to B exactly once', async () => {
    await render();
    expectHeaders('tenant-a/user-a/session-a', 'en');
    const oldInstance = container.querySelector('[data-testid="protected-child"]')?.getAttribute('data-instance');
    nativeFetch.mockClear();
    mockScope = 'tenant-b/user-b/session-b';
    await render();
    expectHeaders('tenant-b/user-b/session-b', 'en');
    expect(container.querySelector('[data-testid="protected-child"]')?.getAttribute('data-instance')).not.toBe(oldInstance);
    nativeFetch.mockClear();
    await window.fetch('/web-api/sites');
    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expectHeaders('tenant-b/user-b/session-b', 'en');
  });

  it('updates EN-to-AR document and request locale before locale-driven child requests', async () => {
    await render();
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    nativeFetch.mockClear();
    mockLocale = 'ar';
    await render();
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
    expectHeaders('tenant-a/user-a/session-a', 'ar');
    nativeFetch.mockClear();
    await window.fetch('/web-api/sites');
    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expectHeaders('tenant-a/user-a/session-a', 'ar');
    nativeFetch.mockClear();
    await window.fetch('/web-api/sites', { headers: { 'Accept-Language': 'fr' } });
    expectHeaders('tenant-a/user-a/session-a', 'fr');
  });

  it('survives StrictMode and same-scope reauthentication, then restores the native fetch', async () => {
    let resolveUpdate!: () => void;
    mockUpdate.mockReturnValue(new Promise<void>((resolve) => { resolveUpdate = resolve; }));
    await render(true);
    expectHeaders('tenant-a/user-a/session-a', 'en');
    const oldInstance = container.querySelector('[data-testid="protected-child"]')?.getAttribute('data-instance');
    nativeFetch.mockClear();
    await window.fetch('/web-api/sites');
    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expectHeaders('tenant-a/user-a/session-a', 'en');
    await act(async () => {
      window.dispatchEvent(new Event(AUTHENTICATED_SCOPE_CHANGED_EVENT));
      window.dispatchEvent(new Event(AUTHENTICATED_SCOPE_CHANGED_EVENT));
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="protected-child"]')).toBeNull();
    nativeFetch.mockClear();
    await act(async () => { resolveUpdate(); });
    expectHeaders('tenant-a/user-a/session-a', 'en');
    expect(container.querySelector('[data-testid="protected-child"]')?.getAttribute('data-instance')).not.toBe(oldInstance);
    await act(async () => { root!.unmount(); });
    root = null;
    expect(window.fetch).toBe(nativeFetch);
  });
});
