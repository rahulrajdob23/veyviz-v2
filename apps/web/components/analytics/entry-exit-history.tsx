'use client';

import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import type { useAnalyticsTrends } from '@/hooks/use-analytics-trends';
import type { EntryFlowRange } from '@/lib/analytics-entry-flow';

const EntryFlowChart = dynamic(
  () => import('./analytics-trend-charts').then((module) => module.EntryFlowChart),
  { ssr: false, loading: () => <div className="bg-muted/30 h-full w-full animate-pulse rounded-lg" /> },
);

export function EntryExitHistory({
  trends,
  range,
  unavailable,
  siteSelectionRequired = false,
}: {
  trends: ReturnType<typeof useAnalyticsTrends>;
  range: EntryFlowRange;
  unavailable: string;
  siteSelectionRequired?: boolean;
}) {
  const locale = useLocale();
  const tEntryFlow = useTranslations('analytics.entryFlow');
  const tRecorded = useTranslations('analytics.operatorFacts');
  const { recordedActivity } = trends;
  const recordedHistory = recordedActivity?.status === 'available';
  const showBaseline = !siteSelectionRequired && !!trends.payload && !trends.error;
  const hasReadings = trends.trendData.some(({ entries, exits }) => entries !== null || exits !== null);
  const selectedEntryFlowRange =
    range === 'Day'
      ? tEntryFlow('ranges.day')
      : range === 'Week'
        ? tEntryFlow('ranges.week')
        : tEntryFlow('ranges.month');
  if (trends.denied) return null;

  return (
    <div className="bg-card border-border rounded-xl border p-5" data-testid="entry-exit-history">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h3 className="text-foreground text-lg font-bold">{recordedHistory ? tRecorded('recordedHistoryTitle') : tEntryFlow('title')}</h3>
          <p className="text-muted-foreground text-xs">
            {recordedHistory ? tRecorded('recordedHistoryDescription') : tEntryFlow('description', { range: selectedEntryFlowRange })}
          </p>
          {trends.error ? <p className="text-muted-foreground mt-1 text-xs" role="status">{tRecorded('updatesDelayed')}</p> : null}
          {recordedActivity?.status === 'available' ? <p className="text-muted-foreground mt-1 text-xs">
            {tRecorded('recordedThrough', { value: new Intl.DateTimeFormat(locale, {
              dateStyle: 'medium', timeStyle: 'short', timeZone: recordedActivity.timezone,
            }).format(new Date(recordedActivity.observedAt)) })}
            {recordedActivity.coverage === 'partial' ? ` · ${tRecorded('recordedPartial')}` : ''}
          </p> : null}
        </div>
        <Badge variant="secondary">
          {tEntryFlow('rangeView', { range: selectedEntryFlowRange })}
        </Badge>
      </div>
      <div className="h-[300px] w-full">
        {siteSelectionRequired ? (
          <p className="text-muted-foreground flex h-full items-center justify-center text-sm">
            {tRecorded('selectSite')}
          </p>
        ) : trends.trendData.length > 0 || showBaseline ? (
          <EntryFlowChart
            data={trends.trendData}
            entriesLabel={tEntryFlow('seriesEntries')}
            exitsLabel={tEntryFlow('seriesExits')}
            locale={locale}
            unavailable={recordedHistory ? tRecorded('noRecordedReading') : unavailable}
            showBaseline={showBaseline}
          />
        ) : (
          <div className="border-border/60 bg-muted/20 text-muted-foreground flex h-full items-center justify-center rounded-lg border px-6 text-center text-sm">
            {trends.loading ? tRecorded('loadingHistory') : tEntryFlow('empty')}
          </div>
        )}
      </div>
      {showBaseline && !hasReadings && <p className="text-muted-foreground mt-2 text-xs">{tEntryFlow('empty')}</p>}
    </div>
  );
}
