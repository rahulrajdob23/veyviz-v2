'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useSession } from 'next-auth/react';
import Image from 'next/image';
import Link from 'next/link';
import { Link as SiteScopedLink } from '@/i18n/navigation';
import dynamic from 'next/dynamic';
import type { Route } from 'next';
import { useSearchParams } from 'next/navigation';
import { readIncidentPeriod, type IncidentPeriod } from '@/lib/incident-period';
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
  formatDashboardDateTime,
  formatDashboardNumber,
  formatDashboardTime,
  resolveDashboardLocale,
} from '@/components/dashboard/dashboard-format';

import type {
  AlertListItem,
  AlertTaxonomyEntry,
  InventoryAgent,
  InventoryCamera,
  ZoneRegistryItem,
} from '@veyviz/shared';
import { toast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { IncidentEventHistory } from '@/components/alerts/incident-event-history';
import { displayResourceName, isTestReplay, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { AlertReplayBadge } from '@/components/alerts/alert-replay-badge';
import { IncidentSummaryDetails } from '@/components/alerts/incident-summary-details';
import { selectAlertEvidenceMedia, selectAlertEvidenceMediaForAlert } from '@/lib/media-proxy-url';
import { extractAiRuleAlertExportFields } from '@/lib/ai-rule-alert-summary';
import {
  buildDashboardActiveAlertFilters,
  buildDashboardIncidentHref,
  getDashboardSideAlertsCount,
  resolveDashboardConditionTone,
  type DashboardConditionTone,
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
  useSites,
  useInventoryCameras,
  useZonesRegistry,
} from '@/hooks/use-mock-data';
import { resolveAuthenticatedDashboardWorkspaceTitle } from '@/lib/dashboard-workspace-title';
import { isRtlLocale } from '@/lib/i18n';
import { buildDashboardReportRunPayload } from '@/lib/report-run';
import { pollDashboardReportDelivery, requestDashboardReport } from '@/lib/report-delivery-status';
import { buildGlobalSiteHref, useFiltersStore, type SiteOption } from '@/store/filters';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import {
  INVENTORY_NAV_ACCESS,
  REPORT_EXECUTE_ACCESS,
  canReadDashboardStatsForSite,
  hasAccess,
  isForbiddenErrorMessage,
} from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useDashboardStatsStream } from '@/hooks/use-dashboard-stats-stream';
import { useOperatorFacts } from '@/hooks/use-operator-facts';
import { useAnalyticsTrends } from '@/hooks/use-analytics-trends';
import { OperatorFactsPanel } from '@/components/analytics/operator-facts-panel';
import { selectCurrentSiteEstimate, useCurrentEstimateRevalidation } from '@/components/dashboard/current-estimate';
import { buildPeopleHistory } from '@/components/dashboard/people-history';
import { operatorReadingPolicy } from '@/lib/operator-reading-cache';
import type { MallEstimateHistoryPoint } from '@/components/dashboard/hub-dashboard-charts';
import {
  ALERT_CATEGORIES,
  countAlertCategories,
  resolveAlertCategory,
  resolveAlertTypeDisplayLabel,
  type AlertCategory,
} from '@/lib/alert-taxonomy';

type SeverityTone = DashboardConditionTone | 'offline';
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
  status: FloorCameraStatus;
};

type FloorZone = {
  id: string;
  name: string;
  cameras: FloorZoneCamera[];
  bounds: Bounds;
  registered: boolean;
};

type FloorCamera = {
  id: string;
  name: string;
  x: number;
  y: number;
  status: FloorCameraStatus;
  zoneId: string;
};

type FloorModel = {
  floorId: string;
  name: string;
  layout: FloorLayout;
  zones: FloorZone[];
  cameras: FloorCamera[];
  missingZones: string[];
  siteId?: string;
};

type DashboardAlert = {
  id: string;
  cameraId: string;
  siteId?: string;
  cameraName: string;
  ts: string;
  severity: 'critical' | 'attention' | 'low' | 'medium';
  type: string;
  payloadShort: string;
  floorId: string;
  floorName?: string;
  zoneName?: string;
  category?: AlertCategory | string;
  snapshotUrl?: string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  alertRecordingUrl?: string;
  alertRecordingBucket?: string;
  alertRecordingObjectKey?: string;
  watchlistPersonId?: string;
  incidentId?: string;
  incidentStatus?: 'active' | 'closed';
  firstSeenAt?: number;
  lastSeenAt?: number;
  detectionCount?: number;
  typeLabel?: string;
  notificationEventId?: string;
  incidentSummary?: string;
  payload?: Record<string, unknown>;
  presentation?: AlertListItem['presentation'];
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
const OccupancyTrendChart = dynamic(
  () =>
    import('@/components/dashboard/hub-dashboard-charts').then(
      (module) => module.OccupancyTrendChart,
    ),
  { ssr: false },
);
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

function isForbiddenStatusError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return isForbiddenErrorMessage(error.message);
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
  workspaceName,
  globalStatus,
  statusReason,
  onRefresh,
  loading,
  sendingReport,
  onSendReport,
  error,
  contentInsetClass = '',
  showManageInventory,
  inventoryHref,
  showSendReport,
  offlineCount = 0,
}: {
  workspaceName: string;
  globalStatus: SeverityTone | null;
  statusReason: string;
  onRefresh(): void;
  loading: boolean;
  sendingReport: boolean;
  onSendReport(): void;
  error?: string;
  contentInsetClass?: string;
  showManageInventory: boolean;
  inventoryHref: Route;
  showSendReport: boolean;
  offlineCount?: number;
}) {
  const t = useTranslations('dashboard');
  const statusKey = globalStatus
    ? (`common.status${globalStatus[0].toUpperCase()}${globalStatus.slice(1)}` as never)
    : null;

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
            <h1 className="text-xl font-bold tracking-tight">
              {workspaceName || t('header.dashboardTitle')}
            </h1>
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 md:w-auto md:justify-end md:gap-3">
          {error ? (
            <span className="text-destructive flex items-center gap-2 text-sm">
              <AlertTriangle className="h-4 w-4" />
              {error}
            </span>
          ) : (
            <>
              {globalStatus && statusKey ? (
                <Badge
                  variant="outline"
                  className={cn('border px-3 py-1 text-xs uppercase', toneClass(globalStatus))}
                  title={statusReason}
                >
                  {t('header.status')} {' | '} {t(statusKey)}
                </Badge>
              ) : null}
              {offlineCount > 0 && (
                <Badge
                  variant="outline"
                  className="dark:text-muted-foreground border border-slate-300/70 bg-slate-200/60 px-3 py-1 text-xs uppercase text-slate-700 dark:border-slate-500/30 dark:bg-slate-600/15"
                  title={t('cameraStatus.camerasOffline', { count: offlineCount })}
                >
                  {t('header.offline')} {' | '} {offlineCount}
                </Badge>
              )}
              {globalStatus && globalStatus !== 'safe' && statusReason && (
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
            <SiteScopedLink
              href={inventoryHref}
              className="border-border text-muted-foreground hover:bg-muted w-full rounded-md border px-3 py-2 text-center text-xs uppercase sm:w-auto"
            >
              {t('header.manageInventory')}
            </SiteScopedLink>
          ) : null}
        </div>
      </div>
    </header>
  );
}

function CameraStatusCard({
  href,
  live,
  total,
  offline,
  unavailable,
  siteSelected,
}: {
  href: Route;
  live: number;
  total: number;
  offline: number;
  unavailable: boolean;
  siteSelected: boolean;
}) {
  const t = useTranslations('dashboard');
  const unknown = !siteSelected || unavailable || total === 0 || live + offline !== total;
  const livePct = total ? pct(live, total) : 0;
  const isHealthy = !unknown && offline === 0;
  const statusColor = isHealthy
    ? 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10'
    : unknown
      ? 'text-muted-foreground border-border bg-muted/40'
      : 'text-rose-500 border-rose-500/30 bg-rose-500/10';
  const label = unknown
    ? t('cameraStatus.unavailable')
    : isHealthy
      ? `${t('cameraStatus.healthy')} \u2022 ${livePct}%`
      : t('cameraStatus.degraded');
  const message = !siteSelected
    ? t('cameraStatus.selectSite')
    : unavailable
      ? t('cameraStatus.unavailableDescription')
      : total === 0
        ? t('cameraStatus.empty')
        : live + offline !== total
          ? t('cameraStatus.unknownStatus')
          : isHealthy
            ? t('cameraStatus.allSystemsOperational')
            : t('cameraStatus.camerasOffline', { count: offline });

  return (
    <SiteScopedLink
      href={href}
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
                  unknown ? 'bg-slate-400' : isHealthy ? 'bg-emerald-500' : 'bg-rose-500',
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
                unknown
                  ? 'border-border bg-muted/40 text-muted-foreground'
                  : isHealthy
                    ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-500'
                    : 'border-rose-500/20 bg-rose-500/10 text-rose-500',
              )}
            >
              <CamIcon className="h-6 w-6" />
            </div>
            <div>
              <div className="text-foreground text-3xl font-bold tabular-nums leading-none">
                {!siteSelected || unavailable || total === 0 ? '—' : live}
                {siteSelected && !unavailable && total > 0 && (
                  <span className="text-muted-foreground text-lg font-medium">/{total}</span>
                )}
              </div>
              <div className="text-muted-foreground mt-1.5 text-xs font-medium">{message}</div>
            </div>
          </div>
        </CardContent>
      </Card>
    </SiteScopedLink>
  );
}

