'use client';

import { Clock3, DoorOpen, MapPin, Users } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';
import { factDisplayValue, reasonKey } from '@/lib/operator-facts';
import type { RecordedCrossingActivity } from '@/lib/recorded-crossing-activity';
import type { EntryFlowRange } from '@/lib/analytics-entry-flow';
import { operatorReadingEpoch, readOperatorSnapshot, removeOperatorSnapshot, writeOperatorSnapshot } from '@/lib/operator-reading-cache';

type Props = {
  siteId: string | null;
  facts: OperatorSiteFacts | null;
  loading: boolean;
  error: string | null;
  className?: string;
  areasOnly?: boolean;
  recordedActivity?: RecordedCrossingActivity | null;
  recordedRange?: EntryFlowRange;
  expectedTenantId?: string;
  readingScope?: string | null;
  accessPolicy?: string | null;
};

function unavailableSiteEstimate(facts: OperatorSiteFacts): OperatorFact {
  return {
    responseVersion: 'operator.fact.v1',
    contractVersion: 2,
    tenantId: facts.tenantId,
    metric: 'mall_occupancy_estimate',
    unit: 'people',
    calculation: 'entry_exit_balance',
    scope: { kind: 'site', id: facts.siteId, label: facts.siteLabel },
    status: 'unavailable',
    value: null,
    observedAt: null,
    businessDate: null,
    timezone: null,
    timePolicyVersion: null,
    quality: { state: 'unknown', reason: 'exterior_configuration_missing' },
    source: null,
    reason: 'exterior_configuration_missing',
  };
}

function Value({ fact, testId, delayed = false }: { fact: OperatorFact; testId: string; delayed?: boolean }) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const value = factDisplayValue(fact);
  const stale = delayed || fact.quality.state === 'stale';
  return (
    <div>
      <div
        data-testid={testId}
        data-status={stale && value !== null ? 'stale' : fact.status}
        className="text-foreground text-3xl font-bold tabular-nums"
      >
        {value === null ? t('unavailable') : new Intl.NumberFormat(locale).format(value)}
      </div>
      {stale && value !== null && fact.observedAt ? (
        <p className="text-muted-foreground mt-1 text-xs">
          {t('lastRecorded', {
            value: new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium', timeStyle: 'short',
              ...(fact.timezone ? { timeZone: fact.timezone } : {}),
            }).format(new Date(fact.observedAt)),
          })}
        </p>
      ) : null}
      {fact.status === 'unavailable' ? (
        <p
          className="mt-1 text-xs text-amber-600 dark:text-amber-400"
          data-testid={`${testId}-reason`}
        >
          {t(`reasons.${reasonKey(fact.reason ?? fact.quality.reason)}` as never)}
        </p>
      ) : fact.quality.state !== 'good' ? (
        <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
          {t(`quality.${fact.quality.state}` as never)}
        </p>
      ) : null}
    </div>
  );
}

function InlineValue({ fact, testId, delayed = false }: { fact: OperatorFact; testId: string; delayed?: boolean }) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const value = factDisplayValue(fact);
  return (
    <span data-testid={testId} data-status={(delayed || fact.quality.state === 'stale') && value !== null ? 'stale' : fact.status} className="font-semibold tabular-nums">
      {value === null ? t('unavailable') : new Intl.NumberFormat(locale).format(value)}
    </span>
  );
}

function RecordedCounts({ activity, range = 'Day' }: { activity: Extract<RecordedCrossingActivity, { status: 'available' }>; range?: EntryFlowRange }) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  return <div data-testid="recorded-crossing-counts">
    <dt className="text-muted-foreground">{t(range === 'Day' ? 'recordedToday' : 'recordedPeriod')}</dt>
    <dd className="text-foreground mt-1 flex flex-wrap gap-1.5">
      <span className="font-semibold tabular-nums" data-testid="recorded-crossing-entries">{new Intl.NumberFormat(locale).format(activity.entries)}</span>
      <span>{t('entered')}</span><span aria-hidden>·</span>
      <span className="font-semibold tabular-nums" data-testid="recorded-crossing-exits">{new Intl.NumberFormat(locale).format(activity.exits)}</span><span>{t('exited')}</span>
    </dd>
    <dd>
    {activity.coverage === 'partial' ? <p className="text-muted-foreground mt-1" data-testid="recorded-crossing-partial">{t('recordedPartial')}</p> : null}
    <p className="text-muted-foreground mt-1 text-xs">{t('recordedThrough', { value: new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium', timeStyle: 'short', timeZone: activity.timezone,
    }).format(new Date(activity.observedAt)) })}</p>
    </dd>
  </div>;
}

