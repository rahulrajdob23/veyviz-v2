'use client';

import { displayResourceName, resolveAlertDisplayLabel } from '@veyviz/shared/dist/domain/operator-presentation';

import React, { useEffect, useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowDownRight,
  ArrowUpRight,
  Camera,
  Layers,
  AlertTriangle,
  Cpu,
  CircleDot,
  ArrowLeftRight,
  X,
} from 'lucide-react';
import { useLocale } from 'next-intl';
import {
  formatAnalyticsValue,
  getAnalyticsCopy,
  type AnalyticsCopy,
} from '@/i18n/messages/analytics';
import type { OperatorSiteFacts } from '@/lib/operator-facts';
import { resolveCrossingMeasurement } from '@/lib/legacy-analytics-measurements';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  TooltipProps,
} from 'recharts';

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

/* ── Types ──────────────────────────────────────────────────────────────── */
type ConfigItem = { id: string; label: string; type: string; category: string; zoneName: string };
type ConfigSummary = { totalPerimeters: number; totalLines: number; items: ConfigItem[] };

type DirectionalFlowItem = {
  id: string;
  name: string;
  category: string;
  totalIn: number | null;
  totalOut: number | null;
  net: number | null;
  direction: string;
};

type LivePerimeter = {
  id: string;
  name: string;
  category: string;
  zoneName: string;
  directReading: number | null;
  unit?: 'people' | 'vehicles' | null;
  aiRuleIntent?: string;
  occupancy?: number | null;
  queueDepth?: number | null;
  subjectCount?: number | null;
  dwellSeconds?: number | null;
  status: 'available' | 'unavailable';
  isStale: boolean;
  lastUpdated?: number;
};

type AlertDensityPoint = {
  hour: number;
  label: string;
  total: number;
  byType: Record<string, number>;
};

type CameraAnalyticsData = {
  cameraId: string;
  configSummary: ConfigSummary;
  directionalFlow: DirectionalFlowItem[];
  livePerimeters: LivePerimeter[];
  alertDensity: AlertDensityPoint[];
};

/* ── Auth fetch ─────────────────────────────────────────────────────────── */
async function fetchWithAuth<T>(path: string): Promise<T> {
  const url = path.startsWith('http')
    ? path
    : path.startsWith('/api/')
      ? `/web-api/${path.slice('/api/'.length)}`
      : path;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
    },
    cache: 'no-store',
  });
  // i18n-check-ignore - developer console only; the panel renders a plain-language message instead.
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return (await response.json()) as T;
}

/* ── Category badge colors ──────────────────────────────────────────────── */
const CATEGORY_COLORS: Record<string, { bg: string; text: string }> = {
  'Mall Entry': { bg: 'bg-blue-500/15', text: 'text-blue-400' },
  'Floor Entry': { bg: 'bg-violet-500/15', text: 'text-violet-400' },
  Store: { bg: 'bg-emerald-500/15', text: 'text-emerald-400' },
  Passage: { bg: 'bg-amber-500/15', text: 'text-amber-400' },
  'Common Area': { bg: 'bg-slate-500/15', text: 'text-slate-400' },
};

function localizedCategory(category: string, copy: AnalyticsCopy['camera']) {
  if (category === 'Mall Entry') return copy.categories.mallEntry;
  if (category === 'Floor Entry') return copy.categories.floorEntry;
  if (category === 'Store') return copy.categories.store;
  if (category === 'Passage') return copy.categories.passage;
  return copy.categories.commonArea;
}

function CategoryBadge({ category, copy }: { category: string; copy: AnalyticsCopy['camera'] }) {
  const colors = CATEGORY_COLORS[category] ?? CATEGORY_COLORS['Common Area'];
  return (
    <span
      className={cn(
        'rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
        colors.bg,
        colors.text,
      )}
    >
      {localizedCategory(category, copy)}
    </span>
  );
}

