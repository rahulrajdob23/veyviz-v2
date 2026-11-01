'use client';

import { displayResourceName, operatorTerm } from '@veyviz/shared/dist/domain/operator-presentation';

import React, { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import {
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
import { useSearchParams } from 'next/navigation';
import { readIncidentPeriod, type IncidentPeriod } from '@/lib/incident-period';
import { performLogout } from '@/lib/logout';
import { useAgents, useInventoryCameras, useZonesRegistry, useSites } from '@/hooks/use-mock-data';
import type {
  ConversionPoint,
  PanelPoint,
  PatternPoint,
} from '@/components/analytics/analytics-trend-charts';
import {
  type EntryFlowRange,
} from '@/lib/analytics-entry-flow';

// recharts and the per-camera panel are the two heaviest things on this screen and neither can
// draw anything until its history has come back from the server. Deferring them lets the numbers,
// filters and leaderboards paint first, and keeps the charting library out of the server bundle.
const ChartLoading = () => <div className="bg-muted/30 h-full w-full animate-pulse rounded-lg" />;
const CHART_MODULE = () => import('@/components/analytics/analytics-trend-charts');
const EntryFlowChart = dynamic(() => CHART_MODULE().then((m) => m.EntryFlowChart), {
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
import { AccessDeniedState } from '@/components/access-denied-state';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { fetchWsTicket } from '@/lib/ws-ticket';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useLnprStats, useLprVisitSummary } from '@/hooks/use-lnpr';
import {
  ALERTS_NAV_ACCESS,
  canAccessAdminDrawingTools,
  hasAccess,
  hasDirectAccess,
} from '@/lib/access-control';
import { ALERT_CATEGORIES, alertCategoryLabelKey, type AlertCategory } from '@/lib/alert-taxonomy';
import { buildAnalyticsCameraUnitHistoryId } from '@/lib/dashboard-camera-identity';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import type { Route } from 'next';
import type { AnalyticsCalibrationCorrelation } from '@veyviz/shared';
import { OperatorFactsPanel } from '@/components/analytics/operator-facts-panel';
import { useAnalyticsTrends } from '@/hooks/use-analytics-trends';
import { useDashboardStatsStream } from '@/hooks/use-dashboard-stats-stream';
import { operatorReadingPolicy } from '@/lib/operator-reading-cache';
import { OccupancyCorrection } from '@/components/analytics/occupancy-correction';
import { useOperatorFacts } from '@/hooks/use-operator-facts';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import {
  formatAnalyticsCoverage,
  formatAnalyticsValue,
  getAnalyticsCopy,
  interpolateAnalyticsCopy,
} from '@/i18n/messages/analytics';
import {
  beginAnalyticsRefresh,
  settleAnalyticsRefresh,
  buildAnalyticsFloorOptions,
  isCurrentAnalyticsRefresh,
  type AnalyticsRefreshCursor,
} from '@/lib/analytics-refresh-scope';
import { resolveCrossingMeasurement } from '@/lib/legacy-analytics-measurements';

import { namedInfrastructureGroups, QueueResourceFilters, type InfrastructureAlertGroup } from './queue-resource-filters';

const ANALYTICS_WS_URL = resolveWebSocketUrl(
  process.env.NEXT_PUBLIC_OCCUPANCY_WS ?? process.env.NEXT_PUBLIC_ALERTS_WS,
  '/ws/alerts',
);

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(' ');
}

type AlertCategoryFilter = 'all' | AlertCategory;

const ALERT_CATEGORY_FILTERS: AlertCategoryFilter[] = ['all', ...ALERT_CATEGORIES];
const DAY_MS = 24 * 60 * 60 * 1000;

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

class HttpStatusError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

function isForbiddenError(error: unknown): boolean {
  return error instanceof HttpStatusError && (error.status === 401 || error.status === 403 || error.status === 409);
}

/* ── Types ─────────────────────────────────────────────────────────────── */
type GlobalKpis = {
  directAreaReadings: {
    configured: number | null;
    available: number | null;
    unavailable: number | null;
    stores: ReadingCoverage;
    commonAreas: ReadingCoverage;
  };
};

type ReadingCoverage = {
  configured: number | null;
  available: number | null;
  unavailable: number | null;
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
  queueDepth?: number | null;
  directReading?: number | null;
  subjectCount?: number | null;
};

type QueueBreachesData = {
  quality?: {
    status: 'available' | 'incomplete';
    reason?: 'unclassified_incidents_present';
    knownCountsOnly: boolean;
    unclassifiedDetectionTotal: number;
    unclassifiedIncidentTotal: number;
    source: 'alerts.incidents.queue.v1';
    revisionBasis: 'alerts.incidents.changes.page.v2';
    throughRevision: number;
  };
  total: number;
  detectionTotal: number;
  newTotal: number;
  ongoingTotal: number;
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
  detectionTotal: 0,
  newTotal: 0,
  ongoingTotal: 0,
  openTotal: 0,
  byFloor: [],
  byZone: [],
  byCamera: [],
  byRule: [],
  items: [],
};

type LeaderboardItem = {
  name: string;
  value: number | null;
  unit: 'percent' | 'crossings' | 'people' | 'minutes';
};
type Leaderboards = {
  topStores: LeaderboardItem[];
  directAreaReadings: LeaderboardItem[];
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
  storeEntries: number | null;
  directReading: number | null;
  dwellMinutes: number | null;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};
type PassageRow = {
  id: string;
  name: string;
  floor: string;
  entries: number | null;
  exits: number | null;
  entriesPerHour: number | null;
  peakHour: string | null;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};
type PerimeterRow = {
  id: string;
  name: string;
  floor: string;
  directReading: number | null;
  dwellMinutes: number | null;
  type: string;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
};
type DirectoryData = { stores: StoreRow[]; passages: PassageRow[]; perimeters: PerimeterRow[] };

type SelectedEntity = {
  id?: string;
  name?: string;
  floor?: string;
  cameraId?: string;
  calibrationCorrelation?: AnalyticsCalibrationCorrelation | null;
} & Record<string, unknown>;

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
async function fetchWithAuth<T>(path: string, isCurrent: () => boolean): Promise<T> {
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
  if (response.status === 401 && typeof window !== 'undefined' && isCurrent()) {
    void performLogout({ preserveTaxonomyDraft: true });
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

const nullableNonNegative = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;

function normalizeReadingCoverage(value: unknown): ReadingCoverage {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    configured: nullableNonNegative(source.configured),
    available: nullableNonNegative(source.available),
    unavailable: nullableNonNegative(source.unavailable),
  };
}

function normalizeGlobalKpis(value: unknown): GlobalKpis {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const direct =
    source.directAreaReadings && typeof source.directAreaReadings === 'object'
      ? (source.directAreaReadings as Record<string, unknown>)
      : {};
  return {
    directAreaReadings: {
      ...normalizeReadingCoverage(direct),
      stores: normalizeReadingCoverage(direct.stores),
      commonAreas: normalizeReadingCoverage(direct.commonAreas),
    },
  };
}

const addTrimmedQueryParam = (params: URLSearchParams, key: string, value: string | undefined) => {
  const trimmed = value?.trim();
  if (trimmed) {
    params.set(key, trimmed);
  }
};

function normalizeQueueBreachesData(value: QueueBreachesData): QueueBreachesData {
  return {
    ...(value.quality ? { quality: value.quality } : {}),
    total: Number.isFinite(value.total) ? value.total : 0,
    detectionTotal: Number.isFinite(value.detectionTotal) ? value.detectionTotal : 0,
    newTotal: Number.isFinite(value.newTotal) ? value.newTotal : 0,
    ongoingTotal: Number.isFinite(value.ongoingTotal) ? value.ongoingTotal : 0,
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
  onClick: React.MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="border-border/60 hover:bg-muted/40 flex w-full flex-col gap-3 rounded-xl border p-4 text-start transition-colors"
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
  const query = useSearchParams();
  const copy = getAnalyticsCopy(useLocale());
  const selection = readIncidentPeriod(query);
  if (selection.status === 'pending') {
    return <MenuRouteGate menuId="analytics"><p role="status" className="p-6">{copy.page.incidentPeriod.pending}</p></MenuRouteGate>;
  }
  if (selection.status === 'invalid') {
    return <MenuRouteGate menuId="analytics"><p role="alert" className="p-6">{copy.page.incidentPeriod.invalid}</p></MenuRouteGate>;
  }
  return <AnalyticsContent fixedPeriod={selection.status === 'fixed' ? selection.period : undefined} />;
}

function AnalyticsContent({ fixedPeriod }: { fixedPeriod?: IncidentPeriod }) {
  const locale = useLocale();
  const analyticsCopy = getAnalyticsCopy(locale);
  const isArabic = locale.toLowerCase().startsWith('ar');
  const tLpr = useTranslations('dashboard.lprSummary');
  const tQueueBreaches = useTranslations('analytics.queueBreaches');
  const t = useTranslations('analytics.page');
  // The three alert-category words are owned by the dashboard catalog, so Alerts, Settings and this
  // screen cannot drift into three different words for the same three things.
  const tDashboard = useTranslations('dashboard');
  const tEntryFlow = useTranslations('analytics.entryFlow');
  const tRecorded = useTranslations('analytics.operatorFacts');
  const tPanelHeader = useTranslations('analytics.cameraPanel.header');
  const menuConfig = useMenuConfig();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canReadAgents = hasAccess(access, { any: ['topology.agents.read'] });
  const canReadCameras = hasAccess(access, { any: ['camera.registry.read'] });
  const canReadAnalyticsMeasurements = hasAccess(access, { any: ['analytics.perimeters.read'] });
  const canUseAnalyticsRealtime = hasDirectAccess(access, { any: ['ws.tickets.execute'] });
  const canOpenAlerts = menuConfig.topLevel.alerts && hasAccess(access, ALERTS_NAV_ACCESS);
  const canShowLprSummary = menuConfig.topLevel.analytics && menuConfig.topLevel.lnpr;
  const { agents, loading: agentsLoading, error: agentsError, stale: agentsStale } = useAgents({ enabled: !accessLoading && canReadAgents });
  // Registry streamStatus is a placeholder, so metadata-only rows show unknown health.
  const { cameras: inventoryCameras, loading: camerasLoading, error: camerasError, stale: camerasStale } = useInventoryCameras({
    enabled: !accessLoading && canReadCameras,
    includeLiveStatus: false,
  });
  const { siteId: selectedSiteId } = useGlobalSiteScope();
  const cameras = useMemo(
    () =>
      !accessLoading && canReadCameras
        ? inventoryCameras.filter(
            (camera) =>
              camera.permitted !== false && (!selectedSiteId || selectedSiteId === 'all' || camera.site === selectedSiteId),
          )
        : [],
    [accessLoading, canReadCameras, inventoryCameras, selectedSiteId],
  );
  const queueCameras = camerasLoading || camerasError || camerasStale ? [] : cameras;
  const zoneRegistry = useZonesRegistry();
  const siteRegistry = useSites({ enabled: !accessLoading && canReadAgents });
  const authorizedFloors = agentsLoading || agentsError || agentsStale ? [] : agents.filter((agent) => selectedSiteId === 'all' || agent.siteId === selectedSiteId);
  const authorizedZones = zoneRegistry.loading || zoneRegistry.error || zoneRegistry.stale ? [] : zoneRegistry.zones.filter((zone) => authorizedFloors.some((floor) => floor.id === zone.floorId));
  const operatorFactsSiteId = selectedSiteId === 'all' ? null : selectedSiteId;
  const {
    facts: operatorFacts,
    loading: operatorFactsLoading,
    error: operatorFactsError,
    refetch: refetchOperatorFacts,
    authenticatedScope: operatorFactsScope,
  } = useOperatorFacts(operatorFactsSiteId, operatorReadingPolicy(access), access?.tenant?.realm);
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
  const canStreamCurrentAreas = !accessLoading && canUseAnalyticsRealtime && allowedSections.globalKpis &&
    Boolean(operatorFactsSiteId && (access?.runtimeCapabilities?.dashboardStatsSiteId === operatorFactsSiteId ||
      access?.runtimeCapabilities?.dashboardStatsAllAuthorizedSites === true));
  const areaStream = useDashboardStatsStream(
    canStreamCurrentAreas ? operatorFactsSiteId : null,
    { mode: 'rolling', durationMs: 60 * 60 * 1000 },
    'areas-current', operatorReadingPolicy(access), access?.tenant?.realm,
  );
  const areaSignal = useRef<{ selectionKey: string | null; generation: number }>({ selectionKey: null, generation: 0 });
  useEffect(() => {
    if (areaSignal.current.selectionKey !== areaStream.selectionKey)
      areaSignal.current = { selectionKey: areaStream.selectionKey, generation: 0 };
    const next = areaStream.changeGeneration ?? 0;
    if (next <= areaSignal.current.generation) return;
    areaSignal.current.generation = next;
    if (canStreamCurrentAreas && areaStream.siteId === operatorFactsSiteId && areaStream.data && document.visibilityState === 'visible') void refetchOperatorFacts();
  }, [areaStream.selectionKey, areaStream.changeGeneration, areaStream.siteId, areaStream.data, canStreamCurrentAreas, operatorFactsSiteId, refetchOperatorFacts]);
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
  const [timeRange, setTimeRange] = useState<EntryFlowRange>('Day');
  const selectedEntryFlowRange =
    timeRange === 'Day'
      ? tEntryFlow('ranges.day')
      : timeRange === 'Week'
        ? tEntryFlow('ranges.week')
        : tEntryFlow('ranges.month');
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
  const panelRefreshCursorRef = useRef<AnalyticsRefreshCursor>({ requestId: 0, selectionKey: null });
  const resetPanel = () => {
    panelRefreshCursorRef.current.requestId += 1;
    panelRefreshCursorRef.current.selectionKey = null;
    setPanelTrendData([]);
    setPanelPatternData([]);
    setPanelAccessDenied(false);
    setPanelLoadFailed(false);
    setIsPanelLoading(false);
  };
  const closeEntity = () => {
    resetPanel();
    setSelectedEntity(null);
  };
  const drilldownOpenerRef = useRef<HTMLElement | null>(null);
  const drilldownCloseRef = useRef<HTMLButtonElement | null>(null);
  const openEntity = (entity: SelectedEntity, opener: HTMLElement) => {
    resetPanel();
    drilldownOpenerRef.current = opener;
    setSelectedEntity(entity);
  };
  useEffect(() => {
    if (selectedEntity) {
      drilldownCloseRef.current?.focus({ preventScroll: true });
    } else if (drilldownOpenerRef.current?.isConnected) {
      drilldownOpenerRef.current.focus({ preventScroll: true });
    }
  }, [selectedEntity]);
  useEffect(() => {
    if (
      selectedEntity?.type === 'camera' &&
      !cameras.some((camera) => camera.id === selectedEntity.id)
    ) {
      closeEntity();
    }
  }, [cameras, selectedEntity]);

  // ─── Data State ─────────────────────────────────────────────────────
  const [isLoading, setIsLoading] = useState(true);
  const [isPanelLoading, setIsPanelLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [panelAccessDenied, setPanelAccessDenied] = useState(false);
  const [panelLoadFailed, setPanelLoadFailed] = useState(false);
  const [sectionVisibility, setSectionVisibility] = useState<AnalyticsSectionVisibility>(
    DEFAULT_SECTION_VISIBILITY,
  );

  const [globalKpis, setGlobalKpis] = useState<GlobalKpis>({
    directAreaReadings: {
      configured: null,
      available: null,
      unavailable: null,
      stores: { configured: null, available: null, unavailable: null },
      commonAreas: { configured: null, available: null, unavailable: null },
    },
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
  const [queueLoadedAt, setQueueLoadedAt] = useState<number | null>(null);
  const [queueBreachError, setQueueBreachError] = useState<string | null>(null);
  const [queueFilterDraft, setQueueFilterDraft] = useState<QueueBreachFilterState>(
    EMPTY_QUEUE_BREACH_FILTERS,
  );
  const [queueFilterApplied, setQueueFilterApplied] = useState<QueueBreachFilterState>(
    EMPTY_QUEUE_BREACH_FILTERS,
  );
  useEffect(() => {
    setSelectedFloor('All Floors');
    setQueueFilterDraft(EMPTY_QUEUE_BREACH_FILTERS);
    setQueueFilterApplied(EMPTY_QUEUE_BREACH_FILTERS);
    closeEntity();
  }, [selectedSiteId]);
  const visibleAlertsByFloor = useMemo(
    () => namedInfrastructureGroups(infrastructure.alertsByFloor, alertCategoryFilter, authorizedFloors.map((floor) => ({
      ...floor, context: siteRegistry.loading || siteRegistry.error || siteRegistry.stale ? undefined : siteRegistry.sites.find((site) => site.id === floor.siteId)?.name,
    })), 'floor', locale),
    [alertCategoryFilter, infrastructure.alertsByFloor, authorizedFloors, locale, siteRegistry],
  );
  const visibleAlertsByZone = useMemo(
    () => namedInfrastructureGroups(infrastructure.alertsByZone, alertCategoryFilter, authorizedZones.map((zone) => ({
      ...zone, context: authorizedFloors.find((floor) => floor.id === zone.floorId)?.name,
    })), 'zone', locale),
    [alertCategoryFilter, infrastructure.alertsByZone, authorizedZones, authorizedFloors, locale],
  );
  const activeInfrastructureAlertGroups: InfrastructureAlertGroup[] =
    alertViewType === 'floor' ? visibleAlertsByFloor : visibleAlertsByZone;
  const [conversionData, setConversionData] = useState<ConversionPoint[]>([]);
  const [leaderboards, setLeaderboards] = useState<Leaderboards>({
    topStores: [],
    directAreaReadings: [],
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

  const dashboardRefreshCursorRef = useRef<AnalyticsRefreshCursor>({
    requestId: 0,
    selectionKey: null,
  });
  const conversionRefreshCursorRef = useRef<AnalyticsRefreshCursor>({
    requestId: 0,
    selectionKey: null,
  });
  const queueRefreshCursorRef = useRef<AnalyticsRefreshCursor>({ requestId: 0, selectionKey: null });

  // ─── Floor filter options (MUST be declared before any ref sync or callback) ──
  const floorOptions = buildAnalyticsFloorOptions(authorizedFloors.map((agent) => ({
    id: agent.id, name: displayResourceName(agent.name, 'floor', locale),
  })));
  const agentIdForFilter = selectedFloor === 'All Floors' ? undefined : selectedFloor;
  const trends = useAnalyticsTrends({ siteId: operatorFactsSiteId, agentId: agentIdForFilter,
    range: timeRange, locale, tenantId: access?.tenant?.realm,
    accessPolicy: operatorReadingPolicy(access), enabled: !accessLoading && allowedSections.trends });
  const { recordedActivity, trendData: displayedTrendData, refetch: refetchTrends } = trends;
  const recordedHistory = recordedActivity?.status === 'available';
  const lprRangeFilter = useMemo(() => resolveAnalyticsLprRange(timeRange), [timeRange]);
  const incidentRange = fixedPeriod ?? lprRangeFilter;
  const alertsSearch = new URLSearchParams({
    view: 'incidents',
    timeBasis: 'detection_event_time',
    from: String(incidentRange.from),
    to: String(incidentRange.to),
    category: alertCategoryFilter,
  });
  if (operatorFactsSiteId) alertsSearch.set('siteId', operatorFactsSiteId);
  if (agentIdForFilter) alertsSearch.set('floorId', agentIdForFilter);
  const queueCameraOptions = useMemo(
    () =>
      queueCameras.reduce<Array<{ id: string; name: string }>>((items, camera) => {
        if (agentIdForFilter && camera.agentId !== agentIdForFilter) {
          return items;
        }
        const id = camera.id;
        if (!id) {
          return items;
        }
        items.push({
          id,
          name: [displayResourceName(camera.name, 'camera', locale), camera.floorLabel, camera.zoneLabel].filter(Boolean).join(' · '),
        });
        return items;
      }, []),
    [agentIdForFilter, queueCameras, locale],
  );
  const queueBreachesQuery = useMemo(() => {
    const params = new URLSearchParams();
    params.set('from', String(incidentRange.from));
    params.set('to', String(incidentRange.to));
    if (agentIdForFilter) {
      params.set('agentId', agentIdForFilter);
      params.set('floorId', agentIdForFilter);
    }
    addTrimmedQueryParam(params, 'siteId', operatorFactsSiteId || '');
    addTrimmedQueryParam(params, 'zoneId', queueFilterApplied.zoneId);
    addTrimmedQueryParam(params, 'cameraId', queueFilterApplied.cameraId);
    addTrimmedQueryParam(params, 'ruleIntent', queueFilterApplied.ruleIntent);
    addTrimmedQueryParam(params, 'ruleId', queueFilterApplied.ruleId);
    addTrimmedQueryParam(params, 'geometryId', queueFilterApplied.geometryId);
    addTrimmedQueryParam(params, 'calibrationVersion', queueFilterApplied.calibrationVersion);
    return params.toString();
  }, [
    agentIdForFilter,
    operatorFactsSiteId,
    incidentRange.from,
    incidentRange.to,
    queueFilterApplied.calibrationVersion,
    queueFilterApplied.cameraId,
    queueFilterApplied.geometryId,
    queueFilterApplied.ruleId,
    queueFilterApplied.ruleIntent,
    queueFilterApplied.zoneId,
  ]);
  const lprAnalyticsFilters = useMemo(
    () => ({
      enabled: canShowLprSummary,
      siteId: operatorFactsSiteId ?? undefined,
      page: 1,
      limit: 1,
      agentId: agentIdForFilter,
      from: lprRangeFilter.from,
      to: lprRangeFilter.to,
    }),
    [agentIdForFilter, canShowLprSummary, operatorFactsSiteId, lprRangeFilter.from, lprRangeFilter.to],
  );
  const lprStats = useLnprStats(lprAnalyticsFilters);
  const lprVisitSummary = useLprVisitSummary(lprAnalyticsFilters);
  const lprSummaryLoading = lprStats.loading || lprVisitSummary.loading;

  const [sectionWarnings, setSectionWarnings] = useState<string[]>([]);
  const sectionLoadedAt = useRef<Partial<Record<keyof AnalyticsSectionVisibility, number>>>({});
  const dashboardScope = JSON.stringify([operatorFactsScope, operatorReadingPolicy(access), access?.tenant?.realm,
    operatorFactsSiteId, agentIdForFilter, timeRange, fixedPeriod?.from, fixedPeriod?.to, allowedSections]);
  const scopeRef = useRef(dashboardScope);
  const [renderedScope, setRenderedScope] = useState<string | null>(null);
  if (scopeRef.current !== dashboardScope) {
    scopeRef.current = dashboardScope;
    dashboardRefreshCursorRef.current.requestId++;
    dashboardRefreshCursorRef.current.selectionKey = null;
    queueRefreshCursorRef.current.requestId++;
    conversionRefreshCursorRef.current.requestId++;
    panelRefreshCursorRef.current.requestId++;
  }


  // ─── Fetch dashboard data ─────────────────────────────────────────────
  const fetchDashboard = useCallback(async () => {
    if (accessLoading || !access) return;
    const refreshToken = beginAnalyticsRefresh(dashboardRefreshCursorRef.current, {
      agentId: agentIdForFilter,
      range: dashboardScope,
    });
    setIsLoading(true);
    setError(null);
    setAccessDenied(false);
    setSectionWarnings([]);
    if (refreshToken.selectionChanged) {
      sectionLoadedAt.current = {};
      // A value fetched for one floor or time range must never remain visible under another
      // selection. Empty values also make a failed refresh visibly unavailable instead of
      // presenting the previous selection as if it were the requested one.
      setGlobalKpis({
        directAreaReadings: {
          configured: null,
          available: null,
          unavailable: null,
          stores: { configured: null, available: null, unavailable: null },
          commonAreas: { configured: null, available: null, unavailable: null },
        },
      });
      setInfrastructure({
        floors: 0,
        stores: 0,
        storesPerFloor: 0,
        alertsByFloor: [],
        alertsByZone: [],
      });
      setLeaderboards({
        topStores: [],
        directAreaReadings: [],
        topPassages: [],
        topDwell: [],
      });
      setHotColdZones({ hot: null, cold: null });
      setDirectoryData({ stores: [], passages: [], perimeters: [] });
      setConversionData([]);
      setSectionVisibility({
        ...allowedSections,
        infrastructure: false,
        trends: allowedSections.trends,
        leaderboards: false,
        hotColdZones: false,
        directory: false,
        conversion: false,
      });
    } else {
      setSectionVisibility((current) => Object.fromEntries(Object.entries(current).map(
        ([key, value]) => [key, value && allowedSections[key as keyof AnalyticsSectionVisibility]],
      )) as AnalyticsSectionVisibility);
    }
    setRenderedScope(dashboardScope);
    try {
      if (!hasAnyPrimaryAnalyticsAccess) {
        setAccessDenied(true);
        setSectionWarnings([]);
        return;
      }
      const scopeParams = new URLSearchParams();
      if (agentIdForFilter) scopeParams.set('agentId', agentIdForFilter);
      if (operatorFactsSiteId) scopeParams.set('siteId', operatorFactsSiteId);
      const scopeQuery = scopeParams.toString();
      const qs = scopeQuery ? `?${scopeQuery}` : '';
      const incidentParams = new URLSearchParams();
      if (agentIdForFilter) incidentParams.set('agentId', agentIdForFilter);
      if (operatorFactsSiteId) incidentParams.set('siteId', operatorFactsSiteId);
      incidentParams.set('from', String(incidentRange.from));
      incidentParams.set('to', String(incidentRange.to));
      const incidentQs = `?${incidentParams.toString()}`;

      const run = async <T,>(key: keyof AnalyticsSectionVisibility, promise: Promise<T | null>,
        apply: (result: PromiseSettledResult<T | null>) => void) => {
        const [result] = await Promise.allSettled([promise]);
        if (!isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) return;
        if (result.status === 'rejected' && result.reason instanceof HttpStatusError && result.reason.status === 401) {
          dashboardRefreshCursorRef.current.requestId++;
          setAccessDenied(true);
          setIsLoading(false);
          return;
        }
        if (result.status === 'rejected' && !isForbiddenError(result.reason) && sectionLoadedAt.current[key]) {
          const labels = { globalKpis: t('sections.globalKpis'), infrastructure: t('sections.infrastructure'),
            leaderboards: t('sections.leaderboards'), hotColdZones: t('sections.hotColdZones'), directory: t('sections.directory') };
          const label = labels[key as keyof typeof labels];
          setSectionWarnings((current) => [...current, `${label} (${t('errors.lastLoaded', {
            time: new Date(sectionLoadedAt.current[key]!).toLocaleString(locale),
          })})`]);
          return;
        }
        if (result.status === 'fulfilled' && result.value) sectionLoadedAt.current[key] = Date.now();
        if (result.status === 'rejected' && isForbiddenError(result.reason)) {
          delete sectionLoadedAt.current[key];
          if (key === 'globalKpis') setGlobalKpis({ directAreaReadings: { configured: null, available: null, unavailable: null,
            stores: { configured: null, available: null, unavailable: null }, commonAreas: { configured: null, available: null, unavailable: null } } });
          if (key === 'infrastructure') setInfrastructure({ floors: 0, stores: 0, storesPerFloor: 0, alertsByFloor: [], alertsByZone: [] });
          if (key === 'leaderboards') setLeaderboards({ topStores: [], directAreaReadings: [], topPassages: [], topDwell: [] });
          if (key === 'hotColdZones') setHotColdZones({ hot: null, cold: null });
          if (key === 'directory') { setDirectoryData({ stores: [], passages: [], perimeters: [] }); setConversionData([]); }
        }
        apply(result);
      };
      await Promise.all([
        run('globalKpis', allowedSections.globalKpis ? fetchWithAuth<GlobalKpis>(`/api/analytics/global-kpis${qs}`, () => isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) : Promise.resolve(null), (globalRes) => {
          const nextVisibility: AnalyticsSectionVisibility = { ...allowedSections };
          const sectionErrors: string[] = [];
      if (!allowedSections.globalKpis) {
        nextVisibility.globalKpis = false;
      } else if (globalRes.status === 'fulfilled' && globalRes.value) {
        setGlobalKpis(normalizeGlobalKpis(globalRes.value));
      } else if (globalRes.status === 'rejected' && isForbiddenError(globalRes.reason)) {
        nextVisibility.globalKpis = false;
      } else {
        setGlobalKpis({
          directAreaReadings: {
            configured: null,
            available: null,
            unavailable: null,
            stores: { configured: null, available: null, unavailable: null },
            commonAreas: { configured: null, available: null, unavailable: null },
          },
        });
        sectionErrors.push(t('sections.globalKpis'));
      }
          setSectionVisibility((current) => ({ ...current, globalKpis: nextVisibility.globalKpis }));
          if (sectionErrors.length) setSectionWarnings((current) => [...current, ...sectionErrors]);
        }),
        run('infrastructure', allowedSections.infrastructure ? fetchWithAuth<Infrastructure>(`/api/analytics/infrastructure${incidentQs}`, () => isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) : Promise.resolve(null), (infraRes) => {
          const nextVisibility: AnalyticsSectionVisibility = { ...allowedSections };
          const sectionErrors: string[] = [];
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
        nextVisibility.infrastructure = false;
        setInfrastructure({
          floors: 0,
          stores: 0,
          storesPerFloor: 0,
          alertsByFloor: [],
          alertsByZone: [],
        });
        sectionErrors.push(t('sections.infrastructure'));
      }
          setSectionVisibility((current) => ({ ...current, infrastructure: nextVisibility.infrastructure }));
          if (sectionErrors.length) setSectionWarnings((current) => [...current, ...sectionErrors]);
        }),
        run('leaderboards', allowedSections.leaderboards ? fetchWithAuth<Leaderboards>(`/api/analytics/leaderboards${qs}`, () => isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) : Promise.resolve(null), (leaderRes) => {
          const nextVisibility: AnalyticsSectionVisibility = { ...allowedSections };
          const sectionErrors: string[] = [];
      if (!allowedSections.leaderboards) {
        nextVisibility.leaderboards = false;
      } else if (leaderRes.status === 'fulfilled' && leaderRes.value) {
        const source = leaderRes.value;
        setLeaderboards({
          topStores: asArray<LeaderboardItem>(source.topStores),
          directAreaReadings: asArray<LeaderboardItem>(source.directAreaReadings),
          topPassages: asArray<LeaderboardItem>(source.topPassages),
          topDwell: asArray<LeaderboardItem>(source.topDwell),
        });
      } else if (leaderRes.status === 'rejected' && isForbiddenError(leaderRes.reason)) {
        nextVisibility.leaderboards = false;
      } else {
        nextVisibility.leaderboards = false;
        setLeaderboards({
          topStores: [],
          directAreaReadings: [],
          topPassages: [],
          topDwell: [],
        });
        sectionErrors.push(t('sections.leaderboards'));
      }
          setSectionVisibility((current) => ({ ...current, leaderboards: nextVisibility.leaderboards }));
          if (sectionErrors.length) setSectionWarnings((current) => [...current, ...sectionErrors]);
        }),
        run('hotColdZones', allowedSections.hotColdZones ? fetchWithAuth<HotColdData>(`/api/analytics/hot-cold-zones${qs}`, () => isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) : Promise.resolve(null), (hotColdRes) => {
          const nextVisibility: AnalyticsSectionVisibility = { ...allowedSections };
          const sectionErrors: string[] = [];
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
        nextVisibility.hotColdZones = false;
        setHotColdZones({ hot: null, cold: null });
        sectionErrors.push(t('sections.hotColdZones'));
      }
          setSectionVisibility((current) => ({ ...current, hotColdZones: nextVisibility.hotColdZones }));
          if (sectionErrors.length) setSectionWarnings((current) => [...current, ...sectionErrors]);
        }),
        run('directory', allowedSections.directory ? fetchWithAuth<DirectoryData>(`/api/analytics/directory${qs}`, () => isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) : Promise.resolve(null), (directoryRes) => {
          const nextVisibility: AnalyticsSectionVisibility = { ...allowedSections };
          const sectionErrors: string[] = [];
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
        nextVisibility.directory = false;
        nextVisibility.conversion = false;
        setDirectoryData({ stores: [], passages: [], perimeters: [] });
        setConversionData([]);
        sectionErrors.push(t('sections.directory'));
      }
          setSectionVisibility((current) => ({ ...current, directory: nextVisibility.directory, conversion: nextVisibility.conversion }));
          if (sectionErrors.length) setSectionWarnings((current) => [...current, ...sectionErrors]);
        })
      ]);
    } catch (err) {
      if (!isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) {
        return;
      }
      if (isForbiddenError(err)) {
        setAccessDenied(true);
        setSectionWarnings([]);
        setError(null);
      } else {
        setError(t('errors.load'));
      }
    } finally {
      if (isCurrentAnalyticsRefresh(dashboardRefreshCursorRef.current, refreshToken)) {
        setIsLoading(false);
      }
    }
  }, [
    access,
    accessLoading,
    agentIdForFilter,
    operatorFactsSiteId,
    fixedPeriod?.from,
    fixedPeriod?.to,
    incidentRange.from,
    incidentRange.to,
    allowedSections,
    hasAnyPrimaryAnalyticsAccess,
    t,
    locale,
    timeRange,
    dashboardScope,
  ]);

  const fetchQueueBreaches = useCallback(async () => {
    if (accessLoading || !access || !allowedSections.infrastructure) {
      return;
    }
    const token = beginAnalyticsRefresh(queueRefreshCursorRef.current, { range: `${dashboardScope}:${queueBreachesQuery}` });
    if (token.selectionChanged) { setQueueBreaches(EMPTY_QUEUE_BREACHES); setQueueLoadedAt(null); }
    setQueueBreachLoading(true);
    setQueueBreachError(null);
    try {
      const suffix = queueBreachesQuery ? `?${queueBreachesQuery}` : '';
      const response = await fetchWithAuth<QueueBreachesData>(
        `/api/analytics/queue-breaches${suffix}`,
        () => isCurrentAnalyticsRefresh(queueRefreshCursorRef.current, token),
      );
      if (isCurrentAnalyticsRefresh(queueRefreshCursorRef.current, token)) {
        setQueueBreaches(normalizeQueueBreachesData(response));
        setQueueLoadedAt(Date.now());
      }
    } catch (queueError) {
      if (!isCurrentAnalyticsRefresh(queueRefreshCursorRef.current, token)) return;
      if (isForbiddenError(queueError)) {
        setQueueBreaches(EMPTY_QUEUE_BREACHES);
        setQueueLoadedAt(null);
        return;
      }
      setQueueBreachError(t('errors.queue'));
    } finally {
      if (isCurrentAnalyticsRefresh(queueRefreshCursorRef.current, token)) setQueueBreachLoading(false);
    }
  }, [access, accessLoading, allowedSections.infrastructure, queueBreachesQuery, t, dashboardScope]);

  // Reset the conversion selectors AND their data when the floor changes: a perimeter id from
  // the previous floor is still a valid-looking id, so the chart would keep querying it and
  // silently show another floor's numbers under this floor's name.
  useEffect(() => {
    setCompareSource(undefined);
    setCompareTarget(undefined);
    setConversionData([]);
  }, [agentIdForFilter, operatorFactsSiteId]);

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

  // Refresh complete endpoint snapshots every 60 seconds. A single realtime item cannot prove
  // coverage for every configured area.
  useEffect(() => {
    const resumeCounts = () => {
      if (document.visibilityState !== 'visible') return;
      void refetchOperatorFacts();
      void refetchTrends();
    };
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void fetchDashboard();
        void fetchQueueBreaches();
        void refetchOperatorFacts();
        void refetchTrends();
      }
    }, 60_000);
    document.addEventListener('visibilitychange', resumeCounts);
    window.addEventListener('online', resumeCounts);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', resumeCounts);
      window.removeEventListener('online', resumeCounts);
    };
  }, [fetchDashboard, fetchQueueBreaches, refetchOperatorFacts, refetchTrends]);

  useEffect(() => {
    if (accessLoading || !canReadAnalyticsMeasurements || !canUseAnalyticsRealtime) return;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let refreshing = false;
    let pendingRefresh = false;
    const refresh = async () => {
      if (disposed || document.visibilityState !== 'visible') return;
      if (refreshing) {
        pendingRefresh = true;
        return;
      }
      refreshing = true;
      pendingRefresh = false;
      try {
        await Promise.allSettled([refetchTrends(), refetchOperatorFacts()]);
      } finally {
        refreshing = false;
        if (!disposed && pendingRefresh) queueRefresh();
      }
    };
    const queueRefresh = () => {
      if (disposed || document.visibilityState !== 'visible') return;
      pendingRefresh = true;
      if (refreshing || refreshTimer) return;
      // Coalesce camera notices into complete snapshots instead of one REST fanout per measurement.
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        void refresh();
      }, 250);
    };
    const connect = async () => {
      if (disposed) return;
      const ticket = await fetchWsTicket('analytics');
      if (disposed) return;
      if (!ticket) {
        retryTimer = setTimeout(() => { void connect(); }, 5000);
        return;
      }
      socket = new WebSocket(ANALYTICS_WS_URL, [`ticket.${ticket}`]);
      socket.onopen = refresh;
      socket.onmessage = (event) => {
        try {
          const notice = JSON.parse(String(event.data));
          if (notice.kind === 'analytics_update' && typeof notice.cameraId === 'string' &&
              cameras.some((camera) => camera.id === notice.cameraId && (!agentIdForFilter || camera.agentId === agentIdForFilter))) {
            queueRefresh();
          }
        } catch { /* ignore invalid notices */ }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        if (!disposed) retryTimer = setTimeout(() => { void connect(); }, 5000);
      };
    };
    void connect();
    return () => {
      disposed = true;
      pendingRefresh = false;
      if (refreshTimer) clearTimeout(refreshTimer);
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
      }
      socket?.close();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [accessLoading, canReadAnalyticsMeasurements, canUseAnalyticsRealtime, refetchTrends, refetchOperatorFacts, cameras, agentIdForFilter]);

  // ─── Fetch conversion data ─────────────────────────────────────────────
  useEffect(() => {
    const refreshToken = beginAnalyticsRefresh(conversionRefreshCursorRef.current, {
      agentId: `${compareSource ?? 'none'}:${compareTarget ?? 'none'}`,
      range: `${dashboardScope}:${timeRange}`,
    });
    if (
      !allowedSections.conversion ||
      !sectionVisibility.conversion ||
      !compareSource ||
      !compareTarget
    ) {
      setConversionData([]);
      return;
    }
    setConversionData([]);
    const fetchConversion = async () => {
      try {
        const resp = await fetchWithAuth<{ data: ConversionPoint[] }>(
          `/api/analytics/conversion?sourceId=${encodeURIComponent(compareSource)}&targetId=${encodeURIComponent(compareTarget)}&range=${timeRange.toLowerCase()}`,
          () => isCurrentAnalyticsRefresh(conversionRefreshCursorRef.current, refreshToken),
        );
        if (!isCurrentAnalyticsRefresh(conversionRefreshCursorRef.current, refreshToken)) {
          return;
        }
        const safeItems = asArray<ConversionPoint>((resp as { data?: unknown }).data);
        setSectionVisibility((prev) => ({ ...prev, conversion: true }));
        setConversionData(safeItems);
      } catch (conversionError) {
        if (!isCurrentAnalyticsRefresh(conversionRefreshCursorRef.current, refreshToken)) {
          return;
        }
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
    dashboardScope,
  ]);

  // ─── Fetch slide-over panel data ──────────────────────────────────────
  useEffect(() => {
    const refreshToken = beginAnalyticsRefresh(panelRefreshCursorRef.current, {
      agentId: selectedEntity ? JSON.stringify([selectedSiteId, selectedEntity.type, selectedEntity.id, selectedEntity.cameraId]) : 'closed',
      range: `${dashboardScope}:${drillDownRange}`,
    });
    const invalidate = () => { panelRefreshCursorRef.current.requestId += 1; };
    setPanelTrendData([]);
    setPanelPatternData([]);
    setPanelLoadFailed(false);
    setIsPanelLoading(false);
    if (!selectedEntity) return invalidate;
    if (!allowedSections.history) {
      setPanelAccessDenied(true);
      setPanelTrendData([]);
      setPanelPatternData([]);
      return invalidate;
    }
    const selectedType = typeof selectedEntity.type === 'string' ? selectedEntity.type : 'unit';
    const unitId = selectedType === 'camera'
      ? buildAnalyticsCameraUnitHistoryId(selectedEntity)
      : selectedEntity.id;
    if (typeof unitId !== 'string' || unitId.trim().length === 0) {
      setPanelLoadFailed(true);
      return invalidate;
    }
    setIsPanelLoading(true);
    setPanelAccessDenied(false);
    void settleAnalyticsRefresh(
      panelRefreshCursorRef.current,
      refreshToken,
      () => fetchWithAuth<{ trendData: PanelPoint[]; patternData: PatternPoint[] }>(
        `/api/analytics/units/${encodeURIComponent(unitId)}/history?range=${drillDownRange.toLowerCase()}&type=${selectedType}`,
        () => isCurrentAnalyticsRefresh(panelRefreshCursorRef.current, refreshToken),
      ),
      { success: (resp) => {
        setPanelTrendData(asArray<PanelPoint>((resp as { trendData?: unknown }).trendData));
        setPanelPatternData(asArray<PatternPoint>((resp as { patternData?: unknown }).patternData));
        setSectionVisibility((prev) => ({ ...prev, history: true }));
      }, error: (panelError) => {
        if (isForbiddenError(panelError)) {
          setPanelAccessDenied(true);
          setSectionVisibility((prev) => ({ ...prev, history: false }));
        } else {
          setPanelLoadFailed(true);
        }
        setPanelTrendData([]);
        setPanelPatternData([]);
      }, finally: () => setIsPanelLoading(false) },
    );
    return invalidate;
  }, [allowedSections.history, selectedEntity, drillDownRange, selectedSiteId, dashboardScope]);

  // ─── Selectors for Conversion Engine ──────────────────────────────────
  const passageOptions = useMemo(
    () => directoryData.passages.map((p) => ({ id: p.id, name: p.name })),
    [directoryData.passages],
  );
  const storeOptions = useMemo(
    () => directoryData.stores.map((s) => ({ id: s.id, name: s.name })),
    [directoryData.stores],
  );
  const activeLeaderboardItems =
    leaderboardTab === 'conversion'
      ? leaderboards.topStores
      : leaderboardTab === 'direct'
        ? leaderboards.directAreaReadings
        : leaderboardTab === 'flow'
          ? leaderboards.topPassages
          : leaderboards.topDwell;
  const activeLeaderboardLabel =
    leaderboardTab === 'conversion'
      ? analyticsCopy.leaderboards.labels.conversion
      : leaderboardTab === 'direct'
        ? analyticsCopy.leaderboards.labels.direct
        : leaderboardTab === 'flow'
          ? analyticsCopy.leaderboards.labels.flow
          : analyticsCopy.leaderboards.labels.dwell;
  const formatLeaderboardValue = (item: LeaderboardItem) => {
    const value = formatAnalyticsValue(item.value, locale);
    if (item.value === null || !Number.isFinite(item.value)) return value;
    if (item.unit === 'percent') return `${value}%`;
    if (item.unit === 'minutes') return `${value} ${analyticsCopy.common.minutesShort}`;
    return value;
  };
  const formatMinutes = (value: number | null | undefined) => {
    if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
      return analyticsCopy.common.unavailable;
    }
    return `${formatAnalyticsValue(value, locale)} ${analyticsCopy.common.minutesShort}`;
  };
  const observedEntryValues = panelTrendData
    .map((point) => point.entries)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  const observedEntries =
    observedEntryValues.length > 0
      ? observedEntryValues.reduce((sum, value) => sum + value, 0)
      : null;
  const observedDirectPeaks = panelTrendData
    .map((point) => point.peakDirectReading)
    .filter((value): value is number => value !== null && Number.isFinite(value));
  const peakDirectReading =
    observedDirectPeaks.length > 0 ? Math.max(...observedDirectPeaks) : null;
  const showsSampledHistory =
    sectionVisibility.trends ||
    sectionVisibility.leaderboards ||
    sectionVisibility.hotColdZones ||
    sectionVisibility.directory ||
    sectionVisibility.conversion ||
    sectionVisibility.history;

  // ─── Labels ────────────────────────────────────────────────────────────
  // `timeRange`, `drillDownRange` and `selectedFloor` are the values the queries are built from, so
  // they are left exactly as they were; only the word on the control changes.
  const rangeLabel = (range: string) => t(`ranges.${range.toLowerCase()}`);
  const floorLabel = (floor: string) => (floor === 'All Floors' ? t('filters.allFloors') : floor);

  // ─── Render ────────────────────────────────────────────────────────────
  if (accessLoading || !access || renderedScope !== dashboardScope) return null;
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
              <h1 className="text-foreground text-lg font-bold tracking-tight">
                {analyticsCopy.page.title}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              {isLoading && (
                <RefreshCw size={16} className="animate-spin text-cyan-500 dark:text-cyan-400" />
              )}

              {/* Range Toggle */}
              <div className="border-border bg-muted flex w-full items-center rounded-lg border p-1 sm:w-auto">
                {(['Day', 'Week', 'Month'] as const).map((r) => (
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
                  void refetchOperatorFacts();
                  void refetchTrends();
                }}
                disabled={isLoading}
                className="border-border bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all disabled:opacity-50 sm:w-auto"
              >
                <RefreshCw size={13} className={isLoading ? 'animate-spin' : ''} />
                {analyticsCopy.page.refresh}
              </button>
            </div>
          </div>
        </header>

        {/* ─── Scrollable Dashboard ─────────────────────────────── */}
        <div className="relative flex-1 overflow-y-auto p-4 sm:p-6">
          <div
            className={cn(
              'mx-auto max-w-[1600px] space-y-6 transition-opacity duration-500',
              'opacity-100',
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

            {sectionVisibility.globalKpis ? (
              <OperatorFactsPanel
                siteId={operatorFactsSiteId}
                facts={operatorFacts}
                loading={operatorFactsLoading}
                error={operatorFactsError}
                recordedActivity={recordedActivity}
                recordedRange={timeRange}
                expectedTenantId={access?.tenant?.realm ?? operatorFacts?.tenantId}
                readingScope={operatorFactsScope}
                accessPolicy={operatorReadingPolicy(access)}
              />
            ) : null}

            {operatorFacts &&
            canAccessAdminDrawingTools(access) &&
            hasAccess(access, { any: ['topology.polygons.write'] }) ? (
              <OccupancyCorrection
                key={operatorFacts.siteId}
                facts={operatorFacts}
                onSaved={() => {
                  void refetchOperatorFacts();
                }}
              />
            ) : null}

            {showsSampledHistory ? (
              <div
                data-testid="analytics-sampled-history-notice"
                className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs leading-relaxed text-amber-700 dark:text-amber-300"
              >
                {analyticsCopy.measurementTrust.sampledNotice}
              </div>
            ) : null}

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
                      {agentIdForFilter
                        ? displayResourceName(agents.find((agent) => agent.id === agentIdForFilter)?.name, 'floor', locale)
                        : tLpr('scopeAll')}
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
                    {!floorOptions.some((floor) => floor.value === selectedFloor)
                      ? <option value={selectedFloor} disabled>{displayResourceName(undefined, 'floor', locale)}</option> : null}
                    {floorOptions.map((floor) => (
                      <option key={floor.value} value={floor.value}>
                        {floorLabel(floor.label)}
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
                      key={f.value}
                      onClick={() => setSelectedFloor(f.value)}
                      className={cn(
                        'rounded-md px-3 py-1.5 text-xs font-bold transition-all',
                        selectedFloor === f.value
                          ? 'bg-cyan-600 text-white shadow-sm'
                          : 'text-muted-foreground hover:text-foreground hover:bg-muted',
                      )}
                    >
                      {floorLabel(f.label)}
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
                  {fixedPeriod && (
                    <p className="text-muted-foreground w-full text-xs"><bdi>{interpolateAnalyticsCopy(analyticsCopy.page.incidentPeriod.fixed, {
                      from: new Date(fixedPeriod.from).toISOString(),
                      to: new Date(fixedPeriod.to).toISOString(),
                      site: operatorFactsSiteId ?? analyticsCopy.page.incidentPeriod.allSites,
                    })}</bdi></p>
                  )}
                  <div className="flex w-full flex-wrap items-center gap-3 rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-1.5 xl:w-auto">
                    <AlertTriangle size={16} className="text-rose-500 dark:text-rose-400" />
                    <span className="text-xs font-bold text-rose-500 dark:text-rose-400">
                      {t('infrastructure.alerts')}
                    </span>
                    {canOpenAlerts && (
                      <Link
                        href={`/alerts?${alertsSearch}` as Route}
                        className="text-xs font-semibold underline underline-offset-4"
                        title={t('infrastructure.openAlertsHint')}
                      >
                        {t('infrastructure.openAlerts')}
                      </Link>
                    )}
                    <div className="bg-muted ms-2 flex items-center rounded p-0.5">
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
                    <div className="bg-muted ms-2 flex items-center rounded p-0.5">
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
                      <span className="text-foreground hidden whitespace-pre-wrap text-xs font-bold xl:block xl:min-w-[100px] xl:text-end">
                        {`${tDashboard(alertCategoryLabelKey(alertCategoryFilter))} · ${
                          activeInfrastructureAlertGroups
                            .map((a) => `${a.name} (${a.count})`)
                            .join(', ') || t('infrastructure.none')
                        }`}
                      </span>
                    </div>
                    {canOpenAlerts && (
                      <p className="text-muted-foreground w-full text-xs">
                        {t('infrastructure.openAlertsHint')}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {sectionVisibility.infrastructure && (
              <div className="bg-card border-border rounded-xl border p-5">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                  <div>
                    <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.24em]">
                      {analyticsCopy.queue.eyebrow}
                    </div>
                    <h3 className="text-foreground mt-1 text-lg font-bold">
                      {tQueueBreaches('title')}
                    </h3>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {analyticsCopy.queue.description}
                    </p>
                    {queueBreaches.quality && (queueBreaches.quality.status !== 'available' || queueBreaches.quality.knownCountsOnly !== false) && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300" role="status">{t('queue.knownCountsOnly')}</p>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 xl:min-w-[520px] xl:grid-cols-4">
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.total')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueLoadedAt === null ? analyticsCopy.common.unavailable : queueBreaches.total.toLocaleString()}
                      </div>
                      {!queueBreachLoading && queueLoadedAt !== null && (
                        <div className="text-muted-foreground mt-1 text-[10px]">
                          {t('queue.newAndOngoing', {
                            newCount: queueBreaches.newTotal,
                            ongoingCount: queueBreaches.ongoingTotal,
                          })}
                        </div>
                      )}
                    </div>
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.detections')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueLoadedAt === null ? analyticsCopy.common.unavailable : queueBreaches.detectionTotal.toLocaleString()}
                      </div>
                    </div>
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.cameras')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueLoadedAt === null ? analyticsCopy.common.unavailable : queueBreaches.byCamera.length}
                      </div>
                    </div>
                    <div className="border-border/60 bg-muted/20 rounded-lg border p-3">
                      <div className="text-muted-foreground text-[10px] font-semibold uppercase tracking-[0.2em]">
                        {t('queue.rules')}
                      </div>
                      <div className="text-foreground mt-1 text-2xl font-semibold tabular-nums">
                        {queueBreachLoading ? '...' : queueLoadedAt === null ? analyticsCopy.common.unavailable : queueBreaches.byRule.length}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-border/60 mt-4 grid gap-3 border-t pt-4 md:grid-cols-2 xl:grid-cols-5">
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
                      {queueFilterDraft.cameraId && !queueCameraOptions.some((camera) => camera.id === queueFilterDraft.cameraId)
                        ? <option value={queueFilterDraft.cameraId} disabled>{displayResourceName(undefined, 'camera', locale)}</option> : null}
                      {queueCameraOptions.map((camera) => (
                        <option key={camera.id} value={camera.id}>
                          {camera.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <QueueResourceFilters filters={queueFilterDraft} cameras={queueCameras}
                    floors={authorizedFloors.filter((floor) => !agentIdForFilter || floor.id === agentIdForFilter)}
                    onChange={(key, value) => setQueueFilterDraft((previous) => ({ ...previous, [key]: value }))} />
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
                      {queueBreachError}{queueLoadedAt !== null ? ` · ${t('errors.lastLoaded', { time: new Date(queueLoadedAt).toLocaleString(locale) })}` : ''}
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
                            {first ? displayResourceName(first.name, group.key === 'topFloor' ? 'floor' : group.key === 'topRule' ? 'rule' : 'zone', locale) : t('queue.noneYet')}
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
                              {displayResourceName(item.ruleName, 'rule', locale)}
                            </div>
                            <div className="text-muted-foreground truncate text-xs">
                              {displayResourceName(item.floorName, 'floor', locale)} /{' '}
                              {displayResourceName(item.zoneName, 'zone', locale)} /{' '}
                              {displayResourceName(item.cameraName, 'camera', locale)}
                            </div>
                          </div>
                          <div className="text-muted-foreground text-xs">
                            <div className="text-foreground font-semibold">
                              {analyticsCopy.queue.depth}{' '}
                              {formatAnalyticsValue(item.queueDepth, locale)}
                            </div>
                            <div>
                              {analyticsCopy.queue.directReading}{' '}
                              {formatAnalyticsValue(item.directReading, locale)} /{' '}
                              {analyticsCopy.queue.subjects}{' '}
                              {formatAnalyticsValue(item.subjectCount, locale)}
                            </div>
                          </div>
                          <div className="text-muted-foreground min-w-0 text-xs">
                            <div className="truncate">
                              {t('queue.ruleType', {
                                value: item.ruleIntent
                                  ? operatorTerm(item.ruleIntent, locale)
                                  : t('queue.notRecorded'),
                              })}
                            </div>
                            <div className="truncate">
                              {t('queue.area', {
                                value: displayResourceName(undefined, 'area', locale),
                              })}
                            </div>
                          </div>
                          <div className="flex flex-col items-start gap-1 text-xs">
                            <Badge variant={item.status === 'resolved' ? 'success' : 'warning'}>
                              {item.status === 'resolved'
                                ? t('queue.statusResolved')
                                : item.status
                                  ? operatorTerm(item.status, locale)
                                  : t('queue.statusOpen')}
                            </Badge>
                            <span className="text-muted-foreground">
                              {formatQueueTimestamp(item.ts, t('queue.timeUnknown'))}
                            </span>
                          </div>
                        </div>
                      ))}
                      {!queueBreachLoading && queueLoadedAt !== null && queueBreaches.items.length === 0 && (
                        <div className="text-muted-foreground px-3 py-8 text-center text-sm">
                          {queueBreaches.quality && (queueBreaches.quality.status !== 'available' || queueBreaches.quality.knownCountsOnly !== false)
                            ? t('queue.unknownAdditional') : t('queue.empty')}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 1. THE KPIs */}
            {sectionVisibility.globalKpis && (
              <div className="grid grid-cols-1 gap-4">
                <KpiCard
                  title={analyticsCopy.directReadings.title}
                  value={formatAnalyticsCoverage(
                    globalKpis.directAreaReadings.available,
                    globalKpis.directAreaReadings.configured,
                    locale,
                    analyticsCopy.directReadings.availableOfConfigured,
                  )}
                  color="cyan"
                  icon={Scan}
                  subtext={
                    <span className="flex flex-col gap-1">
                      <span>{analyticsCopy.directReadings.coverage}</span>
                      <span>
                        {formatAnalyticsCoverage(
                          globalKpis.directAreaReadings.stores.available,
                          globalKpis.directAreaReadings.stores.configured,
                          locale,
                          analyticsCopy.directReadings.stores,
                          analyticsCopy.directReadings.storesUnavailable,
                        )}{' '}
                        ·{' '}
                        {formatAnalyticsCoverage(
                          globalKpis.directAreaReadings.commonAreas.available,
                          globalKpis.directAreaReadings.commonAreas.configured,
                          locale,
                          analyticsCopy.directReadings.commonAreas,
                          analyticsCopy.directReadings.commonAreasUnavailable,
                        )}
                      </span>
                    </span>
                  }
                />
              </div>
            )}

            {/* 2. TRUSTED HISTORICAL ENTRY FLOW */}
            {allowedSections.trends && !trends.denied && (
              <div className="bg-card border-border rounded-xl border p-5">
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
                  <Badge variant="primary">
                    {tEntryFlow('rangeView', { range: selectedEntryFlowRange })}
                  </Badge>
                </div>
                <div className="h-[300px] w-full">
                  {displayedTrendData.length > 0 ? (
                    <EntryFlowChart
                      data={displayedTrendData}
                      seriesLabel={tEntryFlow('seriesEntries')}
                      locale={locale}
                      unavailable={recordedHistory ? tRecorded('noRecordedReading') : analyticsCopy.common.unavailable}
                    />
                  ) : (
                    <div className="border-border/60 bg-muted/20 text-muted-foreground flex h-full items-center justify-center rounded-lg border px-6 text-center text-sm">
                      {trends.loading ? tRecorded('loadingHistory') : tEntryFlow('empty')}
                    </div>
                  )}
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
                    <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">
                      {analyticsCopy.measurementTrust.sampledNotice}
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
                  <CaptureRateChart
                    data={conversionData}
                    copy={analyticsCopy.charts}
                    locale={locale}
                  />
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
                      <h3 className="text-foreground text-lg font-bold">
                        {analyticsCopy.hotCold.title}
                      </h3>
                    </div>

                    {/* Hot Zone */}
                    <div
                      data-measurement-trust="sampled_non_auditable"
                      className="to-card relative flex-1 overflow-hidden rounded-xl border border-rose-500/20 bg-gradient-to-br from-rose-500/10 p-5"
                    >
                      <div className="absolute right-0 top-0 p-4 opacity-10">
                        <Zap size={48} className="text-rose-500" />
                      </div>
                      <Badge variant="danger">{analyticsCopy.hotCold.hot}</Badge>
                      <div className="text-foreground mt-3 text-xl font-bold">
                        {hotColdZones.hot?.name ?? '—'}
                      </div>
                      <div className="text-muted-foreground mb-4 mt-2 flex flex-wrap items-center gap-4 font-mono text-xs">
                        <span className="bg-muted border-border rounded border px-2 py-1 text-rose-500 dark:text-rose-300">
                          {hotColdZones.hot?.traffic ?? analyticsCopy.common.unavailable}{' '}
                          {analyticsCopy.hotCold.sampledTraffic}
                        </span>
                        <span>
                          {analyticsCopy.hotCold.peakDay}:{' '}
                          <span className="text-foreground">
                            {analyticsCopy.common.unavailable}
                          </span>
                        </span>
                        <span>
                          {analyticsCopy.hotCold.peakMonth}:{' '}
                          <span className="text-foreground">
                            {analyticsCopy.common.unavailable}
                          </span>
                        </span>
                      </div>
                      <p className="text-muted-foreground border-l-2 border-rose-500 pl-3 text-sm font-medium">
                        {hotColdZones.hot
                          ? analyticsCopy.hotCold.insight
                          : analyticsCopy.common.noData}
                      </p>
                    </div>

                    {/* Cold Zone */}
                    <div
                      data-measurement-trust="sampled_non_auditable"
                      className="to-card relative flex-1 overflow-hidden rounded-xl border border-cyan-500/20 bg-gradient-to-br from-cyan-500/10 p-5"
                    >
                      <div className="absolute right-0 top-0 p-4 opacity-10">
                        <Snowflake size={48} className="text-cyan-500" />
                      </div>
                      <Badge variant="info">{analyticsCopy.hotCold.cold}</Badge>
                      <div className="text-foreground mt-3 text-xl font-bold">
                        {hotColdZones.cold?.name ?? '—'}
                      </div>
                      <div className="text-muted-foreground mb-4 mt-2 flex flex-wrap items-center gap-4 font-mono text-xs">
                        <span className="bg-muted border-border rounded border px-2 py-1 text-cyan-500 dark:text-cyan-300">
                          {hotColdZones.cold?.traffic ?? analyticsCopy.common.unavailable}{' '}
                          {analyticsCopy.hotCold.sampledTraffic}
                        </span>
                        <span>
                          {analyticsCopy.hotCold.peakDay}:{' '}
                          <span className="text-foreground">
                            {analyticsCopy.common.unavailable}
                          </span>
                        </span>
                        <span>
                          {analyticsCopy.hotCold.peakMonth}:{' '}
                          <span className="text-foreground">
                            {analyticsCopy.common.unavailable}
                          </span>
                        </span>
                      </div>
                      <p className="text-muted-foreground border-l-2 border-cyan-500 pl-3 text-sm font-medium">
                        {hotColdZones.cold
                          ? analyticsCopy.hotCold.insight
                          : analyticsCopy.common.noData}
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
                        {analyticsCopy.leaderboards.title}
                      </h3>
                      <div className="bg-muted border-border flex w-full flex-wrap items-center rounded-lg border p-1 sm:w-auto">
                        {(['conversion', 'flow', 'direct', 'dwell'] as const).map((tab) => (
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
                            {analyticsCopy.leaderboards.tabs[tab]}
                          </button>
                        ))}
                      </div>
                    </div>

                    <p
                      data-testid="leaderboard-measurement-trust"
                      className={cn(
                        'mb-4 text-xs font-medium',
                        leaderboardTab === 'direct'
                          ? 'text-muted-foreground'
                          : 'text-amber-700 dark:text-amber-300',
                      )}
                    >
                      {leaderboardTab === 'direct'
                        ? analyticsCopy.leaderboards.directNotice
                        : analyticsCopy.leaderboards.sampledNotice}
                    </p>

                    <div className="bg-muted/30 border-border/50 flex-1 rounded-lg border p-4">
                      <div className="space-y-3">
                        {activeLeaderboardItems.map((item, i) => (
                          <div
                            key={i}
                            data-testid={`leaderboard-${leaderboardTab}-${i}`}
                            data-measurement-trust={
                              leaderboardTab === 'direct'
                                ? 'direct_observation'
                                : 'sampled_non_auditable'
                            }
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
                            <div className="text-end">
                              <div className="text-lg font-black text-cyan-500 dark:text-cyan-400">
                                {formatLeaderboardValue(item)}
                              </div>
                              <div className="text-muted-foreground text-[10px] font-bold uppercase tracking-wider">
                                {activeLeaderboardLabel}
                              </div>
                            </div>
                          </div>
                        ))}
                        {activeLeaderboardItems.length === 0 && (
                          <div className="text-muted-foreground py-8 text-center text-sm">
                            {analyticsCopy.leaderboards.empty}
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
                    <h3 className="text-foreground text-lg font-bold">
                      {analyticsCopy.directory.title}
                    </h3>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {analyticsCopy.directory.description}
                    </p>
                    <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                      {analyticsCopy.measurementTrust.rateUnavailable}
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
                      {analyticsCopy.directory.tabs.cameras}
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
                      {analyticsCopy.directory.tabs.stores}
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
                      {analyticsCopy.directory.tabs.passages}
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
                      {analyticsCopy.directory.tabs.perimeters}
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
                            t('directory.cameras.unknownFloor');
                          return (
                            <DirectoryCard
                              key={c.id}
                              title={displayResourceName(c.name, 'camera', locale)}
                              subtitle={floorName}
                              badge={
                                <Badge variant="neutral">
                                  {t('directory.cameras.statusUnknown')}
                                </Badge>
                              }
                              metrics={[
                                { label: t('directory.open'), value: t('directory.viewHistory') },
                              ]}
                              onClick={(event) =>
                                openEntity({ ...c, type: 'camera', floor: floorName }, event.currentTarget)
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
                      <table className="w-full whitespace-nowrap text-start">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-tl-lg px-4 py-3">
                              {t('directory.cameras.name')}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {t('directory.cameras.status')}
                            </th>
                            <th className="rounded-e-lg px-4 py-3 text-end">
                              {analyticsCopy.directory.action}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {cameras
                            .filter((c) => !agentIdForFilter || c.agentId === agentIdForFilter)
                            .map((c) => {
                              const floorName =
                                agents.find((a) => a.id === c.agentId)?.name ||
                                t('directory.cameras.unknownFloor');
                              return (
                                <tr
                                  key={c.id}
                                  tabIndex={-1}
                                  onClick={(event) =>
                                    openEntity({ ...c, type: 'camera', floor: floorName }, event.currentTarget)
                                  }
                                  className="hover:bg-muted/40 group cursor-pointer transition-colors"
                                >
                                  <td className="px-4 py-4">
                                    <div className="text-foreground flex items-center gap-2 font-bold group-hover:text-cyan-500 dark:group-hover:text-cyan-400">
                                      <Camera
                                        size={14}
                                        className="text-muted-foreground group-hover:text-cyan-500"
                                      />
                                      {displayResourceName(c.name, 'camera', locale)}{' '}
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
                                    <Badge variant="neutral">
                                      {t('directory.cameras.statusUnknown')}
                                    </Badge>
                                  </td>
                                  <td className="px-4 py-4 text-end">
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
                              label: analyticsCopy.directory.storeEntries,
                              value: formatAnalyticsValue(s.storeEntries, locale),
                            },
                            {
                              label: analyticsCopy.directory.directReading,
                              value: formatAnalyticsValue(s.directReading, locale),
                            },
                            {
                              label: analyticsCopy.directory.estimatedDwell,
                              value: formatMinutes(s.dwellMinutes),
                            },
                          ]}
                          onClick={(event) => openEntity(s, event.currentTarget)}
                        />
                      ))}
                      {directoryData.stores.length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {analyticsCopy.directory.noStores}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-start">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-s-lg px-4 py-3">
                              {analyticsCopy.directory.storeName}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.storeEntries}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.directReading}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.estimatedDwell}
                            </th>
                            <th className="rounded-e-lg px-4 py-3 text-end">
                              {analyticsCopy.directory.action}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {directoryData.stores.map((s) => (
                            <tr
                              key={s.id}
                              tabIndex={-1}
                              onClick={(event) => openEntity(s, event.currentTarget)}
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
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-blue-500 dark:text-blue-300">
                                {formatAnalyticsValue(s.storeEntries, locale)}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-emerald-500 dark:text-emerald-400">
                                {formatAnalyticsValue(s.directReading, locale)}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-amber-500 dark:text-amber-300">
                                {formatMinutes(s.dwellMinutes)}
                              </td>
                              <td className="px-4 py-4 text-end">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                  {analyticsCopy.directory.analyze}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {directoryData.stores.length === 0 && (
                            <tr>
                              <td
                                colSpan={5}
                                className="text-muted-foreground py-8 text-center text-sm"
                              >
                                {analyticsCopy.directory.noStores}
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
                      {directoryData.passages.map((p) => {
                        const crossing = resolveCrossingMeasurement(
                          p.id,
                          p.entries,
                          p.exits,
                          operatorFacts,
                        );
                        const exact = crossing.trust === 'verified_reporting_day';
                        return (
                          <div key={p.id} data-measurement-trust={crossing.trust}>
                            <DirectoryCard
                              title={p.name}
                              subtitle={p.floor}
                              badge={
                                <Badge variant={exact ? 'success' : 'warning'}>
                                  {exact
                                    ? analyticsCopy.measurementTrust.exactDayLabel
                                    : analyticsCopy.measurementTrust.sampledLabel}
                                </Badge>
                              }
                              metrics={[
                                {
                                  label: exact
                                    ? analyticsCopy.directory.reportingDayEntries
                                    : analyticsCopy.directory.sampledEntries,
                                  value: formatAnalyticsValue(crossing.entries, locale),
                                },
                                {
                                  label: exact
                                    ? analyticsCopy.directory.reportingDayExits
                                    : analyticsCopy.directory.sampledExits,
                                  value: formatAnalyticsValue(crossing.exits, locale),
                                },
                                {
                                  label: analyticsCopy.directory.entriesPerHour,
                                  value: analyticsCopy.common.unavailable,
                                },
                                {
                                  label: analyticsCopy.directory.peakInstance,
                                  value: analyticsCopy.common.unavailable,
                                },
                              ]}
                              onClick={(event) => openEntity(p, event.currentTarget)}
                            />
                          </div>
                        );
                      })}
                      {directoryData.passages.length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {analyticsCopy.directory.noPassages}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-start">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-s-lg px-4 py-3">
                              {analyticsCopy.directory.boundaryName}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.entries}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.exits}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.entriesPerHour}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.peakInstance}
                            </th>
                            <th className="rounded-e-lg px-4 py-3 text-end">
                              {analyticsCopy.directory.action}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {directoryData.passages.map((p) => {
                            const crossing = resolveCrossingMeasurement(
                              p.id,
                              p.entries,
                              p.exits,
                              operatorFacts,
                            );
                            const exact = crossing.trust === 'verified_reporting_day';
                            return (
                              <tr
                                key={p.id}
                                data-measurement-trust={crossing.trust}
                                tabIndex={-1}
                                onClick={(event) => openEntity(p, event.currentTarget)}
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
                                </td>
                                <td className="px-4 py-4 text-center font-bold text-blue-500 dark:text-blue-300">
                                  {formatAnalyticsValue(crossing.entries, locale)}
                                  <div className="mt-1 text-[9px] font-medium text-amber-700 dark:text-amber-300">
                                    {exact
                                      ? analyticsCopy.measurementTrust.exactDayLabel
                                      : analyticsCopy.measurementTrust.sampledLabel}
                                  </div>
                                </td>
                                <td className="px-4 py-4 text-center font-bold text-emerald-500 dark:text-emerald-400">
                                  {formatAnalyticsValue(crossing.exits, locale)}
                                </td>
                                <td className="px-4 py-4 text-center font-bold text-cyan-500 dark:text-cyan-400">
                                  {analyticsCopy.common.unavailable}
                                </td>
                                <td className="text-muted-foreground px-4 py-4 text-center font-mono text-xs">
                                  {analyticsCopy.common.unavailable}
                                </td>
                                <td className="px-4 py-4 text-end">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                    {analyticsCopy.directory.analyze}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                          {directoryData.passages.length === 0 && (
                            <tr>
                              <td
                                colSpan={6}
                                className="text-muted-foreground py-8 text-center text-sm"
                              >
                                {analyticsCopy.directory.noPassages}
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
                          badge={
                            <Badge variant="neutral">
                              {p.type === 'common_area'
                                ? analyticsCopy.directory.commonArea
                                : p.type}
                            </Badge>
                          }
                          metrics={[
                            {
                              label: analyticsCopy.directory.directReading,
                              value: formatAnalyticsValue(p.directReading, locale),
                            },
                            {
                              label: analyticsCopy.directory.areaDwell,
                              value: formatMinutes(p.dwellMinutes),
                            },
                          ]}
                          onClick={(event) => openEntity(p, event.currentTarget)}
                        />
                      ))}
                      {directoryData.perimeters.length === 0 && (
                        <div className="border-border/50 text-muted-foreground rounded-xl border px-4 py-8 text-center text-sm">
                          {analyticsCopy.directory.noAreas}
                        </div>
                      )}
                    </div>
                    <div className="hidden overflow-x-auto lg:block">
                      <table className="w-full whitespace-nowrap text-start">
                        <thead className="text-muted-foreground border-border bg-muted/50 border-b text-[10px] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="rounded-s-lg px-4 py-3">
                              {analyticsCopy.directory.areaName}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.type}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.directReading}
                            </th>
                            <th className="px-4 py-3 text-center">
                              {analyticsCopy.directory.areaDwell}
                            </th>
                            <th className="rounded-e-lg px-4 py-3 text-end">
                              {analyticsCopy.directory.action}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-border/50 divide-y">
                          {directoryData.perimeters.map((p) => (
                            <tr
                              key={p.id}
                              tabIndex={-1}
                              onClick={(event) => openEntity(p, event.currentTarget)}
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
                              </td>
                              <td className="px-4 py-4 text-center">
                                <Badge variant="neutral">
                                  {p.type === 'common_area'
                                    ? analyticsCopy.directory.commonArea
                                    : p.type}
                                </Badge>
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-emerald-500 dark:text-emerald-400">
                                {formatAnalyticsValue(p.directReading, locale)}
                              </td>
                              <td className="px-4 py-4 text-center font-bold text-amber-500 dark:text-amber-300">
                                {formatMinutes(p.dwellMinutes)}
                              </td>
                              <td className="px-4 py-4 text-end">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-500 dark:text-cyan-400">
                                  {analyticsCopy.directory.analyze}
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
                                {analyticsCopy.directory.noAreas}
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
          onClick={closeEntity}
        />
        <div
          className={cn(
            'border-border bg-background fixed inset-y-0 z-50 flex w-full flex-col shadow-2xl transition-transform duration-300 sm:w-[min(42rem,100vw)] lg:w-[700px]',
            isArabic ? 'left-0 border-r' : 'right-0 border-l',
            selectedEntity ? 'translate-x-0' : isArabic ? '-translate-x-[200%]' : 'translate-x-[200%]',
          )}
          inert={!selectedEntity}
          role="dialog"
          aria-modal="true"
          aria-hidden={!selectedEntity}
          aria-labelledby="analytics-history-heading"
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              closeEntity();
            } else if (e.key === 'Tab') {
              const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
                'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
              )).filter((element) => element.getClientRects().length > 0);
              const first = controls[0];
              const last = controls.at(-1);
              if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last?.focus();
              } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first?.focus();
              }
            }
          }}
        >
          <div className="border-border bg-card flex items-start justify-between border-b p-4 sm:p-6">
            <div>
              <Badge variant="primary">{analyticsCopy.drilldown.badge}</Badge>
              <h2 id="analytics-history-heading" className="text-foreground mt-2 text-2xl font-bold tracking-tight">
                {selectedEntity?.name ?? ''}
              </h2>
              <p className="text-muted-foreground mt-1 text-sm font-medium">
                {selectedEntity?.floor ?? ''}
              </p>
            </div>
            <button
              ref={drilldownCloseRef}
              aria-label={tPanelHeader('close')}
              onClick={closeEntity}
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
                {analyticsCopy.drilldown.accessDenied}
              </div>
            ) : panelLoadFailed ? (
              <div role="alert" className="border-border bg-card text-muted-foreground rounded-xl border p-6 text-sm">
                {analyticsCopy.common.unavailable}
              </div>
            ) : (
              <>
                <div className="bg-muted mb-6 flex w-full rounded-lg p-1 sm:w-max">
                  {['Day', 'Week', 'Month'].map((r) => (
                    <button
                      key={r}
                      onClick={() => { if (r !== drillDownRange) { resetPanel(); setDrillDownRange(r); } }}
                      className={cn(
                        'flex-1 rounded px-4 py-1.5 text-sm font-bold sm:flex-none',
                        drillDownRange === r
                          ? 'bg-cyan-600 text-white'
                          : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {
                        analyticsCopy.drilldown.ranges[
                          r as keyof typeof analyticsCopy.drilldown.ranges
                        ]
                      }
                    </button>
                  ))}
                </div>

                <p className="mb-6 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  {analyticsCopy.drilldown.sampledNotice}
                </p>

                {/* MINI KPIs FOR DRILL DOWN */}
                <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="bg-card border-border rounded-xl border p-4">
                    <div className="text-muted-foreground mb-1 text-[10px] font-bold uppercase tracking-wider">
                      {interpolateAnalyticsCopy(analyticsCopy.drilldown.totalEntries, {
                        range:
                          analyticsCopy.drilldown.ranges[
                            drillDownRange as keyof typeof analyticsCopy.drilldown.ranges
                          ],
                      })}
                    </div>
                    <div className="text-2xl font-bold text-blue-500 dark:text-blue-400">
                      {formatAnalyticsValue(observedEntries, locale)}
                    </div>
                  </div>
                  <div className="bg-card border-border rounded-xl border p-4">
                    <div className="text-muted-foreground mb-1 text-[10px] font-bold uppercase tracking-wider">
                      {interpolateAnalyticsCopy(analyticsCopy.drilldown.peakDirectReading, {
                        range:
                          analyticsCopy.drilldown.ranges[
                            drillDownRange as keyof typeof analyticsCopy.drilldown.ranges
                          ],
                      })}
                    </div>
                    <div className="text-2xl font-bold text-amber-500 dark:text-amber-400">
                      {formatAnalyticsValue(peakDirectReading, locale)}
                    </div>
                  </div>
                </div>

                <div className="bg-card border-border mb-6 rounded-xl border p-5">
                  <h4 className="text-muted-foreground mb-4 text-[10px] font-bold uppercase tracking-wider">
                    {analyticsCopy.drilldown.trendTitle}
                  </h4>
                  <div className="h-[250px]">
                    <PanelTrendChart
                      data={panelTrendData}
                      copy={analyticsCopy.charts}
                      locale={locale}
                    />
                  </div>
                </div>

                <div className="bg-card border-border mb-6 rounded-xl border p-5">
                  <h4 className="text-muted-foreground mb-4 text-[10px] font-bold uppercase tracking-wider">
                    {analyticsCopy.drilldown.patternTitle}
                  </h4>
                  <div className="h-[150px]">
                    <PanelPatternChart
                      data={panelPatternData}
                      copy={analyticsCopy.charts}
                      locale={locale}
                    />
                  </div>
                </div>

                {/* ── Per-Camera Analytics (if entity has a cameraId) ── */}
                {selectedEntity?.cameraId && (
                  <div className="border-border/50 relative mt-8 border-t pt-8">
                    <div className="bg-card text-muted-foreground absolute -top-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 px-3 text-[10px] font-bold uppercase tracking-widest">
                      <Camera className="h-3 w-3" /> {analyticsCopy.drilldown.sharedCamera}
                    </div>
                    <CameraAnalyticsPanel
                      cameraId={selectedEntity.cameraId}
                      operatorFacts={operatorFacts}
                    />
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