export function MallOccupancyCard({
  current,
  history,
  reconnecting,
  incomplete,
  siteSelectionRequired,
  loading,
  observedAt,
  lastReading,
  crossingHistory,
}: {
  current: number | null;
  history: MallEstimateHistoryPoint[];
  reconnecting: boolean;
  incomplete: boolean;
  siteSelectionRequired: boolean;
  loading: boolean;
  observedAt: string | null;
  lastReading: { value: number; observedAt: string } | null;
  crossingHistory?: ReturnType<typeof useAnalyticsTrends>;
}) {
  const t = useTranslations('dashboard');
  const facts = useTranslations('analytics.operatorFacts');
  const flow = useTranslations('analytics.entryFlow');
  const locale = useLocale();
  const [rangeEnd, setRangeEnd] = useState(Date.now);
  useEffect(() => {
    // Advance the visible window locally, including while the source is stopped. No data polling.
    const timer = setInterval(() => setRangeEnd(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const to = Math.max(rangeEnd, Date.now());
  const from = to - 24 * 60 * 60 * 1000;
  const chartData = history
    .map((point) => ({ ts: Date.parse(point.observedAt), value: point.value }))
    .filter((point) => Number.isFinite(point.ts) && point.ts >= from && point.ts <= to)
    .sort((a, b) => a.ts - b.ts);
  const lastPoint = chartData.filter((point) => point.value !== null).at(-1);
  const lastRecorded = lastReading && (!lastPoint || Date.parse(lastReading.observedAt) >= lastPoint.ts)
    ? { ts: Date.parse(lastReading.observedAt), value: lastReading.value } : lastPoint;
  const displayedCount = current ?? lastRecorded?.value ?? null;
  const peopleHistory = buildPeopleHistory(chartData, crossingHistory?.recordedActivity ?? null,
    crossingHistory?.payload ?? null, from, to);
  const hasCrossings = peopleHistory.some((point) => point.crossings);
  const hasHistory = hasCrossings || peopleHistory.some((point) => point.value !== null);
  return (
    <Card className="border-border/70 bg-card dark:bg-card/60 flex min-h-[360px] flex-col">
      <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-6">
        <div>
          <p className="text-muted-foreground mb-2 text-[10px] font-bold uppercase tracking-wider">
            {t('occupancy.title')}
          </p>
          {reconnecting && (
            <p className="text-muted-foreground text-xs">{t('stream.updatesDelayed')}</p>
          )}
          {incomplete && (
            <p className="text-muted-foreground text-xs">
              {chartData.length ? t('stream.incompleteHistoryBounds', {
                from: formatDashboardDateTime(chartData[0].ts, locale),
                to: formatDashboardDateTime(chartData[chartData.length - 1].ts, locale),
              }) : t('stream.incompleteHistory')}
            </p>
          )}
          <h2
            className={cn(
              'text-foreground text-4xl font-bold tabular-nums leading-none',
              siteSelectionRequired && 'text-2xl leading-tight sm:text-3xl',
            )}
          >
            {siteSelectionRequired
              ? t('occupancy.selectSiteTitle')
              : displayedCount === null
                ? loading ? t('occupancy.loading') : facts('unavailable')
                : formatDashboardNumber(displayedCount, locale)}
          </h2>
          {current !== null && observedAt ? <p className="text-muted-foreground mt-2 text-xs">
            {t('occupancy.observedAt', { time: formatDashboardDateTime(Date.parse(observedAt), locale) })}
          </p> : null}
          {current === null && (
            <p className="text-muted-foreground mt-2 text-xs">
              {siteSelectionRequired
                ? t('occupancy.selectSiteDescription')
                : lastRecorded
                  ? t('occupancy.lastRecorded', {
                      time: formatDashboardDateTime(lastRecorded.ts, locale),
                    })
                  : loading ? t('occupancy.loading') : t('occupancy.awaitingDataTitle')}
            </p>
          )}
        </div>
        <div className="border-border/40 bg-muted/30 text-muted-foreground rounded-lg border p-2">
          <Users className="h-5 w-5" />
        </div>
      </CardHeader>
      <p className="text-muted-foreground px-6 pb-2 text-xs">{t('occupancy.past24Hours')}</p>
      <CardContent data-testid="dashboard-people-history" className="relative h-[260px] overflow-hidden p-0 pb-4">
        {hasHistory ? (
          <OccupancyTrendChart data={peopleHistory} from={from} to={to} />
        ) : (
          <p className="text-muted-foreground flex h-full items-center justify-center text-sm">
            {siteSelectionRequired
              ? t('occupancy.selectSiteDescription')
              : crossingHistory?.error ? facts('updatesDelayed')
                : loading || crossingHistory?.loading ? t('occupancy.loading') : t('occupancy.historyEmpty')}
          </p>
        )}
      </CardContent>
      {!siteSelectionRequired && crossingHistory && (
        crossingHistory.error ? hasHistory && <p role="status" className="text-muted-foreground px-6 pb-4 text-xs">{facts('updatesDelayed')}</p>
          : hasCrossings && crossingHistory.recordedActivity?.status === 'available' && crossingHistory.recordedActivity.coverage === 'partial' ? (
            <p className="text-muted-foreground px-6 pb-4 text-xs">{facts('recordedPartial')}</p>
          ) : hasCrossings && crossingHistory.recordedActivity?.status !== 'available' ? (
            <p className="text-muted-foreground px-6 pb-4 text-xs">{t('occupancy.sampledCrossings')}</p>
          ) : hasHistory && !hasCrossings && !crossingHistory.loading ? (
            <p className="text-muted-foreground px-6 pb-4 text-xs">{flow('empty')}</p>
          ) : null
      )}
    </Card>
  );
}

function SystemAlertsCard({ incidentCount, href, periodLabel }: { incidentCount: number | null; href: string; periodLabel?: string }) {
  const t = useTranslations('dashboard');
  // null means the count never arrived. A green "0 / All clear" from a failed request is the
  // worst thing this card can say, so it withholds the number instead of inventing a calm one.
  const unknown = incidentCount === null;
  const hasIncidents = (incidentCount ?? 0) > 0;
  const statusColor = unknown
    ? 'text-muted-foreground border-border bg-muted/40'
    : hasIncidents
      ? 'text-rose-500 border-rose-500/30 bg-rose-500/10'
      : 'text-emerald-500 border-emerald-500/30 bg-emerald-500/10';
  const label = unknown
    ? t('systemAlerts.unavailable')
    : hasIncidents
      ? t('systemAlerts.actionRequired')
      : t('systemAlerts.allClear');
  const message = unknown
    ? t('systemAlerts.countUnavailable')
    : hasIncidents
      ? t(periodLabel ? 'incidentPeriod.detected' : 'systemAlerts.thresholdBreached')
      : t(periodLabel ? 'incidentPeriod.none' : 'systemAlerts.noActiveAlerts');

  return (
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
                  unknown ? 'bg-muted-foreground' : hasIncidents ? 'bg-rose-500' : 'bg-emerald-500',
                )}
              />
              {label}
            </span>
            <ChevronRight className="text-muted-foreground group-hover:text-foreground h-4 w-4 opacity-50 transition-transform group-hover:translate-x-1 group-hover:opacity-100" />
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          {periodLabel && <p className="text-muted-foreground mb-3 text-xs"><bdi>{periodLabel}</bdi></p>}
          <div className="flex items-center gap-4">
            <div
              className={cn(
                'flex items-center justify-center rounded-lg border p-3',
                unknown
                  ? 'border-border bg-muted/40 text-muted-foreground'
                  : hasIncidents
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
                  unknown
                    ? 'text-muted-foreground'
                    : hasIncidents
                      ? 'text-rose-500'
                      : 'text-emerald-500',
                )}
              >
                {unknown ? '—' : (incidentCount ?? 0)}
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
  // null when the alert count never arrived — a green "0 alerts" badge from a failed load reads
  // as a quiet floor.
  alertsCount: number | null;
  onClick: () => void;
}) {
  const t = useTranslations('dashboard');
  const liveCameras = item.cameras.filter((camera) => camera.status === 'green').length;
  const liveCameraPct = item.cameras.length ? pct(liveCameras, item.cameras.length) : 0;
  const configuredZones = item.zones.filter((zone) => zone.registered).length;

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
        </div>
        <span
          className={cn(
            'mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full',
            liveCameraPct >= 90 ? 'bg-emerald-500' : 'bg-rose-500',
          )}
        />
      </div>

      <div className="w-full space-y-4">
        <div
          className="text-muted-foreground flex justify-between text-[11px] font-bold uppercase tracking-wider"
          data-testid={`floor-${item.floorId}-configured-zones`}
        >
          <span>{t('floorCard.zonesConfigured')}</span>
          <span className="text-foreground font-bold">
            {t('floorCard.configuredZoneCount', { count: configuredZones })}
          </span>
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
              style={{ width: `${liveCameraPct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="mt-5 w-full">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider',
            alertsCount === null
              ? 'bg-muted text-muted-foreground'
              : alertsCount > 0
                ? 'bg-rose-500/10 text-rose-500'
                : 'bg-emerald-500/10 text-emerald-500',
          )}
        >
          <AlertTriangle className="h-3 w-3" />
          {alertsCount === null
            ? t('floorCard.alertsUnavailable')
            : t('floorCard.alerts', { count: alertsCount })}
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
  // null when the alert summary never arrived, so every floor reports unknown rather than zero.
  floorAlertCounts: Map<string, number> | null;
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
        const floorAlerts = floorAlertCounts
          ? (floorAlertCounts.get(normalizeId(floor.floorId)) ?? 0)
          : null;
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
  canManageInventory,
  registerZoneHref,
}: {
  floor: FloorModel;
  activeZoneId: string | null;
  setActiveZoneId: (zone: string) => void;
  canManageInventory: boolean;
  registerZoneHref: Route;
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
          {canManageInventory ? (
            <SiteScopedLink
              href={registerZoneHref}
              className="font-semibold text-amber-200 underline-offset-2 hover:underline"
            >
              {t('floorDetails.registerZones')}
            </SiteScopedLink>
          ) : null}
        </div>
      )}
    </>
  );
}

export function CameraInventoryList({
  zone,
  onSelectCamera,
  selectedCameraId,
  canManageInventory,
  registerZoneHref,
  heading,
}: {
  zone: Pick<FloorZone, 'cameras' | 'registered'> | null;
  onSelectCamera: (cameraId: string) => void;
  selectedCameraId: string | null;
  canManageInventory: boolean;
  registerZoneHref: Route;
  heading?: string;
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();

  const data = useMemo(() => {
    if (!zone) return [];
    return zone.cameras
      .map((camera) => ({
        name: camera.name,
        id: camera.id,
        status: camera.status,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, resolveDashboardLocale(locale)));
  }, [zone, locale]);

  if (!zone) {
    return (
      <div className="border-border/60 bg-card dark:bg-card/60 flex h-64 items-center justify-center rounded-xl border border-dashed">
        <span className="text-muted-foreground text-sm">{t('floorDetails.selectZoneCameras')}</span>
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

  return (
    <div
      className="border-border/60 bg-card dark:bg-card/40 flex h-64 flex-col rounded-xl border"
      data-testid="zone-camera-inventory"
    >
      <div className="border-border/60 bg-muted/20 border-b px-3 py-2">
        <span className="text-muted-foreground text-xs font-semibold uppercase">
          {heading ?? t('floorDetails.camerasInSelectedZone')}
        </span>
        {!zone.registered && (
          <p>
            {isRtlLocale(locale) ? 'الموقع والمعايرة غير متاحين' : 'Location and calibration unavailable'}
            {canManageInventory && <> · <SiteScopedLink href={registerZoneHref} className="underline">{t('floorDetails.registerZone')}</SiteScopedLink></>}
          </p>
        )}
      </div>
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {data.map((item) => {
          const isSelected = selectedCameraId === item.id;
          const statusKey =
            item.status === 'green'
              ? 'floorDetails.cameraOnline'
              : item.status === 'red'
                ? 'floorDetails.cameraOffline'
                : 'floorDetails.cameraStatusUnknown';
          return (
            <button
              key={item.id}
              onClick={() => onSelectCamera(item.id)}
              className={cn(
                'hover:bg-muted group flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left text-sm transition-colors',
                isSelected && 'bg-muted ring-foreground/10 ring-1 ring-inset',
              )}
              data-testid={`zone-camera-${item.id}`}
            >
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
              <span
                className={cn(
                  'shrink-0 text-xs font-semibold',
                  item.status === 'green'
                    ? 'text-emerald-600 dark:text-emerald-300'
                    : item.status === 'red'
                      ? 'text-rose-600 dark:text-rose-300'
                      : 'text-amber-600 dark:text-amber-300',
                )}
              >
                {t(statusKey as never)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-muted-foreground border-border/60 border-t px-3 py-2 text-xs">
        {t('floorDetails.peopleReadingsInVerifiedFacts')}
      </p>
    </div>
  );
}

export function FloorMap({
  floor,
  activeCameraId,
  activeZoneId,
  onCameraClick,
  canManageInventory,
  registerZoneHref,
}: {
  floor: FloorModel;
  activeCameraId: string | null;
  activeZoneId: string | null;
  onCameraClick: (cameraId: string) => void;
  canManageInventory: boolean;
  registerZoneHref: Route;
}) {
  const t = useTranslations('dashboard');
  const layout = floor.layout ?? DEFAULT_FLOOR_LAYOUT;
  const locale = useLocale();

  return (
    <div className="border-border/60 from-muted/60 to-muted/30 relative aspect-[16/9] w-full overflow-hidden rounded-xl border bg-gradient-to-br dark:from-slate-900 dark:to-slate-950">
      <Image
        src={layout.image}
        alt={t('floorDetails.floorPlanAlt', { floorName: floor.name })}
        fill
        className="pointer-events-none object-contain opacity-90"
      />
      <div className="absolute inset-0">
        <p role="note" className="bg-card/95 text-foreground absolute bottom-2 left-2 z-10 rounded px-2 py-1 text-xs">
          {isRtlLocale(locale) ? 'مخطط توضيحي فقط؛ المواضع غير معايرة أو معتمدة.' : 'Schematic only; positions are not calibrated or approved.'}
        </p>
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
              {canManageInventory ? (
                <SiteScopedLink
                  href={registerZoneHref}
                  className="text-emerald-600 underline-offset-2 hover:underline dark:text-emerald-300"
                >
                  {t('floorDetails.registerZonesInInventory')}
                </SiteScopedLink>
              ) : null}
            </div>
          </div>
        )}
        {floor.cameras.filter((camera) => floor.zones.some((zone) => zone.id === camera.zoneId && zone.registered)).map((camera) => {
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

          const isActive = activeCameraId === camera.id;
          return (
            <button
              key={camera.id}
              type="button"
              onClick={() => onCameraClick(camera.id)}
              aria-label={camera.name}
              className={cn(
                'border-background/80 group absolute -translate-x-1/2 -translate-y-1/2 rounded-full border p-1 shadow transition dark:border-slate-900',
                statusClass,
                isActive && 'ring-offset-background ring-2 ring-blue-400 ring-offset-2',
              )}
              style={style}
            >
              <Eye className="h-4 w-4 text-slate-900" />
              <span className="bg-card/95 dark:bg-card/95 text-foreground absolute left-1/2 top-8 z-50 hidden -translate-x-1/2 whitespace-nowrap rounded-md px-2 py-1 text-[10px] shadow group-hover:block">
                {camera.name}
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

function floorCameraStatus(camera: InventoryCamera): FloorCameraStatus {
  if (camera.streamStatus === 'up') return 'green';
  if (camera.streamStatus === 'down') return 'red';
  return 'orange';
}

// The input is the existing authorization-scoped inventory, not an unrestricted camera list.
export function buildUnassignedCameras(
  agents: InventoryAgent[],
  cameras: InventoryCamera[],
  siteId: string | null | undefined,
  locale: string,
  sourcesCurrent: boolean,
): Pick<FloorZone, 'cameras' | 'registered'> | null {
  if (!siteId || !sourcesCurrent) return null;
  const knownAgents = new Set(agents.map((agent) => normalizeId(agent.id)).filter(Boolean));
  const missing = cameras.filter((camera) =>
    camera.site === siteId && (!normalizeId(camera.agentId) || !knownAgents.has(normalizeId(camera.agentId))),
  );
  if (!missing.length) return null;
  return {
    registered: false,
    cameras: missing.map((camera) => ({
      id: camera.id,
      name: camera.name?.trim() && camera.name.trim() !== camera.id && camera.name.trim() !== camera.cameraId
        ? camera.name.trim() : (isRtlLocale(locale) ? 'كاميرا غير مسماة' : 'Unnamed camera'),
      status: floorCameraStatus(camera),
    })),
  };
}

export function UnassignedCameraSection({
  agents, cameras, siteId, locale, sourcesCurrent, selectedCameraId, onSelectCamera, registerZoneHref,
}: {
  agents: InventoryAgent[];
  cameras: InventoryCamera[];
  siteId: string | null | undefined;
  locale: string;
  sourcesCurrent: boolean;
  selectedCameraId: string | null;
  onSelectCamera: (cameraId: string) => void;
  registerZoneHref: Route;
}) {
  const zone = buildUnassignedCameras(agents, cameras, siteId, locale, sourcesCurrent);
  if (!zone) return null;
  return (
    <section className="border-border/70 bg-card mt-4 rounded-2xl border p-4">
      <h2 className="text-foreground mb-3 font-semibold">
        {isRtlLocale(locale) ? 'موقع غير معين' : 'Unassigned location'}
      </h2>
      <CameraInventoryList
        zone={zone}
        heading={isRtlLocale(locale) ? 'كاميرات بلا موصل معروف' : 'Cameras without a known connector'}
        onSelectCamera={onSelectCamera}
        selectedCameraId={selectedCameraId}
        canManageInventory={false}
        registerZoneHref={registerZoneHref}
      />
    </section>
  );
}

export function buildFloors(
  agents: InventoryAgent[],
  cameras: InventoryCamera[],
  zonesRegistry: ZoneRegistryItem[],
  locale: string,
): FloorModel[] {
  return agents
    .map((agent) => {
      const normalizedFloorId = normalizeId(agent.id);
      const registeredZones = zonesRegistry
        .filter((zone) => normalizeId(zone.floorId) === normalizedFloorId)
        .map((zone) => ({
          id: normalizeId(zone.id) || zone.id,
          name: zone.name?.trim() && zone.name.trim() !== zone.id ? zone.name.trim() : (isRtlLocale(locale) ? 'منطقة غير مسماة' : 'Unnamed zone'),
          bounds: zone.bounds ?? DEFAULT_ZONE_BOUNDS,
        }));
      const layout = getLayoutForAgent(
        agent.id,
        registeredZones.length ? registeredZones : undefined,
      );
      const layoutZoneById = new Map(layout.zones.map((zone) => [zone.id, zone]));
      const floorCameras = cameras.filter(
        (camera) => normalizeId(camera.agentId) === normalizedFloorId,
      );
      const zoneBuckets = new Map<string, InventoryCamera[]>();

      layout.zones.forEach((zone) => zoneBuckets.set(zone.id, []));
      floorCameras.forEach((camera) => {
        const zoneId = normalizeId(camera.zoneId) || 'unassigned';
        const bucket = zoneBuckets.get(zoneId);
        if (bucket) bucket.push(camera);
        else zoneBuckets.set(zoneId, [camera]);
      });

      const zones: FloorZone[] = [];
      const cameraEntries: FloorCamera[] = [];
      const missingZones: string[] = [];

      zoneBuckets.forEach((bucket, zoneId) => {
        const layoutZone = layoutZoneById.get(zoneId);
        const registered = Boolean(layoutZone);
        const bounds = layoutZone?.bounds ?? DEFAULT_ZONE_BOUNDS;
        const positions = distributePositions(bucket.length, bounds);
        if (!registered) missingZones.push(zoneId);

        const zoneCameras = bucket.map((camera, index) => {
          const position = positions[index] ?? {
            x: bounds.x + bounds.width / 2,
            y: bounds.y + bounds.height / 2,
          };
          const status = floorCameraStatus(camera);
          cameraEntries.push({
            id: camera.id,
            name: camera.name?.trim() && camera.name.trim() !== camera.id && camera.name.trim() !== camera.cameraId ? camera.name.trim() : (isRtlLocale(locale) ? 'كاميرا غير مسماة' : 'Unnamed camera'),
            x: position.x,
            y: position.y,
            status,
            zoneId,
          });
          return {
            id: camera.id,
            name: camera.name?.trim() && camera.name.trim() !== camera.id && camera.name.trim() !== camera.cameraId ? camera.name.trim() : (isRtlLocale(locale) ? 'كاميرا غير مسماة' : 'Unnamed camera'),
            status,
          };
        });

        zones.push({
          id: zoneId,
          name: layoutZone?.name ?? (isRtlLocale(locale) ? 'موقع غير معين' : 'Unmapped location'),
          bounds,
          cameras: zoneCameras,
          registered,
        });
      });

      return {
        floorId: agent.id,
        name: agent.name?.trim() && agent.name.trim() !== agent.id ? agent.name.trim() : (isRtlLocale(locale) ? 'طابق غير مسمى' : 'Unnamed floor'),
        layout,
        zones,
        cameras: cameraEntries,
        missingZones,
        siteId: agent.siteId,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function HubDashboardExperience() {
  const query = useSearchParams();
  const t = useTranslations('dashboard');
  const selection = readIncidentPeriod(query);
  if (selection.status === 'pending') {
    return <p role="status" className="p-6">{t('incidentPeriod.pending')}</p>;
  }
  if (selection.status === 'invalid') {
    return <p role="alert" className="p-6">{t('incidentPeriod.invalid')}</p>;
  }
  return <HubDashboardContent fixedPeriod={selection.status === 'fixed' ? selection.period : undefined} />;
}

function HubDashboardContent({ fixedPeriod }: { fixedPeriod?: IncidentPeriod }) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(locale);
  const { access, loading: accessLoading } = useEffectiveAccess();
  const { data: session } = useSession();
  const workspaceName = resolveAuthenticatedDashboardWorkspaceTitle(access?.tenant, session?.tenant);
  const canManageInventory = hasAccess(access, INVENTORY_NAV_ACCESS);
  const canReadCrossings = !accessLoading && hasAccess(access, { any: ['analytics.trends.read'] });
  const {
    agents,
    loading: agentsLoading,
    error: agentsError,
    stale: agentsStale,
    refetch: refetchAgents,
  } = useAgents();
  const {
    cameras: inventoryCameras,
    loading: inventoryLoading,
    error: inventoryError,
    stale: inventoryStale,
    refetch: refetchInventory,
  } = useInventoryCameras();
  const nowMinute = Math.floor(Date.now() / 60000) * 60000;
  const { siteId: siteFilterId } = useGlobalSiteScope();
  const inventoryHref = buildGlobalSiteHref('/inventory', siteFilterId) as Route;
  const liveHref = buildGlobalSiteHref('/live', siteFilterId) as Route;
  const registerZoneHref = buildGlobalSiteHref(REGISTER_ZONE_URL, siteFilterId) as Route;
  const selectedSiteId = siteFilterId === 'all' ? undefined : siteFilterId;
  const startOfDay = useMemo(() => {
    const d = new Date(nowMinute);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }, [nowMinute]);
  const incidentRange = fixedPeriod ?? { from: startOfDay, to: nowMinute };
  const dashboardAlertFilters = useMemo(
    () => ({
      ...buildDashboardActiveAlertFilters({
        from: startOfDay,
        to: nowMinute,
        siteId: selectedSiteId,
      }),
      view: 'incidents' as const,
      projection: 'summary' as const,
    }),
    [nowMinute, selectedSiteId, startOfDay],
  );
  const {
    alerts: rawAlerts,
    loading: alertsLoading,
    error: alertsError,
    refetch: refetchAlerts,
  } = useAlerts(dashboardAlertFilters);
  const { taxonomyByKey } = useAlertTaxonomy();
  const severityFilter = useMemo(() => ['critical', 'high'], []);
  const attentionSeverityFilter = useMemo(() => ['medium'], []);
  const {
    stats: alertStats,
    error: alertStatsError,
    refetch: refetchAlertStats,
  } = useAlertsStats({
    view: 'detections',
    from: startOfDay,
    to: nowMinute,
    severity: severityFilter,
    siteId: selectedSiteId,
  });
  const { stats: incidentStats, refetch: refetchIncidentStats } = useAlertsStats({
    from: incidentRange.from,
    to: incidentRange.to,
    view: 'incidents',
    siteId: selectedSiteId,
  });
  const {
    stats: attentionIncidentStats,
    error: attentionIncidentStatsError,
    refetch: refetchAttentionIncidentStats,
  } = useAlertsStats({
    from: startOfDay,
    to: nowMinute,
    severity: attentionSeverityFilter,
    view: 'incidents',
    siteId: selectedSiteId,
  });
  const { sites } = useSites();
  const { zones: zoneRegistry } = useZonesRegistry();
  const setSiteOptions = useFiltersStore((state) => state.setSiteOptions);
  const operatorFactsSiteId = useMemo(() => {
    if (siteFilterId !== 'all') return siteFilterId;
    return sites.length === 1 ? (sites[0]?.id ?? null) : null;
  }, [siteFilterId, sites]);
  const siteSelectionRequired = siteFilterId === 'all' && sites.length > 1;
  const readingPolicy = operatorReadingPolicy(access);
  const trends = useAnalyticsTrends({
    siteId: operatorFactsSiteId,
    range: 'Day',
    locale,
    tenantId: access?.tenant?.realm,
    accessPolicy: readingPolicy,
    enabled: canReadCrossings && Boolean(operatorFactsSiteId),
  });
  const { refetch: refetchTrends, denied: trendsDenied } = trends;
  useEffect(() => {
    if (!canReadCrossings || !operatorFactsSiteId || trendsDenied) return;
    const refresh = setInterval(() => void refetchTrends(), 60_000);
    return () => clearInterval(refresh);
  }, [canReadCrossings, operatorFactsSiteId, refetchTrends, trendsDenied]);
  const canReadSiteEstimateHistory = canReadDashboardStatsForSite(access, operatorFactsSiteId);
  const estimateStream = useDashboardStatsStream(
    canReadSiteEstimateHistory ? operatorFactsSiteId : null,
    { mode: 'rolling', durationMs: 24 * 60 * 60 * 1000 },
    'site-estimate-history',
    readingPolicy,
    access?.tenant?.realm,
  );
  const siteEstimateHistory =
    estimateStream.siteId === operatorFactsSiteId
      ? estimateStream.data?.siteEstimateHistory
      : undefined;

  const canReadCurrentEstimate = !accessLoading && hasAccess(access, { any: ['analytics.global_kpis.read'] });
  const { facts: currentFacts, loading: currentFactsLoading, error: currentFactsError,
    refetch: refetchCurrentFacts, authenticatedScope, invalidateRetained } = useOperatorFacts(
    canReadCurrentEstimate ? operatorFactsSiteId : null, readingPolicy, access?.tenant?.realm,
  );
  const authorityKey = JSON.stringify([authenticatedScope, operatorFactsSiteId, access?.tenant?.realm, readingPolicy]);
  const { verified: currentAuthorityVerified, refresh: refreshCurrentEstimate } = useCurrentEstimateRevalidation({
    enabled: canReadCurrentEstimate, siteId: operatorFactsSiteId, authorityKey,
    history: estimateStream, refetch: refetchCurrentFacts, invalidateRetained,
  });
  const showAreaCounts = Boolean(canReadCurrentEstimate && operatorFactsSiteId && authenticatedScope);
  const [estimateClock, setEstimateClock] = useState(Date.now);
  useEffect(() => {
    const now = Date.now();
    setEstimateClock(now);
    const expiries = (currentFacts?.boundaries ?? []).map(({ mallOccupancyEstimate }) =>
      Date.parse(mallOccupancyEstimate.observedAt ?? '') + 5 * 60 * 1000,
    ).filter((expiry) => Number.isFinite(expiry) && expiry > now && expiry <= now + 5 * 60 * 1000);
    const timers = expiries.map((expiry) => setTimeout(() => setEstimateClock(Date.now()), expiry - now + 1));
    return () => timers.forEach(clearTimeout);
  }, [currentFacts]);

  const [selectedFloorId, setSelectedFloorId] = useState<string | null>(null);
  const [activeZoneId, setActiveZoneId] = useState<string | null>(null);
  const [floorDetailsOpen, setFloorDetailsOpen] = useState(true);
  const [playerCamId, setPlayerCamId] = useState<string | null>(null);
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
  const handleRefreshDashboard = useCallback(() => {
    if (refreshingDashboard) {
      return;
    }
    setRefreshingDashboard(true);
    estimateStream.refetch();
    void Promise.allSettled([
      Promise.resolve(refetchAgents()),
      Promise.resolve(refetchInventory()),
      Promise.resolve(refetchAlerts()),
      Promise.resolve(refetchAlertStats()),
      Promise.resolve(refetchIncidentStats()),
      Promise.resolve(refetchAttentionIncidentStats()),
      Promise.resolve(refreshCurrentEstimate()),
      refetchTrends(),
    ]).finally(() => {
      setRefreshingDashboard(false);
    });
  }, [
    estimateStream.refetch,
    refetchAgents,
    refetchAlertStats,
    refetchIncidentStats,
    refetchAttentionIncidentStats,
    refreshCurrentEstimate,
    refetchTrends,
    refetchAlerts,
    refetchInventory,
    refreshingDashboard,
  ]);

  // Keep polling through a failure — stopping on the first error froze the count until a full
  // page reload, so a transient blip cost the operator the rest of their shift. A denial is the
  // one failure that will not heal on its own, so that alone stops the poll.
  useEffect(() => {
    const refetchIfVisible = () => {
      if (document.visibilityState === 'visible') {
        if (!isForbiddenErrorMessage(alertStatsError)) {
          refetchAlertStats();
          refetchIncidentStats();
          refetchAttentionIncidentStats();
        }
        // The site-history stream does not signal area-only changes.
        if (showAreaCounts) void refreshCurrentEstimate();
      }
    };
    const timer = window.setInterval(() => {
      refetchIfVisible();
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, [alertStatsError, refetchAlertStats, refetchIncidentStats, refetchAttentionIncidentStats,
    showAreaCounts, refreshCurrentEstimate]);

  const siteOptions = useMemo(() => {
    const map = new Map<string, SiteOption>();
    sites.forEach((site) => {
      if (site.id) {
        map.set(site.id, { id: site.id, name: site.name, registered: true, status: site.status });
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
    setSelectedFloorId(null);
    setActiveZoneId(null);
    setPlayerCamId(null);
    setSelectedDashAlert(null);
  }, [siteFilterId]);

  const filteredAgents = useMemo(
    () =>
      operatorFactsSiteId
        ? agents.filter((agent) => normalizeId(agent.siteId) === normalizeId(operatorFactsSiteId))
        : [],
    [agents, operatorFactsSiteId],
  );

  const filteredCameras = useMemo(
    () =>
      operatorFactsSiteId
        ? inventoryCameras.filter(
            (camera) => normalizeId(camera.site) === normalizeId(operatorFactsSiteId),
          )
        : [],
    [inventoryCameras, operatorFactsSiteId],
  );

  useEffect(() => {
    setSelectedFloorId(null);
    setActiveZoneId(null);
    setPlayerCamId(null);
    setSelectedDashAlert(null);
  }, [operatorFactsSiteId]);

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
    () => buildFloors(filteredAgents, filteredCameras, zoneRegistry, locale),
    [filteredAgents, filteredCameras, zoneRegistry, locale],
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
        siteId: camera.site,
        cameraName: withTestReplay(displayResourceName(camera.name, 'camera', locale), isTestReplay(alert)),
        typeLabel: resolveAlertTypeDisplayLabel(alert.type, taxonomyByKey, (key) => t(`alertTypes.${key}`), locale),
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
  }, [inventoryById, rawAlerts, siteFilterId, taxonomyByKey, locale, t]);
  const alertsAvailable = !alertsLoading && alertsError === null;
  const sideAlertsCount = getDashboardSideAlertsCount(alertsAvailable ? alerts : null);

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

  const mallEstimateFact = siteEstimateHistory?.current ?? null;
  const currentEstimate = selectCurrentSiteEstimate({
    facts: currentFacts, siteId: operatorFactsSiteId, tenantId: access?.tenant?.realm,
    authenticatedScope, permitted: canReadCurrentEstimate && currentAuthorityVerified, loading: currentFactsLoading, error: currentFactsError, now: Math.max(estimateClock, Date.now()),
  });
  const mallEstimate = currentEstimate?.value ?? null;
  const registeredSiteCapacity = filteredAgents.length > 0 &&
    filteredAgents.every((agent) => typeof agent.capacity === 'number' && Number.isFinite(agent.capacity))
      ? filteredAgents.reduce((total, agent) => total + agent.capacity!, 0) : null;
  const estimateCapacityPct = mallEstimate === null || !registeredSiteCapacity
    ? null : pct(mallEstimate, registeredSiteCapacity);
  const offlineCameras = filteredCameras.filter((camera) => camera.streamStatus === 'down').length;
  const criticalAlertsToday = alertStats.total ?? 0;
  const attentionIncidentsToday = attentionIncidentStats.total;
  // A null total means no answer has arrived — either the first request is still in flight or it
  // failed with nothing cached. A cached count is a real answer and is still worth showing; the
  // header banner already says it is the last synchronized copy.
  const alertCountTrusted = alertStats.total !== null;
  const alertEvidenceAvailable =
    alertsAvailable &&
    alertStatsError === null &&
    alertCountTrusted &&
    attentionIncidentStatsError === null &&
    attentionIncidentStats.total !== null;
  const floorCriticalMap = useMemo(() => {
    if (!alertStats.byFloor) {
      return null;
    }
    const map = new Map<string, number>();
    for (const row of alertStats.byFloor) {
      map.set(normalizeId(row.floorId), row.count ?? 0);
    }
    return map;
  }, [alertStats.byFloor]);

  const globalStatus: SeverityTone | null = useMemo(() => {
    // Offline cameras are shown as their own badge, so they are deliberately excluded from the
    // headline status. The headline is alerts + the verified mall estimate only — an offline camera is an
    // equipment problem, not a site-safety one, and folding it in would make every maintenance
    // window read as Critical.

    // criticalAlertsToday comes from useAlertsStats above, already scoped to critical + high
    // since midnight in the browser's own timezone — not the site's. The mobile dashboard uses
    // the site timezone (dayWindow.ts), so an operator viewing a site from another timezone sees
    // a different day boundary on web than on the phone.
    return resolveDashboardConditionTone({
      alertEvidenceAvailable,
      criticalAlertsToday,
      hasAttentionAlerts: attentionIncidentsToday !== null && attentionIncidentsToday > 0,
      estimateCapacityPct,
    });
  }, [alertEvidenceAvailable, attentionIncidentsToday, criticalAlertsToday, estimateCapacityPct]);

  const statusReason = useMemo(() => {
    const reasons: string[] = [];

    const criticalAlerts = criticalAlertsToday;
    const attentionAlerts = attentionIncidentsToday;

    if (criticalAlerts > 0) reasons.push(t('header.criticalAlerts', { count: criticalAlerts }));
    if (attentionAlerts !== null && attentionAlerts > 0)
      reasons.push(t('header.attentionAlerts', { count: attentionAlerts }));

    if (estimateCapacityPct !== null && estimateCapacityPct >= 90)
      reasons.push(t('header.highOccupancy'));
    else if (estimateCapacityPct !== null && estimateCapacityPct >= 70)
      reasons.push(t('header.elevatedOccupancy'));
    return (
      reasons.join(' | ') ||
      (estimateCapacityPct === null
        ? t('header.peopleEstimateUnavailable')
        : t('header.systemHealthy'))
    );
  }, [attentionIncidentsToday, criticalAlertsToday, estimateCapacityPct, t]);
  // A denial on one of these means the operator may not see the dashboard at all. The alert-stats
  // request is deliberately not one of them: it is a single widget, and a 403 on it alone used to
  // blank the whole page for someone who could otherwise work.
  const coreDashboardErrors = useMemo(
    () => [agentsError, inventoryError, alertsError],
    [agentsError, inventoryError, alertsError],
  );
  const dashboardAccessDenied = useMemo(
    () => coreDashboardErrors.some((error) => isForbiddenErrorMessage(error)),
    [coreDashboardErrors],
  );
  // A stats failure still deserves the header banner — it is what tells the operator the count on
  // screen is stale rather than current. The card and the floor badges say so locally as well.
  const dashboardHeaderError = useMemo(
    () =>
      [...coreDashboardErrors, alertStatsError, attentionIncidentStatsError].find(
        (error) => Boolean(error) && !isForbiddenErrorMessage(error),
      ) ?? undefined,
    [alertStatsError, attentionIncidentStatsError, coreDashboardErrors],
  );

  const openCamera = (cameraId: string, opts?: { selectFloor?: boolean }) => {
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
        onUnknown: () => {
          toast({title: t('header.reportGeneratedTitle'), description: t('header.reportDeliveryUnknownDescription')});
        },
      });
    },
    [t],
  );
  const handleSendReport = async () => {
    if (sendingReport) return;
    setSendingReport(true);
    try {
      let trackDelivery = false;
      const reportId = await requestDashboardReport({
        fetcher: fetch,
        payload: buildDashboardReportRunPayload({
          site: operatorFactsSiteId ?? undefined,
        }),
        missingReportIdMessage: t('header.reportMissingIdDescription'),
        onQueued: () => {
          toast({
            title: t('header.reportSentTitle'),
            description: t('header.reportSentDescription'),
          });
        },
        onDelivery: (_reportId, outcome) => {
          trackDelivery = outcome.poll;
          if (outcome.state === 'queued') return;
          toast({
            title: t('header.reportGeneratedTitle'),
            description: outcome.state === 'failed' ? t('header.reportGeneratedDeliveryFailedDescription')
              : outcome.state === 'unknown' ? t('header.reportDeliveryUnknownDescription')
                : outcome.state === 'test_mode' ? t('header.reportTestModeDescription')
                  : outcome.state === 'retrying' ? t('header.reportRetryingDescription')
                    : outcome.state === 'submitted' ? t('header.reportSubmittedDescription')
                      : outcome.state === 'delivered' ? t('header.reportDeliveredDescription') : t('header.reportGeneratedDescription'),
          });
        },
      });
      reportPollAbortRef.current?.abort();
      if (!trackDelivery) return;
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
        description: t('header.reportFailedDescription'),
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
        inventoryHref={inventoryHref}
        workspaceName={workspaceName}
        globalStatus={globalStatus}
        statusReason={statusReason}
        onRefresh={handleRefreshDashboard}
        loading={refreshingDashboard}
        sendingReport={sendingReport}
        onSendReport={handleSendReport}
        error={dashboardHeaderError}
        contentInsetClass={desktopAlertsInsetClass}
        showManageInventory={canManageInventory}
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
          <div className="grid grid-cols-1 items-stretch gap-4 2xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex h-full w-full min-w-0 flex-col gap-4">
              <MallOccupancyCard
                current={mallEstimate}
                observedAt={currentEstimate?.observedAt ?? null}
                lastReading={mallEstimateFact?.value !== null && mallEstimateFact?.value !== undefined && mallEstimateFact.observedAt
                  ? { value: mallEstimateFact.value, observedAt: mallEstimateFact.observedAt } : null}
                history={siteEstimateHistory?.points ?? []}
                reconnecting={estimateStream.status === 'reconnecting'}
                incomplete={siteEstimateHistory?.truncated ?? false}
                siteSelectionRequired={siteSelectionRequired}
                loading={currentFactsLoading || (!estimateStream.data && (estimateStream.status === 'connecting' || estimateStream.status === 'syncing'))}
                crossingHistory={canReadCrossings && operatorFactsSiteId && !trendsDenied ? trends : undefined}
              />
              {showAreaCounts ? (
                <OperatorFactsPanel
                  areasOnly
                  siteId={operatorFactsSiteId}
                  facts={currentAuthorityVerified ? currentFacts : null}
                  loading={currentFactsLoading || (!currentAuthorityVerified && !currentFactsError)}
                  error={currentFactsError}
                  expectedTenantId={access?.tenant?.realm}
                  readingScope={authenticatedScope}
                  accessPolicy={readingPolicy}
                />
              ) : null}
            </div>
            <div className="flex flex-col gap-4">
              <CameraStatusCard
                href={liveHref}
                live={filteredCameras.filter((camera) => camera.streamStatus === 'up').length}
                total={filteredCameras.length}
                offline={offlineCameras}
                unavailable={Boolean(inventoryError)}
                siteSelected={Boolean(operatorFactsSiteId)}
              />
              <SystemAlertsCard
                periodLabel={fixedPeriod ? t('incidentPeriod.fixed', {
                  from: new Date(fixedPeriod.from).toISOString(),
                  to: new Date(fixedPeriod.to).toISOString(),
                  site: selectedSiteId ?? t('incidentPeriod.allSites'),
                }) : undefined}
                incidentCount={incidentStats.total}
                href={buildDashboardIncidentHref({
                  from: incidentRange.from,
                  to: incidentRange.to,
                  siteId: selectedSiteId,
                  locale,
                })}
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

        <UnassignedCameraSection
          agents={agents}
          cameras={inventoryCameras}
          siteId={operatorFactsSiteId}
          locale={locale}
          sourcesCurrent={!agentsLoading && !inventoryLoading && !agentsError && !inventoryError && !agentsStale && !inventoryStale}
          selectedCameraId={playerCamId}
          onSelectCamera={(cameraId) => openCamera(cameraId, { selectFloor: false })}
          registerZoneHref={registerZoneHref}
        />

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
              <span
                className={cn('bg-muted rounded px-2 py-0.5 text-xs', isRtl ? 'mr-2' : 'ml-2')}
                data-testid="selected-floor-configured-zones"
              >
                {t('floorDetails.zonesConfigured', {
                  count: selectedFloor.zones.filter((zone) => zone.registered).length,
                })}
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
                      registerZoneHref={registerZoneHref}
                      floor={selectedFloor}
                      activeZoneId={activeZoneId}
                      canManageInventory={canManageInventory}
                      setActiveZoneId={(zoneId) => {
                        setActiveZoneId(zoneId);
                        setPlayerCamId(null);
                      }}
                    />
                  </div>
                  <div className="text-muted-foreground mb-2 text-sm">
                    {activeZone?.name ?? t('floorDetails.zones')}
                  </div>
                  <CameraInventoryList
                    registerZoneHref={registerZoneHref}
                    zone={activeZone}
                    onSelectCamera={(cameraId) => openCamera(cameraId, { selectFloor: false })}
                    selectedCameraId={playerCamId}
                    canManageInventory={canManageInventory}
                  />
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
                        setPlayerCamId(null);
                      }}
                    >
                      <RefreshCw className="h-3 w-3" />
                      {t('floorDetails.resetView')}
                    </Button>
                  </div>
                  <FloorMap
                    registerZoneHref={registerZoneHref}
                    floor={selectedFloor}
                    activeCameraId={playerCamId}
                    activeZoneId={activeZoneId}
                    onCameraClick={(cameraId) => openCamera(cameraId, { selectFloor: false })}
                    canManageInventory={canManageInventory}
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
        registeredCount={siteFilterId === 'all' ? inventoryCameras.length : filteredCameras.length}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
      />

      <DashboardAlertSheet
        alert={
          selectedDashAlert
            ? (alerts.find((alert) =>
                selectedDashAlert.incidentId
                  ? alert.incidentId === selectedDashAlert.incidentId
                  : alert.id === selectedDashAlert.id,
              ) ?? selectedDashAlert)
            : null
        }
        onClose={() => setSelectedDashAlert(null)}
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
  totalAlertsCount: number | null;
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
  const alertsAvailable = totalAlertsCount !== null;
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
              title={
                alertsAvailable
                  ? t('alertsPanel.open', { count: totalAlertsCount })
                  : t('alertsPanel.unavailable')
              }
            >
              {alertsAvailable ? totalAlertsCount : '—'}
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
                    title={`${formatAlertCategoryLabel(category, t)}: ${
                      alertsAvailable ? count : t('systemAlerts.unavailable')
                    }`}
                    aria-label={`${formatAlertCategoryLabel(category, t)}: ${
                      alertsAvailable ? count : t('systemAlerts.unavailable')
                    }`}
                  >
                    <span>{category === 'operational' ? 'O' : 'S'}</span>
                    <span className="mt-1 tabular-nums">{alertsAvailable ? count : '—'}</span>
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
        {alertsAvailable && totalAlertsCount > 0 && (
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
              {alertsAvailable && totalAlertsCount > 0 && (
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
            {!alertsAvailable && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
                {t('alertsPanel.unavailable')}
              </p>
            )}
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
                  <AlertReplayBadge alert={alert} />{alert.typeLabel}
                </div>
                <div className="text-muted-foreground text-xs">{alert.cameraName}</div>
                <div className="text-muted-foreground mt-1 text-[11px]">
                  {formatDashboardDateTime(alert.ts, locale)}
                </div>
                {alert.detectionCount !== undefined && (
                  <div className="text-muted-foreground mt-1 text-[10px]">
                    {t('alertSheet.detectionCount', {
                      count: alert.detectionCount,
                      from: formatDashboardTime(
                        new Date(alert.firstSeenAt ?? alert.ts).toISOString(),
                        locale,
                      ),
                      to: formatDashboardTime(
                        new Date(alert.lastSeenAt ?? alert.ts).toISOString(),
                        locale,
                      ),
                    })}
                  </div>
                )}
              </button>
            ))}
            {alertsAvailable && filtered.length === 0 && (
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
                  {alertsAvailable
                    ? category === 'operational'
                      ? categoryCounts.operational
                      : categoryCounts.suspicious
                    : '—'}
                </span>
              </button>
            ))}
          </div>
          <div className={cn('flex items-center gap-2', isRtl ? 'mr-auto' : 'ml-auto')}>
            <div className="text-muted-foreground text-xs">
              {alertsAvailable
                ? t('floorCard.alerts', { count: totalAlertsCount })
                : t('systemAlerts.unavailable')}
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
            {alertsAvailable
              ? t('alertsPanel.minimizedMessage', { label: activeLabel, count: totalAlertsCount })
              : t('alertsPanel.unavailable')}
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
                {!alertsAvailable && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">
                    {t('alertsPanel.unavailable')}
                  </div>
                )}
                {filtered.slice(0, 24).map((alert) => (
                  <button
                    type="button"
                    key={alert.id}
                    onClick={() => onAlertClick(alert)}
                    className="border-border/70 bg-card/95 dark:bg-card/80 hover:border-border hover:bg-card dark:bg-card/80 group w-full min-w-0 overflow-hidden rounded-xl border px-3 py-2 text-left transition"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide',
                          sevBadge(alert.severity),
                        )}
                      >
                        {t(
                          `common.severity${alert.severity[0].toUpperCase()}${alert.severity.slice(1)}` as never,
                        )}
                      </span>
                      <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[10px] uppercase">
                        {formatAlertCategoryLabel(alert.category, t)}
                      </span>
                      <span
                        className="text-muted-foreground min-w-0 flex-1 truncate text-xs"
                        title={alert.cameraName}
                      >
                        {alert.cameraName}
                      </span>
                      <span className={cn('text-muted-foreground shrink-0 text-[10px]')}>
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
                        <div
                          className="text-foreground min-w-0 break-words text-sm font-medium [overflow-wrap:anywhere]"
                          title={alert.type}
                        >
                          <AlertReplayBadge alert={alert} />{alert.typeLabel}
                        </div>
                        <div
                          className="text-muted-foreground min-w-0 break-words text-xs [overflow-wrap:anywhere]"
                          title={alert.payloadShort || undefined}
                        >
                          {formatAlertPayloadShort(alert.payloadShort, t)}
                        </div>
                        {alert.detectionCount !== undefined && (
                          <div className="text-muted-foreground mt-1 break-words text-[10px] [overflow-wrap:anywhere]">
                            {t('alertSheet.detectionCount', {
                              count: alert.detectionCount,
                              from: formatDashboardTime(
                                new Date(alert.firstSeenAt ?? alert.ts).toISOString(),
                                locale,
                              ),
                              to: formatDashboardTime(
                                new Date(alert.lastSeenAt ?? alert.ts).toISOString(),
                                locale,
                              ),
                            })}
                          </div>
                        )}
                        {alert.watchlistPersonId && (
                          <div className="break-all text-[11px] text-red-700 dark:text-red-300">
                            {t('alertsPanel.watchlistMatch')}: {alert.watchlistPersonId}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-muted-foreground mt-2 flex items-center justify-between text-[11px]">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="bg-muted text-muted-foreground inline-flex h-6 w-6 items-center justify-center rounded text-xs">
                          <CamIcon className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 truncate" title={alert.floorId || undefined}>
                          {alert.floorId || t('alertsPanel.unknownFloor')}
                        </span>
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
                {alertsAvailable && !filtered.length && (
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
}: {
  alert: DashboardAlert | null;
  onClose(): void;
}) {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const [mediaDialog, setMediaDialog] = useState<'snapshot' | 'clip' | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [mediaRetryToken, setMediaRetryToken] = useState(0);
  const mediaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const isRtl = isRtlLocale(locale);
  const sevVariant =
    alert?.severity === 'critical'
      ? 'destructive'
      : alert?.severity === 'attention'
        ? 'default'
        : 'secondary';
  const evidenceMedia = alert ? selectAlertEvidenceMediaForAlert(alert) : {};
  const mediaUrl = mediaDialog === 'clip' ? evidenceMedia.videoUrl : evidenceMedia.imageUrl;
  const mediaSrc = mediaUrl && mediaRetryToken > 0
    ? `${mediaUrl}${mediaUrl.includes('?') ? '&' : '?'}retry=${mediaRetryToken}`
    : mediaUrl;
  useEffect(() => {
    setMediaFailed(false);
    setMediaLoading(true);
    setMediaRetryToken(0);
  }, [alert?.id, evidenceMedia.imageUrl, evidenceMedia.videoUrl]);
  const openMediaDialog = (kind: 'snapshot' | 'clip', trigger: HTMLButtonElement) => {
    mediaTriggerRef.current = trigger;
    setMediaFailed(false);
    setMediaLoading(true);
    setMediaRetryToken(0);
    setMediaDialog(kind);
  };
  const rule = alert ? extractAiRuleAlertExportFields(alert.payload) : {};
  const cameraParams = new URLSearchParams();
  const recordingParams = new URLSearchParams();
  const ruleParams = new URLSearchParams();
  if (alert?.cameraId) {
    cameraParams.set('cameraId', alert.cameraId);
    recordingParams.set('cameraId', alert.cameraId);
    ruleParams.set('cameraId', alert.cameraId);
  }
  if (alert?.siteId) {
    recordingParams.set('siteId', alert.siteId);
    ruleParams.set('siteId', alert.siteId);
  }
  if (alert) {
    const eventTime = Date.parse(alert.ts);
    recordingParams.set('from', String(Math.max(0, eventTime - 90_000)));
    recordingParams.set('to', String(eventTime + 90_000));
  }
  if (rule.aiRuleId) ruleParams.set('ruleId', rule.aiRuleId);
  const cameraHref = `/${locale}/live?${cameraParams.toString()}`;
  const recordingHref = `/${locale}/recordings?${recordingParams.toString()}`;
  const ruleHref = `/${locale}/admin/tools/drawing?${ruleParams.toString()}`;

  useEffect(() => {
    setMediaDialog(null);
  }, [alert?.id]);

  return (
    <>
      <Sheet open={!!alert} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side={isRtl ? 'left' : 'right'}
          className="w-full max-w-md space-y-4 overflow-y-auto overflow-x-hidden"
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
                  <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                    <AlertReplayBadge alert={alert} />{alert.typeLabel}
                  </span>
                </SheetTitle>
                <SheetDescription className="text-muted-foreground min-w-0 text-sm [overflow-wrap:anywhere]">
                  {formatDashboardDateTime(alert.ts, locale)} {' | '} {alert.cameraName}
                </SheetDescription>
                {(alert.floorName || alert.zoneName) && (
                  <p className="text-muted-foreground text-xs">
                    {[alert.floorName, alert.zoneName].filter(Boolean).join(' / ')}
                  </p>
                )}
                <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                  <IncidentSummaryDetails
                    summary={alert.incidentSummary ?? alert.payloadShort}
                    ruleName={alert.presentation?.ruleName}
                    drawingAreaName={alert.presentation?.drawingAreaName}
                    drawingAreaReferenced={alert.presentation?.drawingAreaReferenced}
                    detectionCount={alert.detectionCount}
                    firstSeenAt={alert.firstSeenAt ?? Date.parse(alert.ts)}
                    lastSeenAt={alert.lastSeenAt ?? Date.parse(alert.ts)}
                    payload={alert.payload}
                  />
                </div>
                {alert.watchlistPersonId && (
                  <p className="text-xs text-red-400">{t('alertsPanel.watchlistMatch')}</p>
                )}
              </SheetHeader>
              <IncidentEventHistory
                key={alert.incidentId ?? alert.id}
                incidentId={alert.incidentId}
                detectionCount={alert.detectionCount}
              />
              {(evidenceMedia.imageUrl || evidenceMedia.videoUrl) && (
                <button
                  type="button"
                  onClick={(event) =>
                    openMediaDialog(evidenceMedia.imageUrl ? 'snapshot' : 'clip', event.currentTarget)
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
                  onClick={(event) => openMediaDialog('clip', event.currentTarget)}
                  className="text-primary text-left text-sm underline"
                >
                  {t('alertSheet.viewRecordingClip')}
                </button>
              )}
              <div className="flex min-w-0 flex-wrap gap-2">
                {alert.cameraId && (
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="h-auto min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                  >
                    <Link href={cameraHref as Route}>{t('alertSheet.openLiveFeed')}</Link>
                  </Button>
                )}
                {alert.cameraId && (
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="h-auto min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                  >
                    <Link href={recordingHref as Route}>{t('alertSheet.openRecording')}</Link>
                  </Button>
                )}
                {rule.aiRuleId && (
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="h-auto min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                  >
                    <Link href={ruleHref as Route}>
                      {rule.aiRuleName || t('alertSheet.openRule')}
                    </Link>
                  </Button>
                )}
              </div>
              <SheetFooter>
                <Button variant="secondary" onClick={onClose} className="w-full">
                  {t('alertSheet.close')}
                </Button>
              </SheetFooter>
            </>
          )}
        </SheetContent>
      </Sheet>
      <Dialog open={mediaDialog !== null} onOpenChange={(open) => !open && setMediaDialog(null)}>
        <DialogContent
          className="w-[calc(100vw-2rem)] max-w-5xl p-4"
          onCloseAutoFocus={(event) => {
            if (mediaTriggerRef.current?.isConnected) {
              event.preventDefault();
              mediaTriggerRef.current.focus();
            }
          }}
        >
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
            {mediaFailed ? (
              <div role="alert" className="flex min-h-64 flex-col items-center justify-center gap-3 p-4 text-sm">
                <p>{t('alertSheet.mediaUnavailable')}</p>
                <Button variant="outline" onClick={() => {
                  setMediaRetryToken((value) => value + 1);
                  setMediaFailed(false);
                  setMediaLoading(true);
                }}>
                  {t('alertSheet.historyRetry')}
                </Button>
              </div>
            ) : mediaDialog === 'clip' && mediaSrc ? (
              <video
                key={mediaSrc}
                src={mediaSrc}
                className="max-h-[75vh] w-full bg-black"
                controls
                autoPlay
                playsInline
                onLoadedData={() => setMediaLoading(false)}
                onError={() => setMediaFailed(true)}
              />
            ) : mediaDialog === 'snapshot' && mediaSrc ? (
              <img
                key={mediaSrc}
                src={mediaSrc}
                alt={t('alertSheet.snapshotAlt')}
                className="max-h-[75vh] w-full object-contain"
                onLoad={() => setMediaLoading(false)}
                onError={() => setMediaFailed(true)}
              />
            ) : (
              <div className="text-muted-foreground flex h-64 items-center justify-center text-sm">
                {t('alertSheet.mediaUnavailable')}
              </div>
            )}
            {mediaSrc && mediaLoading && !mediaFailed && (
              <p role="status" className="text-muted-foreground p-3 text-center text-sm">
                {t('alertSheet.mediaLoading')}
              </p>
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

export default HubDashboardExperience;
