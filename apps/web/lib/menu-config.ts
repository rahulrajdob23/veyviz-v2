import type { Route } from 'next';
import type { EffectiveAccessSummary, PermissionMatcher } from '@/lib/access-control';
import {
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  DASHBOARD_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_ANALYTICS_DATA_ACCESS,
  INVENTORY_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  LNPR_NAV_ACCESS,
  OPERATIONS_LEDGER_NAV_ACCESS,
  RECORDINGS_NAV_ACCESS,
  SETTINGS_NAV_ACCESS,
  WATCHLIST_NAV_ACCESS,
  hasAccess,
} from '@/lib/access-control';

export const TOP_LEVEL_MENU_IDS = [
  'dashboard',
  'alerts',
  'watchlist',
  'analytics',
  'live',
  'lnpr',
  'recordings',
  'operationsLedger',
  'forensics',
  'siteTopology',
  'iam',
  'settings',
] as const;

export const INVENTORY_TAB_IDS = ['sites', 'agents', 'zones', 'cameras', 'analyticsData'] as const;

export const FORENSICS_FEATURE_IDS = ['search', 'watchlistManagement'] as const;

export type TopLevelMenuId = (typeof TOP_LEVEL_MENU_IDS)[number];
export type InventoryTabId = (typeof INVENTORY_TAB_IDS)[number];
export type ForensicsFeatureId = (typeof FORENSICS_FEATURE_IDS)[number];

export type MenuVisibilityOverrides<T extends string> = Partial<Record<T, boolean>>;

export type TenantMenuConfig = {
  topLevel?: MenuVisibilityOverrides<TopLevelMenuId>;
  inventoryTabs?: MenuVisibilityOverrides<InventoryTabId>;
  forensicsFeatures?: MenuVisibilityOverrides<ForensicsFeatureId>;
};

export type TenantMenuConfigMap = Record<string, TenantMenuConfig | undefined>;

export type ResolvedTenantMenuConfig = {
  tenant: string;
  topLevel: Record<TopLevelMenuId, boolean>;
  inventoryTabs: Record<InventoryTabId, boolean>;
  forensicsFeatures: Record<ForensicsFeatureId, boolean>;
};

type AccessSummaryLike =
  | Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'>
  | null
  | undefined;

export const TOP_LEVEL_MENU_ROUTE_ORDER: TopLevelMenuId[] = [...TOP_LEVEL_MENU_IDS];
export const INVENTORY_TAB_ORDER: InventoryTabId[] = [...INVENTORY_TAB_IDS];

export const TOP_LEVEL_MENU_ROUTES: Record<TopLevelMenuId, Route> = {
  dashboard: '/' as Route,
  alerts: '/alerts' as Route,
  watchlist: '/watchlist' as Route,
  analytics: '/analytics' as Route,
  live: '/live' as Route,
  lnpr: '/lnpr' as Route,
  recordings: '/recordings' as Route,
  operationsLedger: '/operations-ledger' as Route,
  forensics: '/forensics' as Route,
  siteTopology: '/inventory' as Route,
  iam: '/iam' as Route,
  settings: '/settings' as Route,
};

export const TOP_LEVEL_MENU_MATCHERS: Record<TopLevelMenuId, PermissionMatcher | undefined> = {
  dashboard: DASHBOARD_NAV_ACCESS,
  alerts: ALERTS_NAV_ACCESS,
  watchlist: WATCHLIST_NAV_ACCESS,
  analytics: ANALYTICS_NAV_ACCESS,
  live: LIVE_NAV_ACCESS,
  lnpr: LNPR_NAV_ACCESS,
  recordings: RECORDINGS_NAV_ACCESS,
  operationsLedger: OPERATIONS_LEDGER_NAV_ACCESS,
  forensics: FORENSICS_NAV_ACCESS,
  siteTopology: INVENTORY_NAV_ACCESS,
  iam: IAM_NAV_ACCESS,
  settings: SETTINGS_NAV_ACCESS,
};

export const INVENTORY_TAB_MATCHERS: Partial<Record<InventoryTabId, PermissionMatcher>> = {
  analyticsData: INVENTORY_ANALYTICS_DATA_ACCESS,
};

