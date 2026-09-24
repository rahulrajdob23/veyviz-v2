'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import {
  AlertTriangle,
  Camera as CamIcon,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Maximize2,
  Minimize2,
  MonitorSmartphone,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  formatDashboardDateTime,
  formatDashboardTime,
} from '@/components/dashboard/dashboard-format';

import type { AlertTaxonomyEntry, InventoryCamera } from '@veyviz/shared';
import { toast } from '@/hooks/use-toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import SdPlaybackSurface from '@/components/live/sd-playback-surface';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { selectAlertEvidenceMedia, selectAlertEvidenceMediaForAlert } from '@/lib/media-proxy-url';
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
import { useAlertTaxonomy, useAlerts, useSites, useInventoryCameras } from '@/hooks/use-mock-data';
import { isRtlLocale } from '@/lib/i18n';
import { buildDashboardReportRunPayload } from '@/lib/report-run';
import { pollDashboardReportDelivery, requestDashboardReport } from '@/lib/report-delivery-status';
import { useFiltersStore } from '@/store/filters';
import { REPORT_EXECUTE_ACCESS, hasAccess, isForbiddenErrorMessage } from '@/lib/access-control';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { resolveAuthenticatedDashboardWorkspaceTitle } from '@/lib/dashboard-workspace-title';
import { useOperatorFacts } from '@/hooks/use-operator-facts';
import { OperatorFactsPanel } from '@/components/analytics/operator-facts-panel';
import { CustomerDashboard } from '@/components/dashboard/customer-dashboard';
import { useDashboardStatsStream } from '@/hooks/use-dashboard-stats-stream';
import {
  ALERT_CATEGORIES,
  countAlertCategories,
  resolveAlertCategory,
  type AlertCategory,
} from '@/lib/alert-taxonomy';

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

const STAGING_DASHBOARD_STREAM_TRIAL = { tenant: 'test-an', siteId: 'home' } as const;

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

function isForbiddenStatusError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return isForbiddenErrorMessage(error.message);
}

