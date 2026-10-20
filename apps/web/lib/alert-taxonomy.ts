import { resolveAlertDisplayLabel, operatorTerm } from '@veyviz/shared/dist/domain/operator-presentation';
import {
  DEFAULT_ALERT_TYPES,
  type AlertCategory as SharedAlertCategory,
  type AlertSeverity as SharedAlertSeverity,
  type AlertTaxonomyEntry,
} from '@veyviz/shared';

// The unions belong to @veyviz/shared; only the runtime lists live here, because iterating them in
// the browser must not drag zod in. `satisfies` is what keeps the two halves from drifting apart.
export const ALERT_CATEGORIES = [
  'operational',
  'suspicious',
] as const satisfies readonly SharedAlertCategory[];
export const ALERT_SEVERITIES = [
  'low',
  'medium',
  'high',
  'critical',
] as const satisfies readonly SharedAlertSeverity[];
export type AlertCategory = SharedAlertCategory;
export type AlertSeverity = SharedAlertSeverity;
export type ConfiguredAlertCategorySource = 'persisted' | 'starter' | 'operational_default';

export type AlertTypeOption = {
  key: string;
  label: string;
};

/**
 * The `dashboard` translation key for a category filter. Alerts and Settings show the same three
 * words for the same three values, so they read them from here rather than each keeping a copy.
 */
export function alertCategoryLabelKey(category: AlertCategory | 'all') {
  if (category === 'suspicious') return 'common.categorySuspicious';
  if (category === 'operational') return 'common.categoryOperational';
  return 'common.categoryAll';
}

const DEFAULT_ALERT_TYPE_LABELS = new Map(
  DEFAULT_ALERT_TYPES.map((entry) => [entry.key, entry.label] as const),
);
const DEFAULT_ALERT_CATEGORY_BY_KEY = new Map(
  DEFAULT_ALERT_TYPES.map((entry) => [normalizeAlertTypeKey(entry.key), entry.category] as const),
);

export function normalizeAlertTypeKey(value?: string | null) {
  return value?.trim().toLowerCase() ?? '';
}

export function normalizeNotificationSeverities(
  values: readonly string[] | null | undefined,
): AlertSeverity[] {
  const allowed = new Set<string>(ALERT_SEVERITIES);
  return Array.from(
    new Set(
      (values ?? [])
        .map((value) => value.trim().toLowerCase())
        .filter((value): value is AlertSeverity => allowed.has(value)),
    ),
  );
}

export function normalizeAlertCategoryKey(value?: string | null): AlertCategory | string {
  const normalized =
    value
      ?.trim()
      .toLowerCase()
      .replace(/[\s-]+/g, '_') ?? '';
  if (normalized === 'operational' || normalized === 'suspicious') {
    return normalized;
  }
  return normalized;
}

export function humanizeAlertTypeKey(value?: string | null) {
  const normalized = normalizeAlertTypeKey(value);
  if (!normalized) return '';
  return normalized.replace(/_/g, ' ');
}

export function getDefaultAlertCategoryForTypeKey(typeKey?: string | null): AlertCategory {
  const normalized = normalizeAlertTypeKey(typeKey);
  return DEFAULT_ALERT_CATEGORY_BY_KEY.get(normalized) ?? 'operational';
}

export function resolveConfiguredAlertCategory(
  typeKey: string | undefined,
  categoryValue?: string | null,
): { category: AlertCategory; source: ConfiguredAlertCategorySource } {
  const normalizedCategory = normalizeAlertCategoryKey(categoryValue);
  if (normalizedCategory === 'operational' || normalizedCategory === 'suspicious') {
    return { category: normalizedCategory, source: 'persisted' };
  }

  const normalizedKey = normalizeAlertTypeKey(typeKey);
  const starterCategory = DEFAULT_ALERT_CATEGORY_BY_KEY.get(normalizedKey);
  if (starterCategory) {
    return { category: starterCategory, source: 'starter' };
  }

  return { category: 'operational', source: 'operational_default' };
}

export function resolveAlertCategory(
  typeKey: string | undefined,
  taxonomyByKey: ReadonlyMap<string, AlertTaxonomyEntry> | null | undefined,
  explicitCategory?: string | null,
): AlertCategory {
  const normalizedKey = normalizeAlertTypeKey(typeKey);
  const taxonomyCategory = normalizedKey
    ? normalizeAlertCategoryKey(taxonomyByKey?.get(normalizedKey)?.category)
    : '';
  if (taxonomyCategory === 'operational' || taxonomyCategory === 'suspicious') {
    return taxonomyCategory;
  }

  const normalizedExplicit = normalizeAlertCategoryKey(explicitCategory);
  if (normalizedExplicit === 'operational' || normalizedExplicit === 'suspicious') {
    return normalizedExplicit;
  }

  return getDefaultAlertCategoryForTypeKey(normalizedKey);
}

export function buildAlertTaxonomyMap(entries: AlertTaxonomyEntry[]) {
  return entries.reduce((acc, entry) => {
    const normalizedKey = normalizeAlertTypeKey(entry.key);
    if (normalizedKey) {
      acc.set(normalizedKey, {
        ...entry,
        key: normalizedKey,
      });
    }
    return acc;
  }, new Map<string, AlertTaxonomyEntry>());
}

