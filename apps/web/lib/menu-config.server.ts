import 'server-only';

import { z } from 'zod';
import {
  FORENSICS_FEATURE_IDS,
  INVENTORY_TAB_IDS,
  TOP_LEVEL_MENU_IDS,
  mergeTenantMenuConfig,
  type ResolvedTenantMenuConfig,
  type TenantMenuConfigMap,
} from '@/lib/menu-config';

const TopLevelOverridesSchema = z
  .object({
    dashboard: z.boolean().optional(),
    alerts: z.boolean().optional(),
    watchlist: z.boolean().optional(),
    analytics: z.boolean().optional(),
    live: z.boolean().optional(),
    lnpr: z.boolean().optional(),
    recordings: z.boolean().optional(),
    operationsLedger: z.boolean().optional(),
    forensics: z.boolean().optional(),
    siteTopology: z.boolean().optional(),
    iam: z.boolean().optional(),
    settings: z.boolean().optional(),
  })
  .strict();

const InventoryTabOverridesSchema = z
  .object({
    sites: z.boolean().optional(),
    agents: z.boolean().optional(),
    zones: z.boolean().optional(),
    cameras: z.boolean().optional(),
    analyticsData: z.boolean().optional(),
  })
  .strict();

const ForensicsFeatureOverridesSchema = z
  .object({
    search: z.boolean().optional(),
    watchlistManagement: z.boolean().optional(),
  })
  .strict();

const TenantMenuConfigSchema = z
  .object({
    topLevel: TopLevelOverridesSchema.optional(),
    inventoryTabs: InventoryTabOverridesSchema.optional(),
    forensicsFeatures: ForensicsFeatureOverridesSchema.optional(),
  })
  .strict();

const TenantMenuConfigMapSchema = z.record(z.string().min(1), TenantMenuConfigSchema);

const MENU_ENV_KEY = 'VV_TENANT_MENU_CONFIG_JSON';

function formatKnownIds() {
  return `topLevel=${TOP_LEVEL_MENU_IDS.join(', ')}; inventoryTabs=${INVENTORY_TAB_IDS.join(', ')}; forensicsFeatures=${FORENSICS_FEATURE_IDS.join(', ')}`;
}

export function parseTenantMenuConfigMap(
  env: Record<string, string | undefined>,
): TenantMenuConfigMap {
  const raw = env[MENU_ENV_KEY];
  if (!raw?.trim()) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${MENU_ENV_KEY} must contain valid JSON. ${(error as Error).message}`);
  }

  const result = TenantMenuConfigMapSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `${MENU_ENV_KEY} is invalid: ${result.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ')}. Known ids: ${formatKnownIds()}`,
    );
  }

  return result.data;
}

const runtimeEnv: Record<string, string | undefined> =
  typeof process !== 'undefined' && process.env
    ? (process.env as Record<string, string | undefined>)
    : {};

const runtimeConfigMap = parseTenantMenuConfigMap(runtimeEnv);

export function resolveTenantMenuConfig(
  env: Record<string, string | undefined>,
  tenant: string,
): ResolvedTenantMenuConfig {
  const configMap = env === runtimeEnv ? runtimeConfigMap : parseTenantMenuConfigMap(env);
  return mergeTenantMenuConfig(tenant, configMap.default, configMap[tenant]);
}

export const tenantMenuConfigMap = runtimeConfigMap;
