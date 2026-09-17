'use client';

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
} from 'lucide-react';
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
import { humanizeAlertTypeKey } from '@/lib/alert-taxonomy';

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
  totalIn: number;
  totalOut: number;
  net: number;
  direction: string;
};

type LivePerimeter = {
  id: string;
  name: string;
  category: string;
  zoneName: string;
  liveCount: number;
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

/** Every category the analytics service can emit, mapped to its plain-language label. */
const CATEGORY_LABEL_KEYS: Record<string, string> = {
  'Mall Entry': 'mallEntry',
  'Floor Entry': 'floorEntry',
  'Store Entry': 'storeEntry',
  'Line Crossing': 'lineCrossing',
  'Common Area': 'commonArea',
  Store: 'store',
  Passage: 'passage',
  Entry: 'entry',
};

const DIRECTION_LABEL_KEYS: Record<string, string> = {
  inbound: 'inbound',
  outbound: 'outbound',
  balanced: 'balanced',
};

function CategoryBadge({ category }: { category: string }) {
  const t = useTranslations('analytics.cameraPanel');
  const colors = CATEGORY_COLORS[category] ?? CATEGORY_COLORS['Common Area'];
  const labelKey = CATEGORY_LABEL_KEYS[category];
  return (
    <span
      className={cn(
        'rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
        colors.bg,
        colors.text,
      )}
    >
      {labelKey ? t(`categories.${labelKey}`) : category}
    </span>
  );
}

/* ── Alert Tooltip ─────────────────────────────────────────────────────── */
function AlertTooltip({ active, payload, label }: TooltipProps<number, string>) {
  const t = useTranslations('analytics.cameraPanel');
  if (!active || !payload?.length) return null;
  const data = payload[0]?.payload as AlertDensityPoint | undefined;
  if (!data) return null;
  return (
    <div className="bg-card border-border z-50 min-w-[120px] rounded-lg border p-3 shadow-xl">
      <p className="text-muted-foreground mb-1 text-sm font-bold">{label}</p>
      <p className="text-foreground text-lg font-bold">
        {t('alerts.count', { count: data.total })}
      </p>
      {Object.entries(data.byType).map(([type, count]) => (
        <div key={type} className="text-muted-foreground mt-0.5 text-xs">
          {humanizeAlertTypeKey(type) || t('alerts.otherType')}:{' '}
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
}: {
  cameraId: string;
  cameraName?: string;
  onClose?: () => void;
}) {
  const t = useTranslations('analytics.cameraPanel');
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
        <p className="text-sm">{t('error.body')}</p>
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
          <h3 className="text-foreground text-sm font-semibold">{t('header.title')}</h3>
          <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">
            {t('header.body', { camera: cameraName ?? t('header.unnamedCamera') })}
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={t('header.close')}
            className="text-muted-foreground hover:text-foreground ml-auto px-2 text-sm"
          >
            ✕
          </button>
        )}
      </div>

      {/* ── 1. Configuration Summary ────────────────────────────── */}
      <section className="border-border/60 bg-card/50 rounded-xl border p-4">
        <div className="mb-3 flex items-center gap-2">
          <Cpu className="text-muted-foreground h-4 w-4" />
          <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
            {t('config.title')}
          </h4>
        </div>
        <div className="mb-3 grid grid-cols-2 gap-3">
          <div className="border-border/40 rounded-lg border p-3 text-center">
            <div className="text-foreground text-2xl font-bold tabular-nums">
              {configSummary.totalPerimeters}
            </div>
            <div className="text-muted-foreground text-xs">{t('config.perimeters')}</div>
          </div>
          <div className="border-border/40 rounded-lg border p-3 text-center">
            <div className="text-foreground text-2xl font-bold tabular-nums">
              {configSummary.totalLines}
            </div>
            <div className="text-muted-foreground text-xs">{t('config.tripwires')}</div>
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
                  <CategoryBadge category={item.category} />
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
              {t('flow.title')}
            </h4>
          </div>
          <div className="space-y-2">
            {directionalFlow.map((line) => {
              const totalTraffic = Math.max(line.totalIn + line.totalOut, 1);
              const inPct = Math.round((line.totalIn / totalTraffic) * 100);
              const directionKey = DIRECTION_LABEL_KEYS[line.direction];
              return (
                <div key={line.id} className="border-border/40 rounded-lg border p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-foreground text-sm font-medium">{line.name}</span>
                    <CategoryBadge category={line.category} />
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <div className="flex items-center gap-1 text-emerald-400">
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      <span className="font-semibold tabular-nums">
                        {line.totalIn.toLocaleString()}
                      </span>
                      <span className="text-muted-foreground text-xs">{t('flow.in')}</span>
                    </div>
                    <div className="flex items-center gap-1 text-rose-400">
                      <ArrowDownRight className="h-3.5 w-3.5" />
                      <span className="font-semibold tabular-nums">
                        {line.totalOut.toLocaleString()}
                      </span>
                      <span className="text-muted-foreground text-xs">{t('flow.out')}</span>
                    </div>
                  </div>
                  {/* Direction bar */}
                  <div className="bg-border/40 mt-2 flex h-2 overflow-hidden rounded-full">
                    <div
                      className="rounded-l-full bg-emerald-500/70"
                      style={{ width: `${inPct}%` }}
                    />
                    <div className="flex-1 rounded-r-full bg-rose-500/70" />
                  </div>
                  <div className="text-muted-foreground mt-1 flex justify-between text-[10px]">
                    <span>{t('flow.inboundShare', { percent: inPct })}</span>
                    <span className="font-medium">
                      {directionKey ? t(`flow.direction.${directionKey}`) : line.direction}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── 3. Live Perimeter Density ──────────────────────────── */}
      {livePerimeters.length > 0 && (
        <section className="border-border/60 bg-card/50 rounded-xl border p-4">
          <div className="mb-3 flex items-center gap-2">
            <CircleDot className="text-muted-foreground h-4 w-4" />
            <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
              {t('live.title')}
            </h4>
          </div>
          <div className="grid grid-cols-1 gap-2">
            {livePerimeters.map((peri) => (
              <div
                key={peri.id}
                className="border-border/40 flex items-center justify-between rounded-lg border p-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-foreground text-sm font-medium">{peri.name}</span>
                    <CategoryBadge category={peri.category} />
                  </div>
                  <span className="text-muted-foreground text-xs">{peri.zoneName}</span>
                </div>
                <div className="text-right">
                  <div
                    className={cn(
                      'text-2xl font-bold tabular-nums',
                      peri.isStale ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    {peri.liveCount}
                  </div>
                  <div className="text-muted-foreground text-[10px]">
                    {peri.isStale ? t('live.stale') : t('live.fresh')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── 4. Alert Density Plot ──────────────────────────────── */}
      <section className="border-border/60 bg-card/50 rounded-xl border p-4">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle className="text-muted-foreground h-4 w-4" />
          <h4 className="text-foreground text-sm font-semibold uppercase tracking-wide">
            {t('alerts.title')}
          </h4>
        </div>
        {alertDensity.every((d) => d.total === 0) ? (
          <p className="text-muted-foreground py-4 text-center text-sm">{t('alerts.empty')}</p>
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
              <Tooltip content={<AlertTooltip />} />
              <Bar dataKey="total" fill="#f59e0b" radius={[3, 3, 0, 0]} opacity={0.85} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </section>
    </div>
  );
}
