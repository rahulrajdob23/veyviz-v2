'use client';

import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { ForensicsPhotoSearch } from './forensics-photo-search';

/* eslint-disable @next/next/no-img-element */

import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  CircleAlert,
  CircleCheckBig,
  Clock3,
  ExternalLink,
  ListChecks,
  Search,
  SquareCheckBig,
} from 'lucide-react';
import type {
  ForensicsProcessorContractStatus,
  ForensicsSearchRequest,
  ForensicsSearchStatus,
  RecordingSegment,
  WatchlistMatch,
  WatchlistPerson,
  WatchlistRiskLevel,
  WatchlistSummary,
} from '@veyviz/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useRecordings, useInventoryCameras } from '@/hooks/use-mock-data';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { PersonFacePhoto } from '@/components/watchlist/person-face-photo';
import { AlertSnapshotImage } from '@/components/alerts/alert-snapshot-image';
import { SourceContextSelectors } from './source-context-selectors';
import { fetchWsTicket } from '@/lib/ws-ticket';
import { resolveWebSocketUrl } from '@/lib/ws-url';
import { Link } from '@/i18n/navigation';

type ForensicsWorkspaceProps = {
  people: WatchlistPerson[];
  matches: WatchlistMatch[];
  summary: WatchlistSummary | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
  canExecuteSearch: boolean;
  canManageWatchlist: boolean;
  searchFeatureEnabled: boolean;
};

type ForensicsRealtimeMessage = {
  kind?: string;
  search?: { id?: unknown };
};

type ForensicsSearchPersonContext = {
  personId: string;
  personName: string;
  faceUrl?: string;
  faceLabel?: string;
  riskLevel?: WatchlistRiskLevel;
  similarityThreshold?: number;
};

type ForensicsSearchResultContext = NonNullable<ForensicsSearchStatus['items']>[number] & {
  recordingUrl?: string;
  zoneName?: string;
  siteName?: string;
};

type ForensicsSearchTaskContext = NonNullable<ForensicsSearchStatus['tasks']>[number];

function navigateWithResolvedHref(event: MouseEvent<HTMLAnchorElement>) {
  event.preventDefault();
  window.location.assign(event.currentTarget.href);
}

type ForensicsSearchStatusContext = ForensicsSearchStatus & {
  createdAt?: string;
  updatedAt?: string;
  requestId?: string;
  requestedBy?: {
    sub?: string;
    email?: string;
    principalType?: string;
    sid?: string;
    jti?: string;
  };
  people?: ForensicsSearchPersonContext[];
  tasks?: ForensicsSearchTaskContext[];
  results?: ForensicsSearchResultContext[];
};

type ForensicsMobileStep = 'people' | 'source' | 'config' | 'results' | 'inspector';

const TERMINAL_SEARCH_STATES = new Set<ForensicsSearchStatus['status']>(['done', 'error']);
const FORENSICS_POLL_FALLBACK_MS = 10_000;
const FORENSICS_WS_RETRY_MS = 5_000;
const APPROVED_SOURCE_HOSTS = (process.env.NEXT_PUBLIC_FORENSICS_ALLOWED_SOURCE_HOSTS ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const FORENSICS_WS_URL = resolveWebSocketUrl(
  process.env.NEXT_PUBLIC_FORENSICS_WS ?? process.env.NEXT_PUBLIC_ALERTS_WS ?? '/ws/alerts',
  '/ws/alerts',
);
const FORENSICS_PANEL_CLASS =
  'overflow-hidden rounded-lg border border-border bg-card text-card-foreground shadow-sm';
const FORENSICS_PANEL_HEADER_CLASS = 'border-b border-border bg-muted/25 px-4 py-3';

class ForensicsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly payload: unknown,
    readonly processor?: ForensicsProcessorContractStatus,
  ) {
    super(message);
    this.name = 'ForensicsApiError';
  }
}

function readProcessorContract(payload: unknown): ForensicsProcessorContractStatus | undefined {
  if (!payload || typeof payload !== 'object' || !('processor' in payload)) {
    return undefined;
  }
  const processor = (payload as { processor?: unknown }).processor;
  if (!processor || typeof processor !== 'object') {
    return undefined;
  }
  const candidate = processor as Partial<ForensicsProcessorContractStatus>;
  if (typeof candidate.enabled !== 'boolean' || typeof candidate.configured !== 'boolean') {
    return undefined;
  }
  if (
    candidate.status !== 'enabled' &&
    candidate.status !== 'processor_disabled' &&
    candidate.status !== 'processor_not_configured'
  ) {
    return undefined;
  }
  return candidate as ForensicsProcessorContractStatus;
}

function isProcessorDisabledIssue(processor?: ForensicsProcessorContractStatus | null) {
  return (
    processor?.status === 'processor_disabled' ||
    processor?.status === 'processor_not_configured' ||
    processor?.callbackStatus === 'not_configured'
  );
}

function requestJson<T>(input: string, t: ReturnType<typeof useTranslations>, init?: RequestInit): Promise<T> {
  return fetch(input, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: 'no-store',
  }).then(async (response) => {
    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const message =
        payload &&
        typeof payload === 'object' &&
        'message' in payload &&
        typeof payload.message === 'string'
          ? payload.message
          : t('errors.requestFailed', { status: response.status });
      throw new ForensicsApiError(
        message,
        response.status,
        payload,
        readProcessorContract(payload),
      );
    }
    return payload as T;
  });
}

function unwrapData<T>(payload: T | { data?: T } | null | undefined): T | null {
  if (!payload) {
    return null;
  }
  if (typeof payload === 'object' && 'data' in payload) {
    return (payload as { data?: T }).data ?? null;
  }
  return payload as T;
}

function formatTimestamp(value: string | undefined, fallback: string, locale?: string) {
  if (!value) {
    return fallback;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString(locale);
}

function formatConfidence(value: number | undefined, fallback: string) {
  if (typeof value !== 'number') {
    return fallback;
  }
  return `${(value * 100).toFixed(1)}%`;
}

function formatFaceCount(person: WatchlistPerson) {
  return Math.max(person.photoCount, person.attachments?.length ?? 0);
}

function PersonFace({ person, className }: { person: WatchlistPerson; className?: string }) {
  return (
    <PersonFacePhoto person={person} className={`${className ?? 'h-9 w-9 rounded-lg'} text-xs`} />
  );
}

function formatSimilarityThreshold(value: number | undefined, t: ReturnType<typeof useTranslations>) {
  if (typeof value !== 'number') {
    return t('fields.thresholdUnavailable');
  }
  return t('fields.threshold', { value: (value * 100).toFixed(0) });
}

function formatShortId(value: string | undefined, fallback: string) {
  if (!value) {
    return fallback;
  }
  if (value.length <= 12) {
    return value;
  }
  return `${value.slice(0, 8)}...${value.slice(-4)}`;
}

function getSearchStatusContext(searchStatus: ForensicsSearchStatus | null) {
  return (searchStatus ?? null) as ForensicsSearchStatusContext | null;
}

function getSearchResults(
  searchStatus: ForensicsSearchStatus | null,
): ForensicsSearchResultContext[] {
  const context = getSearchStatusContext(searchStatus);
  return (context?.results ?? context?.items ?? []) as ForensicsSearchResultContext[];
}

function getSearchTasks(searchStatus: ForensicsSearchStatus | null) {
  return getSearchStatusContext(searchStatus)?.tasks ?? [];
}

function getSearchPeople(searchStatus: ForensicsSearchStatus | null) {
  return getSearchStatusContext(searchStatus)?.people ?? [];
}

function getSearchRequestedBy(searchStatus: ForensicsSearchStatus | null) {
  return getSearchStatusContext(searchStatus)?.requestedBy ?? null;
}

function getSearchTimeline(searchStatus: ForensicsSearchStatus | null) {
  const context = getSearchStatusContext(searchStatus);
  return {
    requestId: context?.requestId,
    createdAt: context?.createdAt ?? context?.submittedAt,
    updatedAt: context?.updatedAt ?? context?.completedAt,
    completedAt: context?.completedAt,
    requestedBy: context?.requestedBy ?? null,
  };
}

function countTaskStatuses(searchStatus: ForensicsSearchStatus | null) {
  const tasks = getSearchTasks(searchStatus);
  if (tasks.length > 0) {
    return tasks.reduce(
      (counts, task) => {
        counts.total += 1;
        counts[task.status] += 1;
        return counts;
      },
      { total: 0, queued: 0, running: 0, done: 0, error: 0 },
    );
  }

  const results = getSearchResults(searchStatus);
  const errors = searchStatus?.errors ?? [];
  const status = searchStatus?.status;
  const queued = status === 'queued' ? 1 : 0;
  const running = status === 'running' ? 1 : 0;
  const done = status === 'done' ? Math.max(results.length, 1) : 0;
  const error = status === 'error' ? Math.max(errors.length, 1) : errors.length;
  const total = Math.max(queued + running + done + error, results.length + errors.length);

  return {
    total,
    queued,
    running,
    done,
    error,
  };
}

function getSearchOutcomeKey(searchStatus: ForensicsSearchStatus | null) {
  const counts = countTaskStatuses(searchStatus);

  if (counts.queued > 0 || counts.running > 0) {
    return 'status.searching';
  }
  if (counts.error > 0) {
    return 'status.needsAttention';
  }
  if (counts.done > 0) {
    return 'status.complete';
  }
  return getUserSearchStatusKey(searchStatus?.status);
}

function getSearchOutcomeVariant(searchStatus: ForensicsSearchStatus | null) {
  const counts = countTaskStatuses(searchStatus);
  if (counts.error > 0 && counts.done === 0) {
    return 'destructive' as const;
  }
  if (counts.queued > 0 || counts.running > 0) {
    return 'secondary' as const;
  }
  if (counts.done > 0 && counts.error > 0) {
    return 'outline' as const;
  }
  if (counts.done > 0) {
    return 'secondary' as const;
  }
  return searchStatus ? ('secondary' as const) : ('outline' as const);
}

function getUserSearchStatusKey(status: ForensicsSearchStatus['status'] | undefined) {
  switch (status) {
    case 'queued':
    case 'running':
      return 'status.searching';
    case 'done':
      return 'status.complete';
    case 'error':
      return 'status.needsAttention';
    default:
      return 'status.ready';
  }
}

function getSearchTaskForResult(
  searchStatus: ForensicsSearchStatus | null,
  result: ForensicsSearchResultContext | null,
) {
  if (!result) {
    return null;
  }

  const tasks = getSearchTasks(searchStatus);
  return (
    tasks.find((task) => task.taskId === result.taskId || (!!result.personId && task.personId === result.personId)) ?? null
  );
}

function getSearchSourceDetails(source: ForensicsSearchStatus['source'], t: ReturnType<typeof useTranslations>) {
  if (source.type === 'recording') {
    const recordingSource = source as typeof source & {
      label?: string;
      url?: string;
    };
    return [
      t('fields.recording', { value: recordingSource.label || t('defaults.notAvailable') }),
      recordingSource.label ? t('fields.label', { value: recordingSource.label }) : null,
      recordingSource.url ? recordingSource.url : null,
    ].filter(Boolean);
  }

  return [
    source.label ? t('fields.label', { value: source.label }) : null,
    source.url,
  ].filter(Boolean);
}

function getRiskVariant(level: WatchlistRiskLevel) {
  switch (level) {
    case 'high':
      return 'destructive' as const;
    case 'low':
      return 'muted' as const;
    default:
      return 'secondary' as const;
  }
}

function buildSearchSource(input: {
  sourceMode: 'recording' | 'approvedUrl';
  recordingId: string;
  approvedUrl: string;
  approvedUrlLabel: string;
  cameraId: string;
  zoneId: string;
  siteId: string;
}): ForensicsSearchRequest['source'] | null {
  const cameraId = input.cameraId.trim() || undefined;
  const zoneId = input.zoneId.trim() || undefined;
  const siteId = input.siteId.trim() || undefined;

  if (input.sourceMode === 'recording') {
    const recordingId = input.recordingId.trim();
    if (!recordingId) {
      return null;
    }
    return {
      type: 'recording',
      recordingId,
      cameraId,
      zoneId,
      siteId,
    };
  }

  const url = input.approvedUrl.trim();
  if (!url) {
    return null;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      return null;
    }
  } catch {
    return null;
  }

  return {
    type: 'approvedUrl',
    url,
    label: input.approvedUrlLabel.trim() || undefined,
    cameraId,
    zoneId,
    siteId,
  };
}

