/** @jest-environment jsdom */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useGlobalSiteScope } from './use-global-site-scope';
import { useFiltersStore } from '@/store/filters';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
let mockSearch = '';
let mockScope: string | null = 'site-scope-session';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(mockSearch) }));

it('synchronizes URL aliases and explicit all with the header without erasing direct-link coordinates', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useFiltersStore.getState().setSiteId('remembered');
  useFiltersStore.getState().setSiteAuthority(mockScope, ['remembered', 'site-b', 'site-c'].map(id => ({id, name:id, registered:true})), true);
  let result: ReturnType<typeof useGlobalSiteScope> | undefined;
  const Probe = () => { result = useGlobalSiteScope(); return null; };
  const root = createRoot(document.createElement('div'));
  try {
    mockSearch = 'site=site-b&cameraId=cam-b&from=10&to=20';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.requestSiteId).toBe('site-b');
    expect(useFiltersStore.getState().siteId).toBe('site-b');
    expect(new URLSearchParams(mockSearch).get('cameraId')).toBe('cam-b');
    mockSearch = 'siteId=all&site=site-b';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result!.requestSiteId).toBeUndefined();
    expect(useFiltersStore.getState().siteId).toBe('all');
    mockSearch = '';
    await act(async () => { useFiltersStore.getState().setSiteId('site-c'); root.render(React.createElement(Probe)); });
    expect(result!.siteId).toBe('site-c');
    expect(result!.hasExplicitSite).toBe(false);
  } finally { await act(async () => { root.unmount(); }); }
});

it('blocks unknown URL sites and hides the previous login catalog before cleanup', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockScope = 'site-scope-a';
  useFiltersStore.getState().setSiteAuthority(mockScope, [{ id: 'owned', name: 'Owned', registered: true }], true);
  mockSearch = 'siteId=foreign';
  let result: ReturnType<typeof useGlobalSiteScope> | undefined;
  const Probe = () => { result = useGlobalSiteScope(); return null; };
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result).toMatchObject({ siteId: 'foreign', requestSiteId: 'foreign', ready: false, invalidSite: true });
    expect(result!.sites.map(site => site.id)).toEqual(['owned']);
    mockScope = 'site-scope-b';
    await act(async () => { root.render(React.createElement(Probe)); });
    expect(result).toMatchObject({ siteId: 'foreign', requestSiteId: 'foreign', ready: false, invalidSite: false });
    expect(result!.sites).toEqual([]);
  } finally { await act(async () => { root.unmount(); }); useFiltersStore.getState().resetSiteFilter(); }
});
