'use client';

/* eslint-disable @next/next/no-img-element */

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Route } from 'next';
import { type AlertListItem } from '@veyviz/shared';
import {
  useAlerts,
  useAlertTaxonomy,
  useInventoryCameras,
  useAgents,
  useZonesRegistry,
  type AlertsFilter,
} from '@/hooks/use-mock-data';
import { displayResourceName, isTestReplay, unavailableLabel, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';
import { humanizeLocationLabel } from '@/lib/location-label';
import {
  ALERT_CATEGORIES,
  alertTagDisplayLabel,
  alertCategoryLabelKey,
  buildAlertCategoryOptions,
  buildAlertTypeOptions,
  isAlertTypeInTaxonomy,
  normalizeAlertTypeKey,
  resolveAlertCategory,
  resolveAlertTypeDisplayLabel,
  sortAlertsForBanner,
  type AlertCategory,
  type AlertTypeOption,
} from '@/lib/alert-taxonomy';
import { Button } from '@/components/ui/button';
import { TimeRangePicker, type TimeRangeValue } from '@/components/atoms/time-range-picker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Siren,
  Activity,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Radio,
} from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useLocale, useMessages, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import ExportButtons from '@/components/ExportButtons';
import { AlertReplayBadge } from '@/components/alerts/alert-replay-badge';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { IncidentEventHistory } from '@/components/alerts/incident-event-history';
import { IncidentSummaryDetails } from '@/components/alerts/incident-summary-details';
import { EMPTY_ALERT_ROWS, useAlertsStream } from '@/store/alertsStream';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { normalizeId } from '@/lib/normalize-id';
import { alertsCameraMembershipId, buildAlertsCameraMetadataMap, resolveAlertsCameraScope } from '@/lib/alerts-camera-scope';
import { isForbiddenErrorMessage } from '@/lib/access-control';
import {
  clearLinkedAlertSearch,
  clearPreviousAlertsScope,
  readRememberedAlertsUrl,
  rememberAlertsUrl,
  resolveAlertsSearch,
} from '@/lib/alerts-url-state';
import {
  sortAlertsForTable,
  type AlertsTableSortKey,
  type AlertsTableSortState,
} from '@/lib/alerts-table-sort';
import {
  extractAiRuleAlertExportFields,
  resolveReadableAlertSummary,
} from '@/lib/ai-rule-alert-summary';
import { selectAlertEvidenceMedia, selectAlertEvidenceMediaForAlert } from '@/lib/media-proxy-url';
import { pickNewestEvidence } from '@/lib/incident-evidence';
import {
  customerRecipientLabel,
  formatCustomerDeliveryTruth,
  type CustomerDeliveryTruth,
  type DeliveryProof,
} from '@/lib/delivery-truth';
import { useRegisterContextPanel } from '@/components/layout/context-panel';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { useFiltersStore } from '@/store/filters';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';

type DisplayAlert = AlertListItem & {
  incidentId?: string;
  incidentStatus?: 'active' | 'closed';
  incidentSummary?: string;
  firstSeenAt?: number;
  lastSeenAt?: number;
  detectionCount?: number;
  latestImage?: { sourceEventId?: string; capturedAt?: number; url?: string } | null;
  snapshotAt?: number;
  recordingAt?: number;
  notificationEventId?: string;
  sourceEventIds?: string[];
  category?: AlertCategory | string;
  snapshotBucket?: string;
  snapshotObjectKey?: string;
  alertRecordingBucket?: string;
  alertRecordingObjectKey?: string;
  alertRecordingUrl?: string;
  deliveryTruth?: CustomerDeliveryTruth;
  source: 'live' | 'history';
  tsValue: number;
  isCameraRegistered: boolean;
  isFloorRegistered: boolean;
  isZoneRegistered: boolean;
  isTypeInTaxonomy: boolean;
  typeLabel: string;
};

function sevBadge(severity: string) {
  if (severity === 'critical') return 'bg-red-500/15 text-red-700 dark:text-red-300';
  if (severity === 'attention' || severity === 'high')
    return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
  return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
}

function AlertTagChips({ tags }: { tags?: string[] }) {
  const locale = useLocale();
  const displayTags = tags?.filter((tag) => tag !== 'test-replay') ?? [];
  if (!displayTags.length) {
    return <span className="text-muted-foreground text-xs">-</span>;
  }
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {displayTags.slice(0, 3).map((tag) => (
        <Badge key={tag} variant="outline" className="max-w-[140px] truncate text-[10px]">
          {alertTagDisplayLabel(tag, locale)}
        </Badge>
      ))}
      {displayTags.length > 3 ? (
        <Badge variant="secondary" className="text-[10px]">
          +{displayTags.length - 3}
        </Badge>
      ) : null}
    </span>
  );
}

type CameraOptionMeta = {
  key: string;
  cameraId: string;
  label: string;
  alias?: string;
  siteId?: string;
  floorId?: string;
  floorName?: string;
  zoneId?: string;
  zoneName?: string;
};

type AlertFilterState = {
  severity: string;
  type: string;
  category: 'all' | AlertCategory;
  cameraKey: string;
  cameraId: string;
  siteId: string;
  floorId: string;
  zoneId: string;
  tag: string;
  range: TimeRangeValue;
  query: string;
};

const ALERT_FILTER_DEFAULT: AlertFilterState = {
  severity: 'all',
  type: 'all',
  category: 'all',
  cameraKey: 'all',
  cameraId: 'all',
  siteId: 'all',
  floorId: 'all',
  zoneId: 'all',
  tag: 'all',
  range: { from: null, to: null },
  query: '',
};

function isMessageRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Turns an alert's raw detection data into one readable sentence.
 *
 * There is deliberately no "dump the rest as JSON" fallback: an alert with no readable
 * summary renders its event name instead (payloadShort || typeLabel at every call site),
 * which is a sentence a person can read. Printing the raw detection record was the single
 * worst piece of copy on this screen.
 */
const shortenPayload = (payload: Record<string, unknown> | undefined, watchlistMatch: string) => {
  if (!payload || typeof payload !== 'object') return '';

  // 1. Check for explicit summary fields
  const summary =
    (payload as { summary?: string }).summary ||
    (payload as { message?: string }).message ||
    (payload as { description?: string }).description ||
    (payload as { text?: string }).text;

  if (summary && typeof summary === 'string') {
    return summary;
  }

  // The watchlist entry's internal id and the match score are both withheld from the
  // customer by standing product rule - the sentence says what happened, and the detail
  // panel links through to the entry itself.
  if ((payload as { watchlistPersonId?: string }).watchlistPersonId) {
    return watchlistMatch;
  }

  return '';
};

type AlertWarningCopy = {
  unknownCamera: string;
  missingCameraContext: string;
  unknownFloor: string;
  unknownZone: string;
  unknownFloorAndZone: string;
  unrecognisedType: string;
};

function useAlertWarningCopy(): AlertWarningCopy {
  const t = useTranslations('alerts');
  return useMemo(
    () => ({
      unknownCamera: t('warnings.unknownCamera'),
      missingCameraContext: t('warnings.missingCameraContext'),
      unknownFloor: t('warnings.unknownFloor'),
      unknownZone: t('warnings.unknownZone'),
      unknownFloorAndZone: t('warnings.unknownFloorAndZone'),
      unrecognisedType: t('warnings.unrecognisedType'),
    }),
    [t],
  );
}

const SEVERITY_LABEL_KEYS = new Set(['low', 'medium', 'high', 'critical', 'attention']);

/** Turns the stored urgency value into the word the customer reads. */
function useSeverityLabel() {
  const t = useTranslations('alerts');
  return useCallback(
    (severity: string) => {
      const key = severity?.toLowerCase?.() ?? '';
      return SEVERITY_LABEL_KEYS.has(key) ? t(`severity.${key}`) : severity;
    },
    [t],
  );
}

const buildAlertWarnings = (alert: DisplayAlert, copy: AlertWarningCopy) => {
  const missing: string[] = [];
  if (!alert.isCameraRegistered) {
    missing.push('camera');
  }
  if (alert.floorId && !alert.isFloorRegistered) {
    missing.push('floor');
  }
  if (alert.zoneId && !alert.isZoneRegistered) {
    missing.push('zone');
  }
  const warnings: string[] = [];
  if (missing.includes('camera')) {
    warnings.push(alert.floorId ? copy.unknownCamera : copy.missingCameraContext);
  }
  const missingFloor = missing.includes('floor');
  const missingZone = missing.includes('zone');
  if (missingFloor && missingZone) {
    warnings.push(copy.unknownFloorAndZone);
  } else if (missingFloor) {
    warnings.push(copy.unknownFloor);
  } else if (missingZone) {
    warnings.push(copy.unknownZone);
  }
  if (alert.type && !alert.isTypeInTaxonomy) {
    warnings.push(copy.unrecognisedType);
  }
  return warnings;
};

function useAlertFilters(
  initialCameraId?: string,
  searchParams?: URLSearchParams | null,
  onUpdate?: (patch: Partial<AlertFilterState>) => void,
  onReset?: () => void,
) {
  const makeState = useCallback(
    (camera?: string, params?: URLSearchParams | null): AlertFilterState => {
      const initialSeverity = params?.get('severity') ?? ALERT_FILTER_DEFAULT.severity;
      const initialType = params?.get('type') ?? ALERT_FILTER_DEFAULT.type;
      const categoryParam = params?.get('category');
      const cameraParam = camera ?? params?.get('cameraId') ?? undefined;
      const normalizedCamera = cameraParam === undefined ? undefined : normalizeId(cameraParam);
      const cameraFilter =
        cameraParam === undefined || normalizedCamera === 'all' ? 'all' : cameraParam.trim() || '__invalid_camera__';
      const paramFrom = params?.get('from');
      const paramTo = params?.get('to');
      const parseDate = (value: string | null | undefined, fallback: Date | null) => {
        if (!value) return fallback;
        const timestamp = Number(value);
        return Number.isFinite(timestamp) ? new Date(timestamp) : fallback;
      };

      const initialFrom = parseDate(paramFrom, ALERT_FILTER_DEFAULT.range.from);
      const initialTo = parseDate(paramTo, ALERT_FILTER_DEFAULT.range.to);

      return {
        ...ALERT_FILTER_DEFAULT,
        cameraKey: cameraFilter,
        cameraId: cameraFilter,
        siteId: params?.get('siteId')?.trim() || 'all',
        severity: initialSeverity,
        type: initialType,
        category:
          categoryParam === 'operational' || categoryParam === 'suspicious'
            ? categoryParam
            : ALERT_FILTER_DEFAULT.category,
        floorId: normalizeId(params?.get('floorId')) || 'all',
        zoneId: normalizeId(params?.get('zoneId')) || 'all',
        tag: params?.get('tag') || 'all',
        query: params?.get('query') || '',
        range: { from: initialFrom, to: initialTo },
      };
    },
    [],
  );

  const [filters, setFilters] = useState<AlertFilterState>(() =>
    makeState(initialCameraId, searchParams ?? undefined),
  );
  const syncFromSearchParams = useCallback(
    (camera?: string, params?: URLSearchParams | null) => {
      setFilters(makeState(camera, params));
    },
    [makeState],
  );

  const update = useCallback(
    (patch: Partial<AlertFilterState>) => {
      onUpdate?.(patch);
      setFilters((prev) => ({ ...prev, ...patch }));
    },
    [onUpdate],
  );

  const reset = useCallback(() => {
    setFilters(makeState());
    onReset?.();
  }, [makeState, onReset]);

  return { filters, update, reset, syncFromSearchParams };
}