function isValidApprovedHttpsUrl(value: string) {
  const url = value.trim();
  if (!url) {
    return false;
  }
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function describeSource(source: ForensicsSearchStatus['source'], t: ReturnType<typeof useTranslations>) {
  if (source.type === 'recording') {
    const recordingSource = source as typeof source & {
      label?: string;
    };
    const label = recordingSource.label?.trim();
    if (label) {
      return label;
    }
    return t('fields.recording', { value: t('defaults.notAvailable') });
  }
  const label = source.label?.trim();
  try {
    const parsed = new URL(source.url);
    return label ? `${label} | ${parsed.host}` : parsed.href;
  } catch {
    return label ? `${label} | ${t('setup.approvedUrlFallback')}` : source.url;
  }
}

function sourceContext(source: ForensicsSearchStatus['source'], t: ReturnType<typeof useTranslations>) {
  const bits = getSearchSourceDetails(source, t);
  return bits.length ? bits.join(' | ') : t('setup.noSourceContext');
}

function describeRecording(recording: RecordingSegment, t: ReturnType<typeof useTranslations>, locale: string) {
  const camera = [displayResourceName(recording.cameraName, 'camera', locale), recording.floorName, recording.zoneName].filter(Boolean).join(' · ');
  return `${camera} | ${formatTimestamp(recording.start, t('defaults.never'), locale)} – ${formatTimestamp(recording.end, t('defaults.never'), locale)}`;
}

function describeRecordingContext(recording: RecordingSegment, t: ReturnType<typeof useTranslations>, locale: string) {
  const zone = displayResourceName(recording.zoneName, 'zone', locale);
  const floor = displayResourceName(recording.floorName, 'floor', locale);
  const bits = [
    zone ? t('fields.zoneContext', { value: zone }) : null,
    floor ? t('fields.floorContext', { value: floor }) : null,
    recording.hasMedia === false ? t('setup.metadataOnly') : t('setup.mediaAvailable'),
  ].filter(Boolean);
  return bits.join(' | ');
}

function ResultPreview({
  item,
  active,
  onSelect,
}: {
  item: ForensicsSearchResultContext;
  active: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations('forensics.workspace');
  const locale = useLocale();

  return (
    <button
      type="button"
      onClick={onSelect}
      data-testid={`forensics-result-preview-${item.id}`}
      className={`w-full rounded-2xl border p-4 text-left transition ${
        active
          ? 'border-sky-500/60 bg-sky-500/10 shadow-sm dark:border-sky-400/50 dark:bg-sky-500/15'
          : 'border-border/80 bg-background hover:border-sky-300/50 hover:bg-sky-50/40 dark:hover:border-sky-400/40 dark:hover:bg-sky-500/10'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="font-medium">{item.personName ?? 'Photo subject'}</p>
          <p className="text-muted-foreground text-xs">
            {displayResourceName(item.cameraName, 'camera', locale)} |{' '}
            {formatTimestamp(item.capturedAt, t('defaults.never'))}
          </p>
          <p className="text-muted-foreground text-xs">
            {t('fields.zone')} {displayResourceName(item.zoneName, 'zone', locale)} | {t('fields.site')}{' '}
            {displayResourceName(item.siteName, 'site', locale)}
          </p>
        </div>
        <Badge variant="outline">{formatConfidence(item.confidence, t('defaults.unscored'))}</Badge>
      </div>
      {item.description ? (
        <p className="text-muted-foreground mt-2 line-clamp-2 text-sm">{item.description}</p>
      ) : null}
    </button>
  );
}

function StatTile({
  label,
  value,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  tone?: 'default' | 'sky' | 'emerald' | 'amber';
}) {
  const toneClasses: Record<typeof tone, string> = {
    default: 'text-foreground',
    sky: 'text-sky-600 dark:text-sky-300',
    emerald: 'text-emerald-600 dark:text-emerald-300',
    amber: 'text-amber-600 dark:text-amber-300',
  };

  return (
    <div className="border-b p-3 text-center last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
      <div className={`text-xl font-semibold leading-none ${toneClasses[tone]}`}>{value}</div>
      <div className="text-muted-foreground mt-1 text-[11px] font-medium">{label}</div>
    </div>
  );
}

function SearchSetupCard({
  canExecuteSearch,
  searchFeatureEnabled,
  sourceMode,
  setSourceMode,
  recordings,
  recordingsLoading,
  recordingsError,
  selectedRecording,
  recordingId,
  setRecordingId,
  approvedUrl,
  setApprovedUrl,
  approvedUrlLabel,
  setApprovedUrlLabel,
  cameraId,
  setCameraId,
  zoneId,
  setZoneId,
  siteId,
  timeFrom,
  timeTo,
  selectedSearchPeople,
  onRunSearch,
  searching,
  searchError,
  processorIssue,
  searchStatus,
}: {
  canExecuteSearch: boolean;
  searchFeatureEnabled: boolean;
  sourceMode: 'recording' | 'approvedUrl';
  setSourceMode: (value: 'recording' | 'approvedUrl') => void;
  recordings: RecordingSegment[];
  recordingsLoading: boolean;
  recordingsError: string | null;
  selectedRecording: RecordingSegment | null;
  recordingId: string;
  setRecordingId: (value: string) => void;
  approvedUrl: string;
  setApprovedUrl: (value: string) => void;
  approvedUrlLabel: string;
  setApprovedUrlLabel: (value: string) => void;
  cameraId: string;
  setCameraId: (value: string) => void;
  zoneId: string;
  setZoneId: (value: string) => void;
  siteId: string;
  timeFrom: string;
  timeTo: string;
  selectedSearchPeople: WatchlistPerson[];
  onRunSearch: () => void;
  searching: boolean;
  searchError: string | null;
  processorIssue: ForensicsProcessorContractStatus | null;
  searchStatus: ForensicsSearchStatus | null;
}) {
  const t = useTranslations('forensics.workspace');
  const locale = useLocale();
  const sourceReady =
    sourceMode === 'recording'
      ? recordingId.trim().length > 0
      : isValidApprovedHttpsUrl(approvedUrl) && cameraId.trim().length > 0;
  const runDisabled = searching || !sourceReady || selectedSearchPeople.length === 0;
  const processorDisabled = isProcessorDisabledIssue(processorIssue);

  return (
    <Card className={FORENSICS_PANEL_CLASS} data-testid="forensics-search-setup">
      <CardHeader className={FORENSICS_PANEL_HEADER_CLASS}>
        <CardDescription>{t('setup.step')}</CardDescription>
        <CardTitle className="text-base">{t('setup.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        {!searchFeatureEnabled ? (
          <div className="rounded-lg border border-amber-200/80 bg-amber-50/80 p-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            {t('setup.searchDisabled')}
          </div>
        ) : !canExecuteSearch ? (
          <div className="rounded-lg border border-amber-200/80 bg-amber-50/80 p-3 text-sm text-amber-950 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            {t('setup.searchRestricted')}
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2" data-testid="forensics-source-cards">
              <button
                type="button"
                onClick={() => setSourceMode('recording')}
                data-testid="forensics-source-recording"
                data-state={sourceMode === 'recording' ? 'active' : 'inactive'}
                aria-pressed={sourceMode === 'recording'}
                className={`focus-visible:ring-ring rounded-lg border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 ${
                  sourceMode === 'recording'
                    ? 'border-sky-500/70 bg-sky-500/10'
                    : 'border-border bg-background hover:bg-muted/30 hover:border-sky-300/60'
                }`}
              >
                <p className="font-medium">{t('setup.recording.title')}</p>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t('setup.recording.description')}
                </p>
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('approvedUrl')}
                data-testid="forensics-source-approvedUrl"
                data-state={sourceMode === 'approvedUrl' ? 'active' : 'inactive'}
                aria-pressed={sourceMode === 'approvedUrl'}
                className={`focus-visible:ring-ring rounded-lg border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 ${
                  sourceMode === 'approvedUrl'
                    ? 'border-sky-500/70 bg-sky-500/10'
                    : 'border-border bg-background hover:bg-muted/30 hover:border-sky-300/60'
                }`}
              >
                <p className="font-medium">{t('setup.approvedUrl.title')}</p>
                <p className="text-muted-foreground mt-1 text-sm">
                  {t('setup.approvedUrl.description')}
                </p>
              </button>
            </div>

            {sourceMode === 'recording' ? (
              <div className="space-y-2">
                <Label htmlFor="forensics-recording-id">{t('setup.recording.library')}</Label>
                <Select value={recordingId} onValueChange={setRecordingId}>
                  <SelectTrigger id="forensics-recording-id">
                    <SelectValue
                      placeholder={
                        recordingsLoading
                          ? t('setup.recording.loading')
                          : recordings.length
                            ? t('setup.recording.select')
                            : t('setup.recording.empty')
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {recordings.map((recording) => (
                      <SelectItem key={recording.id} value={recording.id}>
                        {describeRecording(recording, t, locale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {recordingsError ? (
                  <p className="text-destructive text-sm">{recordingsError}</p>
                ) : null}
                {selectedRecording ? (
                  <div className="border-border bg-muted/25 rounded-lg border p-3 text-sm">
                    <p className="font-medium">{t('setup.recording.selected')}</p>
                    <p className="text-muted-foreground mt-1">
                      {describeRecording(selectedRecording, t, locale)}
                    </p>
                    <p className="text-muted-foreground mt-1">
                      {describeRecordingContext(selectedRecording, t, locale)}
                    </p>
                    <div className="text-muted-foreground mt-2">
                      <p>
                        {t('fields.start', { value: formatTimestamp(selectedRecording.start, t('defaults.never')) })}
                      </p>
                      <p>{t('fields.end', { value: formatTimestamp(selectedRecording.end, t('defaults.never')) })}</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">
                    {t('setup.recording.ingestFirst')}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="forensics-approved-url">{t('setup.approvedUrl.url')}</Label>
                  <Input
                    id="forensics-approved-url"
                    value={approvedUrl}
                    onChange={(event) => setApprovedUrl(event.target.value)}
                    placeholder="https://..."
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="forensics-approved-url-label">
                    {t('setup.approvedUrl.label')}
                  </Label>
                  <Input
                    id="forensics-approved-url-label"
                    value={approvedUrlLabel}
                    onChange={(event) => setApprovedUrlLabel(event.target.value)}
                    placeholder={t('defaults.optionalLabel')}
                  />
                </div>
                <div className="rounded-lg border border-sky-200/80 bg-sky-50/60 p-3 text-sm md:col-span-2 dark:border-sky-500/30 dark:bg-sky-500/10">
                  <p className="font-medium">{t('setup.approvedUrl.policy')}</p>
                  <p className="text-muted-foreground mt-1">
                    {t('setup.approvedUrl.policyDescription')}
                  </p>
                  <p className="text-muted-foreground mt-1">
                    {t('setup.approvedUrl.allowedHosts')}{' '}
                    {APPROVED_SOURCE_HOSTS.length
                      ? APPROVED_SOURCE_HOSTS.join(', ')
                      : t('setup.approvedUrl.noHosts')}
                  </p>
                </div>
              </div>
            )}

            <SourceContextSelectors cameraId={cameraId} setCameraId={setCameraId}
              zoneId={zoneId} setZoneId={setZoneId} siteId={siteId} />

            {(timeFrom || timeTo) && sourceMode === 'recording' ? (
              <div
                className="border-border bg-muted/25 rounded-lg border p-3 text-sm"
                data-testid="forensics-recording-context"
              >
                <p className="font-medium">{t('setup.recording.context')}</p>
                {timeFrom ? <p>{t('fields.from')} {formatTimestamp(timeFrom, t('defaults.never'))}</p> : null}
                {timeTo ? <p>{t('fields.to')} {formatTimestamp(timeTo, t('defaults.never'))}</p> : null}
              </div>
            ) : null}

            <div
              className="flex flex-wrap items-center gap-3 border-t pt-3"
              data-testid="forensics-search-actions"
            >
              <Button
                type="button"
                onClick={() => void onRunSearch()}
                disabled={runDisabled}
                data-testid="forensics-run-backward-search"
                className="min-w-[190px]"
              >
                {searching ? t('setup.searching') : t('setup.runSearch')}
              </Button>
              <Badge variant="outline">
                {t('setup.peopleCount', { count: selectedSearchPeople.length })}
              </Badge>
              <Badge
                variant={searchStatus ? 'secondary' : 'outline'}
                data-testid="forensics-search-status-badge"
              >
                {processorDisabled
                  ? t('status.processorDisabled')
                  : t(getUserSearchStatusKey(searchStatus?.status))}
              </Badge>
              {searchError ? (
                <div className="text-destructive text-sm">
                  <p>{searchError}</p>
                  {processorDisabled ? <p>{t('errors.noExternalProcessorJob')}</p> : null}
                </div>
              ) : null}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function SearchResultsCard({
  searchStatus,
  searching,
  onSelectResult,
  selectedResultId,
}: {
  searchStatus: ForensicsSearchStatus | null;
  searching: boolean;
  onSelectResult: (resultId: string) => void;
  selectedResultId: string | null;
}) {
  const t = useTranslations('forensics.workspace');
  const taskCounts = countTaskStatuses(searchStatus);
  const searchResults = getSearchResults(searchStatus);
  const searchTasks = getSearchTasks(searchStatus);
  const searchPeople = getSearchPeople(searchStatus);
  const timeline = getSearchTimeline(searchStatus);
  const requestedBy = getSearchRequestedBy(searchStatus);
  const outcomeKey = getSearchOutcomeKey(searchStatus);
  const outcomeLabel = t(outcomeKey);
  const outcomeVariant = getSearchOutcomeVariant(searchStatus);
  const progressSummary = [
    t('results.waitingCount', { count: taskCounts.queued }),
    t('results.searchingCount', { count: taskCounts.running }),
    t('results.completeCount', { count: taskCounts.done }),
    t('results.needsAttentionCount', { count: taskCounts.error }),
  ];

  return (
    <Card className={FORENSICS_PANEL_CLASS} data-testid="forensics-search-results">
      <CardHeader className={FORENSICS_PANEL_HEADER_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardDescription>{t('results.step')}</CardDescription>
            <CardTitle className="text-base">{t('results.title')}</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={outcomeVariant}>{outcomeLabel}</Badge>
          </div>
        </div>
        {searchStatus ? (
          <CardDescription>{t('results.searchId', { id: searchStatus.id })}</CardDescription>
        ) : (
          <CardDescription>{t('results.waitingDescription')}</CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-4 pt-6">
        {searchStatus ? (
          <>
            <div
              className="border-border/80 bg-muted/20 rounded-2xl border p-4"
              data-testid="forensics-search-summary"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {outcomeKey === 'status.needsAttention' ? (
                      <CircleAlert className="text-destructive h-4 w-4" />
                    ) : outcomeKey === 'status.complete' ? (
                      <CircleCheckBig className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <Clock3 className="h-4 w-4 text-sky-600" />
                    )}
                    {outcomeLabel}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {t('results.progressSummary', {
                      count: searchResults.length,
                    })}
                  </p>
                  {outcomeKey === 'status.needsAttention' ? (
                    <p className="text-destructive text-xs">{t('results.searchNeedsAttention')}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">
                    {t('results.searchId', { id: formatShortId(searchStatus.id, t('defaults.shortIdUnavailable')) })}
                  </Badge>
                  <Badge variant="outline">
                    {t('results.taskCount', { count: taskCounts.total })}
                  </Badge>
                </div>
              </div>

              <div
                className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
                data-testid="forensics-task-counts"
              >
                <div className="border-border/80 bg-background/80 rounded-2xl border p-3 text-sm">
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">
                    {t('status.waiting')}
                  </p>
                  <p className="mt-1 text-lg font-semibold">{taskCounts.queued}</p>
                </div>
                <div className="border-border/80 bg-background/80 rounded-2xl border p-3 text-sm">
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">
                    {t('status.searching')}
                  </p>
                  <p className="mt-1 text-lg font-semibold">{taskCounts.running}</p>
                </div>
                <div className="border-border/80 bg-background/80 rounded-2xl border p-3 text-sm">
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">
                    {t('status.complete')}
                  </p>
                  <p className="mt-1 text-lg font-semibold">{taskCounts.done}</p>
                </div>
                <div className="border-border/80 bg-background/80 rounded-2xl border p-3 text-sm">
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">
                    {t('status.needsAttention')}
                  </p>
                  <p className="mt-1 text-lg font-semibold">{taskCounts.error}</p>
                </div>
              </div>

              <div
                className="mt-4 grid gap-3 lg:grid-cols-2"
                data-testid="forensics-search-context"
              >
                <div className="border-border/80 bg-background/80 rounded-2xl border p-3 text-sm">
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">
                    {t('fields.source')}
                  </p>
                  <p className="mt-1 font-medium">{describeSource(searchStatus.source, t)}</p>
                  <p className="text-muted-foreground mt-1">{sourceContext(searchStatus.source, t)}</p>
                </div>
                <div className="border-border/80 bg-background/80 rounded-2xl border p-3 text-sm">
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">
                    {t('fields.audit')}
                  </p>
                  <div className="mt-1 space-y-1">
                    <p>{t('fields.submitted', { value: formatTimestamp(timeline.createdAt, t('defaults.never')) })}</p>
                    <p>{t('fields.updated', { value: formatTimestamp(timeline.updatedAt, t('defaults.never')) })}</p>
                    <p>{t('fields.completed', { value: formatTimestamp(timeline.completedAt, t('defaults.never')) })}</p>
                    <p>
                      {t('fields.requestId', {
                        value: timeline.requestId ?? t('defaults.notProvided'),
                      })}
                    </p>
                    <p>
                      {t('fields.requestedBy')}{' '}
                      {requestedBy?.email ??
                        requestedBy?.sub ??
                        requestedBy?.principalType ??
                        t('defaults.unknown')}
                    </p>
                  </div>
                </div>
              </div>

              {searchPeople.length > 0 ? (
                <div
                  className="border-border/80 bg-background/80 mt-4 rounded-2xl border p-3 text-sm"
                  data-testid="forensics-search-roster"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="font-medium">{t('results.roster')}</p>
                    <Badge variant="outline">
                      {t('setup.peopleCount', { count: searchPeople.length })}
                    </Badge>
                  </div>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    {searchPeople.map((person) => (
                      <div key={person.personId} className="border-border/70 rounded-xl border p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-medium">{person.personName}</p>
                          {person.riskLevel ? (
                            <Badge variant={getRiskVariant(person.riskLevel)}>
                              {person.riskLevel}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-muted-foreground mt-1 text-xs">
                          {person.faceLabel ? `${person.faceLabel} | ` : ''}
                          {formatSimilarityThreshold(person.similarityThreshold, t)}
                        </p>
                        {person.faceUrl ? (
                          <a
                            href={person.faceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs text-sky-600 hover:underline"
                          >
                            {t('results.openFaceEvidence')}
                          </a>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                {progressSummary.map((item) => (
                  <Badge key={item} variant="outline">
                    {item}
                  </Badge>
                ))}
              </div>

              {searchTasks.length > 0 ? (
                <div className="space-y-2" data-testid="forensics-task-progress">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <ListChecks className="h-4 w-4 text-sky-600" />
                    {t('results.taskProgress')}
                  </div>
                  <div className="space-y-2">
                    {searchTasks.map((task) => (
                      <div
                        key={task.taskId}
                        data-testid={`forensics-task-${task.taskId}`}
                        className="border-border/80 bg-muted/20 rounded-2xl border p-4 text-sm"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-1">
                            <p className="font-medium">{task.personName ?? 'Photo subject'}</p>
                            <p className="text-muted-foreground text-xs">
                              {t('fields.task', { value: formatShortId(task.taskId, t('defaults.shortIdUnavailable')) })}
                            </p>
                            <p className="text-muted-foreground text-xs">
                              {t('fields.submitted', { value: formatTimestamp(task.submittedAt, t('defaults.never')) })}
                            </p>
                          </div>
                          <Badge
                            variant={
                              task.status === 'error'
                                ? 'destructive'
                                : task.status === 'done'
                                  ? 'secondary'
                                  : 'outline'
                            }
                          >
                            {t(getUserSearchStatusKey(task.status))}
                          </Badge>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Badge variant="outline">
                            {t('results.resultCount', { count: task.results?.length ?? 0 })}
                          </Badge>
                          <Badge variant="outline">
                            {t('fields.updated', { value: formatTimestamp(task.updatedAt, t('defaults.never')) })}
                          </Badge>
                          {task.completedAt ? (
                            <Badge variant="outline">
                              {t('fields.completed', { value: formatTimestamp(task.completedAt, t('defaults.never')) })}
                            </Badge>
                          ) : null}
                          {task.processorJobId ? (
                            <Badge variant="outline">
                              {t('fields.job', { value: formatShortId(task.processorJobId, t('defaults.shortIdUnavailable')) })}
                            </Badge>
                          ) : null}
                        </div>
                        {task.error ? (
                          <p className="text-destructive mt-3 text-xs">
                            {t('results.taskNeedsAttention')}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {searchResults.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {TERMINAL_SEARCH_STATES.has(searchStatus.status)
                    ? t('results.noMatches')
                    : t('results.stillRunning')}
                </p>
              ) : (
                <div className="space-y-3" data-testid="forensics-result-list">
                  {searchResults.map((item) => (
                    <ResultPreview
                      key={item.id}
                      item={item}
                      active={selectedResultId === item.id}
                      onSelect={() => onSelectResult(item.id)}
                    />
                  ))}
                  {searching ? (
                    <div className="text-muted-foreground flex items-center gap-2 text-sm">
                      <Search className="h-4 w-4 animate-pulse" />
                      {t('results.waitingForResults')}
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="border-border/80 bg-muted/20 text-muted-foreground rounded-2xl border border-dashed p-6 text-sm">
            {t('results.empty')}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function EvidenceInspectorCard({
  searchStatus,
  selectedResult,
}: {
  searchStatus: ForensicsSearchStatus | null;
  selectedResult: ForensicsSearchResultContext | null;
}) {
  const t = useTranslations('forensics.workspace');
  const locale = useLocale();
  const searchResults = getSearchResults(searchStatus);
  const searchPeople = getSearchPeople(searchStatus);
  const timeline = getSearchTimeline(searchStatus);
  const outcomeLabel = t(getSearchOutcomeKey(searchStatus));
  const outcomeVariant = getSearchOutcomeVariant(searchStatus);
  const selectedTask = getSearchTaskForResult(searchStatus, selectedResult);

  return (
    <Card className={FORENSICS_PANEL_CLASS} data-testid="forensics-evidence-inspector">
      <CardHeader className={FORENSICS_PANEL_HEADER_CLASS}>
        <CardDescription>{t('inspector.step')}</CardDescription>
        <CardTitle className="text-base">{t('inspector.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 pt-6">
        {searchStatus ? (
          <div
            className="border-border/80 bg-muted/20 space-y-3 rounded-2xl border p-4 text-sm"
            data-testid="forensics-search-audit"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant={outcomeVariant}>{outcomeLabel}</Badge>
              <span className="text-muted-foreground text-xs">
                {formatTimestamp(timeline.completedAt || timeline.createdAt, t('defaults.never'))}
              </span>
            </div>
            <p className="font-medium">{describeSource(searchStatus.source, t)}</p>
            <p className="text-muted-foreground">{sourceContext(searchStatus.source, t)}</p>
            <div className="text-muted-foreground grid gap-2 text-xs md:grid-cols-2">
              <p>{t('results.searchId', { id: formatShortId(searchStatus.id, t('defaults.shortIdUnavailable')) })}</p>
              <p>{t('results.resultCount', { count: searchResults.length })}</p>
              <p>
                {t('fields.requestId', { value: timeline.requestId ?? t('defaults.notProvided') })}
              </p>
              <p>
                {t('fields.requestedBy')}{' '}
                {timeline.requestedBy?.email ??
                  timeline.requestedBy?.sub ??
                  timeline.requestedBy?.principalType ??
                  t('defaults.unknown')}
              </p>
            </div>
          </div>
        ) : null}

        {selectedResult ? (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg font-semibold">{selectedResult.personName ?? 'Photo subject'}</p>
                <Badge variant="outline">{formatConfidence(selectedResult.confidence, t('defaults.unscored'))}</Badge>
              </div>
              <p className="text-muted-foreground text-sm">
                {displayResourceName(selectedResult.cameraName, 'camera', locale)}{' '}
                | {formatTimestamp(selectedResult.capturedAt, t('defaults.never'))}
              </p>
              <p className="text-muted-foreground text-sm">
                {t('fields.zone')} {displayResourceName(selectedResult.zoneName, 'zone', locale)} |{' '}
                {t('fields.site')} {displayResourceName(selectedResult.siteName, 'site', locale)}
              </p>
            </div>

            {selectedResult.frameUrl ? (
              <AlertSnapshotImage
                src={selectedResult.frameUrl}
                alt={`${selectedResult.personName ?? 'Photo subject'} search result`}
                className="h-64 w-full rounded-2xl object-cover"
                fallbackClassName="h-64 w-full rounded-2xl p-8 text-sm"
                fallbackLabel={t('inspector.frameUnavailable')}
              />
            ) : (
              <div className="border-border/80 bg-muted/20 text-muted-foreground rounded-2xl border border-dashed p-8 text-sm">
                {t('inspector.noFrame')}
              </div>
            )}

            {selectedResult.description ? (
              <p className="text-sm">{selectedResult.description}</p>
            ) : null}

            <div className="flex flex-wrap gap-3">
              {selectedResult.frameUrl ? (
                <Button type="button" variant="outline" asChild>
                  <a href={selectedResult.frameUrl} target="_blank" rel="noreferrer">
                    {t('inspector.openFrame')}
                    <ExternalLink className="ml-2 h-4 w-4" />
                  </a>
                </Button>
              ) : null}
              {selectedResult.snippetUrl ? (
                <Button type="button" variant="outline" asChild>
                  <a href={selectedResult.snippetUrl} target="_blank" rel="noreferrer">
                    {t('inspector.openSnippet')}
                    <ExternalLink className="ml-2 h-4 w-4" />
                  </a>
                </Button>
              ) : null}
              {selectedResult.recordingUrl ? (
                <Button type="button" variant="outline" asChild>
                  <a href={selectedResult.recordingUrl} target="_blank" rel="noreferrer">
                    {t('inspector.openRecording')}
                    <ExternalLink className="ml-2 h-4 w-4" />
                  </a>
                </Button>
              ) : null}
            </div>

            {selectedTask ? (
              <div
                className="border-border/80 bg-muted/20 rounded-2xl border p-4 text-sm"
                data-testid="forensics-task-context"
              >
                <p className="font-medium">{t('inspector.taskContext')}</p>
                <div className="text-muted-foreground mt-2 grid gap-2 text-xs">
                  <p>{t('fields.person', { value: selectedTask.personName ?? 'Photo subject' })}</p>
                  <p>{t('fields.task', { value: formatShortId(selectedTask.taskId, t('defaults.shortIdUnavailable')) })}</p>
                  <p>{t('fields.status', { value: selectedTask.status })}</p>
                  <p>
                    {t('fields.submitted', { value: formatTimestamp(selectedTask.submittedAt, t('defaults.never')) })}
                  </p>
                  <p>{t('fields.updated', { value: formatTimestamp(selectedTask.updatedAt, t('defaults.never')) })}</p>
                  <p>
                    {t('fields.completed', { value: formatTimestamp(selectedTask.completedAt, t('defaults.never')) })}
                  </p>
                  <p>
                    {t('fields.job', {
                      value: selectedTask.processorJobId ?? t('defaults.notProvided'),
                    })}
                  </p>
                </div>
                {selectedTask.error ? (
                  <p className="text-destructive mt-2 text-xs">{selectedTask.error}</p>
                ) : null}
              </div>
            ) : null}

            {searchPeople.length > 0 ? (
              <div
                className="border-border/80 bg-muted/20 rounded-2xl border p-4 text-sm"
                data-testid="forensics-selected-identities"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{t('inspector.selectedIdentities')}</p>
                  <Badge variant="outline">{searchPeople.length}</Badge>
                </div>
                <div className="mt-3 grid gap-3">
                  {searchPeople.map((person) => (
                    <div key={person.personId} className="border-border/70 rounded-xl border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-medium">{person.personName}</p>
                        {person.riskLevel ? (
                          <Badge variant={getRiskVariant(person.riskLevel)}>
                            {person.riskLevel}
                          </Badge>
                        ) : null}
                      </div>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {person.faceLabel ? `${person.faceLabel} | ` : ''}
                        {formatSimilarityThreshold(person.similarityThreshold, t)}
                      </p>
                      {person.faceUrl ? (
                        <div className="mt-2">
                          <img
                            src={person.faceUrl}
                            alt={person.faceLabel ?? person.personName}
                            className="h-24 w-full rounded-lg object-cover"
                          />
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className="border-border/80 bg-muted/20 text-muted-foreground rounded-2xl border border-dashed p-6 text-sm">
            <div className="text-foreground mb-3 flex items-center gap-2 font-medium">
              <SquareCheckBig className="h-4 w-4 text-sky-600" />
              {t('inspector.ready')}
            </div>
            {searchStatus ? (
              <p>{t('inspector.selectResult')}</p>
            ) : (
              <p>{t('inspector.runSearch')}</p>
            )}
          </div>
        )}

        {searchStatus?.errors?.length ? (
          <div className="border-destructive/30 bg-destructive/5 rounded-2xl border p-4 text-sm">
            <p className="text-destructive font-medium">{t('inspector.searchErrors')}</p>
            <ul className="text-destructive/90 mt-2 space-y-1">
              {searchStatus.errors.map((error, index) => (
                <li key={`${error.taskId ?? error.personId ?? 'error'}-${index}`}>
                  {t('inspector.searchErrorItem')}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function WorkspaceHeader({
  summary,
  totalFaces,
  activeEntries,
  recentMatches,
  searchAccess,
  canManageWatchlist,
  onRefresh,
}: {
  summary: WatchlistSummary | null;
  totalFaces: number;
  activeEntries: number;
  recentMatches: number;
  searchAccess: boolean;
  canManageWatchlist: boolean;
  onRefresh: () => void;
}) {
  const t = useTranslations('forensics.workspace');

  return (
    <div className="space-y-3 border-b pb-3">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
          <p className="text-muted-foreground text-sm">{t('description')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!searchAccess ? <Badge variant="outline">{t('status.searchRestricted')}</Badge> : null}
          <Button type="button" size="sm" variant="outline" onClick={onRefresh}>
            {t('actions.refreshWatchlist')}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link href="/watchlist" onClick={navigateWithResolvedHref}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              {canManageWatchlist ? t('actions.watchlist') : t('actions.openWatchlist')}
            </Link>
          </Button>
        </div>
      </div>

      <div className="bg-card text-card-foreground grid overflow-hidden rounded-lg border shadow-sm sm:grid-cols-4">
        <StatTile label={t('stats.indexedFaces')} value={totalFaces} tone="sky" />
        <StatTile label={t('stats.activeEntries')} value={activeEntries} tone="emerald" />
        <StatTile label={t('stats.matches24h')} value={recentMatches} tone="amber" />
        <StatTile
          label={t('stats.watchlistSync')}
          value={summary ? t('stats.total', { count: summary.total }) : t('status.loading')}
          tone="default"
        />
      </div>
    </div>
  );
}

export function ForensicsWorkspace({
  people,
  matches,
  summary,
  loading,
  error,
  refetch,
  canExecuteSearch,
  canManageWatchlist,
  searchFeatureEnabled,
}: ForensicsWorkspaceProps) {
  const searchParams = useSearchParams();
  const { siteId: globalSiteId, requestSiteId, hasExplicitSite, setSiteId } = useGlobalSiteScope();
  const { cameras: cameraCatalog } = useInventoryCameras({ enabled: !hasExplicitSite, includeLiveStatus: false });
  const siteId = requestSiteId ?? '';
  const previousSiteId = useRef(globalSiteId);
  const siteGeneration = useRef(0);
  const t = useTranslations('forensics.workspace');

  const [personFilter, setPersonFilter] = useState('');
  const [mobileStep, setMobileStep] = useState<ForensicsMobileStep>('people');
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([]);
  const [sourceMode, setSourceMode] = useState<'recording' | 'approvedUrl'>(
    searchParams?.get('approvedUrl') ? 'approvedUrl' : 'recording',
  );
  const [recordingId, setRecordingId] = useState(searchParams?.get('recordingId') ?? '');
  const [approvedUrl, setApprovedUrl] = useState(searchParams?.get('approvedUrl') ?? '');
  const [approvedUrlLabel, setApprovedUrlLabel] = useState(
    searchParams?.get('approvedUrlLabel') ?? '',
  );
  const [cameraId, setCameraId] = useState(searchParams?.get('cameraId') ?? '');
  const [zoneId, setZoneId] = useState(searchParams?.get('zoneId') ?? '');
  const timeFrom = searchParams?.get('timeFrom') ?? '';
  const timeTo = searchParams?.get('timeTo') ?? '';
  const [searchStatus, setSearchStatus] = useState<ForensicsSearchStatus | null>(null);
  const [searchOperationId, setSearchOperationId] = useState<string | null>(
    searchParams?.get('searchId') || null,
  );
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchAction, setSearchAction] = useState<'cancel' | 'retry' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [processorIssue, setProcessorIssue] = useState<ForensicsProcessorContractStatus | null>(
    null,
  );
  const [, setForensicsPushConnected] = useState(false);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const searchOperationIdRef = useRef<string | null>(null);
  const latestSearchRef = useRef<ForensicsSearchStatus | null>(null);
  const searchReadGeneration = useRef(0);
  const searchReadSequence = useRef(0);
  const lastAppliedSearchRead = useRef(0);
  const retryKeyRef = useRef<{ id: string; key: string } | null>(null);
  useEffect(() => {
    if (hasExplicitSite) return;
    const cameraId = searchParams?.get('cameraId');
    const camera = cameraCatalog.find((entry) => entry.id === cameraId || entry.cameraId === cameraId);
    if (camera?.site && camera.site !== globalSiteId) setSiteId(camera.site);
  }, [cameraCatalog, globalSiteId, hasExplicitSite, searchParams, setSiteId]);
  useEffect(() => {
    if (previousSiteId.current === globalSiteId) return;
    previousSiteId.current = globalSiteId;
    siteGeneration.current += 1;
    searchReadGeneration.current += 1;
    setCameraId(searchParams?.get('cameraId') ?? '');
    setZoneId(searchParams?.get('zoneId') ?? '');
    setRecordingId(searchParams?.get('recordingId') ?? '');
    setApprovedUrl(searchParams?.get('approvedUrl') ?? '');
    searchOperationIdRef.current = null;
    latestSearchRef.current = null;
    retryKeyRef.current = null;
    setSearchOperationId(null);
    setSearchStatus(null);
    setSelectedResultId(null);
    setSearching(false);
    setSearchError(null);
    setActionError(null);
    setSearchAction(null);
    setProcessorIssue(null);
  }, [globalSiteId, searchParams]);

  const handleSearchReadFailure = useCallback(
    (id: string, error: unknown, fallback: string) => {
      if (searchOperationIdRef.current !== id) return;
      const denied = error instanceof ForensicsApiError && [401, 403, 404].includes(error.status);
      if (denied) {
        searchReadGeneration.current += 1;
        searchOperationIdRef.current = null;
        latestSearchRef.current = null;
        setSearchOperationId(null);
        setSearchStatus(null);
        setSelectedResultId(null);
        setProcessorIssue(null);
        setSearching(false);
      }
      setSearchError(denied ? t('errors.searchUnavailable') : fallback);
    },
    [t],
  );

  const acceptSearchStatus = useCallback(
    (status: ForensicsSearchStatus) => {
      if (status.id !== searchOperationIdRef.current) return;
      if (requestSiteId && status.source.siteId !== requestSiteId) {
        searchReadGeneration.current += 1;
        searchOperationIdRef.current = null;
        latestSearchRef.current = null;
        setSearchOperationId(null);
        setSearchStatus(null);
        setSelectedResultId(null);
        setSearching(false);
        setSearchError(t('errors.searchUnavailable'));
        return;
      }
      const previous = latestSearchRef.current;
      if (
        previous?.id === status.id &&
        ((TERMINAL_SEARCH_STATES.has(previous.status) &&
          !TERMINAL_SEARCH_STATES.has(status.status)) ||
          (previous.cancellation && !status.cancellation) ||
          Date.parse(previous.updatedAt ?? '') > Date.parse(status.updatedAt ?? ''))
      )
        return;
      latestSearchRef.current = status;
      setSearchStatus(status);
      setProcessorIssue(status.processor ?? null);
      setSearching(!TERMINAL_SEARCH_STATES.has(status.status));
      setSearchError(
        status.status === 'error' && !status.cancellation ? t('errors.searchFailed') : null,
      );
      return true;
    },
    [requestSiteId, t],
  );

  const refreshSearchStatus = useCallback(
    async (id: string) => {
      if (searchOperationIdRef.current !== id) return;
      const generation = searchReadGeneration.current;
      const site = siteGeneration.current;
      const sequence = ++searchReadSequence.current;
      const isCurrent = () => generation === searchReadGeneration.current &&
        site === siteGeneration.current && searchOperationIdRef.current === id;
      try {
        const payload = await requestJson<ForensicsSearchStatus | { data?: ForensicsSearchStatus }>(
          `/web-api/forensics/searches/${encodeURIComponent(id)}`, t,
        );
        if (!isCurrent() || sequence < lastAppliedSearchRead.current) return;
        const status = unwrapData(payload);
        if (!status || status.id !== id) throw new Error(t('errors.emptyStatus'));
        if (acceptSearchStatus(status)) {
          lastAppliedSearchRead.current = sequence;
          return status;
        }
      } catch (error) {
        if (!isCurrent()) return;
        const denied = error instanceof ForensicsApiError && [401, 403, 404].includes(error.status);
        if (denied || sequence >= lastAppliedSearchRead.current)
          handleSearchReadFailure(id, error, t('errors.searchRefreshFailed'));
      }
    },
    [acceptSearchStatus, handleSearchReadFailure, t],
  );

  // A saved job link reloads owner state even when its previous attempt is terminal.
  useEffect(() => {
    const id = searchParams?.get('searchId');
    if (!id || latestSearchRef.current?.id === id) return;
    searchReadGeneration.current += 1;
    latestSearchRef.current = null;
    setSearchStatus(null);
    setSelectedResultId(null);
    setProcessorIssue(null);
    searchOperationIdRef.current = id;
    setSearchOperationId(id);
    void refreshSearchStatus(id);
    return () => {
      searchReadGeneration.current += 1;
    };
  }, [searchParams, refreshSearchStatus]);
  const {
    segments: recordings,
    loading: recordingsLoading,
    error: recordingsError,
  } = useRecordings({
    siteId: requestSiteId,
    cameraId: cameraId.trim() || undefined,
    limit: 100,
  });

  useEffect(() => {
    searchOperationIdRef.current = searchOperationId;
  }, [searchOperationId]);

  useEffect(() => {
    if (!people.length) {
      setSelectedPersonId(null);
      setSelectedPersonIds([]);
      return;
    }

    const requestedPersonId = searchParams?.get('personId')?.trim();
    const requestedPersonExists = Boolean(
      requestedPersonId && people.some((person) => person.id === requestedPersonId),
    );
    const fallbackPersonId = requestedPersonExists ? requestedPersonId! : people[0].id;

    if (!selectedPersonId || !people.some((person) => person.id === selectedPersonId)) {
      setSelectedPersonId(fallbackPersonId);
    }

    setSelectedPersonIds((current) => {
      const next = current.filter((personId) => people.some((person) => person.id === personId));
      if (next.length > 0) {
        return next;
      }
      return [fallbackPersonId];
    });
  }, [people, searchParams, selectedPersonId]);

  useEffect(() => {
    const requestedPersonId = searchParams?.get('personId')?.trim();
    if (!requestedPersonId || !people.some((person) => person.id === requestedPersonId)) {
      return;
    }
    setSelectedPersonId(requestedPersonId);
    setSelectedPersonIds((current) =>
      current.length === 0 || !current.includes(requestedPersonId) ? [requestedPersonId] : current,
    );
  }, [people, searchParams]);

  useEffect(() => {
    if (!canExecuteSearch || !searchOperationId || typeof window === 'undefined') {
      setForensicsPushConnected(false);
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleReconnect = () => {
      if (disposed || retryTimer) {
        return;
      }
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, FORENSICS_WS_RETRY_MS);
    };

    const connect = async () => {
      setForensicsPushConnected(false);
      const ticket = await fetchWsTicket('forensics');
      if (!ticket || disposed) {
        scheduleReconnect();
        return;
      }

      socket = new WebSocket(FORENSICS_WS_URL, [`ticket.${ticket}`]);
      socket.onopen = () => {
        if (disposed) {
          return;
        }
        setForensicsPushConnected(true);
      };
      socket.onmessage = (event) => {
        if (disposed) {
          return;
        }
        try {
          const payload = JSON.parse(event.data) as ForensicsRealtimeMessage;
          const id = payload.search?.id;
          if (payload.kind !== 'forensics.search' || typeof id !== 'string' || !id) {
            return;
          }
          if (id !== searchOperationIdRef.current) {
            return;
          }
          void refreshSearchStatus(id);
        } catch {
          // Ignore malformed realtime frames and keep fallback refresh available.
        }
      };
      socket.onclose = () => {
        if (disposed) {
          return;
        }
        setForensicsPushConnected(false);
        scheduleReconnect();
      };
      socket.onerror = () => {
        socket?.close();
      };
    };

    void connect();

    return () => {
      disposed = true;
      if (retryTimer) {
        clearTimeout(retryTimer);
      }
      socket?.close();
    };
  }, [canExecuteSearch, searchOperationId, refreshSearchStatus]);

  useEffect(() => {
    if (!searching || !searchOperationId) {
      return;
    }

    void refreshSearchStatus(searchOperationId);
    const timer = window.setInterval(() => {
      void refreshSearchStatus(searchOperationId);
    }, FORENSICS_POLL_FALLBACK_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [searchOperationId, searching, refreshSearchStatus]);

  useEffect(() => {
    const results = getSearchResults(searchStatus);
    if (!results.length) {
      setSelectedResultId(null);
      return;
    }

    setSelectedResultId((current) =>
      current && results.some((item) => item.id === current) ? current : results[0].id,
    );
  }, [searchStatus]);

  const filteredPeople = useMemo(() => {
    const query = personFilter.trim().toLowerCase();
    if (!query) {
      return people;
    }
    return people.filter((person) => {
      return (
        person.name.toLowerCase().includes(query) ||
        person.riskLevel.toLowerCase().includes(query) ||
        (person.notes ?? '').toLowerCase().includes(query)
      );
    });
  }, [people, personFilter]);

  const selectedSearchPeople = useMemo(
    () => people.filter((person) => selectedPersonIds.includes(person.id)),
    [people, selectedPersonIds],
  );
  const focusedWatchlistPersonId = selectedSearchPeople[0]?.id;
  const focusedWatchlistHref = focusedWatchlistPersonId
    ? `/watchlist?personId=${encodeURIComponent(focusedWatchlistPersonId)}`
    : '/watchlist';
  const selectedRecording = useMemo(
    () => recordings.find((recording) => recording.id === recordingId) ?? null,
    [recordingId, recordings],
  );

  const searchResults = useMemo(() => getSearchResults(searchStatus), [searchStatus]);

  const selectedResult = useMemo(() => {
    if (!searchResults.length) {
      return null;
    }
    return searchResults.find((item) => item.id === selectedResultId) ?? searchResults[0] ?? null;
  }, [searchResults, selectedResultId]);

  const totalFaces = useMemo(
    () =>
      people.reduce(
        (sum, person) => sum + Math.max(person.photoCount, person.attachments?.length ?? 0),
        0,
      ),
    [people],
  );
  const activeEntries = useMemo(
    () => summary?.active ?? people.filter((person) => person.enabled).length,
    [people, summary?.active],
  );
  const recentMatches = useMemo(() => {
    if (typeof summary?.flaggedToday === 'number') {
      return summary.flaggedToday;
    }
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    return matches.filter((match) => {
      const ts = Date.parse(match.ts);
      return !Number.isNaN(ts) && ts >= cutoff;
    }).length;
  }, [matches, summary?.flaggedToday]);

  const startSearch = useCallback(async () => {
    if (!canExecuteSearch || searchAction) {
      return;
    }

    const generation = siteGeneration.current;
    const personIds = selectedPersonIds.filter((personId) =>
      people.some((person) => person.id === personId),
    );
    if (!personIds.length) {
      setSearchError(t('errors.selectPerson'));
      return;
    }

    const source = buildSearchSource({
      sourceMode,
      recordingId,
      approvedUrl,
      approvedUrlLabel,
      cameraId,
      zoneId,
      siteId,
    });
    if (!source) {
      setSearchError(
        sourceMode === 'recording' ? t('errors.validRecording') : t('errors.validApprovedUrl'),
      );
      return;
    }

    setSearching(true);
    setSearchError(null);
    setProcessorIssue(null);
    setSearchStatus(null);
    setSearchOperationId(null);
    searchReadGeneration.current += 1;
    searchOperationIdRef.current = null;
    latestSearchRef.current = null;
    setActionError(null);
    setSelectedResultId(null);

    try {
      const payload = await requestJson<ForensicsSearchStatus | { data?: ForensicsSearchStatus }>(
        '/web-api/forensics/searches', t,
        {
          method: 'POST',
          body: JSON.stringify({
            personIds,
            source,
          } satisfies ForensicsSearchRequest),
        },
      );
      const status = unwrapData(payload);
      if (generation !== siteGeneration.current) return;
      if (!status?.id) {
        throw new Error(t('errors.noSearchId'));
      }
      if (!status.source || (status.source.type !== 'recording' && status.source.type !== 'approvedUrl')) {
        throw new Error(t('errors.searchUnavailable'));
      }
      searchOperationIdRef.current = status.id;
      if (!acceptSearchStatus(status)) return;
      setSearchOperationId(status.id);
      const url = new URL(window.location.href);
      url.searchParams.set('searchId', status.id);
      window.history.replaceState(null, '', url);
    } catch (startError) {
      if (generation !== siteGeneration.current) return;
      setSearching(false);
      setProcessorIssue(
        startError instanceof ForensicsApiError && isProcessorDisabledIssue(startError.processor)
          ? (startError.processor ?? null)
          : null,
      );
      setSearchError(startError instanceof Error ? startError.message : t('errors.startFailed'));
    }
  }, [
    approvedUrl,
    approvedUrlLabel,
    cameraId,
    canExecuteSearch,
    people,
    recordingId,
    selectedPersonIds,
    siteId,
    sourceMode,
    t,
    zoneId,
    acceptSearchStatus,
    searchAction,
  ]);

  const handlePhotoStarted = (value: unknown) => {
    if (!value || typeof value !== 'object') throw new Error(t('errors.searchUnavailable'));
    const status = value as ForensicsSearchStatus;
    if (!status.id || !['queued', 'running', 'done', 'error'].includes(status.status) ||
        !status.source || status.source.type !== 'recording' || status.source.recordingId !== recordingId ||
        !Array.isArray(status.items) || (requestSiteId && status.source.siteId !== requestSiteId)) {
      throw new Error(t('errors.searchUnavailable'));
    }
    searchReadGeneration.current += 1;
    searchOperationIdRef.current = status.id;
    latestSearchRef.current = null;
    setSelectedResultId(null); setSearchError(null); setActionError(null);
    if (!acceptSearchStatus(status)) throw new Error(t('errors.searchUnavailable'));
    setSearchOperationId(status.id); setMobileStep('results');
    const url = new URL(window.location.href); url.searchParams.set('searchId', status.id);
    window.history.replaceState(null, '', url);
  };

  const mutateSearch = async (action: 'cancel' | 'retry') => {
    if (!canExecuteSearch || !searchOperationId || searchAction) return;
    const generation = siteGeneration.current;
    const id = searchOperationId;
    setSearchAction(action);
    setActionError(null);
    try {
      let body: { retryKey?: string } = {};
      if (action === 'retry') {
        if (retryKeyRef.current?.id !== id) {
          const storageKey = `forensics-retry:${id}`;
          const key = window.sessionStorage.getItem(storageKey) || window.crypto.randomUUID();
          window.sessionStorage.setItem(storageKey, key);
          retryKeyRef.current = { id, key };
        }
        body = { retryKey: retryKeyRef.current.key };
      }
      const payload = await requestJson<ForensicsSearchStatus | { data?: ForensicsSearchStatus }>(
        `/web-api/forensics/searches/${encodeURIComponent(id)}/${action}`, t,
        { method: 'POST', body: JSON.stringify(body) },
      );
      const status = unwrapData(payload);
      if (!status?.id) throw new Error(t('errors.noSearchId'));
      if (!status.source || (status.source.type !== 'recording' && status.source.type !== 'approvedUrl')) {
        throw new Error(t('errors.actionUnconfirmed'));
      }
      if (generation !== siteGeneration.current || searchOperationIdRef.current !== id) return;
      if ((action === 'cancel' && status.id !== id) ||
          (action === 'retry' && (status.id === id || status.predecessorSearchId !== id))) {
        throw new Error(t('errors.actionUnconfirmed'));
      }
      if (requestSiteId && status.source.siteId !== requestSiteId) {
        throw new Error(t('errors.actionUnconfirmed'));
      }
      if (status.id !== id) searchReadGeneration.current += 1;
      searchOperationIdRef.current = status.id;
      if (!acceptSearchStatus(status)) return;
      setSearchOperationId(status.id);
      const url = new URL(window.location.href);
      url.searchParams.set('searchId', status.id);
      window.history.replaceState(null, '', url);
      if (action === 'retry') setMobileStep('results');
    } catch {
      if (generation !== siteGeneration.current) return;
      setActionError(t('errors.actionUnconfirmed'));
      // Cancel is idempotent; a read can resolve a response lost after commit.
      if (action === 'cancel') {
        const status = await refreshSearchStatus(id);
        if (status?.cancellation || status?.status === 'done') setActionError(null);
      }
    } finally {
      if (generation === siteGeneration.current) setSearchAction(null);
    }
  };

  const watchlistPanel = (
    <Card className={FORENSICS_PANEL_CLASS} data-testid="forensics-selected-people">
      <CardHeader className={FORENSICS_PANEL_HEADER_CLASS}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <CardDescription>{t('people.step')}</CardDescription>
            <CardTitle className="text-base">{t('people.title')}</CardTitle>
          </div>
          <Badge variant="outline">
            {t('people.selectedCount', { count: selectedSearchPeople.length })}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        <div className="grid gap-2">
          {selectedSearchPeople.length === 0 ? (
            <div className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
              {t('people.selectBeforeSearch')}
            </div>
          ) : (
            selectedSearchPeople.map((person) => (
              <div
                key={person.id}
                data-testid={`forensics-selected-person-${person.id}`}
                className="bg-background flex items-center gap-2 rounded-lg border p-2 text-sm"
              >
                <PersonFace person={person} className="h-8 w-8 rounded-md" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{person.name}</p>
                  <p className="text-muted-foreground truncate text-xs">
                    {person.riskLevel} · {t('people.faceCount', { count: formatFaceCount(person) })}
                  </p>
                </div>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    setSelectedPersonIds((current) => current.filter((id) => id !== person.id))
                  }
                  data-testid={`forensics-selected-person-remove-${person.id}`}
                  aria-label={t('people.removePerson', { name: person.name })}
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link
            href={focusedWatchlistHref}
            onClick={navigateWithResolvedHref}
            data-testid="forensics-open-focused-person-watchlist"
          >
            {t('actions.openWatchlistManagement')}
          </Link>
        </Button>

        <div className="space-y-2 border-t pt-3">
          <Label htmlFor="forensics-person-filter">{t('people.addPeople')}</Label>
          <Input
            id="forensics-person-filter"
            value={personFilter}
            onChange={(event) => setPersonFilter(event.target.value)}
            placeholder={t('people.filterPlaceholder')}
            className="h-9"
          />
          {error ? (
            <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm">
              {error}
            </div>
          ) : null}
          <div className="max-h-[310px] divide-y overflow-y-auto rounded-lg border">
            {loading ? (
              <p className="text-muted-foreground p-3 text-sm">{t('people.loading')}</p>
            ) : filteredPeople.length === 0 ? (
              <p className="text-muted-foreground p-3 text-sm">{t('people.noMatches')}</p>
            ) : (
              filteredPeople.map((person) => {
                const isSelectedForSearch = selectedPersonIds.includes(person.id);
                return (
                  <label
                    key={person.id}
                    data-testid={`forensics-watchlist-row-${person.id}`}
                    onClick={() => setSelectedPersonId(person.id)}
                    className={`hover:bg-muted/35 grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2 text-left text-sm transition ${
                      isSelectedForSearch ? 'bg-sky-500/10' : 'bg-background'
                    }`}
                  >
                    <PersonFace person={person} className="h-8 w-8 rounded-md" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{person.name}</span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {person.riskLevel} · {t('people.faceCount', { count: formatFaceCount(person) })} ·{' '}
                        {formatSimilarityThreshold(person.similarityThreshold, t)}
                      </span>
                    </span>
                    <input
                      data-testid={`forensics-person-select-${person.id}`}
                      type="checkbox"
                      checked={isSelectedForSearch}
                      onChange={() =>
                        setSelectedPersonIds((current) =>
                          current.includes(person.id)
                            ? current.filter((id) => id !== person.id)
                            : [...current, person.id],
                        )
                      }
                      className="h-4 w-4"
                    />
                  </label>
                );
              })
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );

  const mobileSteps: Array<{ id: ForensicsMobileStep; label: string; testId: string }> = [
    { id: 'people', label: t('steps.people'), testId: 'forensics-mobile-step-select-people' },
    { id: 'source', label: t('steps.source'), testId: 'forensics-mobile-step-choose-source' },
    { id: 'config', label: t('steps.config'), testId: 'forensics-mobile-step-configure-search' },
    { id: 'results', label: t('steps.results'), testId: 'forensics-mobile-step-results' },
    { id: 'inspector', label: t('steps.inspector'), testId: 'forensics-mobile-step-inspector' },
  ];

  return (
    <div
      className="flex h-full flex-col gap-4 overflow-x-hidden p-3 md:p-5"
      data-testid="forensics-workspace"
    >
      <WorkspaceHeader
        summary={summary}
        totalFaces={totalFaces}
        activeEntries={activeEntries}
        recentMatches={recentMatches}
        searchAccess={canExecuteSearch}
        canManageWatchlist={canManageWatchlist}
        onRefresh={refetch}
      />

      {searchStatus ? (
        <div
          className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
          data-testid="forensics-job-actions"
        >
          <span className="text-sm" role="status">
            {searchStatus.cancellation
              ? t('status.cancelled')
              : t(getUserSearchStatusKey(searchStatus.status))}
          </span>
          {canExecuteSearch && !TERMINAL_SEARCH_STATES.has(searchStatus.status) ? (
            <Button
              variant="outline"
              disabled={searchAction !== null}
              onClick={() => void mutateSearch('cancel')}
              data-testid="forensics-cancel-search"
            >
              {t('actions.cancelSearch')}
            </Button>
          ) : null}
          {canExecuteSearch &&
          searchStatus.canRetry === true &&
          searchStatus.status === 'error' &&
          searchStatus.source.type === 'recording' ? (
            <Button
              variant="outline"
              disabled={searchAction !== null}
              onClick={() => void mutateSearch('retry')}
              data-testid="forensics-retry-search"
            >
              {t('actions.retrySearch')}
            </Button>
          ) : null}
          {searchStatus.predecessorSearchId ? (
            <Link
              href={`/forensics?searchId=${encodeURIComponent(searchStatus.predecessorSearchId)}`}
              onClick={navigateWithResolvedHref}
              data-testid="forensics-previous-search"
            >
              {t('actions.previousSearch')}
            </Link>
          ) : null}
          {searchStatus.source.recordingInterval ? (
            <span className="text-muted-foreground text-sm" data-testid="forensics-committed-window">
              {t('fields.from')} {formatTimestamp(searchStatus.source.recordingInterval.from, t('defaults.never'))}{' '}
              {t('fields.to')} {formatTimestamp(searchStatus.source.recordingInterval.to, t('defaults.never'))}
            </span>
          ) : null}
          {actionError ? (
            <p role="alert" className="text-destructive text-sm">
              {actionError}
            </p>
          ) : null}
        </div>
      ) : null}

      <div
        className="bg-card text-card-foreground hidden overflow-hidden rounded-lg border shadow-sm md:grid md:grid-cols-5"
        data-testid="forensics-step-rail"
      >
        {mobileSteps.map((step, index) => (
          <div
            key={step.id}
            className="flex items-center gap-2 border-b px-3 py-2 text-sm font-medium last:border-b-0 md:border-b-0 md:border-r md:last:border-r-0"
          >
            <span className="bg-primary text-primary-foreground flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold">
              {index + 1}
            </span>
            <span>{step.label}</span>
          </div>
        ))}
      </div>

      <div className="grid gap-2 md:hidden" data-testid="forensics-mobile-step-flow">
        {mobileSteps.map((step, index) => (
          <button
            key={step.id}
            type="button"
            onClick={() => setMobileStep(step.id)}
            data-testid={step.testId}
            data-state={mobileStep === step.id ? 'active' : 'inactive'}
            className={`focus-visible:ring-ring flex items-center justify-between rounded-lg border p-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 ${
              mobileStep === step.id
                ? 'border-sky-500/70 bg-sky-500/10'
                : 'border-border bg-background'
            }`}
          >
            <span>{step.label}</span>
            <Badge variant={mobileStep === step.id ? 'secondary' : 'outline'}>{index + 1}</Badge>
          </button>
        ))}
      </div>

      <div
        className="grid gap-4 xl:grid-cols-[minmax(250px,300px)_minmax(340px,430px)_minmax(260px,330px)_minmax(360px,1fr)]"
        data-testid="forensics-grid"
      >
        <div className="space-y-4 md:block" data-testid="forensics-mobile-panel-people">
          {watchlistPanel}
        </div>

        <div
          className={`${
            mobileStep === 'source' || mobileStep === 'config' ? 'block' : 'hidden'
          } md:block`}
          data-testid="forensics-mobile-panel-source-config"
        >
          <SearchSetupCard
            canExecuteSearch={canExecuteSearch}
            searchFeatureEnabled={searchFeatureEnabled}
            sourceMode={sourceMode}
            setSourceMode={setSourceMode}
            recordings={recordings}
            recordingsLoading={recordingsLoading}
            recordingsError={recordingsError}
            selectedRecording={selectedRecording}
            recordingId={recordingId}
            setRecordingId={setRecordingId}
            approvedUrl={approvedUrl}
            setApprovedUrl={setApprovedUrl}
            approvedUrlLabel={approvedUrlLabel}
            setApprovedUrlLabel={setApprovedUrlLabel}
            cameraId={cameraId}
            setCameraId={setCameraId}
            zoneId={zoneId}
            setZoneId={setZoneId}
            siteId={siteId}
            timeFrom={timeFrom}
            timeTo={timeTo}
            selectedSearchPeople={selectedSearchPeople}
            onRunSearch={startSearch}
            searching={searching}
            searchError={searchError}
            processorIssue={processorIssue}
            searchStatus={searchStatus}
          />
          {canExecuteSearch && searchFeatureEnabled && sourceMode === 'recording' && recordingId && (
            <ForensicsPhotoSearch recordingId={recordingId} siteId={siteId}
              disabled={searching || !!searchAction} onStarted={handlePhotoStarted} />
          )}
        </div>

        <div
          className={`${mobileStep === 'results' ? 'block' : 'hidden'} md:block`}
          data-testid="forensics-mobile-panel-results"
        >
          <SearchResultsCard
            searchStatus={searchStatus}
            searching={searching}
            onSelectResult={setSelectedResultId}
            selectedResultId={selectedResultId}
          />
        </div>

        <div
          className={`${mobileStep === 'inspector' ? 'block' : 'hidden'} md:block`}
          data-testid="forensics-mobile-panel-inspector"
        >
          <EvidenceInspectorCard searchStatus={searchStatus} selectedResult={selectedResult} />
        </div>
      </div>

      <div className="xl:hidden">
        <Button size="sm" variant="outline" asChild>
          <Link href="/watchlist" onClick={navigateWithResolvedHref}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            {t('actions.backToWatchlist')}
          </Link>
        </Button>
      </div>
    </div>
  );
}