function createAllTrueRecord<T extends readonly string[]>(keys: T): Record<T[number], boolean> {
  return Object.fromEntries(keys.map((key) => [key, true])) as Record<T[number], boolean>;
}

export function createResolvedTenantMenuConfig(tenant: string): ResolvedTenantMenuConfig {
  return {
    tenant,
    topLevel: createAllTrueRecord(TOP_LEVEL_MENU_IDS),
    inventoryTabs: createAllTrueRecord(INVENTORY_TAB_IDS),
    forensicsFeatures: createAllTrueRecord(FORENSICS_FEATURE_IDS),
  };
}

export function mergeTenantMenuConfig(
  tenant: string,
  defaultConfig?: TenantMenuConfig,
  tenantConfig?: TenantMenuConfig,
): ResolvedTenantMenuConfig {
  return {
    tenant,
    topLevel: {
      ...createAllTrueRecord(TOP_LEVEL_MENU_IDS),
      ...(defaultConfig?.topLevel ?? {}),
      ...(tenantConfig?.topLevel ?? {}),
    },
    inventoryTabs: {
      ...createAllTrueRecord(INVENTORY_TAB_IDS),
      ...(defaultConfig?.inventoryTabs ?? {}),
      ...(tenantConfig?.inventoryTabs ?? {}),
    },
    forensicsFeatures: {
      ...createAllTrueRecord(FORENSICS_FEATURE_IDS),
      ...(defaultConfig?.forensicsFeatures ?? {}),
      ...(tenantConfig?.forensicsFeatures ?? {}),
    },
  };
}

export function isTopLevelMenuVisible(
  config: ResolvedTenantMenuConfig,
  access: AccessSummaryLike,
  menuId: TopLevelMenuId,
): boolean {
  return config.topLevel[menuId] && hasAccess(access, TOP_LEVEL_MENU_MATCHERS[menuId]);
}

export function getFirstEnabledTopLevelRoute(config: ResolvedTenantMenuConfig): Route | null {
  for (const menuId of TOP_LEVEL_MENU_ROUTE_ORDER) {
    if (config.topLevel[menuId]) {
      return TOP_LEVEL_MENU_ROUTES[menuId];
    }
  }
  return null;
}

export function getFirstAllowedTopLevelRoute(
  config: ResolvedTenantMenuConfig,
  access: AccessSummaryLike,
): Route | null {
  for (const menuId of TOP_LEVEL_MENU_ROUTE_ORDER) {
    if (isTopLevelMenuVisible(config, access, menuId)) {
      return TOP_LEVEL_MENU_ROUTES[menuId];
    }
  }
  return null;
}

export function getEnabledInventoryTabs(
  config: ResolvedTenantMenuConfig,
  access: AccessSummaryLike,
): InventoryTabId[] {
  return INVENTORY_TAB_ORDER.filter((tabId) => {
    if (!config.inventoryTabs[tabId]) {
      return false;
    }
    return hasAccess(access, INVENTORY_TAB_MATCHERS[tabId]);
  });
}

export function getEnabledForensicsFeatures(
  config: ResolvedTenantMenuConfig,
): ForensicsFeatureId[] {
  return FORENSICS_FEATURE_IDS.filter((featureId) => config.forensicsFeatures[featureId]);
}

export function areForensicsFeaturesEnabled(config: ResolvedTenantMenuConfig): boolean {
  return getEnabledForensicsFeatures(config).length > 0;
}

export function parseInventoryTabHash(hash: string | null | undefined): InventoryTabId | null {
  const rawValue = hash?.trim().replace(/^#/, '') ?? '';
  const normalized = rawValue === 'analytics' ? 'analyticsData' : rawValue;
  if (!normalized) {
    return null;
  }

  return INVENTORY_TAB_IDS.includes(normalized as InventoryTabId)
    ? (normalized as InventoryTabId)
    : null;
}

export function resolveInventoryTab(
  requestedTab: InventoryTabId | null | undefined,
  enabledTabs: readonly InventoryTabId[],
): InventoryTabId | null {
  if (requestedTab && enabledTabs.includes(requestedTab)) {
    return requestedTab;
  }

  return enabledTabs[0] ?? null;
}
