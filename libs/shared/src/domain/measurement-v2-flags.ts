/**
 * Pack-14 Phase A: the four measurement-V2 feature flags, ALL DEFAULT-OFF.
 *
 * There is no V2 code path for these to gate yet — Phase A ships contracts only. They exist now so
 * Phase C cannot quietly pick different names or different defaults, and so an operator reading the
 * rendered ConfigMap can see the switches are off. `docs/adr/ADR-009-...md` decision 6.
 *
 * The reader takes its environment as an ARGUMENT and never touches `process.env` at module load,
 * because `libs/shared` is bundled into `apps/web` — the same reason `libs/contracts/src/index.ts`
 * refuses to re-export `direct-feed-ticket`.
 */

export const MEASUREMENT_V2_FLAG_NAMES = {
  ingestEnabled: 'MEASUREMENT_V2_INGEST_ENABLED',
  countOnlyEnabled: 'MEASUREMENT_V2_COUNT_ONLY_ENABLED',
  redisIngestEnabled: 'MEASUREMENT_V2_REDIS_INGEST_ENABLED',
  ruleEngineMode: 'MEASUREMENT_V2_RULE_ENGINE_MODE',
  tenantAllowlist: 'MEASUREMENT_V2_TENANT_ALLOWLIST',
  legacyAdaptersEnabled: 'LEGACY_MEASUREMENT_ADAPTERS_ENABLED',
} as const;

export const MEASUREMENT_V2_RULE_ENGINE_MODES = ['off', 'shadow', 'active'] as const;
export type MeasurementV2RuleEngineMode = (typeof MEASUREMENT_V2_RULE_ENGINE_MODES)[number];

export type MeasurementV2Flags = {
  ingestEnabled: boolean;
  countOnlyEnabled: boolean;
  redisIngestEnabled: boolean;
  ruleEngineMode: MeasurementV2RuleEngineMode;
  /** Empty means NO tenant, never every tenant. See `isMeasurementV2EnabledForTenant`. */
  tenantAllowlist: readonly string[];
  legacyAdaptersEnabled: boolean;
};

/**
 * The defaults an unset environment produces — which is exactly today's product.
 *
 * `legacyAdaptersEnabled` defaults TRUE and the asymmetry is deliberate: it is the only flag whose
 * "off" removes working behaviour, so its safe default is the opposite of the other three's. A
 * rollback of V2 must never require a redeploy to bring V1 back.
 */
export const MEASUREMENT_V2_FLAG_DEFAULTS: MeasurementV2Flags = {
  ingestEnabled: false,
  countOnlyEnabled: false,
  redisIngestEnabled: false,
  ruleEngineMode: 'off',
  tenantAllowlist: [],
  legacyAdaptersEnabled: true,
};

/** Only the exact string `'true'` enables. Anything else — unset, empty, `'1'`, `'TRUE '`,
 * `'yes'` — is off, so a typo fails closed rather than switching V2 on. */
function readBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (trimmed === '') return fallback;
  return trimmed === 'true';
}

export function readMeasurementV2Flags(
  env: Record<string, string | undefined> = {},
): MeasurementV2Flags {
  const rawMode = env[MEASUREMENT_V2_FLAG_NAMES.ruleEngineMode]?.trim();
  const ruleEngineMode = (MEASUREMENT_V2_RULE_ENGINE_MODES as readonly string[]).includes(
    rawMode ?? '',
  )
    ? (rawMode as MeasurementV2RuleEngineMode)
    : MEASUREMENT_V2_FLAG_DEFAULTS.ruleEngineMode;

  return {
    ingestEnabled: readBoolean(
      env[MEASUREMENT_V2_FLAG_NAMES.ingestEnabled],
      MEASUREMENT_V2_FLAG_DEFAULTS.ingestEnabled,
    ),
    countOnlyEnabled: readBoolean(env[MEASUREMENT_V2_FLAG_NAMES.countOnlyEnabled], false),
    redisIngestEnabled: readBoolean(env[MEASUREMENT_V2_FLAG_NAMES.redisIngestEnabled], false),
    ruleEngineMode,
    tenantAllowlist: (env[MEASUREMENT_V2_FLAG_NAMES.tenantAllowlist] ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0),
    legacyAdaptersEnabled: readBoolean(
      env[MEASUREMENT_V2_FLAG_NAMES.legacyAdaptersEnabled],
      MEASUREMENT_V2_FLAG_DEFAULTS.legacyAdaptersEnabled,
    ),
  };
}

/**
 * Both gates, in one place, so no caller can check one and forget the other.
 *
 * An EMPTY allowlist admits nobody. "Empty means everyone" is how an allowlist becomes a no-op on
 * the day somebody forgets to set it, and this one guards whether a customer's alerts are decided
 * by a rule engine that has never run in production.
 */
export function isMeasurementV2EnabledForTenant(flags: MeasurementV2Flags, tenantId: string) {
  return flags.ingestEnabled && flags.tenantAllowlist.includes(tenantId);
}
