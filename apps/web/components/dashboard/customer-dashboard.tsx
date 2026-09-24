'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import type { DashboardStatsData } from '@/lib/dashboard-stats-adapter';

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
    .filter((point) => sourceIds.length === 1 && point.perimeterId === sourceIds[0])
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
    .slice(-60);
  const highest = Math.max(
    1,
    ...points.filter((point) => !point.observationConflict).map((point) => point.count),
  );

  return (
    <section className="space-y-4" data-testid="customer-dashboard-stream">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{facts('title')}</h2>
        <Badge variant="outline" data-testid="dashboard-stream-status">
          {status === 'live'
            ? t('live')
            : status === 'reconnecting'
              ? t('reconnecting')
              : t('syncing')}
        </Badge>
      </div>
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
                      data-testid={`stream-area-${area.scope.id}`}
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
      {selected && (
        <Card>
          <CardHeader className="pb-2 text-sm font-medium">
            {t('history')} · {selected.scope.label}
          </CardHeader>
          <CardContent>
            {historyIncomplete && (
              <p className="text-muted-foreground mb-2 text-xs">{t('incompleteHistory')}</p>
            )}
            {points.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('noHistory')}</p>
            ) : (
              <ol className="flex h-32 items-end gap-1 overflow-hidden" aria-label={t('history')}>
                {points.map((point) => (
                  <li key={point.changeId} className="flex h-full min-w-1 flex-1 items-end">
                    <span className="sr-only">{`${new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(new Date(point.observedAt))}: ${point.observationConflict ? t('conflict') : point.count}`}</span>
                    <span
                      aria-hidden
                      className={
                        point.observationConflict ? 'bg-muted w-full' : 'bg-primary/80 w-full'
                      }
                      style={{
                        height: point.observationConflict
                          ? 4
                          : Math.max(4, Math.round((point.count / highest) * 100)) + '%',
                      }}
                    />
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      )}
    </section>
  );
}
