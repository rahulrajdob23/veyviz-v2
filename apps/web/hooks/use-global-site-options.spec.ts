/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useGlobalSiteOptionsSync } from './use-global-site-options';
import { useFiltersStore } from '@/store/filters';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
jest.mock('next-intl', () => ({ useLocale: () => 'en' }));
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => 'owned-login' }));
let mockSiteDenied = false;
jest.mock('@/hooks/use-mock-data', () => ({
  useSites: () => ({ sites: mockSiteDenied ? [] : [{ id: 'configured-key', name: '  configured-key  ' }], loading: false,
    error: mockSiteDenied ? 'Request failed with status 403' : null, updatedAt: mockSiteDenied ? null : 1, stale: false }),
  useInventoryCameras: () => ({ cameras: [
    { site: 'configured-key', permitted: true },
    { site: 'missing-site-name', permitted: true },
    { site: 'denied-site', permitted: false },
  ], registryComplete: true, loading: false, updatedAt: 1, stale: false }),
}));

it('keeps configured names exact, hides missing site IDs and excludes denied cameras from global choices', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement('div'));
  const Probe = () => { useGlobalSiteOptionsSync(); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(useFiltersStore.getState().sites).toEqual([
      { id: 'configured-key', name: '  configured-key  ', registered: true, status: undefined },
      { id: 'missing-site-name', name: 'Site name unavailable', registered: false },
    ]);
  } finally {
    await act(async () => { root.unmount(); });
    useFiltersStore.getState().resetSiteFilter();
  }
});

it('allows an actor with authorized camera inventory even when independent site-list permission is absent', async () => {
  mockSiteDenied = true;
  const root = createRoot(document.createElement('div'));
  const Probe = () => { useGlobalSiteOptionsSync(); return null; };
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(useFiltersStore.getState().authorityReady).toBe(true);
    expect(useFiltersStore.getState().sites.map(site => site.id)).toEqual(['configured-key', 'missing-site-name']);
    expect(useFiltersStore.getState().sites.some(site => site.id === 'denied-site')).toBe(false);
  } finally { mockSiteDenied = false; await act(async () => root.unmount()); useFiltersStore.getState().resetSiteFilter(); }
});
