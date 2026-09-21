'use client';

import { Clock3, DoorOpen, MapPin, Users } from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { ADMIN_DRAWING_TOOL_ACCESS, hasAccess } from '@/lib/access-control';
import type { OperatorFact, OperatorSiteFacts } from '@/lib/operator-facts';
import { factDisplayValue, reasonKey } from '@/lib/operator-facts';

type Props = {
  siteId: string | null;
  facts: OperatorSiteFacts | null;
  loading: boolean;
  error: string | null;
  className?: string;
};

const PEOPLE_COUNTING_SETUP_HREF = '/admin/tools/drawing';
const PEOPLE_COUNTING_SETUP_ACCESS = ADMIN_DRAWING_TOOL_ACCESS;

const ESTIMATE_SETUP_ERROR_KEYS = {
  exterior_configuration_missing: 'boundary_set_missing',
  exterior_coverage_unconfirmed: 'coverage_unconfirmed',
  exterior_overlap_unconfirmed: 'coverage_unconfirmed',
  opening_baseline_missing: 'opening_baseline_invalid',
  site_time_policy_missing: 'time_policy_missing',
} as const;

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

function EstimateSetupNotice({
  fact,
  canConfigure,
  testId,
}: {
  fact: OperatorFact;
  canConfigure: boolean;
  testId: string;
}) {
  const setup = useTranslations('inventory.site.peopleCounting');
  const locale = useLocale();
  const setupErrorKey =
    ESTIMATE_SETUP_ERROR_KEYS[fact.reason as keyof typeof ESTIMATE_SETUP_ERROR_KEYS];

  if (fact.status !== 'unavailable' || !setupErrorKey) return null;

  return (
    <div
      data-testid={`${testId}-setup-required`}
      className="mt-4 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300"
    >
      <p>
        {setup('notReady')}. {setup(`errors.${setupErrorKey}` as never)}
      </p>
      {canConfigure ? (
        <Link
          href={{ pathname: `/${locale}${PEOPLE_COUNTING_SETUP_HREF}` }}
          data-testid={`${testId}-setup-link`}
          className="mt-2 inline-flex font-semibold underline underline-offset-2"
        >
          {locale.startsWith('ar') ? 'مراجعة إعداد القياسات' : 'Review measurement configuration'}
        </Link>
      ) : null}
    </div>
  );
}

function Value({ fact, testId }: { fact: OperatorFact; testId: string }) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const value = factDisplayValue(fact);
  return (
    <div>
      <div
        data-testid={testId}
        data-status={fact.status}
        className="text-foreground text-3xl font-bold tabular-nums"
      >
        {value === null ? t('unavailable') : new Intl.NumberFormat(locale).format(value)}
      </div>
      {fact.status === 'unavailable' ? (
        <p
          className="mt-1 text-xs text-amber-600 dark:text-amber-400"
          data-testid={`${testId}-reason`}
        >
          {t(`reasons.${reasonKey(fact.reason)}` as never)}
        </p>
      ) : fact.quality.state !== 'good' ? (
        <p className="mt-1 text-xs text-amber-600 dark:text-amber-400">
          {t(`quality.${fact.quality.state}` as never)}
        </p>
      ) : null}
    </div>
  );
}

function InlineValue({ fact, testId }: { fact: OperatorFact; testId: string }) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const value = factDisplayValue(fact);
  return (
    <span data-testid={testId} data-status={fact.status} className="font-semibold tabular-nums">
      {value === null ? t('unavailable') : new Intl.NumberFormat(locale).format(value)}
    </span>
  );
}

