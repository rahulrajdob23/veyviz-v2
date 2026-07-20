'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import type { Route } from 'next';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera as CamIcon,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Eye,
  Maximize2,
  Minimize2,
  MonitorSmartphone,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import {
  AreaChart,
  Area,
  Tooltip as RTooltip,
  ResponsiveContainer,
  XAxis,
  YAxis,
  CartesianGrid,
  Bar,
} from 'recharts';
import type {
  AlertTaxonomyEntry,
  InventoryAgent,
  InventoryCamera,
  ZoneRegistryItem,
  MallOccupancySnapshot,
  CameraOccupancy,
} from '@veyviz/shared';
import { toast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { selectAlertEvidenceMedia } from '@/lib/media-proxy-url';
import {
  buildDashboardCameraLookupKeys,
  getDashboardCameraDisplayCount,
  getDashboardCameraMapValue,
} from '@/lib/dashboard-camera-identity';
import {
  buildDashboardActiveAlertFilters,
  getDashboardSideAlertsCount,
} from '@/lib/dashboard-alert-count';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  useAgents,
  useAlertTaxonomy,
  useAlerts,
  useAlertsStats,
  useDashboardSnapshot,
  useDashboardHistory,
  useSites,
  useInventoryCameras,
  useZonesRegistry,
} from '@/hooks/use-mock-data';
import { timelineConfig } from '@veyviz/shared';
import type { CameraSample } from '@veyviz/shared';
import { dashboardConfig } from '@/lib/config/dashboard-config';
import {
  resolveDashboardWorkspaceTitle,
  resolveInitialDashboardWorkspaceTitle,
} from '@/lib/dashboard-workspace-title';
import { isRtlLocale } from '@/lib/i18n';
import { buildDashboardReportRunPayload } from '@/lib/report-run';
import { pollDashboardReportDelivery, requestDashboardReport } from '@/lib/report-delivery-status';
import { useFiltersStore } from '@/store/filters';
import { INVENTORY_NAV_ACCESS, REPORT_EXECUTE_ACCESS, hasAccess } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import {
  ALERT_CATEGORIES,
  countAlertCategories,
  resolveAlertCategory,
  type AlertCategory,
} from '@/lib/alert-taxonomy';

type SeverityTone = 'safe' | 'attention' | 'critical' | 'offline';
type FloorCameraStatus = 'green' | 'orange' | 'red';

type Bounds = { x: number; y: number; width: number; height: number };

type FloorLayoutZone = {
  id: string;
  name: string;
  bounds: Bounds;
};

type FloorLayout = {
  image: string;
  zones: FloorLayoutZone[];
};

type FloorZoneCamera = {
  id: string;
  name: string;
  count: number;
  series: AlertTimelinePoint[];
};

type FloorZone = {
  id: string;
  name: string;
  density: number;
  peopleCount: number;
  cameras: FloorZoneCamera[];
  bounds: Bounds;
  registered: boolean;
  series: AlertTimelinePoint[];
};

type FloorCamera = {
  id: string;
  name: string;
  x: number;
  y: number;
  status: FloorCameraStatus;
  zoneId: string;
  lastEvent: number;
  peopleCount: number;
  series: AlertTimelinePoint[];
};

type FloorModel = {
  floorId: string;
  name: string;
  layout: FloorLayout;
  crowdPct: number;
  camerasLivePct: number;
  downCount: number;
  zones: FloorZone[];
  cameras: FloorCamera[];
  missingZones: string[];
  siteId?: string;
  series: AlertTimelinePoint[];
};

type MallStats = {
  name: string;
  capacity: number;
  occupancy: number;
  camerasLive: number;
  camerasTotal: number;
};

type AlertTimelinePoint = { t: string; v: number; ts?: number };

type DashboardAlert = {
  id: string;
  cameraId: string;
  cameraName: string;
  ts: string;
  severity: 'critical' | 'attention' | 'low' | 'medium';
  type: string;
  payloadShort: string;
  floorId: string;
  category?: AlertCategory | string;
  snapshotUrl?: string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  alertRecordingUrl?: string;
  alertRecordingBucket?: string;
  alertRecordingObjectKey?: string;
  watchlistPersonId?: string;
};

const DEFAULT_FLOOR_LAYOUT: FloorLayout = {
  image: '/floorplans/default.svg',
  zones: [
    {
      id: 'west-plaza',
      name: 'West Plaza',
      bounds: { x: 0.04, y: 0.32, width: 0.26, height: 0.48 },
    },
    {
      id: 'central-concourse',
      name: 'Central Concourse',
      bounds: { x: 0.32, y: 0.23, width: 0.25, height: 0.34 },
    },
    {
      id: 'north-terrace',
      name: 'North Terrace',
      bounds: { x: 0.6, y: 0.08, width: 0.3, height: 0.28 },
    },
    {
      id: 'hypermarket',
      name: 'Hypermarket',
      bounds: { x: 0.63, y: 0.45, width: 0.3, height: 0.45 },
    },
    {
      id: 'south-entrance',
      name: 'South Entrance',
      bounds: { x: 0.28, y: 0.6, width: 0.3, height: 0.3 },
    },
    {
      id: 'east-arcade',
      name: 'East Arcade',
      bounds: { x: 0.57, y: 0.3, width: 0.18, height: 0.3 },
    },
  ],
};

const DEFAULT_ZONE_BOUNDS: Bounds = { x: 0.05, y: 0.05, width: 0.9, height: 0.9 };
const REGISTER_ZONE_URL = '/inventory#zones';
const DEFAULT_ALERT_TYPE_KEYS = new Set([
  'intrusion',
  'crowd_threshold_exceeded',
  'escalator',
  'fight',
  'fire',
  'glass_break',
  'perimeter',
  'tamper',
  'unattended_baggage',
  'watchlist_match',
]);

function resolveDashboardLocale(locale: string) {
  return locale === 'ar' ? 'ar-EG' : 'en-GB';
}

function formatDashboardNumber(value: number, locale: string) {
  return value.toLocaleString(resolveDashboardLocale(locale));
}

function formatDashboardTime(
  value: string | number | Date,
  locale: string,
  options?: Intl.DateTimeFormatOptions,
) {
  return new Date(value).toLocaleTimeString(resolveDashboardLocale(locale), options);
}

function formatDashboardDateTime(value: string | number | Date, locale: string) {
  return new Date(value).toLocaleString(resolveDashboardLocale(locale));
}

function normalizeAlertTypeKey(type: string) {
  return type
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
}

function humanizeAlertType(type: string) {
  return type.replace(/_/g, ' ');
}

function formatAlertTypeLabel(
  type: string,
  translate: (key: string, values?: Record<string, string | number | Date>) => string,
) {
  const normalized = normalizeAlertTypeKey(type);
  if (DEFAULT_ALERT_TYPE_KEYS.has(normalized)) {
    return translate(`alertTypes.${normalized}`);
  }
  return humanizeAlertType(type);
}

function formatAlertPayloadShort(
  payloadShort: string | undefined,
  translate: (key: string, values?: Record<string, string | number | Date>) => string,
) {
  if (!payloadShort) {
    return translate('alertsPanel.noDetails');
  }

  const scoreMatch = payloadShort.match(/^Score:\s*(.+)$/i);
  if (scoreMatch) {
    return translate('payload.score', { value: scoreMatch[1] });
  }

  return payloadShort;
}

function formatAlertCategoryLabel(
  category: AlertCategory | 'all' | string | undefined,
  translate: (key: string, values?: Record<string, string | number | Date>) => string,
) {
  if (category === 'suspicious') return translate('common.categorySuspicious');
  if (category === 'operational') return translate('common.categoryOperational');
  return translate('common.categoryAll');
}

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

function pct(val: number, total: number) {
  return Math.round((val / Math.max(total, 1)) * 100);
}

function isForbiddenErrorMessage(error: string | null | undefined): boolean {
  if (!error) return false;
  return /\bstatus\s+403\b/i.test(error) || /\b403\b/.test(error);
}

function isForbiddenStatusError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return isForbiddenErrorMessage(error.message);
}

function toneByPct(value: number): SeverityTone {
  if (value < 70) return 'safe';
  if (value < 90) return 'attention';
  return 'critical';
}

function toneClass(tone: SeverityTone) {
  return (
    {
      safe: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:bg-emerald-600/15 dark:text-emerald-300',
      attention:
        'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:bg-amber-600/15 dark:text-amber-300',
      critical: 'border-red-500/30 bg-red-500/10 text-red-700 dark:bg-red-600/15 dark:text-red-300',
      offline:
        'border-slate-300/70 bg-slate-200/60 text-slate-700 dark:border-slate-500/30 dark:bg-slate-600/15 dark:text-muted-foreground',
    }[tone] ||
    'border-slate-300/70 bg-slate-200/60 text-slate-700 dark:border-slate-500/30 dark:bg-slate-600/15 dark:text-muted-foreground'
  );
}

