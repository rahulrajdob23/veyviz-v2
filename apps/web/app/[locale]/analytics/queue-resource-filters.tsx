'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { displayResourceName, operatorTerm, unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';
import type { InventoryCamera } from '@veyviz/shared';
import { useZonesRegistry } from '@/hooks/use-mock-data';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { hasAccess } from '@/lib/access-control';
import { getCameraCalibration } from '@/lib/calibration/camera-calibration-client';

type NamedResource = { id: string; name?: string; context?: string; geometryId?: string };
export type InfrastructureAlertGroup = { name: string; resourceId?: string; resourceNameAvailable?: boolean; count: number; category?: string };

export function namedInfrastructureGroups(groups: InfrastructureAlertGroup[], category: string, resources: NamedResource[], kind: 'floor' | 'zone', locale: string) {
  const counts = new Map<string, InfrastructureAlertGroup>();
  for (const group of groups) {
    if (category !== 'all' && group.category !== category) continue;
    const legacyMatches = resources.filter((row) => row.id === group.name || row.name === group.name);
    const resource = group.resourceId
      ? resources.find((row) => row.id === group.resourceId)
      : legacyMatches.length === 1 ? legacyMatches[0] : undefined;
    const resolvedName = group.resourceNameAvailable === false
      ? unavailableLabel(kind, locale)
      : displayResourceName(resource?.name ?? (group.resourceNameAvailable === true ? group.name : undefined), kind, locale);
    const name = resource?.context && resource.name && resources.some((row) => row.id !== resource.id && row.name === resource.name)
      ? `${resolvedName} · ${resource.context}` : resolvedName;
    const key = group.resourceId ?? group.name;
    const previous = counts.get(key);
    counts.set(key, { ...group, name, count: (previous?.count ?? 0) + group.count });
  }
  return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

type FilterKey = 'zoneId' | 'ruleIntent' | 'ruleId' | 'geometryId';
type DrawingNames = { cameraId: string; loading: boolean; rules: NamedResource[]; areas: NamedResource[]; rulesUnavailable?: boolean; areasUnavailable?: boolean };
const RULE_INTENTS = ['entry_line', 'exit_line', 'passage_line', 'count_zone', 'queue_zone', 'dwell_zone', 'restricted_zone', 'lpr_gate'];

export function QueueResourceFilters({ filters, onChange, cameras, floors }: {
  filters: Record<FilterKey, string> & { cameraId: string };
  onChange: (key: FilterKey, value: string) => void;
  cameras: InventoryCamera[];
  floors: Array<{ id: string; name: string }>;
}) {
  const t = useTranslations('analytics.page.queue');
  const locale = useLocale();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canReadRules = !accessLoading && hasAccess(access, { any: ['topology.ai_rule_criteria.read'] });
  const canReadAreas = !accessLoading && hasAccess(access, { any: ['topology.polygons.read'] });
  const registry = useZonesRegistry();
  const zones = registry.loading || registry.error || registry.stale ? [] : registry.zones.filter((zone) => floors.some((floor) => floor.id === zone.floorId))
    .map((zone) => ({ ...zone, context: floors.find((floor) => floor.id === zone.floorId)?.name }));
  const camera = cameras.find((row) => row.id === filters.cameraId && row.permitted !== false);
  const registryId = camera?.id;
  const [drawing, setDrawing] = useState<DrawingNames>({ cameraId: '', loading: false, rules: [], areas: [] });
  useEffect(() => {
    if (!registryId || (!canReadRules && !canReadAreas)) return;
    let current = true;
    setDrawing({ cameraId: registryId, loading: true, rules: [], areas: [] });
    const rules = canReadRules ? fetch(`/web-api/topology/cameras/${encodeURIComponent(registryId)}/drawing-rules`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Rule names unavailable');
        const payload = await response.json() as { data?: Array<{ ruleId: string; name?: string; geometryId?: string; withdrawn?: boolean }> };
        return (payload.data ?? []).filter((rule) => !rule.withdrawn).map((rule) => ({ id: rule.ruleId, name: rule.name, geometryId: rule.geometryId }));
      }) : Promise.resolve([]);
    const areas = canReadAreas ? getCameraCalibration(registryId).then((payload) => {
      const published = payload.data?.published;
      return published ? [...published.entranceLines, ...published.perimeterPolygons, ...published.ignoreRegions]
        .map((area) => ({ id: area.id, name: area.name })) : [];
    }) : Promise.resolve([]);
    void Promise.allSettled([rules, areas]).then(([ruleResult, areaResult]) => {
      if (current) setDrawing({ cameraId: registryId, loading: false,
        rules: ruleResult.status === 'fulfilled' ? ruleResult.value : [],
        areas: areaResult.status === 'fulfilled' ? areaResult.value : [],
        rulesUnavailable: ruleResult.status === 'rejected', areasUnavailable: areaResult.status === 'rejected' });
    });
    return () => { current = false; };
  }, [registryId, canReadAreas, canReadRules]);
  const loaded = drawing.cameraId === registryId;
  const rules = loaded && canReadRules ? drawing.rules.map((rule) => ({ ...rule,
    context: canReadAreas ? drawing.areas.find((area) => area.id === rule.geometryId)?.name : undefined,
  })) : [];
  const areas = loaded && canReadAreas ? drawing.areas : [];
  const loading = Boolean(registryId) && (!loaded || drawing.loading);
  const options: Array<{ key: FilterKey; label: string; all: string; kind: string; rows: NamedResource[]; loading?: boolean; disabled?: boolean }> = [
    { key: 'zoneId', label: t('zoneLabel'), all: t('allZones'), kind: 'zone', rows: zones, loading: registry.loading, disabled: Boolean(registry.error) || registry.stale },
    { key: 'ruleIntent', label: t('ruleTypeLabel'), all: t('allRuleTypes'), kind: 'rule', rows: RULE_INTENTS.map((id) => ({ id, name: operatorTerm(id, locale) })) },
    { key: 'ruleId', label: t('ruleLabel'), all: !registryId ? t('selectCameraFirst') : !canReadRules || drawing.rulesUnavailable ? unavailableLabel('rule', locale) : t('allRules'), kind: 'rule', rows: rules, loading: canReadRules && loading, disabled: !registryId || !canReadRules || drawing.rulesUnavailable },
    { key: 'geometryId', label: t('areaLabel'), all: !registryId ? t('selectCameraFirst') : !canReadAreas || drawing.areasUnavailable ? unavailableLabel('area', locale) : t('allAreas'), kind: 'area', rows: areas, loading: canReadAreas && loading, disabled: !registryId || !canReadAreas || drawing.areasUnavailable },
  ];
  return <>{options.map((option) => <label key={option.key} className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
    {option.label}
    <select aria-label={option.label} value={filters[option.key]} disabled={option.loading || option.disabled}
      onChange={(event) => onChange(option.key, event.target.value)}
      className="border-border bg-background text-foreground whitespace-pre-wrap rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500">
      <option value="">{option.loading ? t('loadingNames') : option.all}</option>
      {filters[option.key] && !option.rows.some((row) => row.id === filters[option.key])
        ? <option value={filters[option.key]} disabled>{unavailableLabel(option.kind, locale)}</option> : null}
      {option.rows.map((row) => <option key={row.id} value={row.id}>{displayResourceName(row.name, option.kind, locale)}{row.context ? ` · ${row.context}` : ''}</option>)}
    </select>
  </label>)}</>;
}
