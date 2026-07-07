import {
  CAPABILITY_PACK_CATALOG,
  type CapabilityPackCatalogEntry,
} from './capability-pack-catalog';

export type MenuProjectionSource = 'capabilityPacks';

export interface MenuProjectionItem {
  menuId: string;
  capabilityPackId?: string;
  routes?: readonly string[];
  compatibilityKey?: string;
}

export interface MenuRouteProjection {
  route: string;
  capabilityPackId: string;
  menuId?: string;
}

export interface MenuProjection {
  source: MenuProjectionSource;
  independentConfigAllowed: false;
  items?: readonly MenuProjectionItem[];
  routes?: readonly MenuRouteProjection[];
}

export interface MenuProjectionCapabilityInput {
  id: string;
  state: 'enabled' | 'disabled';
}

export function deriveMenuProjectionFromCapabilityPacks(
  capabilityPacks: readonly MenuProjectionCapabilityInput[],
  catalog: readonly CapabilityPackCatalogEntry[] = CAPABILITY_PACK_CATALOG,
): MenuProjection {
  const enabledCapabilityIds = new Set(
    capabilityPacks.filter((pack) => pack.state === 'enabled').map((pack) => pack.id),
  );

  return {
    source: 'capabilityPacks',
    independentConfigAllowed: false,
    items: catalog
      .filter((entry) => enabledCapabilityIds.has(entry.id))
      .flatMap((entry) =>
        entry.menuIds.map((menuId) => ({
          menuId,
          capabilityPackId: entry.id,
          routes: entry.routes,
        })),
      ),
    routes: catalog
      .filter((entry) => enabledCapabilityIds.has(entry.id))
      .flatMap((entry) =>
        entry.routes.map((route) => ({
          route,
          capabilityPackId: entry.id,
          menuId: entry.menuIds[0],
        })),
      ),
  };
}

export function findCapabilityPackIdsForMenuId(
  menuId: string,
  catalog: readonly CapabilityPackCatalogEntry[] = CAPABILITY_PACK_CATALOG,
): string[] {
  return catalog.filter((entry) => entry.menuIds.includes(menuId)).map((entry) => entry.id);
}