export function OperatorFactsPanel({ siteId, facts, loading, error, className = '' }: Props) {
  const locale = useLocale();
  const t = useTranslations('analytics.operatorFacts');
  const { access } = useEffectiveAccess();
  const canConfigurePeopleCounting = hasAccess(access, PEOPLE_COUNTING_SETUP_ACCESS);
  const isRtl = locale.toLowerCase().startsWith('ar');
  const missingSiteEstimate =
    facts &&
    !facts.boundaries.some(({ mallOccupancyEstimate }) =>
      ['mall', 'site'].includes(mallOccupancyEstimate.scope.kind),
    )
      ? unavailableSiteEstimate(facts)
      : null;

  return (
    <section
      aria-labelledby="operator-facts-title"
      data-testid="operator-facts-panel"
      dir={isRtl ? 'rtl' : 'ltr'}
      className={`border-border bg-card rounded-xl border p-4 shadow-sm sm:p-5 ${className}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="text-muted-foreground flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.2em]">
            <Users className="h-4 w-4" aria-hidden />
            {t('eyebrow')}
          </div>
          <h2 id="operator-facts-title" className="text-foreground mt-1 text-lg font-semibold">
            {t('title')}
          </h2>
          <p className="text-muted-foreground mt-1 max-w-3xl text-sm">{t('description')}</p>
        </div>
        {facts?.reportingTime.status === 'available' ? (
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
        ) : null}
      </div>

      {!siteId ? (
        <div
          className="border-border bg-muted/20 text-muted-foreground mt-4 rounded-lg border border-dashed px-4 py-8 text-center text-sm"
          data-testid="operator-facts-select-site"
        >
          {t('selectSite')}
        </div>
      ) : loading ? (
        <div className="mt-4 grid gap-3 md:grid-cols-2" data-testid="operator-facts-loading">
          <div className="bg-muted/40 h-40 animate-pulse rounded-lg" />
          <div className="bg-muted/40 h-40 animate-pulse rounded-lg" />
        </div>
      ) : error || !facts ? (
        <div
          className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-6 text-sm text-amber-700 dark:text-amber-300"
          data-testid="operator-facts-unavailable"
        >
          <strong>{t('unavailable')}.</strong> {t('safeFallback')}
        </div>
      ) : (
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {facts.areas.map((fact) => (
            <article
              key={`${fact.scope.id}:${fact.metric}`}
              data-testid={`area-fact-${fact.scope.id}`}
              className="border-border bg-muted/20 rounded-lg border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
                    <MapPin className="h-3.5 w-3.5" aria-hidden />
                    {fact.scope.label}
                  </div>
                  <p className="text-muted-foreground mt-3 text-[10px] font-bold uppercase tracking-[0.18em]">
                    {t('peopleHereNow')}
                  </p>
                  <Value fact={fact} testId={`area-fact-${fact.scope.id}-value`} />
                </div>
                <span className="border-border text-muted-foreground rounded-md border px-2 py-1 text-[10px] font-semibold uppercase">
                  {t('directAreaCount')}
                </span>
              </div>
              <p className="text-muted-foreground mt-4 text-xs">{t('zeroAndUnavailable')}</p>
              {fact.observedAt ? (
                <p
                  className="text-muted-foreground mt-2 text-[11px]"
                  data-testid={`area-fact-${fact.scope.id}-observed`}
                >
                  {t('observedAt', {
                    value: new Intl.DateTimeFormat(locale, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      ...(fact.timezone ? { timeZone: fact.timezone } : {}),
                    }).format(new Date(fact.observedAt)),
                  })}
                </p>
              ) : null}
            </article>
          ))}

          {facts.boundaries.map((boundary) => (
            <article
              key={boundary.boundarySetId}
              data-testid={`boundary-fact-${boundary.boundarySetId}`}
              className="border-border bg-muted/20 rounded-lg border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
                    <DoorOpen className="h-3.5 w-3.5" aria-hidden />
                    {boundary.label}
                  </div>
                  <p className="text-muted-foreground mt-3 text-[10px] font-bold uppercase tracking-[0.18em]">
                    {t('mallEstimate')}
                  </p>
                  <Value
                    fact={boundary.mallOccupancyEstimate}
                    testId={`boundary-fact-${boundary.boundarySetId}-estimate`}
                  />
                </div>
                <span className="border-border text-muted-foreground max-w-[13rem] rounded-md border px-2 py-1 text-right text-[10px] font-semibold uppercase rtl:text-left">
                  {t('estimateMethod')}
                </span>
              </div>
              <dl className="border-border mt-4 grid gap-3 border-t pt-3 text-xs sm:grid-cols-2">
                <div>
                  <dt className="text-muted-foreground">{t('latestMovement')}</dt>
                  <dd className="text-foreground mt-1 flex flex-wrap gap-1.5">
                    <InlineValue
                      fact={boundary.latestActivity.entries}
                      testId={`boundary-fact-${boundary.boundarySetId}-latest-entries`}
                    />
                    <span>{t('entered')}</span>
                    <span aria-hidden>·</span>
                    <InlineValue
                      fact={boundary.latestActivity.exits}
                      testId={`boundary-fact-${boundary.boundarySetId}-latest-exits`}
                    />
                    <span>{t('exited')}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t('reportingDayTotals')}</dt>
                  <dd className="text-foreground mt-1 flex flex-wrap gap-1.5">
                    <InlineValue
                      fact={boundary.businessDayTotals.entries}
                      testId={`boundary-fact-${boundary.boundarySetId}-day-entries`}
                    />
                    <span>{t('entered')}</span>
                    <span aria-hidden>·</span>
                    <InlineValue
                      fact={boundary.businessDayTotals.exits}
                      testId={`boundary-fact-${boundary.boundarySetId}-day-exits`}
                    />
                    <span>{t('exited')}</span>
                  </dd>
                </div>
              </dl>
              <EstimateSetupNotice
                fact={boundary.mallOccupancyEstimate}
                canConfigure={canConfigurePeopleCounting}
                testId={`boundary-fact-${boundary.boundarySetId}`}
              />
            </article>
          ))}

          {missingSiteEstimate ? (
            <article
              data-testid="whole-site-estimate-unavailable"
              data-status="unavailable"
              className="border-border bg-muted/20 rounded-lg border p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
                    <DoorOpen className="h-3.5 w-3.5" aria-hidden />
                    {facts.siteLabel}
                  </div>
                  <p className="text-muted-foreground mt-3 text-[10px] font-bold uppercase tracking-[0.18em]">
                    {t('mallEstimate')}
                  </p>
                  <Value fact={missingSiteEstimate} testId="whole-site-estimate-value" />
                </div>
                <span className="border-border text-muted-foreground max-w-[13rem] rounded-md border px-2 py-1 text-right text-[10px] font-semibold uppercase rtl:text-left">
                  {t('estimateMethod')}
                </span>
              </div>
              <EstimateSetupNotice
                fact={missingSiteEstimate}
                canConfigure={canConfigurePeopleCounting}
                testId="whole-site-estimate"
              />
            </article>
          ) : null}

          {facts.areas.length === 0 && facts.boundaries.length === 0 ? (
            <div
              className="border-border bg-muted/20 text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm lg:col-span-2"
              data-testid="operator-facts-empty"
            >
              {t('empty')}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
