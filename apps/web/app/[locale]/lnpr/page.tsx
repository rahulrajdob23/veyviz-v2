'use client';

import { displayResourceName, operatorTerm, isTestReplay, withTestReplay } from '@veyviz/shared/dist/domain/operator-presentation';

import * as React from 'react';
import { createCurrentLprResourceResolver } from './current-resource-labels';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  ShieldAlert,
  UserRoundPlus,
} from 'lucide-react';
import { normalizePlateText as normalizePlateSearchText, type AlertListItem } from '@veyviz/shared';
import { useLocale, useTranslations } from 'next-intl';
import { useSession } from 'next-auth/react';
import { AccessDeniedState } from '@/components/access-denied-state';
import { TimeRangePicker, type TimeRangeValue } from '@/components/atoms/time-range-picker';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import SDPreviewCanvas from '@/components/SDPreviewCanvas';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import WebRTCPlayer from '@/components/webrtc/WebRTCPlayer';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import {
  useAlertTaxonomy,
  useAlerts,
  useAgents,
  useInventoryCameras,
  useZonesRegistry,
} from '@/hooks/use-mock-data';
import {
  useLnprInspector,
  useLnprPolicy,
  useLnprRealtime,
  useLnprVisitLedger,
  useLprVisitSummary,
} from '@/hooks/use-lnpr';
import { useToast } from '@/hooks/use-toast';
import { ObservationHistory } from '@/components/lnpr/observation-history';
import { LNPR_NAV_ACCESS, hasAccess } from '@/lib/access-control';
import {
  isAlertTypeInTaxonomy,
  normalizeAlertTypeKey,
  resolveAlertCategory,
  resolveAlertTypeDisplayLabel,
} from '@/lib/alert-taxonomy';
import {
  deriveLprPolicyModeFromToggles,
  formatLprVisitDecisionLabel,
  getLnprStatusClassName,
  getLnprSessionClassName,
  getLprPolicyTogglePreset,
  getLprPolicyClassName,
  hasLnprDetectionBBox,
  isLnprCameraEnabled,
  normalizeLnprCameraId,
  normalizeLnprInspectorResponse,
  type LnprCameraRecord,
  type LnprDetection,
  type LnprPolicyRecord,
  type LnprVisitLedgerEntry,
  type LprVisitDecision,
} from '@/lib/lnpr';
import {
  sortLnprVisitsForTable,
  type LnprTableSortKey,
  type LnprTableSortState,
} from '@/lib/lnpr-table-sort';
import { downloadTextFile } from '@/lib/download-file';
import { isRtlLocale } from '@/lib/i18n';
import { normalizeId } from '@/lib/normalize-id';
import { EMPTY_ALERT_ROWS, useAlertsStream } from '@/store/alertsStream';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { cn } from '@/lib/utils';

const DEFAULT_LIMIT = 20;
const DEFAULT_LPR_RANGE_MS = 7 * 24 * 60 * 60 * 1000;
const lprSurfaceClass = 'border-border bg-card shadow-none dark:border-[#1e2d3e] dark:bg-[#0d1117]';
const lprPanelClass = 'border-border bg-card shadow-none dark:border-[#1e2d3e] dark:bg-[#111820]';
const lprInsetClass = 'border-border bg-muted/40 dark:border-[#1e2d3e] dark:bg-[#151d28]';
const lprMutedTextClass = 'text-muted-foreground dark:text-slate-400';
const lprSubtleTextClass = 'text-muted-foreground dark:text-slate-500';
const lprPlateChipClass =
  'border-border bg-muted/60 text-foreground dark:border-[#2a3f56] dark:bg-[#1a2435] dark:text-slate-100';
const lprActionButtonClass =
  'border-border bg-background text-foreground hover:bg-accent hover:text-accent-foreground dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-200 dark:hover:bg-[#151d28]';
const lprIconButtonClass =
  'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground dark:border-[#2a3f56] dark:bg-[#111820] dark:text-slate-300 dark:hover:bg-[#151d28] dark:hover:text-white';
type LprPolicyFilter = 'all' | 'monitor' | 'auto_allow' | 'restrict' | 'no_special_policy';
type LprVisitDecisionValue = LprVisitDecision['decision'];

const LPR_VISIT_DECISION_ACTIONS: LprVisitDecisionValue[] = [
  'denied_entry',
  'authorized_once',
  'authorized_by_manager',
  'false_read',
  'escalated',
  'resolved',
];

type PendingVisitDecision = {
  visitId: string;
  principalId: string;
  decision: LprVisitDecisionValue;
  idempotencyKey: string;
  approvalNote: string;
};

type VisitDecisionFeedback = {
  visitId: string;
  principalId: string;
  decision: LprVisitDecisionValue;
  idempotencyKey: string;
  approvalNote: string;
  status:
    | 'saving'
    | 'checking'
    | 'saved'
    | 'savedUnavailable'
    | 'retryAvailable'
    | 'unavailable'
    | 'rejected';
  savedDecision?: LprVisitDecision;
  rejectionMessage?: string;
};

const DECISION_STORAGE_ERROR = 'inspector.decisionDialog.storageRetryUnavailable';

function readPendingVisitDecisions(
  storageKey: string,
  principalId: string,
): PendingVisitDecision[] {
  const value: unknown = JSON.parse(window.sessionStorage.getItem(storageKey) ?? '[]');
  if (
    !Array.isArray(value) ||
    !value.every(
      (entry) =>
        entry &&
        typeof entry.visitId === 'string' &&
        entry.visitId.trim() &&
        (entry.principalId === undefined || entry.principalId === principalId) &&
        LPR_VISIT_DECISION_ACTIONS.includes(entry.decision) &&
        typeof entry.idempotencyKey === 'string' &&
        entry.idempotencyKey.length >= 8 &&
        entry.idempotencyKey.length <= 200 &&
        (entry.approvalNote === undefined ||
          (typeof entry.approvalNote === 'string' && entry.approvalNote.length <= 1000)),
    )
  )
    throw new Error(DECISION_STORAGE_ERROR);
  return value.map(({ visitId, principalId: ownerId, decision, idempotencyKey, approvalNote }) => ({
    visitId,
    principalId: ownerId ?? principalId,
    decision,
    idempotencyKey,
    approvalNote:
      typeof approvalNote === 'string' ? approvalNote : formatLprVisitDecisionLabel(decision),
  }));
}

type PolicyDraft = {
  id?: string;
  plateText: string;
  enabled: boolean;
  alertOnDetection: boolean;
  automateGateAccess: boolean;
  restrictEntry: boolean;
  severity: '' | 'low' | 'medium' | 'high' | 'critical';
  notes: string;
};

type VisitLogDraft = {
  purpose: string;
  destination: string;
  passengerCount: string;
  expectedDuration: string;
  contactName: string;
  contactPhone: string;
  badgeRef: string;
  notes: string;
};

type TranslationFn = (
  key: string,
  values?: Record<string, string | number | Date | undefined>,
) => string;
type DurationLabels = {
  unavailable: string;
  hoursShort: string;
  minutesShort: string;
};
type CsvHeaders = {
  visitId: string;
  plateText: string;
  cameraName: string;
  zoneName: string;
  visitStatus: string;
  watchlistStatus: string;
  policyStatus: string;
  direction: string;
  entryAt: string;
  exitAt: string;
  durationSeconds: string;
  passengerCount: string;
  confidence: string;
  snapshotUrl: string;
  recordingUrl: string;
};

function emptyPolicy(): PolicyDraft {
  return {
    plateText: '',
    enabled: true,
    alertOnDetection: true,
    automateGateAccess: false,
    restrictEntry: false,
    severity: '',
    notes: '',
  };
}

function emptyVisit(purpose = ''): VisitLogDraft {
  return {
    purpose,
    destination: '',
    passengerCount: '',
    expectedDuration: '',
    contactName: '',
    contactPhone: '',
    badgeRef: '',
    notes: '',
  };
}

function formatLocalTime(value: string | undefined, locale: string) {
  if (!value) return '--';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(parsed);
}

function formatConfidence(value?: number) {
  return typeof value === 'number' ? `${Math.round(value * 100)}%` : '--';
}

function formatNotificationStatus(status: string, t: TranslationFn, locale: string) {
  if (status === 'pending') return t('inspector.notificationStatuses.pending');
  if (status === 'processing') return t('inspector.notificationStatuses.processing');
  if (status === 'unknown') return t('inspector.notificationStatuses.unknown');
  return operatorTerm(status, locale);
}

/** The three words `formatDuration` needs. Three components on this screen ask for the same set. */
function useDurationLabels(t: TranslationFn): DurationLabels {
  return React.useMemo(
    () => ({
      unavailable: t('ledger.unavailable'),
      hoursShort: t('status.duration.hoursShort'),
      minutesShort: t('status.duration.minutesShort'),
    }),
    [t],
  );
}

function formatDuration(seconds: number | undefined, locale: string, labels: DurationLabels) {
  if (!seconds || seconds <= 0) return labels.unavailable;
  const formatter = new Intl.NumberFormat(locale);
  if (seconds >= 3600) {
    return `${formatter.format(Math.floor(seconds / 3600))}${labels.hoursShort} ${formatter.format(
      Math.floor((seconds % 3600) / 60),
    )}${labels.minutesShort}`;
  }
  return `${formatter.format(Math.floor(seconds / 60))}${labels.minutesShort}`;
}

function createDefaultLprRange(): TimeRangeValue {
  const now = new Date();
  return {
    from: new Date(now.getTime() - DEFAULT_LPR_RANGE_MS),
    to: now,
  };
}

function cameraLabel(camera: LnprCameraRecord, locale: string) {
  return [displayResourceName(camera.name, 'camera', locale), camera.floorLabel, camera.zoneLabel].filter(Boolean).join(' · ');
}

function cameraKey(camera: LnprCameraRecord) {
  return normalizeLnprCameraId(camera);
}

function visitSnapshot(entry: LnprVisitLedgerEntry) {
  return entry.entrySnapshot ?? entry.exitSnapshot ?? entry.snapshots[0];
}

function latestPassengerCount(entry: LnprVisitLedgerEntry) {
  const latestLog = entry.visitorLog[entry.visitorLog.length - 1];
  return latestLog?.passengerCount ?? 0;
}

function exportLprVisitsCsv(
  entries: LnprVisitLedgerEntry[],
  {
    headers,
    formatWatchlist,
    formatPolicy,
    formatSession,
    formatDirection,
    filenamePrefix,
    locale,
  }: {
    headers: CsvHeaders;
    formatWatchlist: (status: LnprVisitLedgerEntry['watchlistStatus']) => string;
    formatPolicy: (status: LnprVisitLedgerEntry['policyStatus']) => string;
    formatSession: (status: LnprVisitLedgerEntry['status']) => string;
    formatDirection: (direction: LnprVisitLedgerEntry['direction']) => string;
    filenamePrefix: string;
    locale: string;
  },
) {
  if (!entries.length) {
    return false;
  }

  const csvHeaders = [
    headers.visitId,
    headers.plateText,
    headers.cameraName,
    headers.zoneName,
    headers.visitStatus,
    headers.watchlistStatus,
    headers.policyStatus,
    headers.direction,
    headers.entryAt,
    headers.exitAt,
    headers.durationSeconds,
    headers.passengerCount,
    headers.confidence,
    headers.snapshotUrl,
    headers.recordingUrl,
  ];
  const toCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = entries.map((entry) => [
    entry.id,
    entry.plateText,
    displayResourceName(entry.cameraName, 'camera', locale),
    displayResourceName(entry.zoneName, 'zone', locale),
    formatSession(entry.status),
    formatWatchlist(entry.watchlistStatus),
    formatPolicy(entry.policyStatus),
    formatDirection(entry.direction),
    entry.entryAt || '',
    entry.exitAt || '',
    entry.durationSeconds ?? '',
    latestPassengerCount(entry) || '',
    typeof entry.confidence === 'number' ? entry.confidence.toFixed(2) : '',
    visitSnapshot(entry)?.imageUrl || '',
    entry.recording?.url || '',
  ]);
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  downloadTextFile(
    `${filenamePrefix}-${timestamp}.csv`,
    [csvHeaders.join(','), ...rows.map((row) => row.map(toCsv).join(','))].join('\n'),
    'text/csv;charset=utf-8',
  );
  return true;
}

function formatWatchlistStatus(status: LnprVisitLedgerEntry['watchlistStatus'], t: TranslationFn) {
  if (status === 'blacklisted') return t('status.watchlist.blacklisted');
  if (status === 'whitelisted') return t('status.watchlist.whitelisted');
  return t('status.watchlist.unknown');
}

function formatPolicyStatus(status: LnprVisitLedgerEntry['policyStatus'], t: TranslationFn) {
  if (status === 'restrict') return t('status.policy.restrict');
  if (status === 'monitor') return t('status.policy.monitor');
  if (status === 'auto_allow') return t('status.policy.autoAllow');
  if (status === 'log_only') return t('status.policy.logOnly');
  return t('status.policy.unconfigured');
}

function formatSessionStatus(status: LnprVisitLedgerEntry['status'], t: TranslationFn) {
  if (status === 'inside') return t('status.session.inside');
  if (status === 'exited') return t('status.session.exited');
  return t('status.session.open');
}

function formatDirectionStatus(direction: LnprVisitLedgerEntry['direction'], t: TranslationFn) {
  if (direction === 'inbound') return t('status.direction.inbound');
  if (direction === 'outbound') return t('status.direction.outbound');
  return t('status.direction.unknown');
}

function formatSeverityStatus(severity: PolicyDraft['severity'] | undefined, t: TranslationFn) {
  if (severity === 'low') return t('status.severity.low');
  if (severity === 'medium') return t('status.severity.medium');
  if (severity === 'high') return t('status.severity.high');
  if (severity === 'critical') return t('status.severity.critical');
  return t('status.severity.none');
}

function formatVisitSessionLabel(entry: LnprVisitLedgerEntry, t: TranslationFn) {
  return formatSessionStatus(entry.status, t);
}

type DisplayAlert = AlertListItem & {
  category?: string;
  source: 'live' | 'history';
  tsValue: number;
  typeLabel: string;
  payloadShort: string;
  snapshotUrl?: string;
  alertRecordingUrl?: string;
  isCameraRegistered: boolean;
  isFloorRegistered: boolean;
  isZoneRegistered: boolean;
  isTypeInTaxonomy: boolean;
  floorName?: string;
  zoneName?: string;
};

