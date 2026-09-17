'use client';

import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
  Users,
  DoorOpen,
  Clock,
  RefreshCw,
  Scan,
  AlertTriangle,
  Zap,
  Snowflake,
  Target,
  ArrowRightLeft,
  Building2,
  Store,
  Layers,
  Map as MapIcon,
  ArrowRight,
  ArrowUpRight,
  Camera,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { performLogout } from '@/lib/logout';
import { useAgents, useCameras } from '@/hooks/use-mock-data';
import type {
  ConversionPoint,
  PanelPoint,
  PatternPoint,
  TrendPoint,
} from '@/components/analytics/analytics-trend-charts';

// recharts and the per-camera panel are the two heaviest things on this screen and neither can
// draw anything until its history has come back from the server. Deferring them lets the numbers,
// filters and leaderboards paint first, and keeps the charting library out of the server bundle.
const ChartLoading = () => <div className="bg-muted/30 h-full w-full animate-pulse rounded-lg" />;
const CHART_MODULE = () => import('@/components/analytics/analytics-trend-charts');
const GlobalFlowChart = dynamic(() => CHART_MODULE().then((m) => m.GlobalFlowChart), {
  ssr: false,
  loading: ChartLoading,
});
const CaptureRateChart = dynamic(() => CHART_MODULE().then((m) => m.CaptureRateChart), {
  ssr: false,
  loading: ChartLoading,
});
const PanelTrendChart = dynamic(() => CHART_MODULE().then((m) => m.PanelTrendChart), {
  ssr: false,
  loading: ChartLoading,
});
const PanelPatternChart = dynamic(() => CHART_MODULE().then((m) => m.PanelPatternChart), {
  ssr: false,
  loading: ChartLoading,
});
// The panel shows this same spinner while it fetches its own history, so waiting for the code and
// waiting for the numbers look identical. Without it the "Shared Camera Lens" divider sits above
// empty space and the panel jumps in underneath it.
const CameraPanelLoading = () => (
  <div className="flex items-center justify-center p-12">
    <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-500" />
  </div>
);
const CameraAnalyticsPanel = dynamic(
  () => import('@/components/analytics/camera-analytics-panel').then((m) => m.CameraAnalyticsPanel),
  { ssr: false, loading: CameraPanelLoading },
);
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { fetchWsTicket } from '@/lib/ws-ticket';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useLnprStats, useLprVisitSummary } from '@/hooks/use-lnpr';
import { ANALYTICS_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import { ALERT_CATEGORIES, alertCategoryLabelKey, type AlertCategory } from '@/lib/alert-taxonomy';
import { CalibrationCorrelationLine } from '@/components/analytics/calibration-correlation-line';
import { buildAnalyticsCameraUnitHistoryId } from '@/lib/dashboard-camera-identity';
import { useTranslations } from 'next-intl';
import type { AnalyticsCalibrationCorrelation } from '@veyviz/shared';

const WS_URL = resolveWebSocketUrl(
  process.env.NEXT_PUBLIC_OCCUPANCY_WS ?? process.env.NEXT_PUBLIC_ALERTS_WS,
  '/ws/alerts',
);

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

type AlertCategoryFilter = 'all' | AlertCategory;

const ALERT_CATEGORY_FILTERS: AlertCategoryFilter[] = ['all', ...ALERT_CATEGORIES];
const DAY_MS = 24 * 60 * 60 * 1000;

// Values that arrive from the analytics services as machine tokens (`queue_zone`, `not_reporting`)
// are read by a shop manager, so the underscores come out before the word reaches the screen.
// Presentation only: the value a filter sends back is never touched.
const humanizeToken = (value: string) => value.replace(/[_-]+/gu, ' ').trim();

function resolveAnalyticsLprRange(range: string) {
  const now = Date.now();
  if (range.toLowerCase() === 'day') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start.getTime(), to: now };
  }
  if (range.toLowerCase() === 'month') {
    return { from: now - 30 * DAY_MS, to: now };
  }
  return { from: now - 7 * DAY_MS, to: now };
}

type InfrastructureAlertGroup = {
  name: string;
  count: number;
  category?: AlertCategory | string;
};

const summarizeInfrastructureAlerts = (
  groups: InfrastructureAlertGroup[],
  category: AlertCategoryFilter,
) => {
  const counts = new globalThis.Map<string, number>();

  groups.forEach((group) => {
    if (category !== 'all' && group.category !== category) {
      return;
    }
    counts.set(group.name, (counts.get(group.name) ?? 0) + group.count);
  });

  return Array.from(counts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name));
};

class HttpStatusError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

function isForbiddenError(error: unknown): boolean {
  return error instanceof HttpStatusError && error.status === 403;
}

/* ── Types ─────────────────────────────────────────────────────────────── */
type GlobalKpis = {
  totalVisitors: number;
  trueOccupancy: number;
  densityStores: number;
  densityCommon: number;
  avgDwellMinutes: number;
  peakFlow: string;
};

type Infrastructure = {
  floors: number;
  stores: number;
  storesPerFloor: number;
  alertsByFloor: InfrastructureAlertGroup[];
  alertsByZone: InfrastructureAlertGroup[];
};

type QueueBreachesFacet = {
  id?: string;
  name?: string;
  count: number;
};

type QueueBreachItem = {
  id: string;
  ts?: number | string;
  status?: string;
  severity?: string;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
  cameraId?: string;
  cameraName?: string;
  ruleId?: string;
  ruleName?: string;
  ruleIntent?: string;
  geometryId?: string;
  calibrationVersion?: number | string;
  criteriaHash?: string;
  queueDepth?: number;
  occupancy?: number;
  subjectCount?: number;
};

type QueueBreachesData = {
  total: number;
  openTotal: number;
  from?: number;
  to?: number;
  byFloor: QueueBreachesFacet[];
  byZone: QueueBreachesFacet[];
  byCamera: QueueBreachesFacet[];
  byRule: QueueBreachesFacet[];
  items: QueueBreachItem[];
};

type QueueBreachFilterState = {
  siteId: string;
  zoneId: string;
  cameraId: string;
  ruleIntent: string;
  ruleId: string;
  geometryId: string;
  calibrationVersion: string;
};

const EMPTY_QUEUE_BREACH_FILTERS: QueueBreachFilterState = {
  siteId: '',
  zoneId: '',
  cameraId: '',
  ruleIntent: '',
  ruleId: '',
  geometryId: '',
  calibrationVersion: '',
};

const EMPTY_QUEUE_BREACHES: QueueBreachesData = {
  total: 0,
  openTotal: 0,
  byFloor: [],
  byZone: [],
  byCamera: [],
  byRule: [],
  items: [],
};

type LeaderboardItem = { name: string; val: string };
type Leaderboards = {
  topStores: LeaderboardItem[];
  crowdedZones: LeaderboardItem[];
  topPassages: LeaderboardItem[];
  topDwell: LeaderboardItem[];
};

type HotColdData = {
  hot: {
    name: string;
    traffic: string;
    peakDay: string;
    peakMonth: string;
    insight: string;
  } | null;
  cold: {
    name: string;
    traffic: string;
    peakDay: string;
    peakMonth: string;
    insight: string;
  } | null;
};

type StoreRow = {
  id: string;
  name: string;
  floor: string;
  visitorCount: number;
  occupancy: number;
  density: string;
  dwell: string;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};
type PassageRow = {
  id: string;
  name: string;
  floor: string;
  flowRate: string;
  totalFlow: number;
  peakHour: string;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};
type PerimeterRow = {
  id: string;
  name: string;
  floor: string;
  density: number;
  avgDwell: string;
  type: string;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};
type DirectoryData = { stores: StoreRow[]; passages: PassageRow[]; perimeters: PerimeterRow[] };

type WsItem = {
  id: string;
  slug: string;
  label: string;
  count: number;
  type: string;
  cameraId: string;
  agentId: string;
  zoneId?: string;
  zoneName?: string;
  ts: number;
  latestIn?: number;
  latestOut?: number;
  totalIn?: number;
  totalOut?: number;
  category?: string;
};

type SelectedEntity = {
  id?: string;
  name?: string;
  floor?: string;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
} & Record<string, unknown>;

type TrendApiRow = {
  _id?: number | string;
  avg_occupancy?: number;
  entries?: number;
};

type AnalyticsSectionVisibility = {
  globalKpis: boolean;
  infrastructure: boolean;
  trends: boolean;
  leaderboards: boolean;
  hotColdZones: boolean;
  directory: boolean;
  conversion: boolean;
  history: boolean;
};

const DEFAULT_SECTION_VISIBILITY: AnalyticsSectionVisibility = {
  globalKpis: true,
  infrastructure: true,
  trends: true,
  leaderboards: true,
  hotColdZones: true,
  directory: true,
  conversion: true,
  history: true,
};

/* ── Auth fetch helper ─────────────────────────────────────────────────── */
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
  if (response.status === 401 && typeof window !== 'undefined') {
    void performLogout({});
  }
  if (!response.ok) {
    throw new HttpStatusError(response.status, `Request failed (${response.status})`);
  }
  return (await response.json()) as T;
}

const asArray = <T,>(value: unknown): T[] => {
  if (Array.isArray(value)) {
    return value as T[];
  }
  return [];
};

const addTrimmedQueryParam = (params: URLSearchParams, key: string, value: string | undefined) => {
  const trimmed = value?.trim();
  if (trimmed) {
    params.set(key, trimmed);
  }
};

function normalizeQueueBreachesData(value: QueueBreachesData): QueueBreachesData {
  return {
    total: Number.isFinite(value.total) ? value.total : 0,
    openTotal: Number.isFinite(value.openTotal) ? value.openTotal : 0,
    from: Number.isFinite(value.from) ? value.from : undefined,
    to: Number.isFinite(value.to) ? value.to : undefined,
    byFloor: asArray<QueueBreachesFacet>(value.byFloor),
    byZone: asArray<QueueBreachesFacet>(value.byZone),
    byCamera: asArray<QueueBreachesFacet>(value.byCamera),
    byRule: asArray<QueueBreachesFacet>(value.byRule),
    items: asArray<QueueBreachItem>(value.items),
  };
}

