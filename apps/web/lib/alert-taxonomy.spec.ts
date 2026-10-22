import type { AlertTaxonomyEntry, AlertTypeDefinition } from '@veyviz/shared';

import {
  alertTagDisplayLabel,
  buildAlertCategoryOptions,
  buildAlertTaxonomyMap,
  buildAlertTypeOptions,
  countAlertCategories,
  getDefaultAlertCategoryForTypeKey,
  humanizeAlertTypeKey,
  isAlertTypeInTaxonomy,
  mergeAlertTaxonomyWithDefaultEntries,
  normalizeNotificationSeverities,
  resolveConfiguredAlertCategory,
  resolveAlertCategory,
  resolveAlertTypeDisplayLabel,
  sortAlertsForBanner,
} from '@/lib/alert-taxonomy';

describe('alert taxonomy helpers', () => {
  const translate = (key: string) => `translated:${key}`;

  it('preserves code-like configured taxonomy names and safe English missing labels', () => {
    const map = buildAlertTaxonomyMap([{ key: 'custom_type', label: 'R_1198-custom', category: 'operational', enabled: true, isDefault: false }]);
    expect(resolveAlertTypeDisplayLabel('custom_type', map, (key) => key, 'en')).toBe('R_1198-custom');
    expect(resolveAlertTypeDisplayLabel('unknown_token', new Map(), (key) => key)).toBe('Alert type unavailable');
    const renamedBuiltin = buildAlertTaxonomyMap([{ key: 'watchlist_match', label: '  Watchlist match  ', category: 'suspicious', enabled: true, isDefault: true }]);
    expect(resolveAlertTypeDisplayLabel('watchlist_match', renamedBuiltin, translate, 'en')).toBe('  Watchlist match  ');
    const missingTranslation = (key: string) => `dashboard.alertTypes.${key}`;
    expect(resolveAlertTypeDisplayLabel('lpr_visit_escalated', new Map(), missingTranslation, 'en')).toBe('Vehicle visit escalated');
    const codeLikeBuiltin = buildAlertTaxonomyMap([{ key: 'lpr_visit_escalated', label: 'dashboard.alertTypes.lpr_visit_escalated', category: 'suspicious', enabled: true, isDefault: true }]);
    expect(resolveAlertTypeDisplayLabel('lpr_visit_escalated', codeLikeBuiltin, missingTranslation, 'en')).toBe('dashboard.alertTypes.lpr_visit_escalated');
  });

  it('maps only reserved system tags and preserves custom tags exactly', () => {
    expect(alertTagDisplayLabel('restricted_zone')).toBe('Restricted area');
    expect(alertTagDisplayLabel('edge-ai')).toBe('On-site detection');
    expect(alertTagDisplayLabel('test-replay')).toBe('TEST REPLAY');
    expect(alertTagDisplayLabel('Operator_Custom-Area')).toBe('Operator_Custom-Area');
  });

  it('retains Arabic alert labels and system tag localization', () => {
    const map = buildAlertTaxonomyMap([{ key: 'custom_type', label: 'R_1198-custom', category: 'operational', enabled: true, isDefault: false }]);
    expect(resolveAlertTypeDisplayLabel('custom_type', map, (key) => key, 'ar')).toBe('R_1198-custom');
    expect(resolveAlertTypeDisplayLabel('watchlist_match', new Map(), (key) => key, 'ar')).not.toBe('Watchlist match');
    expect(alertTagDisplayLabel('dwell_zone', 'ar')).not.toBe('dwell_zone');
  });

  it('normalizes only explicit owner-supported notification severities', () => {
    expect(
      normalizeNotificationSeverities(['critical', 'high', 'critical', 'unknown', ' HIGH ']),
    ).toEqual(['critical', 'high']);
    expect(normalizeNotificationSeverities(undefined)).toEqual([]);
  });

  it('uses the translated built-in label when the saved label is unchanged', () => {
    const taxonomyByKey = buildAlertTaxonomyMap([
      {
        key: 'watchlist_match',
        label: 'Watchlist match',
        category: 'operational',
        enabled: true,
        isDefault: true,
      },
    ]);

    expect(resolveAlertTypeDisplayLabel('watchlist_match', taxonomyByKey, translate)).toBe(
      'translated:watchlist_match',
    );
  });

  it('maps watchlist_match to suspicious by default and exposes both categories', () => {
    expect(getDefaultAlertCategoryForTypeKey('watchlist_match')).toBe('suspicious');
    expect(getDefaultAlertCategoryForTypeKey('ai_rule_queue_threshold')).toBe('operational');
    expect(getDefaultAlertCategoryForTypeKey('ai_rule_dwell_threshold')).toBe('operational');
    expect(getDefaultAlertCategoryForTypeKey('ai_rule_restricted_presence')).toBe('suspicious');
    expect(
      buildAlertCategoryOptions({
        taxonomy: [],
        observedTypes: [],
        observedCategories: [],
      }),
    ).toEqual(['operational', 'suspicious']);
  });

  it('prefers configured taxonomy category over stored and default categories', () => {
    const taxonomyByKey = buildAlertTaxonomyMap([
      {
        key: 'tamper',
        label: 'Camera tamper',
        category: 'suspicious',
        enabled: true,
        isDefault: true,
      },
    ]);

    expect(resolveAlertCategory('tamper', taxonomyByKey, 'operational')).toBe('suspicious');
    expect(resolveAlertCategory('watchlist_match', buildAlertTaxonomyMap([]), undefined)).toBe(
      'suspicious',
    );
    expect(resolveAlertCategory('custom_type', buildAlertTaxonomyMap([]), 'operational')).toBe(
      'operational',
    );
  });

  it('tracks whether saved alert-type categories came from persisted, starter, or default fallback', () => {
    expect(resolveConfiguredAlertCategory('fight', 'suspicious')).toEqual({
      category: 'suspicious',
      source: 'persisted',
    });
    expect(resolveConfiguredAlertCategory('watchlist_match', undefined)).toEqual({
      category: 'suspicious',
      source: 'starter',
    });
    expect(resolveConfiguredAlertCategory('custom_type', 'unknown')).toEqual({
      category: 'operational',
      source: 'operational_default',
    });
  });

  it('prefers the saved label for renamed built-in and custom types', () => {
    const taxonomyByKey = buildAlertTaxonomyMap([
      {
        key: 'watchlist_match',
        label: 'VIP match',
        category: 'operational',
        enabled: true,
        isDefault: true,
      },
      {
        key: 'custom_type',
        label: 'Custom label',
        category: 'operational',
        enabled: true,
        isDefault: false,
      },
    ]);

    expect(resolveAlertTypeDisplayLabel('watchlist_match', taxonomyByKey, translate)).toBe(
      'VIP match',
    );
    expect(resolveAlertTypeDisplayLabel('custom_type', taxonomyByKey, translate)).toBe(
      'Custom label',
    );
  });

  it('keeps disabled types available for labels and still counts categories', () => {
    const taxonomy: AlertTaxonomyEntry[] = [
      {
        key: 'custom_disabled',
        label: 'Archived alert',
        category: 'operational',
        enabled: false,
        isDefault: false,
      },
    ];
    const taxonomyByKey = buildAlertTaxonomyMap(taxonomy);

    expect(resolveAlertTypeDisplayLabel('custom_disabled', taxonomyByKey, translate)).toBe(
      'Archived alert',
    );
    expect(
      buildAlertTypeOptions({
        taxonomy,
        observedTypes: [],
        translate,
      }),
    ).toEqual([]);
    expect(
      buildAlertTypeOptions({
        taxonomy,
        observedTypes: ['custom_disabled'],
        translate,
      }),
    ).toEqual([{ key: 'custom_disabled', label: 'Archived alert' }]);
    expect(
      countAlertCategories([
        { category: 'operational' },
        { category: 'suspicious' },
        { category: 'suspicious' },
      ]),
    ).toEqual({ operational: 1, suspicious: 2 });
  });

  it('sorts banner alerts suspicious-first in all mode and most recent first within a category', () => {
    const items = [
      { id: 'op-older', category: 'operational', tsValue: 100 },
      { id: 'sus-newer', category: 'suspicious', tsValue: 300 },
      { id: 'sus-older', category: 'suspicious', tsValue: 200 },
      { id: 'op-newer', category: 'operational', tsValue: 400 },
    ];

    expect(sortAlertsForBanner(items, 'all').map((item) => item.id)).toEqual([
      'sus-newer',
      'sus-older',
      'op-newer',
      'op-older',
    ]);
    expect(
      sortAlertsForBanner(
        items.filter((item) => item.category === 'operational'),
        'operational',
      ).map((item) => item.id),
    ).toEqual(['op-newer', 'op-older']);
  });

  it('falls back cleanly when taxonomy is unavailable', () => {
    const emptyMap = buildAlertTaxonomyMap([]);

    expect(resolveAlertTypeDisplayLabel('custom_type', emptyMap, translate)).toBe('Alert type unavailable');
    expect(humanizeAlertTypeKey('custom_type')).toBe('custom type');
    expect(isAlertTypeInTaxonomy('custom_type', emptyMap, false)).toBe(true);
    expect(
      buildAlertTypeOptions({
        taxonomy: [],
        observedTypes: ['custom_type'],
        translate,
      }),
    ).toEqual([{ key: 'custom_type', label: 'Alert type unavailable' }]);
  });

  it('keeps built-in default taxonomy visible when tenant storage is empty', () => {
    const merged = mergeAlertTaxonomyWithDefaultEntries([]);

    expect(merged.map((entry) => entry.key)).toContain('watchlist_match');
    expect(merged.map((entry) => entry.key)).toContain('ai_rule_restricted_presence');
    expect(merged.every((entry) => entry.isDefault)).toBe(true);
  });

  it('preserves complete configured policy rows and severity when filling defaults', () => {
    const configured: AlertTypeDefinition = {
      id: 'saved-watchlist',
      key: 'watchlist_match',
      label: 'VIP watchlist match',
      category: 'suspicious',
      defaultSeverity: 'critical',
      enabled: true,
      isDefault: false,
      scope: { siteIds: ['site-a'] },
      notifications: { notifyOnSeverities: ['critical'] },
    };
    const merged: AlertTypeDefinition[] = mergeAlertTaxonomyWithDefaultEntries([configured]);

    expect(merged.filter((entry) => entry.key === configured.key)).toEqual([configured]);
    expect(merged.find((entry) => entry.key === configured.key)).toBe(configured);
    expect(merged.every((entry) => Boolean(entry.defaultSeverity))).toBe(true);
  });

  it('keeps tenant custom taxonomy rows while filling only missing defaults', () => {
    const merged = mergeAlertTaxonomyWithDefaultEntries([
      {
        key: 'watchlist_match',
        label: 'VIP watchlist match',
        category: 'suspicious',
        enabled: true,
        isDefault: false,
      },
      {
        key: 'custom_gate_alarm',
        label: 'Custom gate alarm',
        category: 'operational',
        enabled: true,
        isDefault: false,
      },
    ]);

    expect(merged.filter((entry) => entry.key === 'watchlist_match')).toEqual([
      expect.objectContaining({
        label: 'VIP watchlist match',
        isDefault: false,
      }),
    ]);
    expect(merged).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'custom_gate_alarm' }),
        expect.objectContaining({ key: 'ai_rule_restricted_presence', isDefault: true }),
      ]),
    );
  });
});