function normalizeAlertPayload(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readAlertPlateText(alert: DisplayAlert) {
  const payload = normalizeAlertPayload(alert.payload);
  const candidates = [
    alert.watchlistPersonId,
    payload.plateText,
    payload.plateNumber,
    payload.plate,
    payload.normalizedPlateText,
  ];
  return candidates
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim();
}

function readAlertSessionId(alert: DisplayAlert) {
  const payload = normalizeAlertPayload(alert.payload);
  const lprPayload =
    payload.lpr && typeof payload.lpr === 'object'
      ? (payload.lpr as Record<string, unknown>)
      : undefined;
  const candidates = [payload.sessionId, lprPayload?.sessionId];
  return candidates
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim();
}

function isLprMonitoringAlertType(type?: string) {
  const normalized = normalizeAlertTypeKey(type);
  return normalized === 'lpr_monitored_vehicle' || normalized === 'lpr_restricted_vehicle';
}

function getPolicyToggleState(mode?: LnprVisitLedgerEntry['policyStatus']) {
  return getLprPolicyTogglePreset(
    mode === 'monitor' || mode === 'restrict' || mode === 'auto_allow' || mode === 'log_only'
      ? mode
      : 'log_only',
  );
}

function resolvePolicyToggleState(source?: {
  alertOnDetection?: boolean;
  automateGateAccess?: boolean;
  restrictEntry?: boolean;
  policyStatus?: LnprVisitLedgerEntry['policyStatus'];
  mode?: 'log_only' | 'monitor' | 'restrict' | 'auto_allow';
}) {
  const derived = getPolicyToggleState(source?.policyStatus ?? source?.mode);
  return {
    alertOnDetection: source?.alertOnDetection ?? derived.alertOnDetection,
    automateGateAccess: source?.automateGateAccess ?? derived.automateGateAccess,
    restrictEntry: source?.restrictEntry ?? derived.restrictEntry,
  };
}

function summarizePolicyDraft(
  draft: Pick<PolicyDraft, 'enabled' | 'alertOnDetection' | 'automateGateAccess' | 'restrictEntry'>,
  locale: string,
  t: TranslationFn,
) {
  if (!draft.enabled) return t('summaries.disabled');
  const toggles = [
    draft.alertOnDetection ? t('summaries.alertOnDetection') : null,
    draft.automateGateAccess ? t('summaries.gateAutomation') : null,
    draft.restrictEntry ? t('summaries.restrictEntry') : null,
  ].filter((value): value is string => Boolean(value));
  return toggles.length
    ? new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(toggles)
    : t('summaries.historicalOnly');
}

type PolicyPreset = 'configure' | LnprPolicyRecord['mode'];

function resolvePolicyDraftMode(
  draft: Pick<PolicyDraft, 'alertOnDetection' | 'automateGateAccess' | 'restrictEntry'>,
) {
  return deriveLprPolicyModeFromToggles(draft);
}

function buildPolicyDraftForMode(draft: PolicyDraft, mode: LnprPolicyRecord['mode']): PolicyDraft {
  const preset = getLprPolicyTogglePreset(mode);
  return {
    ...draft,
    alertOnDetection: preset.alertOnDetection,
    automateGateAccess: preset.automateGateAccess,
    restrictEntry: preset.restrictEntry,
    severity:
      preset.severity ?? (mode === 'log_only' || mode === 'auto_allow' ? '' : draft.severity),
  };
}

function applyCurrentPolicyToVisit(
  entry: LnprVisitLedgerEntry,
  policy?: LnprPolicyRecord,
): LnprVisitLedgerEntry {
  if (!policy) {
    return entry;
  }
  return {
    ...entry,
    policyId: policy.id,
    policyStatus: policy.enabled ? policy.mode : 'unconfigured',
    alertOnDetection: Boolean(policy.alertOnDetection),
    automateGateAccess: Boolean(policy.automateGateAccess),
    restrictEntry: Boolean(policy.restrictEntry),
    alertTypeKey: policy.alertTypeKey,
    severity: policy.severity,
    policyNotes: policy.notes,
    policyExpiresAt: policy.expiresAt,
  };
}

function matchesLprPolicyFilter(entry: LnprVisitLedgerEntry, filter: LprPolicyFilter) {
  switch (filter) {
    case 'monitor':
      return entry.policyStatus === 'monitor';
    case 'auto_allow':
      return entry.policyStatus === 'auto_allow';
    case 'restrict':
      return entry.policyStatus === 'restrict';
    case 'no_special_policy':
      return entry.policyStatus === 'unconfigured' || entry.policyStatus === 'log_only';
    default:
      return true;
  }
}

function formatPurposeLabel(
  value: string | undefined,
  fallbackLabel: string | undefined,
  t: TranslationFn,
) {
  const normalized = normalizeId(value) ?? normalizeId(fallbackLabel);
  if (normalized === 'visitor') return t('purposes.visitor');
  if (normalized === 'vendor') return t('purposes.vendor');
  if (normalized === 'staff') return t('purposes.staff');
  return fallbackLabel?.trim() || value?.trim() || t('inspector.visitRecordFallback');
}

function evidenceLabel(
  state: string | undefined,
  url: string | undefined,
  allowed: boolean,
  t: TranslationFn,
  imageFailed = false,
) {
  if (!allowed || state === 'restricted') return t('evidence.restricted');
  if (state === 'processing') return t('evidence.processing');
  if (state === 'expired') return t('evidence.expired');
  if (state === 'unavailable') return t('evidence.unavailable');
  if (imageFailed) return t('evidence.unavailable');
  if (state === 'missing' || !url) return t('evidence.missing');
  return state === 'available' || state === undefined
    ? t('evidence.available')
    : t('evidence.unavailable');
}

function hasAiRuleContext(entry: LnprVisitLedgerEntry) {
  return Boolean(entry.aiRuleId || entry.criteriaHash || entry.criteriaRevisionId);
}

function shortAiRuleToken(value?: string) {
  if (!value) return undefined;
  const normalized = value.startsWith('sha256:') ? value.slice('sha256:'.length) : value;
  return normalized.length > 12 ? normalized.slice(0, 12) : normalized;
}

function formatRealtimeDetectionLabel(
  detection: LnprDetection,
  t: TranslationFn,
  noBboxLabel: string,
  canViewWatchlist = true,
) {
  const pieces = [
    detection.plateText,
    `${formatConfidence(detection.confidence)}`,
    canViewWatchlist
      ? formatWatchlistStatus(detection.watchlistStatus, t)
      : t('evidence.restricted'),
  ];
  if (!hasLnprDetectionBBox(detection)) {
    pieces.push(noBboxLabel);
  }
  return pieces.join(' | ');
}

function formatAlertTypeLabel(
  type: string | undefined,
  fallbackLabel: string | undefined,
  t: TranslationFn,
) {
  const normalized = normalizeAlertTypeKey(type);
  if (normalized === 'lpr_monitored_vehicle') {
    return t('alertTypes.monitoredVehicle');
  }
  if (normalized === 'lpr_restricted_vehicle') {
    return t('alertTypes.restrictedVehicle');
  }
  return fallbackLabel || type || '--';
}

const UNTRUSTED_LNPR_PRINCIPAL_FIELDS = new Set([
  'principalId',
  'actorId',
  'actorDisplayName',
  'approvedByName',
  'approvedByRole',
  'createdBy',
  'createdBySubject',
]);

function sanitizeLnprMutationBody(body: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(body).filter(([key]) => !UNTRUSTED_LNPR_PRINCIPAL_FIELDS.has(key)),
  );
}

async function sendJson(
  path: string,
  method: 'POST' | 'PUT' | 'DELETE',
  body?: Record<string, unknown>,
  options?: { idempotencyKey?: string },
) {
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (options?.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  const response = await fetch(
    path.startsWith('/api/') ? `/web-api/${path.slice('/api/'.length)}` : path,
    {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      cache: 'no-store',
      signal: options?.idempotencyKey ? AbortSignal.timeout(20_000) : undefined,
      body: body ? JSON.stringify(sanitizeLnprMutationBody(body)) : undefined,
    },
  );
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(text || `Request failed with status ${response.status}`) as Error & {
      status: number;
    };
    error.status = response.status;
    throw error;
  }
  return text ? JSON.parse(text) : null;
}

function LprSnapshotImage({
  snapshot,
  plateText,
  fallbackLabel,
  noImageLabel,
  fallbackClassName,
  imageClassName,
  canView = true,
  onImageFailure,
}: {
  snapshot?: {
    imageUrl: string;
    tag: string;
    ts: string;
    mediaState?: 'available' | 'restricted' | 'missing' | 'processing' | 'expired' | 'unavailable';
    mediaReason?: string;
  } | null;
  plateText: string;
  fallbackLabel?: string;
  noImageLabel?: string;
  fallbackClassName?: string;
  imageClassName?: string;
  canView?: boolean;
  onImageFailure?: () => void;
}) {
  const t = useTranslations('lnpr') as TranslationFn;
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [snapshot?.imageUrl]);

  const stateLabel =
    !canView || snapshot?.mediaState === 'restricted'
      ? t('evidence.restricted')
      : snapshot?.mediaState === 'processing'
        ? t('evidence.processing')
        : snapshot?.mediaState === 'expired'
          ? t('evidence.expired')
          : snapshot?.mediaState === 'unavailable'
            ? t('evidence.unavailable')
            : snapshot?.mediaState === 'missing'
              ? t('evidence.missing')
              : fallbackLabel;

  if (
    !canView ||
    !snapshot?.imageUrl ||
    (snapshot.mediaState && snapshot.mediaState !== 'available') ||
    failed
  ) {
    return (
      <div
        className={cn(
          'flex h-full w-full items-center justify-center px-3 text-center text-[11px]',
          fallbackClassName,
        )}
      >
        {snapshot
          ? failed
            ? t('evidence.unavailable')
            : (stateLabel ?? t('ledger.snapshotUnavailable'))
          : (noImageLabel ?? t('ledger.noImage'))}
      </div>
    );
  }

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={snapshot.imageUrl}
        alt={`${plateText} ${
          snapshot.tag === 'exit' ? t('evidence.exitSnapshot') : t('evidence.entrySnapshot')
        }`}
        className={cn('h-full w-full object-cover', imageClassName)}
        onError={() => {
          setFailed(true);
          onImageFailure?.();
        }}
      />
    </>
  );
}