export function buildDefaultAlertTaxonomyEntries(filterKeys?: readonly string[]) {
  const allowedKeys = filterKeys?.length
    ? new Set(filterKeys.map((key) => normalizeAlertTypeKey(key)))
    : null;

  return DEFAULT_ALERT_TYPES.filter((entry) =>
    allowedKeys ? allowedKeys.has(normalizeAlertTypeKey(entry.key)) : true,
  ).map((entry) => ({ ...entry }));
}

export function mergeAlertTaxonomyWithDefaultEntries<T extends AlertTaxonomyEntry>(
  entries: T[],
  filterKeys?: readonly string[],
) {
  const configuredKeys = new Set(entries.map((entry) => normalizeAlertTypeKey(entry.key)));
  const missingDefaults = buildDefaultAlertTaxonomyEntries(filterKeys).filter(
    (entry) => !configuredKeys.has(normalizeAlertTypeKey(entry.key)),
  );

  return [...entries, ...missingDefaults];
}

export function resolveAlertTypeDisplayLabel(
  typeKey: string | undefined,
  taxonomyByKey: ReadonlyMap<string, AlertTaxonomyEntry>,
  translate: (key: string) => string,
  locale: string = 'en',
) {
  const key = normalizeAlertTypeKey(typeKey);
  const configuredLabel = taxonomyByKey.get(key)?.label;
  const defaultLabel = DEFAULT_ALERT_TYPE_LABELS.get(key);
  const label = resolveAlertDisplayLabel({ key, configuredLabel, defaultLabel, locale });
  if (defaultLabel && (!configuredLabel?.trim() || configuredLabel === defaultLabel)) {
    const translated = translate(key)?.trim();
    if (translated && translated !== key) return translated;
  }
  return label;
}

const SYSTEM_ALERT_TAGS = new Set(['restricted_zone', 'dwell_zone', 'queue_zone', 'lpr_gate', 'edge-ai', 'test-replay']);
export function alertTagDisplayLabel(tag: string, locale: string = 'en') {
  return SYSTEM_ALERT_TAGS.has(tag) ? operatorTerm(tag, locale) : tag;
}

export function isAlertTypeInTaxonomy(
  typeKey: string | undefined,
  taxonomyByKey: ReadonlyMap<string, AlertTaxonomyEntry>,
  isTaxonomyTrusted: boolean,
) {
  if (!typeKey) return false;
  if (!isTaxonomyTrusted) return true;
  return taxonomyByKey.has(normalizeAlertTypeKey(typeKey));
}

export function buildAlertTypeOptions({
  taxonomy,
  observedTypes,
  translate,
  locale = 'en',
}: {
  taxonomy: AlertTaxonomyEntry[];
  observedTypes: string[];
  translate: (key: string) => string;
  locale?: string;
}) {
  const options = new Map<string, AlertTypeOption>();
  const observedSet = new Set(
    observedTypes.map((type) => normalizeAlertTypeKey(type)).filter(Boolean),
  );
  const taxonomyByKey = buildAlertTaxonomyMap(taxonomy);

  taxonomy.forEach((entry) => {
    const normalizedKey = normalizeAlertTypeKey(entry.key);
    if (!normalizedKey) return;
    if (!entry.enabled && !observedSet.has(normalizedKey)) return;
    options.set(normalizedKey, {
      key: normalizedKey,
      label: resolveAlertTypeDisplayLabel(normalizedKey, taxonomyByKey, translate, locale),
    });
  });

  observedSet.forEach((typeKey) => {
    if (!options.has(typeKey)) {
      options.set(typeKey, {
        key: typeKey,
        label: resolveAlertTypeDisplayLabel(typeKey, taxonomyByKey, translate, locale),
      });
    }
  });

  return Array.from(options.values()).sort((a, b) => {
    const labelOrder = a.label.localeCompare(b.label);
    return labelOrder !== 0 ? labelOrder : a.key.localeCompare(b.key);
  });
}

export function buildAlertCategoryOptions({
  taxonomy,
  observedTypes,
  observedCategories,
}: {
  taxonomy: AlertTaxonomyEntry[];
  observedTypes: string[];
  observedCategories: string[];
}) {
  void taxonomy;
  void observedTypes;
  void observedCategories;
  return [...ALERT_CATEGORIES];
}

export function countAlertCategories<T extends { category?: string | null }>(items: T[]) {
  return items.reduce(
    (acc, item) => {
      const category = normalizeAlertCategoryKey(item.category);
      if (category === 'operational' || category === 'suspicious') {
        acc[category] += 1;
      }
      return acc;
    },
    { operational: 0, suspicious: 0 },
  );
}

export function sortAlertsForBanner<
  T extends { category?: string | null; tsValue?: number; ts?: string | number },
>(items: T[], activeCategory: AlertCategory | 'all') {
  const toTs = (item: T) => {
    if (typeof item.tsValue === 'number' && Number.isFinite(item.tsValue)) {
      return item.tsValue;
    }
    if (typeof item.ts === 'number' && Number.isFinite(item.ts)) {
      return item.ts;
    }
    if (typeof item.ts === 'string') {
      const parsed = Date.parse(item.ts);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  };

  const categoryRank = (category?: string | null) => {
    const normalized = normalizeAlertCategoryKey(category);
    if (activeCategory !== 'all') {
      return 0;
    }
    if (normalized === 'suspicious') return 0;
    if (normalized === 'operational') return 1;
    return 2;
  };

  return items.slice().sort((left, right) => {
    const categoryDelta =
      categoryRank((left as { category?: string | null }).category) -
      categoryRank((right as { category?: string | null }).category);
    if (categoryDelta !== 0) return categoryDelta;
    return toTs(right) - toTs(left);
  });
}
