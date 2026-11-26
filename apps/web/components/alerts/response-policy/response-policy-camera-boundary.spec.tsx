/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useFiltersStore } from '@/store/filters';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('react/jsx-runtime', () => jest.requireActual(require.resolve('react/jsx-runtime', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
let mockSearch = '';
jest.mock('next/navigation', () => ({ usePathname: () => '/en/alerts', useSearchParams: () => new URLSearchParams(mockSearch) }));
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: null }) }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'policy-only:session' }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => ({ access: { roles: ['viewer'], permissions: ['alerts.response_policies.read'], scopedPermissions: [] }, loading: false, error: null }) }));
jest.mock('@/lib/pwa/indexed-db', () => ({ getKv: async () => null, setKv: async () => {}, deleteKv: async () => {} }));
jest.mock('@/i18n/navigation', () => ({ Link: ({ children, href }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a href={href}>{children}</a> }));
const mockWorkspace = jest.fn((_props: { registryId: string; available: boolean }) => <p>Scoped workspace</p>);
jest.mock('./response-policy-camera-workspace', () => ({ ResponsePolicyCameraWorkspace: (props: { registryId: string; available: boolean }) => mockWorkspace(props) }));

let ResponsePolicyCameraPage: typeof import('./response-policy-camera-page').ResponsePolicyCameraPage;
let useGlobalSiteOptionsSync: typeof import('@/hooks/use-global-site-options').useGlobalSiteOptionsSync;
const previousRegistryFlag = process.env.NEXT_PUBLIC_USE_CAMERA_REGISTRY;
beforeAll(() => {
  process.env.NEXT_PUBLIC_USE_CAMERA_REGISTRY = 'on';
  ({ ResponsePolicyCameraPage } = require('./response-policy-camera-page'));
  ({ useGlobalSiteOptionsSync } = require('@/hooks/use-global-site-options'));
});
afterAll(() => {
  if (previousRegistryFlag === undefined) delete process.env.NEXT_PUBLIC_USE_CAMERA_REGISTRY;
  else process.env.NEXT_PUBLIC_USE_CAMERA_REGISTRY = previousRegistryFlag;
});

it('uses only the policy-scoped feed for a policy-only actor and selects an authorized named camera', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const previous = global.fetch;
  const fetch = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({ ok: true, status: 200,
    json: async () => ({ data: { items: [{ registryId: 'camera', name: 'Entrance', siteId: 'site-a' }], nextCursor: null }, runtimeAvailable: false }) } as Response));
  global.fetch = fetch;
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    mockSearch = 'siteId=site-a';
    useFiltersStore.getState().setSiteAuthority('policy-only:session', [{ id: 'site-a', name: 'Site A', registered: true }], true);
    await act(async () => root.render(<ResponsePolicyCameraPage />));
    expect(fetch).toHaveBeenCalledWith('/web-api/alerts/response-policies/cameras', expect.objectContaining({ method: 'POST', body: JSON.stringify({ limit: 10 }) }));
    expect(fetch.mock.calls.every(([url]) => url === '/web-api/alerts/response-policies/cameras')).toBe(true);
    const select = host.querySelector('select')!;
    expect(select.textContent).toContain('Entrance');
    await act(async () => { select.value = 'camera'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mockWorkspace).toHaveBeenCalledWith({ registryId: 'camera', available: true });
  } finally { await act(async () => root.unmount()); global.fetch = previous; mockWorkspace.mockClear(); mockSearch = ''; useFiltersStore.getState().resetSiteFilter(); }
});

it('reports a denied policy-scoped feed as unavailable rather than an empty page', async () => {
  const previous = global.fetch;
  global.fetch = jest.fn(async () => ({ ok: false, status: 403 } as Response));
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<ResponsePolicyCameraPage />));
    expect(host.textContent).toContain('The authorized camera list is unavailable.');
    expect(host.textContent).not.toContain('No cameras for this site on the current page.');
    expect(host.querySelector('select')).toBeNull();
    expect(mockWorkspace).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); global.fetch = previous; mockSearch = ''; useFiltersStore.getState().resetSiteFilter(); }
});