export default function LnprPage() {
  const { siteId, requestSiteId } = useGlobalSiteScope();
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);
  const t = useTranslations('lnpr') as TranslationFn;
  const { access, loading: accessLoading } = useEffectiveAccess();
  const { data: session, status: sessionStatus } = useSession();
  const authenticatedPrincipalId =
    sessionStatus === 'authenticated' && access?.principalType === 'user'
      ? (access.principalIds[0] ?? null)
      : null;
  const decisionStorageKey =
    sessionStatus === 'authenticated' &&
    session?.tenant &&
    !accessLoading &&
    authenticatedPrincipalId
      ? // IAM returns the authenticated subject first; aliases must not change retry scope.
        `veyviz.lpr.pending-decisions:${JSON.stringify([session.tenant, authenticatedPrincipalId])}`
      : null;
  const canRead = hasAccess(access, LNPR_NAV_ACCESS);
  const canReadPolicies =
    canRead && hasAccess(access, { all: ['lpr.policies.read', 'lpr.purposes.read'] });
  const canPolicies = hasAccess(access, { any: ['lpr.policies.write'] });
  const canAnnotate = hasAccess(access, { any: ['lpr.visits.annotate'] });
  const canRecordings = hasAccess(access, { any: ['recording.files.read'] });
  const canEvidence = hasAccess(access, { any: ['alerts.alerts.read'] });
  const canWatchlistDetails = hasAccess(access, {
    any: ['watchlist.matches.read', 'watchlist.people.read'],
  });
  const canAuthorities = hasAccess(access, { any: ['lpr.authorities.notify'] });
  const { cameras: allCameras, loading: camerasLoading, stale: camerasStale, error: camerasError } = useInventoryCameras();
  const { agents: allAgents, loading: agentsLoading, stale: agentsStale, error: agentsError } = useAgents();
  const agents = React.useMemo(() => allAgents.filter((agent) => !requestSiteId || agent.siteId === requestSiteId), [allAgents, requestSiteId]);
  const cameras = React.useMemo(() => allCameras.filter((camera) => !requestSiteId || camera.site === requestSiteId), [allCameras, requestSiteId]);
  const { zones, loading: zonesLoading, stale: zonesStale, error: zonesError } = useZonesRegistry();
  const resolveCurrentResources = React.useMemo(() => createCurrentLprResourceResolver({
    cameras,
    agents,
    zones,
    camerasCurrent: sessionStatus === 'authenticated' && !camerasLoading && !camerasStale && !camerasError,
    agentsCurrent: !agentsLoading && !agentsStale && !agentsError,
    zonesCurrent: !zonesLoading && !zonesStale && !zonesError,
    tenantId: typeof session?.tenant === 'string' ? session.tenant : undefined,
    locale,
  }), [cameras, agents, zones, sessionStatus, session?.tenant, camerasLoading, camerasStale, camerasError, agentsLoading, agentsStale, agentsError, zonesLoading, zonesStale, zonesError, locale]);
  const { taxonomyByKey, isTaxonomyTrusted } = useAlertTaxonomy();
  const realtimeScope = useAuthenticatedScope();
  const liveAlertRows = useAlertsStream((state) =>
    realtimeScope && state.scope === realtimeScope ? state.rows : EMPTY_ALERT_ROWS,
  );
  const connectAlertsStream = useAlertsStream((state) => state.connect);
  const disconnectAlertsStream = useAlertsStream((state) => state.disconnect);
  const { toast } = useToast();
  const [selectedCameraId, setSelectedCameraId] = React.useState('');
  const [selectedVisitId, setSelectedVisitId] = React.useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = React.useState(false);
  const [plateReadsOpen, setPlateReadsOpen] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [limit, setLimit] = React.useState(DEFAULT_LIMIT);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [policyFilter, setPolicyFilter] = React.useState<LprPolicyFilter>('all');
  const [sortState, setSortState] = React.useState<LnprTableSortState>({
    key: 'entry',
    direction: 'desc',
  });
  const [sdConnected, setSdConnected] = React.useState(false);
  const [liveViewOpen, setLiveViewOpen] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [liveCameraId, setLiveCameraId] = React.useState<string | null>(null);
  const [policyOpen, setPolicyOpen] = React.useState(false);
  const policyReturnFocusRef = React.useRef<HTMLButtonElement | null>(null);
  const policyFocusFallbackRef = React.useRef<HTMLElement | null>(null);
  const policyPageRef = React.useRef<HTMLDivElement>(null);
  const [visitOpen, setVisitOpen] = React.useState(false);
  const visitDecisionKeys = React.useRef(new Map<string, string>());
  const visitDecisionNotes = React.useRef(new Map<string, string>());
  const [flagAuthoritiesPending, setFlagAuthoritiesPending] = React.useState(false);
  const [decisionFeedback, setDecisionFeedback] = React.useState<VisitDecisionFeedback | null>(
    null,
  );
  const [decisionReadbackVisit, setDecisionReadbackVisit] = React.useState<{
    visit: LnprVisitLedgerEntry;
    principalId: string;
    idempotencyKey: string;
  } | null>(null);
  const [visitDecisionPending, setVisitDecisionPending] = React.useState<{
    visitId: string;
    principalId: string;
    idempotencyKey: string;
    decision: LprVisitDecisionValue;
  } | null>(null);
  const decisionInFlight = React.useRef(false);
  const [decisionRetries, setDecisionRetries] = React.useState<
    Record<string, LprVisitDecisionValue>
  >({});
  const [loadedDecisionStorageKey, setLoadedDecisionStorageKey] = React.useState<string | null>(
    null,
  );
  const [decisionStorageError, setDecisionStorageError] = React.useState<string | null>(null);
  const decisionStorageReady = Boolean(
    decisionStorageKey && loadedDecisionStorageKey === decisionStorageKey && !decisionStorageError,
  );

  React.useEffect(() => {
    visitDecisionKeys.current.clear();
    visitDecisionNotes.current.clear();
    setDecisionRetries({});
    setLoadedDecisionStorageKey(null);
    setDecisionStorageError(null);
    setDecisionFeedback(null);
    setDecisionReadbackVisit(null);
    if (!decisionStorageKey) return;
    try {
      if (!authenticatedPrincipalId) throw new Error(DECISION_STORAGE_ERROR);
      const pending = readPendingVisitDecisions(decisionStorageKey, authenticatedPrincipalId);
      for (const entry of pending) {
        visitDecisionKeys.current.set(`${entry.visitId}:${entry.decision}`, entry.idempotencyKey);
        visitDecisionNotes.current.set(`${entry.visitId}:${entry.decision}`, entry.approvalNote);
      }
      setDecisionRetries(
        Object.fromEntries(pending.map((entry) => [entry.visitId, entry.decision])),
      );
      setLoadedDecisionStorageKey(decisionStorageKey);
    } catch {
      setDecisionStorageError(t(DECISION_STORAGE_ERROR));
    }
  }, [authenticatedPrincipalId, decisionStorageKey, t]);
  const [policyDraft, setPolicyDraft] = React.useState<PolicyDraft>(emptyPolicy);
  const [visitDraft, setVisitDraft] = React.useState<VisitLogDraft>(emptyVisit());
  const previousSiteId = React.useRef(siteId);
  React.useEffect(() => {
    if (previousSiteId.current === siteId) return;
    previousSiteId.current = siteId;
    setSelectedCameraId('all');
    setPage(1);
    setSelectedVisitId(null);
    setInspectorOpen(false);
    setLiveCameraId(null);
    setLiveViewOpen(false);
    setVisitOpen(false);
    setDecisionReadbackVisit(null);
  }, [siteId]);
  const [range, setRange] = React.useState<TimeRangeValue>(createDefaultLprRange);
  const rangeFromMs = range.from?.getTime();
  const rangeToMs = range.to?.getTime();
  const alertHistoryWindow = React.useMemo(() => {
    return {
      from:
        typeof rangeFromMs === 'number' && Number.isFinite(rangeFromMs)
          ? rangeFromMs
          : Date.now() - 7 * 24 * 60 * 60 * 1000,
      to: typeof rangeToMs === 'number' && Number.isFinite(rangeToMs) ? rangeToMs : Date.now(),
    };
  }, [rangeFromMs, rangeToMs]);
  const { alerts: alertHistory } = useAlerts({
    page: 1,
    limit: 100,
    from: alertHistoryWindow.from,
    to: alertHistoryWindow.to,
  });

  const lprCameras = React.useMemo(
    () => cameras.filter((camera) => camera.permitted !== false && isLnprCameraEnabled(camera)).map((camera) => {
      const labels = resolveCurrentResources({ cameraId: camera.id || camera.cameraId, agentId: camera.agentId, siteId: camera.site });
      return { ...camera, name: labels.cameraName, floorLabel: labels.floorName, zoneLabel: labels.zoneName };
    }),
    [cameras, resolveCurrentResources],
  );

  React.useEffect(() => {
    if (!lprCameras.length) {
      setSelectedCameraId('all');
      return;
    }
    setSelectedCameraId((current) =>
      current === 'all' || lprCameras.some((camera) => cameraKey(camera) === current)
        ? current
        : 'all',
    );
  }, [lprCameras]);

  React.useEffect(() => {
    setPage(1);
  }, [selectedCameraId, rangeFromMs, rangeToMs]);

  React.useEffect(() => {
    setSdConnected(false);
  }, [liveCameraId, liveViewOpen]);

  React.useEffect(() => {
    if (!realtimeScope) return;
    connectAlertsStream(realtimeScope);
    return () => disconnectAlertsStream(realtimeScope);
  }, [realtimeScope, connectAlertsStream, disconnectAlertsStream]);

  const selectedCamera = React.useMemo(
    () =>
      selectedCameraId && selectedCameraId !== 'all'
        ? (lprCameras.find((camera) => cameraKey(camera) === selectedCameraId) ?? null)
        : null,
    [lprCameras, selectedCameraId],
  );
  const liveCamera = React.useMemo(
    () =>
      liveCameraId
        ? (lprCameras.find((camera) => cameraKey(camera) === liveCameraId) ?? null)
        : selectedCamera,
    [liveCameraId, lprCameras, selectedCamera],
  );

  const filters = React.useMemo(
    () => ({
      enabled: canRead,
      siteId: requestSiteId,
      cameraId: selectedCameraId && selectedCameraId !== 'all' ? selectedCameraId : undefined,
      page,
      limit,
      plateText: normalizePlateSearchText(searchQuery) || undefined,
      from: range.from,
      to: range.to,
    }),
    [canRead, requestSiteId, selectedCameraId, page, limit, searchQuery, range.from, range.to],
  );

  const realtime = useLnprRealtime({ enabled: filters.enabled });
  const ledger = useLnprVisitLedger(filters);
  const summary = useLprVisitSummary(filters);
  const policy = useLnprPolicy({ enabled: canReadPolicies });
  const policyMap = React.useMemo(
    () => new Map(policy.policy.policies.map((item) => [item.normalizedPlateText, item])),
    [policy.policy.policies],
  );
  const eventsWithCurrentPolicy = React.useMemo(
    () =>
      ledger.events.map((entry) => ({
        ...applyCurrentPolicyToVisit(entry, policyMap.get(normalizePlateSearchText(entry.plateText))),
        ...resolveCurrentResources(entry),
      })),
    [ledger.events, policyMap, resolveCurrentResources],
  );

  const visibleEvents = React.useMemo(
    () =>
      sortLnprVisitsForTable(
        eventsWithCurrentPolicy.filter((entry) => matchesLprPolicyFilter(entry, policyFilter)),
        sortState,
      ),
    [eventsWithCurrentPolicy, policyFilter, sortState],
  );

  const selectVisit = React.useCallback(
    (visitId: string | null) => {
      if (visitId !== selectedVisitId) setDecisionReadbackVisit(null);
      setSelectedVisitId(visitId);
    },
    [selectedVisitId],
  );

  const handleLedgerSort = React.useCallback((key: LnprTableSortKey) => {
    setSortState((current) => ({
      key,
      direction: current.key === key && current.direction === 'asc' ? 'desc' : 'asc',
    }));
  }, []);

  React.useEffect(() => {
    if (!visibleEvents.length) {
      selectVisit(null);
      return;
    }
    if (!selectedVisitId || !visibleEvents.some((row) => row.id === selectedVisitId)) {
      selectVisit(visibleEvents[0].id);
    }
  }, [selectVisit, visibleEvents, selectedVisitId]);

  const inspector = useLnprInspector({
    enabled: filters.enabled && Boolean(selectedVisitId),
    visitId: selectedVisitId ?? undefined,
  });
  const refetchInspector = inspector.refetch;
  const refreshSelectedVisit = React.useCallback(() => {
    setDecisionReadbackVisit(null);
    setDecisionFeedback((current) =>
      current?.principalId === authenticatedPrincipalId &&
      current.visitId === selectedVisitId &&
      current.status === 'unavailable'
        ? null
        : current,
    );
    refetchInspector();
  }, [authenticatedPrincipalId, refetchInspector, selectedVisitId]);
  React.useEffect(() => {
    if (
      decisionReadbackVisit &&
      (decisionReadbackVisit.visit.id !== selectedVisitId ||
        decisionReadbackVisit.principalId !== authenticatedPrincipalId)
    ) {
      setDecisionReadbackVisit(null);
    }
  }, [authenticatedPrincipalId, decisionReadbackVisit, selectedVisitId]);
  const principalReadbackVisit =
    decisionReadbackVisit?.visit.id === selectedVisitId &&
    decisionReadbackVisit.principalId === authenticatedPrincipalId &&
    decisionFeedback?.principalId === authenticatedPrincipalId &&
    decisionFeedback.idempotencyKey === decisionReadbackVisit.idempotencyKey
      ? decisionReadbackVisit.visit
      : null;
  const selectedVisit = React.useMemo(() => {
    const rawVisit =
      principalReadbackVisit ??
      inspector.inspector ??
      visibleEvents.find((row) => row.id === selectedVisitId) ??
      null;
    if (!rawVisit) {
      return null;
    }
    return {
      ...applyCurrentPolicyToVisit(rawVisit, policyMap.get(normalizePlateSearchText(rawVisit.plateText))),
      ...resolveCurrentResources(rawVisit),
    };
  }, [inspector.inspector, policyMap, principalReadbackVisit, selectedVisitId, visibleEvents, resolveCurrentResources]);
  const pendingEscalation =
    selectedVisit?.latestVisitDecision?.decision === 'escalated' &&
    selectedVisit.latestVisitDecision.notificationStatus === 'pending'
      ? selectedVisit.latestVisitDecision
      : undefined;
  const canRetryPendingEscalation = Boolean(
    decisionStorageReady &&
      authenticatedPrincipalId &&
      pendingEscalation?.createdBySubject === authenticatedPrincipalId &&
      pendingEscalation.idempotencyKey,
  );
  const unresolvedEscalation = selectedVisit?.latestVisitDecision?.decision === 'escalated' &&
    ['processing', 'unknown'].includes(selectedVisit.latestVisitDecision.notificationStatus ?? '');
  const pendingEscalationByAnotherPrincipal = Boolean(
    (pendingEscalation && !canRetryPendingEscalation) || unresolvedEscalation,
  );
  const retryDecision = selectedVisit
    ? unresolvedEscalation
      ? undefined
      : pendingEscalation
        ? canRetryPendingEscalation
          ? pendingEscalation.decision
          : undefined
        : decisionStorageReady
          ? decisionRetries[selectedVisit.id]
          : undefined
    : undefined;

  React.useEffect(() => {
    const visit = inspector.inspector;
    if (
      !visit ||
      inspector.loading ||
      inspector.error ||
      !decisionStorageReady ||
      !decisionStorageKey ||
      !authenticatedPrincipalId
    )
      return;
    const decision = decisionRetries[visit.id];
    if (!decision) return;
    const key = visitDecisionKeys.current.get(`${visit.id}:${decision}`);
    const saved = visit.visitDecisions.find(
      (entry) =>
        key && entry.idempotencyKey === key && entry.createdBySubject === authenticatedPrincipalId,
    );
    if (!saved || !key) return;
    try {
      window.sessionStorage.setItem(
        decisionStorageKey,
        JSON.stringify(
          readPendingVisitDecisions(decisionStorageKey, authenticatedPrincipalId).filter(
            (entry) => entry.visitId !== visit.id || entry.idempotencyKey !== key,
          ),
        ),
      );
    } catch {
      setDecisionStorageError(t('inspector.decisionDialog.storageRetryUpdateFailed'));
      return;
    }
    visitDecisionKeys.current.delete(`${visit.id}:${decision}`);
    visitDecisionNotes.current.delete(`${visit.id}:${decision}`);
    setDecisionFeedback((current) =>
      current?.principalId === authenticatedPrincipalId &&
      current.visitId === visit.id &&
      current.idempotencyKey === key
        ? { ...current, status: 'saved', savedDecision: saved }
        : current,
    );
    setDecisionRetries((current) => {
      const next = { ...current };
      delete next[visit.id];
      return next;
    });
  }, [
    decisionRetries,
    decisionStorageReady,
    decisionStorageKey,
    authenticatedPrincipalId,
    inspector.inspector,
    inspector.loading,
    inspector.error,
    setDecisionFeedback,
    t,
  ]);
  const purposes = policy.policy.purposes.length
    ? policy.policy.purposes.map((purpose) => ({
        ...purpose,
        label: formatPurposeLabel(purpose.id, purpose.label, t),
      }))
    : [
        { id: 'visitor', label: t('purposes.visitor'), enabled: true },
        { id: 'vendor', label: t('purposes.vendor'), enabled: true },
        { id: 'staff', label: t('purposes.staff'), enabled: true },
      ];
  const selectedPolicy = React.useMemo(() => {
    if (!selectedVisit) {
      return undefined;
    }
    return policyMap.get(normalizePlateSearchText(selectedVisit.plateText));
  }, [policyMap, selectedVisit]);
  const historyAlerts = React.useMemo<DisplayAlert[]>(() => {
    return alertHistory.map((alert) => {
      const tsValue = new Date(alert.ts).getTime();
      const cameraKey = normalizeId(alert.cameraId) || alert.cameraId;
      const typeKey = normalizeAlertTypeKey(alert.type) || alert.type;
      const payload = normalizeAlertPayload(alert.payload);
      const resourceLabels = resolveCurrentResources({
        cameraId: alert.cameraId,
        agentId: alert.floorId ?? (typeof payload.agentId === 'string' ? payload.agentId : undefined),
        siteId: alert.siteId ?? (typeof payload.siteId === 'string' ? payload.siteId : undefined),
        tenantId: typeof payload.tenantId === 'string' ? payload.tenantId : undefined,
      });
      const snapshotRecord =
        payload.snapshot && typeof payload.snapshot === 'object'
          ? (payload.snapshot as Record<string, unknown>)
          : undefined;
      const snapshotUrl =
        alert.snapshotUrl ||
        (typeof payload.snapshotUrl === 'string' ? payload.snapshotUrl : undefined) ||
        (typeof snapshotRecord?.publicUrl === 'string' ? snapshotRecord.publicUrl : undefined);
      const alertRecordingUrl =
        alert.alertRecordingUrl ||
        (typeof payload.alertRecordingUrl === 'string' ? payload.alertRecordingUrl : undefined) ||
        (typeof payload.recordingUrl === 'string' ? payload.recordingUrl : undefined);
      const typeLabel = formatAlertTypeLabel(
        typeKey,
        resolveAlertTypeDisplayLabel(typeKey, taxonomyByKey, () => ''),
        t,
      );
      const category = resolveAlertCategory(alert.type, taxonomyByKey, alert.category);
      return {
        ...alert,
        cameraId: cameraKey,
        ...resourceLabels,
        type: typeKey,
        typeLabel: withTestReplay(typeLabel, isTestReplay(alert)),
        category,
        source: 'history' as const,
        tsValue,
        payloadShort: typeof alert.payloadShort === 'string' ? alert.payloadShort : '',
        snapshotUrl: typeof snapshotUrl === 'string' ? snapshotUrl : undefined,
        alertRecordingUrl: typeof alertRecordingUrl === 'string' ? alertRecordingUrl : undefined,
        isTypeInTaxonomy: isAlertTypeInTaxonomy(typeKey, taxonomyByKey, isTaxonomyTrusted),
      };
    });
  }, [alertHistory, isTaxonomyTrusted, resolveCurrentResources, t, taxonomyByKey, locale]);
  const liveAlerts = React.useMemo<DisplayAlert[]>(() => {
    return liveAlertRows.map((alert) => {
      const tsValue = new Date(alert.ts).getTime();
      const ts = new Date(alert.ts).toISOString();
      const cameraKey = normalizeId(alert.cameraId) || alert.cameraId;
      const typeKey = normalizeAlertTypeKey(alert.type) || alert.type;
      const payload = normalizeAlertPayload(alert.payload);
      const resourceLabels = resolveCurrentResources({
        cameraId: alert.cameraId,
        agentId: typeof payload.agentId === 'string' ? payload.agentId : undefined,
        siteId: typeof payload.siteId === 'string' ? payload.siteId : undefined,
        tenantId: typeof payload.tenantId === 'string' ? payload.tenantId : undefined,
      });
      const snapshotRecord =
        payload.snapshot && typeof payload.snapshot === 'object'
          ? (payload.snapshot as Record<string, unknown>)
          : undefined;
      const snapshotUrl =
        alert.snapshotUrl ||
        (typeof payload.snapshotUrl === 'string' ? payload.snapshotUrl : undefined) ||
        (typeof snapshotRecord?.publicUrl === 'string' ? snapshotRecord.publicUrl : undefined);
      const alertRecordingUrl =
        (typeof payload.alertRecordingUrl === 'string' ? payload.alertRecordingUrl : undefined) ||
        (typeof payload.recordingUrl === 'string' ? payload.recordingUrl : undefined);
      const typeLabel = formatAlertTypeLabel(
        typeKey,
        resolveAlertTypeDisplayLabel(typeKey, taxonomyByKey, () => ''),
        t,
      );
      const category = resolveAlertCategory(alert.type, taxonomyByKey, alert.category);
      const severity =
        alert.severity === 'low' ||
        alert.severity === 'medium' ||
        alert.severity === 'high' ||
        alert.severity === 'critical'
          ? alert.severity
          : 'medium';
      return {
        id:
          typeof alert.id === 'string' && alert.id.trim()
            ? alert.id
            : `${cameraKey}-${typeKey}-${alert.ts}`,
        ts,
        cameraId: cameraKey,
        ...resourceLabels,
        type: typeKey,
        severity,
        typeLabel: withTestReplay(typeLabel, isTestReplay(alert)),
        category,
        source: 'live' as const,
        tsValue,
        payloadShort: typeof payload.payloadShort === 'string' ? payload.payloadShort : '',
        snapshotUrl: typeof snapshotUrl === 'string' ? snapshotUrl : undefined,
        alertRecordingUrl: typeof alertRecordingUrl === 'string' ? alertRecordingUrl : undefined,
        watchlistPersonId: alert.watchlistPersonId,
        payload,
        isTypeInTaxonomy: isAlertTypeInTaxonomy(typeKey, taxonomyByKey, isTaxonomyTrusted),
      };
    });
  }, [isTaxonomyTrusted, liveAlertRows, resolveCurrentResources, t, taxonomyByKey, locale]);
  const combinedAlerts = React.useMemo(
    () => [...liveAlerts, ...historyAlerts].filter((alert) => isLprMonitoringAlertType(alert.type) && (!requestSiteId || alert.isCameraRegistered)),
    [historyAlerts, liveAlerts, requestSiteId],
  );
  const bannerAlert = React.useMemo(() => {
    const sorted = combinedAlerts
      .filter((alert) => isLprMonitoringAlertType(alert.type))
      .slice()
      .sort((left, right) => right.tsValue - left.tsValue);
    return sorted[0] ?? null;
  }, [combinedAlerts]);
  const playbackCameraId = liveCamera?.cameraId?.trim() || liveCamera?.id || '';
  const playbackAgentId = liveCamera?.agentId?.trim() || '';
  const showSd = Boolean(liveCamera && playbackCameraId && playbackAgentId);
  const showPreview = Boolean(liveCamera && playbackCameraId && playbackAgentId && !sdConnected);
  const openLiveView = React.useCallback(
    (cameraId?: string | null) => {
      const nextCameraId = cameraId?.trim() || selectedCameraId;
      if (!nextCameraId || nextCameraId === 'all') {
        return;
      }
      setLiveCameraId(nextCameraId);
      setLiveViewOpen(true);
    },
    [selectedCameraId],
  );

  const refreshAll = () => {
    ledger.refetch();
    summary.refetch();
    policy.refetch();
    refreshSelectedVisit();
  };

  const resetRange = React.useCallback(() => {
    setRange(createDefaultLprRange());
  }, []);

  const resetFilters = React.useCallback(() => {
    setSelectedCameraId('all');
    setRange(createDefaultLprRange());
  }, []);

  const openPolicy = (
    entry?: LnprVisitLedgerEntry | null,
    preset: PolicyPreset = 'configure',
    trigger?: HTMLButtonElement,
  ) => {
    policyReturnFocusRef.current = trigger ?? null;
    policyFocusFallbackRef.current = trigger?.closest<HTMLElement>('[role="dialog"]') ?? null;
    const plate = entry?.plateText?.trim() ?? '';
    const existing = plate
      ? policyMap.get(plate.replace(/[^A-Z0-9]/gi, '').toUpperCase())
      : undefined;
    const baseDraft = existing
      ? {
          id: existing.id,
          plateText: existing.plateText,
          enabled: existing.enabled,
          ...resolvePolicyToggleState(existing),
          severity: (existing.severity as PolicyDraft['severity']) ?? '',
          notes: existing.notes ?? '',
        }
      : entry
        ? {
            ...emptyPolicy(),
            plateText: plate,
            ...resolvePolicyToggleState(entry),
            severity: (entry.severity as PolicyDraft['severity']) ?? '',
            notes: entry.policyNotes ?? '',
          }
        : { ...emptyPolicy(), plateText: plate };
    const nextDraft: PolicyDraft =
      preset === 'configure' ? baseDraft : buildPolicyDraftForMode(baseDraft, preset);
    setPolicyDraft(nextDraft);
    setPolicyOpen(true);
  };

  const openVisit = (entry?: LnprVisitLedgerEntry | null) => {
    if (entry?.id) {
      selectVisit(entry.id);
    }
    setVisitDraft(emptyVisit(purposes[0]?.id));
    setVisitOpen(true);
  };

  const openInspector = React.useCallback(
    (entry?: LnprVisitLedgerEntry | null) => {
      if (!entry?.id) {
        return;
      }
      selectVisit(entry.id);
      setInspectorOpen(true);
    },
    [selectVisit],
  );

  const openBannerAlert = React.useCallback(
    (alert: DisplayAlert | null) => {
      if (!alert) {
        return;
      }
      const sessionId = readAlertSessionId(alert);
      if (sessionId) {
        selectVisit(sessionId);
        setInspectorOpen(true);
        return;
      }
      const plateText = normalizePlateSearchText(readAlertPlateText(alert) ?? '');
      const matchingVisit = ledger.events.find(
        (entry) => normalizePlateSearchText(entry.plateText) === plateText,
      );
      if (matchingVisit) {
        selectVisit(matchingVisit.id);
        setInspectorOpen(true);
        return;
      }
      toast({
        title: t('toasts.alertFoundTitle'),
        description: t('toasts.alertFoundDescription'),
      });
    },
    [ledger.events, selectVisit, t, toast],
  );

  const savePolicy = async () => {
    const plateText = policyDraft.plateText.trim().toUpperCase();
    if (!plateText) {
      return;
    }
    if (policyDraft.automateGateAccess && policyDraft.restrictEntry) {
      toast({
        title: t('toasts.policyFailedTitle'),
        description: t('toasts.policyConflictDescription'),
        variant: 'destructive',
      });
      return;
    }
    try {
      await sendJson(
        policyDraft.id
          ? `/api/lpr/vehicle-policies/${policyDraft.id}`
          : '/api/lpr/vehicle-policies',
        policyDraft.id ? 'PUT' : 'POST',
        {
          plateText,
          enabled: policyDraft.enabled,
          alertOnDetection: policyDraft.alertOnDetection,
          automateGateAccess: policyDraft.automateGateAccess,
          restrictEntry: policyDraft.restrictEntry,
          severity: policyDraft.severity || undefined,
          notes: policyDraft.notes.trim() || undefined,
        },
      );
      toast({
        title: t('toasts.policySavedTitle'),
        description: t('toasts.policySavedDescription', {
          plate: plateText,
          summary: summarizePolicyDraft(policyDraft, locale, t),
        }),
      });
      setPolicyOpen(false);
      refreshAll();
    } catch (error) {
      toast({
        title: t('toasts.policyFailedTitle'),
        description: t('toasts.policyRejectedDescription'),
        variant: 'destructive',
      });
    }
  };

  const saveVisit = async () => {
    if (!selectedVisit?.id) {
      return;
    }
    try {
      await sendJson(`/api/lpr/visit-sessions/${selectedVisit.id}/visitor-log`, 'POST', {
        purpose: visitDraft.purpose || undefined,
        destination: visitDraft.destination || undefined,
        passengerCount: visitDraft.passengerCount ? Number(visitDraft.passengerCount) : undefined,
        expectedDuration: visitDraft.expectedDuration || undefined,
        contactName: visitDraft.contactName || undefined,
        contactPhone: visitDraft.contactPhone || undefined,
        badgeRef: visitDraft.badgeRef || undefined,
        notes: visitDraft.notes || undefined,
      });
      toast({
        title: t('toasts.visitSavedTitle'),
        description: t('toasts.visitSavedDescription', { plate: selectedVisit.plateText }),
      });
      setVisitOpen(false);
      ledger.refetch();
      refreshSelectedVisit();
    } catch (error) {
      toast({
        title: t('toasts.visitFailedTitle'),
        description: t('toasts.visitRejectedDescription'),
        variant: 'destructive',
      });
    }
  };

  const flagAuthorities = React.useCallback(async () => {
    if (!selectedVisit?.id || !canAuthorities || flagAuthoritiesPending) {
      return;
    }
    if (!window.confirm(t('inspector.confirmAuthorities', { plate: selectedVisit.plateText })))
      return;
    setFlagAuthoritiesPending(true);
    try {
      await sendJson(`/api/lpr/visit-sessions/${selectedVisit.id}/authority-flag`, 'POST', {});
      toast({
        title: t('toasts.authoritiesNotifiedTitle'),
        description: t('toasts.authoritiesNotifiedDescription', {
          plate: selectedVisit.plateText,
        }),
      });
      ledger.refetch();
      refreshSelectedVisit();
    } catch (error) {
      toast({
        title: t('toasts.authorityFailedTitle'),
        description:
          t('toasts.authorityFailedDescription'),
        variant: 'destructive',
      });
    } finally {
      setFlagAuthoritiesPending(false);
    }
  }, [
    canAuthorities,
    flagAuthoritiesPending,
    ledger,
    refreshSelectedVisit,
    selectedVisit,
    t,
    toast,
  ]);

  const recordVisitDecision = React.useCallback(
    async (decision: LprVisitDecisionValue, note: string) => {
      if (
        !selectedVisit?.id ||
        !canAnnotate ||
        !decisionStorageReady ||
        !decisionStorageKey ||
        !authenticatedPrincipalId ||
        decisionInFlight.current ||
        (retryDecision && retryDecision !== decision) ||
        (pendingEscalationByAnotherPrincipal && decision === 'escalated') ||
        inspector.loading ||
        inspector.error ||
        !inspector.inspector
      ) {
        return;
      }
      const intent = `${selectedVisit.id}:${decision}`;
      let pending: PendingVisitDecision[];
      try {
        pending = readPendingVisitDecisions(decisionStorageKey, authenticatedPrincipalId);
      } catch {
        setDecisionStorageError(t(DECISION_STORAGE_ERROR));
        return;
      }
      const pendingIntent = pending.find((entry) => entry.visitId === selectedVisit.id);
      if (pendingIntent && pendingIntent.decision !== decision) return;
      if (
        pendingEscalation &&
        pendingEscalation.decision === decision &&
        (!canRetryPendingEscalation ||
          !pendingEscalation.idempotencyKey ||
          (pendingIntent && pendingIntent.idempotencyKey !== pendingEscalation.idempotencyKey))
      ) {
        return;
      }
      const keyCollision = pendingIntent
        ? selectedVisit.visitDecisions.find(
            (entry) =>
              entry.idempotencyKey === pendingIntent.idempotencyKey &&
              entry.createdBySubject !== authenticatedPrincipalId,
          )
        : undefined;
      if (keyCollision) return;
      let idempotencyKey =
        pendingEscalation?.decision === decision && canRetryPendingEscalation
          ? pendingEscalation.idempotencyKey
          : (visitDecisionKeys.current.get(intent) ?? pendingIntent?.idempotencyKey);
      if (!idempotencyKey) {
        idempotencyKey = `lnpr-visit-decision:${crypto.randomUUID()}`;
      }
      const approvalNote =
        (pendingEscalation?.decision === decision && canRetryPendingEscalation
          ? pendingEscalation.approvalNote
          : undefined) ??
        pendingIntent?.approvalNote ??
        visitDecisionNotes.current.get(intent) ??
        note.trim();
      try {
        if (
          pending.some(
            (entry) =>
              entry.visitId === selectedVisit.id && entry.idempotencyKey !== idempotencyKey,
          )
        ) {
          throw new Error(DECISION_STORAGE_ERROR);
        }
        window.sessionStorage.setItem(
          decisionStorageKey,
          JSON.stringify([
            ...pending.filter((entry) => entry.visitId !== selectedVisit.id),
            {
              visitId: selectedVisit.id,
              principalId: authenticatedPrincipalId,
              decision,
              idempotencyKey,
              approvalNote,
            },
          ]),
        );
      } catch {
        setDecisionStorageError(t(DECISION_STORAGE_ERROR));
        return;
      }
      visitDecisionKeys.current.set(intent, idempotencyKey);
      visitDecisionNotes.current.set(intent, approvalNote);

      decisionInFlight.current = true;
      setVisitDecisionPending({
        visitId: selectedVisit.id,
        principalId: authenticatedPrincipalId,
        idempotencyKey,
        decision,
      });
      setDecisionRetries((current) => ({ ...current, [selectedVisit.id]: decision }));
      setDecisionFeedback({
        visitId: selectedVisit.id,
        principalId: authenticatedPrincipalId,
        decision,
        idempotencyKey,
        approvalNote,
        status: 'saving',
      });
      const clearPendingDecision = () => {
        try {
          window.sessionStorage.setItem(
            decisionStorageKey,
            JSON.stringify(
              readPendingVisitDecisions(decisionStorageKey, authenticatedPrincipalId).filter(
                (entry) =>
                  entry.visitId !== selectedVisit.id || entry.idempotencyKey !== idempotencyKey,
              ),
            ),
          );
        } catch {
          setDecisionStorageError(t('inspector.decisionDialog.storageRetryClearFailed'));
        }
        visitDecisionKeys.current.delete(intent);
        visitDecisionNotes.current.delete(intent);
        setDecisionRetries((current) => {
          const next = { ...current };
          delete next[selectedVisit.id];
          return next;
        });
      };
      const readVisit = async () => {
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 5_000);
        try {
          const response = await fetch(
            `/web-api/lpr/visit-sessions/${encodeURIComponent(selectedVisit.id)}`,
            { cache: 'no-store', signal: controller.signal },
          );
          if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
          const visit = normalizeLnprInspectorResponse(await response.json());
          if (!visit || visit.id !== selectedVisit.id)
            throw new Error('Visit readback was incomplete');
          return visit;
        } finally {
          window.clearTimeout(timeout);
        }
      };
      const reconcileReadback = (visit: LnprVisitLedgerEntry) => {
        const saved = visit.visitDecisions.find(
          (entry) =>
            entry.idempotencyKey === idempotencyKey &&
            entry.createdBySubject === authenticatedPrincipalId,
        );
        if (!saved) return false;
        setDecisionReadbackVisit({
          visit,
          principalId: authenticatedPrincipalId,
          idempotencyKey,
        });
        setDecisionFeedback({
          visitId: selectedVisit.id,
          principalId: authenticatedPrincipalId,
          decision,
          idempotencyKey,
          approvalNote,
          status: 'saved',
          savedDecision: saved,
        });
        clearPendingDecision();
        for (const key of visitDecisionKeys.current.keys()) {
          if (key.startsWith(`${selectedVisit.id}:`) && key !== intent) {
            visitDecisionKeys.current.delete(key);
            visitDecisionNotes.current.delete(key);
          }
        }
        return true;
      };
      try {
        let receipt: { status?: string; visitId?: string; actionId?: string } | null = null;
        try {
          receipt = await sendJson(
            `/api/lpr/visit-sessions/${selectedVisit.id}/decision`,
            'POST',
            { decision, approvalNote },
            { idempotencyKey },
          );
        } catch (error) {
          const status = (error as Error & { status?: number }).status;
          if (status === 404) {
            clearPendingDecision();
            setDecisionFeedback({
              visitId: selectedVisit.id,
              principalId: authenticatedPrincipalId,
              decision,
              idempotencyKey,
              approvalNote,
              status: 'unavailable',
            });
            return;
          }
          if (
            status !== undefined &&
            status >= 400 &&
            status < 500 &&
            ![408, 409, 425, 429].includes(status)
          ) {
            clearPendingDecision();
            setDecisionFeedback({
              visitId: selectedVisit.id,
              principalId: authenticatedPrincipalId,
              decision,
              idempotencyKey,
              approvalNote,
              status: 'rejected',
            });
            return;
          }
        }
        setVisitDecisionPending(null);
        setDecisionFeedback((current) =>
          current?.principalId === authenticatedPrincipalId &&
          current.visitId === selectedVisit.id &&
          current.idempotencyKey === idempotencyKey
            ? { ...current, status: 'checking' }
            : current,
        );
        ledger.refetch();
        let readback: LnprVisitLedgerEntry | null = null;
        try {
          readback = await readVisit();
        } catch {
          // The receipt decides whether this is a saved-but-unavailable state or an uncertain write.
        }
        const receiptAccepted =
          receipt?.status === 'recorded' &&
          receipt.visitId === selectedVisit.id &&
          Boolean(receipt.actionId);
        if (readback && reconcileReadback(readback)) return;
        setDecisionFeedback({
          visitId: selectedVisit.id,
          principalId: authenticatedPrincipalId,
          decision,
          idempotencyKey,
          approvalNote,
          status: receiptAccepted ? 'savedUnavailable' : 'retryAvailable',
        });
        for (const key of visitDecisionKeys.current.keys()) {
          if (key.startsWith(`${selectedVisit.id}:`) && key !== intent) {
            visitDecisionKeys.current.delete(key);
            visitDecisionNotes.current.delete(key);
          }
        }
      } finally {
        decisionInFlight.current = false;
        setVisitDecisionPending(null);
      }
    },
    [
      canAnnotate,
      authenticatedPrincipalId,
      canRetryPendingEscalation,
      decisionStorageReady,
      decisionStorageKey,
      inspector,
      ledger,
      selectedVisit,
      retryDecision,
      pendingEscalation,
      pendingEscalationByAnotherPrincipal,
      t,
    ],
  );

  const exportVisibleLedger = React.useCallback(() => {
    if (
      !exportLprVisitsCsv(visibleEvents, {
        headers: {
          visitId: t('ledger.csv.headers.visitId'),
          plateText: t('ledger.csv.headers.plateText'),
          cameraName: t('ledger.csv.headers.cameraName'),
          zoneName: t('ledger.csv.headers.zoneName'),
          visitStatus: t('ledger.csv.headers.visitStatus'),
          watchlistStatus: t('ledger.csv.headers.watchlistStatus'),
          policyStatus: t('ledger.csv.headers.policyStatus'),
          direction: t('ledger.csv.headers.direction'),
          entryAt: t('ledger.csv.headers.entryAt'),
          exitAt: t('ledger.csv.headers.exitAt'),
          durationSeconds: t('ledger.csv.headers.durationSeconds'),
          passengerCount: t('ledger.csv.headers.passengerCount'),
          confidence: t('ledger.csv.headers.confidence'),
          snapshotUrl: t('ledger.csv.headers.snapshotUrl'),
          recordingUrl: t('ledger.csv.headers.recordingUrl'),
        },
        formatSession: (status) => formatSessionStatus(status, t),
        formatWatchlist: (status) => formatWatchlistStatus(status, t),
        formatPolicy: (status) => formatPolicyStatus(status, t),
        formatDirection: (direction) => formatDirectionStatus(direction, t),
        filenamePrefix: 'lpr-visits',
        locale,
      })
    ) {
      toast({
        title: t('toasts.nothingToExportTitle'),
        description: t('toasts.nothingToExportDescription'),
      });
      return;
    }

    toast({
      title: t('toasts.ledgerExportedTitle'),
      description: t('toasts.ledgerExportedDescription', { count: visibleEvents.length }),
    });
  }, [t, toast, visibleEvents, locale]);

  if (!accessLoading && !canRead) {
    return (
      <MenuRouteGate menuId="lnpr">
        <AccessDeniedState title={t('accessDenied.title')} message={t('accessDenied.message')} />
      </MenuRouteGate>
    );
  }

  const liveDetectionKey = liveCamera ? cameraKey(liveCamera) : selectedCameraId;
  const liveDetections =
    liveDetectionKey && liveDetectionKey !== 'all'
      ? (realtime.latestByCamera[liveDetectionKey]?.detections ?? []).map((entry) => ({
          ...entry,
          ...resolveCurrentResources(entry),
        }))
      : [];

  const player = (
    <div
      className="border-border/60 bg-muted relative overflow-hidden rounded-2xl border shadow-lg dark:bg-black"
      style={{ aspectRatio: '16 / 9' }}
    >
      {showPreview ? (
        <SDPreviewCanvas
          cameraId={playbackCameraId}
          agentId={playbackAgentId}
          className="absolute inset-0 h-full w-full"
          fallbackSurface="lnpr"
          fallbackPriority="focused"
        />
      ) : null}
      {showSd ? (
        <div
          className={cn(
            'absolute inset-0 transition-opacity duration-300',
            sdConnected ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        >
          <WebRTCPlayer
            cameraId={playbackCameraId}
            agentId={playbackAgentId}
            whepUrl={selectedCamera?.streams?.sd}
            streamPathSuffix="sd"
            skipHdControl
            labelOverride="SD"
            onConnected={(ok) => setSdConnected(ok)}
            onFallback={() => setSdConnected(false)}
            className="absolute inset-0 h-full w-full"
          />
        </div>
      ) : null}
      <div className="pointer-events-none absolute inset-0">
        {liveDetections.map((detection, index) => {
          if (!hasLnprDetectionBBox(detection)) {
            return null;
          }
          const [x, y, width, height] = detection.bbox;
          return (
            <div
              key={`${detection.id}-${index}`}
              className="absolute rounded-lg border-2 border-amber-400/90 bg-amber-400/10"
              style={{
                left: `${x * 100}%`,
                top: `${y * 100}%`,
                width: `${width * 100}%`,
                height: `${height * 100}%`,
              }}
            >
              <div
                className={cn(
                  'bg-background/95 absolute -top-7 rounded-md border border-amber-400/40 px-2 py-1 text-[10px] font-semibold tracking-wide text-amber-700 dark:bg-slate-950/90 dark:text-amber-200',
                  isRtl ? 'right-0' : 'left-0',
                )}
              >
                {detection.plateText} / {formatConfidence(detection.confidence)}
              </div>
            </div>
          );
        })}
        {liveDetections.length ? (
          <div
            className={cn(
              'absolute top-12 flex max-w-[min(24rem,calc(100%-1.5rem))] flex-col gap-2',
              isRtl ? 'left-3' : 'right-3',
            )}
          >
            {liveDetections.slice(0, 4).map((detection, index) => (
              <div
                key={`${detection.id}-summary-${index}`}
                className="border-border/80 bg-background/92 rounded-xl border px-3 py-2 text-start shadow-lg backdrop-blur dark:border-white/10 dark:bg-slate-950/80"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-foreground font-mono text-[11px] font-semibold tracking-[0.14em] dark:text-slate-100">
                    {detection.plateText}
                  </div>
                  <Badge
                    variant="outline"
                    className={cn(
                      'border px-2 py-0 text-[10px]',
                      getLnprStatusClassName(
                        canWatchlistDetails ? detection.watchlistStatus : 'unknown',
                      ),
                    )}
                  >
                    {canWatchlistDetails
                      ? formatWatchlistStatus(detection.watchlistStatus, t)
                      : t('evidence.restricted')}
                  </Badge>
                </div>
                <div className="text-muted-foreground mt-1 flex flex-wrap gap-2 text-[10px] uppercase tracking-[0.12em] dark:text-slate-400">
                  <span>
                    {formatRealtimeDetectionLabel(
                      detection,
                      t,
                      t('liveView.noBbox'),
                      canWatchlistDetails,
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          'border-border/70 bg-background/85 text-foreground pointer-events-none absolute top-3 flex items-center gap-2 rounded-full border px-3 py-1 text-xs backdrop-blur dark:border-black/20 dark:bg-black/60 dark:text-white',
          isRtl ? 'right-3' : 'left-3',
        )}
      >
        <span
          className={cn(
            'inline-block h-2 w-2 rounded-full',
            sdConnected || realtime.connected ? 'bg-emerald-400' : 'animate-pulse bg-amber-400',
          )}
        />
        {sdConnected
          ? t('liveView.sdActive')
          : showPreview
            ? t('liveView.previewActive')
            : realtime.connected
              ? t('liveView.realtimeActive')
              : t('liveView.awaitingRealtime')}
      </div>
    </div>
  );

  return (
    <MenuRouteGate menuId="lnpr">
      <div
        ref={policyPageRef}
        tabIndex={-1}
        className="flex min-h-full flex-col gap-4 overflow-x-hidden pb-6"
      >
        {canReadPolicies && (
          <p role="status" data-testid="lpr-policy-inventory" className="text-muted-foreground text-sm">
            {policy.error
              ? t('dashboard.policyInventory.unavailable')
              : policy.loading || policy.lastSuccessfulAt === null
                ? t('dashboard.policyInventory.loading')
                : t('dashboard.policyInventory.count', { count: policy.policy.policies.length })}
          </p>
        )}
        <LprDashboard
          camerasLoading={camerasLoading}
          lprCameras={lprCameras}
          selectedCamera={selectedCamera}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          policyFilter={policyFilter}
          setPolicyFilter={setPolicyFilter}
          visibleEvents={visibleEvents}
          sortState={sortState}
          onSort={handleLedgerSort}
          openLiveView={openLiveView}
          canPolicies={canPolicies}
          canAnnotate={canAnnotate}
          canRecordings={canRecordings}
          canEvidence={canEvidence}
          canWatchlistDetails={canWatchlistDetails}
          selectedVisitId={selectedVisitId}
          summary={summary}
          ledger={ledger}
          bannerAlert={bannerAlert}
          limit={limit}
          setLimit={setLimit}
          page={page}
          setPage={setPage}
          policyOpen={openPolicy}
          visitOpen={openVisit}
          openInspector={openInspector}
          openBannerAlert={openBannerAlert}
          refreshAll={refreshAll}
          exportLedger={exportVisibleLedger}
          openFilters={() => setFiltersOpen(true)}
        />
        {hasAccess(access, { any: ['analytics.lnpr.read'] }) && (
          <details
            className="border-border rounded-xl border"
            onToggle={(event) => setPlateReadsOpen(event.currentTarget.open)}
          >
            <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium">
              {t('observations.title')}
            </summary>
            {plateReadsOpen && (
              <ObservationHistory
                key={JSON.stringify([requestSiteId, filters.cameraId, rangeFromMs, rangeToMs])}
                siteId={requestSiteId}
                cameraId={filters.cameraId}
                from={rangeFromMs}
                to={rangeToMs}
              />
            )}
          </details>
        )}
        <LprVisitInspector
          open={inspectorOpen}
          onOpenChange={setInspectorOpen}
          selectedVisit={selectedVisit}
          selectedPolicy={selectedPolicy}
          canPolicies={canPolicies}
          canRecordings={canRecordings}
          canEvidence={canEvidence}
          canWatchlistDetails={canWatchlistDetails}
          canAnnotate={canAnnotate}
          canAuthorities={canAuthorities}
          flagAuthoritiesPending={flagAuthoritiesPending}
          onFlagAuthorities={flagAuthorities}
          principalId={authenticatedPrincipalId}
          pendingEscalationByAnotherPrincipal={pendingEscalationByAnotherPrincipal}
          decisionBusy={
            Boolean(
              visitDecisionPending?.principalId === authenticatedPrincipalId &&
                visitDecisionPending?.visitId === selectedVisit?.id,
            ) ||
            (decisionFeedback?.principalId === authenticatedPrincipalId &&
              decisionFeedback?.visitId === selectedVisit?.id &&
              decisionFeedback?.status === 'checking') ||
            !decisionStorageReady
          }
          decisionStorageError={decisionStorageError}
          decisionFeedback={
            decisionFeedback?.principalId === authenticatedPrincipalId ? decisionFeedback : null
          }
          retryDecisionNote={
            selectedVisit && retryDecision
              ? (visitDecisionNotes.current.get(`${selectedVisit.id}:${retryDecision}`) ??
                selectedVisit.latestVisitDecision?.approvalNote ??
                '')
              : ''
          }
          visitDecisionPending={
            visitDecisionPending?.principalId === authenticatedPrincipalId &&
            visitDecisionPending?.visitId === selectedVisit?.id &&
            decisionFeedback?.principalId === authenticatedPrincipalId &&
            decisionFeedback.idempotencyKey === visitDecisionPending.idempotencyKey
              ? (visitDecisionPending?.decision ?? null)
              : null
          }
          stale={
            Boolean(inspector.error && !principalReadbackVisit) ||
            (!principalReadbackVisit && !inspector.inspector)
          }
          refreshing={inspector.loading}
          retryDecision={retryDecision}
          onRefresh={refreshSelectedVisit}
          onRecordVisitDecision={recordVisitDecision}
          policyOpen={openPolicy}
          visitOpen={openVisit}
          openLiveView={openLiveView}
        />
        <Dialog open={liveViewOpen} onOpenChange={setLiveViewOpen}>
          <DialogContent className="bg-background text-foreground max-w-6xl dark:bg-slate-950 dark:text-white">
            <DialogHeader>
              <DialogTitle>
                {liveCamera
                  ? t('liveView.titleWithCamera', { camera: cameraLabel(liveCamera, locale) })
                  : t('liveView.titleDefault')}
              </DialogTitle>
            </DialogHeader>
            {player}
          </DialogContent>
        </Dialog>
        <PolicyDialog
          open={policyOpen}
          onOpenChange={setPolicyOpen}
          onCloseAutoFocus={(event) => {
            const trigger = policyReturnFocusRef.current;
            const fallback = policyFocusFallbackRef.current;
            const target =
              trigger?.isConnected && !trigger.disabled
                ? trigger
                : fallback?.isConnected
                  ? fallback
                  : policyPageRef.current;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
          draft={policyDraft}
          setDraft={setPolicyDraft}
          onSave={savePolicy}
        />
        <VisitDetailsDialog
          open={visitOpen}
          onOpenChange={setVisitOpen}
          draft={visitDraft}
          setDraft={setVisitDraft}
          purposes={purposes}
          onSave={saveVisit}
        />
        <FiltersDialog
          open={filtersOpen}
          onOpenChange={setFiltersOpen}
          selectedCameraId={selectedCameraId}
          setSelectedCameraId={setSelectedCameraId}
          lprCameras={lprCameras}
          range={range}
          setRange={setRange}
          onResetRange={resetRange}
          onReset={resetFilters}
        />
      </div>
    </MenuRouteGate>
  );
}

type LprDashboardProps = {
  camerasLoading: boolean;
  lprCameras: LnprCameraRecord[];
  selectedCamera: LnprCameraRecord | null;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  policyFilter: LprPolicyFilter;
  setPolicyFilter: (value: LprPolicyFilter) => void;
  visibleEvents: LnprVisitLedgerEntry[];
  sortState: LnprTableSortState;
  onSort: (key: LnprTableSortKey) => void;
  openLiveView: (cameraId?: string | null) => void;
  canPolicies: boolean;
  canAnnotate: boolean;
  canRecordings: boolean;
  canEvidence: boolean;
  canWatchlistDetails: boolean;
  selectedVisitId: string | null;
  summary: ReturnType<typeof useLprVisitSummary>;
  ledger: ReturnType<typeof useLnprVisitLedger>;
  bannerAlert: DisplayAlert | null;
  limit: number;
  setLimit: (value: number) => void;
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  policyOpen: (
    entry?: LnprVisitLedgerEntry | null,
    preset?: PolicyPreset,
    trigger?: HTMLButtonElement,
  ) => void;
  visitOpen: (entry?: LnprVisitLedgerEntry | null) => void;
  openInspector: (entry?: LnprVisitLedgerEntry | null) => void;
  openBannerAlert: (alert: DisplayAlert | null) => void;
  refreshAll: () => void;
  exportLedger: () => void;
  openFilters: () => void;
};

function LprDashboard({
  camerasLoading,
  lprCameras,
  selectedCamera,
  searchQuery,
  setSearchQuery,
  policyFilter,
  setPolicyFilter,
  visibleEvents,
  sortState,
  onSort,
  openLiveView,
  canPolicies,
  canAnnotate,
  canRecordings,
  canEvidence,
  canWatchlistDetails,
  selectedVisitId,
  summary,
  ledger,
  bannerAlert,
  limit,
  setLimit,
  page,
  setPage,
  policyOpen,
  visitOpen,
  openInspector,
  openBannerAlert,
  refreshAll,
  exportLedger,
  openFilters,
}: LprDashboardProps) {
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);
  const t = useTranslations('lnpr') as TranslationFn;
  const pageCount =
    (ledger.loading || ledger.error) && !ledger.lastSuccessfulAt
      ? null
      : Math.max(1, Math.ceil(ledger.meta.total / Math.max(1, ledger.meta.limit)));

  if (!camerasLoading && !lprCameras.length) {
    return (
      <Card className="border-dashed border-amber-500/30 bg-amber-500/5">
        <CardContent className="flex flex-col gap-3 p-8">
          <div className="text-foreground text-lg font-semibold">
            {t('dashboard.noCamerasTitle')}
          </div>
          <p className="text-muted-foreground max-w-2xl text-sm">
            {t('dashboard.noCamerasDescription')}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      {summary.loading && (
        <div role="status" className={cn('text-sm', lprSubtleTextClass)}>
          {summary.lastSuccessfulAt
            ? t('dashboard.metrics.refreshingSummary', {
                time: formatLocalTime(new Date(summary.lastSuccessfulAt).toISOString(), locale),
              })
            : t('dashboard.metrics.loadingSummary')}
        </div>
      )}
      {summary.error && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            {summary.lastSuccessfulAt
              ? t('dashboard.metrics.summaryStale', {
                  time: formatLocalTime(new Date(summary.lastSuccessfulAt).toISOString(), locale),
                })
              : t('dashboard.metrics.summaryUnavailable')}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-10 shrink-0 self-start sm:self-auto"
            disabled={summary.loading}
            onClick={() => void summary.refetch()}
          >
            {t('dashboard.metrics.retrySummary')}
          </Button>
        </div>
      )}
      {ledger.loading && visibleEvents.length > 0 && (
        <div role="status" className={cn('text-sm', lprSubtleTextClass)}>
          {t('ledger.refreshing')}
          {ledger.lastSuccessfulAt
            ? ` ${t('ledger.lastUpdated', {
                time: formatLocalTime(new Date(ledger.lastSuccessfulAt).toISOString(), locale),
              })}`
            : ''}
        </div>
      )}
      {ledger.error && visibleEvents.length > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <span>
            {t('ledger.staleResults')}
            {ledger.lastSuccessfulAt
              ? ` ${t('ledger.lastUpdated', {
                  time: formatLocalTime(new Date(ledger.lastSuccessfulAt).toISOString(), locale),
                })}`
              : ''}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-10 shrink-0 self-start sm:self-auto"
            disabled={ledger.loading}
            onClick={() => void ledger.refetch()}
          >
            {t('ledger.retry')}
          </Button>
        </div>
      )}
      <LprMetricCards
        summary={summary}
        visibleEvents={visibleEvents}
        ledgerLoading={ledger.loading}
        ledgerError={ledger.error}
      />
      <Card className={lprSurfaceClass}>
        <CardContent className="flex flex-col gap-3 p-3 sm:p-4">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex min-w-0 flex-1 flex-col gap-3 xl:flex-row xl:items-center">
              <div className="relative w-full xl:max-w-[320px]">
                <Search
                  className={cn(
                    'text-muted-foreground pointer-events-none absolute top-1/2 h-4 w-4 -translate-y-1/2',
                    isRtl ? 'right-3' : 'left-3',
                  )}
                />
                <Input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder={t('dashboard.searchPlaceholder')}
                  className={cn(
                    'border-border bg-background text-foreground placeholder:text-muted-foreground h-10 font-mono text-xs dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-200 dark:placeholder:text-slate-500',
                    isRtl ? 'pr-9' : 'pl-9',
                  )}
                />
              </div>
              <div className="-mx-1 flex min-w-0 flex-nowrap gap-2 overflow-x-auto px-1 pb-1 xl:flex-wrap xl:overflow-visible xl:px-0 xl:pb-0">
                {(
                  [
                    ['all', t('dashboard.filters.all')],
                    ['monitor', t('dashboard.filters.monitored')],
                    ['auto_allow', t('dashboard.filters.allowed')],
                    ['restrict', t('dashboard.filters.restricted')],
                    ['no_special_policy', t('dashboard.filters.noSpecialPolicy')],
                  ] as Array<[LprPolicyFilter, string]>
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setPolicyFilter(value)}
                    className={cn(
                      'h-9 shrink-0 rounded-full border px-3 text-[11px] font-semibold tracking-[0.08em] transition',
                      policyFilter === value
                        ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        : 'border-border bg-background text-muted-foreground hover:border-border hover:bg-accent hover:text-foreground dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-400 dark:hover:border-[#2a3f56] dark:hover:text-slate-200',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 xl:justify-end">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={refreshAll}
                className={cn('h-10 px-4', lprActionButtonClass)}
              >
                <RefreshCw className={cn('h-4 w-4', isRtl ? 'ml-2' : 'mr-2')} />
                {t('dashboard.refresh')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={openFilters}
                className={cn('h-10 px-4', lprActionButtonClass)}
              >
                <SlidersHorizontal className={cn('h-4 w-4', isRtl ? 'ml-2' : 'mr-2')} />
                {t('dashboard.filtersButton')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={exportLedger}
                className={cn('h-10 px-4', lprActionButtonClass)}
              >
                <Download className={cn('h-4 w-4', isRtl ? 'ml-2' : 'mr-2')} />
                {t('dashboard.export')}
              </Button>
              {canPolicies ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={(event) => policyOpen(undefined, 'monitor', event.currentTarget)}
                  className="h-10 border-amber-500/30 bg-amber-500/10 px-4 text-amber-200 hover:bg-amber-500/20"
                >
                  {t('dashboard.configurePolicy')}
                </Button>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openLiveView(selectedCamera ? cameraKey(selectedCamera) : null)}
                disabled={!selectedCamera}
                className="h-10 border-emerald-500/30 bg-emerald-500/10 px-4 text-emerald-700 hover:bg-emerald-500/20 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
              >
                <Eye className={cn('h-4 w-4', isRtl ? 'ml-2' : 'mr-2')} />
                {t('dashboard.view')}
              </Button>
            </div>
          </div>
          {bannerAlert ? (
            <button
              type="button"
              onClick={() => openBannerAlert(bannerAlert)}
              className="flex w-full flex-wrap items-center gap-3 rounded-md border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-start text-sm transition hover:border-rose-400/40 hover:bg-rose-500/15 dark:bg-rose-950/20 dark:hover:bg-rose-950/30"
            >
              <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-rose-700 dark:text-rose-300">
                {t('dashboard.latestMonitoringAlert')}
              </span>
              <span className="text-foreground font-mono dark:text-slate-200">
                {readAlertPlateText(bannerAlert) || '--'}
              </span>
              <span className={lprMutedTextClass}>
                {t('dashboard.latestMonitoringAlertDescription', {
                  type: bannerAlert.typeLabel,
                  camera: displayResourceName(bannerAlert.cameraName, 'camera', locale),
                  time: formatLocalTime(bannerAlert.ts, locale),
                })}
              </span>
            </button>
          ) : null}
        </CardContent>
      </Card>
      <div className="grid gap-4">
        <div className="space-y-4">
          <LprVisitLedgerTable
            events={visibleEvents}
            sortState={sortState}
            onSort={onSort}
            selectedVisitId={selectedVisitId}
            openInspector={openInspector}
            canPolicies={canPolicies}
            canAnnotate={canAnnotate}
            canRecordings={canRecordings}
            canEvidence={canEvidence}
            canWatchlistDetails={canWatchlistDetails}
            openLiveView={openLiveView}
            limit={limit}
            setLimit={setLimit}
            page={page}
            setPage={setPage}
            pageCount={pageCount}
            loading={ledger.loading}
            error={ledger.error}
            onRetry={() => void ledger.refetch()}
            policyOpen={policyOpen}
            visitOpen={visitOpen}
          />
        </div>
      </div>
    </>
  );
}

function LprMetricCards({
  summary,
  visibleEvents,
  ledgerLoading,
  ledgerError,
}: {
  summary: ReturnType<typeof useLprVisitSummary>;
  visibleEvents: LnprVisitLedgerEntry[];
  ledgerLoading: boolean;
  ledgerError: string | null;
}) {
  const locale = useLocale();
  const t = useTranslations('lnpr') as TranslationFn;
  const durationLabels = useDurationLabels(t);
  const monitoredCount = visibleEvents.filter((entry) => entry.policyStatus === 'monitor').length;
  const allowedCount = visibleEvents.filter((entry) => entry.policyStatus === 'auto_allow').length;
  const restrictedCount = visibleEvents.filter((entry) => entry.policyStatus === 'restrict').length;
  const policyActiveCount = visibleEvents.filter(
    (entry) => entry.policyStatus !== 'unconfigured',
  ).length;
  const openCount = visibleEvents.filter((entry) => entry.status === 'open').length;
  const exitedCount = visibleEvents.filter((entry) => entry.status === 'exited').length;
  const showSummary = (!summary.loading && !summary.error) || Boolean(summary.lastSuccessfulAt);
  const showPageMetrics = !ledgerLoading && !ledgerError;
  const pageMetric = (value: number) => (showPageMetrics ? value : ledgerLoading ? '…' : '—');
  const averageDwellMinutes = summary.summary.averageDwellMinutes;
  const averageDwellValue = showSummary
    ? Number.isFinite(averageDwellMinutes)
      ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(averageDwellMinutes)}${durationLabels.minutesShort}`
      : '—'
    : summary.loading
      ? '…'
      : '—';

  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
      <Card className={lprPanelClass}>
        <CardContent className="p-4">
          <div
            className={cn(
              'text-[10px] font-semibold uppercase tracking-[0.16em]',
              lprSubtleTextClass,
            )}
          >
            {t('dashboard.metrics.totalVisits')}
          </div>
          <div className="text-foreground mt-2 text-2xl font-semibold dark:text-slate-100">
            {showSummary ? summary.summary.totalVisits : summary.loading ? '…' : '—'}
          </div>
          <div className={cn('mt-1 text-[11px]', lprSubtleTextClass)}>
            {t('dashboard.metrics.totalVisitsScope')}
          </div>
        </CardContent>
      </Card>
      <Card className={lprPanelClass}>
        <CardContent className="p-4">
          <div
            className={cn(
              'text-[10px] font-semibold uppercase tracking-[0.16em]',
              lprSubtleTextClass,
            )}
          >
            {t('dashboard.metrics.monitored')}
          </div>
          <div className="mt-2 text-2xl font-semibold text-amber-700 dark:text-amber-300">
            {pageMetric(monitoredCount)}
          </div>
        </CardContent>
      </Card>
      <Card className={lprPanelClass}>
        <CardContent className="p-4">
          <div
            className={cn(
              'text-[10px] font-semibold uppercase tracking-[0.16em]',
              lprSubtleTextClass,
            )}
          >
            {t('dashboard.metrics.allowed')}
          </div>
          <div className="mt-2 text-2xl font-semibold text-emerald-700 dark:text-emerald-300">
            {pageMetric(allowedCount)}
          </div>
        </CardContent>
      </Card>
      <Card className={lprPanelClass}>
        <CardContent className="p-4">
          <div
            className={cn(
              'text-[10px] font-semibold uppercase tracking-[0.16em]',
              lprSubtleTextClass,
            )}
          >
            {t('dashboard.metrics.restricted')}
          </div>
          <div className="mt-2 text-2xl font-semibold text-rose-700 dark:text-rose-300">
            {pageMetric(restrictedCount)}
          </div>
          <div className={cn('mt-1 text-[11px]', lprSubtleTextClass)}>
            {t('dashboard.metrics.policyActiveHint', { count: pageMetric(policyActiveCount) })}
          </div>
        </CardContent>
      </Card>
      <Card className={lprPanelClass}>
        <CardContent className="p-4">
          <div
            className={cn(
              'text-[10px] font-semibold uppercase tracking-[0.16em]',
              lprSubtleTextClass,
            )}
          >
            {t('dashboard.metrics.openSessions')}
          </div>
          <div className="text-foreground mt-2 text-2xl font-semibold dark:text-slate-100">
            {pageMetric(openCount)}
          </div>
          <div className={cn('mt-1 text-[11px]', lprSubtleTextClass)}>
            {t('dashboard.metrics.exitedSummary', { count: pageMetric(exitedCount) })} •{' '}
            {t('dashboard.metrics.averageDwell')} {averageDwellValue}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

type LprVisitLedgerTableProps = {
  events: LnprVisitLedgerEntry[];
  sortState: LnprTableSortState;
  onSort: (key: LnprTableSortKey) => void;
  selectedVisitId: string | null;
  openInspector: (entry?: LnprVisitLedgerEntry | null) => void;
  canPolicies: boolean;
  canAnnotate: boolean;
  canRecordings: boolean;
  canEvidence: boolean;
  canWatchlistDetails: boolean;
  openLiveView: (cameraId?: string | null) => void;
  limit: number;
  setLimit: (value: number) => void;
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  pageCount: number | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  policyOpen: (
    entry?: LnprVisitLedgerEntry | null,
    preset?: PolicyPreset,
    trigger?: HTMLButtonElement,
  ) => void;
  visitOpen: (entry?: LnprVisitLedgerEntry | null) => void;
};

function LnprSortHeaderButton({
  label,
  sortKey,
  sortState,
  onSort,
}: {
  label: string;
  sortKey: LnprTableSortKey;
  sortState: LnprTableSortState;
  onSort: (key: LnprTableSortKey) => void;
}) {
  const t = useTranslations('lnpr') as TranslationFn;
  const active = sortState.key === sortKey;
  const Icon = active ? (sortState.direction === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
  const nextDirection = active && sortState.direction === 'asc' ? 'desc' : 'asc';

  return (
    <button
      type="button"
      className={cn(
        'hover:text-foreground focus-visible:ring-ring inline-flex min-w-0 items-center gap-1.5 rounded-sm text-start transition-colors focus-visible:outline-none focus-visible:ring-2 dark:hover:text-slate-200',
        active
          ? 'text-foreground dark:text-slate-200'
          : 'text-muted-foreground dark:text-slate-500',
      )}
      aria-label={t('ledger.sortAria', {
        label,
        direction: t(`ledger.sortDirection.${nextDirection}`),
      })}
      aria-pressed={active}
      onClick={() => onSort(sortKey)}
    >
      <span className="truncate">{label}</span>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </button>
  );
}

function LprVisitLedgerTable({
  events,
  sortState,
  onSort,
  selectedVisitId,
  openInspector,
  canPolicies,
  canAnnotate,
  canRecordings,
  canEvidence,
  canWatchlistDetails,
  openLiveView,
  limit,
  setLimit,
  page,
  setPage,
  pageCount,
  loading,
  error,
  onRetry,
  policyOpen,
  visitOpen,
}: LprVisitLedgerTableProps) {
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);
  const t = useTranslations('lnpr') as TranslationFn;
  const durationLabels = useDurationLabels(t);
  const sortLabels = React.useMemo(
    () => ({
      plate: t('ledger.columns.plate'),
      status: t('ledger.columns.status'),
      camera: t('ledger.columns.camera'),
      entry: t('ledger.columns.entry'),
      exit: t('ledger.columns.exit'),
      duration: t('ledger.columns.duration'),
    }),
    [t],
  );
  return (
    <Card className={lprSurfaceClass}>
      <CardContent className="space-y-4 p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-foreground text-lg font-semibold dark:text-slate-100">
              {t('ledger.title')}
            </div>
            <p className={cn('text-sm', lprMutedTextClass)}>{t('ledger.description')}</p>
          </div>
          <div className={cn('text-xs', lprSubtleTextClass)}>
            {pageCount === null ? null : t('ledger.pageLabel', { page, pageCount })}
          </div>
        </div>

        {events.length > 0 || (!loading && !error) ? (
          <div className="border-border bg-card overflow-hidden rounded-2xl border dark:border-[#1e2d3e] dark:bg-[#111820]">
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-muted/60 text-muted-foreground text-start text-[10px] uppercase tracking-[0.18em] dark:bg-[#151d28] dark:text-slate-500">
                  <tr>
                    <th className="px-4 py-3 font-medium">{t('ledger.columns.index')}</th>
                    <th className="px-4 py-3 font-medium">{t('ledger.columns.evidence')}</th>
                    <th className="px-4 py-3 font-medium">
                      <LnprSortHeaderButton
                        label={sortLabels.plate}
                        sortKey="plate"
                        sortState={sortState}
                        onSort={onSort}
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">
                      <LnprSortHeaderButton
                        label={sortLabels.status}
                        sortKey="status"
                        sortState={sortState}
                        onSort={onSort}
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">
                      <LnprSortHeaderButton
                        label={sortLabels.camera}
                        sortKey="camera"
                        sortState={sortState}
                        onSort={onSort}
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">
                      <LnprSortHeaderButton
                        label={sortLabels.entry}
                        sortKey="entry"
                        sortState={sortState}
                        onSort={onSort}
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">
                      <LnprSortHeaderButton
                        label={sortLabels.exit}
                        sortKey="exit"
                        sortState={sortState}
                        onSort={onSort}
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">
                      <LnprSortHeaderButton
                        label={sortLabels.duration}
                        sortKey="duration"
                        sortState={sortState}
                        onSort={onSort}
                      />
                    </th>
                    <th className="px-4 py-3 font-medium">{t('ledger.columns.passengers')}</th>
                    <th className="px-4 py-3 font-medium">{t('ledger.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {events.length === 0 && (
                    <tr>
                      <td colSpan={10} className={cn('px-4 py-8', lprSubtleTextClass)}>
                        {t('ledger.noSessions')}
                      </td>
                    </tr>
                  )}
                  {events.map((entry, index) => {
                    const snapshot = visitSnapshot(entry);
                    const selected = entry.id === selectedVisitId;
                    return (
                      <tr
                        key={entry.id}
                        className={cn(
                          'border-border hover:bg-muted/40 transition dark:border-[#1e2d3e] dark:hover:bg-[#151d28]',
                          selected ? 'bg-amber-500/8' : 'bg-card dark:bg-[#111820]',
                        )}
                        onClick={() => openInspector(entry)}
                      >
                        <td
                          className={cn(
                            'px-4 py-3 align-top text-xs font-medium',
                            lprSubtleTextClass,
                          )}
                        >
                          {(page - 1) * limit + index + 1}
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="border-border bg-muted/60 relative h-12 w-20 overflow-hidden rounded border dark:border-[#1e2d3e] dark:bg-[#1a2435]">
                            <LprSnapshotImage
                              canView={canEvidence}
                              snapshot={snapshot}
                              plateText={entry.plateText}
                              fallbackLabel={t('ledger.unavailable')}
                              fallbackClassName={lprSubtleTextClass}
                            />
                            {snapshot ? (
                              <div
                                className={cn(
                                  'absolute bottom-1 rounded-full px-1.5 py-[2px] text-[8px] font-bold uppercase tracking-[0.1em] shadow-sm',
                                  isRtl ? 'right-1' : 'left-1',
                                  snapshot.tag === 'exit'
                                    ? 'bg-amber-400/95 text-black'
                                    : 'bg-emerald-400/95 text-black',
                                )}
                              >
                                {snapshot.tag === 'exit'
                                  ? t('ledger.snapshotTags.exit')
                                  : t('ledger.snapshotTags.entry')}
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="space-y-1">
                            <div
                              className={cn(
                                'inline-flex rounded border px-3 py-1 font-mono text-[13px] font-semibold tracking-[0.14em]',
                                lprPlateChipClass,
                              )}
                            >
                              {entry.plateText}
                            </div>
                            <div className={cn('text-xs', lprSubtleTextClass)}>
                              {entry.vehicleClass || t('ledger.vehicleFallback')} /{' '}
                              {formatConfidence(entry.confidence)}
                            </div>
                            {entry.aiRuleId ? (
                              <div className={cn('text-xs', lprSubtleTextClass)}>
                                {t('ledger.aiRuleContext', { rule: entry.aiRuleId })}
                              </div>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="flex flex-wrap gap-2">
                            <Badge
                              className={cn(
                                'border',
                                getLnprStatusClassName(
                                  canWatchlistDetails ? entry.watchlistStatus : 'unknown',
                                ),
                              )}
                            >
                              {canWatchlistDetails
                                ? formatWatchlistStatus(entry.watchlistStatus, t)
                                : t('evidence.restricted')}
                            </Badge>
                            <Badge
                              className={cn('border', getLprPolicyClassName(entry.policyStatus))}
                            >
                              {formatPolicyStatus(entry.policyStatus, t)}
                            </Badge>
                            <Badge className={cn('border', getLnprSessionClassName(entry.status))}>
                              {formatSessionStatus(entry.status, t)}
                            </Badge>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="space-y-1">
                            <div className="text-foreground font-medium dark:text-slate-100">
                              {displayResourceName(entry.cameraName, 'camera', locale)}
                            </div>
                            <div className={cn('text-xs', lprSubtleTextClass)}>
                              {displayResourceName(entry.zoneName, 'zone', locale)}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="space-y-1">
                            <div className="text-foreground font-medium dark:text-slate-100">
                              {formatLocalTime(entry.entryAt, locale)}
                            </div>
                            <div className={cn('text-xs', lprSubtleTextClass)}>
                              {t('ledger.captureDirection', {
                                direction: formatDirectionStatus(entry.direction, t),
                              })}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="space-y-1">
                            <div className="text-foreground font-medium dark:text-slate-100">
                              {formatLocalTime(entry.exitAt, locale)}
                            </div>
                            <div className={cn('text-xs', lprSubtleTextClass)}>
                              {entry.exitSnapshot
                                ? t('ledger.exitCaptured')
                                : t('ledger.exitPending')}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="text-foreground font-medium dark:text-slate-100">
                            {formatDuration(entry.durationSeconds, locale, durationLabels)}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="text-foreground font-medium dark:text-slate-100">
                            {canAnnotate ? latestPassengerCount(entry) || '--' : '--'}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className={cn('h-8 w-8 p-0', lprIconButtonClass)}
                              onClick={(event) => {
                                event.stopPropagation();
                                openLiveView(entry.cameraId);
                              }}
                              title={t('ledger.actionTitles.viewLive')}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            {canPolicies ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className={cn('h-8 w-8 p-0', lprIconButtonClass)}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  policyOpen(entry, 'configure', event.currentTarget);
                                }}
                                title={t('ledger.actionTitles.configurePolicy')}
                              >
                                <SlidersHorizontal className="h-3.5 w-3.5" />
                              </Button>
                            ) : null}
                            {canAnnotate ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className={cn('h-8 w-8 p-0', lprIconButtonClass)}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  visitOpen(entry);
                                }}
                                title={t('ledger.actionTitles.addPassengerDetails')}
                              >
                                <UserRoundPlus className="h-3.5 w-3.5" />
                              </Button>
                            ) : null}
                            {canRecordings && entry.recording?.url ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className={cn('h-8 w-8 p-0', lprIconButtonClass)}
                                asChild
                                title={t('ledger.actionTitles.openRecording')}
                              >
                                <a href={entry.recording.url} target="_blank" rel="noreferrer">
                                  <Send className="h-3.5 w-3.5" />
                                </a>
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : loading ? (
          <div
            role="status"
            className="border-border bg-card text-muted-foreground rounded-2xl border border-dashed p-8 text-sm dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-500"
          >
            {t('ledger.loading')}
          </div>
        ) : (
          <div
            role="alert"
            className="border-border bg-card text-muted-foreground flex flex-col gap-3 rounded-2xl border border-dashed p-8 text-sm sm:flex-row sm:items-center sm:justify-between dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-500"
          >
            <span>{t('ledger.loadFailed')}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="min-h-10 shrink-0 self-start sm:self-auto"
              disabled={loading}
              onClick={onRetry}
            >
              {t('ledger.retry')}
            </Button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Label
              htmlFor="lpr-page-size"
              className={cn('text-xs uppercase tracking-[0.14em]', lprSubtleTextClass)}
            >
              {t('ledger.rows')}
            </Label>
            <Select value={String(limit)} onValueChange={(value) => setLimit(Number(value))}>
              <SelectTrigger
                id="lpr-page-size"
                className="border-border bg-background text-foreground w-[92px] dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-200"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[10, 20, 50].map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={lprActionButtonClass}
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              {isRtl ? (
                <ChevronRight className="ml-1 h-4 w-4" />
              ) : (
                <ChevronLeft className="mr-1 h-4 w-4" />
              )}
              {t('ledger.previous')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={lprActionButtonClass}
              disabled={pageCount === null || page >= pageCount}
              onClick={() => setPage((current) => Math.min(pageCount ?? current, current + 1))}
            >
              {t('ledger.next')}
              {isRtl ? (
                <ChevronLeft className="mr-1 h-4 w-4" />
              ) : (
                <ChevronRight className="ml-1 h-4 w-4" />
              )}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function LprVisitInspector({
  open,
  onOpenChange,
  selectedVisit,
  selectedPolicy,
  canPolicies,
  canRecordings,
  canEvidence,
  canWatchlistDetails,
  canAnnotate,
  canAuthorities,
  flagAuthoritiesPending,
  onFlagAuthorities,
  principalId,
  pendingEscalationByAnotherPrincipal,
  visitDecisionPending,
  decisionBusy,
  decisionStorageError,
  decisionFeedback,
  retryDecisionNote,
  stale,
  refreshing,
  retryDecision,
  onRefresh,
  onRecordVisitDecision,
  policyOpen,
  visitOpen,
  openLiveView,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  selectedVisit: LnprVisitLedgerEntry | null;
  selectedPolicy?: {
    alertOnDetection?: boolean;
    automateGateAccess?: boolean;
    restrictEntry?: boolean;
  };
  canPolicies: boolean;
  canRecordings: boolean;
  canEvidence: boolean;
  canWatchlistDetails: boolean;
  canAnnotate: boolean;
  canAuthorities: boolean;
  flagAuthoritiesPending: boolean;
  onFlagAuthorities: () => void;
  principalId: string | null;
  pendingEscalationByAnotherPrincipal: boolean;
  visitDecisionPending: LprVisitDecisionValue | null;
  decisionBusy: boolean;
  decisionStorageError: string | null;
  decisionFeedback: VisitDecisionFeedback | null;
  retryDecisionNote: string;
  stale: boolean;
  refreshing: boolean;
  retryDecision?: LprVisitDecisionValue;
  onRefresh: () => void;
  onRecordVisitDecision: (decision: LprVisitDecisionValue, note: string) => void;
  policyOpen: (
    entry?: LnprVisitLedgerEntry | null,
    preset?: PolicyPreset,
    trigger?: HTMLButtonElement,
  ) => void;
  visitOpen: (entry?: LnprVisitLedgerEntry | null) => void;
  openLiveView: (cameraId?: string | null) => void;
}) {
  const locale = useLocale();
  const isRtl = isRtlLocale(locale);
  const t = useTranslations('lnpr') as TranslationFn;
  const durationLabels = useDurationLabels(t);
  const decisionDialogRef = React.useRef<HTMLDivElement>(null);
  const decisionReturnFocusRef = React.useRef<HTMLButtonElement | null>(null);
  const decisionSheetRef = React.useRef<HTMLDivElement>(null);
  const [decisionConfirmation, setDecisionConfirmation] = React.useState<{
    visitId: string;
    decision: LprVisitDecisionValue;
    note: string;
    previousReceiptKey?: string;
  } | null>(null);
  const confirmationVisitId = selectedVisit?.id;
  React.useEffect(() => {
    if (
      decisionConfirmation &&
      (!open || !confirmationVisitId || decisionConfirmation.visitId !== confirmationVisitId)
    ) {
      setDecisionConfirmation(null);
    }
  }, [confirmationVisitId, decisionConfirmation, open]);
  const visitDecisionFeedback =
    decisionFeedback?.principalId === principalId && decisionFeedback?.visitId === selectedVisit?.id
      ? decisionFeedback
      : null;
  const snapshots = selectedVisit
    ? selectedVisit.snapshots.length
      ? selectedVisit.snapshots
      : [selectedVisit.entrySnapshot, selectedVisit.exitSnapshot].filter(
          (snapshot): snapshot is NonNullable<typeof snapshot> => Boolean(snapshot),
        )
    : [];
  const [failedSnapshotEvidence, setFailedSnapshotEvidence] = React.useState<Record<string, true>>(
    {},
  );
  React.useEffect(() => setFailedSnapshotEvidence({}), [selectedVisit?.id]);
  const snapshotEvidenceKey = (snapshot: NonNullable<typeof selectedVisit>['snapshots'][number]) =>
    selectedVisit
      ? JSON.stringify([selectedVisit.id, snapshot.tag, snapshot.ts, snapshot.imageUrl])
      : '';
  const snapshotImageFailed = (snapshot: NonNullable<typeof selectedVisit>['snapshots'][number]) =>
    Boolean(failedSnapshotEvidence[snapshotEvidenceKey(snapshot)]);
  const policyState = selectedVisit
    ? {
        alertOnDetection:
          selectedPolicy?.alertOnDetection ??
          selectedVisit.alertOnDetection ??
          (selectedVisit.policyStatus === 'monitor' || selectedVisit.policyStatus === 'restrict'),
        automateGateAccess:
          selectedPolicy?.automateGateAccess ??
          selectedVisit.automateGateAccess ??
          selectedVisit.policyStatus === 'auto_allow',
        restrictEntry:
          selectedPolicy?.restrictEntry ??
          selectedVisit.restrictEntry ??
          selectedVisit.policyStatus === 'restrict',
      }
    : {
        alertOnDetection: false,
        automateGateAccess: false,
        restrictEntry: false,
      };
  const isMonitoredPolicy =
    policyState.alertOnDetection && !policyState.automateGateAccess && !policyState.restrictEntry;
  const policyButtonClass = `${lprActionButtonClass} disabled:cursor-not-allowed disabled:opacity-60`;
  const confirmationFeedback =
    decisionConfirmation &&
    visitDecisionFeedback?.decision === decisionConfirmation.decision &&
    visitDecisionFeedback.idempotencyKey !== decisionConfirmation.previousReceiptKey
      ? visitDecisionFeedback
      : null;
  const confirmationRetrying = Boolean(
    decisionConfirmation && retryDecision === decisionConfirmation.decision,
  );
  const confirmationSaving = Boolean(
    decisionConfirmation && visitDecisionPending === decisionConfirmation.decision,
  );
  const confirmationChecking = confirmationFeedback?.status === 'checking';
  const confirmationUnavailable = confirmationFeedback?.status === 'unavailable';
  const confirmationSaved = confirmationFeedback?.status === 'saved' && !confirmationRetrying;
  const confirmationDone = confirmationSaved || confirmationUnavailable;
  const decisionUnavailable = visitDecisionFeedback?.status === 'unavailable';
  React.useEffect(() => {
    const dialog = decisionDialogRef.current;
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
  }, [decisionBusy, confirmationFeedback]);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          ref={decisionSheetRef}
          side={isRtl ? 'left' : 'right'}
          className="border-border bg-background text-foreground w-full overflow-y-auto p-0 sm:max-w-xl dark:border-[#1e2d3e] dark:bg-[#0d1117] dark:text-slate-100"
        >
          <div className="min-w-0 space-y-4 break-words p-4 sm:p-5">
            {decisionStorageError && (
              <div role="alert" className="border-destructive rounded-lg border p-3 text-sm">
                {decisionStorageError}
              </div>
            )}
            {(stale || refreshing || retryDecision || decisionUnavailable) && (
              <div role="status" className="rounded-lg border p-3 text-sm">
                {visitDecisionPending
                  ? t('inspector.savingDecision')
                  : refreshing
                    ? t('inspector.refreshing')
                    : stale
                      ? t('inspector.stale')
                      : decisionUnavailable
                        ? t('inspector.decisionDialog.unavailable')
                        : t('inspector.retryDecision')}
                {retryDecision && (
                  <div className="mt-1 font-medium">
                    {formatLprVisitDecisionLabel(retryDecision, (key) => t(key))}
                  </div>
                )}
                {stale && selectedVisit?.updatedAt && (
                  <div className={cn('mt-1 text-xs', lprSubtleTextClass)}>
                    {t('inspector.lastUpdated', {
                      time: formatLocalTime(selectedVisit?.updatedAt ?? '', locale),
                    })}
                  </div>
                )}
              </div>
            )}
            <SheetHeader className="space-y-1 text-start">
              <SheetTitle className="text-foreground text-lg font-semibold dark:text-slate-100">
                {t('inspector.title')}
              </SheetTitle>
              <SheetDescription className={cn('text-sm', lprMutedTextClass)}>
                {t('inspector.description')}
              </SheetDescription>
            </SheetHeader>

            <Button
              type="button"
              variant="outline"
              onClick={onRefresh}
              disabled={refreshing || decisionBusy}
              className="w-full"
            >
              {t('inspector.refresh')}
            </Button>

            {selectedVisit ? (
              <>
                <div className="border-border bg-card rounded-2xl border p-4 dark:border-[#1e2d3e] dark:bg-[#111820]">
                  <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
                    <div className="min-w-0 max-w-full">
                      <div
                        className={cn(
                          'inline-flex max-w-full break-all rounded border px-3 py-1 font-mono text-xl font-semibold tracking-[0.16em]',
                          lprPlateChipClass,
                        )}
                      >
                        {selectedVisit.plateText}
                      </div>
                      <div className={cn('mt-2 text-sm', lprMutedTextClass)}>
                        {displayResourceName(selectedVisit.cameraName, 'camera', locale)}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Badge
                        className={cn(
                          'border',
                          getLnprStatusClassName(
                            canWatchlistDetails ? selectedVisit.watchlistStatus : 'unknown',
                          ),
                        )}
                      >
                        {canWatchlistDetails
                          ? formatWatchlistStatus(selectedVisit.watchlistStatus, t)
                          : t('evidence.restricted')}
                      </Badge>
                      <Badge
                        className={cn('border', getLprPolicyClassName(selectedVisit.policyStatus))}
                      >
                        {formatPolicyStatus(selectedVisit.policyStatus, t)}
                      </Badge>
                      <Badge
                        className={cn('border', getLnprSessionClassName(selectedVisit.status))}
                      >
                        {formatSessionStatus(selectedVisit.status, t)}
                      </Badge>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3">
                    <div className={cn('rounded-xl border p-3', lprInsetClass)}>
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.sessionState')}
                      </div>
                      <div className="text-foreground mt-2 text-sm font-medium dark:text-slate-100">
                        {formatVisitSessionLabel(selectedVisit, t)}
                      </div>
                    </div>
                    <div className={cn('rounded-xl border p-3', lprInsetClass)}>
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.entry')}
                      </div>
                      <div className="text-foreground mt-2 text-sm font-medium dark:text-slate-100">
                        {formatLocalTime(selectedVisit.entryAt, locale)}
                      </div>
                    </div>
                    <div className={cn('rounded-xl border p-3', lprInsetClass)}>
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.exit')}
                      </div>
                      <div className="text-foreground mt-2 text-sm font-medium dark:text-slate-100">
                        {formatLocalTime(selectedVisit.exitAt, locale)}
                      </div>
                    </div>
                    <div className={cn('rounded-xl border p-3', lprInsetClass)}>
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.duration')}
                      </div>
                      <div className="text-foreground mt-2 text-sm font-medium dark:text-slate-100">
                        {formatDuration(selectedVisit.durationSeconds, locale, durationLabels)}
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 rounded-xl border border-dashed p-3 dark:border-[#1e2d3e]">
                    <div
                      className={cn(
                        'text-[10px] font-semibold uppercase tracking-[0.18em]',
                        lprSubtleTextClass,
                      )}
                    >
                      {t('inspector.evidenceTrail')}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Badge
                        variant="outline"
                        className="border-border bg-muted/60 dark:border-[#2a3f56] dark:bg-[#151d28]"
                      >
                        {t('evidence.entrySnapshot')}:{' '}
                        {evidenceLabel(
                          selectedVisit.entrySnapshot?.mediaState,
                          selectedVisit.entrySnapshot?.imageUrl,
                          canEvidence,
                          t,
                          selectedVisit.entrySnapshot
                            ? snapshotImageFailed(selectedVisit.entrySnapshot)
                            : false,
                        )}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-border bg-muted/60 dark:border-[#2a3f56] dark:bg-[#151d28]"
                      >
                        {t('evidence.exitSnapshot')}:{' '}
                        {evidenceLabel(
                          selectedVisit.exitSnapshot?.mediaState,
                          selectedVisit.exitSnapshot?.imageUrl,
                          canEvidence,
                          t,
                          selectedVisit.exitSnapshot
                            ? snapshotImageFailed(selectedVisit.exitSnapshot)
                            : false,
                        )}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-border bg-muted/60 dark:border-[#2a3f56] dark:bg-[#151d28]"
                      >
                        {t('evidence.recording')}:{' '}
                        {evidenceLabel(
                          selectedVisit.recording?.state,
                          selectedVisit.recording?.url,
                          canRecordings,
                          t,
                        )}
                      </Badge>
                      <Badge
                        variant="outline"
                        className="border-border bg-muted/60 dark:border-[#2a3f56] dark:bg-[#151d28]"
                      >
                        {!canAnnotate
                          ? t('evidence.restricted')
                          : selectedVisit.visitorLog.length
                            ? selectedVisit.visitorLog.length === 1
                              ? t('inspector.visitLogOne', {
                                  count: selectedVisit.visitorLog.length,
                                })
                              : t('inspector.visitLogOther', {
                                  count: selectedVisit.visitorLog.length,
                                })
                            : t('inspector.noVisitLogs')}
                      </Badge>
                    </div>
                  </div>
                  {hasAiRuleContext(selectedVisit) ? (
                    <div className="mt-4 rounded-xl border border-dashed p-3 dark:border-[#1e2d3e]">
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.aiRuleContext')}
                      </div>
                      <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                        {selectedVisit.aiRuleId ? (
                          <div>
                            <span className={lprSubtleTextClass}>{t('inspector.aiRule')}: </span>
                            <span className="font-mono">{selectedVisit.aiRuleId}</span>
                          </div>
                        ) : null}
                        {selectedVisit.aiRuleGeometryId ? (
                          <div>
                            <span className={lprSubtleTextClass}>
                              {t('inspector.aiGeometry')}:{' '}
                            </span>
                            <span className="font-mono">{selectedVisit.aiRuleGeometryId}</span>
                          </div>
                        ) : null}
                        {selectedVisit.criteriaHash || selectedVisit.criteriaRevisionId ? (
                          <div>
                            <span className={lprSubtleTextClass}>{t('inspector.criteria')}: </span>
                            <span className="font-mono">
                              {shortAiRuleToken(
                                selectedVisit.criteriaHash ?? selectedVisit.criteriaRevisionId,
                              )}
                            </span>
                          </div>
                        ) : null}
                        {selectedVisit.calibrationVersion !== undefined ||
                        selectedVisit.topologyCursor ? (
                          <div>
                            <span className={lprSubtleTextClass}>
                              {t('inspector.calibration')}:{' '}
                            </span>
                            <span className="font-mono">
                              {[
                                selectedVisit.calibrationVersion !== undefined
                                  ? `v${selectedVisit.calibrationVersion}`
                                  : null,
                                selectedVisit.topologyCursor,
                              ]
                                .filter(Boolean)
                                .join(' / ')}
                            </span>
                          </div>
                        ) : null}
                        {selectedVisit.sourceEventId ? (
                          <div>
                            <span className={lprSubtleTextClass}>
                              {t('inspector.sourceEvent')}:{' '}
                            </span>
                            <span className="font-mono">
                              {shortAiRuleToken(selectedVisit.sourceEventId)}
                            </span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                  <div className="mt-4 space-y-4">
                    <div
                      className={cn(
                        'text-[10px] font-semibold uppercase tracking-[0.18em]',
                        lprSubtleTextClass,
                      )}
                    >
                      {t('inspector.actions')}
                    </div>
                    <div className="space-y-2">
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.vehiclePolicyActions')}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className={cn(
                            policyButtonClass,
                            isMonitoredPolicy &&
                              'border-amber-500/30 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-200',
                          )}
                          onClick={(event) => policyOpen(selectedVisit, 'monitor', event.currentTarget)}
                          disabled={!canPolicies}
                        >
                          {t('inspector.alertOnDetection')}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className={cn(
                            policyButtonClass,
                            policyState.automateGateAccess &&
                              'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300',
                          )}
                          onClick={(event) =>
                            policyOpen(selectedVisit, 'auto_allow', event.currentTarget)
                          }
                          disabled={!canPolicies}
                        >
                          {t('inspector.allowEntry')}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className={cn(
                            policyButtonClass,
                            policyState.restrictEntry &&
                              'border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300',
                          )}
                          onClick={(event) => policyOpen(selectedVisit, 'restrict', event.currentTarget)}
                          disabled={!canPolicies}
                        >
                          {t('inspector.restrictEntry')}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className={policyButtonClass}
                          onClick={(event) =>
                            policyOpen(selectedVisit, 'configure', event.currentTarget)
                          }
                          disabled={!canPolicies}
                        >
                          {t('inspector.configurePolicy')}
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.escalationActions')}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-60 dark:text-rose-300"
                        onClick={onFlagAuthorities}
                        disabled={!canAuthorities || flagAuthoritiesPending}
                      >
                        <ShieldAlert className={cn('h-4 w-4', isRtl ? 'ml-2' : 'mr-2')} />
                        {flagAuthoritiesPending
                          ? t('inspector.flagging')
                          : t('inspector.flagAuthorities')}
                      </Button>
                    </div>
                    <div className="space-y-2">
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.visitRecordActions')}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className={policyButtonClass}
                        onClick={() => visitOpen(selectedVisit)}
                        disabled={!canAnnotate}
                      >
                        {t('inspector.addEntry')}
                      </Button>
                    </div>
                    <div className="space-y-2">
                      <div
                        className={cn(
                          'text-[10px] font-semibold uppercase tracking-[0.18em]',
                          lprSubtleTextClass,
                        )}
                      >
                        {t('inspector.visitDecisionActions')}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Badge
                          variant="outline"
                          className="border-border bg-muted/60 dark:border-[#2a3f56] dark:bg-[#151d28]"
                        >
                          {formatLprVisitDecisionLabel(
                            selectedVisit.latestVisitDecision?.decision,
                            (key) => t(key),
                          )}
                        </Badge>
                        {LPR_VISIT_DECISION_ACTIONS.map((decision) => (
                          <Button
                            key={decision}
                            type="button"
                            variant="outline"
                            className={cn(
                              policyButtonClass,
                              'h-auto min-h-11 whitespace-normal px-3 py-2',
                            )}
                            aria-busy={visitDecisionPending === decision}
                            onClick={(event) => {
                              decisionReturnFocusRef.current = event.currentTarget;
                              setDecisionConfirmation({
                                visitId: selectedVisit.id,
                                decision,
                                previousReceiptKey:
                                  retryDecision === decision
                                    ? undefined
                                    : visitDecisionFeedback?.idempotencyKey,
                                note:
                                  retryDecision === decision
                                    ? retryDecisionNote ||
                                      selectedVisit.latestVisitDecision?.approvalNote ||
                                      ''
                                    : '',
                              });
                            }}
                            disabled={
                              !canAnnotate ||
                              decisionUnavailable ||
                              decisionBusy ||
                              (decision === 'escalated' && pendingEscalationByAnotherPrincipal) ||
                              Boolean(retryDecision && retryDecision !== decision) ||
                              refreshing ||
                              stale
                            }
                          >
                            {visitDecisionPending === decision
                              ? t('inspector.savingDecision')
                              : formatLprVisitDecisionLabel(decision, (key) => t(key))}
                          </Button>
                        ))}
                      </div>
                      {visitDecisionFeedback && (
                        <div role="status" className="rounded-xl border p-3 text-sm">
                          <div className="font-medium">
                            {t(`inspector.decisionDialog.${visitDecisionFeedback.status}`)}
                          </div>
                        </div>
                      )}
                      <div className={cn('rounded-xl border p-3', lprInsetClass)}>
                        <div
                          className={cn(
                            'text-[10px] font-semibold uppercase tracking-[0.18em]',
                            lprSubtleTextClass,
                          )}
                        >
                          {t('inspector.decisionHistory')}
                        </div>
                        {selectedVisit.visitDecisions.length ? (
                          <div className="mt-3 space-y-2">
                            {selectedVisit.visitDecisions.map((decision) => (
                              <div
                                key={decision.id}
                                className="flex min-w-0 flex-col gap-2 break-words text-xs sm:flex-row sm:justify-between"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-foreground font-medium dark:text-slate-100">
                                    {formatLprVisitDecisionLabel(decision.decision, (key) =>
                                      t(key),
                                    )}
                                  </div>
                                  <div className={lprSubtleTextClass}>
                                    {decision.approvalNote ?? decision.notes ?? '--'}
                                    {decision.notificationStatus && (
                                      <div
                                        data-raw-notification-status={decision.notificationStatus}
                                      >
                                        {decision.notificationStatus === 'emitted'
                                          ? t('inspector.escalationAccepted')
                                          : decision.decision === 'escalated' &&
                                              retryDecision === 'escalated' &&
                                              decision.idempotencyKey ===
                                                selectedVisit.latestVisitDecision?.idempotencyKey &&
                                              decision.createdBySubject === principalId
                                            ? t('inspector.escalationPending')
                                            : t('inspector.decisionDialog.delivery', {
                                                status: formatNotificationStatus(
                                                  decision.notificationStatus,
                                                  t,
                                                  locale,
                                                ),
                                              })}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <div className={cn('min-w-0 sm:text-end', lprSubtleTextClass)}>
                                  <div>{formatLocalTime(decision.createdAt, locale)}</div>
                                  <div>{decision.approvedByName ?? decision.createdBy ?? '--'}</div>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className={cn('mt-3 text-xs', lprSubtleTextClass)}>
                            {t('inspector.noDecisionHistory')}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <SheetFooter className="mt-4 flex-row justify-start">
                    <Button
                      type="button"
                      variant="outline"
                      className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 hover:text-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200"
                      onClick={() => openLiveView(selectedVisit.cameraId)}
                    >
                      <Eye className={cn('h-4 w-4', isRtl ? 'ml-2' : 'mr-2')} />
                      {t('inspector.viewLive')}
                    </Button>
                  </SheetFooter>
                </div>

                <div className="space-y-3">
                  <div
                    className={cn(
                      'text-xs font-semibold uppercase tracking-[0.18em]',
                      lprSubtleTextClass,
                    )}
                  >
                    {t('inspector.snapshots')}
                  </div>
                  <div className="flex gap-3 overflow-x-auto pb-1">
                    {snapshots.map((snapshot) => (
                      <div
                        key={`${selectedVisit.id}-${snapshot.tag}-${snapshot.ts}-${snapshot.imageUrl}`}
                        className="border-border bg-card min-w-[220px] overflow-hidden rounded-2xl border dark:border-[#1e2d3e] dark:bg-[#111820]"
                      >
                        <div className="bg-muted/60 aspect-video overflow-hidden dark:bg-[#1a2435]">
                          <LprSnapshotImage
                            canView={canEvidence}
                            snapshot={snapshot}
                            plateText={selectedVisit.plateText}
                            onImageFailure={() => {
                              const key = snapshotEvidenceKey(snapshot);
                              setFailedSnapshotEvidence((current) => ({ ...current, [key]: true }));
                            }}
                            fallbackClassName={cn(
                              'bg-muted/60 dark:bg-[#1a2435]',
                              lprSubtleTextClass,
                            )}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3 p-3">
                          <Badge
                            variant="outline"
                            className="border-border bg-muted/60 text-foreground px-2 py-0.5 text-[10px] capitalize dark:border-[#2a3f56] dark:bg-[#151d28] dark:text-slate-200"
                          >
                            {snapshot.tag === 'exit'
                              ? t('ledger.snapshotTags.exit')
                              : t('ledger.snapshotTags.entry')}
                          </Badge>
                          <div className={cn('text-xs', lprSubtleTextClass)}>
                            {formatLocalTime(snapshot.ts, locale)}
                          </div>
                        </div>
                      </div>
                    ))}
                    {!snapshots.length ? (
                      <div className="border-border bg-card text-muted-foreground rounded-2xl border border-dashed p-6 text-sm dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-500">
                        {t('inspector.noSnapshots')}
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="border-border bg-card space-y-3 rounded-2xl border p-4 dark:border-[#1e2d3e] dark:bg-[#111820]">
                  <div
                    className={cn(
                      'flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em]',
                      lprSubtleTextClass,
                    )}
                  >
                    <Camera className="h-4 w-4" />
                    {t('inspector.recordings')}
                  </div>
                  {selectedVisit.recording &&
                  selectedVisit.recording.state === 'available' &&
                  selectedVisit.recording.url &&
                  canRecordings ? (
                    <div className="space-y-3">
                      <div className={cn('text-sm', lprMutedTextClass)}>
                        {t('inspector.recordingDescription')}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {selectedVisit.recording.playable ? (
                          <Button type="button" variant="outline" asChild>
                            <a href={selectedVisit.recording.url} target="_blank" rel="noreferrer">
                              {t('inspector.playRecording')}
                            </a>
                          </Button>
                        ) : null}
                        {selectedVisit.recording.downloadable ? (
                          <Button type="button" variant="outline" asChild>
                            <a href={selectedVisit.recording.url} download>
                              {t('inspector.downloadRecording')}
                            </a>
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className={cn('text-sm', lprSubtleTextClass)}>
                      {!canRecordings
                        ? t('inspector.recordingUnauthorized')
                        : selectedVisit.recording?.state === 'processing'
                          ? t('evidence.processing')
                          : selectedVisit.recording?.state === 'expired'
                            ? t('evidence.expired')
                            : selectedVisit.recording?.state === 'unavailable'
                              ? t('evidence.unavailable')
                              : selectedVisit.recording?.state === 'restricted'
                                ? t('evidence.restricted')
                                : t('inspector.noRecording')}
                    </div>
                  )}
                </div>

                <div className="border-border bg-card space-y-3 rounded-2xl border p-4 dark:border-[#1e2d3e] dark:bg-[#111820]">
                  <div className="flex items-center justify-between gap-3">
                    <div
                      className={cn(
                        'text-xs font-semibold uppercase tracking-[0.18em]',
                        lprSubtleTextClass,
                      )}
                    >
                      {t('inspector.passengerDetails')}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={policyButtonClass}
                      onClick={() => visitOpen(selectedVisit)}
                      disabled={!canAnnotate}
                    >
                      {t('inspector.addEntry')}
                    </Button>
                  </div>
                  {canAnnotate && selectedVisit.visitorLog.length ? (
                    <div className="space-y-3">
                      {selectedVisit.visitorLog.map((log) => (
                        <div key={log.id} className={cn('rounded-xl border p-3', lprInsetClass)}>
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <div className="text-foreground font-medium dark:text-slate-100">
                                {formatPurposeLabel(log.purpose, log.purposeLabel, t)}
                              </div>
                              <div className={cn('text-xs', lprSubtleTextClass)}>
                                {log.destination || t('inspector.noDestinationRecorded')}
                              </div>
                            </div>
                            <div className={cn('text-xs', lprSubtleTextClass)}>
                              {formatLocalTime(log.ts, locale)}
                            </div>
                          </div>
                          <div
                            className={cn(
                              'mt-3 grid gap-2 text-xs sm:grid-cols-2',
                              lprSubtleTextClass,
                            )}
                          >
                            <div>
                              {t('inspector.passengersLabel')} {log.passengerCount ?? '--'}
                            </div>
                            <div>
                              {t('inspector.expectedDurationLabel')} {log.expectedDuration || '--'}
                            </div>
                            <div>
                              {t('inspector.contactLabel')} {log.contactName || '--'}
                            </div>
                            <div>
                              {t('inspector.phoneLabel')} {log.contactPhone || '--'}
                            </div>
                          </div>
                          {log.notes ? (
                            <div className="text-foreground mt-3 text-sm dark:text-slate-200">
                              {log.notes}
                            </div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className={cn('text-sm', lprSubtleTextClass)}>
                      {canAnnotate ? t('inspector.noVisitDetails') : t('evidence.restricted')}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="border-border bg-card text-muted-foreground rounded-2xl border border-dashed p-8 text-sm dark:border-[#1e2d3e] dark:bg-[#111820] dark:text-slate-500">
                {t('inspector.emptySelection')}
              </div>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <Dialog
        open={Boolean(decisionConfirmation && selectedVisit?.id === decisionConfirmation.visitId)}
        onOpenChange={(next) => {
          if (!next && !decisionBusy) setDecisionConfirmation(null);
        }}
      >
        {decisionConfirmation && selectedVisit?.id === decisionConfirmation.visitId && (
          <DialogContent
            ref={decisionDialogRef}
            className="max-w-lg"
            onCloseAutoFocus={(event) => {
              if (!open) return;
              const trigger = decisionReturnFocusRef.current;
              const target = trigger?.isConnected && !trigger.disabled ? trigger : decisionSheetRef.current;
              if (target?.isConnected) {
                event.preventDefault();
                target.focus();
              }
            }}
          >
            <DialogHeader>
              <DialogTitle>{t('inspector.decisionDialog.title')}</DialogTitle>
              <DialogDescription>{t('inspector.decisionDialog.description')}</DialogDescription>
            </DialogHeader>
            <dl className="grid gap-3 rounded-xl border p-3 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className={lprSubtleTextClass}>{t('inspector.decisionDialog.plate')}</dt>
                <dd className="break-all font-mono">{selectedVisit.plateText}</dd>
              </div>
              <div className="min-w-0">
                <dt className={lprSubtleTextClass}>{t('inspector.decisionDialog.visit')}</dt>
                <dd className="break-all">{selectedVisit.id}</dd>
              </div>
              <div className="min-w-0">
                <dt className={lprSubtleTextClass}>{t('inspector.decisionDialog.decision')}</dt>
                <dd>
                  {formatLprVisitDecisionLabel(decisionConfirmation.decision, (key) => t(key))}
                </dd>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <dt className={lprSubtleTextClass}>{t('inspector.decisionDialog.consequence')}</dt>
                <dd>
                  {t(`inspector.decisionDialog.consequences.${decisionConfirmation.decision}`)}
                </dd>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <dt className={lprSubtleTextClass}>{t('inspector.decisionDialog.scope')}</dt>
                <dd>{t('inspector.decisionDialog.scopeDescription')}</dd>
              </div>
            </dl>
            <div className="space-y-2">
              <Label htmlFor="lpr-visit-decision-note">{t('inspector.decisionDialog.note')}</Label>
              <Textarea
                id="lpr-visit-decision-note"
                value={decisionConfirmation.note}
                onChange={(event) =>
                  setDecisionConfirmation((current) =>
                    current ? { ...current, note: event.target.value } : current,
                  )
                }
                placeholder={t('inspector.decisionDialog.notePlaceholder')}
                maxLength={1000}
                readOnly={confirmationRetrying}
                disabled={decisionBusy}
                rows={3}
              />
              {confirmationRetrying && (
                <p className={cn('text-xs', lprSubtleTextClass)}>
                  {t('inspector.decisionDialog.retryNote')}
                </p>
              )}
            </div>
            {confirmationFeedback && (
              <div role="status" className="rounded-lg border p-3 text-sm">
                {confirmationSaving
                  ? t('inspector.decisionDialog.saving')
                  : confirmationChecking
                    ? t('inspector.decisionDialog.checking')
                    : t(`inspector.decisionDialog.${confirmationFeedback.status}`)}
              </div>
            )}
            <DialogFooter>
              {confirmationDone ? (
                <Button type="button" onClick={() => setDecisionConfirmation(null)}>
                  {t('inspector.decisionDialog.done')}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={decisionBusy}
                    onClick={() => setDecisionConfirmation(null)}
                  >
                    {t('inspector.decisionDialog.cancel')}
                  </Button>
                  <Button
                    type="button"
                    disabled={decisionBusy || !canAnnotate || stale || refreshing}
                    onClick={() => {
                      if (decisionConfirmation.visitId !== selectedVisit.id) {
                        setDecisionConfirmation(null);
                        return;
                      }
                      onRecordVisitDecision(
                        decisionConfirmation.decision,
                        decisionConfirmation.note,
                      );
                    }}
                  >
                    {confirmationSaving
                      ? t('inspector.savingDecision')
                      : confirmationChecking
                        ? t('inspector.decisionDialog.checking')
                        : confirmationRetrying
                          ? t('inspector.decisionDialog.retry')
                          : t('inspector.decisionDialog.confirm')}
                  </Button>
                </>
              )}
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

function PolicyDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  draft,
  setDraft,
  onSave,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  onCloseAutoFocus: React.ComponentProps<typeof DialogContent>['onCloseAutoFocus'];
  draft: PolicyDraft;
  setDraft: React.Dispatch<React.SetStateAction<PolicyDraft>>;
  onSave: () => void;
}) {
  const t = useTranslations('lnpr') as TranslationFn;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{t('policyDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="policy-plate">{t('policyDialog.vehicleNumber')}</Label>
            <Input
              id="policy-plate"
              value={draft.plateText}
              onChange={(event) =>
                setDraft((current) => ({ ...current, plateText: event.target.value.toUpperCase() }))
              }
              placeholder="DL10CV8821"
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_220px]">
            <div className="border-border bg-card space-y-3 rounded-lg border p-4 dark:border-[#1e2d3e] dark:bg-[#0d1117]">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <Label htmlFor="policy-enabled">{t('policyDialog.policyEnabled')}</Label>
                  <p className={cn('text-xs', lprSubtleTextClass)}>
                    {t('policyDialog.policyEnabledDescription')}
                  </p>
                </div>
                <Switch
                  id="policy-enabled"
                  checked={draft.enabled}
                  onCheckedChange={(checked) =>
                    setDraft((current) => ({ ...current, enabled: Boolean(checked) }))
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="policy-type">{t('policyDialog.policyType')}</Label>
                <Select
                  value={resolvePolicyDraftMode(draft)}
                  onValueChange={(value) =>
                    setDraft((current) =>
                      buildPolicyDraftForMode(current, value as LnprPolicyRecord['mode']),
                    )
                  }
                >
                  <SelectTrigger id="policy-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="monitor">
                      {t('policyDialog.policyTypes.monitored')}
                    </SelectItem>
                    <SelectItem value="auto_allow">
                      {t('policyDialog.policyTypes.allowed')}
                    </SelectItem>
                    <SelectItem value="restrict">
                      {t('policyDialog.policyTypes.restricted')}
                    </SelectItem>
                    <SelectItem value="log_only">
                      {t('policyDialog.policyTypes.logOnly')}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <p className={cn('text-xs', lprSubtleTextClass)}>
                  {t(`policyDialog.policyTypeDescriptions.${resolvePolicyDraftMode(draft)}`)}
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="policy-severity">{t('policyDialog.severity')}</Label>
              <Select
                value={draft.severity || 'none'}
                onValueChange={(value) =>
                  setDraft((current) => ({
                    ...current,
                    severity: value === 'none' ? '' : (value as PolicyDraft['severity']),
                  }))
                }
              >
                <SelectTrigger id="policy-severity">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{formatSeverityStatus(undefined, t)}</SelectItem>
                  <SelectItem value="low">{formatSeverityStatus('low', t)}</SelectItem>
                  <SelectItem value="medium">{formatSeverityStatus('medium', t)}</SelectItem>
                  <SelectItem value="high">{formatSeverityStatus('high', t)}</SelectItem>
                  <SelectItem value="critical">{formatSeverityStatus('critical', t)}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="policy-notes">{t('policyDialog.notes')}</Label>
            <Textarea
              id="policy-notes"
              value={draft.notes}
              onChange={(event) =>
                setDraft((current) => ({ ...current, notes: event.target.value }))
              }
              placeholder={t('policyDialog.notesPlaceholder')}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('policyDialog.cancel')}
          </Button>
          <Button type="button" onClick={onSave} disabled={!draft.plateText.trim()}>
            {t('policyDialog.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FiltersDialog({
  open,
  onOpenChange,
  selectedCameraId,
  setSelectedCameraId,
  lprCameras,
  range,
  setRange,
  onResetRange,
  onReset,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  selectedCameraId: string;
  setSelectedCameraId: (value: string) => void;
  lprCameras: LnprCameraRecord[];
  range: TimeRangeValue;
  setRange: (value: TimeRangeValue) => void;
  onResetRange: () => void;
  onReset: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('lnpr') as TranslationFn;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('filtersDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="lpr-filters-camera">{t('filtersDialog.cameraFilter')}</Label>
            <Select value={selectedCameraId} onValueChange={setSelectedCameraId}>
              <SelectTrigger id="lpr-filters-camera">
                <SelectValue placeholder={t('filtersDialog.allCameras')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('filtersDialog.allCameras')}</SelectItem>
                {lprCameras.map((camera) => (
                  <SelectItem key={cameraKey(camera)} value={cameraKey(camera)}>
                    {cameraLabel(camera, locale)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <TimeRangePicker
            value={range}
            onChange={setRange}
            onReset={onResetRange}
            showReset
            resetLabel={t('filtersDialog.resetRange')}
            variant="compact"
          />
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="outline" onClick={onReset}>
            {t('filtersDialog.resetFilters')}
          </Button>
          <Button type="button" onClick={() => onOpenChange(false)}>
            {t('filtersDialog.done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function VisitDetailsDialog({
  open,
  onOpenChange,
  draft,
  setDraft,
  purposes,
  onSave,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  draft: VisitLogDraft;
  setDraft: React.Dispatch<React.SetStateAction<VisitLogDraft>>;
  purposes: { id: string; label: string }[];
  onSave: () => void;
}) {
  const t = useTranslations('lnpr') as TranslationFn;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('visitDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="visit-purpose">{t('visitDialog.purpose')}</Label>
              <Select
                value={draft.purpose || purposes[0]?.id || ''}
                onValueChange={(value) => setDraft((current) => ({ ...current, purpose: value }))}
              >
                <SelectTrigger id="visit-purpose">
                  <SelectValue placeholder={t('visitDialog.selectPurpose')} />
                </SelectTrigger>
                <SelectContent>
                  {purposes.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="visit-passengers">{t('visitDialog.passengerCount')}</Label>
              <Input
                id="visit-passengers"
                type="number"
                min={1}
                value={draft.passengerCount}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, passengerCount: event.target.value }))
                }
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="visit-destination">{t('visitDialog.destination')}</Label>
              <Input
                id="visit-destination"
                value={draft.destination}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, destination: event.target.value }))
                }
                placeholder={t('visitDialog.destinationPlaceholder')}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="visit-duration">{t('visitDialog.expectedDuration')}</Label>
              <Input
                id="visit-duration"
                value={draft.expectedDuration}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, expectedDuration: event.target.value }))
                }
                placeholder={t('visitDialog.expectedDurationPlaceholder')}
              />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="visit-contact-name">{t('visitDialog.contactName')}</Label>
              <Input
                id="visit-contact-name"
                value={draft.contactName}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, contactName: event.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="visit-contact-phone">{t('visitDialog.contactPhone')}</Label>
              <Input
                id="visit-contact-phone"
                value={draft.contactPhone}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, contactPhone: event.target.value }))
                }
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="visit-notes">{t('visitDialog.notes')}</Label>
            <Textarea
              id="visit-notes"
              value={draft.notes}
              onChange={(event) =>
                setDraft((current) => ({ ...current, notes: event.target.value }))
              }
              placeholder={t('visitDialog.notesPlaceholder')}
            />
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('visitDialog.cancel')}
          </Button>
          <Button type="button" onClick={onSave}>
            {t('visitDialog.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