function formatQueueTimestamp(value: number | string | undefined, fallback: string) {
  if (value === undefined || value === null) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* ── Badge ──────────────────────────────────────────────────────────────── */
function Badge({ children, variant = 'neutral' }: { children: React.ReactNode; variant?: string }) {
  const styles: Record<string, string> = {
    neutral: 'bg-muted text-muted-foreground border-border',
    success: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20',
    danger: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20',
    warning: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20',
    info: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 border-cyan-500/20',
    primary: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
  };
  return (
    <span
      className={cn(
        'rounded border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
        styles[variant] ?? styles.neutral,
      )}
    >
      {children}
    </span>
  );
}

/* ── KPI Card ───────────────────────────────────────────────────────────── */
function KpiCard({
  title,
  value,
  icon: Icon,
  subtext,
  color,
}: {
  title: string;
  value: string | number;
  icon: React.ElementType;
  subtext: React.ReactNode;
  color: 'purple' | 'emerald' | 'cyan' | 'amber';
}) {
  const iconColors: Record<string, string> = {
    purple: 'text-purple-400',
    emerald: 'text-emerald-400',
    cyan: 'text-cyan-400',
    amber: 'text-amber-400',
  };
  return (
    <div className="bg-card border-border hover:border-border/80 flex flex-col justify-between rounded-xl border p-5 shadow-sm transition-all">
      <div
        className={cn('bg-muted border-border mb-4 w-max rounded-lg border p-2', iconColors[color])}
      >
        <Icon size={20} />
      </div>
      <div>
        <h4 className="text-muted-foreground text-[10px] font-bold uppercase tracking-widest">
          {title}
        </h4>
        <div className="text-foreground my-2 text-3xl font-black tracking-tight">{value}</div>
        <div className="text-muted-foreground/70 text-xs font-medium">{subtext}</div>
      </div>
    </div>
  );
}

/* ── Main Analytics Page ────────────────────────────────────────────────── */
function DirectoryCard({
  title,
  subtitle,
  badge,
  metrics,
  onClick,
}: {
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  metrics: Array<{ label: string; value: React.ReactNode }>;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-border/60 hover:bg-muted/40 flex w-full flex-col gap-3 rounded-xl border p-4 text-left transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-foreground truncate text-sm font-bold">{title}</div>
          {subtitle ? <div className="text-muted-foreground mt-1 text-xs">{subtitle}</div> : null}
        </div>
        <ArrowUpRight size={14} className="shrink-0 text-cyan-500" />
      </div>
      {badge ? <div>{badge}</div> : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className="border-border/50 bg-muted/20 rounded-lg border px-3 py-2"
          >
            <div className="text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
              {metric.label}
            </div>
            <div className="text-foreground mt-1 text-sm font-semibold">{metric.value}</div>
          </div>
        ))}
      </div>
    </button>
  );
}