function Header({
  mall,
  globalStatus,
  statusReason,
  onRefresh,
  loading,
  sendingReport,
  onSendReport,
  error,
  contentInsetClass = '',
  showManageInventory,
  showSendReport,
  offlineCount = 0,
}: {
  mall: MallStats;
  globalStatus: SeverityTone;
  statusReason: string;
  onRefresh(): void;
  loading: boolean;
  sendingReport: boolean;
  onSendReport(): void;
  error?: string;
  contentInsetClass?: string;
  showManageInventory: boolean;
  showSendReport: boolean;
  offlineCount?: number;
}) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const statusKey =
    `common.status${globalStatus[0].toUpperCase()}${globalStatus.slice(1)}` as never;

  return (
    <header className="border-border/70 bg-background/90 dark:bg-background/60 sticky top-0 z-10 border-b backdrop-blur">
      <div
        className={cn(
          'mx-auto flex max-w-[1600px] flex-col items-start justify-between gap-4 px-4 py-4 transition-[padding] duration-300 sm:px-6 sm:py-5 md:flex-row md:items-center',
          contentInsetClass,
        )}
      >
        <div className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <div className="mr-2 md:hidden">
              {/* Mobile hamburger placeholder if needed, or just space */}
            </div>
            <h1 className="text-xl font-bold tracking-tight">{mall.name}</h1>
          </div>
          <span className="text-muted-foreground text-xs font-medium">
            {formatDashboardNumber(mall.occupancy, locale)} {t('header.visitors')}{' '}
            <span className="text-muted-foreground/50 mx-1">/</span>{' '}
            {formatDashboardNumber(mall.capacity, locale)} {t('header.capacityShort')}
          </span>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:justify-end md:gap-3">
          {error ? (
            <span className="text-destructive flex items-center gap-2 text-sm">
              <AlertTriangle className="h-4 w-4" />
              {error}
            </span>
          ) : (
            <>
              <Badge
                variant="outline"
                className={cn('border px-3 py-1 text-xs uppercase', toneClass(globalStatus))}
                title={statusReason}
              >
                {t('header.status')} {' | '} {t(statusKey)}
              </Badge>
              {offlineCount > 0 && (
                <Badge
                  variant="outline"
                  className="dark:text-muted-foreground border border-slate-300/70 bg-slate-200/60 px-3 py-1 text-xs uppercase text-slate-700 dark:border-slate-500/30 dark:bg-slate-600/15"
                  title={t('cameraStatus.camerasOffline', { count: offlineCount })}
                >
                  {t('header.offline')} {' | '} {offlineCount}
                </Badge>
              )}
              {globalStatus !== 'safe' && statusReason && (
                <span
                  className="text-muted-foreground hidden text-xs sm:inline"
                  title={statusReason}
                >
                  {statusReason}
                </span>
              )}
            </>
          )}
          {/* Align with other pages: call backend API base directly */}
          {showSendReport ? (
            <Button
              size="sm"
              variant="secondary"
              className="border-border text-foreground hover:bg-muted w-full sm:w-auto"
              disabled={sendingReport}
              onClick={onSendReport}
            >
              {sendingReport ? t('header.sendingReport') : t('header.sendReport')}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            className="border-border text-foreground hover:bg-muted w-full sm:w-auto"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw className={cn('mr-2 h-4 w-4', loading && 'animate-spin')} />
            {loading ? t('header.refreshing') : t('header.refreshData')}
          </Button>
          {showManageInventory ? (
            <Link
              href="/inventory"
              className="border-border text-muted-foreground hover:bg-muted w-full rounded-md border px-3 py-2 text-center text-xs uppercase sm:w-auto"
            >
              {t('header.manageInventory')}
            </Link>
          ) : null}
        </div>
      </div>
    </header>
  );
}

function KpiOccupancy({
  current,
  capacity,
  series,
  ready = true,
}: {
  current: number;
  capacity: number;
  series: AlertTimelinePoint[];
  ready?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const percentage = pct(current, capacity);
  const sortedSeries = useMemo(() => {
    return [...series].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  }, [series]);
  const bucketMs = 30 * 60 * 1000;
  const windowMs = 24 * 60 * 60 * 1000;
  const bucketsPerWindow = windowMs / bucketMs;

  const chartSeries = useMemo(() => {
    const now = Date.now();
    const windowStart = Math.floor((now - windowMs + 1) / bucketMs) * bucketMs;

    const buckets = Array.from({ length: bucketsPerWindow }, (_, i) => {
      const bs = windowStart + i * bucketMs;
      return {
        ts: bs,
        t: formatTimelineLabel(bs, {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
        v: 0 as number | null,
        min: null as number | null,
        max: null as number | null,
        count: 0,
        _isFuture: bs > now,
        _vals: [] as number[],
      };
    });

    for (const point of sortedSeries) {
      const ts = point.ts ?? 0;
      if (ts < windowStart || ts > now) continue;

      const bucketIndex = Math.floor((ts - windowStart) / bucketMs);
      if (bucketIndex >= 0 && bucketIndex < buckets.length) {
        buckets[bucketIndex]._vals.push(point.v);
      }
    }

    let carry = 0;
    const series = buckets.map((bucket) => {
      if (bucket._isFuture) {
        bucket.v = null;
      } else if (bucket._vals.length === 0) {
        // Gap in past data -> carry forward the last known value
        bucket.v = carry;
      } else {
        const vals = bucket._vals;
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        bucket.v = parseFloat(avg.toFixed(1));
        bucket.min = parseFloat(Math.min(...vals).toFixed(1));
        bucket.max = parseFloat(Math.max(...vals).toFixed(1));
        bucket.count = vals.length;
        carry = bucket.v;
      }
      return bucket;
    });

    // Keep chart endpoint aligned with the live KPI number.
    const lastPastBucket = series.findLast((b) => !b._isFuture);
    if (lastPastBucket) {
      lastPastBucket.v = current;
    }

    return series;
  }, [current, sortedSeries, windowMs, bucketMs, bucketsPerWindow]);
  const hasData = chartSeries.some((b) => b.count > 0) || current > 0;
  // Opt-in to bar overlay via env (default: line only)
  const showBars = process.env.NEXT_PUBLIC_DASHBOARD_SHOW_OCCUPANCY_BARS === 'true';

  return (
    <Card className="border-border/70 bg-card dark:bg-card/60 flex h-full flex-col">
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-6">
        <div>
          <p className="text-muted-foreground mb-2 text-[10px] font-bold uppercase tracking-wider">
            {t('occupancy.title')}
          </p>
          <div className="flex items-baseline gap-2">
            <h3 className="text-foreground text-4xl font-bold tabular-nums leading-none">
              {formatDashboardNumber(current, locale)}
            </h3>
            <span className="text-muted-foreground text-sm font-medium">
              {t('occupancy.ofCapacity', {
                percentage,
                capacity: formatDashboardNumber(capacity, locale),
              })}
            </span>
          </div>
        </div>
        <div className="border-border/40 bg-muted/30 text-muted-foreground rounded-lg border p-2">
          <Users className="h-5 w-5" />
        </div>
      </CardHeader>
      <CardContent className="relative h-[260px] overflow-hidden p-0 pb-4">
        {!ready ? (
          <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-1 text-sm">
            <Users className="h-6 w-6 opacity-40" />
            <span>{t('occupancy.awaitingDataTitle')}</span>
            <span className="text-xs opacity-60">{t('occupancy.awaitingDataDescription')}</span>
          </div>
        ) : hasData ? (
          <>
            {/* Subtle grid overlay */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  'linear-gradient(rgba(99,210,190,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(99,210,190,0.03) 1px, transparent 1px)',
                backgroundSize: '40px 40px',
              }}
            />
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                    <stop offset="60%" stopColor="hsl(var(--primary))" stopOpacity={0.08} />
                    <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                </defs>

                <CartesianGrid
                  strokeDasharray="4 4"
                  stroke="hsl(var(--border))"
                  strokeOpacity={0.4}
                  vertical={false}
                />

                <XAxis
                  dataKey="ts"
                  tick={{
                    fill: 'hsl(var(--muted-foreground))',
                    fontSize: 10,
                    fontFamily: 'inherit',
                  }}
                  tickLine={false}
                  axisLine={{ stroke: 'hsl(var(--border))', strokeOpacity: 0.4 }}
                  interval="preserveStartEnd"
                  tickFormatter={(value) => {
                    return formatDashboardTime(value, locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    });
                  }}
                />

                <YAxis
                  tick={{
                    fill: 'hsl(var(--muted-foreground))',
                    fontSize: 10,
                    fontFamily: 'inherit',
                  }}
                  tickLine={false}
                  axisLine={false}
                  width={40}
                />

                <RTooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload;
                      if (!d || d.v === null) return null;
                      return (
                        <div
                          className="shadow-xl"
                          style={{
                            background: 'hsl(var(--card))',
                            border: '1px solid hsl(var(--border))',
                            borderRadius: 8,
                            padding: '10px 14px',
                            fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                            fontSize: 12,
                            backdropFilter: 'blur(8px)',
                          }}
                        >
                          <p
                            className="text-primary"
                            style={{ fontWeight: 700, marginBottom: 6, fontSize: 13 }}
                          >
                            {d.t}
                          </p>
                          <p className="text-foreground" style={{ margin: '2px 0' }}>
                            {t('occupancy.average')}{' '}
                            <span className="text-primary" style={{ fontWeight: 600 }}>
                              {d.v}
                            </span>
                          </p>
                          <p className="text-muted-foreground" style={{ margin: '2px 0' }}>
                            {t('occupancy.minimum')}{' '}
                            <span className="text-sky-400">{d.min ?? '-'}</span>
                            {' - '}
                            {t('occupancy.maximum')}{' '}
                            <span className="text-rose-400">{d.max ?? '-'}</span>
                          </p>
                          <p className="text-muted-foreground" style={{ margin: '2px 0' }}>
                            {t('occupancy.samples', { count: d.count })}
                          </p>
                        </div>
                      );
                    }
                    return null;
                  }}
                  cursor={{
                    stroke: 'hsl(var(--muted-foreground))',
                    strokeWidth: 1,
                    strokeDasharray: '4 4',
                  }}
                />

                {showBars && (
                  <Bar dataKey="v" fill="url(#areaGrad)" opacity={0.6} radius={[2, 2, 0, 0]} />
                )}

                <Area
                  type="monotone"
                  dataKey="v"
                  name={t('occupancy.seriesName')}
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  fill="url(#areaGrad)"
                  dot={false}
                  activeDot={{
                    r: 4,
                    fill: 'hsl(var(--primary))',
                    stroke: 'hsl(var(--background))',
                    strokeWidth: 2,
                  }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </>
        ) : (
          <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-1 text-sm">
            <Users className="h-6 w-6 opacity-40" />
            <span>{t('occupancy.awaitingDataTitle')}</span>
            <span className="text-xs opacity-60">{t('occupancy.awaitingDataDescription')}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CameraStatusCard({ live, total }: { live: number; total: number }) {
  const t = useTranslations('dashboard');
  const livePct = total ? pct(live, total) : 0;
  const isHealthy = livePct >= 90;
  const statusColor = isHealthy
    ? 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10'
    : 'text-rose-500 border-rose-500/30 bg-rose-500/10';
  const label = isHealthy
    ? `${t('cameraStatus.healthy')} \u2022 ${livePct}%`
    : t('cameraStatus.degraded');
  const message = isHealthy
    ? t('cameraStatus.allSystemsOperational')
    : t('cameraStatus.camerasOffline', { count: total - live });

  return (
    <Link
      href="/live"
      className="focus:ring-ring block rounded-xl focus:outline-none focus:ring-2 focus:ring-offset-2"
    >
      <Card className="border-border/70 bg-card dark:bg-card/60 hover:border-border group cursor-pointer transition-all hover:shadow-md">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <p className="text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
            {t('cameraStatus.title')}
          </p>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider',
                statusColor,
              )}
            >
              <div
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  isHealthy ? 'bg-emerald-500' : 'bg-rose-500',
                )}
              />
              {label}
            </span>
            <ChevronRight className="text-muted-foreground group-hover:text-foreground h-4 w-4 opacity-50 transition-transform group-hover:translate-x-1 group-hover:opacity-100" />
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="flex items-center gap-4">
            <div
              className={cn(
                'flex items-center justify-center rounded-lg border p-3',
                isHealthy
                  ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-500'
                  : 'border-rose-500/20 bg-rose-500/10 text-rose-500',
              )}
            >
              <CamIcon className="h-6 w-6" />
            </div>
            <div>
              <div className="text-foreground text-3xl font-bold tabular-nums leading-none">
                {live}
                <span className="text-muted-foreground text-lg font-medium">/{total}</span>
              </div>
              <div className="text-muted-foreground mt-1.5 text-xs font-medium">{message}</div>
            </div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function SystemAlertsCard({ criticalCount, href }: { criticalCount: number; href: string }) {
  const t = useTranslations('dashboard');
  const isCritical = criticalCount > 0;
  const count = isCritical ? criticalCount : 0;
  const statusColor = isCritical
    ? 'text-rose-500 border-rose-500/30 bg-rose-500/10'
    : 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10';
  const label = isCritical ? t('systemAlerts.actionRequired') : t('systemAlerts.allClear');
  const message = isCritical
    ? t('systemAlerts.thresholdBreached')
    : t('systemAlerts.noActiveAlerts');

  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    <Link
      href={href as Route}
      className="focus:ring-ring block rounded-xl focus:outline-none focus:ring-2 focus:ring-offset-2"
    >
      <Card className="border-border/70 bg-card dark:bg-card/60 hover:border-border group cursor-pointer transition-all hover:shadow-md">
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <p className="text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
            {t('systemAlerts.title')}
          </p>
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider',
                statusColor,
              )}
            >
              <div
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  isCritical ? 'bg-rose-500' : 'bg-emerald-500',
                )}
              />
              {label}
            </span>
            <ChevronRight className="text-muted-foreground group-hover:text-foreground h-4 w-4 opacity-50 transition-transform group-hover:translate-x-1 group-hover:opacity-100" />
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="flex items-center gap-4">
            <div
              className={cn(
                'flex items-center justify-center rounded-lg border p-3',
                isCritical
                  ? 'border-rose-500/20 bg-rose-500/10 text-rose-500'
                  : 'border-emerald-500/20 bg-emerald-500/10 text-emerald-500',
              )}
            >
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <div
                className={cn(
                  'text-3xl font-bold tabular-nums leading-none',
                  isCritical ? 'text-rose-500' : 'text-emerald-500',
                )}
              >
                {count}
              </div>
              <div className="text-muted-foreground mt-1.5 line-clamp-1 text-xs font-medium">
                {message}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function FloorCard({
  item,
  selected,
  alertsCount,
  onClick,
}: {
  item: FloorModel;
  selected: boolean;
  alertsCount: number;
  onClick: () => void;
}) {
  const t = useTranslations('dashboard');
  const isCrowded = item.crowdPct > 80;
  const liveCameras = item.cameras.length - item.downCount;

  return (
    <button
      onClick={onClick}
      className={cn(
        'border-border/70 bg-card/50 hover:bg-card dark:bg-card/40 hover:border-border mr-3 flex min-w-[240px] flex-col rounded-xl border p-4 text-left shadow-sm transition-all duration-200 hover:shadow-md sm:min-w-[280px] sm:p-5',
        selected && 'border-blue-500/50 bg-blue-500/5 ring-1 ring-blue-500/20',
      )}
    >
      <div className="mb-5 flex w-full items-start justify-between">
        <div>
          <div className="text-foreground text-lg font-bold">{item.name}</div>
          <div className="text-muted-foreground mt-0.5 text-[10px] uppercase tracking-wider opacity-70">
            {item.floorId}
          </div>
        </div>
        <span
          className={cn(
            'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full',
            item.camerasLivePct >= 90 ? 'bg-emerald-500' : 'bg-rose-500',
          )}
        />
      </div>

      <div className="w-full space-y-4">
        <div>
          <div className="text-muted-foreground mb-1.5 flex justify-between text-[11px] font-bold uppercase tracking-wider">
            <span>{t('floorCard.crowdDensity')}</span>
            <span className={cn('font-bold', isCrowded ? 'text-rose-500' : 'text-foreground')}>
              {item.crowdPct}%
            </span>
          </div>
          <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-500',
                isCrowded ? 'bg-rose-500' : 'bg-emerald-500',
              )}
              style={{ width: `${Math.min(item.crowdPct, 100)}%` }}
            />
          </div>
        </div>

        <div>
          <div className="text-muted-foreground mb-1.5 flex justify-between text-[11px] font-bold uppercase tracking-wider">
            <span>{t('floorCard.camerasLive')}</span>
            <span className="text-foreground font-bold">
              {liveCameras}/{item.cameras.length}
            </span>
          </div>
          <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-500"
              style={{ width: `${item.camerasLivePct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="mt-5 w-full">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider',
            alertsCount > 0 ? 'bg-rose-500/10 text-rose-500' : 'bg-emerald-500/10 text-emerald-500',
          )}
        >
          <AlertTriangle className="h-3 w-3" />
          {t('floorCard.alerts', { count: alertsCount })}
        </span>
      </div>
    </button>
  );
}

function FloorCarousel({
  floors,
  selected,
  floorAlertCounts,
  onSelect,
}: {
  floors: FloorModel[];
  selected: string | null;
  floorAlertCounts: Map<string, number>;
  onSelect: (floorId: string) => void;
}) {
  const t = useTranslations('dashboard');

  if (!floors.length) {
    return (
      <div className="border-border/60 bg-muted/30 text-muted-foreground dark:bg-card/60 rounded-xl border border-dashed p-6 text-center text-sm">
        {t('floorOverview.empty')}
      </div>
    );
  }
  return (
    <div className="flex items-stretch overflow-x-auto py-2 pr-2">
      {floors.map((floor) => {
        const floorAlerts = floorAlertCounts.get(normalizeId(floor.floorId)) ?? 0;
        return (
          <FloorCard
            key={floor.floorId}
            item={floor}
            selected={normalizeId(floor.floorId) === normalizeId(selected ?? '')}
            alertsCount={floorAlerts}
            onClick={() => onSelect(floor.floorId)}
          />
        );
      })}
    </div>
  );
}

function ZoneTabs({
  floor,
  activeZoneId,
  setActiveZoneId,
}: {
  floor: FloorModel;
  activeZoneId: string | null;
  setActiveZoneId: (zone: string) => void;
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);

  if (!floor.zones.length) {
    return (
      <div className="border-border/60 bg-muted/30 text-muted-foreground dark:bg-card/60 rounded-xl border border-dashed p-4 text-sm">
        {t('floorDetails.noZoneMappings')}
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {floor.zones.map((zone) => {
          const active = activeZoneId === zone.id;
          return (
            <button
              key={zone.id}
              onClick={() => setActiveZoneId(zone.id)}
              className={cn(
                'rounded-full border px-3 py-1.5 text-sm',
                active
                  ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border/60 text-muted-foreground hover:border-border',
              )}
              type="button"
            >
              {zone.name}
              {!zone.registered && (
                <span
                  className={cn('text-[10px] uppercase text-amber-400', isRtl ? 'mr-2' : 'ml-2')}
                >
                  {t('floorDetails.register')}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {floor.missingZones.length > 0 && (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-100">
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>
            {t('floorDetails.zonesNeedRegistration', { count: floor.missingZones.length })}
          </span>
          <Link
            href={REGISTER_ZONE_URL}
            className="font-semibold text-amber-200 underline-offset-2 hover:underline"
          >
            {t('floorDetails.registerZones')}
          </Link>
        </div>
      )}
    </>
  );
}

function CameraLeaderboard({
  zone,
  onSelectCamera,
  selectedCameraId,
}: {
  zone: FloorZone | null;
  onSelectCamera: (cameraId: string) => void;
  selectedCameraId: string | null;
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const [sortMode, setSortMode] = useState<'count' | 'name'>('count');
  const [frozenOrder, setFrozenOrder] = useState<string[] | null>(null);

  const data = useMemo(() => {
    if (!zone) return [];
    const items = zone.cameras.map((camera) => ({
      name: camera.name,
      id: camera.id,
      count: camera.count,
    }));

    if (sortMode === 'name') {
      return items.sort((a, b) => a.name.localeCompare(b.name, resolveDashboardLocale(locale)));
    }

    // Count sort logic with freezing
    if (frozenOrder) {
      const ordered: typeof items = [];
      const lookup = new Map(items.map((i) => [i.id, i]));

      // Reconstruct order from frozen list
      frozenOrder.forEach((id) => {
        const item = lookup.get(id);
        if (item) {
          ordered.push(item);
          lookup.delete(id);
        }
      });

      // Append any new items (e.g. just added) at the end sorted by count
      const remaining = Array.from(lookup.values()).sort((a, b) => b.count - a.count);
      ordered.push(...remaining);

      return ordered;
    }

    // Default live sort
    return items.sort((a, b) => b.count - a.count);
  }, [zone, sortMode, frozenOrder, locale]);

  if (!zone) {
    return (
      <div className="border-border/60 bg-card dark:bg-card/60 flex h-64 items-center justify-center rounded-xl border border-dashed">
        <span className="text-muted-foreground text-sm">{t('floorDetails.selectZoneCameras')}</span>
      </div>
    );
  }

  if (!zone.registered) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 text-center text-sm text-amber-100">
        <span>{t('floorDetails.zoneNotRegistered', { name: zone.name })}</span>
        <Link
          href={REGISTER_ZONE_URL}
          className="text-amber-200 underline-offset-2 hover:underline"
        >
          {t('floorDetails.registerZone')}
        </Link>
      </div>
    );
  }

  if (!data.length) {
    return (
      <div className="border-border/70 bg-card dark:bg-card/60 flex h-64 items-center justify-center rounded-xl border">
        <span className="text-muted-foreground text-sm">{t('floorDetails.noZoneCameras')}</span>
      </div>
    );
  }

  const maxCount = Math.max(...data.map((d) => d.count), 1);

  return (
    <div
      className="border-border/60 bg-card dark:bg-card/40 flex h-64 flex-col rounded-xl border"
      onMouseEnter={() => {
        if (sortMode === 'count') {
          setFrozenOrder(data.map((d) => d.id));
        }
      }}
      onMouseLeave={() => setFrozenOrder(null)}
    >
      <div className="border-border/60 bg-muted/20 flex items-center justify-between border-b px-3 py-2">
        <span className="text-muted-foreground text-xs font-semibold uppercase">
          {t('floorDetails.leaderboard')}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground text-[10px] uppercase">{t('common.sort')}</span>
          <div className="bg-muted flex rounded-md p-0.5">
            <button
              type="button"
              onClick={() => setSortMode('count')}
              className={cn(
                'rounded-sm px-2 py-0.5 text-[10px] font-medium transition-all',
                sortMode === 'count'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t('common.count')}
            </button>
            <button
              type="button"
              onClick={() => setSortMode('name')}
              className={cn(
                'rounded-sm px-2 py-0.5 text-[10px] font-medium transition-all',
                sortMode === 'name'
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {t('common.name')}
            </button>
          </div>
        </div>
      </div>
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {data.map((item) => {
          const pct = (item.count / maxCount) * 100;
          const isSelected = selectedCameraId === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectCamera(item.id)}
              className={cn(
                'hover:bg-muted group flex w-full flex-col gap-1 rounded-md px-2 py-1.5 text-left text-sm transition-colors',
                isSelected && 'bg-muted ring-foreground/10 ring-1 ring-inset',
              )}
            >
              <div className="flex w-full items-center justify-between">
                <span
                  className={cn(
                    'truncate font-medium',
                    isSelected
                      ? 'text-foreground'
                      : 'text-muted-foreground group-hover:text-foreground',
                  )}
                >
                  {item.name}
                </span>
                <span className="font-semibold tabular-nums">{item.count}</span>
              </div>
              <div className="bg-muted/50 h-1.5 w-full overflow-hidden rounded-full">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-500',
                    item.count > 15
                      ? 'bg-red-500'
                      : item.count > 5
                        ? 'bg-amber-400'
                        : 'bg-emerald-500',
                  )}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ZoneTimeline({ zone }: { zone: FloorZone | null }) {
  const t = useTranslations('dashboard');
  const locale = useLocale();

  const series = useMemo(() => {
    if (!zone) return [];
    const basePoints = zone.series.length > 0 ? zone.series : mergeCameraSeries(zone.cameras ?? []);

    // Group into 5-minute buckets (5 * 60 * 1000 = 300,000 ms)
    const BUCKET_MS = 5 * 60 * 1000;
    const bucketMap = new Map<number, { sum: number; count: number }>();

    basePoints.forEach((point) => {
      const ts = point.ts ?? Date.now();
      const bucketId = Math.floor(ts / BUCKET_MS) * BUCKET_MS;
      const current = bucketMap.get(bucketId) ?? { sum: 0, count: 0 };
      bucketMap.set(bucketId, {
        sum: current.sum + point.v,
        count: current.count + 1,
      });
    });

    const bucketedPoints = Array.from(bucketMap.entries())
      .map(([ts, data]) => ({
        ts,
        value: Math.round(data.sum / data.count),
      }))
      .sort((a, b) => a.ts - b.ts);

    return bucketedPoints;
  }, [zone]);

  if (!zone) {
    return (
      <div className="border-border/60 bg-card dark:bg-card/60 flex h-56 items-center justify-center rounded-xl border border-dashed">
        <span className="text-muted-foreground text-sm">
          {t('floorDetails.selectZoneTimeline')}
        </span>
      </div>
    );
  }

  if (!zone.registered) {
    return (
      <div className="flex h-56 flex-col items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 text-center text-sm text-amber-100">
        <span>{t('floorDetails.timelineUnavailable', { name: zone.name })}</span>
        <Link
          href={REGISTER_ZONE_URL}
          className="text-amber-200 underline-offset-2 hover:underline"
        >
          {t('floorDetails.registerZone')}
        </Link>
      </div>
    );
  }

  if (!series.length) {
    return (
      <div className="border-border/60 bg-card dark:bg-card/60 flex h-56 items-center justify-center rounded-xl border border-dashed">
        <span className="text-muted-foreground text-sm">{t('floorDetails.timelinePending')}</span>
      </div>
    );
  }

  return (
    <div className="border-border/70 bg-card dark:bg-card/60 h-56 rounded-xl border">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="zoneGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
              <stop offset="60%" stopColor="hsl(var(--primary))" stopOpacity={0.08} />
              <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="4 4"
            stroke="hsl(var(--border))"
            strokeOpacity={0.4}
            vertical={false}
          />
          <XAxis
            dataKey="ts"
            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontFamily: 'inherit' }}
            tickLine={false}
            axisLine={{ stroke: 'hsl(var(--border))', strokeOpacity: 0.4 }}
            tickFormatter={(value) => {
              if (typeof value !== 'number') return String(value);
              return formatDashboardTime(value, locale, {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              });
            }}
          />
          <YAxis
            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontFamily: 'inherit' }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <RTooltip
            content={({ active, payload, label }) => {
              if (active && payload && payload.length) {
                const val = payload[0].value;
                return (
                  <div
                    className="shadow-xl"
                    style={{
                      background: 'hsl(var(--card))',
                      border: '1px solid hsl(var(--border))',
                      borderRadius: 8,
                      padding: '10px 14px',
                      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                      fontSize: 12,
                      backdropFilter: 'blur(8px)',
                    }}
                  >
                    <p
                      className="text-primary"
                      style={{ fontWeight: 700, marginBottom: 6, fontSize: 13 }}
                    >
                      {typeof label === 'number' ? formatDashboardDateTime(label, locale) : label}
                    </p>
                    <p className="text-foreground" style={{ margin: '2px 0' }}>
                      {t('floorDetails.peopleCount')}{' '}
                      <span className="text-primary" style={{ fontWeight: 600 }}>
                        {val}
                      </span>
                    </p>
                  </div>
                );
              }
              return null;
            }}
            cursor={{
              stroke: 'hsl(var(--muted-foreground))',
              strokeWidth: 1,
              strokeDasharray: '4 4',
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="hsl(var(--primary))"
            strokeWidth={2}
            fill="url(#zoneGrad)"
            dot={false}
            activeDot={{
              r: 4,
              fill: 'hsl(var(--primary))',
              stroke: 'hsl(var(--background))',
              strokeWidth: 2,
            }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function mergeCameraSeries(cameras: FloorZoneCamera[]): AlertTimelinePoint[] {
  if (!cameras?.length) return [];
  const merged = new Map<number, number>();
  cameras.forEach((camera) => {
    camera.series.forEach((point, index) => {
      const ts = point.ts ?? Date.now() - (camera.series.length - index) * 1000;
      merged.set(ts, (merged.get(ts) ?? 0) + point.v);
    });
  });
  return Array.from(merged.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([ts, value]) => ({
      t: formatTimelineLabel(ts, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
      v: value,
      ts,
    }));
}

function CameraTimeline({
  cameraId,
  cameraName,
  series,
}: {
  cameraId: string;
  cameraName: string;
  series: AlertTimelinePoint[];
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const data = useMemo(() => {
    // Group into 5-minute buckets (5 * 60 * 1000 = 300,000 ms)
    const BUCKET_MS = 5 * 60 * 1000;
    const bucketMap = new Map<number, { sum: number; count: number }>();

    series.forEach((entry) => {
      const ts = entry.ts ?? Date.now();
      const bucketId = Math.floor(ts / BUCKET_MS) * BUCKET_MS;
      const current = bucketMap.get(bucketId) ?? { sum: 0, count: 0 };
      bucketMap.set(bucketId, {
        sum: current.sum + entry.v,
        count: current.count + 1,
      });
    });

    const bucketedPoints = Array.from(bucketMap.entries())
      .map(([ts, dataMap]) => ({
        ts,
        value: Math.round(dataMap.sum / dataMap.count),
      }))
      .sort((a, b) => a.ts - b.ts);

    return bucketedPoints;
  }, [series]);
  return (
    <div className="border-border/70 bg-card dark:bg-card/60 mt-3 h-40 rounded-xl border">
      <div className="text-muted-foreground mb-1 px-3 pt-3 text-xs">
        {t('floorDetails.cameraLiveTimeline', { cameraName, cameraId })}
      </div>
      <ResponsiveContainer width="100%" height="85%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="cameraGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
              <stop offset="60%" stopColor="hsl(var(--primary))" stopOpacity={0.08} />
              <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="4 4"
            stroke="hsl(var(--border))"
            strokeOpacity={0.4}
            vertical={false}
          />
          <XAxis
            dataKey="ts"
            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontFamily: 'inherit' }}
            tickLine={false}
            axisLine={{ stroke: 'hsl(var(--border))', strokeOpacity: 0.4 }}
            tickFormatter={(value) => {
              if (typeof value !== 'number') return String(value);
              return formatDashboardTime(value, locale, {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
              });
            }}
          />
          <YAxis
            tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 10, fontFamily: 'inherit' }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <RTooltip
            content={({ active, payload, label }) => {
              if (active && payload && payload.length) {
                const val = payload[0].value;
                return (
                  <div
                    className="shadow-xl"
                    style={{
                      background: 'hsl(var(--card))',
                      border: '1px solid hsl(var(--border))',
                      borderRadius: 8,
                      padding: '10px 14px',
                      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                      fontSize: 12,
                      backdropFilter: 'blur(8px)',
                    }}
                  >
                    <p
                      className="text-primary"
                      style={{ fontWeight: 700, marginBottom: 6, fontSize: 13 }}
                    >
                      {typeof label === 'number' ? formatDashboardDateTime(label, locale) : label}
                    </p>
                    <p className="text-foreground" style={{ margin: '2px 0' }}>
                      {t('floorDetails.peopleCount')}{' '}
                      <span className="text-primary" style={{ fontWeight: 600 }}>
                        {val}
                      </span>
                    </p>
                  </div>
                );
              }
              return null;
            }}
            cursor={{
              stroke: 'hsl(var(--muted-foreground))',
              strokeWidth: 1,
              strokeDasharray: '4 4',
            }}
          />
          <Area
            type="monotone"
            dataKey="value"
            stroke="hsl(var(--primary))"
            strokeWidth={2}
            fill="url(#cameraGrad)"
            dot={false}
            activeDot={{
              r: 4,
              fill: 'hsl(var(--primary))',
              stroke: 'hsl(var(--background))',
              strokeWidth: 2,
            }}
            connectNulls={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function FloorMap({
  floor,
  activeCameraId,
  activeZoneId,
  onCameraClick,
}: {
  floor: FloorModel;
  activeCameraId: string | null;
  activeZoneId: string | null;
  onCameraClick: (cameraId: string) => void;
}) {
  const t = useTranslations('dashboard');
  const layout = floor.layout ?? DEFAULT_FLOOR_LAYOUT;

  return (
    <div className="border-border/60 from-muted/60 to-muted/30 relative aspect-[16/9] w-full overflow-hidden rounded-xl border bg-gradient-to-br dark:from-slate-900 dark:to-slate-950">
      <Image
        src={layout.image}
        alt={t('floorDetails.floorPlanAlt', { floorName: floor.name })}
        fill
        className="pointer-events-none object-contain opacity-90"
      />
      <div className="absolute inset-0">
        {layout.zones.map((zone) => {
          const style: CSSProperties = {
            left: `${zone.bounds.x * 100}%`,
            top: `${zone.bounds.y * 100}%`,
            width: `${zone.bounds.width * 100}%`,
            height: `${zone.bounds.height * 100}%`,
          };
          const isActive = activeZoneId === zone.id;
          return (
            <div
              key={zone.id}
              className={cn(
                'absolute rounded-xl border border-emerald-400/10 bg-emerald-400/5 transition',
                isActive &&
                  'border-emerald-400/60 bg-emerald-400/10 shadow-[0_0_25px_rgba(16,185,129,0.35)]',
              )}
              style={style}
            >
              <div className="bg-card/95 dark:bg-card/85 text-foreground absolute left-2 top-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] uppercase tracking-wide shadow">
                <CircleDot className="h-2.5 w-2.5" />
                {zone.name}
              </div>
            </div>
          );
        })}
        {!layout.zones.length && (
          <div className="bg-background/80 text-foreground dark:bg-background/70 pointer-events-none absolute inset-0 grid place-items-center text-center text-sm">
            <div>
              <p>{t('floorDetails.noRegisteredZones')}</p>
              <Link
                href={REGISTER_ZONE_URL}
                className="text-emerald-600 underline-offset-2 hover:underline dark:text-emerald-300"
              >
                {t('floorDetails.registerZonesInInventory')}
              </Link>
            </div>
          </div>
        )}
        {floor.cameras.map((camera) => {
          const style: CSSProperties = {
            left: `${camera.x * 100}%`,
            top: `${camera.y * 100}%`,
          };
          const statusClass =
            camera.status === 'red'
              ? 'bg-red-500 ring-4 ring-red-500/30'
              : camera.status === 'orange'
                ? 'bg-amber-400 ring-4 ring-amber-400/30'
                : 'bg-emerald-400';

          // Override status based on people count density if stream is up
          let visualStatus = statusClass;
          if (camera.status === 'green') {
            const densityTone =
              camera.peopleCount > 15
                ? 'bg-red-500 ring-4 ring-red-500/30'
                : camera.peopleCount > 5
                  ? 'bg-amber-400 ring-4 ring-amber-400/30'
                  : 'bg-emerald-400';
            visualStatus = densityTone;
          }

          const isActive = activeCameraId === camera.id;
          return (
            <button
              key={camera.id}
              type="button"
              onClick={() => onCameraClick(camera.id)}
              className={cn(
                'border-background/80 group absolute -translate-x-1/2 -translate-y-1/2 rounded-full border p-1 shadow transition dark:border-slate-900',
                visualStatus,
                isActive && 'ring-offset-background ring-2 ring-blue-400 ring-offset-2',
              )}
              style={style}
            >
              <Eye className="h-4 w-4 text-slate-900" />
              <span className="bg-card/95 dark:bg-card/95 text-foreground absolute left-1/2 top-8 z-50 hidden -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[10px] shadow group-hover:block">
                {camera.name} ({camera.peopleCount})
              </span>
            </button>
          );
        })}
        {!floor.cameras.length && (
          <div className="text-muted-foreground absolute inset-0 grid place-items-center text-sm">
            {t('floorDetails.noCamerasMapped')}
          </div>
        )}
      </div>
    </div>
  );
}

function sevBadge(severity: string) {
  if (severity === 'critical') return 'bg-red-500/15 text-red-700 dark:text-red-300';
  if (severity === 'attention' || severity === 'high')
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
}

function normalizeId(value?: string | null) {
  if (!value) return '';
  return value.trim().toLowerCase().replace(/\s+/g, '-');
}

function toTimelinePoints(samples?: Array<{ ts: number; value: number }>): AlertTimelinePoint[] {
  if (!samples?.length) return [];
  return samples
    .slice()
    .sort((a, b) => a.ts - b.ts)
    .map((sample) => ({
      t: formatTimelineLabel(sample.ts, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
      v: sample.value,
      ts: sample.ts,
    }));
}

function formatTimelineLabel(
  ts: number,
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false },
) {
  const dateObj = new Date(ts);
  const timeStr = dateObj.toLocaleTimeString([], options);
  const dateStr = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `${dateStr} ${timeStr}`;
}

function appendTimelinePoint(
  series: AlertTimelinePoint[],
  ts: number,
  value: number,
  windowMs: number,
  options?: Intl.DateTimeFormatOptions,
  bucketMs?: number,
): AlertTimelinePoint[] {
  const normalizedTs = bucketMs ? Math.floor(ts / bucketMs) * bucketMs : ts;
  const next = series.length ? [...series] : [];
  const byTs = new Map<number, AlertTimelinePoint>();
  next.forEach((point) => {
    if (typeof point.ts === 'number') {
      byTs.set(point.ts, point);
    }
  });
  const label = formatTimelineLabel(normalizedTs, options);
  byTs.set(normalizedTs, { t: label, v: value, ts: normalizedTs });
  const cutoff = normalizedTs - windowMs;
  return Array.from(byTs.values())
    .filter((point) => (point.ts ?? 0) >= cutoff)
    .sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
}

function updateHistoryMap(
  prev: Map<string, AlertTimelinePoint[]>,
  entries: Array<{ key: string; value: number }>,
  ts: number,
  windowMs: number,
  options?: Intl.DateTimeFormatOptions,
  bucketMs?: number,
): Map<string, AlertTimelinePoint[]> {
  const next = new Map(prev);
  entries.forEach(({ key, value }) => {
    const normalized = normalizeId(key) || key;
    if (!normalized) return;
    const existing = next.get(normalized) ?? [];
    next.set(normalized, appendTimelinePoint(existing, ts, value, windowMs, options, bucketMs));
  });
  return next;
}

function recordToHistoryMap(
  source?: Record<string, CameraSample[]>,
): Map<string, AlertTimelinePoint[]> {
  const map = new Map<string, AlertTimelinePoint[]>();
  Object.entries(source ?? {}).forEach(([key, samples]) => {
    map.set(normalizeId(key), toTimelinePoints(samples));
  });
  return map;
}

function mergeSeriesByTs(
  base: AlertTimelinePoint[],
  overlay: AlertTimelinePoint[],
): AlertTimelinePoint[] {
  if (!base.length) return overlay.slice();
  if (!overlay.length) return base.slice();
  const byTs = new Map<number, AlertTimelinePoint>();
  base.forEach((point) => {
    if (typeof point.ts === 'number') {
      byTs.set(point.ts, point);
    }
  });
  overlay.forEach((point) => {
    if (typeof point.ts === 'number') {
      byTs.set(point.ts, point);
    }
  });
  return Array.from(byTs.values()).sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
}

function mergeHistoryMaps(
  prev: Map<string, AlertTimelinePoint[]>,
  incoming: Map<string, AlertTimelinePoint[]>,
): Map<string, AlertTimelinePoint[]> {
  const merged = new Map(incoming);
  prev.forEach((series, key) => {
    const existing = incoming.get(key) ?? [];
    merged.set(key, mergeSeriesByTs(existing, series));
  });
  return merged;
}

function getLayoutForAgent(agentId: string, registeredZones?: FloorLayoutZone[]) {
  return {
    image: DEFAULT_FLOOR_LAYOUT.image,
    zones: registeredZones ?? [],
  };
}

function distributePositions(count: number, bounds: Bounds) {
  if (!count) return [];
  const cols = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / cols);
  const spacingX = bounds.width / (cols + 1);
  const spacingY = bounds.height / (rows + 1);
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    return {
      x: bounds.x + spacingX * (col + 1),
      y: bounds.y + spacingY * (row + 1),
    };
  });
}

function seedSeries(length = 12, base = 40_000, jitter = 800) {
  const now = Date.now();
  return Array.from({ length }, (_, index) => {
    const ts = now - (length - 1 - index) * 5 * 60 * 1000;
    return {
      t: formatTimelineLabel(ts),
      v: Math.max(0, Math.round(base + (Math.random() - 0.5) * jitter)),
      ts,
    };
  });
}

function buildFloors(
  agents: InventoryAgent[],
  cameras: InventoryCamera[],
  zonesRegistry: ZoneRegistryItem[],
  snapshot: MallOccupancySnapshot | null,
  inventoryById: Map<string, InventoryCamera>,
  floorHistory: Map<string, AlertTimelinePoint[]>,
  zoneHistory: Map<string, AlertTimelinePoint[]>,
  cameraHistory: Map<string, AlertTimelinePoint[]>,
): FloorModel[] {
  const snapshotFloorMap = new Map<string, MallOccupancySnapshot['floors'][number]>();
  snapshot?.floors?.forEach((floor) => snapshotFloorMap.set(normalizeId(floor.floorId), floor));

  return agents
    .map((agent) => {
      const normalizedFloorId = normalizeId(agent.id);
      const registeredZones = zonesRegistry
        .filter((zone) => normalizeId(zone.floorId) === normalizedFloorId)
        .map((zone) => ({
          id: normalizeId(zone.id) || zone.id,
          name: zone.name || zone.id,
          bounds: zone.bounds ?? DEFAULT_ZONE_BOUNDS,
        }));
      const layout = getLayoutForAgent(
        agent.id,
        registeredZones.length ? registeredZones : undefined,
      );
      const layoutZones = layout.zones;
      const placementZones = layout.zones.length ? layout.zones : DEFAULT_FLOOR_LAYOUT.zones;
      const snapshotFloor = snapshotFloorMap.get(normalizedFloorId);
      const floorSeries = floorHistory.get(normalizedFloorId) ?? [];
      const occupancyZoneMap = new Map<
        string,
        MallOccupancySnapshot['floors'][number]['zones'][number]
      >();
      const occupancyCameraMap = new Map<string, CameraOccupancy>();
      snapshotFloor?.zones?.forEach((zone) => {
        const key = normalizeId(zone.zoneId);
        occupancyZoneMap.set(key, zone);
        zone.cameras?.forEach((camera) => {
          const camKey = normalizeId(camera.cameraId);
          if (camKey) {
            occupancyCameraMap.set(camKey, camera);
          }
        });
      });

      const floorCameras = cameras.filter(
        (camera) => normalizeId(camera.agentId) === normalizedFloorId,
      );
      const zoneBuckets = new Map<string, InventoryCamera[]>();
      if (floorCameras.length) {
        let fallbackIndex = 0;
        floorCameras.forEach((camera) => {
          const normalizedZone = normalizeId(camera.zoneId);
          const fallbackZoneId =
            placementZones[fallbackIndex++ % Math.max(placementZones.length, 1)]?.id ??
            'unassigned';
          const assignedId = normalizedZone || fallbackZoneId;
          const bucket = zoneBuckets.get(assignedId);
          if (bucket) bucket.push(camera);
          else zoneBuckets.set(assignedId, [camera]);
        });
      } else if (layoutZones.length) {
        zoneBuckets.set(layoutZones[0].id, []);
      }

      const zones: FloorZone[] = [];
      const cameraEntries: FloorCamera[] = [];
      const missingZones: string[] = [];

      const ensureBounds = (zoneId: string): Bounds => {
        const layoutZone = layout.zones.find((zone) => zone.id === zoneId);
        if (layoutZone) return layoutZone.bounds;
        const fallback = placementZones.find((zone) => zone.id === zoneId);
        return fallback?.bounds ?? DEFAULT_ZONE_BOUNDS;
      };

      zoneBuckets.forEach((bucket, zoneId) => {
        const normalizedZoneKey = normalizeId(zoneId);
        const layoutZone =
          layout.zones.find((zone) => zone.id === zoneId) ??
          layoutZones.find((zone) => zone.id === zoneId);
        const occupancyZone = occupancyZoneMap.get(normalizedZoneKey);
        const bounds = ensureBounds(zoneId);
        const positions = distributePositions(bucket.length, bounds);
        const zonePeople = occupancyZone?.peopleCount ?? 0;
        const density =
          snapshotFloor && snapshotFloor.capacity
            ? Math.min(100, pct(zonePeople, snapshotFloor.capacity))
            : Math.min(100, bucket.length ? 35 + bucket.length * 12 : 0);
        const cameraModels = bucket.map((camera, index) => {
          const pos = positions[index] ?? {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
          };
          const cameraLookupKeys = buildDashboardCameraLookupKeys(camera);
          const occupancyCamera =
            getDashboardCameraMapValue(occupancyCameraMap, cameraLookupKeys) ?? null;
          const historySeries =
            getDashboardCameraMapValue(cameraHistory, cameraLookupKeys) ??
            toTimelinePoints(occupancyCamera?.series ?? []);
          const status: FloorCameraStatus =
            camera.streamStatus === 'up'
              ? 'green'
              : camera.streamStatus === 'down'
                ? 'red'
                : 'orange';

          return {
            camera,
            occupancyCamera,
            historySeries,
            peopleCount: getDashboardCameraDisplayCount(
              occupancyCamera?.peopleCount,
              historySeries,
            ),
            entry: {
              id: camera.id,
              name: camera.name,
              x: pos.x,
              y: pos.y,
              status,
              zoneId,
              lastEvent: Date.now() - (index + 1) * 90_000,
              peopleCount: getDashboardCameraDisplayCount(
                occupancyCamera?.peopleCount,
                historySeries,
              ),
              series: historySeries,
            },
          };
        });

        cameraModels.forEach(({ entry }) => {
          cameraEntries.push(entry);
        });

        const hasCameraSeries = cameraModels.some((model) => model.historySeries.length > 0);
        const zoneSeries = hasCameraSeries ? (zoneHistory.get(normalizedZoneKey) ?? []) : [];

        zones.push({
          id: zoneId,
          name: layoutZone?.name ?? zoneId,
          density,
          peopleCount: zonePeople,
          bounds,
          cameras: cameraModels.map((model) => ({
            id: model.camera.id,
            name: model.camera.name,
            count: model.peopleCount,
            series: model.historySeries,
          })),
          registered: true,
          series: zoneSeries,
        });

        occupancyZoneMap.delete(normalizedZoneKey);
      });

      const unregisteredBuckets = Array.from(zoneBuckets.entries()).filter(
        ([zoneId]) => !layoutZones.some((zone) => zone.id === zoneId),
      );

      unregisteredBuckets.forEach(([zoneId, bucket]) => {
        missingZones.push(zoneId);
        const bounds = DEFAULT_ZONE_BOUNDS;
        const positions = distributePositions(bucket.length, bounds);
        bucket.forEach((camera, index) => {
          const pos = positions[index] ?? {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
          };
          const cameraSeries =
            getDashboardCameraMapValue(cameraHistory, buildDashboardCameraLookupKeys(camera)) ?? [];
          const status: FloorCameraStatus =
            camera.streamStatus === 'up'
              ? 'green'
              : camera.streamStatus === 'down'
                ? 'red'
                : 'orange';

          cameraEntries.push({
            id: camera.id,
            name: camera.name,
            x: pos.x,
            y: pos.y,
            status,
            zoneId: 'unregistered',
            lastEvent: Date.now() - (index + 1) * 90_000,
            peopleCount: 0,
            series: cameraSeries,
          });
        });
        zones.push({
          id: zoneId,
          name: zoneId,
          density: 0,
          peopleCount: 0,
          bounds,
          cameras: bucket.map((camera) => {
            const historySeries =
              getDashboardCameraMapValue(cameraHistory, buildDashboardCameraLookupKeys(camera)) ??
              [];
            return {
              id: camera.id,
              name: camera.name,
              count: 0,
              series: historySeries,
            };
          }),
          registered: false,
          series: [],
        });
      });

      occupancyZoneMap.forEach((zone, key) => {
        const zoneName = zone.name ?? zone.zoneId;
        const normalizedZoneKey = normalizeId(key || zone.zoneId);
        const zoneSeries = zoneHistory.get(normalizedZoneKey) ?? toTimelinePoints(zone.series);
        missingZones.push(zoneName);
        zones.push({
          id: key || zone.zoneId,
          name: zoneName,
          density:
            snapshotFloor && snapshotFloor.capacity
              ? Math.min(100, pct(zone.peopleCount, snapshotFloor.capacity))
              : 0,
          peopleCount: zone.peopleCount,
          bounds: DEFAULT_ZONE_BOUNDS,
          cameras:
            zone.cameras?.map((camera) => {
              const meta = inventoryById.get(camera.cameraId);
              const normalizedCameraKey = normalizeId(camera.cameraId);
              const historySeries =
                normalizedCameraKey && cameraHistory.get(normalizedCameraKey)
                  ? cameraHistory.get(normalizedCameraKey)!
                  : toTimelinePoints(camera.series ?? []);
              return {
                id: meta?.id ?? camera.cameraId,
                name: meta?.name ?? camera.cameraId,
                count: camera.peopleCount,
                series: historySeries.length
                  ? historySeries
                  : [
                      {
                        t: formatTimelineLabel(Date.now()),
                        v: camera.peopleCount,
                        ts: Date.now(),
                      },
                    ],
              };
            }) ?? [],
          registered: false,
          series: zoneSeries,
        });
      });

      const liveCount = floorCameras.filter((camera) => camera.streamStatus === 'up').length;
      const totalCount = floorCameras.length;
      const floorPeople =
        snapshotFloor?.peopleCount ??
        floorSeries[floorSeries.length - 1]?.v ??
        zones.reduce((acc, zone) => acc + zone.peopleCount, 0);
      const floorCapacity = Math.max(snapshotFloor?.capacity ?? 0, 1);
      const crowdPct = Math.min(100, pct(floorPeople, floorCapacity));
      const camerasLivePct =
        snapshotFloor && snapshotFloor.camerasTotal
          ? pct(snapshotFloor.camerasLive, snapshotFloor.camerasTotal || 1)
          : totalCount
            ? pct(liveCount, totalCount)
            : 0;
      const downCount =
        snapshotFloor && snapshotFloor.camerasTotal
          ? Math.max(snapshotFloor.camerasTotal - snapshotFloor.camerasLive, 0)
          : totalCount - liveCount;

      return {
        floorId: agent.id,
        name: agent.name || agent.id,
        layout,
        crowdPct,
        camerasLivePct,
        downCount,
        zones,
        cameras: cameraEntries,
        missingZones,
        siteId: agent.siteId,
        series: floorSeries,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const initialMall: MallStats = {
  name: resolveInitialDashboardWorkspaceTitle(dashboardConfig.mallName),
  capacity: dashboardConfig.mallCapacity,
  occupancy: 0,
  camerasLive: 0,
  camerasTotal: 0,
};

export function HubDashboardExperience() {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(locale);
  const { access } = useEffectiveAccess();
  const {
    agents,
    loading: agentsLoading,
    error: agentsError,
    refetch: refetchAgents,
  } = useAgents();
  const {
    cameras: inventoryCameras,
    error: inventoryError,
    refetch: refetchInventory,
  } = useInventoryCameras();
  const nowMinute = Math.floor(Date.now() / 60000) * 60000;
  const startOfDay = useMemo(() => {
    const d = new Date(nowMinute);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [nowMinute]);
  const dashboardAlertFilters = useMemo(
    () => buildDashboardActiveAlertFilters({ from: startOfDay, to: nowMinute }),
    [nowMinute, startOfDay],
  );
  const {
    alerts: rawAlerts,
    error: alertsError,
    refetch: refetchAlerts,
  } = useAlerts(dashboardAlertFilters);
  const { taxonomyByKey } = useAlertTaxonomy();
  const severityFilter = useMemo(() => ['critical', 'high'], []);
  const {
    stats: alertStats,
    error: alertStatsError,
    refetch: refetchAlertStats,
  } = useAlertsStats({
    from: startOfDay,
    to: nowMinute,
    severity: severityFilter,
  });
  const { snapshot, error: snapshotError, refetch: refetchSnapshot } = useDashboardSnapshot();
  const {
    history,
    loading: historyLoading,
    error: historyError,
    refetch: refetchHistory,
  } = useDashboardHistory();
  const { sites } = useSites();
  const { zones: zoneRegistry } = useZonesRegistry();
  const siteFilterId = useFiltersStore((state) => state.siteId);
  const setSiteOptions = useFiltersStore((state) => state.setSiteOptions);
  const setSiteId = useFiltersStore((state) => state.setSiteId);

  const [mall, setMall] = useState<MallStats>(initialMall);
  const [selectedFloorId, setSelectedFloorId] = useState<string | null>(null);
  const [activeZoneId, setActiveZoneId] = useState<string | null>(null);
  const [showTimeline, setShowTimeline] = useState(false);
  const [floorDetailsOpen, setFloorDetailsOpen] = useState(true);
  const [playerCamId, setPlayerCamId] = useState<string | null>(null);
  const [occupancySeries, setOccupancySeries] = useState<AlertTimelinePoint[]>([]);
  const [floorHistory, setFloorHistory] = useState<Map<string, AlertTimelinePoint[]>>(
    () => new Map(),
  );
  const [zoneHistory, setZoneHistory] = useState<Map<string, AlertTimelinePoint[]>>(
    () => new Map(),
  );
  const [cameraHistory, setCameraHistory] = useState<Map<string, AlertTimelinePoint[]>>(
    () => new Map(),
  );
  const [historyReady, setHistoryReady] = useState(false);
  const [sendingReport, setSendingReport] = useState(false);
  const reportPollAbortRef = useRef<AbortController | null>(null);
  const [refreshingDashboard, setRefreshingDashboard] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [selectedDashAlert, setSelectedDashAlert] = useState<DashboardAlert | null>(null);
  const desktopAlertsInsetClass = isRtl
    ? sidebarCollapsed
      ? 'xl:pl-24'
      : 'xl:pl-[352px]'
    : sidebarCollapsed
      ? 'xl:pr-24'
      : 'xl:pr-[352px]';
  const zoneBucketMinutes = Math.max(1, Math.round(timelineConfig.bucketMs.zone / 60_000));
  const zoneTimelineLabel =
    zoneBucketMinutes === 1
      ? t('floorDetails.timelinePerMinute')
      : t('floorDetails.timelinePerMinutes', { count: zoneBucketMinutes });

  const handleRefreshDashboard = useCallback(() => {
    if (refreshingDashboard) {
      return;
    }
    setRefreshingDashboard(true);
    void Promise.allSettled([
      Promise.resolve(refetchAgents()),
      Promise.resolve(refetchInventory()),
      Promise.resolve(refetchAlerts()),
      Promise.resolve(refetchAlertStats()),
      Promise.resolve(refetchSnapshot()),
      Promise.resolve(refetchHistory()),
    ]).finally(() => {
      setRefreshingDashboard(false);
    });
  }, [
    refetchAgents,
    refetchAlertStats,
    refetchAlerts,
    refetchHistory,
    refetchInventory,
    refetchSnapshot,
    refreshingDashboard,
  ]);

  useEffect(() => {
    if (alertStatsError) {
      return;
    }
    const refetchIfVisible = () => {
      if (document.visibilityState === 'visible') {
        refetchAlertStats();
      }
    };
    const timer = window.setInterval(() => {
      refetchIfVisible();
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [alertStatsError, refetchAlertStats]);

  useEffect(() => {
    if (!snapshot) return;
    const ts = snapshot.ts && snapshot.ts > 0 ? snapshot.ts : Date.now();
    setMall((prev) => ({
      ...prev,
      name: resolveDashboardWorkspaceTitle(snapshot),
      capacity: snapshot.mallCapacity,
      occupancy: snapshot.peopleCount,
      camerasLive: snapshot.camerasOnline,
      camerasTotal: snapshot.camerasTotal,
    }));
    setOccupancySeries((prev) =>
      appendTimelinePoint(
        prev,
        ts,
        snapshot.peopleCount,
        timelineConfig.mallWindowMs,
        { hour: '2-digit', minute: '2-digit' },
        timelineConfig.bucketMs.mall,
      ),
    );
    const floorEntries =
      snapshot.floors?.map((floor) => ({
        key: floor.floorId,
        value: floor.peopleCount,
      })) ?? [];
    setFloorHistory((prev) =>
      updateHistoryMap(
        prev,
        floorEntries,
        ts,
        timelineConfig.floorWindowMs,
        { hour: '2-digit', minute: '2-digit' },
        timelineConfig.bucketMs.floor,
      ),
    );
    const zoneEntries =
      snapshot.floors?.flatMap(
        (floor) =>
          floor.zones?.map((zone) => ({
            key: zone.zoneId,
            value: zone.peopleCount,
          })) ?? [],
      ) ?? [];
    setZoneHistory((prev) =>
      updateHistoryMap(
        prev,
        zoneEntries,
        ts,
        timelineConfig.zoneWindowMs,
        { hour: '2-digit', minute: '2-digit' },
        timelineConfig.bucketMs.zone,
      ),
    );
    const cameraEntries =
      snapshot.floors?.flatMap(
        (floor) =>
          floor.zones?.flatMap(
            (zone) =>
              zone.cameras?.map((camera) => ({
                key: camera.cameraId,
                value: camera.peopleCount,
              })) ?? [],
          ) ?? [],
      ) ?? [];
    setCameraHistory((prev) =>
      updateHistoryMap(
        prev,
        cameraEntries,
        ts,
        timelineConfig.cameraWindowMs,
        { hour: '2-digit', minute: '2-digit' },
        timelineConfig.bucketMs.camera,
      ),
    );
  }, [snapshot]);

  useEffect(() => {
    if (!history) {
      return;
    }

    const hasHistoryPayload =
      (history.mall?.length ?? 0) > 0 ||
      Object.keys(history.floors ?? {}).length > 0 ||
      Object.keys(history.zones ?? {}).length > 0 ||
      Object.keys(history.cameras ?? {}).length > 0;

    if (hasHistoryPayload) {
      setOccupancySeries((prev) => mergeSeriesByTs(toTimelinePoints(history.mall), prev));
      setFloorHistory((prev) => mergeHistoryMaps(prev, recordToHistoryMap(history.floors)));
      setZoneHistory((prev) => mergeHistoryMaps(prev, recordToHistoryMap(history.zones)));
      setCameraHistory((prev) => mergeHistoryMaps(prev, recordToHistoryMap(history.cameras)));
      setHistoryReady(true);
      return;
    }

    if (!historyLoading) {
      setHistoryReady(true);
    }
  }, [history, historyLoading]);

  const siteOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; registered: boolean }>();
    sites.forEach((site) => {
      if (site.id) {
        map.set(site.id, { id: site.id, name: site.name, registered: true });
      }
    });
    inventoryCameras.forEach((camera) => {
      const siteId = camera.site?.trim();
      if (!siteId) return;
      if (!map.has(siteId)) {
        map.set(siteId, { id: siteId, name: siteId, registered: false });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [sites, inventoryCameras]);

  useEffect(() => {
    setSiteOptions(siteOptions);
  }, [siteOptions, setSiteOptions]);

  useEffect(() => {
    if (siteFilterId === 'all') return;
    if (!siteOptions.some((option) => option.id === siteFilterId)) {
      setSiteId('all');
    }
  }, [siteFilterId, siteOptions, setSiteId]);

  const filteredAgents = useMemo(
    () =>
      siteFilterId === 'all'
        ? agents
        : agents.filter((agent) => normalizeId(agent.siteId) === normalizeId(siteFilterId)),
    [agents, siteFilterId],
  );

  const filteredCameras = useMemo(
    () =>
      siteFilterId === 'all'
        ? inventoryCameras
        : inventoryCameras.filter(
            (camera) => normalizeId(camera.site) === normalizeId(siteFilterId),
          ),
    [inventoryCameras, siteFilterId],
  );

  useEffect(() => {
    setSelectedFloorId(null);
    setActiveZoneId(null);
  }, [siteFilterId]);

  const inventoryById = useMemo(() => {
    const map = new Map<string, InventoryCamera>();
    filteredCameras.forEach((camera) => {
      const register = (key?: string | null) => {
        if (!key) {
          return;
        }
        map.set(key, camera);
        const normalized = normalizeId(key);
        if (normalized && normalized !== key) {
          map.set(normalized, camera);
        }
      };
      register(camera.id);
      register(camera.cameraId);
    });
    return map;
  }, [filteredCameras]);

  const floors = useMemo(
    () =>
      buildFloors(
        filteredAgents,
        filteredCameras,
        zoneRegistry,
        snapshot,
        inventoryById,
        floorHistory,
        zoneHistory,
        cameraHistory,
      ),
    [
      filteredAgents,
      filteredCameras,
      zoneRegistry,
      snapshot,
      inventoryById,
      floorHistory,
      zoneHistory,
      cameraHistory,
    ],
  );

  const alerts = useMemo<DashboardAlert[]>(() => {
    const items: DashboardAlert[] = [];
    rawAlerts.forEach((alert) => {
      const camera = inventoryById.get(alert.cameraId);
      if (!camera) {
        return;
      }
      if (siteFilterId !== 'all' && normalizeId(camera.site) !== normalizeId(siteFilterId ?? '')) {
        return;
      }
      const severity =
        alert.severity === 'critical' || alert.severity === 'high'
          ? 'critical'
          : alert.severity === 'medium'
            ? 'attention'
            : 'low';
      items.push({
        ...alert,
        cameraName: camera.name || alert.cameraName,
        severity,
        floorId: camera.agentId ?? '',
        category: resolveAlertCategory(alert.type, taxonomyByKey, alert.category),
        snapshotUrl: selectAlertEvidenceMedia({
          alertId: alert.id,
          snapshotUrl: alert.snapshotUrl,
          snapshotBucket: alert.snapshotBucket,
          snapshotObjectKey: alert.snapshotObjectKey,
        }).imageUrl,
        snapshotBucket: alert.snapshotBucket,
        snapshotObjectKey: alert.snapshotObjectKey,
        alertRecordingUrl: selectAlertEvidenceMedia({
          alertId: alert.id,
          alertRecordingUrl: alert.alertRecordingUrl,
          alertRecordingBucket: alert.alertRecordingBucket,
          alertRecordingObjectKey: alert.alertRecordingObjectKey,
        }).videoUrl,
        alertRecordingBucket: alert.alertRecordingBucket,
        alertRecordingObjectKey: alert.alertRecordingObjectKey,
        watchlistPersonId: alert.watchlistPersonId,
      });
    });
    return items;
  }, [inventoryById, rawAlerts, siteFilterId, taxonomyByKey]);
  const sideAlertsCount = getDashboardSideAlertsCount(alerts);

  const selectedFloor = useMemo(
    () =>
      floors.find((floor) => normalizeId(floor.floorId) === normalizeId(selectedFloorId ?? '')) ??
      null,
    [floors, selectedFloorId],
  );

  const activeZone = useMemo(() => {
    if (!selectedFloor || !activeZoneId) return null;
    return selectedFloor.zones.find((zone) => zone.id === activeZoneId) ?? null;
  }, [selectedFloor, activeZoneId]);

  const playerCamera = useMemo(() => {
    if (!playerCamId) return null;
    return inventoryById.get(playerCamId) ?? null;
  }, [inventoryById, playerCamId]);

  const activeCameraEntry = useMemo(() => {
    if (!playerCamId || !selectedFloor) return null;
    return selectedFloor.cameras.find((camera) => camera.id === playerCamId) ?? null;
  }, [playerCamId, selectedFloor]);

  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      runSmokeTests();
    }
  }, []);

  useEffect(() => {
    if (!floors.length) {
      setSelectedFloorId(null);
      setActiveZoneId(null);
      return;
    }
    if (
      !selectedFloorId ||
      !floors.some((floor) => normalizeId(floor.floorId) === normalizeId(selectedFloorId))
    ) {
      const first = floors[0];
      setSelectedFloorId(first.floorId);
      setActiveZoneId(first.zones[0]?.id ?? null);
    } else if (selectedFloor) {
      if (!selectedFloor.zones.some((zone) => zone.id === activeZoneId)) {
        setActiveZoneId(selectedFloor.zones[0]?.id ?? null);
      }
    }
  }, [floors, selectedFloor, selectedFloorId, activeZoneId]);

  const occupancy = pct(mall.occupancy, mall.capacity);
  const offlineCameras = (mall.camerasTotal || 0) - (mall.camerasLive || 0);
  const criticalAlertsToday = alertStats.total ?? 0;
  const floorCriticalMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of alertStats.byFloor ?? []) {
      map.set(normalizeId(row.floorId), row.count ?? 0);
    }
    return map;
  }, [alertStats.byFloor]);

  const globalStatus: SeverityTone = useMemo(() => {
    const occTone = toneByPct(occupancy);
    // Offline status is now handled separately, so we don't factor it into the main status
    // unless we want "Critical" to reflect offline. User requested separate.
    // However, usually offline IS critical. But let's follow the "separate" request for the badge,
    // but maybe keep the color if it's bad?
    // Let's stick to: Main status = Alerts + Occupancy. Offline = Separate Badge.

    // Filter critical alerts to last 24h
    const hasActiveCritical = criticalAlertsToday > 0;

    const alertTone = hasActiveCritical
      ? 'critical'
      : alerts.some((alert) => alert.severity === 'attention')
        ? 'attention'
        : 'safe';

    const rank: Record<SeverityTone, number> = { safe: 0, attention: 1, critical: 2, offline: 0 }; // Offline ignored here
    return ([occTone, alertTone] as SeverityTone[]).sort((a, b) => rank[b] - rank[a])[0];
  }, [alerts, criticalAlertsToday, occupancy]);

  const statusReason = useMemo(() => {
    const reasons: string[] = [];

    const criticalAlerts = criticalAlertsToday;
    const attentionAlerts = alerts.filter((a) => a.severity === 'attention').length;

    if (criticalAlerts > 0) reasons.push(t('header.criticalAlerts', { count: criticalAlerts }));
    if (attentionAlerts > 0) reasons.push(t('header.attentionAlerts', { count: attentionAlerts }));
    // Offline count moved to separate badge, but we can still mention it if we want, or remove it.
    // User said "separate one like status to show. instead of both being in one".
    // So I will remove it from here to avoid duplication.

    if (occupancy >= 90) reasons.push(t('header.highOccupancy'));
    else if (occupancy >= 70) reasons.push(t('header.elevatedOccupancy'));
    return reasons.join(' | ') || t('header.systemHealthy');
  }, [alerts, criticalAlertsToday, occupancy, t]);
  const coreDashboardErrors = useMemo(
    () => [agentsError, inventoryError, alertsError, snapshotError, historyError],
    [agentsError, inventoryError, alertsError, snapshotError, historyError],
  );
  const dashboardAccessDenied = useMemo(
    () => coreDashboardErrors.some((error) => isForbiddenErrorMessage(error)),
    [coreDashboardErrors],
  );
  const dashboardHeaderError = useMemo(
    () =>
      coreDashboardErrors.find((error) => Boolean(error) && !isForbiddenErrorMessage(error)) ??
      undefined,
    [coreDashboardErrors],
  );

  const openCamera = (
    cameraId: string,
    opts?: { selectFloor?: boolean; focusTimeline?: boolean },
  ) => {
    const camera = inventoryById.get(cameraId);
    if (!camera) return;
    if (opts?.selectFloor ?? true) {
      setSelectedFloorId(camera.agentId ?? null);
      const layout = getLayoutForAgent(camera.agentId ?? '');
      const normalizedZone = normalizeId(camera.zoneId);
      const layoutZone = layout.zones.find((zone) => zone.id === normalizedZone) ?? layout.zones[0];
      setActiveZoneId(layoutZone?.id ?? null);
    }
    setPlayerCamId(camera.id);
    if (opts?.focusTimeline ?? true) {
      setShowTimeline(true);
    }
  };

  useEffect(
    () => () => {
      reportPollAbortRef.current?.abort();
    },
    [],
  );

  const pollReportDeliveryStatus = useCallback(
    async (reportId: string, controller: AbortController) => {
      await pollDashboardReportDelivery(reportId, {
        fetcher: fetch,
        signal: controller.signal,
        onRetrying: () => {
          toast({
            title: t('header.reportRetryingTitle'),
            description: t('header.reportRetryingDescription'),
          });
        },
        onTestMode: () => {
          toast({
            title: t('header.reportTestModeTitle'),
            description: t('header.reportTestModeDescription'),
          });
        },
        onSubmitted: () => {
          toast({
            title: t('header.reportSubmittedTitle'),
            description: t('header.reportSubmittedDescription'),
          });
        },
        onDelivered: () => {
          toast({
            title: t('header.reportDeliveredTitle'),
            description: t('header.reportDeliveredDescription'),
          });
        },
        onFailed: () => {
          toast({
            title: t('header.reportDeliveryFailedTitle'),
            description: t('header.reportDeliveryFailedDescription'),
            variant: 'destructive',
          });
        },
      });
    },
    [t],
  );
  const handleSendReport = async () => {
    if (sendingReport) return;
    setSendingReport(true);
    try {
      const reportId = await requestDashboardReport({
        fetcher: fetch,
        payload: buildDashboardReportRunPayload(),
        missingReportIdMessage: t('header.reportMissingIdDescription'),
        onQueued: () => {
          toast({
            title: t('header.reportSentTitle'),
            description: t('header.reportSentDescription'),
          });
        },
      });
      reportPollAbortRef.current?.abort();
      const controller = new AbortController();
      reportPollAbortRef.current = controller;
      void pollReportDeliveryStatus(reportId, controller).catch((error) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) {
          console.warn('Report delivery status polling stopped before a terminal state.');
        }
      });
    } catch (error) {
      if (isForbiddenStatusError(error)) {
        toast({
          title: t('header.reportAccessDeniedTitle'),
          description: t('header.reportAccessDeniedDescription'),
          variant: 'destructive',
        });
        return;
      }
      toast({
        title: t('header.reportFailedTitle'),
        description: error instanceof Error ? error.message : t('header.reportFailedDescription'),
        variant: 'destructive',
      });
    } finally {
      setSendingReport(false);
    }
  };

  if (dashboardAccessDenied) {
    return (
      <AccessDeniedState
        title={t('accessDenied.title')}
        message={t('accessDenied.message')}
        actionLabel={t('accessDenied.action')}
        actionHref="/"
      />
    );
  }

  return (
    <div className="text-foreground relative">
      <Header
        mall={mall}
        globalStatus={globalStatus}
        statusReason={statusReason}
        onRefresh={handleRefreshDashboard}
        loading={refreshingDashboard}
        sendingReport={sendingReport}
        onSendReport={handleSendReport}
        error={dashboardHeaderError}
        contentInsetClass={desktopAlertsInsetClass}
        showManageInventory={hasAccess(access, INVENTORY_NAV_ACCESS)}
        showSendReport={hasAccess(access, REPORT_EXECUTE_ACCESS)}
        offlineCount={offlineCameras}
      />

      <main
        className={cn(
          'mx-auto max-w-[1600px] px-4 pb-40 transition-[padding] duration-300',
          desktopAlertsInsetClass,
        )}
      >
        <section className="mt-4">
          <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-[1fr_360px]">
            <div className="flex h-full w-full min-w-0 flex-col">
              <KpiOccupancy
                current={mall.occupancy}
                capacity={mall.capacity}
                series={occupancySeries}
                ready={historyReady}
              />
            </div>
            <div className="flex flex-col gap-4">
              <CameraStatusCard live={mall.camerasLive} total={mall.camerasTotal} />
              <SystemAlertsCard
                criticalCount={criticalAlertsToday}
                href={`/alerts?severity=${severityFilter.join(',')}&from=${startOfDay}&to=${nowMinute}`}
              />
            </div>
          </div>
        </section>

        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-muted-foreground text-sm font-semibold uppercase tracking-wide">
              {t('floorOverview.title')}
            </h2>
            <div className="text-muted-foreground text-xs">
              {agentsLoading
                ? t('floorOverview.loading')
                : t('floorOverview.registered', { count: floors.length })}
            </div>
          </div>
          <FloorCarousel
            floors={floors}
            selected={selectedFloorId}
            floorAlertCounts={floorCriticalMap}
            onSelect={(floorId) => {
              setSelectedFloorId(floorId);
              const layout = getLayoutForAgent(floorId);
              setActiveZoneId(layout.zones[0]?.id ?? null);
              setPlayerCamId(null);
            }}
          />
        </section>

        {selectedFloor && (
          <section className="border-border/70 bg-card dark:bg-card/60 mt-4 rounded-2xl border p-4">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Button
                size="icon"
                variant="ghost"
                className="border-border/60 text-foreground hover:bg-muted rounded-md border"
                onClick={() => setSelectedFloorId(null)}
              >
                {isRtl ? <ArrowRight className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" />}
              </Button>
              <h3 className="text-foreground font-semibold">{selectedFloor.name}</h3>
              <span className={cn('bg-muted rounded px-2 py-0.5 text-xs', isRtl ? 'mr-2' : 'ml-2')}>
                {t('floorDetails.crowdLastMinute', { value: selectedFloor.crowdPct })}
              </span>
              <div className={cn('w-full sm:w-auto', isRtl ? 'sm:mr-auto' : 'sm:ml-auto')}>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground w-full text-xs sm:w-auto"
                  onClick={() => setFloorDetailsOpen((prev) => !prev)}
                >
                  {floorDetailsOpen
                    ? t('floorDetails.hideFloorDetails')
                    : t('floorDetails.showFloorDetails')}
                </Button>
              </div>
            </div>
            {floorDetailsOpen && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <div className={cn('relative z-10 lg:col-span-2', isRtl ? 'lg:pl-3' : 'lg:pr-3')}>
                  <div className="mb-3">
                    <ZoneTabs
                      floor={selectedFloor}
                      activeZoneId={activeZoneId}
                      setActiveZoneId={(zoneId) => {
                        setActiveZoneId(zoneId);
                        setPlayerCamId(null);
                      }}
                    />
                  </div>
                  <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-muted-foreground text-sm">
                      {activeZone?.name ?? t('floorDetails.zones')} -{' '}
                      {showTimeline ? zoneTimelineLabel : t('floorDetails.cameraLeaderboard')}
                    </div>
                    <div className="flex w-full items-center gap-2 sm:w-auto">
                      <Button
                        size="sm"
                        variant={showTimeline ? 'outline' : 'default'}
                        className="flex-1 sm:flex-none"
                        onClick={() => setShowTimeline(false)}
                      >
                        {t('floorDetails.list')}
                      </Button>
                      <Button
                        size="sm"
                        variant={showTimeline ? 'default' : 'outline'}
                        className="flex-1 sm:flex-none"
                        onClick={() => setShowTimeline(true)}
                      >
                        {t('floorDetails.timeline')}
                      </Button>
                    </div>
                  </div>
                  {!showTimeline ? (
                    <CameraLeaderboard
                      zone={activeZone}
                      onSelectCamera={(cameraId) =>
                        openCamera(cameraId, { selectFloor: false, focusTimeline: false })
                      }
                      selectedCameraId={playerCamId}
                    />
                  ) : (
                    <div className="h-64">
                      <ZoneTimeline zone={activeZone} />
                    </div>
                  )}
                  {playerCamId && activeCameraEntry && activeCameraEntry.series.length > 0 && (
                    <CameraTimeline
                      cameraId={playerCamId}
                      cameraName={inventoryById.get(playerCamId)?.name ?? playerCamId}
                      series={activeCameraEntry.series}
                    />
                  )}
                  <div className="text-muted-foreground mt-2 text-xs">
                    {t('floorDetails.snapshot')}{' '}
                    {formatDashboardTime(new Date(), locale, {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
                <div className={cn('relative z-0 xl:col-span-3', isRtl ? 'xl:pr-3' : 'xl:pl-3')}>
                  <div className="text-muted-foreground mb-2 flex items-center justify-between text-sm">
                    <span>{t('floorDetails.interactiveFloorPlan')}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-muted-foreground gap-2 text-xs"
                      onClick={() => {
                        setShowTimeline(false);
                        setPlayerCamId(null);
                      }}
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t('floorDetails.resetView')}
                    </Button>
                  </div>
                  <FloorMap
                    floor={selectedFloor}
                    activeCameraId={playerCamId}
                    activeZoneId={activeZoneId}
                    onCameraClick={(cameraId) => openCamera(cameraId, { selectFloor: false })}
                  />
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      <SideAlertsPanel
        alerts={alerts}
        taxonomyByKey={taxonomyByKey}
        totalAlertsCount={sideAlertsCount}
        onOpenLive={(cameraId) => openCamera(cameraId)}
        onAlertClick={(alert) => setSelectedDashAlert(alert)}
        registeredCount={inventoryCameras.length}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
      />

      <DashboardAlertSheet
        alert={selectedDashAlert}
        onClose={() => setSelectedDashAlert(null)}
        onOpenLive={(cameraId) => {
          setSelectedDashAlert(null);
          openCamera(cameraId);
        }}
      />

      {playerCamera && (
        <FloatingPlayer camera={playerCamera} onClose={() => setPlayerCamId(null)} />
      )}
    </div>
  );
}

function SideAlertsPanel({
  alerts,
  taxonomyByKey,
  totalAlertsCount,
  onOpenLive,
  onAlertClick,
  registeredCount,
  collapsed,
  onToggleCollapse,
}: {
  alerts: DashboardAlert[];
  taxonomyByKey: ReadonlyMap<string, AlertTaxonomyEntry>;
  totalAlertsCount: number;
  onOpenLive(cameraId: string): void;
  onAlertClick(alert: DashboardAlert): void;
  registeredCount: number;
  collapsed: boolean;
  onToggleCollapse(): void;
}) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(locale);
  const [isSectionCollapsed, setIsSectionCollapsed] = useState(false);
  const normalizedAlerts = useMemo(
    () =>
      alerts.map((alert) => ({
        ...alert,
        category: resolveAlertCategory(alert.type, taxonomyByKey, alert.category),
      })),
    [alerts, taxonomyByKey],
  );
  const categoryCounts = useMemo(() => countAlertCategories(normalizedAlerts), [normalizedAlerts]);
  const [activeCategory, setActiveCategory] = useState<AlertCategory>(
    categoryCounts.suspicious > 0 ? 'suspicious' : 'operational',
  );
  const userSelectedCategoryRef = useRef(false);
  useEffect(() => {
    if (userSelectedCategoryRef.current) {
      return;
    }
    if (categoryCounts.suspicious > 0) {
      setActiveCategory('suspicious');
      return;
    }
    setActiveCategory('operational');
  }, [categoryCounts.operational, categoryCounts.suspicious]);

  useEffect(() => {
    if (
      activeCategory === 'suspicious' &&
      categoryCounts.suspicious === 0 &&
      categoryCounts.operational > 0
    ) {
      setActiveCategory('operational');
    }
    if (
      activeCategory === 'operational' &&
      categoryCounts.operational === 0 &&
      categoryCounts.suspicious > 0
    ) {
      setActiveCategory('suspicious');
    }
  }, [activeCategory, categoryCounts.operational, categoryCounts.suspicious]);

  const filtered = normalizedAlerts.filter((alert) => alert.category === activeCategory);
  const activeLabel =
    activeCategory === 'suspicious'
      ? t('alertsPanel.suspiciousAlerts')
      : t('alertsPanel.operationalAlerts');
  const activeCategoryLabel = formatAlertCategoryLabel(activeCategory, t);
  const setCategory = (category: AlertCategory) => {
    userSelectedCategoryRef.current = true;
    setActiveCategory(category);
  };

  const toggleCollapsed = () => {
    setIsSectionCollapsed((prev) => !prev);
  };

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);

  if (collapsed) {
    return (
      <>
        {/* Desktop collapsed rail - hidden on mobile */}
        <aside
          className={cn(
            'border-border/60 bg-card/95 dark:bg-card/80 text-foreground fixed bottom-3 top-[72px] z-40 hidden w-16 flex-col items-center gap-3 rounded-2xl border px-2 py-3 shadow-xl backdrop-blur xl:flex',
            isRtl ? 'left-3' : 'right-3',
          )}
        >
          <button
            type="button"
            onClick={onToggleCollapse}
            className="border-border/60 bg-muted/60 dark:bg-card/70 text-muted-foreground hover:border-border hover:text-foreground inline-flex h-9 w-9 items-center justify-center rounded-full border transition"
            title={t('alertsPanel.expandPanel')}
            aria-label={t('alertsPanel.expandPanel')}
          >
            {isRtl ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>

          <div
            className="border-border/60 bg-muted/40 flex h-10 w-10 items-center justify-center rounded-xl border"
            title={activeCategoryLabel}
            aria-hidden
          >
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>

          <div className="flex min-h-0 flex-1 flex-col items-center gap-2">
            <div
              className="bg-primary/15 text-primary min-w-9 rounded-full px-2 py-1 text-center text-xs font-bold tabular-nums"
              title={t('alertsPanel.open', { count: totalAlertsCount })}
            >
              {totalAlertsCount}
            </div>
            <div className="mt-1 flex flex-col gap-2">
              {ALERT_CATEGORIES.map((category) => {
                const count =
                  category === 'operational'
                    ? categoryCounts.operational
                    : categoryCounts.suspicious;
                const isActive = activeCategory === category;
                return (
                  <button
                    key={category}
                    type="button"
                    onClick={() => setCategory(category)}
                    className={cn(
                      'flex w-10 flex-col items-center rounded-lg border px-1 py-1.5 text-[10px] font-semibold leading-none transition',
                      isActive
                        ? 'border-sky-500 bg-sky-500/10 text-sky-300'
                        : 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground',
                    )}
                    title={`${formatAlertCategoryLabel(category, t)}: ${count}`}
                    aria-label={`${formatAlertCategoryLabel(category, t)}: ${count}`}
                  >
                    <span>{category === 'operational' ? 'O' : 'S'}</span>
                    <span className="mt-1 tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </>
    );
  }

  return (
    <>
      {/* Mobile floating trigger button Ã¢â‚¬â€ visible only on lt-lg */}
      <button
        type="button"
        onClick={() => setMobileSheetOpen(true)}
        className={cn(
          'border-border/60 bg-card/95 dark:bg-card/80 text-foreground fixed bottom-4 z-50 flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold shadow-xl backdrop-blur transition xl:hidden',
          isRtl ? 'left-4' : 'right-4',
        )}
      >
        <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
        {t('alertsPanel.alerts')}
        {totalAlertsCount > 0 && (
          <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {totalAlertsCount}
          </span>
        )}
      </button>

      {/* Mobile bottom sheet */}
      <Sheet open={mobileSheetOpen} onOpenChange={setMobileSheetOpen}>
        <SheetContent side="bottom" className="h-[85dvh] overflow-y-auto rounded-t-2xl p-0">
          <SheetHeader className="border-border/60 border-b px-4 py-3">
            <SheetTitle className="flex items-center gap-2 text-sm">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              {activeCategoryLabel}
              {totalAlertsCount > 0 && (
                <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                  {totalAlertsCount}
                </span>
              )}
            </SheetTitle>
            <div className="bg-muted/40 border-border/60 mt-3 flex items-center gap-1 rounded-lg border p-1">
              {ALERT_CATEGORIES.map((category) => (
                <Button
                  key={category}
                  type="button"
                  size="sm"
                  variant={activeCategory === category ? 'default' : 'ghost'}
                  className="h-8 px-3 text-xs"
                  onClick={() => setCategory(category)}
                >
                  {formatAlertCategoryLabel(category, t)}
                </Button>
              ))}
            </div>
          </SheetHeader>
          <div className="space-y-2 p-3">
            {filtered.slice(0, 24).map((alert) => (
              <button
                type="button"
                key={alert.id}
                onClick={() => {
                  setMobileSheetOpen(false);
                  onAlertClick(alert);
                }}
                className="border-border/70 bg-card hover:border-border group w-full rounded-xl border px-3 py-2 text-left transition"
              >
                <div className="text-foreground text-sm font-medium">
                  {formatAlertTypeLabel(alert.type, t)}
                </div>
                <div className="text-muted-foreground text-xs">{alert.cameraName}</div>
                <div className="text-muted-foreground mt-1 text-[11px]">
                  {formatDashboardDateTime(alert.ts, locale)}
                </div>
              </button>
            ))}
            {filtered.length === 0 && (
              <p className="text-muted-foreground py-8 text-center text-sm">
                {t('alertsPanel.noAlerts')}
              </p>
            )}
          </div>
        </SheetContent>
      </Sheet>

      {/* Desktop fixed panel Ã¢â‚¬â€ hidden on mobile */}
      <aside
        className={cn(
          'border-border/60 bg-card/95 dark:bg-card/90 fixed bottom-3 top-[72px] z-40 hidden w-[300px] flex-col rounded-2xl border shadow-xl backdrop-blur xl:flex',
          isRtl ? 'left-3' : 'right-3',
        )}
      >
        <div className="flex items-center gap-2 px-3 pt-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="border-border/60 text-muted-foreground hover:border-border hover:text-foreground rounded-md border p-1 transition"
            title={t('alertsPanel.collapsePanel')}
          >
            {isRtl ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          </button>
          <div className="flex flex-1 items-center gap-2">
            {ALERT_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setCategory(category)}
                className={cn(
                  'rounded-full border px-3 py-1.5 text-sm transition',
                  activeCategory === category
                    ? 'border-sky-500 bg-sky-500/10 text-sky-300'
                    : 'border-border/60 text-muted-foreground hover:border-border hover:text-foreground',
                )}
              >
                {formatAlertCategoryLabel(category, t)}
                <span className="ml-2 text-xs opacity-80">
                  {category === 'operational'
                    ? categoryCounts.operational
                    : categoryCounts.suspicious}
                </span>
              </button>
            ))}
          </div>
          <div className={cn('flex items-center gap-2', isRtl ? 'mr-auto' : 'ml-auto')}>
            <div className="text-muted-foreground text-xs">
              {t('floorCard.alerts', { count: totalAlertsCount })}
            </div>
            <button
              type="button"
              onClick={toggleCollapsed}
              className="border-border/60 text-muted-foreground hover:border-border hover:text-foreground rounded-md border p-1 transition"
            >
              {isSectionCollapsed ? (
                <Maximize2 className="h-4 w-4" />
              ) : (
                <Minimize2 className="h-4 w-4" />
              )}
              <span className="sr-only">
                {isSectionCollapsed
                  ? t('alertsPanel.expandSection', { label: activeLabel })
                  : t('alertsPanel.minimize', { label: activeLabel })}
              </span>
            </button>
          </div>
        </div>

        {isSectionCollapsed ? (
          <div className="border-border/60 bg-card/90 dark:bg-card/70 text-muted-foreground mx-3 mt-4 flex-1 rounded-xl border border-dashed px-3 py-4 text-center text-xs">
            {t('alertsPanel.minimizedMessage', { label: activeLabel, count: totalAlertsCount })}
            <div className="mt-3">
              <Button size="sm" variant="ghost" onClick={toggleCollapsed}>
                {t('alertsPanel.expand')}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-3 flex-1 overflow-hidden">
              <div
                className={cn(
                  'h-full space-y-2 overflow-y-auto px-3 pb-4',
                  isRtl ? 'pl-2' : 'pr-2',
                )}
              >
                {filtered.slice(0, 24).map((alert) => (
                  <button
                    type="button"
                    key={alert.id}
                    onClick={() => onAlertClick(alert)}
                    className="border-border/70 bg-card/95 dark:bg-card/80 hover:border-border hover:bg-card dark:bg-card/80 group w-full rounded-xl border px-3 py-2 text-left transition"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                          sevBadge(alert.severity),
                        )}
                      >
                        {t(
                          `common.severity${alert.severity[0].toUpperCase()}${alert.severity.slice(1)}` as never,
                        )}
                      </span>
                      <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[10px] uppercase">
                        {formatAlertCategoryLabel(alert.category, t)}
                      </span>
                      <span className="text-muted-foreground text-xs">{alert.cameraName}</span>
                      <span
                        className={cn(
                          'text-muted-foreground text-[10px]',
                          isRtl ? 'mr-auto' : 'ml-auto',
                        )}
                      >
                        {formatDashboardTime(alert.ts, locale)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-start gap-3">
                      <AlertSnapshotImage
                        src={alert.snapshotUrl}
                        fallbackVideoSrc={alert.alertRecordingUrl}
                        alt={t('alertsPanel.alerts')}
                        className="h-16 w-24 rounded-md object-cover"
                        fallbackClassName="h-16 w-24 rounded-md text-[11px]"
                        fallbackLabel={t('alertsPanel.noImage')}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-foreground text-sm font-medium" title={alert.type}>
                          {formatAlertTypeLabel(alert.type, t)}
                        </div>
                        <div
                          className="text-muted-foreground truncate text-xs"
                          title={alert.payloadShort || undefined}
                        >
                          {formatAlertPayloadShort(alert.payloadShort, t)}
                        </div>
                        {alert.watchlistPersonId && (
                          <div className="text-[11px] text-red-700 dark:text-red-300">
                            {t('alertsPanel.watchlistMatch')}: {alert.watchlistPersonId}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-muted-foreground mt-2 flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-1">
                        <span className="bg-muted text-muted-foreground inline-flex h-6 w-6 items-center justify-center rounded text-xs">
                          <CamIcon className="h-3.5 w-3.5" />
                        </span>
                        {alert.floorId || t('alertsPanel.unknownFloor')}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenLive(alert.cameraId);
                        }}
                        className="border-border/60 bg-muted/60 text-muted-foreground hover:bg-muted rounded-md border p-1 transition"
                        title={t('alertsPanel.openLiveFeed')}
                      >
                        <MonitorSmartphone className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </button>
                ))}
                {!filtered.length && (
                  <div className="text-muted-foreground py-6 text-center text-xs">
                    {t('alertsPanel.allResolvedForCategory', {
                      label: activeLabel,
                      count: registeredCount,
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </aside>
    </>
  );
}

function DashboardAlertSheet({
  alert,
  onClose,
  onOpenLive,
}: {
  alert: DashboardAlert | null;
  onClose(): void;
  onOpenLive(cameraId: string): void;
}) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const [mediaDialog, setMediaDialog] = useState<'snapshot' | 'clip' | null>(null);
  const isRtl = isRtlLocale(locale);
  const sevVariant =
    alert?.severity === 'critical'
      ? 'destructive'
      : alert?.severity === 'attention'
        ? 'default'
        : 'secondary';
  const evidenceMedia = alert
    ? selectAlertEvidenceMedia({
        alertId: alert.id,
        snapshotUrl: alert.snapshotUrl,
        snapshotBucket: alert.snapshotBucket,
        snapshotObjectKey: alert.snapshotObjectKey,
        alertRecordingUrl: alert.alertRecordingUrl,
        alertRecordingBucket: alert.alertRecordingBucket,
        alertRecordingObjectKey: alert.alertRecordingObjectKey,
      })
    : {};

  useEffect(() => {
    setMediaDialog(null);
  }, [alert?.id]);

  return (
    <>
      <Sheet open={!!alert} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side={isRtl ? 'left' : 'right'}
          className="w-full max-w-md space-y-4 overflow-y-auto"
        >
          {alert && (
            <>
              <SheetHeader>
                <SheetTitle className="flex flex-wrap items-center gap-2 text-base font-semibold">
                  <Badge variant={sevVariant} className="uppercase">
                    {t(
                      `common.severity${alert.severity[0].toUpperCase()}${alert.severity.slice(1)}` as never,
                    )}
                  </Badge>
                  <Badge variant="secondary" className="uppercase">
                    {formatAlertCategoryLabel(alert.category, t)}
                  </Badge>
                  <span>{formatAlertTypeLabel(alert.type, t)}</span>
                </SheetTitle>
                <SheetDescription className="text-muted-foreground text-sm">
                  {formatDashboardDateTime(alert.ts, locale)} {' | '} {alert.cameraName}
                </SheetDescription>
                {alert.floorId && (
                  <p className="text-muted-foreground text-xs">
                    {t('alertSheet.floor')}: {alert.floorId}
                  </p>
                )}
                {alert.payloadShort && (
                  <p
                    className={cn(
                      'text-foreground border-primary/50 mt-2 text-sm font-medium',
                      isRtl ? 'border-r-2 pr-3' : 'border-l-2 pl-3',
                    )}
                  >
                    {formatAlertPayloadShort(alert.payloadShort, t)}
                  </p>
                )}
                {alert.watchlistPersonId && (
                  <p className="text-xs text-red-400">
                    {t('alertsPanel.watchlistMatch')}:{' '}
                    <span className="font-semibold">{alert.watchlistPersonId}</span>
                  </p>
                )}
              </SheetHeader>
              {(evidenceMedia.imageUrl || evidenceMedia.videoUrl) && (
                <button
                  type="button"
                  onClick={() =>
                    evidenceMedia.imageUrl ? setMediaDialog('snapshot') : setMediaDialog('clip')
                  }
                  className="focus-visible:ring-ring block w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2"
                  aria-label={t('alertSheet.openSnapshotPreview')}
                >
                  <AlertSnapshotImage
                    src={evidenceMedia.imageUrl}
                    fallbackVideoSrc={evidenceMedia.videoUrl}
                    alt={t('alertsPanel.alerts')}
                    className="border-border/60 h-auto w-full rounded-lg border object-cover"
                    videoClassName="border-border/60 aspect-video w-full rounded-lg border bg-black"
                    fallbackClassName="border-border/60 h-40 w-full rounded-lg border"
                    fallbackLabel={t('alertsPanel.noImage')}
                    videoControls={false}
                  />
                </button>
              )}
              {evidenceMedia.videoUrl && (
                <button
                  type="button"
                  onClick={() => setMediaDialog('clip')}
                  className="text-primary text-left text-sm underline"
                >
                  {t('alertSheet.viewRecordingClip')}
                </button>
              )}
              <SheetFooter className="flex-col gap-2 sm:flex-row">
                <Button
                  variant="default"
                  className="w-full gap-2"
                  onClick={() => {
                    onClose();
                    onOpenLive(alert.cameraId);
                  }}
                >
                  <MonitorSmartphone className="h-4 w-4" />
                  {t('alertSheet.openLiveFeed')}
                </Button>
                <Button variant="secondary" onClick={onClose} className="w-full">
                  {t('alertSheet.close')}
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
      <Dialog open={mediaDialog !== null} onOpenChange={(open) => !open && setMediaDialog(null)}>
        <DialogContent className="w-[calc(100vw-2rem)] max-w-5xl p-4">
          <DialogHeader>
            <DialogTitle>
              {mediaDialog === 'clip'
                ? t('alertSheet.recordingClipTitle')
                : t('alertSheet.snapshotTitle')}
            </DialogTitle>
            <DialogDescription>
              {alert
                ? `${formatDashboardDateTime(alert.ts, locale)} - ${alert.cameraName}`
                : t('alertSheet.mediaUnavailable')}
            </DialogDescription>
          </DialogHeader>
          <div className="bg-muted/30 overflow-hidden rounded-lg border">
            {mediaDialog === 'clip' && evidenceMedia.videoUrl ? (
              <video
                key={evidenceMedia.videoUrl}
                src={evidenceMedia.videoUrl}
                className="max-h-[75vh] w-full bg-black"
                controls
                autoPlay
                playsInline
              />
            ) : evidenceMedia.imageUrl ? (
              <AlertSnapshotImage
                src={evidenceMedia.imageUrl}
                alt={t('alertSheet.snapshotAlt')}
                className="max-h-[75vh] w-full object-contain"
                fallbackClassName="h-64 w-full"
                fallbackLabel={t('alertsPanel.noImage')}
                loading="eager"
              />
            ) : (
              <div className="text-muted-foreground flex h-64 items-center justify-center text-sm">
                {t('alertSheet.mediaUnavailable')}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function FloatingPlayer({ camera, onClose }: { camera: InventoryCamera; onClose(): void }) {
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(useLocale());
  const [expanded, setExpanded] = useState(false);
  const cameraId =
    (camera as InventoryCamera & { cameraId?: string }).cameraId?.trim() || camera.id;

  const statusTone =
    camera.streamStatus === 'up'
      ? 'text-emerald-400'
      : camera.streamStatus === 'down'
        ? 'text-red-400'
        : 'text-amber-400';

  return (
    <div
      className={cn(
        'border-border/70 bg-card/95 dark:bg-card/95 fixed z-50 rounded-2xl border shadow-2xl transition-all duration-300',
        expanded
          ? 'inset-4 w-auto sm:inset-6'
          : isRtl
            ? 'bottom-4 left-4 right-4 w-auto sm:bottom-6 sm:left-6 sm:right-auto sm:w-[420px]'
            : 'bottom-4 left-4 right-4 w-auto sm:bottom-6 sm:left-auto sm:right-6 sm:w-[420px]',
      )}
    >
      <div className="border-border/70 flex items-center justify-between border-b px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <CircleDot className={cn('h-3 w-3', statusTone)} />
            <h3 className="text-foreground text-sm font-semibold">{camera.name}</h3>
          </div>
          <p className="text-muted-foreground text-xs">
            {t('floatingPlayer.agent', {
              agentId: camera.agentId || t('floatingPlayer.unknownAgent'),
            })}{' '}
            - {camera.site || t('floatingPlayer.unknownSite')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="icon"
            variant="ghost"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? t('floatingPlayer.minimize') : t('floatingPlayer.expand')}
          >
            {expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </Button>
          <Button size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div
        className={cn(
          'border-border/70 relative overflow-hidden rounded-b-2xl border-t bg-black',
          expanded ? 'h-[calc(100%-60px)]' : 'aspect-video',
        )}
      >
        <SdPlaybackSurface
          camera={camera}
          cameraId={cameraId}
          agentId={camera.agentId?.trim()}
          labelOverride="SD"
          className="h-full w-full"
          fallbackSurface="dashboard_eye"
          fallbackPriority="focused"
        />
        <div
          className={cn(
            'text-foreground absolute bottom-3 flex items-center gap-2 text-xs',
            isRtl ? 'right-3' : 'left-3',
          )}
        >
          <Badge variant="secondary" className="bg-card/95 dark:bg-card/80 text-[10px] uppercase">
            SD
          </Badge>
          <span className="bg-card/95 dark:bg-card/85 rounded px-2 py-1 text-[10px]">
            {t('floatingPlayer.securePreview')}
          </span>
        </div>
      </div>
    </div>
  );
}

function runSmokeTests() {
  try {
    console.assert(toneByPct(0) === 'safe', 'Tone safe check');
    console.assert(toneByPct(69) === 'safe', 'Tone safe threshold');
    console.assert(toneByPct(70) === 'attention', 'Tone attention threshold');
    console.assert(toneByPct(90) === 'critical', 'Tone critical threshold');
    const series = seedSeries(10, 10, 2);
    console.assert(series.length === 10, 'Series seed length');
  } catch (error) {
    console.warn('Dashboard smoke tests failed', error);
  }
}

export default HubDashboardExperience;
