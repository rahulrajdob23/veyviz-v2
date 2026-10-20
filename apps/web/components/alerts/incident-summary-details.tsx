'use client';

import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { ALERTS_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import { useLocale, useTranslations } from 'next-intl';
import { isRtlLocale } from '@/lib/i18n';
import { buildAiRuleAlertProvenance } from '@/lib/ai-rule-alert-summary';
import { unavailableLabel } from '@veyviz/shared/dist/domain/operator-presentation';

type IncidentSummaryDetailsProps = {
  summary?: string;
  ruleName?: string;
  drawingAreaName?: string;
  drawingAreaReferenced?: boolean;
  detectionCount?: number;
  firstSeenAt?: number;
  lastSeenAt?: number;
  payload?: Record<string, unknown>;
};

function formatTime(timestamp: number | undefined, locale: string) {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return '--';
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    new Date(timestamp),
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function IncidentSummaryDetails({
  summary,
  ruleName,
  drawingAreaName,
  drawingAreaReferenced,
  detectionCount,
  firstSeenAt,
  lastSeenAt,
  payload,
}: IncidentSummaryDetailsProps) {
  const locale = useLocale();
  const { access } = useEffectiveAccess();
  const canTroubleshoot = Boolean(access?.roles?.includes('admin') && hasAccess(access, ALERTS_NAV_ACCESS));
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(locale);
  const provenance = buildAiRuleAlertProvenance(payload);
  const hasDetectionCount = typeof detectionCount === 'number' && Number.isFinite(detectionCount);
  const aiRule = asRecord(payload?.aiRule);
  const metrics = asRecord(aiRule.metrics);
  const thresholds = asRecord(aiRule.thresholds);
  const measurements = [
    ['ai_rule_queue_threshold', 'queueDepth', 'queueDepthThreshold', 'queueDepth'],
    ['crowd_threshold_exceeded', 'occupancy', 'crowdThreshold', 'occupancy'],
    ['ai_rule_dwell_threshold', 'dwellSeconds', 'dwellThresholdSeconds', 'dwellSeconds'],
    ['ai_rule_restricted_presence', 'occupancy', 'presenceThreshold', 'occupancy'],
    ['ai_rule_restricted_presence', 'dwellSeconds', 'dwellThresholdSeconds', 'dwellSeconds'],
  ] as const;
  const numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });

  return (
    <>
      {(ruleName || drawingAreaName || drawingAreaReferenced) && (
        <dl className="mt-2 grid min-w-0 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          {ruleName && <>
            <dt className="text-muted-foreground">{t('alertSheet.ruleName')}</dt>
            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{ruleName}</dd>
          </>}
          {(drawingAreaName || drawingAreaReferenced) && <>
            <dt className="text-muted-foreground">{t('alertSheet.detectionArea')}</dt>
            <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{drawingAreaName ?? unavailableLabel('area', locale)}</dd>
          </>}
        </dl>
      )}
      {summary && (
        <p
          className={
            'text-foreground border-primary/50 mt-2 min-w-0 max-w-full whitespace-pre-wrap text-sm font-medium [overflow-wrap:anywhere] ' +
            (isRtl ? 'border-r-2 pr-3' : 'border-l-2 pl-3')
          }
        >
          {summary}
        </p>
      )}
      {hasDetectionCount && (
        <p className="text-muted-foreground mt-2 text-xs">
          {t('alertSheet.detectionCount', {
            count: detectionCount,
            from: formatTime(firstSeenAt ?? lastSeenAt, locale),
            to: formatTime(lastSeenAt ?? firstSeenAt, locale),
          })}
        </p>
      )}
      {measurements.map(([type, metric, threshold, label]) => {
        const value = metrics[metric];
        const limit = thresholds[threshold];
        if (
          aiRule.thresholdType !== type ||
          typeof value !== 'number' ||
          !Number.isFinite(value) ||
          value < 0
        ) {
          return null;
        }
        const hasLimit = typeof limit === 'number' && Number.isFinite(limit) && limit >= 0;
        return (
          <p key={metric} className="text-foreground mt-2 min-w-0 text-sm [overflow-wrap:anywhere]">
            {t(hasLimit ? 'alertSheet.measurement' : 'alertSheet.measurementWithoutLimit', {
              label: t(`alertSheet.measurementLabels.${label}`),
              value: numberFormat.format(value),
              limit: hasLimit ? numberFormat.format(limit) : '',
            })}
          </p>
        );
      })}
      {canTroubleshoot && provenance.length > 0 && (
        <details className="border-border/60 mt-3 rounded-md border px-3 py-2 text-xs">
          <summary className="text-foreground cursor-pointer font-medium">
            {t('alertSheet.technicalDetails')}
          </summary>
          <dl className="mt-2 grid grid-cols-[minmax(96px,auto)_1fr] gap-x-3 gap-y-1">
            {provenance.map((item) => (
              <div className="contents" key={item.label}>
                <dt className="text-muted-foreground">{item.label}</dt>
                <dd className="text-foreground min-w-0 break-words font-medium [overflow-wrap:anywhere]">
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </>
  );
}