function filterAlerts(
  alerts: DisplayAlert[],
  filters: ReturnType<typeof useAlertFilters>['filters'],
) {
  const rangeFrom = filters.range.from ? new Date(filters.range.from).getTime() : null;
  const rangeTo = filters.range.to ? new Date(filters.range.to).getTime() : null;

  return alerts.filter((alert) => {
    if (filters.severity !== 'all') {
      const selectedSeverities = filters.severity.split(',');
      if (!selectedSeverities.includes(alert.severity)) {
        return false;
      }
    }
    if (filters.type !== 'all' && alert.type !== filters.type) return false;
    if (filters.category !== 'all') {
      if (alert.category !== filters.category) {
        return false;
      }
    }
    if (filters.cameraId !== 'all' && normalizeId(alert.cameraId) !== filters.cameraId) {
      return false;
    }
    if (filters.siteId !== 'all' && normalizeId(alert.siteId) !== normalizeId(filters.siteId)) {
      return false;
    }
    if (filters.floorId !== 'all' && normalizeId(alert.floorId) !== filters.floorId) {
      return false;
    }
    if (filters.zoneId !== 'all' && normalizeId(alert.zoneId) !== filters.zoneId) {
      return false;
    }
    if (filters.tag !== 'all' && !(alert.alertTags ?? []).includes(filters.tag)) {
      return false;
    }

    const ts = alert.tsValue;
    if (rangeFrom && ts < rangeFrom) return false;
    if (rangeTo && ts > rangeTo) return false;

    if (filters.query) {
      const q = filters.query.toLowerCase();
      return (
        alert.payloadShort.toLowerCase().includes(q) ||
        alert.cameraName.toLowerCase().includes(q) ||
        alert.type.toLowerCase().includes(q) ||
        alert.typeLabel.toLowerCase().includes(q) ||
        (alert.alertTags ?? []).some((tag) => tag.toLowerCase().includes(q))
      );
    }

    return true;
  });
}

