jest.mock('next-auth/react', () => ({
  signOut: jest.fn(),
}));

jest.mock('@/lib/pwa/indexed-db', () => ({
  clearPwaStorage: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/live/media-cache', () => ({ resetLiveMedia: jest.fn() }));

import { signOut } from 'next-auth/react';
import { performLogout } from './logout';
import { resetLiveMedia } from './live/media-cache';
import { PWA_CLEAR_RUNTIME_CACHE, PWA_SHELL_CACHE, PWA_STATIC_CACHE } from './pwa/cache-names';

describe('logout helper', () => {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  const originalLocalStorage = globalThis.localStorage;
  const originalSessionStorage = globalThis.sessionStorage;
  const originalCaches = globalThis.caches;
  const originalNavigator = globalThis.navigator;
  const originalEnv = process.env;

  afterEach(() => {
    jest.resetAllMocks();
    setGlobal('document', originalDocument);
    setGlobal('window', originalWindow);
    setGlobal('localStorage', originalLocalStorage);
    setGlobal('sessionStorage', originalSessionStorage);
    setGlobal('caches', originalCaches);
    setGlobal('navigator', originalNavigator);
    process.env = originalEnv;
  });

  it.each([false, true])('uses Keycloak logout and preserves taxonomy drafts only for explicit expiry recovery: %s', async (preserveTaxonomyDraft) => {
    const replace = jest.fn();
    const assign = jest.fn();
    const removeLocal = jest.fn();
    const removeSession = jest.fn();
    const deleteCache = jest.fn().mockResolvedValue(true);
    const postMessage = jest.fn();

    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_DEFAULT_TENANT: 'demo',
      NEXT_PUBLIC_KEYCLOAK_BASE_URL: '/keycloak',
      NEXT_PUBLIC_KEYCLOAK_CLIENT_ID: 'hub-web',
    };

    setGlobal('document', {
      cookie: 'vv_tenant=demo; NEXT_LOCALE=en',
      documentElement: {
        lang: 'en',
      },
    });
    setGlobal('window', {
      location: {
        origin: 'https://hub.localtest.me',
        replace,
        assign,
      },
      setTimeout: jest.fn(() => 1),
      dispatchEvent: jest.fn(),
    });
    setGlobal('localStorage', { removeItem: removeLocal });
    setGlobal('sessionStorage', {
      getItem: jest.fn().mockReturnValue('demo'),
      removeItem: removeSession,
    });
    setGlobal('caches', {
      keys: async () => [PWA_SHELL_CACHE, PWA_STATIC_CACHE, 'veyviz-pwa-static-v9', 'other'],
      delete: deleteCache,
    });
    setGlobal('navigator', {
      serviceWorker: {
        getRegistrations: async () => [{ active: { postMessage } }],
      },
    });

    await performLogout({
      tenant: 'demo',
      idToken: 'id-token',
      preserveTaxonomyDraft,
    });

    expect(signOut).toHaveBeenCalledWith({ redirect: false });
    expect(resetLiveMedia).toHaveBeenCalledTimes(1);
    expect(jest.mocked(resetLiveMedia).mock.invocationCallOrder[0])
      .toBeLessThan(jest.mocked(signOut).mock.invocationCallOrder[0]);
    expect(removeLocal).toHaveBeenCalledWith('veyviz:alerts:last-url:demo');
    expect(removeSession).toHaveBeenCalledWith('veyviz:alerts:active-tenant');
    expect(deleteCache.mock.calls.map(([name]) => name)).toEqual([PWA_STATIC_CACHE, 'veyviz-pwa-static-v9']);
    expect(postMessage).toHaveBeenCalledWith({ type: PWA_CLEAR_RUNTIME_CACHE });
    if (preserveTaxonomyDraft) expect(removeSession).not.toHaveBeenCalledWith('veyviz:settings:taxonomy-draft:v1');
    else expect(removeSession).toHaveBeenCalledWith('veyviz:settings:taxonomy-draft:v1');
    expect(replace).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledTimes(1);

    const logoutUrl = new URL(assign.mock.calls[0][0]);
    expect(logoutUrl.origin).toBe('https://hub.localtest.me');
    expect(logoutUrl.pathname).toBe('/keycloak/realms/demo/protocol/openid-connect/logout');
    expect(logoutUrl.searchParams.get('client_id')).toBe('hub-web');
    expect(logoutUrl.searchParams.get('id_token_hint')).toBe('id-token');
    expect(logoutUrl.searchParams.get('post_logout_redirect_uri')).toBe(
      'https://hub.localtest.me/en/login',
    );
  });

  it('falls back to product Keycloak defaults when public build env values are empty', async () => {
    const assign = jest.fn();

    process.env = {
      ...originalEnv,
      NEXT_PUBLIC_KEYCLOAK_BASE_URL: '',
      NEXT_PUBLIC_KEYCLOAK_CLIENT_ID: '',
    };

    setGlobal('document', {
      cookie: 'vv_tenant=demo; NEXT_LOCALE=en',
      documentElement: {
        lang: 'en',
      },
    });
    setGlobal('window', {
      location: {
        origin: 'https://hub.localtest.me',
        replace: jest.fn(),
        assign,
      },
      setTimeout: jest.fn(() => 1),
      dispatchEvent: jest.fn(),
    });
    setGlobal('localStorage', { removeItem: jest.fn() });
    setGlobal('sessionStorage', { removeItem: jest.fn() });

    await performLogout({
      tenant: 'demo',
      idToken: 'id-token',
    });

    const logoutUrl = new URL(assign.mock.calls[0][0]);
    expect(logoutUrl.pathname).toBe('/keycloak/realms/demo/protocol/openid-connect/logout');
    expect(logoutUrl.searchParams.get('client_id')).toBe('hub-web');
  });

  it('lets the legal acceptance page sign out to the localized login route', async () => {
    const replace = jest.fn();
    const removeLocal = jest.fn();
    const removeSession = jest.fn();

    setGlobal('document', {
      cookie: 'vv_tenant=demo; NEXT_LOCALE=en',
      documentElement: {
        lang: 'en',
      },
    });
    setGlobal('window', {
      location: {
        origin: 'https://hub.localtest.me',
        replace,
        assign: jest.fn(),
      },
      setTimeout: jest.fn(() => 1),
      dispatchEvent: jest.fn(),
    });
    setGlobal('localStorage', { removeItem: removeLocal });
    setGlobal('sessionStorage', { removeItem: removeSession });

    await performLogout({
      tenant: 'demo',
      idToken: 'id-token',
      skipLocalSignOutRequest: true,
      useKeycloakLogout: false,
    });

    expect(signOut).not.toHaveBeenCalled();
    expect(removeLocal).toHaveBeenCalledWith('vv_force_login');
    expect(removeSession).toHaveBeenCalledWith('veyviz-analytics-persistence');
    expect(removeSession).toHaveBeenCalledWith('veyviz:settings:taxonomy-draft:v1');
    expect(replace).toHaveBeenCalledWith('https://hub.localtest.me/en/login');
  });

  it('keeps expiry details for local fallback but sends only the path to Keycloak', async () => {
    const replace = jest.fn();
    const assign = jest.fn();
    setGlobal('document', { cookie: 'vv_tenant=demo', documentElement: { lang: 'en' } });
    setGlobal('window', {
      location: { origin: 'https://hub.localtest.me', replace, assign },
      setTimeout: jest.fn(() => 1),
      dispatchEvent: jest.fn(),
    });
    setGlobal('localStorage', { removeItem: jest.fn() });
    setGlobal('sessionStorage', { getItem: jest.fn(), removeItem: jest.fn(), setItem: jest.fn() });

    await performLogout({
      tenant: 'demo',
      idToken: 'id-token',
      redirectTo: '/login?error=SessionExpired#expired',
    });

    expect(new URL(assign.mock.calls[0][0]).searchParams.get('post_logout_redirect_uri')).toBe(
      'https://hub.localtest.me/en/login',
    );
    expect(sessionStorage.setItem).toHaveBeenCalledWith('vv_session_expired_notice', '1');

    const destination = '/en/recordings?cameraId=camera-1#playback';
    await performLogout({
      tenant: 'demo',
      idToken: 'id-token',
      redirectTo: '/login?error=SessionExpired&callbackUrl=' + encodeURIComponent(destination),
    });
    expect(new URL(assign.mock.calls[1][0]).searchParams.get('post_logout_redirect_uri')).toBe(
      'https://hub.localtest.me/en/login',
    );
    expect(sessionStorage.setItem).toHaveBeenLastCalledWith('vv_session_expired_notice', destination);

    const callbackUrl = '/login?callbackUrl=%2Fen%2Fdrawing%3FsiteId%3Dsite-a';
    await performLogout({ tenant: 'demo', idToken: 'id-token', redirectTo: callbackUrl });
    expect(new URL(assign.mock.calls[2][0]).searchParams.get('post_logout_redirect_uri')).toBe(
      'https://hub.localtest.me/en/login?callbackUrl=%2Fen%2Fdrawing%3FsiteId%3Dsite-a',
    );

    setGlobal('localStorage', { removeItem: () => { throw new Error('storage blocked'); } });
    setGlobal('sessionStorage', { removeItem: () => { throw new Error('storage blocked'); } });
    await performLogout({
      tenant: 'demo',
      redirectTo: '/login?error=SessionExpired#expired',
      useKeycloakLogout: false,
    });
    expect(replace).toHaveBeenCalledWith(
      'https://hub.localtest.me/en/login?error=SessionExpired#expired',
    );
  });
});

function setGlobal(
  name: 'document' | 'window' | 'localStorage' | 'sessionStorage' | 'caches' | 'navigator',
  value: unknown,
) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value,
  });
}