function Header({
  workspaceName,
  onRefresh,
  loading,
  sendingReport,
  onSendReport,
  error,
  contentInsetClass = '',
  showSendReport,
  offlineCount = 0,
}: {
  workspaceName: string;
  onRefresh(): void;
  loading: boolean;
  sendingReport: boolean;
  onSendReport(): void;
  error?: string;
  contentInsetClass?: string;
  showSendReport: boolean;
  offlineCount?: number;
}) {
  const t = useTranslations('dashboard');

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
          <span className="text-muted-foreground text-xs font-medium">
            {t('header.siteStatsSubtitle')}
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
              {offlineCount > 0 && (
                <Badge
                  variant="outline"
                  className="dark:text-muted-foreground border border-slate-300/70 bg-slate-200/60 px-3 py-1 text-xs uppercase text-slate-700 dark:border-slate-500/30 dark:bg-slate-600/15"
                  title={t('cameraStatus.camerasOffline', { count: offlineCount })}
                >
                  {t('header.offline')} {' | '} {offlineCount}
                </Badge>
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
        </div>
      </div>
    </header>
  );
}

function CameraStatusCard({
  live,
  total,
  offline,
  unavailable,
  siteSelected,
}: {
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
    </Link>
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

export function HubDashboardExperience() {
  const locale = useLocale();
  const t = useTranslations('dashboard');
  const isRtl = isRtlLocale(locale);
  const { access } = useEffectiveAccess();
  const { tenant } = useMenuConfig();
  const { data: session } = useSession();
  const email = session?.user?.email;
  const [workspaceName, setWorkspaceName] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setWorkspaceName('');
    if (email && tenant) {
      void fetch('/api/auth/discovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (response) => (response.ok ? response.json() : null))
        .then((result) => {
          if (!controller.signal.aborted)
            setWorkspaceName(resolveAuthenticatedDashboardWorkspaceTitle(result, tenant));
        })
        .catch(() => {
          if (!controller.signal.aborted) setWorkspaceName('');
        });
    }
    return () => controller.abort();
  }, [email, tenant]);
  const {
    cameras: inventoryCameras,
    loading: inventoryLoading,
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
    loading: alertsLoading,
    error: alertsError,
    refetch: refetchAlerts,
  } = useAlerts(dashboardAlertFilters);
  const { taxonomyByKey } = useAlertTaxonomy();
  const { sites } = useSites();
  const siteFilterId = useFiltersStore((state) => state.siteId);
  const setSiteOptions = useFiltersStore((state) => state.setSiteOptions);
  const setSiteId = useFiltersStore((state) => state.setSiteId);
  const operatorFactsSiteId = useMemo(() => {
    if (siteFilterId !== 'all') return siteFilterId;
    return sites.length === 1 ? (sites[0]?.id ?? null) : null;
  }, [siteFilterId, sites]);
  const {
    facts: operatorFacts,
    loading: operatorFactsLoading,
    error: operatorFactsError,
    refetch: refetchOperatorFacts,
  } = useOperatorFacts(operatorFactsSiteId);
  const streamedStats = useDashboardStatsStream(
    tenant === STAGING_DASHBOARD_STREAM_TRIAL.tenant &&
      siteFilterId === STAGING_DASHBOARD_STREAM_TRIAL.siteId &&
      operatorFactsSiteId === STAGING_DASHBOARD_STREAM_TRIAL.siteId
      ? operatorFactsSiteId
      : null,
  );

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
    void Promise.allSettled([
      Promise.resolve(refetchInventory()),
      Promise.resolve(refetchAlerts()),
      Promise.resolve(refetchOperatorFacts()),
    ]).finally(() => {
      setRefreshingDashboard(false);
    });
  }, [refetchAlerts, refetchInventory, refetchOperatorFacts, refreshingDashboard]);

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
  const alertsAvailable = !alertsLoading && alertsError === null;
  const sideAlertsCount = getDashboardSideAlertsCount(alertsAvailable ? alerts : null);

  const playerCamera = useMemo(() => {
    if (!playerCamId) return null;
    return inventoryById.get(playerCamId) ?? null;
  }, [inventoryById, playerCamId]);

  const offlineCameras =
    inventoryError || inventoryLoading
      ? 0
      : filteredCameras.filter((camera) => camera.streamStatus === 'down').length;
  const coreDashboardErrors = useMemo(
    () => [inventoryError, alertsError],
    [inventoryError, alertsError],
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

  const openCamera = (cameraId: string) => {
    const camera = inventoryById.get(cameraId);
    if (!camera) return;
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
        workspaceName={workspaceName}
        onRefresh={handleRefreshDashboard}
        loading={refreshingDashboard}
        sendingReport={sendingReport}
        onSendReport={handleSendReport}
        error={dashboardHeaderError}
        contentInsetClass={desktopAlertsInsetClass}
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
            <div className="flex h-full w-full min-w-0 flex-col">
              {streamedStats.data &&
              ['syncing', 'live', 'reconnecting'].includes(streamedStats.status) ? (
                <CustomerDashboard
                  key={operatorFactsSiteId}
                  data={streamedStats.data}
                  status={streamedStats.status as 'syncing' | 'live' | 'reconnecting'}
                  historyIncomplete={streamedStats.historyIncomplete}
                />
              ) : streamedStats.hideFallback ? (
                <Card>
                  <CardContent className="text-muted-foreground pt-6 text-sm">
                    {streamedStats.status === 'denied'
                      ? t('accessDenied.message')
                      : t('stream.syncing')}
                  </CardContent>
                </Card>
              ) : (
                <OperatorFactsPanel
                  siteId={operatorFactsSiteId}
                  facts={operatorFacts}
                  loading={operatorFactsLoading}
                  error={operatorFactsError}
                />
              )}
            </div>
            <div className="flex flex-col gap-4">
              <CameraStatusCard
                live={filteredCameras.filter((camera) => camera.streamStatus === 'up').length}
                total={filteredCameras.length}
                offline={offlineCameras}
                unavailable={Boolean(inventoryError || inventoryLoading)}
                siteSelected={Boolean(operatorFactsSiteId)}
              />
            </div>
          </div>
        </section>

        <section className="mt-6" aria-labelledby="dashboard-cameras-title">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2
              id="dashboard-cameras-title"
              className="text-sm font-semibold uppercase tracking-wide"
            >
              {t('cameraStatus.title')}
            </h2>
            <Link href="/live" className="text-primary text-sm underline-offset-2 hover:underline">
              {t('cameraStatus.viewAll')}
            </Link>
          </div>
          {!operatorFactsSiteId ? (
            <p className="border-border bg-card text-muted-foreground rounded-xl border p-5 text-sm">
              {t('cameraStatus.selectSite')}
            </p>
          ) : inventoryError || inventoryLoading ? (
            <p className="border-border bg-card text-muted-foreground rounded-xl border p-5 text-sm">
              {t('cameraStatus.unavailableDescription')}
            </p>
          ) : filteredCameras.length === 0 ? (
            <p className="border-border bg-card text-muted-foreground rounded-xl border p-5 text-sm">
              {t('cameraStatus.empty')}
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCameras.map((camera) => (
                <button
                  key={camera.id}
                  type="button"
                  onClick={() => openCamera(camera.id)}
                  className="border-border bg-card hover:border-primary/60 flex items-center justify-between gap-3 rounded-xl border p-4 text-left"
                >
                  <span className="truncate text-sm font-medium">{camera.name}</span>
                  <Badge
                    variant="outline"
                    className={
                      camera.streamStatus === 'up'
                        ? 'text-emerald-500'
                        : camera.streamStatus === 'down'
                          ? 'text-rose-500'
                          : 'text-muted-foreground'
                    }
                  >
                    {camera.streamStatus === 'up'
                      ? t('floorDetails.cameraOnline')
                      : camera.streamStatus === 'down'
                        ? t('floorDetails.cameraOffline')
                        : t('floorDetails.cameraStatusUnknown')}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </section>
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
                  {formatAlertTypeLabel(alert.type, t)}
                </div>
                <div className="text-muted-foreground text-xs">{alert.cameraName}</div>
                <div className="text-muted-foreground mt-1 text-[11px]">
                  {formatDashboardDateTime(alert.ts, locale)}
                </div>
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
  const evidenceMedia = alert ? selectAlertEvidenceMediaForAlert(alert) : {};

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

export default HubDashboardExperience;