function areaSelectionKey(tenantId: string, siteId: string) {
  return JSON.stringify(['operator-area-selection', tenantId, siteId]);
}

function SiteCounts({ facts, delayed, recordedActivity, recordedRange, readingScope, accessPolicy, areasOnly }: {
  facts: OperatorSiteFacts; delayed: boolean; recordedActivity?: RecordedCrossingActivity | null; recordedRange?: EntryFlowRange;
  readingScope: string | null; accessPolicy: string | null; areasOnly: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const searchId = useId();
  const areaId = useId();
  const [search, setSearch] = useState('');
  const areas = facts.areas.filter((fact) =>
    fact.tenantId === facts.tenantId && fact.metric === 'area_people_count' &&
    fact.scope.kind === 'named_area',
  );
  const selectionCacheKey = areaSelectionKey(facts.tenantId, facts.siteId);
  const selectionEpoch = operatorReadingEpoch();
  const retainedSelection = readOperatorSnapshot<string>(readingScope, accessPolicy, selectionCacheKey);
  const [selectedId, setSelectedId] = useState(retainedSelection ?? '');
  const selectArea = (id: string) => {
    setSelectedId(id);
    if (readingScope) writeOperatorSnapshot(readingScope, accessPolicy, selectionCacheKey, id, selectionEpoch);
  };
  const matches = areas.filter((fact) => fact.scope.label.toLocaleLowerCase(locale)
    .includes(search.trim().toLocaleLowerCase(locale)));
  const options = matches.slice(0, 50);
  const selectedArea = areas.find((fact) => fact.scope.id === selectedId);
  // Areas may overlap: only the owner's whole-site estimate can supply this total.
  const siteBoundaries = facts.boundaries.filter(({ mallOccupancyEstimate: fact }) =>
    fact.tenantId === facts.tenantId && ['site', 'mall'].includes(fact.scope.kind) &&
    fact.scope.id === facts.siteId,
  );
  const boundary = siteBoundaries.length === 1 ? siteBoundaries[0] : null;
  const estimate = boundary?.mallOccupancyEstimate ?? unavailableSiteEstimate(facts);
  const recorded = recordedActivity?.status === 'available' && recordedActivity.siteId === facts.siteId &&
    recordedActivity.tenantId === facts.tenantId ? recordedActivity : null;
  const exactDay = boundary?.businessDayTotals.entries.status === 'available' &&
    boundary.businessDayTotals.exits.status === 'available' &&
    boundary.businessDayTotals.entries.quality.state === 'good' && boundary.businessDayTotals.exits.quality.state === 'good';

  useEffect(() => {
    if (selectedId && !selectedArea) {
      setSelectedId('');
      if (readOperatorSnapshot<string>(readingScope, accessPolicy, selectionCacheKey) === selectedId) {
        removeOperatorSnapshot(selectionCacheKey);
      }
    }
  }, [selectedId, selectedArea, selectionCacheKey, readingScope, accessPolicy]);

  return (
    <div className="mt-4 space-y-4">
      {delayed ? (
        <p className="text-muted-foreground text-sm" role="status">{t('updatesDelayed')}</p>
      ) : null}
      {!areasOnly ? <article
        data-testid="site-total-summary"
        className="border-border bg-muted/20 rounded-lg border p-4"
      >
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
          <DoorOpen className="h-3.5 w-3.5" aria-hidden />
          {facts.siteLabel}
        </div>
        <h3 className="text-foreground mt-3 text-sm font-semibold">{t('siteTotal')}</h3>
        <p className="text-muted-foreground mb-1 text-xs">{t('estimated')}</p>
        <Value fact={estimate} delayed={delayed}
          testId={boundary ? `boundary-fact-${boundary.boundarySetId}-estimate` : 'whole-site-estimate-value'} />
        {boundary ? (
          <dl className="border-border mt-4 grid gap-3 border-t pt-3 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t('latestMovement')}</dt>
              <dd className="text-foreground mt-1 flex flex-wrap gap-1.5">
                <InlineValue fact={boundary.latestActivity.entries}
                  testId={`boundary-fact-${boundary.boundarySetId}-latest-entries`} delayed={delayed} />
                <span>{t('entered')}</span><span aria-hidden>·</span>
                <InlineValue fact={boundary.latestActivity.exits}
                  testId={`boundary-fact-${boundary.boundarySetId}-latest-exits`} delayed={delayed} />
                <span>{t('exited')}</span>
              </dd>
            </div>
            {recorded && !exactDay ? <RecordedCounts activity={recorded} range={recordedRange} /> : <div>
              <dt className="text-muted-foreground">{t('reportingDayTotals')}</dt>
              <dd className="text-foreground mt-1 flex flex-wrap gap-1.5">
                <InlineValue fact={boundary.businessDayTotals.entries}
                  testId={`boundary-fact-${boundary.boundarySetId}-day-entries`} delayed={delayed} />
                <span>{t('entered')}</span><span aria-hidden>·</span>
                <InlineValue fact={boundary.businessDayTotals.exits}
                  testId={`boundary-fact-${boundary.boundarySetId}-day-exits`} delayed={delayed} />
                <span>{t('exited')}</span>
              </dd>
            </div>}
          </dl>
        ) : recorded ? <dl className="mt-4 text-xs"><RecordedCounts activity={recorded} range={recordedRange} /></dl> : null}
      </article> : null}

      <div className="border-border rounded-lg border p-4" data-testid="area-counts-selector">
        {!areasOnly ? <h3 className="text-foreground text-sm font-semibold">{t('areaCounts')}</h3> : null}
        <p className="text-muted-foreground mt-1 text-sm">{t('areaCountsDescription')}</p>
        {areas.length ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={searchId} className="text-foreground mb-1 block text-xs font-medium">{t('searchAreas')}</label>
              <Input id={searchId} type="search" value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t('searchAreasPlaceholder')} />
            </div>
            <div>
              <label htmlFor={areaId} className="text-foreground mb-1 block text-xs font-medium">{t('selectArea')}</label>
              <Select value={selectedArea?.scope.id ?? ''} onValueChange={selectArea} disabled={!options.length}
                dir={locale.toLowerCase().startsWith('ar') ? 'rtl' : 'ltr'}>
                <SelectTrigger id={areaId} aria-describedby={`${areaId}-results`}>
                  <SelectValue placeholder={t('chooseArea')}>{selectedArea?.scope.label}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {options.map((fact) => (
                    <SelectItem key={fact.scope.id} value={fact.scope.id}>{fact.scope.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p id={`${areaId}-results`} className="text-muted-foreground text-xs sm:col-span-2" role="status">
              {matches.length === 0 ? t('noMatchingAreas') : matches.length > options.length ?
                t('narrowAreaSearch', { count: options.length }) : !selectedArea ? t('chooseAreaPrompt') : null}
            </p>
          </div>
        ) : (
          <p className="text-muted-foreground mt-3 text-sm" data-testid="operator-facts-empty">{t('noAreas')}</p>
        )}
        {selectedArea ? (
          <article data-testid={`area-fact-${selectedArea.scope.id}`} className="border-border mt-4 border-t pt-4">
            <div className="text-foreground flex items-center gap-1.5 text-sm font-medium">
              <MapPin className="h-4 w-4" aria-hidden />
              {selectedArea.scope.label}
            </div>
            <p className="text-muted-foreground mt-3 text-xs">
              {t(delayed || selectedArea.quality.state === 'stale' ? 'lastReading' : 'peopleInArea')}
            </p>
            <Value fact={selectedArea} testId={`area-fact-${selectedArea.scope.id}-value`} delayed={delayed} />
            {selectedArea.observedAt && (selectedArea.status === 'unavailable' ||
              (!delayed && selectedArea.quality.state !== 'stale')) ? (
              <p className="text-muted-foreground mt-2 text-xs" data-testid={`area-fact-${selectedArea.scope.id}-observed`}>
                {t('observedAt', { value: new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium', timeStyle: 'short',
                  ...(selectedArea.timezone ? { timeZone: selectedArea.timezone } : {}),
                }).format(new Date(selectedArea.observedAt)) })}
              </p>
            ) : null}
          </article>
        ) : null}
      </div>
    </div>
  );
}

export function OperatorFactsPanel({ siteId, facts: receivedFacts, loading, error, className = '', areasOnly = false, recordedActivity, recordedRange, expectedTenantId, readingScope = null, accessPolicy = null }: Props) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const titleId = useId();
  const isRtl = locale.toLowerCase().startsWith('ar');
  const delayed = Boolean(error) || loading;
  const facts = expectedTenantId && expectedTenantId.trim() === expectedTenantId && receivedFacts?.siteId === siteId && receivedFacts.tenantId === expectedTenantId ? receivedFacts : null;

  useEffect(() => {
    if (!facts && error && !loading && expectedTenantId && siteId) {
      const key = areaSelectionKey(expectedTenantId, siteId);
      if (readOperatorSnapshot<string>(readingScope, accessPolicy, key) !== null) removeOperatorSnapshot(key);
    }
  }, [facts, error, loading, expectedTenantId, siteId, readingScope, accessPolicy]);

  return (
    <section
      aria-labelledby={titleId}
      data-testid="operator-facts-panel"
      dir={isRtl ? 'rtl' : 'ltr'}
      className={`border-border bg-card rounded-xl border p-4 shadow-sm sm:p-5 ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        {areasOnly ? (
          <h2 id={titleId} className="text-foreground text-lg font-semibold">{t('areaCounts')}</h2>
        ) : <div>
          <div className="text-muted-foreground flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em]">
            <Users className="h-4 w-4" aria-hidden />
            {t('eyebrow')}
          </div>
          <h2 id={titleId} className="text-foreground mt-1 text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-muted-foreground mt-1 max-w-3xl text-sm">{t('description')}</p>
        </div>}
        {!areasOnly && (facts?.reportingTime.status === 'available' ? (
          <div
            data-testid="reporting-time-policy"
            className="border-border bg-muted/30 text-muted-foreground flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-xs"
          >
            <Clock3 className="h-4 w-4" aria-hidden />
            <span>
              {t('reportingDay', {
                timezone: facts.reportingTime.ianaTimezone,
                start: facts.reportingTime.businessDayStartsAt,
                date: facts.reportingTime.window.businessDate,
              })}
            </span>
          </div>
        ) : facts ? (
          <div
            data-testid="reporting-time-policy"
            data-status="unavailable"
            className="flex shrink-0 items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
          >
            <Clock3 className="h-4 w-4" aria-hidden />
            {t('reportingTimeUnavailable')}
          </div>
        ) : null)}
      </div>

      {!siteId ? (
        <div
          className="border-border bg-muted/20 text-muted-foreground mt-4 rounded-lg border border-dashed px-4 py-8 text-center text-sm"
          data-testid="operator-facts-select-site"
        >
          {t('selectSite')}
        </div>
      ) : loading && !facts ? (
        <div className="mt-4 grid gap-3 md:grid-cols-2" data-testid="operator-facts-loading">
          <div className="bg-muted/40 h-40 animate-pulse rounded-lg" />
          <div className="bg-muted/40 h-40 animate-pulse rounded-lg" />
        </div>
      ) : !facts ? (
        <div
          className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-6 text-sm text-amber-700 dark:text-amber-300"
          data-testid="operator-facts-unavailable"
        >
          <strong>{t('unavailable')}.</strong> {t('safeFallback')}
        </div>
      ) : (
        <SiteCounts key={JSON.stringify([facts.tenantId, facts.siteId, readingScope, accessPolicy])}
          facts={facts} delayed={delayed} recordedActivity={recordedActivity} recordedRange={recordedRange}
          readingScope={readingScope} accessPolicy={accessPolicy} areasOnly={areasOnly} />
      )}
      {!areasOnly && !facts && recordedActivity?.status === 'available' && recordedActivity.siteId === siteId && recordedActivity.tenantId === expectedTenantId ? (
        <dl className="border-border mt-4 rounded-lg border p-4 text-xs">
          <RecordedCounts activity={recordedActivity} range={recordedRange} />
        </dl>
      ) : null}
    </section>
  );
}
