import { z } from 'zod';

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

const TenantMenuConfigMapSchema = z.record(
  z.string().min(1),
  TenantMenuConfigSchema,
);

const MENU_ENV_KEY = 'VV_TENANT_MENU_CONFIG_JSON';

export type ResolvedForensicsTenantConfig = {
  topLevelEnabled: boolean;
  searchEnabled: boolean;
  watchlistManagementEnabled: boolean;
};

export type ResolvedWatchlistManagementTenantConfig = {
  topLevelEnabled: boolean;
  managementEnabled: boolean;
};

export type ResolvedOperationsLedgerTenantConfig = {
  topLevelEnabled: boolean;
};

export function parseTenantMenuConfigMap(
  env: Record<string, string | undefined>,
): Record<string, z.infer<typeof TenantMenuConfigSchema> | undefined> {
  const raw = env[MENU_ENV_KEY];
  if (!raw?.trim()) {
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `${MENU_ENV_KEY} must contain valid JSON. ${(error as Error).message}`,
    );
  }

  const result = TenantMenuConfigMapSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(
      `${MENU_ENV_KEY} is invalid: ${result.error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ')}`,
    );
  }

  return result.data;
}

export function resolveTenantForensicsConfig(
  env: Record<string, string | undefined>,
  tenant: string,
): ResolvedForensicsTenantConfig {
  const configMap = parseTenantMenuConfigMap(env);
  const resolvedTenant = tenant.trim();
  const defaultConfig = configMap.default;
  const tenantConfig = configMap[resolvedTenant];
  const topLevelEnabled =
    tenantConfig?.topLevel?.forensics ??
    defaultConfig?.topLevel?.forensics ??
    true;
  const searchEnabled =
    tenantConfig?.forensicsFeatures?.search ??
    defaultConfig?.forensicsFeatures?.search ??
    true;
  const watchlistManagementEnabled =
    tenantConfig?.forensicsFeatures?.watchlistManagement ??
    defaultConfig?.forensicsFeatures?.watchlistManagement ??
    true;

  return {
    topLevelEnabled,
    searchEnabled,
    watchlistManagementEnabled,
  };
}

export function resolveTenantOperationsLedgerConfig(
  env: Record<string, string | undefined>,
  tenant: string,
): ResolvedOperationsLedgerTenantConfig {
  const configMap = parseTenantMenuConfigMap(env);
  const resolvedTenant = tenant.trim();
  const defaultConfig = configMap.default;
  const tenantConfig = configMap[resolvedTenant];
  return {
    topLevelEnabled:
      tenantConfig?.topLevel?.operationsLedger ??
      defaultConfig?.topLevel?.operationsLedger ??
      true,
  };
}

export function resolveTenantWatchlistManagementConfig(
  env: Record<string, string | undefined>,
  tenant: string,
): ResolvedWatchlistManagementTenantConfig {
  const configMap = parseTenantMenuConfigMap(env);
  const resolvedTenant = tenant.trim();
  const defaultConfig = configMap.default;
  const tenantConfig = configMap[resolvedTenant];
  return {
    topLevelEnabled:
      tenantConfig?.topLevel?.watchlist ??
      defaultConfig?.topLevel?.watchlist ??
      true,
    managementEnabled:
      tenantConfig?.forensicsFeatures?.watchlistManagement ??
      defaultConfig?.forensicsFeatures?.watchlistManagement ??
      true,
  };
}
