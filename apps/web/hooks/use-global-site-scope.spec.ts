/** @jest-environment jsdom */
import React, { act } from 'react';
import type { Session } from 'next-auth';
import { buildEffectiveAccessScope, clearEffectiveAccessCache, EFFECTIVE_ACCESS_CACHE_TTL_MS, setEffectiveAccessCache } from '@/components/providers/effective-access-cache';
import type { EffectiveAccessState } from '@/components/providers/effective-access-provider';
import { createRoot } from 'react-dom/client';
import { useGlobalSiteScope } from './use-global-site-scope';
import { useFiltersStore } from '@/store/filters';

jest.mock('react', () => jest.requireActual(require.resolve('react', { paths: [require.resolve('react-dom')] })));
let mockSearch = '';
let mockPathname = '/en/alerts';
let mockSession: Session | null = null;
let mockAccess: EffectiveAccessState = { access: null, loading: false, error: null };
jest.mock('next-auth/react', () => ({ useSession: () => ({ data: mockSession }) }));
jest.mock('@/hooks/use-effective-access', () => ({ useEffectiveAccess: () => mockAccess }));
let mockScope: string | null = 'site-scope-session';
jest.mock('@/hooks/use-authenticated-scope', () => ({ useAuthenticatedScope: () => mockScope }));
jest.mock('next/navigation', () => ({ usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(mockSearch) }));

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


function scopedGuardFixture() {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mockScope = 'guard-session';
  mockSearch = '';
  mockPathname = '/en/alerts';
  mockSession = { expires: '', tenant: 'tenant-a', subject: 'guard-a', sessionHandle: 'login-a' };
  const access = {
    tenant: { realm: 'tenant-a', displayName: 'Tenant A' }, principalType: 'user' as const,
    principalIds: ['guard-a'], roles: ['viewer'], permissions: [],
    scopedPermissions: ['alerts.alerts.read', 'operations.ledger.read'],
  };
  const accessScope = buildEffectiveAccessScope(mockSession);
  setEffectiveAccessCache(accessScope, access);
  mockAccess = { access, loading: false, error: null };
  useFiltersStore.getState().resetSiteFilter();
  useFiltersStore.getState().setSiteAuthority(mockScope, [], false);
  let result: ReturnType<typeof useGlobalSiteScope> | undefined;
  const Probe = () => { result = useGlobalSiteScope(); return null; };
  const root = createRoot(document.createElement('div'));
  return {
    access,
    render: async () => { await act(async () => root.render(React.createElement(Probe))); return result; },
    cleanup: async () => {
      await act(async () => root.unmount());
      useFiltersStore.getState().resetSiteFilter();
      clearEffectiveAccessCache();
      mockSession = null;
      mockAccess = { access: null, loading: false, error: null };
    },
  };
}

it('allows only the unfiltered Alerts and Ledger views for a current camera-scoped guard', async () => {
  const fixture = scopedGuardFixture();
  try {
    expect(await fixture.render()).toMatchObject({ ready: true, siteId: 'all', requestSiteId: undefined, sites: [] });
    expect(useFiltersStore.getState().authorityReady).toBe(false);
    mockPathname = '/ar/operations-ledger';
    mockSearch = 'siteId=all&eventId=ticket-a';
    expect(await fixture.render()).toMatchObject({ ready: true, siteId: 'all', requestSiteId: undefined, sites: [] });
    mockPathname = '/en/inventory';
    expect(await fixture.render()).toMatchObject({ ready: false });
    mockPathname = '/en/alerts/response-policies';
    expect(await fixture.render()).toMatchObject({ ready: false });
    mockPathname = '/en/alerts';
    mockAccess.access = setEffectiveAccessCache(buildEffectiveAccessScope(mockSession!), {
      ...fixture.access, scopedPermissions: ['operations.ledger.read'],
    });
    expect(await fixture.render()).toMatchObject({ ready: false });
  } finally { await fixture.cleanup(); }
});

it('keeps named, malformed, conflicting and remembered sites closed without owner inventory', async () => {
  const fixture = scopedGuardFixture();
  try {
    for (const search of ['siteId=named', 'site=named', 'siteId=', 'siteId=all&site=named', 'siteId=all&siteId=named']) {
      mockSearch = search;
      expect(await fixture.render()).toMatchObject({ ready: false, sites: [] });
    }
    mockSearch = '';
    await act(async () => useFiltersStore.getState().setSiteId('remembered'));
    expect(await fixture.render()).toMatchObject({ ready: false, siteId: 'remembered' });
  } finally { await fixture.cleanup(); }
});

it('does not bypass unavailable inventory grants, a failed IAM read, or a stale login snapshot', async () => {
  const fixture = scopedGuardFixture();
  try {
    const accessScope = buildEffectiveAccessScope(mockSession!);
    for (const grant of ['topology.sites.read', 'camera.registry.read']) {
      mockAccess.access = setEffectiveAccessCache(accessScope, { ...fixture.access, permissions: [grant] });
      expect(await fixture.render()).toMatchObject({ ready: false });
      mockAccess.access = setEffectiveAccessCache(accessScope, {
        ...fixture.access, scopedPermissions: [...fixture.access.scopedPermissions, grant],
      });
      expect(await fixture.render()).toMatchObject({ ready: false });
    }
    mockAccess = { access: setEffectiveAccessCache(accessScope, fixture.access), loading: false, error: 'unavailable' };
    expect(await fixture.render()).toMatchObject({ ready: false });
    mockAccess.error = null;
    mockAccess.access = setEffectiveAccessCache(accessScope, { ...fixture.access, principalIds: ['other-human'] });
    expect(await fixture.render()).toMatchObject({ ready: false });
    mockAccess.access = setEffectiveAccessCache(accessScope, fixture.access);
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + EFFECTIVE_ACCESS_CACHE_TTL_MS + 1);
    try { expect(await fixture.render()).toMatchObject({ ready: false }); }
    finally { clock.mockRestore(); }
    mockSession = { ...mockSession!, sessionHandle: 'different-login' };
    mockScope = 'other-session';
    await act(async () => useFiltersStore.getState().setSiteAuthority(mockScope, [], false));
    expect(await fixture.render()).toMatchObject({ ready: false, sites: [] });
  } finally { await fixture.cleanup(); }
});
