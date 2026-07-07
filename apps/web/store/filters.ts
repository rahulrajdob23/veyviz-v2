import { create } from 'zustand';

export type SiteFilterValue = 'all' | string;

export type SiteOption = {
  id: string;
  name: string;
  registered: boolean;
};

type FiltersState = {
  siteId: SiteFilterValue;
  sites: SiteOption[];
  setSiteId: (siteId: SiteFilterValue) => void;
  setSiteOptions: (options: SiteOption[]) => void;
  resetSiteFilter: () => void;
};

export const useFiltersStore = create<FiltersState>((set) => ({
  siteId: 'all',
  sites: [],
  setSiteId: (siteId) => set({ siteId }),
  setSiteOptions: (sites) => set({ sites }),
  resetSiteFilter: () => set({ siteId: 'all', sites: [] }),
}));
