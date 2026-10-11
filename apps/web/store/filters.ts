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
  setSiteId: (siteId) => set({ siteId }),
  setSiteOptions: (sites) => set({ sites }),
  resetSiteFilter: () => set({ siteId: 'all', sites: [] }),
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