export default function AnalyticsPage() {
  const tLpr = useTranslations('dashboard.lprSummary');
  const tQueueBreaches = useTranslations('analytics.queueBreaches');
  const t = useTranslations('analytics.page');
  // The three alert-category words are owned by the dashboard catalog, so Alerts, Settings and this
  // screen cannot drift into three different words for the same three things.
  const tDashboard = useTranslations('dashboard');
  const menuConfig = useMenuConfig();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canReadAgents = hasAccess(access, { any: ['topology.agents.read'] });
  const canReadCameras = hasAccess(access, { any: ['camera.streams.read'] });
  const canUseAnalyticsRealtime = hasAccess(access, ANALYTICS_NAV_ACCESS);
  const canShowLprSummary = menuConfig.topLevel.analytics && menuConfig.topLevel.lnpr;
  const { agents } = useAgents({ enabled: !accessLoading && canReadAgents });
  const { cameras } = useCameras({ enabled: !accessLoading && canReadCameras });
  const allowedSections = useMemo<AnalyticsSectionVisibility>(
    () => ({
      globalKpis: hasAccess(access, { any: ['analytics.global_kpis.read'] }),
      infrastructure: hasAccess(access, { any: ['analytics.infrastructure.read'] }),
      trends: hasAccess(access, { any: ['analytics.trends.read'] }),
      leaderboards: hasAccess(access, { any: ['analytics.leaderboards.read'] }),
      hotColdZones: hasAccess(access, { any: ['analytics.hot_cold_zones.read'] }),
      directory: hasAccess(access, { any: ['analytics.directory.read'] }),
      conversion:
        hasAccess(access, { any: ['analytics.conversion.read'] }) &&
        hasAccess(access, { any: ['analytics.directory.read'] }),
      history: hasAccess(access, { any: ['analytics.history.read'] }),
    }),
    [access],
  );
  const hasAnyPrimaryAnalyticsAccess = useMemo(
    () =>
      allowedSections.globalKpis ||
      allowedSections.infrastructure ||
      allowedSections.trends ||
      allowedSections.leaderboards ||
      allowedSections.hotColdZones ||
      allowedSections.directory ||
      allowedSections.conversion,
    [allowedSections],
  );

  // ─── UI & NAV STATE ─────────────────────────────────────────────────
  const [selectedFloor, setSelectedFloor] = useState<string>('All Floors');
  const [timeRange, setTimeRange] = useState<string>('Day');
  const [activeDirectoryTab, setActiveDirectoryTab] = useState<string>('cameras');
  const [alertViewType, setAlertViewType] = useState<string>('floor');
  const [alertCategoryFilter, setAlertCategoryFilter] = useState<AlertCategoryFilter>('all');
  const [leaderboardTab, setLeaderboardTab] = useState<string>('conversion');

  // ─── Comparison Engine ──────────────────────────────────────────────
  const [compareSource, setCompareSource] = useState<string | undefined>(undefined);
  const [compareTarget, setCompareTarget] = useState<string | undefined>(undefined);

  // ─── Slide-Over ─────────────────────────────────────────────────────
  const [selectedEntity, setSelectedEntity] = useState<SelectedEntity | null>(null);
  const [drillDownRange, setDrillDownRange] = useState<string>('Day');

  // ─── Data State ─────────────────────────────────────────────────────
  const [isLoading, setIsLoading] = useState(true);
  const [isPanelLoading, setIsPanelLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [panelAccessDenied, setPanelAccessDenied] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [sectionVisibility, setSectionVisibility] = useState<AnalyticsSectionVisibility>(
    DEFAULT_SECTION_VISIBILITY,
  );

  const [globalKpis, setGlobalKpis] = useState<GlobalKpis>({
    totalVisitors: 0,
    trueOccupancy: 0,
    densityStores: 0,
    densityCommon: 0,
    avgDwellMinutes: 0,
    peakFlow: '',
  });
  const [infrastructure, setInfrastructure] = useState<Infrastructure>({
    floors: 0,
    stores: 0,
    storesPerFloor: 0,
    alertsByFloor: [],
    alertsByZone: [],
  });
  const [queueBreaches, setQueueBreaches] = useState<QueueBreachesData>(EMPTY_QUEUE_BREACHES);
  const [queueBreachLoading, setQueueBreachLoading] = useState(false);
  const [queueBreachError, setQueueBreachError] = useState<string | null>(null);
  const [queueFilterDraft, setQueueFilterDraft] = useState<QueueBreachFilterState>(
    EMPTY_QUEUE_BREACH_FILTERS,
  );
  const [queueFilterApplied, setQueueFilterApplied] = useState<QueueBreachFilterState>(
    EMPTY_QUEUE_BREACH_FILTERS,
  );
  const visibleAlertsByFloor = useMemo(
    () => summarizeInfrastructureAlerts(infrastructure.alertsByFloor, alertCategoryFilter),
    [alertCategoryFilter, infrastructure.alertsByFloor],
  );
  const visibleAlertsByZone = useMemo(
    () => summarizeInfrastructureAlerts(infrastructure.alertsByZone, alertCategoryFilter),
    [alertCategoryFilter, infrastructure.alertsByZone],
  );
  const activeInfrastructureAlertGroups: InfrastructureAlertGroup[] =
    alertViewType === 'floor' ? visibleAlertsByFloor : visibleAlertsByZone;
  const [trendData, setTrendData] = useState<TrendPoint[]>([]);
  const [conversionData, setConversionData] = useState<ConversionPoint[]>([]);
  const [leaderboards, setLeaderboards] = useState<Leaderboards>({
    topStores: [],
    crowdedZones: [],
    topPassages: [],
    topDwell: [],
  });
  const [hotColdZones, setHotColdZones] = useState<HotColdData>({ hot: null, cold: null });
  const [directoryData, setDirectoryData] = useState<DirectoryData>({
    stores: [],
    passages: [],
    perimeters: [],
  });
  const [panelTrendData, setPanelTrendData] = useState<PanelPoint[]>([]);
  const [panelPatternData, setPanelPatternData] = useState<PatternPoint[]>([]);

  const wsRef = useRef<WebSocket | null>(null);

  // ─── Floor filter options (MUST be declared before any ref sync or callback) ──
  const floorOptions = ['All Floors', ...agents.map((a) => a.name ?? a.id).filter(Boolean)];
  const agentIdForFilter =
    selectedFloor === 'All Floors'
      ? undefined
      : agents.find((a) => (a.name ?? a.id) === selectedFloor)?.id;
  const lprRangeFilter = useMemo(() => resolveAnalyticsLprRange(timeRange), [timeRange]);
  const queueCameraOptions = useMemo(
    () =>
      cameras.reduce<Array<{ id: string; name: string }>>((items, camera) => {
        if (agentIdForFilter && camera.agentId !== agentIdForFilter) {
          return items;
        }
        const id = camera.cameraId ?? camera.id;
        if (!id) {
          return items;
        }
        items.push({
          id,
          name: camera.name ?? camera.cameraId ?? camera.id ?? id,
        });
        return items;
      }, []),
    [agentIdForFilter, cameras],
  );
  const queueBreachesQuery = useMemo(() => {
    const params = new URLSearchParams();
    params.set('from', String(lprRangeFilter.from));
    params.set('to', String(lprRangeFilter.to));
    if (agentIdForFilter) {
      params.set('agentId', agentIdForFilter);
      params.set('floorId', agentIdForFilter);
    }
    addTrimmedQueryParam(params, 'siteId', queueFilterApplied.siteId);
    addTrimmedQueryParam(params, 'zoneId', queueFilterApplied.zoneId);
    addTrimmedQueryParam(params, 'cameraId', queueFilterApplied.cameraId);
    addTrimmedQueryParam(params, 'ruleIntent', queueFilterApplied.ruleIntent);
    addTrimmedQueryParam(params, 'ruleId', queueFilterApplied.ruleId);
    addTrimmedQueryParam(params, 'geometryId', queueFilterApplied.geometryId);
    addTrimmedQueryParam(params, 'calibrationVersion', queueFilterApplied.calibrationVersion);
    return params.toString();
  }, [
    agentIdForFilter,
    lprRangeFilter.from,
    lprRangeFilter.to,
    queueFilterApplied.calibrationVersion,
    queueFilterApplied.cameraId,
    queueFilterApplied.geometryId,
    queueFilterApplied.ruleId,
    queueFilterApplied.ruleIntent,
    queueFilterApplied.siteId,
    queueFilterApplied.zoneId,
  ]);
  const lprAnalyticsFilters = useMemo(
    () => ({
      enabled: canShowLprSummary,
      page: 1,
      limit: 1,
      agentId: agentIdForFilter,
      from: lprRangeFilter.from,
      to: lprRangeFilter.to,
    }),
    [agentIdForFilter, canShowLprSummary, lprRangeFilter.from, lprRangeFilter.to],
  );
  const lprStats = useLnprStats(lprAnalyticsFilters);
  const lprVisitSummary = useLprVisitSummary(lprAnalyticsFilters);
  const lprSummaryLoading = lprStats.loading || lprVisitSummary.loading;

  // Ref that always holds the current agentIdForFilter value.
  // Used inside the WS effect closure (mounted once) to avoid stale captures.
  const agentIdFilterRef = useRef<string | undefined>(undefined);
  agentIdFilterRef.current = agentIdForFilter;

  const [sectionWarnings, setSectionWarnings] = useState<string[]>([]);

  // ─── Fetch dashboard data ─────────────────────────────────────────────
  const fetchDashboard = useCallback(async () => {
    if (accessLoading || !access) return;
    setIsLoading(true);
    setError(null);
    setAccessDenied(false);
    setSectionVisibility(allowedSections);
    // Only the warning list is cleared here. The data sections keep their previous values while
    // the refetch is in flight so the numbers do not blink to zero on every floor/range change;
    // a section whose endpoint then fails under allSettled reports itself through sectionWarnings.
    setSectionWarnings([]);
    // NOTE: Do NOT clear conversionData here. It has its own dedicated
    // useEffect fetcher keyed on compareSource/compareTarget. Clearing it
    // during the 60s auto-reconciliation causes the chart to vanish because
    // nothing re-triggers the conversion fetch (the selectors haven't changed).
    try {
      if (!hasAnyPrimaryAnalyticsAccess) {
        setAccessDenied(true);
        setSectionWarnings([]);
        return;
      }
      const qs = agentIdForFilter ? `?agentId=${encodeURIComponent(agentIdForFilter)}` : '';
      const rangeQs = `range=${timeRange.toLowerCase()}`;

      // Use allSettled so one failing endpoint doesn't crash the whole tab
      const [globalRes, infraRes, trendsRes, leaderRes, hotColdRes, directoryRes] =
        await Promise.allSettled([
          allowedSections.globalKpis
            ? fetchWithAuth<GlobalKpis>(`/api/analytics/global-kpis${qs}`)
            : Promise.resolve(null),
          allowedSections.infrastructure
            ? fetchWithAuth<Infrastructure>(`/api/analytics/infrastructure${qs}`)
            : Promise.resolve(null),
          allowedSections.trends
            ? fetchWithAuth<{ range: string; data: TrendApiRow[] }>(
                `/api/analytics/trends?${rangeQs}${agentIdForFilter ? `&agentId=${agentIdForFilter}` : ''}`,
              )
            : Promise.resolve(null),
          allowedSections.leaderboards
            ? fetchWithAuth<Leaderboards>(`/api/analytics/leaderboards${qs}`)
            : Promise.resolve(null),
          allowedSections.hotColdZones
            ? fetchWithAuth<HotColdData>(`/api/analytics/hot-cold-zones${qs}`)
            : Promise.resolve(null),
          allowedSections.directory
            ? fetchWithAuth<DirectoryData>(`/api/analytics/directory${qs}`)
            : Promise.resolve(null),
        ]);
      const nextVisibility: AnalyticsSectionVisibility = { ...allowedSections };
      const sectionErrors: string[] = [];
      if (!allowedSections.globalKpis) {
        nextVisibility.globalKpis = false;
      } else if (globalRes.status === 'fulfilled' && globalRes.value) {
        setGlobalKpis(globalRes.value);
      } else if (globalRes.status === 'rejected' && isForbiddenError(globalRes.reason)) {
        nextVisibility.globalKpis = false;
      } else {
        // The rejection carries an HTTP status line. The reader gets the name of the part of the
        // page that is missing instead; the list length and the control flow are unchanged.
        sectionErrors.push(t('sections.globalKpis'));
      }
      if (!allowedSections.infrastructure) {
        nextVisibility.infrastructure = false;
      } else if (infraRes.status === 'fulfilled' && infraRes.value) {
        const infra = infraRes.value;
        setInfrastructure({
          floors: Number.isFinite(infra.floors) ? infra.floors : 0,
          stores: Number.isFinite(infra.stores) ? infra.stores : 0,
          storesPerFloor: Number.isFinite(infra.storesPerFloor) ? infra.storesPerFloor : 0,
          alertsByFloor: asArray<Infrastructure['alertsByFloor'][number]>(infra.alertsByFloor),
          alertsByZone: asArray<Infrastructure['alertsByZone'][number]>(infra.alertsByZone),
        });
      } else if (infraRes.status === 'rejected' && isForbiddenError(infraRes.reason)) {
        nextVisibility.infrastructure = false;
      } else {
        sectionErrors.push(t('sections.infrastructure'));
      }

      if (!allowedSections.trends) {
        nextVisibility.trends = false;
      } else if (trendsRes.status === 'fulfilled' && trendsRes.value) {
        const DOW = ['', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        // Helper: format 'YYYY-MM-DD' into 'Mon, 23rd Feb'
        const formatMonthLabel = (isoStr: string) => {
          try {
            const d = new Date(isoStr + 'T00:00:00');
            const dayName = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
            const day = d.getDate();
            const suffix =
              day === 1 || day === 21 || day === 31
                ? 'st'
                : day === 2 || day === 22
                  ? 'nd'
                  : day === 3 || day === 23
                    ? 'rd'
                    : 'th';
            const month = [
              'Jan',
              'Feb',
              'Mar',
              'Apr',
              'May',
              'Jun',
              'Jul',
              'Aug',
              'Sep',
              'Oct',
              'Nov',
              'Dec',
            ][d.getMonth()];
            return `${dayName}, ${day}${suffix} ${month}`;
          } catch {
            return String(isoStr);
          }
        };

        const trendRows = asArray<TrendApiRow>(trendsRes.value?.data);
        const rawData: TrendPoint[] = trendRows.map((t, index) => {
          const rawBucket = t._id ?? (timeRange === 'Month' ? `missing-${index}` : index);
          const numericBucket = typeof rawBucket === 'number' ? rawBucket : Number(rawBucket);
          const sortKey: number | string =
            timeRange === 'Month'
              ? String(rawBucket)
              : Number.isFinite(numericBucket)
                ? numericBucket
                : index;
          const label =
            timeRange === 'Day'
              ? `${Number.isFinite(numericBucket) ? numericBucket : index}:00`
              : timeRange === 'Week'
                ? (DOW[Number.isFinite(numericBucket) ? numericBucket : 0] ??
                  `Day ${String(rawBucket)}`)
                : formatMonthLabel(String(rawBucket));
          return {
            label,
            _sortKey: sortKey,
            occupancy: Math.round(t.avg_occupancy ?? 0),
            flow: t.entries ?? 0,
            avgDwell: (() => {
              const avgOcc = t.avg_occupancy ?? 0;
              const totalEntries = t.entries ?? 0;
              if (totalEntries <= 0) return 0;
              const bucketHours = timeRange === 'Day' ? 1 : 24;
              const arrivalRatePerHour = totalEntries / bucketHours;
              return Math.round((avgOcc / arrivalRatePerHour) * 60);
            })(),
          };
        });

        // Backfill missing buckets so the chart always shows a continuous timeline.
        if (timeRange === 'Day') {
          const existing = new Set(rawData.map((d) => d._sortKey));
          for (let h = 0; h < 24; h++) {
            if (!existing.has(h)) {
              rawData.push({ label: `${h}:00`, _sortKey: h, occupancy: 0, flow: 0, avgDwell: 0 });
            }
          }
          rawData.sort((a, b) => Number(a._sortKey) - Number(b._sortKey));
        } else if (timeRange === 'Week') {
          const existing = new Set(rawData.map((d) => d._sortKey));
          for (let dow = 1; dow <= 7; dow++) {
            if (!existing.has(dow)) {
              rawData.push({ label: DOW[dow], _sortKey: dow, occupancy: 0, flow: 0, avgDwell: 0 });
            }
          }
          rawData.sort((a, b) => Number(a._sortKey) - Number(b._sortKey));
        } else {
          // Month: already sorted by ISO date string
          rawData.sort((a, b) => String(a._sortKey).localeCompare(String(b._sortKey)));
        }

        setTrendData(rawData);
      } else if (trendsRes.status === 'rejected' && isForbiddenError(trendsRes.reason)) {
        nextVisibility.trends = false;
      } else {
        sectionErrors.push(t('sections.trends'));
      }

      if (!allowedSections.leaderboards) {
        nextVisibility.leaderboards = false;
      } else if (leaderRes.status === 'fulfilled' && leaderRes.value) {
        const source = leaderRes.value;
        setLeaderboards({
          topStores: asArray<LeaderboardItem>(source.topStores),
          crowdedZones: asArray<LeaderboardItem>(source.crowdedZones),
          topPassages: asArray<LeaderboardItem>(source.topPassages),
          topDwell: asArray<LeaderboardItem>(source.topDwell),
        });
      } else if (leaderRes.status === 'rejected' && isForbiddenError(leaderRes.reason)) {
        nextVisibility.leaderboards = false;
      } else {
        sectionErrors.push(t('sections.leaderboards'));
      }
      if (!allowedSections.hotColdZones) {
        nextVisibility.hotColdZones = false;
      } else if (hotColdRes.status === 'fulfilled' && hotColdRes.value) {
        const source = hotColdRes.value;
        setHotColdZones({
          hot: source.hot ?? null,
          cold: source.cold ?? null,
        });
      } else if (hotColdRes.status === 'rejected' && isForbiddenError(hotColdRes.reason)) {
        nextVisibility.hotColdZones = false;
      } else {
        sectionErrors.push(t('sections.hotColdZones'));
      }

      if (!allowedSections.directory) {
        nextVisibility.directory = false;
        nextVisibility.conversion = false;
      } else if (directoryRes.status === 'fulfilled' && directoryRes.value) {
        const dir = directoryRes.value;
        setDirectoryData({
          stores: asArray<StoreRow>(dir.stores),
          passages: asArray<PassageRow>(dir.passages),
          perimeters: asArray<PerimeterRow>(dir.perimeters),
        });
        // Conversion auto-select moved to a separate effect keyed on directoryData;
        // reading compareSource/compareTarget here created stale-closure deps.
      } else if (directoryRes.status === 'rejected' && isForbiddenError(directoryRes.reason)) {
        nextVisibility.directory = false;
        nextVisibility.conversion = false;
      } else {
        sectionErrors.push(t('sections.directory'));
      }

      // Surface partial failures in UI (non-blocking yellow banner)
      setSectionVisibility(nextVisibility);
      if (!Object.values(nextVisibility).some(Boolean)) {
        setAccessDenied(true);
        setSectionWarnings([]);
        return;
      }
      setSectionWarnings(sectionErrors);
    } catch (err) {
      if (isForbiddenError(err)) {
        setAccessDenied(true);
        setSectionWarnings([]);
        setError(null);
      } else {
        setError(t('errors.load'));
      }
    } finally {
      setIsLoading(false);
    }
  }, [
    access,
    accessLoading,
    agentIdForFilter,
    allowedSections,
    hasAnyPrimaryAnalyticsAccess,
    t,
    timeRange,
  ]);

  const fetchQueueBreaches = useCallback(async () => {
    if (accessLoading || !access || !allowedSections.infrastructure) {
      return;
    }
    setQueueBreachLoading(true);
    setQueueBreachError(null);
    try {
      const suffix = queueBreachesQuery ? `?${queueBreachesQuery}` : '';
      const response = await fetchWithAuth<QueueBreachesData>(
        `/api/analytics/queue-breaches${suffix}`,
      );
      setQueueBreaches(normalizeQueueBreachesData(response));
    } catch (queueError) {
      if (isForbiddenError(queueError)) {
        setQueueBreaches(EMPTY_QUEUE_BREACHES);
        return;
      }
      setQueueBreachError(t('errors.queue'));
    } finally {
      setQueueBreachLoading(false);
    }
  }, [access, accessLoading, allowedSections.infrastructure, queueBreachesQuery, t]);

  // Reset the conversion selectors AND their data when the floor changes: a perimeter id from
  // the previous floor is still a valid-looking id, so the chart would keep querying it and
  // silently show another floor's numbers under this floor's name.
  useEffect(() => {
    setCompareSource(undefined);
    setCompareTarget(undefined);
    setConversionData([]);
  }, [agentIdForFilter]);

  // Auto-select first passage/store for conversion when directoryData updates.
  // This is separate from fetchDashboard to avoid stale-closure over compareSource/compareTarget.
  useEffect(() => {
    if (!sectionVisibility.directory) {
      setCompareSource(undefined);
      setCompareTarget(undefined);
      return;
    }
    if (directoryData.passages.length > 0) {
      setCompareSource((prev) => prev ?? directoryData.passages[0].id);
    }
    if (directoryData.stores.length > 0) {
      setCompareTarget((prev) => prev ?? directoryData.stores[0].id);
    }
  }, [directoryData, sectionVisibility.directory]);

  useEffect(() => {
    if (accessLoading) return;
    void fetchDashboard();
  }, [accessLoading, fetchDashboard]);

  useEffect(() => {
    if (accessLoading) return;
    void fetchQueueBreaches();
  }, [accessLoading, fetchQueueBreaches]);

  // Auto-reconciliation: refetch every 60s so density/KPIs stay in sync
  // with backend truth (WS only patches totalVisitors/trueOccupancy).
  useEffect(() => {
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchDashboard();
        void fetchQueueBreaches();
      }
    }, 60_000);
    return () => clearInterval(interval);
  }, [fetchDashboard, fetchQueueBreaches]);

  // ─── Fetch conversion data ─────────────────────────────────────────────
  useEffect(() => {
    if (
      !allowedSections.conversion ||
      !sectionVisibility.conversion ||
      !compareSource ||
      !compareTarget
    ) {
      return;
    }
    const fetchConversion = async () => {
      try {
        const resp = await fetchWithAuth<{ data: ConversionPoint[] }>(
          `/api/analytics/conversion?sourceId=${encodeURIComponent(compareSource)}&targetId=${encodeURIComponent(compareTarget)}&range=${timeRange.toLowerCase()}`,
        );
        const safeItems = asArray<ConversionPoint>((resp as { data?: unknown }).data);
        setSectionVisibility((prev) => ({ ...prev, conversion: true }));
        setConversionData(safeItems);
      } catch (conversionError) {
        if (isForbiddenError(conversionError)) {
          setSectionVisibility((prev) => ({ ...prev, conversion: false }));
          setConversionData([]);
          return;
        }
        setConversionData([]);
      }
    };
    void fetchConversion();
  }, [
    allowedSections.conversion,
    compareSource,
    compareTarget,
    sectionVisibility.conversion,
    timeRange,
  ]);

  // ─── Fetch slide-over panel data ──────────────────────────────────────
  useEffect(() => {
    if (!selectedEntity) return;
    if (!allowedSections.history) {
      setPanelAccessDenied(true);
      setPanelTrendData([]);
      setPanelPatternData([]);
      return;
    }
    const fetchPanel = async () => {
      setIsPanelLoading(true);
      setPanelAccessDenied(false);
      try {
        const selectedType = typeof selectedEntity.type === 'string' ? selectedEntity.type : 'unit';
        const unitId =
          selectedType === 'camera'
            ? buildAnalyticsCameraUnitHistoryId(selectedEntity)
            : selectedEntity.id;
        if (typeof unitId !== 'string' || unitId.trim().length === 0) {
          setPanelTrendData([]);
          setPanelPatternData([]);
          return;
        }
        const resp = await fetchWithAuth<{ trendData: PanelPoint[]; patternData: PatternPoint[] }>(
          `/api/analytics/units/${encodeURIComponent(unitId)}/history?range=${drillDownRange.toLowerCase()}&type=${selectedType}`,
        );
        setPanelTrendData(asArray<PanelPoint>((resp as { trendData?: unknown }).trendData));
        setPanelPatternData(asArray<PatternPoint>((resp as { patternData?: unknown }).patternData));
        setSectionVisibility((prev) => ({ ...prev, history: true }));
      } catch (panelError) {
        if (isForbiddenError(panelError)) {
          setPanelAccessDenied(true);
          setSectionVisibility((prev) => ({ ...prev, history: false }));
        }
        setPanelTrendData([]);
        setPanelPatternData([]);
      } finally {
        setIsPanelLoading(false);
      }
    };
    void fetchPanel();
  }, [allowedSections.history, selectedEntity, drillDownRange]);

  // ─── WebSocket ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (accessLoading || !canUseAnalyticsRealtime) {
      setWsConnected(false);
      return;
    }
    let ws: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const connect = async () => {
      if (disposed) return;
      const url = WS_URL;
      const ticket = await fetchWsTicket('dashboard');
      if (!ticket) return;
      ws = new WebSocket(url, [`ticket.${ticket}`]);
      wsRef.current = ws;
      ws.onopen = () => setWsConnected(true);
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.kind !== 'analytics_update') return;
          const items: WsItem[] = Array.isArray(msg?.items) ? msg.items : [];
          if (items.length === 0) return;

          // Use ref (not closed-over variable) so floor changes take effect immediately
          const currentFloor = agentIdFilterRef.current;
          const filtered = currentFloor ? items.filter((i) => i.agentId === currentFloor) : items;
          if (filtered.length === 0) return;

          setGlobalKpis((prev) => {
            let { totalVisitors, trueOccupancy } = prev;
            for (const item of filtered) {
              if (item.type === 'footfall' && item.category === 'entry') {
                // Mall entry: both totals update from the delta this broadcast carries
                const deltaIn = item.latestIn ?? 0;
                const deltaOut = item.latestOut ?? 0;
                totalVisitors = Math.max(0, totalVisitors + deltaIn);
                trueOccupancy = Math.max(0, trueOccupancy + deltaIn - deltaOut);
              }
            }
            // density* requires knowing ALL perimeter absolute counts simultaneously;
            // a single WS item is insufficient to recompute density correctly.
            // Density is re-fetched on the next fetchDashboard() tick.
            return { ...prev, totalVisitors, trueOccupancy };
          });
        } catch {
          /* ignore parse errors */
        }
      };
      ws.onerror = () => ws?.close();
      ws.onclose = () => {
        setWsConnected(false);
        ws = null;
        wsRef.current = null;
        if (!disposed && !retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            void connect();
          }, 5000);
        }
      };
    };

    void connect();
    return () => {
      disposed = true;
      ws?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [accessLoading, canUseAnalyticsRealtime]);

  // ─── Selectors for Conversion Engine ──────────────────────────────────
  const passageOptions = useMemo(
    () => directoryData.passages.map((p) => ({ id: p.id, name: p.name })),
    [directoryData.passages],
  );
  const storeOptions = useMemo(
    () => directoryData.stores.map((s) => ({ id: s.id, name: s.name })),
    [directoryData.stores],
  );

  // ─── Labels ────────────────────────────────────────────────────────────
  // `timeRange`, `drillDownRange` and `selectedFloor` are the values the queries are built from, so
  // they are left exactly as they were; only the word on the control changes.
  const rangeLabel = (range: string) => t(`ranges.${range.toLowerCase()}`);
  const floorLabel = (floor: string) => (floor === 'All Floors' ? t('filters.allFloors') : floor);
  const cameraStatusLabel = (status: string | undefined) => {
    if (status === 'online') return t('directory.cameras.statusOnline');
    if (status === 'offline') return t('directory.cameras.statusOffline');
    if (!status) return t('directory.cameras.statusUnknown');
    return humanizeToken(status);
  };

  // ─── Render ────────────────────────────────────────────────────────────
  if (accessDenied) {
    return (
      <MenuRouteGate menuId="analytics">
        <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="analytics">
      <div className="bg-background text-foreground flex h-full flex-col overflow-hidden font-sans">
        {/* ─── Header ─────────────────────────────────────────────── */}
        <header className="border-border bg-card/90 z-20 shrink-0 border-b px-4 py-4 backdrop-blur sm:px-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-4">
              <h1 className="text-foreground text-lg font-bold tracking-tight">{t('title')}</h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {isLoading && (
                <RefreshCw size={16} className="animate-spin text-cyan-500 dark:text-cyan-400" />
              )}

              {/* WS Status */}
              <div
                className={cn(
                  'flex items-center gap-2 rounded-full border px-3 py-1 text-[10px] font-bold',
                  wsConnected
                    ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400',
                )}
              >
                <span
                  className={cn(
                    'h-2 w-2 rounded-full',
                    wsConnected ? 'animate-pulse bg-emerald-500' : 'bg-amber-500',
                  )}
                />
                {wsConnected ? t('live') : t('reconnecting')}
              </div>

              {/* Range Toggle */}
              <div className="border-border bg-muted flex w-full items-center rounded-lg border p-1 sm:w-auto">
                {['Day', 'Week', 'Month'].map((r) => (
                  <button
                    key={r}
                    onClick={() => setTimeRange(r)}
                    className={cn(
                      'flex-1 rounded-md px-4 py-1.5 text-xs font-bold transition-all sm:flex-none',
                      timeRange === r
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {rangeLabel(r)}
                  </button>
                ))}
              </div>

              <button
                onClick={() => {
                  void fetchDashboard();
                  void fetchQueueBreaches();
                }}
                disabled={isLoading}
                className="border-border bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all disabled:opacity-50 sm:w-auto"
              >
                <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
                {t('refresh')}
              </button>
            </div>
          </div>
        </header>

        {/* ─── Scrollable Dashboard ─────────────────────────────── */}
        <div className="relative flex-1 overflow-y-auto p-4 sm:p-6">
          <div
            className={cn(
              'mx-auto max-w-[1600px] space-y-6 transition-opacity duration-500',
              isLoading ? 'opacity-50' : 'opacity-100',
            )}
          >
            {/* Full-page error */}
            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/5 px-4 py-3 text-sm text-red-500 dark:text-red-400">
                {error}
              </div>
            )}

            {/* Non-blocking partial failure warning */}
            {sectionWarnings.length > 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-2 text-xs text-amber-600 dark:text-amber-400">
                <AlertTriangle size={13} className="shrink-0" />
                <span>{t('errors.partial', { sections: sectionWarnings.join(', ') })}</span>
              </div>
            )}

            {canShowLprSummary ? (
              <div className="border-border/70 bg-card/80 rounded-xl border p-4 shadow-sm">
                <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
                  <div>
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.24em]">
                      {tLpr('eyebrow')}
                    </div>
                    <h2 className="text-foreground mt-1 text-lg font-semibold tracking-tight">
                      {tLpr('title')}
                    </h2>
                    <p className="text-muted-foreground text-sm">{tLpr('description')}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary">
                      {lprSummaryLoading ? tLpr('loading') : tLpr('ready')}
                    </Badge>
                    <Badge variant="outline">
                      {agentIdForFilter ? selectedFloor : tLpr('scopeAll')}
                    </Badge>
                  </div>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                      {tLpr('totalDetections')}
                    </div>
                    <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                      {lprStats.stats.totalDetections}
                    </div>
                  </div>
                  <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                      {tLpr('visitSessions')}
                    </div>
                    <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                      {lprVisitSummary.summary.totalVisits}
                    </div>
                  </div>
                  <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                      {tLpr('watchlistHits')}
                    </div>
                    <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                      {lprStats.stats.watchlistHits}
                    </div>
                  </div>
                  <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                      {tLpr('uniquePlates')}
                    </div>
                    <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                      {lprStats.stats.uniquePlates}
                    </div>
                  </div>
                  <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                      {tLpr('cameraCount')}
                    </div>
                    <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                      {lprStats.stats.cameraCount}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* 0. GLOBAL FILTER & INFRASTRUCTURE RIBBON */}
            <div className="bg-card/60 border-border flex flex-col justify-between gap-4 rounded-xl border p-4 xl:flex-row xl:items-center">
              {/* Global Floor Filter */}
              <div className="w-full">
                <div className="border-border bg-muted/50 flex items-center gap-2 rounded-lg border p-1.5 sm:hidden">
                  <span className="text-muted-foreground mx-2 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider">
                    <Layers size={12} /> {t('filters.view')}
                  </span>
                  <select
                    aria-label={t('filters.view')}
                    value={selectedFloor}
                    onChange={(e) => setSelectedFloor(e.target.value)}
                    className="border-border bg-background text-foreground min-w-0 flex-1 rounded-md border px-3 py-2 text-sm font-medium"
                  >
                    {floorOptions.map((floor) => (
                      <option key={floor} value={floor}>
                        {floorLabel(floor)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="border-border bg-muted/50 hidden flex-wrap items-center gap-2 rounded-lg border p-1.5 sm:flex">
                  <span className="text-muted-foreground mx-2 flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider">
                    <Layers size={12} /> {t('filters.view')}
                  </span>
                  {floorOptions.map((f) => (
                    <button
                      key={f}
                      onClick={() => setSelectedFloor(f)}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-bold transition-all',
                        selectedFloor === f
                          ? 'bg-cyan-600 text-white shadow-sm'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted',
                      )}
                    >
                      {floorLabel(f)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Infrastructure Stats */}
              {sectionVisibility.infrastructure && (
                <div className="flex flex-wrap items-center gap-4 text-sm sm:gap-6">
                  <div className="flex items-center gap-2">
                    <Building2 size={16} className="text-blue-500 dark:text-blue-400" />
                    <span className="text-muted-foreground">{t('infrastructure.floors')}</span>
                    <span className="text-foreground font-bold">{infrastructure.floors}</span>
                  </div>
                  <div className="bg-border hidden h-4 w-px sm:block" />
                  <div className="flex items-center gap-2">
                    <Store size={16} className="text-purple-500 dark:text-purple-400" />
                    <span className="text-muted-foreground">{t('infrastructure.stores')}</span>
                    <span className="text-foreground font-bold">{infrastructure.stores}</span>
                  </div>
                  <div className="bg-border hidden h-4 w-px sm:block" />

                  {/* Switchable Alerts Module */}
                  <div className="flex w-full flex-wrap items-center gap-3 rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-1.5 xl:w-auto">
                    <AlertTriangle size={16} className="text-rose-500 dark:text-rose-400" />
                    <span className="text-xs font-bold text-rose-500 dark:text-rose-400">
                      {t('infrastructure.alerts')}
                    </span>
                    <div className="bg-muted ml-2 flex items-center rounded p-0.5">
                      <button
                        onClick={() => setAlertViewType('floor')}
                        className={cn(
                          'rounded px-2 py-1 text-[10px] font-bold',
                          alertViewType === 'floor'
                            ? 'bg-rose-500 text-white'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {t('infrastructure.byFloor')}
                      </button>
                      <button
                        onClick={() => setAlertViewType('zone')}
                        className={cn(
                          'rounded px-2 py-1 text-[10px] font-bold',
                          alertViewType === 'zone'
                            ? 'bg-rose-500 text-white'
                            : 'text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {t('infrastructure.byZone')}
                      </button>
                    </div>
                    <div className="bg-muted ml-2 flex items-center rounded p-0.5">
                      {ALERT_CATEGORY_FILTERS.map((category) => (
                        <button
                          key={category}
                          onClick={() => setAlertCategoryFilter(category)}
                          className={cn(
                            'rounded px-2 py-1 text-[10px] font-bold',
                            alertCategoryFilter === category
                              ? 'bg-rose-500 text-white'
                              : 'text-muted-foreground hover:text-foreground',
                          )}
                        >
                          {tDashboard(alertCategoryLabelKey(category))}
                        </button>
                      ))}
                    </div>
                    <div className="min-w-0 flex-1 xl:flex-none">
                      <span className="text-foreground text-xs font-bold sm:hidden">
                        {alertViewType === 'floor'
                          ? visibleAlertsByFloor.length
                            ? t('infrastructure.floorsReporting', {
                                count: visibleAlertsByFloor.length,
                              })
                            : t('infrastructure.none')
                          : visibleAlertsByZone.length
                            ? t('infrastructure.zonesReporting', {
                                count: visibleAlertsByZone.length,
                              })
                            : t('infrastructure.none')}
                      </span>
                      <span className="text-foreground hidden text-xs font-bold xl:block xl:min-w-[100px] xl:text-right">
                        {`${tDashboard(alertCategoryLabelKey(alertCategoryFilter))} · ${
                          activeInfrastructureAlertGroups
                            .map((a) => `${a.name} (${a.count})`)
                            .join(', ') || t('infrastructure.none')
                        }`}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {sectionVisibility.infrastructure && (
              <div className="bg-card border-border rounded-xl border p-5">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                  <div>
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.24em]">
                      {t('queue.eyebrow')}
                    </div>
                    <h3 className="text-foreground mt-1 text-lg font-bold">
                      {tQueueBreaches('title')}
                    </h3>
                    <p className="text-muted-foreground mt-1 text-xs">{t('queue.description')}</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 xl:min-w-[520px] xl:grid-cols-4">
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.total')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueBreaches.total.toLocaleString()}
                      </div>
                    </div>
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.open')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueBreaches.openTotal.toLocaleString()}
                      </div>
                    </div>
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.cameras')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueBreaches.byCamera.length}
                      </div>
                    </div>
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.rules')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueBreaches.byRule.length}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-border/60 mt-4 grid gap-3 border-t pt-4 md:grid-cols-2 xl:grid-cols-7">
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.siteLabel')}
                    <input
                      aria-label={t('queue.siteLabel')}
                      value={queueFilterDraft.siteId}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({ ...prev, siteId: event.target.value }))
                      }
                      placeholder={t('queue.sitePlaceholder')}
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.zoneLabel')}
                    <input
                      aria-label={t('queue.zoneLabel')}
                      value={queueFilterDraft.zoneId}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({ ...prev, zoneId: event.target.value }))
                      }
                      placeholder={t('queue.zonePlaceholder')}
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.cameraLabel')}
                    <select
                      aria-label={t('queue.cameraLabel')}
                      value={queueFilterDraft.cameraId}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({ ...prev, cameraId: event.target.value }))
                      }
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    >
                      <option value="">{t('queue.allCameras')}</option>
                      {queueCameraOptions.map((camera) => (
                        <option key={camera.id} value={camera.id}>
                          {camera.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.ruleTypeLabel')}
                    <input
                      aria-label={t('queue.ruleTypeLabel')}
                      value={queueFilterDraft.ruleIntent}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({
                          ...prev,
                          ruleIntent: event.target.value,
                        }))
                      }
                      placeholder="queue_zone"
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.ruleLabel')}
                    <input
                      aria-label={t('queue.ruleLabel')}
                      value={queueFilterDraft.ruleId}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({ ...prev, ruleId: event.target.value }))
                      }
                      placeholder={t('queue.rulePlaceholder')}
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.areaLabel')}
                    <input
                      aria-label={t('queue.areaLabel')}
                      value={queueFilterDraft.geometryId}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({
                          ...prev,
                          geometryId: event.target.value,
                        }))
                      }
                      placeholder={t('queue.areaPlaceholder')}
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    />
                  </label>
                  <label className="text-muted-foreground flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider">
                    {t('queue.calibrationLabel')}
                    <input
                      aria-label={t('queue.calibrationLabel')}
                      value={queueFilterDraft.calibrationVersion}
                      onChange={(event) =>
                        setQueueFilterDraft((prev) => ({
                          ...prev,
                          calibrationVersion: event.target.value,
                        }))
                      }
                      placeholder={t('queue.calibrationPlaceholder')}
                      inputMode="numeric"
                      className="border-border bg-background text-foreground rounded-md border px-3 py-2 text-sm font-medium normal-case tracking-normal outline-none focus:border-cyan-500"
                    />
                  </label>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQueueFilterApplied(queueFilterDraft)}
                    className="bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-3 py-2 text-xs font-bold transition-colors"
                  >
                    {t('queue.apply')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQueueFilterDraft(EMPTY_QUEUE_BREACH_FILTERS);
                      setQueueFilterApplied(EMPTY_QUEUE_BREACH_FILTERS);
                    }}
                    className="border-border bg-muted text-muted-foreground hover:text-foreground rounded-md border px-3 py-2 text-xs font-bold transition-colors"
                  >
                    {t('queue.clear')}
                  </button>
                  {queueBreachError ? (
                    <span className="text-xs font-medium text-amber-600 dark:text-amber-400">
                      {queueBreachError}
                    </span>
                  ) : null}
                </div>

                <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_2fr]">
                  <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-1">
                    {[
                      { key: 'topFloor', label: t('queue.topFloor'), rows: queueBreaches.byFloor },
                      { key: 'topZone', label: t('queue.topZone'), rows: queueBreaches.byZone },
                      { key: 'topRule', label: t('queue.topRule'), rows: queueBreaches.byRule },
                    ].map((group) => {
                      const first = group.rows[0];
                      return (
                        <div
                          key={group.key}
                          className="border-border/60 bg-muted/20 rounded-lg border p-3"
                        >
                          <div className="text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
                            {group.label}
                          </div>
                          <div className="text-foreground mt-1 truncate text-sm font-semibold">
                            {first?.name || first?.id || t('queue.noneYet')}
                          </div>
                          <div className="text-muted-foreground mt-1 text-xs">
                            {t('queue.alertCount', { count: first?.count ?? 0 })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="border-border/60 overflow-hidden rounded-lg border">
                    <div className="bg-muted/30 text-muted-foreground grid grid-cols-[1fr_0.7fr_0.8fr_0.8fr] gap-3 px-3 py-2 text-[10px] font-bold uppercase tracking-wider">
                      <span>{t('queue.columnRule')}</span>
                      <span>{t('queue.columnQueue')}</span>
                      <span>{t('queue.columnEvidence')}</span>
                      <span>{t('queue.columnStatus')}</span>
                    </div>
                    <div className="divide-border/60 divide-y">
                      {queueBreaches.items.slice(0, 5).map((item) => (
                        <div
                          key={item.id}
                          className="grid grid-cols-1 gap-2 px-3 py-3 text-sm md:grid-cols-[1fr_0.7fr_0.8fr_0.8fr] md:gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-foreground truncate font-semibold">
                              {item.ruleName || item.ruleId || t('queue.unnamedRule')}
                            </div>
                            <div className="text-muted-foreground truncate text-xs">
                              {item.floorName || item.floorId || t('queue.unknownFloor')} /{' '}
                              {item.zoneName || item.zoneId || t('queue.unknownZone')} /{' '}
                              {item.cameraName || item.cameraId || t('queue.unknownCamera')}
                            </div>
                          </div>
                          <div className="text-muted-foreground text-xs">
                            <div className="text-foreground font-semibold">
                              {t('queue.queueDepth', { count: item.queueDepth ?? 0 })}
                            </div>
                            <div>
                              {t('queue.occupancy', {
                                occupancy: item.occupancy ?? 0,
                                subjects: item.subjectCount ?? 0,
                              })}
                            </div>
                          </div>
                          <div className="text-muted-foreground min-w-0 text-xs">
                            <div className="truncate">
                              {t('queue.ruleType', {
                                value: item.ruleIntent
                                  ? humanizeToken(item.ruleIntent)
                                  : t('queue.notRecorded'),
                              })}
                            </div>
                            <div className="truncate">
                              {t('queue.area', {
                                value: item.geometryId || t('queue.notRecorded'),
                              })}
                            </div>
                            <div className="truncate">
                              {t('queue.calibration', {
                                value: item.calibrationVersion ?? t('queue.notRecorded'),
                              })}
                            </div>
                          </div>
                          <div className="flex flex-col items-start gap-1 text-xs">
                            <Badge variant={item.status === 'resolved' ? 'success' : 'warning'}>
                              {item.status === 'resolved'
                                ? t('queue.statusResolved')
                                : item.status
                                  ? humanizeToken(item.status)
                                  : t('queue.statusOpen')}
                            </Badge>
                            <span className="text-muted-foreground">
                              {formatQueueTimestamp(item.ts, t('queue.timeUnknown'))}
                            </span>
                          </div>
                        </div>
                      ))}
                      {queueBreaches.items.length === 0 && (
                        <div className="text-muted-foreground px-3 py-8 text-center text-sm">
                          {t('queue.empty')}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 1. THE KPIs */}
            {sectionVisibility.globalKpis && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                <KpiCard
                  title={t('kpis.entries')}
                  value={globalKpis.totalVisitors.toLocaleString()}
                  color="purple"
                  icon={DoorOpen}
                  subtext={
                    <span className="text-purple-500 dark:text-purple-300">
                      {t('kpis.peak', { value: globalKpis.peakFlow || '—' })}
                    </span>
                  }
                />
                <KpiCard
                  title={t('kpis.occupancy')}
                  value={globalKpis.trueOccupancy.toLocaleString()}
                  color="emerald"
                  icon={Users}
                  subtext={t('kpis.occupancyHint')}
                />
                <KpiCard
                  title={t('kpis.density')}
                  value={(globalKpis.densityStores + globalKpis.densityCommon).toLocaleString()}
                  color="cyan"
                  icon={Scan}
                  subtext={t('kpis.densityHint', {
                    stores: globalKpis.densityStores,
                    areas: globalKpis.densityCommon,
                  })}
                />
                <KpiCard
                  title={t('kpis.dwell')}
                  value={
                    globalKpis.avgDwellMinutes > 0
                      ? t('kpis.minutes', { value: globalKpis.avgDwellMinutes })
                      : '—'
                  }
                  color="amber"
                  icon={Clock}
                  subtext={t('kpis.dwellHint')}
                />
              </div>
            )}

            {/* 2. MAIN TRENDS (Flow, Occupancy & Dwell) */}
            {sectionVisibility.trends && (
              <div className="bg-card border-border rounded-xl border p-5">
                <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <h3 className="text-foreground text-lg font-bold">{t('trends.title')}</h3>
                    <p className="text-muted-foreground text-xs">
                      {t('trends.description', { range: rangeLabel(timeRange) })}
                    </p>
                  </div>
                  <Badge variant="primary">{rangeLabel(timeRange)}</Badge>
                </div>
                <div className="h-[300px] w-full">
                  <GlobalFlowChart data={trendData} />
                </div>
              </div>
            )}

            {/* 3. THE CONVERSION ENGINE */}
            {sectionVisibility.conversion && (
              <div className="bg-card border-border rounded-xl border p-6 shadow-lg">
                <div className="mb-6 flex flex-col justify-between gap-4 md:flex-row md:items-center">
                  <div>
                    <h3 className="text-foreground flex items-center gap-2 text-xl font-bold">
                      <ArrowRightLeft className="text-purple-500 dark:text-purple-400" />{' '}
                      {t('conversion.title')}
                    </h3>
                    <p className="text-muted-foreground mt-1 text-sm">
                      {t('conversion.description')}
                    </p>
                  </div>

                  {/* UI Graph Selectors */}
                  <div className="border-border bg-muted flex w-full flex-col gap-3 rounded-lg border p-3 sm:w-auto sm:flex-row sm:items-center sm:gap-4">
                    <div className="flex flex-col">
                      <span className="text-muted-foreground px-1 text-[10px] font-bold uppercase">
                        {t('conversion.sourceLabel')}
                      </span>
                      <select
                        aria-label={t('conversion.sourceLabel')}
                        value={compareSource ?? ''}
                        onChange={(e) => setCompareSource(e.target.value)}
                        className="text-foreground cursor-pointer border-none bg-transparent text-sm font-bold outline-none"
                      >
                        {passageOptions.map((p) => (
                          <option key={p.id} value={p.id} className="bg-background text-foreground">
                            {p.name}
                          </option>
                        ))}
                        {passageOptions.length === 0 && (
                          <option value="" className="bg-background text-foreground">
                            {t('conversion.noPassages')}
                          </option>
                        )}
                      </select>
                    </div>
                    <div className="text-muted-foreground font-bold">{t('conversion.versus')}</div>
                    <div className="flex flex-col">
                      <span className="text-muted-foreground px-1 text-[10px] font-bold uppercase">
                        {t('conversion.targetLabel')}
                      </span>
                      <select
                        aria-label={t('conversion.targetLabel')}
                        value={compareTarget ?? ''}
                        onChange={(e) => setCompareTarget(e.target.value)}
                        className="text-foreground cursor-pointer border-none bg-transparent text-sm font-bold outline-none"
                      >
                        {storeOptions.map((s) => (
                          <option key={s.id} value={s.id} className="bg-background text-foreground">
                            {s.name}
                          </option>
                        ))}
                        {storeOptions.length === 0 && (
                          <option value="" className="bg-background text-foreground">
                            {t('conversion.noStores')}
                          </option>
                        )}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="bg-muted/30 border-border/50 h-[250px] w-full rounded-lg border p-4">
                  <CaptureRateChart data={conversionData} />
                </div>
              </div>
            )}

            {/* 4. EXPLORATION & LEADERBOARDS */}
            {(sectionVisibility.hotColdZones || sectionVisibility.leaderboards) && (
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
                {/* Hot & Cold Zones */}
                {sectionVisibility.hotColdZones && (
                  <div className="flex flex-col gap-4 xl:col-span-1">
                    <div className="mb-2 flex items-center gap-2">
                      <MapIcon size={18} className="text-muted-foreground" />
                      <h3 className="text-foreground text-lg font-bold">{t('zones.title')}</h3>
                    </div>

                    {/* Hot Zone */}
                    <div className="to-card relative flex-1 overflow-hidden rounded-xl border border-rose-500/20 bg-gradient-to-br from-rose-500/10 p-5">
                      <div className="absolute right-0 top-0 p-4 opacity-10">
                        <Zap size={48} className="text-rose-500" />
                      </div>
                      <Badge variant="danger">{t('zones.hot')}</Badge>
                      <div className="text-foreground mt-3 text-xl font-bold">
                        {hotColdZones.hot?.name ?? '—'}
                      </div>
                      <div className="text-muted-foreground mb-4 mt-2 flex flex-wrap items-center gap-4 font-mono text-xs">
                        <span className="bg-muted border-border rounded border px-2 py-1 text-rose-500 dark:text-rose-300">
                          {t('zones.flow', { value: hotColdZones.hot?.traffic ?? '0' })}
                        </span>
                        <span>
                          {t('zones.peakDay')}{' '}
                          <span className="text-foreground">
                            {hotColdZones.hot?.peakDay ?? t('zones.notEnough')}
                          </span>
                        </span>
                        <span>
                          {t('zones.peakMonth')}{' '}
                          <span className="text-foreground">
                            {hotColdZones.hot?.peakMonth ?? t('zones.notEnough')}
                          </span>
                        </span>
                      </div>
                      <p className="text-muted-foreground border-l-2 border-rose-500 pl-3 text-sm font-medium">
                        {hotColdZones.hot?.insight ?? t('zones.noInsight')}
                      </p>
                    </div>

                    {/* Cold Zone */}
                    <div className="to-card relative flex-1 overflow-hidden rounded-xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/10 p-5">
                      <div className="absolute right-0 top-0 p-4 opacity-10">
                        <Snowflake size={48} className="text-cyan-500" />
                      </div>
                      <Badge variant="info">{t('zones.cold')}</Badge>
                      <div className="text-foreground mt-3 text-xl font-bold">
                        {hotColdZones.cold?.name ?? '—'}
                      </div>
                      <div className="text-muted-foreground mb-4 mt-2 flex flex-wrap items-center gap-4 font-mono text-xs">
                        <span className="bg-muted border-border rounded border px-2 py-1 text-cyan-500 dark:text-cyan-300">
                          {t('zones.flow', { value: hotColdZones.cold?.traffic ?? '0' })}
                        </span>
                        <span>
                          {t('zones.peakDay')}{' '}
                          <span className="text-foreground">
                            {hotColdZones.cold?.peakDay ?? t('zones.notEnough')}
                          </span>
                        </span>
                        <span>
                          {t('zones.peakMonth')}{' '}
                          <span className="text-foreground">
                            {hotColdZones.cold?.peakMonth ?? t('zones.notEnough')}
                          </span>
                        </span>
                      </div>
                      <p className="text-muted-foreground border-l-2 border-cyan-500 pl-3 text-sm font-medium">
                        {hotColdZones.cold?.insight ?? t('zones.noInsight')}
                      </p>
                    </div>
                  </div>
                )}

                {/* Leaderboards */}
                {sectionVisibility.leaderboards && (
                  <div className="bg-card border-border flex flex-col rounded-xl border p-6 xl:col-span-2">
                    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                      <h3 className="text-foreground flex items-center gap-2 text-lg font-bold">
                        <Target size={18} className="text-emerald-500 dark:text-emerald-400" />{' '}
                        {t('leaderboards.title')}
                      </h3>
                      <div className="bg-muted border-border flex w-full flex-wrap items-center rounded-lg border p-1 sm:w-auto">
                        {['conversion', 'flow', 'density', 'dwell'].map((tab) => (
                          <button
                            key={tab}
                            onClick={() => setLeaderboardTab(tab)}
                            className={cn(
                              'flex-1 rounded-md px-4 py-1.5 text-xs font-bold capitalize transition-colors sm:flex-none',
                              leaderboardTab === tab
                                ? 'bg-muted/80 dark:bg-accent text-foreground shadow-sm'
                                : 'text-muted-foreground hover:text-foreground',
                            )}
                          >
                            {t(`leaderboards.tabs.${tab}`)}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="bg-muted/30 border-border/50 flex-1 rounded-lg border p-4">
                      <div className="space-y-3">
                        {(leaderboardTab === 'conversion'
                          ? leaderboards.topStores
                          : leaderboardTab === 'density'
                            ? leaderboards.crowdedZones
                            : leaderboardTab === 'flow'
                              ? leaderboards.topPassages
                              : leaderboards.topDwell
                        ).map((item, i) => (
                          <div
                            key={i}
                            className="bg-card hover:bg-muted border-border/50 flex cursor-pointer items-center justify-between rounded-lg border p-4 transition-colors"
                          >
                            <div className="flex items-center gap-4">
                              <div
                                className={cn(
                                  'flex h-8 w-8 items-center justify-center rounded-full text-sm font-black',
                                  i === 0
                                    ? 'border border-amber-500/50 bg-amber-500/20 text-amber-500 dark:text-amber-400'
                                    : i === 1
                                      ? 'bg-muted text-muted-foreground border-border border'
                                      : 'border border-orange-700/50 bg-orange-700/20 text-orange-500 dark:text-orange-400',
                                )}
                              >
                                #{i + 1}
                              </div>
                              <span className="text-foreground text-base font-bold">
                                {item.name}
                              </span>
                            </div>
                            <div className="text-right">
                              <div className="text-lg font-black text-cyan-500 dark:text-cyan-400">
                                {item.val}
                              </div>
                              <div className="text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
                                {t(`leaderboards.captions.${leaderboardTab}`)}
                              </div>
                            </div>
                          </div>
                        ))}
                        {(leaderboardTab === 'conversion'
                          ? leaderboards.topStores
                          : leaderboardTab === 'density'
                            ? leaderboards.crowdedZones
                            : leaderboardTab === 'flow'
                              ? leaderboards.topPassages
                              : leaderboards.topDwell
                        ).length === 0 && (
                          <div className="text-muted-foreground py-8 text-center text-sm">
                            {t('leaderboards.empty')}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 5. HIERARCHICAL DIRECTORY */}
            {sectionVisibility.directory && (
              <div className="bg-card/60 border-border rounded-xl border p-6">
                <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
                  <div>
                    <h3 className="text-foreground text-lg font-bold">{t('directory.title')}</h3>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {t('directory.description')}
                    </p>
                  </div>
                  <div className="border-border bg-muted flex w-full flex-wrap items-center gap-1 rounded-lg border p-1 sm:w-max">
                    <button
                      onClick={() => setActiveDirectoryTab('cameras')}
                      className={cn(
                        'flex-1 rounded-md px-4 py-1.5 text-xs font-bold transition-colors sm:flex-none',
                        activeDirectoryTab === 'cameras'
                          ? 'bg-muted/80 dark:bg-accent text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t('directory.tabs.cameras')}
                    </button>
                    <button
                      onClick={() => setActiveDirectoryTab('stores')}
                      className={cn(
                        'flex-1 rounded-md px-4 py-1.5 text-xs font-bold transition-colors sm:flex-none',
                        activeDirectoryTab === 'stores'
                          ? 'bg-muted/80 dark:bg-accent text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t('directory.tabs.stores')}
                    </button>
                    <button
                      onClick={() => setActiveDirectoryTab('passages')}
                      className={cn(
                        'flex-1 rounded-md px-4 py-1.5 text-xs font-bold transition-colors sm:flex-none',
                        activeDirectoryTab === 'passages'
                          ? 'bg-muted/80 dark:bg-accent text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t('directory.tabs.passages')}
                    </button>
                    <button
                      onClick={() => setActiveDirectoryTab('perimeters')}
                      className={cn(
                        'flex-1 rounded-md px-4 py-1.5 text-xs font-bold transition-colors sm:flex-none',
                        activeDirectoryTab === 'perimeters'
                          ? 'bg-muted/80 dark:bg-accent text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t('directory.tabs.perimeters')}
                    </button>
                  </div>
                </div>

                {/* Camera Analytics */}
                {activeDirectoryTab === 'cameras' && (
                  <>
                    <div className="grid gap-3 lg:hidden">
                      {cameras
                        .filter((c) => !agentIdForFilter || c.agentId === agentIdForFilter)
                        .map((c) => {
                          const floorName =
                            agents.find((a) => a.id === c.agentId)?.name ||
                            c.agentId ||
                            t('directory.cameras.unknownFloor');
                          return (
                            <DirectoryCard
                              key={c.id}
                              title={c.name || c.id}
                              subtitle={floorName}
                              badge={
                                <Badge variant={c.status === 'online' ? 'success' : 'danger'}>
                                  {cameraStatusLabel(c.status)}
                                </Badge>
                              }
                              metrics={[
                                {
                                  label: t('directory.cameras.reference'),
                                  value: (
                                    <span className="text-muted-foreground font-mono text-xs">
                                      {c.id}
                                    </span>
                                  ),
                                },
                                { label: t('directory.open'), value: t('directory.viewHistory') },
                              ]}
                              onClick={() =>
                                setSelectedEntity({ ...c, type: 'camera', floor: floorName })
                              }
                            />
                          );
                        })}
                      {cameras.filter((c) => !agentIdForFilter || c.agentId === agentIdForFilter)
                        .length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {t('directory.cameras.empty')}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-left">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-tl-lg px-4 py-3">
                              {t('directory.cameras.name')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.cameras.status')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.cameras.reference')}
                            </th>
                            <th className="rounded-tr-lg px-4 py-3 text-right">
                              {t('directory.open')}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {cameras
                            .filter((c) => !agentIdForFilter || c.agentId === agentIdForFilter)
                            .map((c) => {
                              const floorName =
                                agents.find((a) => a.id === c.agentId)?.name ||
                                c.agentId ||
                                t('directory.cameras.unknownFloor');
                              return (
                                <tr
                                  key={c.id}
                                  onClick={() =>
                                    setSelectedEntity({ ...c, type: 'camera', floor: floorName })
                                  }
                                  className="hover:bg-muted/40 group cursor-pointer transition-colors"
                                >
                                  <td className="px-4 py-4">
                                    <div className="text-foreground flex items-center gap-2 font-bold group-hover:text-cyan-500 dark:group-hover:text-cyan-400">
                                      <Camera
                                        size={14}
                                        className="text-muted-foreground group-hover:text-cyan-500"
                                      />
                                      {c.name || c.id}{' '}
                                      <ArrowUpRight
                                        size={12}
                                        className="opacity-0 group-hover:opacity-100"
                                      />
                                    </div>
                                    <div className="text-muted-foreground mt-0.5 text-[10px]">
                                      {floorName}
                                    </div>
                                  </td>
                                  <td className="px-4 py-4 text-center">
                                    <Badge variant={c.status === 'online' ? 'success' : 'danger'}>
                                      {cameraStatusLabel(c.status)}
                                    </Badge>
                                  </td>
                                  <td className="text-muted-foreground/70 px-4 py-4 text-center font-mono text-[10px]">
                                    {c.id}
                                  </td>
                                  <td className="px-4 py-4 text-right">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                      {t('directory.viewHistory')}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          {cameras.length === 0 && (
                            <tr>
                              <td
                                colSpan={4}
                                className="text-muted-foreground py-8 text-center text-sm"
                              >
                                {t('directory.cameras.empty')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {/* Store Analytics */}
                {activeDirectoryTab === 'stores' && (
                  <>
                    <div className="grid gap-3 lg:hidden">
                      {directoryData.stores.map((s) => (
                        <DirectoryCard
                          key={s.id}
                          title={s.name}
                          subtitle={s.floor}
                          metrics={[
                            {
                              label: t('directory.stores.visitors'),
                              value: s.visitorCount.toLocaleString(),
                            },
                            { label: t('directory.stores.occupancy'), value: s.occupancy },
                            { label: t('directory.stores.density'), value: s.density },
                            { label: t('directory.stores.dwell'), value: s.dwell },
                          ]}
                          onClick={() => setSelectedEntity(s)}
                        />
                      ))}
                      {directoryData.stores.length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {t('directory.stores.empty')}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-left">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-tl-lg px-4 py-3">
                              {t('directory.stores.name')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.stores.visitors')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.stores.occupancy')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.stores.density')}
                            </th>
                            <th className="px-4 py-3 text-center">{t('directory.stores.dwell')}</th>
                            <th className="rounded-tr-lg px-4 py-3 text-right">
                              {t('directory.open')}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {directoryData.stores.map((s) => (
                            <tr
                              key={s.id}
                              onClick={() => setSelectedEntity(s)}
                              className="hover:bg-muted/40 group cursor-pointer transition-colors"
                            >
                              <td className="px-4 py-4">
                                <div className="text-foreground flex items-center gap-2 font-bold group-hover:text-cyan-500 dark:group-hover:text-cyan-400">
                                  {s.name}{' '}
                                  <ArrowUpRight
                                    size={12}
                                    className="opacity-0 group-hover:opacity-100"
                                  />
                                </div>
                                <div className="text-muted-foreground mt-0.5 text-[10px]">
                                  {s.floor}
                                </div>
                                <CalibrationCorrelationLine source={s} />
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-blue-500 dark:text-blue-300">
                                {s.visitorCount.toLocaleString()}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-emerald-500 dark:text-emerald-400">
                                {s.occupancy}
                              </td>
                              <td className="text-muted-foreground px-4 py-4 text-center font-mono text-xs">
                                {s.density}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-amber-500 dark:text-amber-300">
                                {s.dwell}
                              </td>
                              <td className="px-4 py-4 text-right">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                  {t('directory.viewHistory')}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {directoryData.stores.length === 0 && (
                            <tr>
                              <td
                                colSpan={6}
                                className="text-muted-foreground py-8 text-center text-sm"
                              >
                                {t('directory.stores.empty')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {/* Passage Analytics */}
                {activeDirectoryTab === 'passages' && (
                  <>
                    <div className="grid gap-3 lg:hidden">
                      {directoryData.passages.map((p) => (
                        <DirectoryCard
                          key={p.id}
                          title={p.name}
                          subtitle={p.floor}
                          metrics={[
                            {
                              label: t('directory.passages.totalFlow'),
                              value: p.totalFlow.toLocaleString(),
                            },
                            { label: t('directory.passages.flowRate'), value: p.flowRate },
                            { label: t('directory.passages.peak'), value: p.peakHour },
                          ]}
                          onClick={() => setSelectedEntity(p)}
                        />
                      ))}
                      {directoryData.passages.length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {t('directory.passages.empty')}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-left">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-tl-lg px-4 py-3">
                              {t('directory.passages.name')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.passages.totalFlow')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.passages.flowRate')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.passages.peak')}
                            </th>
                            <th className="rounded-tr-lg px-4 py-3 text-right">
                              {t('directory.open')}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {directoryData.passages.map((p) => (
                            <tr
                              key={p.id}
                              onClick={() => setSelectedEntity(p)}
                              className="hover:bg-muted/40 group cursor-pointer transition-colors"
                            >
                              <td className="px-4 py-4">
                                <div className="text-foreground flex items-center gap-2 font-bold group-hover:text-cyan-500 dark:group-hover:text-cyan-400">
                                  {p.name}{' '}
                                  <ArrowUpRight
                                    size={12}
                                    className="opacity-0 group-hover:opacity-100"
                                  />
                                </div>
                                <div className="text-muted-foreground mt-0.5 text-[10px]">
                                  {p.floor}
                                </div>
                                <CalibrationCorrelationLine source={p} />
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-blue-500 dark:text-blue-300">
                                {p.totalFlow.toLocaleString()}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-emerald-500 dark:text-emerald-400">
                                {p.flowRate}
                              </td>
                              <td className="text-muted-foreground px-4 py-4 text-center font-mono text-xs">
                                {p.peakHour}
                              </td>
                              <td className="px-4 py-4 text-right">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                  {t('directory.viewHistory')}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {directoryData.passages.length === 0 && (
                            <tr>
                              <td
                                colSpan={5}
                                className="text-muted-foreground py-8 text-center text-sm"
                              >
                                {t('directory.passages.empty')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}

                {/* Perimeter Analytics */}
                {activeDirectoryTab === 'perimeters' && (
                  <>
                    <div className="grid gap-3 lg:hidden">
                      {directoryData.perimeters.map((p) => (
                        <DirectoryCard
                          key={p.id}
                          title={p.name}
                          subtitle={p.floor}
                          badge={<Badge variant="neutral">{p.type}</Badge>}
                          metrics={[
                            {
                              label: t('directory.perimeters.density'),
                              value: t('directory.perimeters.people', { count: p.density }),
                            },
                            { label: t('directory.perimeters.dwell'), value: p.avgDwell },
                          ]}
                          onClick={() => setSelectedEntity(p)}
                        />
                      ))}
                      {directoryData.perimeters.length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {t('directory.perimeters.empty')}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-left">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-tl-lg px-4 py-3">
                              {t('directory.perimeters.name')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.perimeters.type')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.perimeters.density')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.perimeters.dwell')}
                            </th>
                            <th className="rounded-tr-lg px-4 py-3 text-right">
                              {t('directory.open')}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {directoryData.perimeters.map((p) => (
                            <tr
                              key={p.id}
                              onClick={() => setSelectedEntity(p)}
                              className="hover:bg-muted/40 group cursor-pointer transition-colors"
                            >
                              <td className="px-4 py-4">
                                <div className="text-foreground flex items-center gap-2 font-bold group-hover:text-cyan-500 dark:group-hover:text-cyan-400">
                                  {p.name}{' '}
                                  <ArrowUpRight
                                    size={12}
                                    className="opacity-0 group-hover:opacity-100"
                                  />
                                </div>
                                <div className="text-muted-foreground mt-0.5 text-[10px]">
                                  {p.floor}
                                </div>
                                <CalibrationCorrelationLine source={p} />
                              </td>
                              <td className="px-4 py-4 text-center">
                                <Badge variant="neutral">{p.type}</Badge>
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-emerald-500 dark:text-emerald-400">
                                {t('directory.perimeters.people', { count: p.density })}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-amber-500 dark:text-amber-300">
                                {p.avgDwell}
                              </td>
                              <td className="px-4 py-4 text-right">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                  {t('directory.viewHistory')}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {directoryData.perimeters.length === 0 && (
                            <tr>
                              <td
                                colSpan={5}
                                className="text-muted-foreground py-8 text-center text-sm"
                              >
                                {t('directory.perimeters.empty')}
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="h-10" />
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════ */}
        {/* SLIDE-OVER HISTORY PANEL (Deep Dive)                          */}
        {/* ═══════════════════════════════════════════════════════════════ */}
        <div
          className={cn(
            'bg-background/60 fixed inset-0 z-40 backdrop-blur-sm transition-opacity',
            selectedEntity ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
          onClick={() => setSelectedEntity(null)}
        />
        <div
          className={cn(
            'border-border bg-background fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l shadow-2xl transition-transform duration-300 sm:w-[min(42rem,100vw)] lg:w-[700px]',
            selectedEntity ? 'translate-x-0' : 'translate-x-full',
          )}
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setSelectedEntity(null);
            }
          }}
        >
          <div className="border-border bg-card flex items-start justify-between border-b p-4 sm:p-6">
            <div>
              <Badge variant="primary">{t('history.badge')}</Badge>
              <h2 className="text-foreground mt-2 text-2xl font-bold tracking-tight">
                {selectedEntity?.name ?? ''}
              </h2>
              <p className="text-muted-foreground mt-1 text-sm font-medium">
                {selectedEntity?.floor ?? ''}
              </p>
              <CalibrationCorrelationLine source={selectedEntity} />
            </div>
            <button
              onClick={() => setSelectedEntity(null)}
              className="hover:bg-muted text-muted-foreground hover:text-foreground rounded p-2 transition-colors"
            >
              <ArrowRight size={20} />
            </button>
          </div>

          <div className="relative flex-1 overflow-y-auto p-4 sm:p-6">
            {isPanelLoading && (
              <div className="bg-background/80 absolute inset-0 z-50 flex items-center justify-center">
                <RefreshCw className="animate-spin text-cyan-500 dark:text-cyan-400" />
              </div>
            )}
            {panelAccessDenied ? (
              <div className="border-border bg-card text-muted-foreground rounded-xl border p-6 text-sm">
                {t('history.accessDenied')}
              </div>
            ) : (
              <>
                <div className="bg-muted mb-6 flex w-full rounded-lg p-1 sm:w-max">
                  {['Day', 'Week', 'Month'].map((r) => (
                    <button
                      key={r}
                      onClick={() => setDrillDownRange(r)}
                      className={cn(
                        'flex-1 rounded px-4 py-1.5 text-sm font-bold sm:flex-none',
                        drillDownRange === r
                          ? 'bg-cyan-600 text-white'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {rangeLabel(r)}
                    </button>
                  ))}
                </div>

                {/* MINI KPIs FOR DRILL DOWN */}
                <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="bg-card border-border rounded-xl border p-4">
                    <div className="text-muted-foreground mb-1 text-[10px] font-bold uppercase tracking-wider">
                      {t('history.totalFlow', { range: rangeLabel(drillDownRange) })}
                    </div>
                    <div className="text-2xl font-bold text-blue-500 dark:text-blue-400">
                      {panelTrendData.reduce((s, p) => s + p.entries, 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-card border-border rounded-xl border p-4">
                    <div className="text-muted-foreground mb-1 text-[10px] font-bold uppercase tracking-wider">
                      {t('history.peakOccupancy', { range: rangeLabel(drillDownRange) })}
                    </div>
                    <div className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                      {Math.max(...panelTrendData.map((p) => p.peakOccupancy), 0)}
                    </div>
                  </div>
                </div>

                <div className="bg-card border-border mb-6 rounded-xl border p-5">
                  <h4 className="text-muted-foreground mb-4 text-[10px] font-bold uppercase tracking-wider">
                    {t('history.trend')}
                  </h4>
                  <div className="h-[250px]">
                    <PanelTrendChart data={panelTrendData} />
                  </div>
                </div>

                <div className="bg-card border-border mb-6 rounded-xl border p-5">
                  <h4 className="text-muted-foreground mb-4 text-[10px] font-bold uppercase tracking-wider">
                    {t('history.pattern')}
                  </h4>
                  <div className="h-[150px]">
                    <PanelPatternChart data={panelPatternData} />
                  </div>
                </div>

                {/* ── Per-Camera Analytics (if entity has a cameraId) ── */}
                {selectedEntity?.cameraId && (
                  <div className="border-border/50 relative mt-8 border-t pt-8">
                    <div className="bg-card text-muted-foreground absolute -top-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 px-3 text-[10px] font-bold uppercase tracking-widest">
                      <Camera className="h-3 w-3" /> {t('history.sharedCamera')}
                    </div>
                    <CameraAnalyticsPanel cameraId={selectedEntity.cameraId} />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </MenuRouteGate>
  );
}
