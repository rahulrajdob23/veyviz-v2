import type { Route } from 'next';
import type { EffectiveAccessSummary, PermissionMatcher } from '@/lib/access-control';
import {
  ADMIN_DRAWING_TOOL_ACCESS,
  ALERTS_NAV_ACCESS,
  ANALYTICS_NAV_ACCESS,
  BILLING_RECOVERY_ACCESS,
  DASHBOARD_NAV_ACCESS,
  DEVICES_NAV_ACCESS,
  FORENSICS_NAV_ACCESS,
  IAM_NAV_ACCESS,
  INVENTORY_ANALYTICS_DATA_ACCESS,
  INVENTORY_NAV_ACCESS,
  LIVE_NAV_ACCESS,
  LNPR_NAV_ACCESS,
  OPERATIONS_LEDGER_MENU_ACCESS,
  RECORDINGS_NAV_ACCESS,
  REPORTS_NAV_ACCESS,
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
  'reports',
  'operationsLedger',
  'forensics',
  'siteTopology',
  'devices',
  'drawings',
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
  | (Pick<EffectiveAccessSummary, 'permissions' | 'scopedPermissions'> & Partial<Pick<EffectiveAccessSummary, 'roles'>>)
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
  reports: '/reports' as Route,
  operationsLedger: '/operations-ledger' as Route,
  forensics: '/forensics' as Route,
  siteTopology: '/inventory' as Route,
  devices: '/devices' as Route,
  drawings: '/admin/tools/drawing' as Route,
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
  reports: REPORTS_NAV_ACCESS,
  operationsLedger: OPERATIONS_LEDGER_MENU_ACCESS,
  forensics: FORENSICS_NAV_ACCESS,
  siteTopology: INVENTORY_NAV_ACCESS,
  devices: DEVICES_NAV_ACCESS,
  drawings: ADMIN_DRAWING_TOOL_ACCESS,
  iam: IAM_NAV_ACCESS,
  settings: SETTINGS_NAV_ACCESS,
};

export const INVENTORY_TAB_MATCHERS: Partial<Record<InventoryTabId, PermissionMatcher>> = {
  analyticsData: INVENTORY_ANALYTICS_DATA_ACCESS,
};

function createAllTrueRecord<T extends readonly string[]>(keys: T): Record<T[number], boolean> {
  return Object.fromEntries(keys.map((key) => [key, true])) as Record<T[number], boolean>;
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

/** The pay-to-restore screen. Single-sourced so the redirect target and its own opt-out cannot drift. */
export const BILLING_RECOVERY_ROUTE = '/billing' as Route;

/**
 * The only paths a pay-only (lapsed) principal may reach without being routed to
 * BILLING_RECOVERY_ROUTE.
 *
 * Deliberately NOT `AUTH_ROUTES` in `components/layout/app-shell.tsx`, which the first version of
 * this redirect borrowed. That list answers a different question — "render this screen without the
 * product chrome" — and `/reports/template` is on it because it is a headless print surface, not
 * because a lapsed customer may see it. Sharing one list gave a product screen an ENTITLEMENT
 * exemption nobody granted it, and the same would have happened to the next chrome-free screen.
 * The two concerns are separate lists now, and this is the one the redirect reads.
 *
 * Every entry is a prefix, and every entry is justified:
 *  - `/billing`      the destination itself; without it the redirect is a loop. Held as the
 *                    constant rather than the literal, so editing the string cannot break it.
 *  - `/login`        sign-in must stay reachable; it is also where Sign out on `/billing` lands.
 *  - `/legal/accept` accepting the terms gates the whole product, so a lapsed customer with terms
 *                    outstanding must still be able to accept them or the two gates deadlock.
 *  - `/legal/docs`   the documents `/legal/accept` links to; terms nobody can read cannot be
 *                    accepted.
 *
 * `/register` was here and is deliberately NOT. An exemption can only ever benefit a principal the
 * redirect would otherwise catch, and that means an AUTHENTICATED one: an unauthenticated new
 * signup holds no access summary, cannot satisfy `isPayOnlyAccess`, and is never redirected in the
 * first place. So the only principal the entry ever served was a lapsed customer — who was handed
 * `register-client.tsx`, which auto-starts a Keycloak registration on mount, instead of the screen
 * they pay us through. Removing it costs a new signup nothing.
 *
 * Removing it did NOT on its own stop that registration, and this comment used to claim it did.
 * `/register` is chrome-free, and the shell's `payOnly` is false while the access summary loads, so
 * a cold load still rendered the screen — and the mount handed the browser to Keycloak. The arrival
 * is refused in `middleware.ts` instead, before anything renders. This list is what routes a lapsed
 * customer to `/billing` once access has resolved; it is not what keeps them off the signup screen.
 *
 * A route that is not listed here is covered — coverage is the default, exemption is the exception.
 * `app/[locale]/billing/page.spec.ts` enumerates the route tree from disk and fails if any route
 * becomes exempt without being named here, if any entry here guards no route at all, or if a route
 * shape it cannot map to a URL appears — so a route added tomorrow inherits the redirect or reddens
 * the gate.
 */
export const PAY_ONLY_EXEMPT_PREFIXES: readonly string[] = [
  BILLING_RECOVERY_ROUTE,
  '/login',
  '/legal/accept',
  '/legal/docs',
];

/**
 * True when `pathname` is one of the justified pay-only exemptions above.
 *
 * Matches on SEGMENT boundaries, not raw `startsWith`. A raw prefix test made `/billing-old`,
 * `/legal/docsomething` and `/loginX` exempt — sibling names, not children — and no static page has
 * such a name today only by luck. A dynamic or intercepting route can mint one, and the class gate
 * in `app/[locale]/billing/page.spec.ts` reads folder names, so it would have stayed green while the
 * URL escaped. An exemption means "this screen and what sits under it", which is what this says.
 */
export function isPayOnlyExemptPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return PAY_ONLY_EXEMPT_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * BILL-001: a lapsed customer keeps sign-in and gets a pay-only grant. Nothing on the wire says
 * "lapsed" — the effective-access summary the client already holds is the whole signal, so this
 * reads the shape instead of asking for a flag: holds the billing permission, satisfies no product
 * screen's matcher.
 *
 * Derived from TOP_LEVEL_MENU_MATCHERS rather than a copy of it, so a screen added later is
 * covered without anyone remembering this function. Deliberately ignores ResolvedTenantMenuConfig:
 * a tenant whose deployment profile disables every menu is not lapsed and must not be sent to
 * billing, and a principal holding nothing at all is a broken/empty grant, not a paying customer
 * who stopped paying.
 */
export function isPayOnlyAccess(access: AccessSummaryLike): boolean {
  if (!access || !hasAccess(access, BILLING_RECOVERY_ACCESS)) {
    return false;
  }
  return TOP_LEVEL_MENU_ROUTE_ORDER.every(
    (menuId) => !hasAccess(access, TOP_LEVEL_MENU_MATCHERS[menuId]),
  );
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
