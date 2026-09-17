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

/**
 * THE THREE OVERRIDE SCHEMAS ARE DERIVED FROM THEIR ID LISTS, NOT HAND-WRITTEN BESIDE THEM.
 *
 * They used to be three literal `z.object({...})` blocks naming each id again, and because every
 * one of them is `.strict()`, an id added to `TOP_LEVEL_MENU_IDS` but not re-typed here became an
 * id the product could never switch off for a tenant: the config naming it is REJECTED WHOLE, so
 * the operator's intent is silently discarded along with every other override in the same document.
 * That is the drift that hid `devices` -- the menu list and the schema that validates it are one
 * decision, and writing it twice is how they disagreed. Deriving removes the class rather than the
 * instance.
 *
 * `.strict()` is kept deliberately: an unknown key here is a typo or a stale id, and reading it as
 * "no override" would leave the menu switched on while the operator believes they turned it off.
 * The cast names the shape the ids already prove; it is an annotation of a derived object, not a
 * widening -- `z.object` cannot infer per-key types from a runtime array on its own.
 */
function booleanOverridesSchema<Ids extends readonly string[]>(ids: Ids) {
  return z
    .object(
      Object.fromEntries(ids.map((id) => [id, z.boolean().optional()])) as Record<
        Ids[number],
        z.ZodOptional<z.ZodBoolean>
      >,
    )
    .strict();
}

const TopLevelOverridesSchema = booleanOverridesSchema(TOP_LEVEL_MENU_IDS);

const InventoryTabOverridesSchema = booleanOverridesSchema(INVENTORY_TAB_IDS);

const ForensicsFeatureOverridesSchema = booleanOverridesSchema(FORENSICS_FEATURE_IDS);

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