/* ── Stat Card ─────────────────────────────────────────────── */
function StatCard({
  label,
  value,
  icon: Icon,
  color,
  subtitle,
}: {
  label: string;
  value: number | string;
  icon: React.ElementType;
  color: string;
  subtitle?: string;
}) {
  return (
    <Card className="border-border/70 bg-card dark:bg-card/60 overflow-hidden">
      <CardContent className="flex items-start gap-3 p-4 sm:items-center sm:gap-4">
        <div
          className={cn(
            'flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl sm:h-12 sm:w-12',
            color,
          )}
        >
          <Icon className="h-4 w-4 text-white sm:h-5 sm:w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground whitespace-normal text-xs font-medium uppercase leading-4 tracking-wide">
            {label}
          </p>
          <p className="text-foreground text-xl font-bold tabular-nums sm:text-2xl">{value}</p>
          {subtitle && (
            <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">{subtitle}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function SortHeaderButton({
  label,
  sortKey,
  sortState,
  onSort,
  className,
}: {
  label: string;
  sortKey: AlertsTableSortKey;
  sortState: AlertsTableSortState;
  onSort: (key: AlertsTableSortKey) => void;
  className?: string;
}) {
  const tDashboard = useTranslations('dashboard');
  const active = sortState.key === sortKey;
  const Icon = active ? (sortState.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  const nextDirection = active && sortState.direction === 'asc' ? 'desc' : 'asc';

  return (
    <button
      type="button"
      className={cn(
        'hover:text-foreground focus-visible:ring-ring inline-flex min-w-0 items-center gap-1.5 rounded-sm text-left transition-colors focus-visible:outline-none focus-visible:ring-2',
        active ? 'text-foreground' : 'text-muted-foreground',
        className,
      )}
      aria-label={tDashboard('alertsPage.sortAria', {
        label,
        direction: tDashboard(`alertsPage.sortDirection.${nextDirection}`),
      })}
      aria-pressed={active}
      onClick={() => onSort(sortKey)}
    >
      <span className="truncate">{label}</span>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </button>
  );
}

function MobileAlertCard({
  alert,
  onSelect,
}: {
  alert: DisplayAlert;
  onSelect: (alert: DisplayAlert, trigger: HTMLButtonElement) => void;
}) {
  const tDashboard = useTranslations('dashboard');
  const t = useTranslations('alerts');
  const severityLabel = useSeverityLabel();
  const warnings = buildAlertWarnings(alert, useAlertWarningCopy());
  const locationParts = [alert.floorName, alert.zoneName]
    .filter(Boolean)
    .map((label) => humanizeLocationLabel(label!));
  const evidenceMedia = selectAlertEvidenceMediaForAlert(alert);

  return (
    <button
      type="button"
      className="border-border/50 hover:bg-muted/40 flex w-full flex-col gap-3 border-b px-4 py-4 text-left transition-colors last:border-b-0"
      onClick={(event) => onSelect(alert, event.currentTarget)}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-foreground truncate text-sm font-semibold">{alert.cameraName}</div>
          <div className="text-muted-foreground mt-1 text-xs">
            {new Date(alert.ts).toLocaleString()}
          </div>
        </div>
        <Badge
          variant={
            alert.severity === 'critical'
              ? 'destructive'
              : alert.severity === 'high'
                ? 'default'
                : 'secondary'
          }
          className="shrink-0 uppercase"
        >
          {severityLabel(alert.severity)}
        </Badge>
      </div>

      <div className="space-y-2">
        <AlertReplayBadge alert={alert} />
        <div className="text-foreground text-sm font-medium">{alert.typeLabel}</div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary" className="uppercase">
            {tDashboard(alertCategoryLabelKey(alert.category as AlertFilterState['category']))}
          </Badge>
          {locationParts.length > 0 ? (
            <Badge variant="outline">{locationParts.join(' · ')}</Badge>
          ) : null}
          {alert.source === 'live' ? <Badge variant="outline">{t('live.badge')}</Badge> : null}
          {alert.deliveryTruth ? (
            <Badge variant="secondary" className="border-indigo-500/30 text-indigo-400">
              {formatCustomerDeliveryTruth(alert.deliveryTruth)}
            </Badge>
          ) : null}
          <AlertTagChips tags={alert.alertTags} />
        </div>
      </div>

      {evidenceMedia.imageUrl || evidenceMedia.videoUrl ? (
        <AlertSnapshotImage
          src={evidenceMedia.imageUrl}
          fallbackVideoSrc={evidenceMedia.videoUrl}
          alt={t('table.snapshotThumbnailAlt')}
          width={320}
          height={180}
          className="h-40 w-full rounded-lg object-cover"
          fallbackClassName="h-40 w-full rounded-lg"
        />
      ) : null}

      <div className="space-y-1">
        <p className="text-muted-foreground text-sm">{alert.payloadShort || alert.typeLabel}</p>
        {warnings.length > 0 ? (
          <p className="text-xs text-amber-500">{warnings.join(' · ')}</p>
        ) : null}
      </div>
    </button>
  );
}

interface AlertFiltersContentProps {
  filtersState: ReturnType<typeof useAlertFilters>;
  alertTypeOptions: AlertTypeOption[];
  categoryOptions: string[];
  tagOptions: string[];
  cameraOptionsMeta: CameraOptionMeta[];
  floorOptions: [string, string][];
  zoneOptionsForDraft: { id: string; name: string; floorId?: string }[];
}

// ─── AlertFiltersContent ──────────────────────────────────────────────────────
// Must stay at module scope. Defined inside AlertsPage it would be a new component type on
// every render, remounting the filter inputs and losing focus mid-typing (React error #185).
function AlertFiltersContent({
  filtersState,
  alertTypeOptions,
  categoryOptions,
  tagOptions,
  cameraOptionsMeta,
  floorOptions,
  zoneOptionsForDraft,
}: AlertFiltersContentProps) {
  const locale = useLocale();
  const tDashboard = useTranslations('dashboard');
  const t = useTranslations('alerts');
  const severityLabel = useSeverityLabel();
  const cameraMetadataMap = useMemo(() => buildAlertsCameraMetadataMap(cameraOptionsMeta), [cameraOptionsMeta]);
  const selectedCameraMeta = cameraMetadataMap.get(filtersState.filters.cameraId) ??
    cameraMetadataMap.get(normalizeId(filtersState.filters.cameraId));
  return (
    <div className="space-y-4 pb-2">
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label className="text-muted-foreground text-xs uppercase tracking-wide">
            {t('filters.severity')}
          </Label>
          {filtersState.filters.severity !== 'all' && (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground text-[10px] transition-colors"
              onClick={() => filtersState.update({ severity: 'all' })}
            >
              {t('filters.clear')}
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 pt-1">
          {(['low', 'medium', 'high', 'critical'] as const).map((sev) => {
            const isSelected =
              filtersState.filters.severity !== 'all' &&
              filtersState.filters.severity.split(',').includes(sev);
            return (
              <Button
                key={sev}
                type="button"
                variant={isSelected ? 'default' : 'outline'}
                size="sm"
                className={cn(
                  'h-8 border px-2.5 text-xs capitalize transition-all',
                  isSelected
                    ? sev === 'critical'
                      ? 'border-red-500 bg-red-500 text-white hover:bg-red-600'
                      : sev === 'high'
                        ? 'border-orange-500 bg-orange-500 text-white hover:bg-orange-600'
                        : sev === 'medium'
                          ? 'border-amber-500 bg-amber-500 text-white hover:bg-amber-600'
                          : 'border-emerald-500 bg-emerald-500 text-white hover:bg-emerald-600'
                    : 'hover:bg-muted text-foreground',
                )}
                aria-pressed={isSelected}
                onClick={() => {
                  let current =
                    filtersState.filters.severity === 'all'
                      ? []
                      : filtersState.filters.severity.split(',');
                  if (isSelected) {
                    current = current.filter((s) => s !== sev);
                  } else {
                    current.push(sev);
                  }
                  filtersState.update({ severity: current.length > 0 ? current.join(',') : 'all' });
                }}
              >
                {severityLabel(sev)}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.type')}
        </Label>
        <Select
          value={filtersState.filters.type}
          onValueChange={(type) => filtersState.update({ type })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allTypes')}</SelectItem>
            {alertTypeOptions.map((option) => (
              <SelectItem key={option.key} value={option.key}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.category')}
        </Label>
        <Select
          value={filtersState.filters.category}
          onValueChange={(category) =>
            filtersState.update({ category: category as AlertFilterState['category'] })
          }
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tDashboard('common.categoryAll')}</SelectItem>
            {categoryOptions.map((c) => (
              <SelectItem key={c} value={c}>
                {tDashboard(alertCategoryLabelKey(c as AlertFilterState['category']))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {tDashboard('alertsPage.tags')}
        </Label>
        <Select
          value={filtersState.filters.tag}
          onValueChange={(tag) => filtersState.update({ tag })}
          disabled={tagOptions.length === 0}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tDashboard('alertsPage.allTags')}</SelectItem>
            {tagOptions.map((tag) => (
              <SelectItem key={tag} value={tag}>
                {alertTagDisplayLabel(tag, locale)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.camera')}
        </Label>
        <Select
          value={selectedCameraMeta?.key ?? filtersState.filters.cameraKey}
          onValueChange={(cameraKey) => {
            const meta = cameraOptionsMeta.find((m) => m.key === cameraKey);
            filtersState.update({ cameraKey, cameraId: meta?.cameraId ?? cameraKey });
          }}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allCameras')}</SelectItem>
            {filtersState.filters.cameraId !== 'all' &&
            !selectedCameraMeta ? (
              <SelectItem value={filtersState.filters.cameraKey}>
                {filtersState.filters.cameraId}
              </SelectItem>
            ) : null}
            {cameraOptionsMeta.map((meta) => (
              <SelectItem key={meta.key} value={meta.key}>
                {meta.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.floor')}
        </Label>
        <Select
          value={filtersState.filters.floorId}
          onValueChange={(floorId) => filtersState.update({ floorId, zoneId: 'all' })}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allFloors')}</SelectItem>
            {floorOptions.map(([fid, fname]) => (
              <SelectItem key={fid} value={fid}>
                {fname}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.zone')}
        </Label>
        <Select
          value={filtersState.filters.zoneId}
          onValueChange={(zoneId) => filtersState.update({ zoneId })}
          disabled={zoneOptionsForDraft.length === 0}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t('filters.allZones')}</SelectItem>
            {zoneOptionsForDraft.map((zone) => (
              <SelectItem key={zone.id} value={zone.id}>
                {zone.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.timeRange')}
        </Label>
        <TimeRangePicker
          value={filtersState.filters.range}
          onChange={(range) => filtersState.update({ range })}
        />
      </div>
      <div className="space-y-2">
        <Label className="text-muted-foreground text-xs uppercase tracking-wide">
          {t('filters.search')}
        </Label>
        <Input
          placeholder={t('filters.searchPlaceholder')}
          value={filtersState.filters.query}
          onChange={(event) => filtersState.update({ query: event.target.value })}
        />
      </div>
      <div className="bg-card/95 border-border/40 sticky bottom-0 -mx-1 flex border-t px-1 py-3 backdrop-blur">
        <Button variant="secondary" size="sm" onClick={filtersState.reset} type="button">
          {t('filters.reset')}
        </Button>
      </div>
    </div>
  );
}

const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
const ALERT_SORT_KEYS: AlertsTableSortKey[] = [
  'time',
  'camera',
  'severity',
  'category',
  'snapshot',
  'summary',
];

export default function AlertsPage() {
  const { siteId: globalSiteId } = useGlobalSiteScope();
  const searchParams = useSearchParams();
  const linkedAlertId = searchParams?.get('alertId')?.trim() ?? '';
  const initialCameraId = searchParams?.get('cameraId') ?? undefined;
  const currentSearch = searchParams?.toString() ?? '';
  const pathname = usePathname();
  const router = useRouter();
  const locale = useLocale();
  const tDashboard = useTranslations('dashboard');
  const t = useTranslations('alerts');
  const severityLabel = useSeverityLabel();
  const warningCopy = useAlertWarningCopy();
  const messages = useMessages();
  const tableColumnLabels: Record<AlertsTableSortKey, string> = {
    time: tDashboard('alertsPage.columns.time'),
    camera: tDashboard('alertsPage.columns.cameraType'),
    severity: tDashboard('alertsPage.columns.severity'),
    category: tDashboard('alertsPage.columns.category'),
    snapshot: tDashboard('alertsPage.columns.snapshot'),
    summary: tDashboard('alertsPage.columns.summary'),
  };

  const { data: session } = useSession();
  const scope = useAuthenticatedScope();
  const sites = useFiltersStore((state) => state.sites);
  const siteOptions = useMemo(() => sites.filter((site) => site.registered), [sites]);

  const [page, setPage] = useState(() => {
    if (linkedAlertId) return 1;
    const p = parseInt(searchParams?.get('page') ?? '1', 10);
    return isNaN(p) || p < 1 ? 1 : p;
  });
  const [limit, setLimit] = useState<number>(() => {
    const l = parseInt(searchParams?.get('limit') ?? '50', 10);
    return PAGE_SIZE_OPTIONS.includes(l) ? l : 50;
  });
  const [sortState, setSortState] = useState<AlertsTableSortState>({
    key: ALERT_SORT_KEYS.includes(searchParams?.get('sort') as AlertsTableSortKey)
      ? (searchParams?.get('sort') as AlertsTableSortKey)
      : 'time',
    direction: searchParams?.get('sortDirection') === 'asc' ? 'asc' : 'desc',
  });

  const locationSearchRef = useRef(currentSearch);
  const pendingLocationSearchRef = useRef<string | null>(null);
  const currentScopeRef = useRef<string | null>(null);
  const skipUrlWriteRef = useRef(false);
  const resetUrlRef = useRef(false);
  const exitLinkedAlertRef = useRef(false);
  const navigationModeRef = useRef<'push' | 'replace'>('replace');
  const [urlReady, setUrlReady] = useState(false);

  const handleFilterUpdate = useCallback((patch: Partial<AlertFilterState>) => {
    exitLinkedAlertRef.current = true;
    navigationModeRef.current =
      Object.keys(patch).length === 1 && patch.query !== undefined ? 'replace' : 'push';
    setPage(1);
  }, []);
  const handleFilterReset = useCallback(() => {
    resetUrlRef.current = true;
    navigationModeRef.current = 'replace';
    setPage(1);
    setLimit(50);
    setSortState({ key: 'time', direction: 'desc' });
    if (scope) rememberAlertsUrl(scope, '');
  }, [scope]);
  const localFiltersState = useAlertFilters(
    initialCameraId ?? undefined,
    searchParams ?? undefined,
    handleFilterUpdate,
    handleFilterReset,
  );
  const filtersState = {
    ...localFiltersState,
    filters: { ...localFiltersState.filters, siteId: globalSiteId },
  };
  const syncFiltersFromSearchParams = filtersState.syncFromSearchParams;

  const applyLocationSearch = useCallback(
    (search: string) => {
      const params = new URLSearchParams(search);
      const parsedPage = params.get('alertId')?.trim() ? 1 : Number.parseInt(params.get('page') ?? '1', 10);
      const parsedLimit = Number.parseInt(params.get('limit') ?? '50', 10);
      const parsedSort = params.get('sort') as AlertsTableSortKey | null;
      syncFiltersFromSearchParams(params.get('cameraId') ?? undefined, params);
      setPage(Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1);
      setLimit(PAGE_SIZE_OPTIONS.includes(parsedLimit) ? parsedLimit : 50);
      setSortState({
        key: parsedSort && ALERT_SORT_KEYS.includes(parsedSort) ? parsedSort : 'time',
        direction: params.get('sortDirection') === 'asc' ? 'asc' : 'desc',
      });
    },
    [syncFiltersFromSearchParams],
  );

  useEffect(() => {
    if (!scope) {
      setUrlReady(false);
      return;
    }
    const previousScope = currentScopeRef.current;
    const storedScopeChanged = clearPreviousAlertsScope(scope);
    const scopeChanged = Boolean(previousScope && previousScope !== scope) || storedScopeChanged;
    currentScopeRef.current = scope;

    if (previousScope !== scope) {
      const sourceSearch = scopeChanged ? '' : currentSearch;
      const rememberedSearch = readRememberedAlertsUrl(scope);
      const resolvedParams = new URLSearchParams(resolveAlertsSearch(sourceSearch, rememberedSearch));
      resolvedParams.set('siteId', globalSiteId);
      const resolvedSearch = resolvedParams.toString();
      if (resolvedSearch !== currentSearch) {
        pendingLocationSearchRef.current = resolvedSearch;
        setUrlReady(false);
        const target = resolvedSearch ? `${pathname}?${resolvedSearch}` : pathname;
        router.replace(target as Route, { scroll: false });
        return;
      }
      locationSearchRef.current = currentSearch;
      skipUrlWriteRef.current = true;
      applyLocationSearch(currentSearch);
      rememberAlertsUrl(scope, currentSearch);
      setUrlReady(true);
      return;
    }

    if (
      pendingLocationSearchRef.current !== null &&
      pendingLocationSearchRef.current !== currentSearch
    ) {
      pendingLocationSearchRef.current = null;
    }

    if (pendingLocationSearchRef.current === currentSearch) {
      pendingLocationSearchRef.current = null;
      locationSearchRef.current = currentSearch;
      skipUrlWriteRef.current = true;
      applyLocationSearch(currentSearch);
      rememberAlertsUrl(scope, currentSearch);
      setUrlReady(true);
      return;
    }

    if (locationSearchRef.current !== currentSearch) {
      locationSearchRef.current = currentSearch;
      skipUrlWriteRef.current = true;
      applyLocationSearch(currentSearch);
      rememberAlertsUrl(scope, currentSearch);
      setUrlReady(true);
    }
  }, [applyLocationSearch, currentSearch, pathname, router, scope, globalSiteId]);

  useEffect(() => {
    if (!urlReady || !scope || currentScopeRef.current !== scope) return;
    if (pendingLocationSearchRef.current !== null) return;
    if (skipUrlWriteRef.current) {
      skipUrlWriteRef.current = false;
      return;
    }

    if (resetUrlRef.current) {
      resetUrlRef.current = false;
      const resetSearch = new URLSearchParams({ siteId: globalSiteId }).toString();
      pendingLocationSearchRef.current = resetSearch;
      router.replace(`${pathname}?${resetSearch}` as Route, { scroll: false });
      return;
    }

    const params = new URLSearchParams(
      exitLinkedAlertRef.current ? clearLinkedAlertSearch(currentSearch) : currentSearch,
    );
    exitLinkedAlertRef.current = false;
    const setFilterParam = (key: string, value: string, defaultValue: string) => {
      if (value && value !== defaultValue) params.set(key, value);
      else params.delete(key);
    };
    const filters = filtersState.filters;
    setFilterParam('severity', filters.severity, ALERT_FILTER_DEFAULT.severity);
    setFilterParam('type', filters.type, ALERT_FILTER_DEFAULT.type);
    setFilterParam('category', filters.category, ALERT_FILTER_DEFAULT.category);
    setFilterParam('cameraId', filters.cameraId, ALERT_FILTER_DEFAULT.cameraId);
    params.set('siteId', globalSiteId);
    setFilterParam('floorId', filters.floorId, ALERT_FILTER_DEFAULT.floorId);
    setFilterParam('zoneId', filters.zoneId, ALERT_FILTER_DEFAULT.zoneId);
    setFilterParam('tag', filters.tag, ALERT_FILTER_DEFAULT.tag);
    setFilterParam('query', filters.query, ALERT_FILTER_DEFAULT.query);
    if (filters.range.from) params.set('from', String(new Date(filters.range.from).getTime()));
    else params.delete('from');
    if (filters.range.to) params.set('to', String(new Date(filters.range.to).getTime()));
    else params.delete('to');
    setFilterParam('page', String(page), '1');
    setFilterParam('limit', String(limit), '50');
    setFilterParam('sort', sortState.key, 'time');
    setFilterParam('sortDirection', sortState.direction, 'desc');

    const nextSearch = params.toString();
    rememberAlertsUrl(scope, nextSearch);
    if (nextSearch === currentSearch) return;

    pendingLocationSearchRef.current = nextSearch;
    const target = nextSearch ? `${pathname}?${nextSearch}` : pathname;
    if (navigationModeRef.current === 'push') {
      router.push(target as Route, { scroll: false });
    } else {
      router.replace(target as Route, { scroll: false });
    }
    navigationModeRef.current = 'replace';
  }, [
    currentSearch,
    filtersState.filters,
    limit,
    page,
    pathname,
    router,
    sortState,
    scope,
    urlReady,
    globalSiteId,
  ]);

  const [bannerIndex, setBannerIndex] = useState(0);

  const handleSort = useCallback((key: AlertsTableSortKey) => {
    navigationModeRef.current = 'push';
    setSortState((current) => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));
  }, []);

  // Resolve against the complete registry, before applying the selected site to UI options.
  const {
    cameras: inventoryCameras,
    loading: inventoryCamerasLoading,
    error: inventoryCamerasError,
    stale: inventoryCamerasStale,
    registryComplete,
  } = useInventoryCameras();
  const cameraScope = resolveAlertsCameraScope(filtersState.filters.cameraId, inventoryCameras, {
    tenantId: scope ? session?.tenant?.trim() || null : null,
    siteId: globalSiteId,
    ready: Boolean(scope) && currentScopeRef.current === scope && urlReady && registryComplete && !inventoryCamerasLoading && !inventoryCamerasError && inventoryCamerasStale !== true,
  });
  const cameraMembershipFilters = {
    ...filtersState.filters,
    cameraId: alertsCameraMembershipId(filtersState.filters.cameraId, cameraScope.cameraId),
  };
  const queryFilters: AlertsFilter = useMemo(
    () => ({
      ...filtersState.filters,
      cameraId: cameraScope.cameraId,
      alertId: searchParams?.get('alertId') ?? undefined,
      view: searchParams?.get('alertId') ? 'events' : 'incidents',
      projection: searchParams?.get('alertId') ? undefined : 'summary',
      timeBasis:
        searchParams?.get('timeBasis') === 'detection_event_time'
          ? 'detection_event_time'
          : undefined,
      page,
      limit,
      from: filtersState.filters.range.from
        ? new Date(filtersState.filters.range.from).getTime()
        : undefined,
      to: filtersState.filters.range.to
        ? new Date(filtersState.filters.range.to).getTime()
        : undefined,
    }),
    [filtersState.filters, cameraScope.cameraId, page, limit, searchParams],
  );

  const { alerts, loading, error, total, updatedAt, stale } = useAlerts(queryFilters, {
    enabled: Boolean(scope) && currentScopeRef.current === scope && (linkedAlertId ? urlReady : cameraScope.available),
  });
  const { taxonomy, taxonomyByKey, isTaxonomyTrusted } = useAlertTaxonomy();
  const liveRows = useAlertsStream((state) =>
    scope && state.scope === scope ? state.rows : EMPTY_ALERT_ROWS,
  );
  const connected = useAlertsStream((state) => Boolean(scope && state.scope === scope && state.connected));

  const alertTypeMessages = useMemo(() => {
    if (!isMessageRecord(messages)) {
      return null;
    }
    const dashboardMessages = messages.dashboard;
    if (!isMessageRecord(dashboardMessages)) {
      return null;
    }
    const alertTypesMessages = dashboardMessages.alertTypes;
    return isMessageRecord(alertTypesMessages) ? alertTypesMessages : null;
  }, [messages]);

  const translateAlertType = useCallback(
    (typeKey: string) => {
      const normalizedKey = normalizeAlertTypeKey(typeKey);
      if (normalizedKey && alertTypeMessages) {
        const localized = alertTypeMessages[normalizedKey];
        if (typeof localized === 'string' && localized.trim()) {
          return localized;
        }
      }
      return typeKey;
    },
    [alertTypeMessages],
  );

  /* ─────────────────────────────────────────────────────────────────────────────
   * Registry Data & Meta Mappings
   * ───────────────────────────────────────────────────────────────────────────── */
  // Reuse the single inventoryCameras fetch above — deduplication of useInventoryCameras()
  const registryCameras = inventoryCameras.filter((camera) => camera.permitted !== false &&
    (globalSiteId === 'all' || camera.site === globalSiteId));
  const { agents } = useAgents();
  const { zones } = useZonesRegistry();

  const cameraFallbackLabel = unavailableLabel('camera', locale);
  const floorFallbackLabel = unavailableLabel('floor', locale);
  const zoneFallbackLabel = unavailableLabel('zone', locale);
  const watchlistMatchSummary = t('summary.watchlistMatch');

  const registryCameraMap = useMemo(() => {
    const metadata: CameraOptionMeta[] = [];
    const agentMap = new Map(agents.map((a) => [a.id, a.name]));
    const zoneMap = new Map(zones.map((z) => [z.id, z.name]));

    registryCameras.forEach((camera) => {
      // Look up authoritative names
      const floorName = camera.agentId ? agentMap.get(camera.agentId) : undefined;
      const zoneName = camera.zoneId ? zoneMap.get(camera.zoneId) : undefined;

      // Note: camera.agentId is the Floor ID in the inventory system
      const shortKey = normalizeId(camera.cameraId) || camera.cameraId;
      const canonicalKey = camera.id;
      const primaryKey = canonicalKey ?? shortKey;
      if (!primaryKey) return;

      const meta = {
        key: primaryKey,
        cameraId: canonicalKey,
        alias: shortKey,
        label: displayResourceName(camera.name, 'camera', locale),
        siteId: normalizeId(camera.site) || camera.site,
        floorId: camera.agentId,
        floorName,
        zoneId: camera.zoneId,
        zoneName,
      };

      metadata.push(meta);
    });
    return buildAlertsCameraMetadataMap(metadata);
  }, [registryCameras, agents, zones, cameraFallbackLabel, locale]);

  // derived from registryCameraMap (defined below)
  const knownFloorIds = useMemo(
    () =>
      new Set(
        Array.from(registryCameraMap.values())
          .map((meta) => meta.floorId)
          .filter((value): value is string => Boolean(value)),
      ),
    [registryCameraMap],
  );

  const knownZoneIds = useMemo(
    () =>
      new Set(
        Array.from(registryCameraMap.values())
          .map((meta) => meta.zoneId)
          .filter((value): value is string => Boolean(value)),
      ),
    [registryCameraMap],
  );

  const cameraOptionsMeta = useMemo(
    () =>
      Array.from(
        new Map(Array.from(registryCameraMap.values()).map((meta) => [meta.key, meta])).values(),
      ),
    [registryCameraMap],
  );
  const cameraFilterIsUnavailable =
    !linkedAlertId &&
    filtersState.filters.cameraId !== 'all' &&
    !inventoryCamerasLoading &&
    !cameraScope.available;

  const cameraNameMap = useMemo(() => {
    const entries = new Map<string, string>();
    registryCameraMap.forEach((meta, key) => {
      entries.set(key, meta.label);
    });
    const register = (id?: string, name?: string) => {
      const key = normalizeId(id) || id;
      if (!key) {
        return;
      }
      if (!entries.has(key)) {
        entries.set(key, displayResourceName(name, 'camera', locale));
      }
    };
    alerts.forEach((alert) => {
      register(alert.cameraId, alert.cameraName);
    });
    liveRows.forEach((row) => {
      register(row.cameraId);
    });
    return entries;
  }, [alerts, liveRows, registryCameraMap, locale]);

  const liveAlerts = useMemo<DisplayAlert[]>(() => {
    return liveRows.map((row) => {
      const tsValue = typeof row.ts === 'number' ? row.ts : Number(row.ts);
      const payload = row.payload ?? {};
      const snapshotUrl = row.snapshotUrl || (payload as Record<string, unknown>).snapshotUrl;
      const snapshotBucket =
        row.snapshotBucket || (payload as Record<string, unknown>).snapshotBucket;
      const snapshotObjectKey =
        row.snapshotObjectKey || (payload as Record<string, unknown>).snapshotObjectKey;
      const alertRecordingUrl =
        row.alertRecordingUrl || (payload as Record<string, unknown>).alertRecordingUrl;
      const alertRecordingBucket =
        row.alertRecordingBucket || (payload as Record<string, unknown>).alertRecordingBucket;
      const alertRecordingObjectKey =
        row.alertRecordingObjectKey || (payload as Record<string, unknown>).alertRecordingObjectKey;
      const watchlistPersonId =
        row.watchlistPersonId ?? (payload as Record<string, unknown>).watchlistPersonId;
      const severity = (row.severity?.toLowerCase?.() ?? row.severity) as DisplayAlert['severity'];
      const readableSummary = resolveReadableAlertSummary(
        row.incidentSummary,
        payload.incidentSummary,
        payload.summary,
        payload.description,
        payload.message,
        payload.text,
        payload.title,
      );
      const cameraKey = normalizeId(row.cameraId) || row.cameraId;
      const typeKey = normalizeAlertTypeKey(row.type) || row.type;
      const typeLabel = resolveAlertTypeDisplayLabel(typeKey, taxonomyByKey, translateAlertType, locale);
      const registryMeta = registryCameraMap.get(cameraKey);
      const isCameraRegistered = Boolean(registryMeta);
      const floorId = registryMeta?.floorId;
      const zoneId = registryMeta?.zoneId;
      const isFloorRegistered = !floorId || knownFloorIds.has(floorId);
      const isZoneRegistered = !zoneId || knownZoneIds.has(zoneId);
      const isTypeInTaxonomy = isAlertTypeInTaxonomy(typeKey, taxonomyByKey, isTaxonomyTrusted);
      const alertId = row.id ?? `${row.cameraId}-${tsValue}`;
      return {
        id: alertId,
        ts: new Date(tsValue).toISOString(),
        cameraId: cameraKey,
        siteId: registryMeta?.siteId,
        cameraName:
          withTestReplay(registryMeta?.label ?? cameraNameMap.get(cameraKey) ?? cameraFallbackLabel, isTestReplay(row)),
        floorId,
        floorName: registryMeta?.floorName,
        zoneId,
        zoneName: registryMeta?.zoneName,
        type: typeKey,
        typeLabel,
        severity,
        category: resolveAlertCategory(row.type, taxonomyByKey, row.category),
        snapshotUrl: selectAlertEvidenceMedia({
          alertId,
          snapshotUrl: typeof snapshotUrl === 'string' ? snapshotUrl : undefined,
          snapshotBucket: typeof snapshotBucket === 'string' ? snapshotBucket : undefined,
          snapshotObjectKey: typeof snapshotObjectKey === 'string' ? snapshotObjectKey : undefined,
        }).imageUrl,
        snapshotBucket: typeof snapshotBucket === 'string' ? snapshotBucket : undefined,
        snapshotObjectKey: typeof snapshotObjectKey === 'string' ? snapshotObjectKey : undefined,
        alertRecordingUrl: selectAlertEvidenceMedia({
          alertId,
          alertRecordingUrl: typeof alertRecordingUrl === 'string' ? alertRecordingUrl : undefined,
          alertRecordingBucket:
            typeof alertRecordingBucket === 'string' ? alertRecordingBucket : undefined,
          alertRecordingObjectKey:
            typeof alertRecordingObjectKey === 'string' ? alertRecordingObjectKey : undefined,
        }).videoUrl,
        alertRecordingBucket:
          typeof alertRecordingBucket === 'string' ? alertRecordingBucket : undefined,
        alertRecordingObjectKey:
          typeof alertRecordingObjectKey === 'string' ? alertRecordingObjectKey : undefined,
        watchlistPersonId: typeof watchlistPersonId === 'string' ? watchlistPersonId : undefined,
        alertTags: isTestReplay(row) ? Array.from(new Set(['test-replay', ...(row.alertTags ?? [])])) : row.alertTags,
        incidentSummary: readableSummary,
        presentation: row.presentation,
        payload: readableSummary ? { ...payload, summary: readableSummary } : payload,
        payloadShort: readableSummary ?? shortenPayload(payload, watchlistMatchSummary),
        incidentId: row.incidentId,
        incidentStatus: row.incidentStatus,
        snapshotAt: row.snapshotAt,
        recordingAt: row.recordingAt,
        firstSeenAt: row.incidentFirstSeenAt,
        lastSeenAt: row.incidentLastSeenAt,
        detectionCount: row.incidentDetectionCount,
        notificationEventId: row.incidentNotificationEventId,
        source: 'live' as const,
        tsValue,
        isCameraRegistered,
        isFloorRegistered,
        isZoneRegistered,
        isTypeInTaxonomy,
      };
    });
  }, [
    liveRows,
    cameraNameMap,
    registryCameraMap,
    knownFloorIds,
    knownZoneIds,
    taxonomyByKey,
    isTaxonomyTrusted,
    translateAlertType,
    locale,
    cameraFallbackLabel,
    watchlistMatchSummary,
  ]);

  const historyAlerts = useMemo<DisplayAlert[]>(() => {
    return alerts.map((alert) => {
      const tsValue = new Date(alert.ts).getTime();
      const cameraKey = normalizeId(alert.cameraId) || alert.cameraId;
      const typeKey = normalizeAlertTypeKey(alert.type) || alert.type;
      const typeLabel = resolveAlertTypeDisplayLabel(typeKey, taxonomyByKey, translateAlertType, locale);
      const registryMeta = cameraKey ? registryCameraMap.get(cameraKey) : undefined;
      const normalizedFloorId =
        registryMeta?.floorId ?? (alert.floorId ? normalizeId(alert.floorId) : undefined);
      const normalizedZoneId =
        registryMeta?.zoneId ?? (alert.zoneId ? normalizeId(alert.zoneId) : undefined);
      const isCameraRegistered = Boolean(registryMeta);
      const isFloorRegistered = !normalizedFloorId || knownFloorIds.has(normalizedFloorId);
      const isZoneRegistered = !normalizedZoneId || knownZoneIds.has(normalizedZoneId);
      const isTypeInTaxonomy = isAlertTypeInTaxonomy(typeKey, taxonomyByKey, isTaxonomyTrusted);
      return {
        ...alert,
        payloadShort:
          alert.incidentSummary ||
          (alert.payloadShort === 'snapshot' ? '' : alert.payloadShort) ||
          shortenPayload(alert.payload, watchlistMatchSummary),
        cameraId: cameraKey,
        cameraName:
          withTestReplay(registryMeta?.label ?? displayResourceName(alert.cameraName, 'camera', locale), isTestReplay(alert)),
        floorId: normalizedFloorId,
        floorName:
          registryMeta?.floorName ||
          alert.floorName ||
          (normalizedFloorId
            ? floorFallbackLabel
            : undefined),
        zoneId: normalizedZoneId,
        zoneName:
          registryMeta?.zoneName ||
          alert.zoneName ||
          (normalizedZoneId
            ? zoneFallbackLabel
            : undefined),
        type: typeKey,
        typeLabel,
        category: resolveAlertCategory(alert.type, taxonomyByKey, alert.category),
        alertTags: isTestReplay(alert) ? Array.from(new Set(['test-replay', ...(alert.alertTags ?? [])])) : alert.alertTags,
        snapshotAt: alert.latestImage?.capturedAt,
        recordingAt: alert.alertRecordingUrl ? tsValue : undefined,
        source: 'history' as const,
        tsValue,
        isCameraRegistered,
        isFloorRegistered,
        isZoneRegistered,
        isTypeInTaxonomy,
      };
    });
  }, [
    alerts,
    registryCameraMap,
    knownFloorIds,
    knownZoneIds,
    taxonomyByKey,
    isTaxonomyTrusted,
    translateAlertType,
    locale,
    watchlistMatchSummary,
    floorFallbackLabel,
    zoneFallbackLabel,
  ]);

  const observedTypes = useMemo(
    () =>
      [...historyAlerts, ...liveAlerts]
        .map((alert) => alert.type)
        .filter((type): type is string => Boolean(type)),
    [historyAlerts, liveAlerts],
  );

  const observedCategories = useMemo(
    () =>
      [...historyAlerts, ...liveAlerts]
        .map((alert) => alert.category)
        .filter((category): category is NonNullable<DisplayAlert['category']> => Boolean(category)),
    [historyAlerts, liveAlerts],
  );

  const alertTypeOptions = useMemo(
    () =>
      buildAlertTypeOptions({
        taxonomy,
        observedTypes,
        translate: translateAlertType,
        locale,
      }),
    [taxonomy, observedTypes, translateAlertType, locale],
  );

  const categoryOptions = useMemo(
    () =>
      buildAlertCategoryOptions({
        taxonomy,
        observedTypes,
        observedCategories,
      }),
    [taxonomy, observedTypes, observedCategories],
  );

  const tagOptions = useMemo(
    () =>
      Array.from(
        new Set(
          [...historyAlerts, ...liveAlerts]
            .flatMap((alert) => alert.alertTags ?? [])
            .filter((tag): tag is string => Boolean(tag?.trim())),
        ),
      ).sort((left, right) => left.localeCompare(right)),
    [historyAlerts, liveAlerts],
  );

  const floorOptions = useMemo(() => {
    const entries = new Map<string, string>();
    registryCameraMap.forEach((meta) => {
      if (meta.floorId) {
        entries.set(meta.floorId, meta.floorName ?? floorFallbackLabel);
      }
    });
    return Array.from(entries.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [registryCameraMap, floorFallbackLabel]);

  const zoneOptions = useMemo(
    () =>
      Array.from(
        registryCameraMap.values().reduce((acc, meta) => {
          if (meta.zoneId && !acc.has(meta.zoneId)) {
            acc.set(meta.zoneId, {
              name: meta.zoneName ?? zoneFallbackLabel,
              floorId: meta.floorId,
            });
          }
          return acc;
        }, new Map<string, { name: string; floorId?: string }>()),
      )
        .map(([id, meta]) => ({ id, ...meta }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [registryCameraMap, zoneFallbackLabel],
  );

  const zoneOptionsForDraft = useMemo(() => {
    if (filtersState.filters.floorId === 'all') {
      return zoneOptions;
    }
    return zoneOptions.filter((zone) => zone.floorId === filtersState.filters.floorId);
  }, [filtersState.filters.floorId, zoneOptions]);

  /** Number of new live alerts not yet in history (shown as a count badge, not in the table) */
  const liveOnlyCount = useMemo(() => {
    if (linkedAlertId) return 0;
    if (!cameraScope.available) return 0;
    if (page > 1) return 0;
    const apiIds = new Set(historyAlerts.map((a) => a.id));
    const apiIncidentIds = new Set(
      historyAlerts.map((a) => a.incidentId).filter((id): id is string => Boolean(id)),
    );
    return filterAlerts(liveAlerts, cameraMembershipFilters).filter(
      (alert) =>
        !apiIds.has(alert.id) && (!alert.incidentId || !apiIncidentIds.has(alert.incidentId)),
    ).length;
  }, [liveAlerts, historyAlerts, page, cameraScope.available, cameraMembershipFilters, linkedAlertId]);

  const combinedAlerts = useMemo<DisplayAlert[]>(() => {
    if (linkedAlertId) return historyAlerts.filter((alert) => alert.id === linkedAlertId);
    if (!cameraScope.available) return [];
    // Page > 1 → history only (stable pagination)
    const apiAlerts = historyAlerts;
    if (page > 1) return apiAlerts;

    // Refresh known incidents from realtime, then prepend genuinely new incidents.
    const liveFiltered = filterAlerts(liveAlerts, cameraMembershipFilters);
    const liveByIncident = new Map(
      liveAlerts.filter((alert) => alert.incidentId).map((alert) => [alert.incidentId!, alert]),
    );
    const refreshedApiAlerts = apiAlerts.map((history) => {
      const live = history.incidentId ? liveByIncident.get(history.incidentId) : undefined;
      if (!live) return history;
      const historyLastSeenAt = history.lastSeenAt ?? history.tsValue;
      const liveLastSeenAt = live.lastSeenAt ?? live.tsValue;
      const liveIsNewer =
        liveLastSeenAt > historyLastSeenAt ||
        (liveLastSeenAt === historyLastSeenAt &&
          (live.detectionCount ?? 0) >= (history.detectionCount ?? 0));
      const latest = liveIsNewer ? live : history;
      const newestImage = pickNewestEvidence(
        history.snapshotUrl
          ? {
              url: history.snapshotUrl,
              capturedAt: history.latestImage?.capturedAt ?? history.snapshotAt ?? history.tsValue,
            }
          : undefined,
        live.snapshotUrl
          ? { url: live.snapshotUrl, capturedAt: live.snapshotAt ?? live.tsValue }
          : undefined,
      );
      const newestRecording = pickNewestEvidence(
        history.alertRecordingUrl
          ? {
              url: history.alertRecordingUrl,
              capturedAt: history.recordingAt ?? history.tsValue,
            }
          : undefined,
        live.alertRecordingUrl
          ? { url: live.alertRecordingUrl, capturedAt: live.recordingAt ?? live.tsValue }
          : undefined,
      );
      const firstSeenTimes = [live.firstSeenAt, history.firstSeenAt].filter(
        (value): value is number => typeof value === 'number' && Number.isFinite(value),
      );
      const severityRank = (severity: string) =>
        ({ low: 0, medium: 1, attention: 1, high: 2, critical: 3 })[severity.toLowerCase()] ?? 0;
      return {
        ...history,
        ...latest,
        id: latest.id,
        severity:
          severityRank(live.severity) > severityRank(history.severity)
            ? live.severity
            : history.severity,
        source: history.source,
        incidentId: history.incidentId,
        firstSeenAt: firstSeenTimes.length ? Math.min(...firstSeenTimes) : undefined,
        lastSeenAt: Math.max(liveLastSeenAt, historyLastSeenAt),
        detectionCount: Math.max(live.detectionCount ?? 0, history.detectionCount ?? 0),
        notificationEventId: latest.notificationEventId ?? history.notificationEventId,
        snapshotUrl: newestImage?.url,
        snapshotAt: newestImage?.capturedAt,
        alertRecordingUrl: newestRecording?.url,
        recordingAt: newestRecording?.capturedAt,
        alertTags: [...new Set([...(history.alertTags ?? []), ...(live.alertTags ?? [])])],
        sourceEventIds: history.sourceEventIds,
      };
    });
    const apiMembershipFilters =
      queryFilters.timeBasis === 'detection_event_time'
        ? { ...cameraMembershipFilters, range: { from: null, to: null } }
        : cameraMembershipFilters;
    const visibleApiAlerts = refreshedApiAlerts.filter((alert) => {
      const hasRealtimeUpdate = Boolean(alert.incidentId) && liveByIncident.has(alert.incidentId!);
      return !hasRealtimeUpdate || filterAlerts([alert], apiMembershipFilters).length > 0;
    });
    const apiIds = new Set(visibleApiAlerts.map((a) => a.id));
    const apiIncidentIds = new Set(
      visibleApiAlerts.map((alert) => alert.incidentId).filter((id): id is string => Boolean(id)),
    );
    const uniqueLive = liveFiltered
      .filter((alert) =>
        alert.incidentId ? !apiIncidentIds.has(alert.incidentId) : !apiIds.has(alert.id),
      )
      .slice(0, Math.max(0, limit - visibleApiAlerts.length));

    return [...uniqueLive, ...visibleApiAlerts];
  }, [liveAlerts, historyAlerts, page, limit, cameraScope.available, cameraMembershipFilters, queryFilters.timeBasis, linkedAlertId]);

  // API handles filters; the table applies the selected visible-column sort locally.
  const filteredAlerts = useMemo(
    () => sortAlertsForTable(combinedAlerts, sortState),
    [combinedAlerts, sortState],
  );

  const bannerAlerts = useMemo(
    () =>
      sortAlertsForBanner(
        filteredAlerts,
        filtersState.filters.category === 'all'
          ? 'all'
          : (filtersState.filters.category as AlertCategory),
      ),
    [filteredAlerts, filtersState.filters.category],
  );

  useEffect(() => {
    if (!bannerAlerts.length) return;
    const timer = setInterval(() => {
      setBannerIndex((prev) => (prev + 1) % bannerAlerts.length);
    }, 3500);
    return () => clearInterval(timer);
  }, [bannerAlerts.length]);

  useEffect(() => {
    setBannerIndex(0);
  }, [filtersState.filters.category, filtersState.filters.type, filtersState.filters.severity]);

  const banner = bannerAlerts.length > 0 ? (bannerAlerts[bannerIndex] ?? bannerAlerts[0]) : null;

  const exportRows = useMemo(
    () =>
      filteredAlerts.map((alert) => ({
        ts: alert.tsValue,
        cameraId: alert.cameraId,
        type: alert.type,
        category: alert.category,
        severity: alert.severity,
        alertTags: isTestReplay(alert) ? Array.from(new Set(['test-replay', ...(alert.alertTags ?? [])])) : alert.alertTags,
        snapshotUrl: selectAlertEvidenceMedia({
          alertId: alert.id,
          snapshotUrl: alert.snapshotUrl,
          snapshotBucket: alert.snapshotBucket,
          snapshotObjectKey: alert.snapshotObjectKey,
        }).imageUrl,
        alertRecordingUrl: selectAlertEvidenceMedia({
          alertId: alert.id,
          alertRecordingUrl: alert.alertRecordingUrl,
          alertRecordingBucket: alert.alertRecordingBucket,
          alertRecordingObjectKey: alert.alertRecordingObjectKey,
        }).videoUrl,
        watchlistPersonId: alert.watchlistPersonId,
        ...extractAiRuleAlertExportFields(alert.payload),
        // payload excluded from export
      })),
    [filteredAlerts],
  );

  const parentRef = useRef<HTMLDivElement | null>(null);

  const rowVirtualizer = useVirtualizer({
    count: filteredAlerts.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 64,
    overscan: 8,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();

  const [selectedAlert, setSelectedAlert] = useState<DisplayAlert | null>(null);
  const selectedAlertScopeRef = useRef<string | null>(null);
  const alertTriggerRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    setSelectedAlert(null);
    selectedAlertScopeRef.current = null;
    alertTriggerRef.current = null;
  }, [scope]);
  const selectAlert = (alert: DisplayAlert, trigger: HTMLButtonElement) => {
    selectedAlertScopeRef.current = scope;
    alertTriggerRef.current = trigger;
    setSelectedAlert(alert);
  };
  const openedLinkedAlertRef = useRef('');
  const closeAlert = () => {
    setSelectedAlert(null);
    if (!linkedAlertId) return;
    const nextSearch = clearLinkedAlertSearch(currentSearch);
    pendingLocationSearchRef.current = nextSearch;
    if (scope) rememberAlertsUrl(scope, nextSearch);
    router.replace((nextSearch ? `${pathname}?${nextSearch}` : pathname) as Route, { scroll: false });
  };
  useEffect(() => {
    const alertId = linkedAlertId.trim();
    if (!alertId) {
      openedLinkedAlertRef.current = '';
      return;
    }
    if (!scope) return;
    const selectionKey = JSON.stringify([scope, alertId]);
    if (openedLinkedAlertRef.current === selectionKey) return;
    const linkedAlert = combinedAlerts.find((alert) => alert.id.trim() === alertId);
    if (!linkedAlert) return;
    openedLinkedAlertRef.current = selectionKey;
    selectedAlertScopeRef.current = scope;
    setSelectedAlert(linkedAlert);
  }, [combinedAlerts, linkedAlertId, scope]);

  const matchingAlertsTotal = Math.max((total ?? 0) + liveOnlyCount, filteredAlerts.length);
  const visibleStart = filteredAlerts.length > 0 ? (page - 1) * limit + 1 : 0;
  const visibleEnd =
    filteredAlerts.length > 0
      ? Math.min((page - 1) * limit + filteredAlerts.length, matchingAlertsTotal)
      : 0;
  const visibleRowsLabel = filteredAlerts.length > 0 ? `${visibleStart}-${visibleEnd}` : '0';
  const pageCount = Math.max(1, Math.ceil((matchingAlertsTotal || 0) / limit));

  const stats = useMemo(() => {
    return {
      matchingTotal: matchingAlertsTotal,
      critical: filteredAlerts.filter((a) => a.severity === 'critical').length,
      high: filteredAlerts.filter((a) => a.severity === 'high').length,
      cameras: new Set(filteredAlerts.map((a) => a.cameraId)).size,
    };
  }, [filteredAlerts, matchingAlertsTotal]);

  // ── Context panel registration ────────────────────────────────────────────
  // Memoize the element so its reference only changes when filter options change.
  // This is required for the ref-based useRegisterContextPanel to work correctly.
  const filterPanelElement = useMemo(
    () => (
      <AlertFiltersContent
        filtersState={filtersState}
        alertTypeOptions={alertTypeOptions}
        categoryOptions={categoryOptions}
        tagOptions={tagOptions}
        cameraOptionsMeta={cameraOptionsMeta}
        floorOptions={floorOptions}
        zoneOptionsForDraft={zoneOptionsForDraft}
      />
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      filtersState.filters, // re-render filter panel when filter values change
      siteOptions,
      alertTypeOptions,
      categoryOptions,
      tagOptions,
      cameraOptionsMeta,
      floorOptions,
      zoneOptionsForDraft,
    ],
  );
  useRegisterContextPanel(t('filters.panelTitle'), filterPanelElement);

  if (isForbiddenErrorMessage(error)) {
    return (
      <MenuRouteGate menuId="alerts">
        <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
      </MenuRouteGate>
    );
  }

  return (
    <MenuRouteGate menuId="alerts">
      <div className="flex h-full flex-col gap-4 overflow-x-hidden">
        {filtersState.filters.siteId !== 'all' && (
          <p
            data-testid="alerts-site-scope"
            role={
              siteOptions.some((site) => site.id === filtersState.filters.siteId)
                ? undefined
                : 'alert'
            }
            className="text-sm"
          >
            {t('filters.site')}:{' '}
            {siteOptions.find((site) => site.id === filtersState.filters.siteId)?.name ??
              `${filtersState.filters.siteId} (${t('filters.siteUnavailable')})`}
          </p>
        )}
        {/* Live badge strip above table — mobile visible since TopBar PanelRight handles filter trigger */}
        <p
          className="text-muted-foreground text-xs"
          role="status"
          data-testid="alerts-sync-status"
          data-stale={!connected || stale}
        >
          {!connected || stale ? t('live.stale') : t('live.synchronized')}
          {updatedAt !== null && (
            <time dateTime={new Date(updatedAt).toISOString()} data-testid="alerts-last-updated">
              {' · '}
              {t('live.lastUpdated', { time: new Date(updatedAt).toLocaleTimeString() })}
            </time>
          )}
        </p>
        {liveOnlyCount > 0 && (
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-400">
              <Radio className="h-3 w-3" />
              {t('live.newSinceRefresh', { count: liveOnlyCount })}
            </span>
          </div>
        )}

        {cameraFilterIsUnavailable && (
          <p className="text-destructive text-sm" role="alert">
            {filtersState.filters.cameraId}: {inventoryCamerasError ?? warningCopy.unknownCamera}
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label={t('stats.matchingLabel')}
            value={stats.matchingTotal}
            icon={Activity}
            color="bg-blue-500"
            subtitle={t('stats.matchingSubtitle')}
          />
          <StatCard
            label={t('stats.criticalLabel')}
            value={stats.critical}
            icon={Siren}
            color="bg-red-500"
            subtitle={t('stats.criticalSubtitle')}
          />
          <StatCard
            label={t('stats.highLabel')}
            value={stats.high}
            icon={AlertTriangle}
            color="bg-orange-500"
            subtitle={t('stats.highSubtitle')}
          />
          <StatCard
            label={t('stats.camerasLabel')}
            value={stats.cameras}
            icon={CheckCircle2}
            color="bg-emerald-500"
            subtitle={t('stats.camerasSubtitle')}
          />
        </div>

        <div className="border-border/70 bg-card dark:bg-card/60 flex min-h-0 flex-1 flex-col rounded-xl border p-4 shadow-sm">
          <header className="mb-4 flex flex-shrink-0 flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <h1 className="text-lg font-bold tracking-tight">
                {tDashboard('alertsPanel.alerts')}
              </h1>
              <p className="text-muted-foreground text-xs font-medium">{t('page.subtitle')}</p>
            </div>
            <div className="flex w-full flex-col gap-2 lg:w-auto lg:items-end">
              <div className="bg-muted/40 border-border/60 flex items-center gap-1 overflow-x-auto rounded-lg border p-1">
                {ALERT_CATEGORIES.map((category) => (
                  <Button
                    key={category}
                    type="button"
                    size="sm"
                    variant={filtersState.filters.category === category ? 'default' : 'ghost'}
                    className="h-8 shrink-0 px-3 text-xs"
                    onClick={() => filtersState.update({ category })}
                  >
                    {tDashboard(alertCategoryLabelKey(category))}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant={filtersState.filters.category === 'all' ? 'default' : 'ghost'}
                  className="h-8 shrink-0 px-3 text-xs"
                  onClick={() => filtersState.update({ category: 'all' })}
                >
                  {tDashboard('common.categoryAll')}
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                {liveOnlyCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-400">
                    <Radio className="h-3 w-3" />
                    {t('live.countShort', { count: liveOnlyCount })}
                  </span>
                )}
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground text-xs font-medium">
                    {t('table.rowsPerPageLabel')}
                  </span>
                  <Select
                    value={String(limit)}
                    onValueChange={(v) => {
                      navigationModeRef.current = 'push';
                      setLimit(Number(v));
                      setPage(1);
                    }}
                  >
                    <SelectTrigger className="h-8 w-[120px] whitespace-nowrap text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAGE_SIZE_OPTIONS.map((s) => (
                        <SelectItem key={s} value={String(s)}>
                          {t('table.rowsPerPageOption', { count: s })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Badge variant="outline">{t('table.visible', { range: visibleRowsLabel })}</Badge>
                <Badge variant="outline">
                  {t('table.matching', { count: matchingAlertsTotal })}
                </Badge>
                <ExportButtons rows={exportRows} />
              </div>
            </div>
          </header>

          <div className="border-border/60 bg-card/95 dark:bg-card/80 mb-4 min-h-20 flex-shrink-0 rounded-lg border">
            {banner ? (
              <div className="flex h-full w-full items-center gap-2 px-3 py-2">
                <span
                  className={cn(
                    'rounded px-2 py-0.5 text-xs capitalize',
                    sevBadge(banner.severity),
                  )}
                >
                  {severityLabel(banner.severity)}
                </span>
                <Badge variant="secondary" className="uppercase">
                  {tDashboard(
                    alertCategoryLabelKey(banner.category as AlertFilterState['category']),
                  )}
                </Badge>
                <div className="min-w-0 flex-1">
                  <AlertReplayBadge alert={banner} />
                  <div className="text-foreground truncate text-sm" title={banner.typeLabel}>
                    {banner.typeLabel}
                  </div>
                  <div className="text-muted-foreground truncate text-xs" title={banner.cameraName}>
                    {banner.cameraName} - {new Date(banner.ts).toLocaleTimeString()}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-muted-foreground grid h-full place-items-center text-xs">
                {filtersState.filters.category === 'all'
                  ? tDashboard('alertsPanel.noAlerts')
                  : tDashboard('alertsPanel.noAlertsForCategory', {
                      category: tDashboard(alertCategoryLabelKey(filtersState.filters.category)),
                    })}
              </div>
            )}
          </div>

          <div className="border-border/50 bg-background/50 dark:bg-background/40 relative flex-1 overflow-hidden rounded-xl border">
            {loading ? (
              <div className="text-muted-foreground absolute inset-0 grid place-items-center">
                {t('page.loading')}
              </div>
            ) : (
              <div className="flex h-full flex-col">
                {error && (
                  <div className="border-destructive/40 bg-destructive/10 text-destructive m-3 rounded-lg border px-4 py-2 text-sm">
                    {t('page.loadFailed')}
                  </div>
                )}
                <div className="lg:hidden">
                  {filteredAlerts.length === 0 ? (
                    <div className="text-muted-foreground grid min-h-[320px] place-items-center px-6 text-center text-sm">
                      {filtersState.filters.category === 'all'
                        ? tDashboard('alertsPanel.noAlerts')
                        : tDashboard('alertsPanel.noAlertsForCategory', {
                            category: tDashboard(
                              alertCategoryLabelKey(filtersState.filters.category),
                            ),
                          })}
                    </div>
                  ) : (
                    <div className="divide-border/40 divide-y">
                      {filteredAlerts.map((alert) => (
                        <MobileAlertCard key={alert.id} alert={alert} onSelect={selectAlert} />
                      ))}
                    </div>
                  )}
                </div>

                <div className="relative hidden flex-1 overflow-x-auto lg:block" ref={parentRef}>
                  {/* Column header: responsive — on mobile collapse to 3 cols */}
                  <div
                    data-testid="alerts-table-header"
                    className="border-border/60 bg-muted/60 text-muted-foreground sticky top-0 z-10 grid min-w-[1180px] grid-cols-[160px_minmax(220px,1fr)_112px_132px_150px_120px_minmax(280px,1.2fr)] gap-4 border-b px-4 py-3 text-[10px] font-bold uppercase tracking-wider backdrop-blur-sm xl:grid-cols-[170px_minmax(260px,1fr)_128px_144px_170px_128px_minmax(320px,1.4fr)]"
                  >
                    <SortHeaderButton
                      label={tableColumnLabels.time}
                      sortKey="time"
                      sortState={sortState}
                      onSort={handleSort}
                    />
                    <SortHeaderButton
                      label={tableColumnLabels.camera}
                      sortKey="camera"
                      sortState={sortState}
                      onSort={handleSort}
                    />
                    <SortHeaderButton
                      label={tableColumnLabels.severity}
                      sortKey="severity"
                      sortState={sortState}
                      onSort={handleSort}
                    />
                    <SortHeaderButton
                      label={tableColumnLabels.category}
                      sortKey="category"
                      sortState={sortState}
                      onSort={handleSort}
                      className="hidden md:inline-flex"
                    />
                    <span className="hidden md:inline-flex">{tDashboard('alertsPage.tags')}</span>
                    <SortHeaderButton
                      label={tableColumnLabels.snapshot}
                      sortKey="snapshot"
                      sortState={sortState}
                      onSort={handleSort}
                      className="hidden md:inline-flex"
                    />
                    <SortHeaderButton
                      label={tableColumnLabels.summary}
                      sortKey="summary"
                      sortState={sortState}
                      onSort={handleSort}
                      className="hidden md:inline-flex"
                    />
                  </div>
                  <div style={{ height: totalSize, position: 'relative' }}>
                    {virtualRows.map((row) => {
                      const alert = filteredAlerts[row.index];
                      if (!alert) return null;
                      const warnings = buildAlertWarnings(alert, warningCopy);
                      const cameraLabel =
                        warnings.length > 0
                          ? `${alert.cameraName} (${warnings.join(' ')})`
                          : alert.cameraName;
                      const evidenceMedia = selectAlertEvidenceMediaForAlert(alert);
                      return (
                        <button
                          key={row.key}
                          type="button"
                          aria-label={t('table.openDetails', { camera: alert.cameraName })}
                          data-testid={`alert-row-${alert.id}`}
                          className="border-border/40 hover:bg-muted/40 odd:bg-muted/5 grid min-h-[48px] w-full min-w-[1180px] grid-cols-[160px_minmax(220px,1fr)_112px_132px_150px_120px_minmax(280px,1.2fr)] items-center gap-4 border-b border-dashed px-4 py-3 text-left text-sm transition-colors last:border-0 xl:grid-cols-[170px_minmax(260px,1fr)_128px_144px_170px_128px_minmax(320px,1.4fr)]"
                          style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            transform: `translateY(${row.start}px)`,
                          }}
                          onClick={(event) => selectAlert(alert, event.currentTarget)}
                        >
                          {/* Time — short on mobile */}
                          <span className="text-foreground text-xs font-medium">
                            <span className="hidden md:block">
                              {new Date(alert.ts).toLocaleString()}
                            </span>
                            <span className="md:hidden">
                              {new Date(alert.ts).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                          </span>
                          {/* Camera + type combined on mobile */}
                          <span className="text-muted-foreground flex min-w-0 flex-col gap-0.5">
                            <AlertReplayBadge alert={alert} />
                            <span
                              title={cameraLabel}
                              className="text-foreground/90 truncate font-medium"
                            >
                              {alert.cameraName}
                            </span>
                            <span className="text-muted-foreground/80 truncate text-xs">
                              {alert.typeLabel}
                              {(alert.floorName || alert.zoneName) && (
                                <span className="hidden md:inline">
                                  {' '}
                                  ·{' '}
                                  {[alert.floorName, alert.zoneName]
                                    .filter(Boolean)
                                    .map((l) => humanizeLocationLabel(l!))
                                    .join(' · ')}
                                </span>
                              )}
                            </span>
                          </span>
                          {/* Severity */}
                          <span>
                            <Badge
                              variant={
                                alert.severity === 'critical'
                                  ? 'destructive'
                                  : alert.severity === 'high'
                                    ? 'default'
                                    : 'secondary'
                              }
                              className="px-1.5 text-[10px] uppercase"
                            >
                              {severityLabel(alert.severity)}
                            </Badge>
                          </span>
                          {/* Category — hidden on mobile */}
                          <span className="text-muted-foreground hidden md:block">
                            <Badge variant="secondary" className="uppercase">
                              {tDashboard(
                                alertCategoryLabelKey(
                                  alert.category as AlertFilterState['category'],
                                ),
                              )}
                            </Badge>
                          </span>
                          {/* Snapshot — hidden on mobile */}
                          <span className="hidden min-w-0 md:block">
                            <AlertTagChips tags={alert.alertTags} />
                          </span>
                          <span className="hidden items-center gap-2 md:flex">
                            {evidenceMedia.imageUrl || evidenceMedia.videoUrl ? (
                              <AlertSnapshotImage
                                src={evidenceMedia.imageUrl}
                                fallbackVideoSrc={evidenceMedia.videoUrl}
                                alt={t('table.snapshotThumbnailAlt')}
                                width={96}
                                height={54}
                                className="h-14 w-24 rounded-md object-cover"
                                fallbackClassName="h-14 w-24 rounded-md text-[11px]"
                              />
                            ) : null}
                          </span>
                          {/* Summary — hidden on mobile */}
                          <span
                            className="text-muted-foreground hidden min-w-0 flex-col justify-center md:flex"
                            title={alert.payloadShort || undefined}
                          >
                            <span className="truncate">
                              {alert.payloadShort || alert.typeLabel}
                            </span>
                            {alert.detectionCount !== undefined && (
                              <span className="text-muted-foreground/80 truncate text-[11px]">
                                {tDashboard('alertSheet.detectionCount', {
                                  count: alert.detectionCount,
                                  from: new Date(
                                    alert.firstSeenAt ?? alert.tsValue,
                                  ).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }),
                                  to: new Date(
                                    alert.lastSeenAt ?? alert.tsValue,
                                  ).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }),
                                })}
                              </span>
                            )}
                            {alert.deliveryTruth && (
                              <Badge
                                variant="secondary"
                                className="mt-0.5 w-fit border-indigo-500/30 text-[10px] text-indigo-400"
                              >
                                {formatCustomerDeliveryTruth(alert.deliveryTruth)}
                              </Badge>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="border-border/60 bg-muted/30 sticky bottom-0 z-10 mt-auto flex flex-wrap items-center justify-between gap-2 border-t p-2 text-xs">
                  <div className="text-muted-foreground">
                    <span className="hidden sm:inline">
                      {t('table.footer', {
                        range: visibleRowsLabel,
                        total: matchingAlertsTotal,
                        pageSize: limit,
                        page,
                        pages: pageCount,
                      })}
                    </span>
                    <span className="sm:hidden">
                      {t('table.footerCompact', { page, pages: pageCount })}
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        navigationModeRef.current = 'push';
                        setPage((p) => Math.max(1, p - 1));
                      }}
                      disabled={page === 1 || loading}
                      className="h-8 min-w-[40px] px-2"
                      aria-label={t('table.previousPageAria')}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      <span className="ml-1 hidden sm:inline">{t('table.previous')}</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        navigationModeRef.current = 'push';
                        setPage((p) => p + 1);
                      }}
                      disabled={
                        matchingAlertsTotal === 0 || page * limit >= matchingAlertsTotal || loading
                      }
                      className="h-8 min-w-[40px] px-2"
                      aria-label={t('table.nextPageAria')}
                    >
                      <span className="mr-1 hidden sm:inline">{t('table.next')}</span>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <AlertSheet
          key={scope ?? 'unresolved'}
          alert={
            scope && selectedAlert && selectedAlertScopeRef.current === scope
              ? (combinedAlerts.find((alert) =>
                  queryFilters.view !== 'events' &&
                  !queryFilters.alertId &&
                  selectedAlert.incidentId
                    ? alert.incidentId === selectedAlert.incidentId
                    : alert.id === selectedAlert.id,
                ) ?? (linkedAlertId ? null : selectedAlert))
              : null
          }
          navigationSearch={searchParams?.toString() ?? ''}
          returnFocusTo={alertTriggerRef.current}
          onClose={closeAlert}
        />
      </div>
    </MenuRouteGate>
  );
}

function AlertSheet({
  alert,
  navigationSearch,
  returnFocusTo,
  onClose,
}: {
  alert: DisplayAlert | null;
  navigationSearch: string;
  returnFocusTo: HTMLButtonElement | null;
  onClose: () => void;
}) {
  const tDashboard = useTranslations('dashboard');
  const t = useTranslations('alerts');
  const severityLabel = useSeverityLabel();
  const warningCopy = useAlertWarningCopy();
  const scope = useAuthenticatedScope();
  const currentScopeRef = useRef(scope);
  currentScopeRef.current = scope;
  const [mediaDialog, setMediaDialog] = useState<'snapshot' | 'clip' | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [mediaLoading, setMediaLoading] = useState(true);
  const [mediaRetryToken, setMediaRetryToken] = useState(0);
  const mediaTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryProof[] | null>(null);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [deliveriesFailed, setDeliveriesFailed] = useState(false);
  const warnings = alert ? buildAlertWarnings(alert, warningCopy) : [];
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
  const cameraParams = new URLSearchParams(navigationSearch);
  const recordingParams = new URLSearchParams(navigationSearch);
  const ruleParams = new URLSearchParams(navigationSearch);
  if (alert?.cameraId) {
    cameraParams.set('cameraId', alert.cameraId);
    recordingParams.set('cameraId', alert.cameraId);
    ruleParams.set('cameraId', alert.cameraId);
  }
  if (alert?.siteId) {
    cameraParams.set('siteId', alert.siteId);
    recordingParams.set('siteId', alert.siteId);
    ruleParams.set('siteId', alert.siteId);
  }
  if (alert) {
    const eventTime = alert.tsValue;
    recordingParams.set('from', String(Math.max(0, eventTime - 90_000)));
    recordingParams.set('to', String(eventTime + 90_000));
  }
  if (rule.aiRuleId) ruleParams.set('ruleId', rule.aiRuleId);
  const cameraHref = `/live?${cameraParams.toString()}`;
  const recordingHref = `/recordings?${recordingParams.toString()}`;
  const ruleHref = `/admin/tools/drawing?${ruleParams.toString()}`;
  const deliveryEventId = alert?.notificationEventId ?? alert?.id;

  useEffect(() => {
    setMediaDialog(null);
    setDeliveries(null);
    setDeliveriesFailed(false);
    if (!scope || !deliveryEventId) {
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setDeliveriesLoading(true);
    authenticatedFetch(scope, `/web-api/alerts/${encodeURIComponent(deliveryEventId)}/deliveries`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        // A failed load must not render as "no delivery configured" - this
        // panel exists to answer "was the alert actually delivered?", so an
        // unknown answer has to look unknown.
        if (!response.ok) throw new Error(`deliveries_${response.status}`);
        return (await response.json()) as { data?: DeliveryProof[] };
      })
      .then((payload) => {
        if (cancelled || currentScopeRef.current !== scope) return;
        // A 200 whose body is not the expected shape is still an unknown answer,
        // not an empty one.
        if (Array.isArray(payload.data)) {
          setDeliveries(payload.data);
        } else {
          setDeliveries(null);
          setDeliveriesFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled && currentScopeRef.current === scope) {
          setDeliveries(null);
          setDeliveriesFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled && currentScopeRef.current === scope) setDeliveriesLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [scope, deliveryEventId]);

  return (
    <>
      <Sheet open={!!alert} onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          side="right"
          className="w-full max-w-lg space-y-4 overflow-x-hidden"
          onCloseAutoFocus={(event) => {
            if (returnFocusTo?.isConnected) {
              event.preventDefault();
              returnFocusTo.focus();
            }
          }}
        >
          {alert && (
            <>
              <SheetHeader>
                <SheetTitle className="flex flex-wrap items-center gap-2 pr-6 text-lg font-semibold">
                  <Badge variant="outline" className="uppercase">
                    {severityLabel(alert.severity)}
                  </Badge>
                  <Badge variant="secondary" className="uppercase">
                    {tDashboard(
                      alertCategoryLabelKey(alert.category as AlertFilterState['category']),
                    )}
                  </Badge>
                  <AlertReplayBadge alert={alert} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{alert.typeLabel}</span>
                </SheetTitle>
                <SheetDescription className="text-muted-foreground min-w-0 text-sm [overflow-wrap:anywhere]">
                  {new Date(alert.ts).toLocaleString()} - {alert.cameraName}
                </SheetDescription>
                {(alert.floorName || alert.zoneName) && (
                  <p className="text-muted-foreground text-xs">
                    {[alert.floorName, alert.zoneName].filter(Boolean).join(' · ')}
                  </p>
                )}
                {alert.alertTags?.length ? (
                  <div className="pt-1">
                    <AlertTagChips tags={alert.alertTags} />
                  </div>
                ) : null}
                <IncidentSummaryDetails
                  summary={alert.incidentSummary ?? alert.payloadShort}
                  ruleName={alert.presentation?.ruleName}
                  drawingAreaName={alert.presentation?.drawingAreaName}
                  drawingAreaReferenced={alert.presentation?.drawingAreaReferenced}
                  detectionCount={alert.detectionCount}
                  firstSeenAt={alert.firstSeenAt ?? alert.tsValue}
                  lastSeenAt={alert.lastSeenAt ?? alert.tsValue}
                  payload={alert.payload}
                />
                {warnings.length > 0 && (
                  <p className="text-xs text-amber-400">{warnings.join(' ')}</p>
                )}
                {alert.watchlistPersonId && (
                  <p className="text-muted-foreground text-xs">
                    {t('detail.watchlistMatchLabel')}:{' '}
                    <Link
                      href={`/watchlist?personId=${encodeURIComponent(alert.watchlistPersonId)}`}
                      className="font-semibold underline"
                    >
                      {t('detail.watchlistMatchLink')}
                    </Link>
                  </p>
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
                  aria-label={tDashboard('alertSheet.openSnapshotPreview')}
                >
                  <AlertSnapshotImage
                    src={evidenceMedia.imageUrl}
                    fallbackVideoSrc={evidenceMedia.videoUrl}
                    alt={tDashboard('alertsPanel.alerts')}
                    width={640}
                    height={360}
                    className="border-border/60 h-auto w-full rounded-lg border object-cover"
                    videoClassName="border-border/60 aspect-video w-full rounded-lg border bg-black"
                    fallbackClassName="border-border/60 h-40 w-full rounded-lg border"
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
                  {t('detail.viewClip')}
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
                    <Link href={cameraHref as Route}>{tDashboard('alertSheet.openLiveFeed')}</Link>
                  </Button>
                )}
                {alert.cameraId && (
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="h-auto min-w-0 max-w-full whitespace-normal [overflow-wrap:anywhere]"
                  >
                    <Link href={recordingHref as Route}>
                      {tDashboard('alertSheet.openRecording')}
                    </Link>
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
                      {rule.aiRuleName || tDashboard('alertSheet.openRule')}
                    </Link>
                  </Button>
                )}
              </div>
              <section className="border-border/60 rounded-md border p-3 text-xs">
                <h3 className="text-foreground mb-2 text-sm font-semibold">
                  {tDashboard('alertSheet.deliveryTitle')}
                </h3>
                {deliveriesLoading ? (
                  <p className="text-muted-foreground">
                    {tDashboard('alertSheet.deliveryLoading')}
                  </p>
                ) : deliveriesFailed ? (
                  <p className="text-destructive">{tDashboard('alertSheet.deliveryUnavailable')}</p>
                ) : deliveries?.length ? (
                  <dl className="grid grid-cols-[minmax(88px,auto)_1fr] gap-x-3 gap-y-1">
                    {deliveries.map((delivery) => (
                      <div
                        className="contents"
                        key={delivery.id ?? `${delivery.channel}-${delivery.recipientMasked}`}
                      >
                        <dt className="text-muted-foreground">
                          {customerRecipientLabel(delivery)}
                        </dt>
                        <dd className="text-foreground min-w-0 break-words">
                          {formatCustomerDeliveryTruth(delivery)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-muted-foreground">
                    {tDashboard('alertSheet.noDeliveryConfigured')}
                  </p>
                )}
              </section>
              <SheetFooter>
                <Button variant="secondary" onClick={onClose} type="button">
                  {t('detail.close')}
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
                ? tDashboard('alertSheet.recordingClipTitle')
                : tDashboard('alertSheet.snapshotTitle')}
            </DialogTitle>
            <DialogDescription>
              {alert
                ? `${new Date(alert.ts).toLocaleString()} - ${alert.cameraName}`
                : t('detail.evidenceTitle')}
            </DialogDescription>
          </DialogHeader>
          <div className="bg-muted/30 overflow-hidden rounded-lg border">
            {mediaFailed ? (
              <div role="alert" className="flex min-h-64 flex-col items-center justify-center gap-3 p-4 text-sm">
                <p>{tDashboard('alertSheet.mediaUnavailable')}</p>
                <Button variant="outline" onClick={() => {
                  setMediaRetryToken((value) => value + 1);
                  setMediaFailed(false);
                  setMediaLoading(true);
                }}>
                  {tDashboard('alertSheet.historyRetry')}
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
                alt={tDashboard('alertSheet.snapshotAlt')}
                className="max-h-[75vh] w-full object-contain"
                onLoad={() => setMediaLoading(false)}
                onError={() => setMediaFailed(true)}
              />
            ) : (
              <div className="text-muted-foreground flex h-64 items-center justify-center text-sm">
                {tDashboard('alertSheet.mediaUnavailable')}
              </div>
            )}
            {mediaSrc && mediaLoading && !mediaFailed && (
              <p role="status" className="text-muted-foreground p-3 text-center text-sm">
                {tDashboard('alertSheet.mediaLoading')}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
