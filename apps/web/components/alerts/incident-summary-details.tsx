'use client';

import { useLocale, useTranslations } from 'next-intl';
import { isRtlLocale } from '@/lib/i18n';
import { buildAiRuleAlertProvenance } from '@/lib/ai-rule-alert-summary';

type IncidentSummaryDetailsProps = {
  summary?: string;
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

export function IncidentSummaryDetails({
  summary,
  detectionCount,
  firstSeenAt,
  lastSeenAt,
  payload,
}: IncidentSummaryDetailsProps) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(locale);
  const provenance = buildAiRuleAlertProvenance(payload);
  const hasDetectionCount = typeof detectionCount === 'number' && Number.isFinite(detectionCount);

  return (
    <>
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
      {provenance.length > 0 && (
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