it('restarts at the first page after a stale cursor is denied', async () => {
  const previous = global.fetch;
  const response = (items: Array<{ registryId: string; name: string; siteId: string }>, nextCursor: string | null) =>
    ({ ok: true, status: 200, json: async () => ({ data: { items, nextCursor }, runtimeAvailable: false }) } as Response);
  const fetch = jest.fn()
    .mockResolvedValueOnce(response([{ registryId: 'old', name: 'Old entrance', siteId: 'site-a' }], 'stale-cursor'))
    .mockResolvedValueOnce({ ok: false, status: 403 } as Response)
    .mockResolvedValueOnce(response([{ registryId: 'new', name: 'New entrance', siteId: 'site-a' }], null));
  global.fetch = fetch;
  const host = document.createElement('div'); const root = createRoot(host);
  const button = (label: string) => Array.from(host.querySelectorAll('button')).find((item) => item.textContent === label)!;
  try {
    await act(async () => root.render(<ResponsePolicyCameraPage />));
    await act(async () => button('Next').click());
    expect(host.textContent).toContain('The authorized camera list is unavailable.');
    expect(host.textContent).not.toContain('No cameras for this site on the current page.');
    await act(async () => button('Retry').click());
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[1][1].body).toBe(JSON.stringify({ limit: 10, cursor: 'stale-cursor' }));
    expect(fetch.mock.calls[2][1].body).toBe(JSON.stringify({ limit: 10 }));
    const select = host.querySelector('select')!;
    expect(select.textContent).toContain('New entrance');
    await act(async () => { select.value = 'new'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mockWorkspace).toHaveBeenCalledWith({ registryId: 'new', available: true });
  } finally { await act(async () => root.unmount()); global.fetch = previous; mockWorkspace.mockClear(); mockSearch = ''; useFiltersStore.getState().resetSiteFilter(); }
});

it.each(['', 'siteId=all'])('uses the owner feed for all authorized cameras without global site authority (%s)', async (search) => {
  const previous = global.fetch; mockSearch = search; useFiltersStore.getState().resetSiteFilter();
  const fetch = jest.fn(async (input: RequestInfo | URL) => String(input) === '/web-api/alerts/response-policies/cameras'
    ? ({ ok: true, status: 200, json: async () => ({ data: { items: [{ registryId: 'camera', name: 'Entrance', siteId: 'site-a' }], nextCursor: null }, runtimeAvailable: false }) } as Response)
    : ({ ok: false, status: 403, text: async () => 'Forbidden' } as Response));
  global.fetch = fetch;
  function ShellSiteSync() { useGlobalSiteOptionsSync(); return null; }
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<><ShellSiteSync /><ResponsePolicyCameraPage /></>));
    expect(fetch.mock.calls.some(([url]) => url === '/web-api/sites')).toBe(true);
    expect(fetch.mock.calls.some(([url]) => url === '/web-api/cameras/registry')).toBe(true);
    expect(fetch.mock.calls.some(([url]) => url === '/web-api/alerts/response-policies/cameras')).toBe(true);
    expect(host.textContent).toContain('All cameras you can access');
    expect(host.textContent).toContain('Entrance');
  } finally { await act(async () => root.unmount()); global.fetch = previous; mockSearch = ''; useFiltersStore.getState().resetSiteFilter(); }
});

it('does not request the owner feed for an unverified specific site', async () => {
  const previous = global.fetch; mockSearch = 'siteId=unverified'; useFiltersStore.getState().resetSiteFilter();
  const fetch = jest.fn(async (_input: RequestInfo | URL) => ({ ok: false, status: 403, text: async () => 'Forbidden' } as Response));
  global.fetch = fetch;
  function ShellSiteSync() { useGlobalSiteOptionsSync(); return null; }
  const host = document.createElement('div'); const root = createRoot(host);
  try {
    await act(async () => root.render(<><ShellSiteSync /><ResponsePolicyCameraPage /></>));
    expect(fetch.mock.calls.some(([url]) => url === '/web-api/alerts/response-policies/cameras')).toBe(false);
    expect(host.textContent).toContain('unavailable for your current access');
  } finally { await act(async () => root.unmount()); global.fetch = previous; mockSearch = ''; useFiltersStore.getState().resetSiteFilter(); }
});
