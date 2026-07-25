import React from 'react';
import type { CanonicalPreferences, CanonicalSite } from '@veyviz/mobile-runtime';
import { api } from '../../app/runtime';
import { useMobileSession } from './SessionProvider';

export type MobileScopeState =
  | { status: 'loading'; sites: CanonicalSite[]; siteId: null; error: null }
  | { status: 'ready'; sites: CanonicalSite[]; siteId: string | null; error: null }
  | { status: 'empty'; sites: CanonicalSite[]; siteId: null; error: null }
  | { status: 'error'; sites: CanonicalSite[]; siteId: null; error: string };

export type MobileScopeContextValue = MobileScopeState & {
  refresh(): Promise<void>;
  selectSite(siteId: string): Promise<boolean>;
  clear(): void;
};

const ScopeContext = React.createContext<MobileScopeContextValue | null>(null);

export function ScopeProvider({ children }: { children: React.ReactNode }) {
  const session = useMobileSession();
  const [state, setState] = React.useState<MobileScopeState>({
    status: 'loading',
    sites: [],
    siteId: null,
    error: null,
  });

  const clear = React.useCallback(() => {
    setState({ status: 'empty', sites: [], siteId: null, error: null });
  }, []);

  const refresh = React.useCallback(async () => {
    if (session.status !== 'authenticated') {
      clear();
      return;
    }

    const currentSession = session.session;
    setState({ status: 'loading', sites: [], siteId: null, error: null });
    const [preferencesResult, sitesResult] = await Promise.all([
      api.getPreferences(currentSession),
      api.listSites(currentSession),
    ]);

    if (!preferencesResult.ok) {
      setState({
        status: 'error',
        sites: [],
        siteId: null,
        error: userSafeScopeMessage(preferencesResult.error.code),
      });
      return;
    }
    if (!sitesResult.ok) {
      setState({
        status: 'error',
        sites: [],
        siteId: null,
        error: userSafeScopeMessage(sitesResult.error.code),
      });
      return;
    }

    const sites = distinctSites(sitesResult.data);
    if (sites.length === 0) {
      setState({ status: 'empty', sites, siteId: null, error: null });
      return;
    }

    const selectedSiteId = selectedSiteIdFrom(preferencesResult.data, sites);
    setState({ status: 'ready', sites, siteId: selectedSiteId, error: null });
  }, [clear, session]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const selectSite = React.useCallback(
    async (siteId: string) => {
      if (session.status !== 'authenticated') return false;
      const normalizedSiteId = siteId.trim();
      if (!normalizedSiteId || !state.sites.some((site) => site.id === normalizedSiteId))
        return false;

      const result = await api.selectSite(session.session, normalizedSiteId);
      if (!result.ok || result.data.selectedSiteId !== normalizedSiteId) {
        setState((previous) => ({
          ...previous,
          status: 'error',
          siteId: null,
          error: result.ok
            ? 'Veyviz could not confirm the selected site. Please try again.'
            : userSafeScopeMessage(result.error.code),
        }));
        return false;
      }

      setState((previous) => ({
        status: 'ready',
        sites: previous.sites,
        siteId: normalizedSiteId,
        error: null,
      }));
      return true;
    },
    [session, state.sites],
  );

  return (
    <ScopeContext.Provider value={{ ...state, refresh, selectSite, clear }}>
      {children}
    </ScopeContext.Provider>
  );
}

export function useSelectedScope() {
  const value = React.useContext(ScopeContext);
  if (!value) throw new Error('useSelectedScope must be used within ScopeProvider.');
  return value;
}

function distinctSites(sites: CanonicalSite[]) {
  const seen = new Set<string>();
  return sites.filter((site) => {
    const id = site.id?.trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function selectedSiteIdFrom(preferences: CanonicalPreferences, sites: CanonicalSite[]) {
  const selected = preferences.selectedSiteId?.trim();
  return selected && sites.some((site) => site.id === selected) ? selected : null;
}

function userSafeScopeMessage(code: string) {
  if (code === 'MOBILE_UPSTREAM_UNAVAILABLE' || code === 'NETWORK_ERROR' || code === 'HTTP_503') {
    return 'Veyviz could not load your sites. Check your connection and retry.';
  }
  if (code === 'HTTP_401' || code === 'HTTP_403') {
    return 'Your account is no longer authorized to access sites.';
  }
  return 'Veyviz could not load your site selection. Please try again.';
}
