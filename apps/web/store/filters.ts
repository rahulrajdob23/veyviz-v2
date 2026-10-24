import { create } from 'zustand';

export type SiteFilterValue = 'all' | string;

export type SiteOption = {
  id: string;
  name: string;
  registered: boolean;
  status?: 'active' | 'archived';
};

type FiltersState = {
  siteId: SiteFilterValue;
  sites: SiteOption[];
  authorityScope: string | null;
  authorityReady: boolean;
  setSiteAuthority: (scope: string | null, sites: SiteOption[], ready: boolean) => void;
  setSiteId: (siteId: SiteFilterValue) => void;
  setSiteOptions: (options: SiteOption[]) => void;
  resetSiteFilter: () => void;
  requestSiteChange: (siteId: SiteFilterValue) => boolean;
  registerSiteChangeGuard: (guard: (siteId: SiteFilterValue) => boolean) => () => void;
};

let siteChangeGuard: ((siteId: SiteFilterValue) => boolean) | undefined;

export function resolveGlobalSiteId(explicitSiteId: string | null, rememberedSiteId: string) {
  return (explicitSiteId === null ? rememberedSiteId : explicitSiteId).trim() || 'all';
}

export function buildGlobalSiteHref(href: string, siteId: SiteFilterValue) {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  const hashIndex = href.indexOf('#');
  const target = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : href.slice(hashIndex);
  const [path, search = ''] = target.split('?');
  if (/^\/(?:en\/|ar\/)?(?:login|register|logout|auth)(?:\/|$)/.test(path)) return href;
  // Alerts restores its richer tenant-scoped URL state before applying the global site.
  if (/^\/(?:en\/|ar\/)?alerts(?:\/|$)/.test(path)) return href;
  const params = new URLSearchParams(search);
  if (params.has('siteId') || params.has('site')) return href;
  return `${target}${target.includes('?') ? '&' : '?'}siteId=${encodeURIComponent(siteId)}${hash}`;
}

export function buildGlobalSiteSearch(search: string, siteId: SiteFilterValue) {
  const params = new URLSearchParams(search);
  params.set('siteId', siteId);
  for (const key of ['camera', 'cameraId', 'cameraKey', 'agentId', 'floorId', 'zoneId',
    'recordingId', 'alertId', 'searchId', 'ruleId', 'site', 'page', 'cursor']) {
    params.delete(key);
  }
  return params.toString();
}

export const useFiltersStore = create<FiltersState>((set, get) => ({
  siteId: 'all',
  sites: [],
  authorityScope: null,
  authorityReady: false,
  setSiteAuthority: (authorityScope, sites, authorityReady) => set({ authorityScope, sites, authorityReady }),
  setSiteId: (siteId) => set({ siteId }),
  setSiteOptions: (sites) => set({ sites }),
  resetSiteFilter: () => {
    siteChangeGuard = undefined;
    set({ siteId: 'all', sites: [], authorityScope: null, authorityReady: false });
  },
  requestSiteChange: (siteId) => {
    if (siteId === get().siteId) return true;
    if (siteChangeGuard && !siteChangeGuard(siteId)) return false;
    set({ siteId });
    return true;
  },
  registerSiteChangeGuard: (guard) => {
    siteChangeGuard = guard;
    return () => { if (siteChangeGuard === guard) siteChangeGuard = undefined; };
  },
}));
