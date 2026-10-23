'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useLocale, useTranslations } from 'next-intl';
import { Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import type { DashboardStatsData } from '@/lib/dashboard-stats-adapter';

const PeopleCountTimelineChart = dynamic(
  () => import('./hub-dashboard-charts').then((module) => module.PeopleCountTimelineChart),
  { ssr: false },
);

export function CustomerDashboard({
  data,
  status,
  historyIncomplete,
}: {
  data: DashboardStatsData;
  status: 'syncing' | 'live' | 'reconnecting';
  historyIncomplete: boolean;
}) {
  const t = useTranslations('dashboard.stream');
  const facts = useTranslations('analytics.operatorFacts');
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState('');
  const selected = data.areas.find((area) => area.scope.id === selectedId) ?? data.areas[0];
  const sourceIds = selected?.source?.perimeterOrBoundaryIds ?? [];
  const points = data.points
    .filter(
      (point) =>
        sourceIds.length === 1 && point.perimeterId === sourceIds[0] && !point.observationConflict,
    )
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
    .slice(-500);
  const chartPoints = points.map((point) => ({
    ts: Date.parse(point.observedAt),
    value: point.count,
  }));
  const selectedValue = selected?.status === 'available' ? selected.value : null;

  return (
    <section className="space-y-4" data-testid="customer-dashboard-stream">
      <Card className="border-border/70 bg-card dark:bg-card/60 flex h-full min-h-[360px] flex-col">
        <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-4">
          <div>
            <p className="text-muted-foreground mb-2 text-[10px] font-bold uppercase tracking-wider">
              {facts('peopleHereNow')} · {selected?.scope.label ?? facts('unavailable')}
            </p>
            <div
              className="text-foreground text-4xl font-bold tabular-nums leading-none"
              data-testid={selected ? `stream-area-${selected.scope.id}` : undefined}
            >
              {selectedValue === null
                ? facts('unavailable')
                : new Intl.NumberFormat(locale).format(selectedValue)}
            </div>
            {selected?.observedAt && (
              <p className="text-muted-foreground mt-2 text-xs">
                {facts('observedAt', {
                  value: new Intl.DateTimeFormat(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                    ...(selected.timezone ? { timeZone: selected.timezone } : {}),
                  }).format(new Date(selected.observedAt)),
                })}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" data-testid="dashboard-stream-status">
              {status === 'live'
                ? t('live')
                : status === 'reconnecting'
                  ? t('reconnecting')
                  : t('syncing')}
            </Badge>
            <div className="border-border/40 bg-muted/30 text-muted-foreground rounded-lg border p-2">
              <Users className="h-5 w-5" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="relative h-[260px] overflow-hidden p-0 pb-4">
          {historyIncomplete && (
            <p className="text-muted-foreground px-4 text-xs">{t('incompleteHistory')}</p>
          )}
          {chartPoints.length ? (
            <div
              className="h-full"
              role="img"
              aria-label={`${t('history')} · ${selected?.scope.label}`}
            >
              <PeopleCountTimelineChart
                data={chartPoints}
                gradientId="dashboard-area-history"
                height="100%"
              />
            </div>
          ) : (
            <p className="text-muted-foreground flex h-full items-center justify-center text-sm">
              {t('noHistory')}
            </p>
          )}
        </CardContent>
      </Card>
      {data.areas.length === 0 ? (
        <Card>
          <CardContent className="text-muted-foreground pt-6 text-sm">
            {t('unavailable')}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.areas.map((area) => {
            const value = area.status === 'available' ? area.value : null;
            return (
              <button
                key={area.scope.id}
                type="button"
                onClick={() => setSelectedId(area.scope.id)}
                aria-pressed={selected?.scope.id === area.scope.id}
                className="focus-visible:ring-ring rounded-xl text-left focus-visible:outline-none focus-visible:ring-2"
              >
                <Card className={selected?.scope.id === area.scope.id ? 'border-primary' : ''}>
                  <CardHeader className="pb-2 text-sm font-medium">{area.scope.label}</CardHeader>
                  <CardContent>
                    <div
                      className="text-3xl font-semibold tabular-nums"
                      data-testid={`stream-area-choice-${area.scope.id}`}
                    >
                      {value === null
                        ? facts('unavailable')
                        : new Intl.NumberFormat(locale).format(value)}
                    </div>
                    <p className="text-muted-foreground mt-2 text-xs">
                      {value === null
                        ? facts('safeFallback')
                        : area.quality.state === 'stale'
                          ? t('stale')
                          : area.quality.state === 'incomplete'
                            ? facts('quality.incomplete')
                            : status === 'reconnecting'
                              ? t('reconnecting')
                              : status === 'syncing' || area.quality.state !== 'good'
                                ? t('syncing')
                                : facts('peopleHereNow')}
                    </p>
                    {area.observedAt && (
                      <p className="text-muted-foreground mt-1 text-xs">
                        {facts('observedAt', {
                          value: new Intl.DateTimeFormat(locale, {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                            ...(area.timezone ? { timeZone: area.timezone } : {}),
                          }).format(new Date(area.observedAt)),
                        })}
                      </p>
                    )}
                  </CardContent>
                </Card>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