/* ── Alert Tooltip ─────────────────────────────────────────────────────── */
function AlertTooltip({
  active,
  payload,
  label,
  locale,
  copy,
}: TooltipProps<number, string> & { locale: string; copy: AnalyticsCopy['camera'] }) {
  if (!active || !payload?.length) return null;
  const data = payload[0]?.payload as AlertDensityPoint | undefined;
  if (!data) return null;
  return (
    <div className="bg-card border-border z-50 min-w-[120px] rounded-lg border p-3 shadow-xl">
      <p className="text-muted-foreground mb-1 text-sm font-bold">{label}</p>
      <p className="text-foreground text-lg font-bold">
        {new Intl.NumberFormat(locale).format(data.total)} {copy.alerts}
      </p>
      {Object.entries(data.byType).map(([type, count]) => (
        <div key={type} className="text-muted-foreground mt-0.5 text-xs">
          {resolveAlertDisplayLabel({ key: type, locale })}:{' '}
          <span className="text-foreground font-semibold">{count}</span>
        </div>
      ))}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════════
 *  Main Component
 * ══════════════════════════════════════════════════════════════════════════ */
export function CameraAnalyticsPanel({
  cameraId,
  cameraName,
  onClose,
  operatorFacts,
}: {
  cameraId: string;
  cameraName?: string;
  onClose?: () => void;
  operatorFacts?: OperatorSiteFacts | null;
}) {
  const t = useTranslations('analytics.cameraPanel');
  const locale = useLocale();
  const analyticsCopy = getAnalyticsCopy(locale);
  const copy = analyticsCopy.camera;
  const [data, setData] = useState<CameraAnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setError(false);
      const resp = await fetchWithAuth<CameraAnalyticsData>(
        `/api/analytics/camera-analytics/${encodeURIComponent(cameraId)}`,
      );
      setData(resp);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [cameraId]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  if (loading) {
    return (
      <div
        className="flex items-center justify-center p-12"
        role="status"
        aria-label={t('loading')}
      >
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-500" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="text-muted-foreground p-6 text-center">
        <AlertTriangle className="mx-auto mb-2 h-6 w-6 text-amber-500" />
        <p className="text-sm">{copy.failedToLoad}</p>
      </div>
    );
  }

  const { configSummary, directionalFlow, livePerimeters, alertDensity } = data;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="mb-4 flex items-start gap-3 rounded-lg border border-blue-500/20 bg-blue-500/10 p-3">
        <div className="shrink-0 rounded-md bg-blue-500/20 p-2">
          <Camera className="h-5 w-5 text-blue-400" />
        </div>
        <div>
          <h3 className="text-foreground text-sm font-semibold">
            {copy.overview} · <span className="font-mono">{displayResourceName(cameraName, 'camera', locale)}</span>
          </h3>
          <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
            {copy.overviewDescription}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.close}
            title={copy.close}
            className="text-muted-foreground hover:text-foreground ms-auto rounded p-2"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* ── 1. Configuration Summary ────────────────────────────── */}
      <section className="border-border/60 bg-card/50 rounded-xl border p-4">
        <div className="mb-3 flex items-center gap-2">
          <Cpu className="text-muted-foreground h-4 w-4" />
          <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
            {copy.configuration}
          </h4>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-3">
          <div className="border-border/40 rounded-lg border p-3 text-center">
            <div className="text-foreground text-2xl font-bold tabular-nums">
              {configSummary.totalPerimeters}
            </div>
            <div className="text-muted-foreground text-xs">{copy.areas}</div>
          </div>
          <div className="border-border/40 rounded-lg border p-3 text-center">
            <div className="text-foreground text-2xl font-bold tabular-nums">
              {configSummary.totalLines}
            </div>
            <div className="text-muted-foreground text-xs">{copy.boundaryLines}</div>
          </div>
        </div>
        <div className="space-y-1.5">
          {configSummary.items.length === 0 ? (
            <p className="text-muted-foreground py-2 text-center text-sm">{t('config.empty')}</p>
          ) : (
            configSummary.items.map((item) => (
              <div
                key={item.id}
                className="border-border/20 flex items-center justify-between border-b py-1 text-sm last:border-0"
              >
                <div className="flex items-center gap-2">
                  {item.type === 'Perimeter' ? (
                    <Layers className="text-muted-foreground h-3.5 w-3.5" />
                  ) : (
                    <ArrowLeftRight className="text-muted-foreground h-3.5 w-3.5" />
                  )}
                  <span className="text-foreground">{item.label}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground text-xs">{item.zoneName}</span>
                  <CategoryBadge category={item.category} copy={copy} />
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* ── 2. Directional Flow Splits ───────────────────────────── */}
      {directionalFlow.length > 0 && (
        <section className="border-border/60 bg-card/50 rounded-xl border p-4">
          <div className="mb-3 flex items-center gap-2">
            <ArrowLeftRight className="text-muted-foreground h-4 w-4" />
            <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
              {copy.boundaryCrossings}
            </h4>
          </div>
          <div className="space-y-2">
            {directionalFlow.map((line) => {
              const crossing = resolveCrossingMeasurement(
                line.id,
                line.totalIn,
                line.totalOut,
                operatorFacts,
              );
              const hasCrossingReading = crossing.entries !== null && crossing.exits !== null;
              const totalTraffic = hasCrossingReading ? crossing.entries! + crossing.exits! : null;
              const inPct =
                totalTraffic !== null && totalTraffic > 0
                  ? Math.round((crossing.entries! / totalTraffic) * 100)
                  : null;
              const net = hasCrossingReading ? crossing.entries! - crossing.exits! : null;
              const directionLabel =
                net === null
                  ? copy.unavailable
                  : net > 0
                    ? copy.inbound
                    : net < 0
                      ? copy.outbound
                      : copy.balanced;
              return (
                <div
                  key={line.id}
                  data-measurement-trust={crossing.trust}
                  className="border-border/40 rounded-lg border p-3"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-foreground text-sm font-medium">{line.name}</span>
                    <CategoryBadge category={line.category} copy={copy} />
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <div className="flex items-center gap-1 text-emerald-400">
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      <span className="font-semibold tabular-nums">
                        {formatAnalyticsValue(crossing.entries, locale)}
                      </span>
                      <span className="text-muted-foreground text-xs">{copy.entries}</span>
                    </div>
                    <div className="flex items-center gap-1 text-rose-400">
                      <ArrowDownRight className="h-3.5 w-3.5" />
                      <span className="font-semibold tabular-nums">
                        {formatAnalyticsValue(crossing.exits, locale)}
                      </span>
                      <span className="text-muted-foreground text-xs">{copy.exits}</span>
                    </div>
                  </div>
                  <p
                    className={cn(
                      'mt-2 text-[10px] font-medium',
                      crossing.trust === 'verified_reporting_day'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-300',
                    )}
                  >
                    {crossing.trust === 'verified_reporting_day'
                      ? copy.exactCrossings
                      : copy.sampledCrossings}
                  </p>
                  {/* Direction bar */}
                  {inPct !== null ? (
                    <>
                      <div className="bg-border/40 mt-2 flex h-2 overflow-hidden rounded-full">
                        <div
                          className="rounded-s-full bg-emerald-500/70"
                          style={{ width: `${inPct}%` }}
                        />
                        <div className="flex-1 rounded-e-full bg-rose-500/70" />
                      </div>
                      <div className="text-muted-foreground mt-1 flex justify-between text-[10px]">
                        <span>
                          {inPct}% {copy.inbound}
                        </span>
                        <span className="font-medium">{directionLabel}</span>
                      </div>
                    </>
                  ) : (
                    <div className="text-muted-foreground mt-2 text-xs">
                      {totalTraffic === 0 ? copy.noCrossings : copy.unavailable}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── 3. Direct area readings ────────────────────────────── */}
      {livePerimeters.length > 0 && (
        <section className="border-border/60 bg-card/50 rounded-xl border p-4">
          <div className="mb-3 flex items-center gap-2">
            <CircleDot className="text-muted-foreground h-4 w-4" />
            <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
              {copy.directAreaReadings}
            </h4>
          </div>
          <div className="grid grid-cols-1 gap-2">
            {livePerimeters.map((peri) => (
              <div
                key={peri.id}
                data-testid={`camera-measurement-${peri.id}`}
                className="border-border/40 flex items-center justify-between rounded-lg border p-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-foreground text-sm font-medium">{peri.name}</span>
                    <CategoryBadge category={peri.category} copy={copy} />
                  </div>
                  <span className="text-muted-foreground text-xs">{peri.zoneName}</span>
                  <div className="text-muted-foreground mt-2 text-xs">
                    <span>{copy.measurements.lastMeasurement}</span>
                    {([
                      ['occupancy', copy.measurements.occupancy, peri.unit],
                      ['queueDepth', copy.measurements.queueDepth, peri.unit],
                      ['subjectCount', copy.measurements.subjects, peri.unit],
                      ['dwellSeconds', copy.measurements.dwell, 'seconds'],
                    ] as const).map(([field, label, unit]) => {
                      const value = peri[field];
                      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? (
                        <div key={field} data-testid={`camera-measurement-${field}`}>
                          {label}: {formatAnalyticsValue(value, locale)}
                          {unit ? ` ${copy.measurements[unit]}` : ''}
                        </div>
                      ) : null;
                    })}
                    {typeof peri.lastUpdated === 'number' &&
                    Number.isFinite(new Date(peri.lastUpdated).getTime()) ? (
                      <time dateTime={new Date(peri.lastUpdated).toISOString()} className="mt-1 block">
                        {copy.measurements.observedAt}:{' '}
                        {new Intl.DateTimeFormat(locale, {
                          timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium',
                        }).format(new Date(peri.lastUpdated))} UTC
                      </time>
                    ) : null}
                  </div>
                </div>
                <div className="text-end">
                  <div
                    data-testid="camera-direct-reading"
                    className={cn(
                      'text-2xl font-bold tabular-nums',
                      peri.status === 'unavailable'
                        ? 'text-muted-foreground text-base'
                        : 'text-foreground',
                    )}
                  >
                    {formatAnalyticsValue(peri.directReading, locale)}
                    {peri.directReading !== null && peri.unit ? ` ${copy.measurements[peri.unit]}` : ''}
                  </div>
                  <div className="text-muted-foreground text-[10px]">
                    {peri.status === 'available'
                      ? analyticsCopy.common.live
                      : peri.isStale
                        ? analyticsCopy.common.stale
                        : copy.unavailable}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── 4. Alert counts by hour ────────────────────────────── */}
      <section className="border-border/60 bg-card/50 rounded-xl border p-4">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle className="text-muted-foreground h-4 w-4" />
          <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
            {copy.alertsByHour}
          </h4>
        </div>
        {alertDensity.every((d) => d.total === 0) ? (
          <p className="text-muted-foreground py-4 text-center text-sm">{copy.noAlerts}</p>
        ) : (
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={alertDensity} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" opacity={0.3} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
                interval={2}
              />
              <YAxis
                tick={{ fontSize: 10, fill: 'var(--muted-foreground)' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<AlertTooltip locale={locale} copy={copy} />} />
              <Bar dataKey="total" fill="#f59e0b" radius={[3, 3, 0, 0]} opacity={0.85} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </section>
    </div>
  );
}
