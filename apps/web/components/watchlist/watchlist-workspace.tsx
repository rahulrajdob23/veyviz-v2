'use client';

/* eslint-disable @next/next/no-img-element */

import * as React from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { AccessDeniedState } from '@/components/access-denied-state';
import { MenuRouteGate } from '@/components/layout/menu-route-gate';
import { useMenuConfig } from '@/components/providers/menu-config-provider';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useToast } from '@/hooks/use-toast';
import { useAgents, useInventoryCameras, useSites, useWatchlist } from '@/hooks/use-mock-data';
import {
  FORENSICS_SEARCH_ACCESS,
  WATCHLIST_ALERTING_ACCESS,
  WATCHLIST_MANAGEMENT_ACCESS,
  WATCHLIST_READ_ACCESS,
  hasAccess,
} from '@/lib/access-control';
import { getFirstAllowedTopLevelRoute, getFirstEnabledTopLevelRoute } from '@/lib/menu-config';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import WatchlistPersonEditorSheet, {
  type WatchlistRecipientOption,
} from '@/components/watchlist/watchlist-person-editor-sheet';
import { PersonFacePhoto } from '@/components/watchlist/person-face-photo';
import { AlertScopePicker } from '@/components/alerts/alert-scope-picker';
import { WeekdaySelector, type WeekdayNumber } from '@/components/scheduling/weekday-selector';
import {
  formatTimestamp,
  joinCommaList,
  normalizeWatchlistPolicyDays,
  requestJson,
  splitCommaList,
  WATCHLIST_POLICY_DAYS,
  type WatchlistEditorSubmitValues,
} from '@/components/watchlist/watchlist-utils';
import { normalizeRecipientContact } from '@veyviz/shared';
import type {
  AlertSeverity,
  AlertTypeScope,
  WatchlistAlertPolicy,
  WatchlistMatch,
  WatchlistPerson,
  WatchlistRiskLevel,
} from '@veyviz/shared';
import { startWatchlistVisibleRefresh } from '@/lib/watchlist-visible-refresh';

type WatchlistMatchEvidence = WatchlistMatch & {
  floorName?: string;
  zoneName?: string;
};

type WatchlistAlertPolicyResponse = {
  data?: WatchlistAlertPolicy;
};

/** Contacts match the Settings book by canonical form, so `whatsapp:+1x` pairs with `+1x`. */
function sameRecipientContact(channel: 'whatsapp' | 'email', left: string, right: string) {
  return normalizeRecipientContact(channel, left) === normalizeRecipientContact(channel, right);
}

function normalizeRecipientOptions(value: unknown): WatchlistRecipientOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const label = typeof record.label === 'string' ? record.label.trim() : '';
    const contact = typeof record.contact === 'string' ? record.contact.trim() : '';
    const channel = record.channel;
    if (!id || !label || !contact || (channel !== 'whatsapp' && channel !== 'email')) return [];
    return [{ id, label, contact, channel }];
  });
}

function severityTone(value: WatchlistRiskLevel) {
  if (value === 'high') return 'destructive' as const;
  if (value === 'medium') return 'outline' as const;
  return 'secondary' as const;
}

/** Short label for the risk column. */
function riskKey(value: WatchlistRiskLevel) {
  if (value === 'high') return 'risk.high';
  if (value === 'medium') return 'risk.medium';
  return 'risk.low';
}

/** Fuller label for the badges on the detail panels. */
function riskBandKey(value: WatchlistRiskLevel) {
  if (value === 'high') return 'risk.bandHigh';
  if (value === 'medium') return 'risk.bandMedium';
  return 'risk.bandLow';
}

function matchEvidence(match: WatchlistMatch) {
  return match as WatchlistMatchEvidence;
}

function formatConfidence(value?: number | null) {
  return typeof value === 'number' ? `${(value * 100).toFixed(0)}%` : null;
}

/**
 * Both `requestJson` and the watchlist data hook surface `Request failed with status 404` when the
 * server sent no message of its own. That sentence means nothing to the person reading it, so it is
 * swapped for one that says what to do; a real server-written message is passed through untouched.
 */
const RAW_STATUS_MESSAGE = /^request failed with status \d+$/iu;

function plainErrorText(raw: unknown, fallback: string) {
  const message = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : '';
  const trimmed = message.trim();
  return !trimmed || RAW_STATUS_MESSAGE.test(trimmed) ? fallback : trimmed;
}

function faceCount(person: WatchlistPerson) {
  return Math.max(person.photoCount, person.attachments?.length ?? 0);
}

function linkedAlertId(match: WatchlistMatch) {
  if (match.recognitionId) return match.alertId;
  return match.alertId || match.id;
}

function alertEvidenceUrl(match: WatchlistMatch) {
  const alertId = linkedAlertId(match);
  return alertId ? `/web-api/media/alerts/${encodeURIComponent(alertId)}/preview` : undefined;
}

function AlertEvidenceImage({ match, personName }: { match: WatchlistMatch; personName: string }) {
  const t = useTranslations('watchlist.workspace');
  const [failed, setFailed] = React.useState(false);
  const evidenceUrl = alertEvidenceUrl(match);
  React.useEffect(() => setFailed(false), [evidenceUrl]);

  if (!evidenceUrl || failed) {
    return (
      <div className="text-muted-foreground rounded-lg border border-dashed p-8 text-sm">
        {t('matchContext.noSnapshot')}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-lg border">
      <img
        src={evidenceUrl}
        alt={t('matchContext.evidenceAlt', { name: personName })}
        className="h-40 w-full object-cover"
        data-testid="watchlist-match-evidence-image"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function useCompactContextSurface() {
  const [compact, setCompact] = React.useState(false);

  React.useEffect(() => {
    const query = window.matchMedia('(max-width: 1279px)');
    const update = () => setCompact(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return compact;
}

function PersonAvatar({ person }: { person: WatchlistPerson }) {
  return <PersonFacePhoto person={person} className="h-10 w-10 rounded-lg text-sm" />;
}

function PersonContextContent({
  person,
  canManageWatchlist,
  canDeleteWatchlist,
  canConfigureAlerting,
  canRunForensics,
  onEdit,
  onDelete,
  onAlertPolicy,
  onRunForensics,
}: {
  person: WatchlistPerson;
  canManageWatchlist: boolean;
  canDeleteWatchlist: boolean;
  canConfigureAlerting: boolean;
  canRunForensics: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onAlertPolicy: () => void;
  onRunForensics: () => void;
}) {
  const t = useTranslations('watchlist.workspace');

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start gap-3">
        <PersonAvatar person={person} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold leading-tight">{person.name}</p>
            <Badge variant={severityTone(person.riskLevel)}>
              {t(riskBandKey(person.riskLevel))}
            </Badge>
            <Badge variant={person.enabled ? 'outline' : 'secondary'}>
              {person.enabled ? t('status.enabled') : t('status.disabled')}
            </Badge>
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {t('personContext.lastSeen', { value: formatTimestamp(person.lastSeenAt, t('defaults.never')) })}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <span className="text-muted-foreground">{t('fields.watchlist')}</span>
        <span className="font-medium">
          {person.tags?.length ? person.tags.join(', ') : t('defaults.defaultWatchlist')}
        </span>
        <span className="text-muted-foreground">{t('fields.threshold')}</span>
        <span className="font-medium">
          {formatConfidence(person.similarityThreshold) ?? t('defaults.notScored')}
        </span>
        <span className="text-muted-foreground">{t('fields.facePhotos')}</span>
        <span className="font-medium">{faceCount(person)}</span>
      </div>

      {person.notes ? (
        <div className="bg-muted/20 rounded-lg border p-3 text-sm">
          <p className="text-muted-foreground text-xs font-medium uppercase">{t('fields.notes')}</p>
          <p className="mt-1">{person.notes}</p>
        </div>
      ) : (
        <div className="text-muted-foreground rounded-lg border border-dashed p-3 text-sm">
          {t('personContext.noNotes')}
        </div>
      )}

      <div className="grid gap-2 border-t pt-3">
        {canManageWatchlist ? (
          <Button type="button" variant="outline" onClick={onEdit}>
            {t('actions.editProfile')}
          </Button>
        ) : null}
        {canDeleteWatchlist ? (
          <Button type="button" variant="destructive" onClick={onDelete}>
            {t('actions.delete')}
          </Button>
        ) : null}
        {canConfigureAlerting ? (
          <Button type="button" variant="outline" onClick={onAlertPolicy}>
            {t('actions.alertPolicy')}
          </Button>
        ) : null}
        {canRunForensics ? (
          <Button
            type="button"
            onClick={onRunForensics}
            data-testid="watchlist-person-run-forensics"
          >
            {t('actions.runForensics')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function MatchContextContent({
  match,
  person,
  canRunForensics,
  onOpenPerson,
  onRunForensics,
}: {
  match: WatchlistMatch;
  person: WatchlistPerson | null;
  canRunForensics: boolean;
  onOpenPerson: () => void;
  onRunForensics: () => void;
}) {
  const t = useTranslations('watchlist.workspace');
  const evidence = matchEvidence(match);
  const alertId = linkedAlertId(match);
  const [evidenceOpen, setEvidenceOpen] = React.useState(false);

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-start gap-3">
        {person ? <PersonAvatar person={person} /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold">{person?.name ?? t('matches.unknownPerson')}</p>
            {person ? (
              <Badge variant={severityTone(person.riskLevel)}>
                {t(riskBandKey(person.riskLevel))}
              </Badge>
            ) : null}
            <Badge variant="outline">
              {formatConfidence(match.matchScore ?? match.similarity) ?? t('defaults.notScored')}
            </Badge>
            {match.alertState ? (
              <Badge variant="secondary">{t(`status.recognition_${match.alertState}`)}</Badge>
            ) : match.ackedAt ? (
              <Badge variant="secondary">{t('status.acked')}</Badge>
            ) : (
              <Badge>{t('status.new')}</Badge>
            )}
          </div>
          <p className="text-muted-foreground mt-1 text-sm">
            {t(match.recognitionId ? 'matchContext.recognition' : 'matchContext.faceMatch', {
              value: formatTimestamp(match.ts, t('defaults.never')),
            })}
          </p>
        </div>
      </div>

      <AlertEvidenceImage match={match} personName={person?.name ?? t('matchContext.match')} />

      <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
        <span className="text-muted-foreground">{t('fields.cameraSource')}</span>
        <span className="font-medium">{match.cameraName}</span>
        <span className="text-muted-foreground">{t('fields.siteZone')}</span>
        <span className="font-medium">{match.site || t('defaults.notProvided')}</span>
        <span className="text-muted-foreground">{t('fields.detected')}</span>
        <span className="font-medium">{formatTimestamp(match.ts, t('defaults.never'))}</span>
        <span className="text-muted-foreground">{t('fields.matchScore')}</span>
        <span className="font-medium">
          {formatConfidence(match.matchScore ?? match.similarity) ?? t('defaults.notScored')}
        </span>
        <span className="text-muted-foreground">{t('fields.historicalThreshold')}</span>
        <span className="font-medium">
          {formatConfidence(evidence.thresholdApplied) ?? t('fields.historicalThresholdMissing')}
        </span>
        {evidence.floorName ? (
          <>
            <span className="text-muted-foreground">{t('fields.floor')}</span>
            <span className="font-medium">{evidence.floorName}</span>
          </>
        ) : null}
        {evidence.zoneName ? (
          <>
            <span className="text-muted-foreground">{t('fields.zone')}</span>
            <span className="font-medium">{evidence.zoneName}</span>
          </>
        ) : null}
        <span className="text-muted-foreground">{t('fields.watchlist')}</span>
        <span className="font-medium">
          {person?.tags?.length ? person.tags.join(', ') : t('defaults.defaultWatchlist')}
        </span>
      </div>

      <details className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">{t('fields.supportDetails')}</summary>
        <dl className="mt-2 grid grid-cols-[110px_1fr] gap-2">
          <dt className="text-muted-foreground">{t('fields.cameraId')}</dt>
          <dd className="break-all">{match.cameraId}</dd>
          {evidence.thresholdSource ? (
            <>
              <dt className="text-muted-foreground">{t('fields.thresholdSource')}</dt>
              <dd>{evidence.thresholdSource}</dd>
            </>
          ) : null}
          {evidence.profileRevision !== undefined ? (
            <>
              <dt className="text-muted-foreground">{t('fields.thresholdRevision')}</dt>
              <dd>{evidence.profileRevision}</dd>
            </>
          ) : null}
          {evidence.matcherVersion ? (
            <>
              <dt className="text-muted-foreground">{t('fields.matcherVersion')}</dt>
              <dd>{evidence.matcherVersion}</dd>
            </>
          ) : null}
        </dl>
      </details>

      <div className="grid gap-2 border-t pt-3">
        {alertId ? (
          <Button type="button" variant="outline" asChild>
            <a href={`/alerts?alertId=${encodeURIComponent(alertId)}`}>
              {t('actions.openLinkedAlert')}
            </a>
          </Button>
        ) : null}
        {alertEvidenceUrl(match) ? (
          <Button type="button" variant="outline" onClick={() => setEvidenceOpen(true)}>
            {t('actions.viewEvidence')}
          </Button>
        ) : null}
        <Button type="button" variant="outline" onClick={onOpenPerson}>
          {t('actions.openPerson')}
        </Button>
        {canRunForensics ? (
          <Button
            type="button"
            onClick={onRunForensics}
            data-testid="watchlist-match-run-forensics"
          >
            {t('actions.runForensics')}
          </Button>
        ) : null}
      </div>
      <Dialog open={evidenceOpen} onOpenChange={setEvidenceOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('actions.viewEvidence')}</DialogTitle>
          </DialogHeader>
          <AlertEvidenceImage match={match} personName={person?.name ?? t('matchContext.match')} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function WatchlistWorkspace() {
  const { requestSiteId } = useGlobalSiteScope();
  const router = useRouter();
  const searchParams = useSearchParams();
  const t = useTranslations('watchlist.workspace');
  const menuConfig = useMenuConfig();
  const { toast } = useToast();
  const compactContextSurface = useCompactContextSurface();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const [selectedPersonId, setSelectedPersonId] = React.useState<string | null>(null);
  const { people, matches: tenantMatches, summary, loading, error, refetch } = useWatchlist({
    personId: selectedPersonId,
  });
  const watchlistReadable = hasAccess(access, WATCHLIST_READ_ACCESS);
  const canManageWatchlist =
    menuConfig.forensicsFeatures.watchlistManagement &&
    hasAccess(access, WATCHLIST_MANAGEMENT_ACCESS);
  const canDeleteWatchlist =
    menuConfig.forensicsFeatures.watchlistManagement &&
    hasAccess(access, { any: ['watchlist.people.delete'] });
  const canRunForensics =
    menuConfig.forensicsFeatures.search && hasAccess(access, FORENSICS_SEARCH_ACCESS);
  const canConfigureAlerting = hasAccess(access, WATCHLIST_ALERTING_ACCESS);
  const { sites } = useSites({ enabled: canConfigureAlerting });
  const { agents } = useAgents({ enabled: canConfigureAlerting });
  const { cameras: inventoryCameras } = useInventoryCameras({ enabled: canConfigureAlerting || watchlistReadable });
  const matches = React.useMemo(
    () => tenantMatches.filter((match) => !requestSiteId || match.site === requestSiteId || inventoryCameras.some((camera) =>
      camera.permitted !== false && camera.site === requestSiteId &&
      (camera.id === match.cameraResourceId || camera.cameraId === match.cameraId || camera.id === match.cameraId))),
    [tenantMatches, inventoryCameras, requestSiteId],
  );
  const redirectRoute = React.useMemo(
    () =>
      getFirstAllowedTopLevelRoute(menuConfig, access) ?? getFirstEnabledTopLevelRoute(menuConfig),
    [access, menuConfig],
  );

  const [personContextId, setPersonContextId] = React.useState<string | null>(null);
  const personReturnFocusRef = React.useRef<HTMLElement | null>(null);
  const personFocusTransferRef = React.useRef(false);
  const workspaceHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
  const restorePersonFocus = (event: Event) => {
    event.preventDefault();
    const target = personReturnFocusRef.current;
    (target?.isConnected ? target : workspaceHeadingRef.current)?.focus();
  };
  const closePersonFocus = (event: Event) => {
    if (personFocusTransferRef.current) {
      event.preventDefault();
      personFocusTransferRef.current = false;
      return;
    }
    restorePersonFocus(event);
  };
  const [matchContextId, setMatchContextId] = React.useState<string | null>(null);
  React.useEffect(() => setMatchContextId(null), [requestSiteId]);
  const [policyOpen, setPolicyOpen] = React.useState(false);
  const [policyLoading, setPolicyLoading] = React.useState(false);
  const [policySaving, setPolicySaving] = React.useState(false);
  const [policyEnabled, setPolicyEnabled] = React.useState(true);
  const [policySeverity, setPolicySeverity] = React.useState<AlertSeverity>('high');
  const [policyAlertTypeKey, setPolicyAlertTypeKey] = React.useState('watchlist_match');
  const [policyScope, setPolicyScope] = React.useState<AlertTypeScope | undefined>();
  const [policyTimezone, setPolicyTimezone] = React.useState('UTC');
  const [policyStart, setPolicyStart] = React.useState('00:00');
  const [policyEnd, setPolicyEnd] = React.useState('23:59');
  const [policyDays, setPolicyDays] = React.useState<WeekdayNumber[]>(WATCHLIST_POLICY_DAYS);
  const [policyTags, setPolicyTags] = React.useState('');
  const [policyWhatsapp, setPolicyWhatsapp] = React.useState<string[]>([]);
  const [policyEmail, setPolicyEmail] = React.useState<string[]>([]);
  const [policyThresholdLow, setPolicyThresholdLow] = React.useState('');
  const [policyThresholdMedium, setPolicyThresholdMedium] = React.useState('');
  const [policyThresholdHigh, setPolicyThresholdHigh] = React.useState('');
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editorPerson, setEditorPerson] = React.useState<WatchlistPerson | null>(null);
  const editorMode = editorPerson ? 'edit' : 'create';
  const [editorSaving, setEditorSaving] = React.useState(false);
  const [deleteTarget, setDeleteTarget] = React.useState<WatchlistPerson | null>(null);
  const [watchlistQuery, setWatchlistQuery] = React.useState('');
  const [watchlistScope, setWatchlistScope] = React.useState('all');
  const [recipientOptions, setRecipientOptions] = React.useState<WatchlistRecipientOption[]>([]);
  // An empty recipient list has two very different meanings. Without this flag a failed load
  // reads as "nobody is configured" AND marks every already-saved recipient as missing, which
  // offers the operator a Remove button for recipients that are in fact working.
  const [recipientsUnavailable, setRecipientsUnavailable] = React.useState(false);

  React.useEffect(() => {
    if (!canConfigureAlerting) {
      setRecipientOptions([]);
      setRecipientsUnavailable(false);
      return;
    }
    let cancelled = false;
    void requestJson<{ recipients?: unknown }>('/web-api/alerts/notification-routing')
      .then((payload) => {
        if (!cancelled) {
          setRecipientOptions(normalizeRecipientOptions(payload.recipients));
          setRecipientsUnavailable(false);
        }
      })
      .catch((recipientError) => {
        if (!cancelled) {
          setRecipientOptions([]);
          setRecipientsUnavailable(true);
          console.warn('Watchlist notification recipients load failed', recipientError);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canConfigureAlerting]);

  React.useEffect(() => {
    if (!watchlistReadable || typeof window === 'undefined') return;
    return startWatchlistVisibleRefresh({
      refresh: refetch,
      environment: {
        isVisible: () => document.visibilityState === 'visible',
        isOnline: () => window.navigator.onLine,
        schedule: (callback, delayMs) => window.setTimeout(callback, delayMs),
        cancel: (timer) => window.clearTimeout(timer),
        subscribeVisibility: (callback) => {
          document.addEventListener('visibilitychange', callback);
          return () => document.removeEventListener('visibilitychange', callback);
        },
        subscribeOnline: (callback) => {
          window.addEventListener('online', callback);
          return () => window.removeEventListener('online', callback);
        },
      },
    });
  }, [refetch, watchlistReadable]);
  React.useEffect(() => {
    const requestedPersonId = searchParams?.get('personId')?.trim();
    if (!requestedPersonId || !people.some((person) => person.id === requestedPersonId)) {
      return;
    }
    setSelectedPersonId(requestedPersonId);
    setPersonContextId(requestedPersonId);
  }, [people, searchParams]);

  React.useEffect(() => {
    if (accessLoading) {
      return;
    }
    if (watchlistReadable || !redirectRoute) {
      return;
    }
    router.replace(redirectRoute);
  }, [accessLoading, redirectRoute, router, watchlistReadable]);

  React.useEffect(() => {
    if (!watchlistReadable) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        setPolicyLoading(true);
        const response = await requestJson<WatchlistAlertPolicyResponse>(
          '/web-api/watchlist/alert-policy',
        );
        if (cancelled) return;
        const policy = response.data;
        if (!policy) return;
        const firstWindow = policy.schedule?.windows?.[0];
        setPolicyEnabled(policy.enabled);
        setPolicySeverity((policy.severity ?? policy.defaultSeverity) as AlertSeverity);
        setPolicyAlertTypeKey(policy.alertTypeKey ?? 'watchlist_match');
        setPolicyScope(policy.scope);
        setPolicyTimezone(policy.schedule?.timezone ?? 'UTC');
        setPolicyStart(firstWindow?.start ?? '00:00');
        setPolicyEnd(firstWindow?.end ?? '23:59');
        setPolicyDays(normalizeWatchlistPolicyDays(firstWindow?.days));
        setPolicyTags(joinCommaList(policy.alertTags));
        setPolicyWhatsapp(policy.notifications?.whatsapp ?? []);
        setPolicyEmail(policy.notifications?.email ?? []);
        setPolicyThresholdLow(policy.thresholds?.low?.toString() ?? '');
        setPolicyThresholdMedium(policy.thresholds?.medium?.toString() ?? '');
        setPolicyThresholdHigh(policy.thresholds?.high?.toString() ?? '');
      } catch (fetchError) {
        if (!cancelled) {
          console.warn('Watchlist alert policy load failed', fetchError);
        }
      } finally {
        if (!cancelled) {
          setPolicyLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [watchlistReadable]);

  const personById = React.useMemo(
    () => new Map(people.map((person) => [person.id, person] as const)),
    [people],
  );
  const recentMatches = React.useMemo(
    () => [...matches].sort((left, right) => Date.parse(right.ts) - Date.parse(left.ts)),
    [matches],
  );
  const matchById = React.useMemo(
    () => new Map(recentMatches.map((match) => [match.id, match] as const)),
    [recentMatches],
  );

  const latestMatchByPerson = React.useMemo(() => {
    const latest = new Map<string, WatchlistMatch>();
    for (const match of recentMatches) {
      if (!latest.has(match.personId)) {
        latest.set(match.personId, match);
      }
    }
    return latest;
  }, [recentMatches]);

  const contextPerson = personContextId ? (personById.get(personContextId) ?? null) : null;
  const contextMatch = matchContextId ? (matchById.get(matchContextId) ?? null) : null;
  const contextMatchPerson = contextMatch ? (personById.get(contextMatch.personId) ?? null) : null;
  const totalPeople = summary?.total ?? people.length;
  const activePeople = summary?.active ?? people.filter((person) => person.enabled).length;
  const flaggedToday = requestSiteId ? matches.filter((match) => Date.parse(match.ts) >= new Date().setHours(0, 0, 0, 0)).length : summary?.flaggedToday ?? matches.length;
  const highConfidenceMatches = React.useMemo(
    () =>
      matches.filter((match) => typeof match.similarity === 'number' && match.similarity >= 0.9)
        .length,
    [matches],
  );
  const visiblePeople = React.useMemo(() => {
    const query = watchlistQuery.trim().toLowerCase();
    return people.filter((person) => {
      if (watchlistScope === 'active' && !person.enabled) return false;
      if (watchlistScope === 'high' && person.riskLevel !== 'high') return false;
      if (!query) return true;
      return (
        person.name.toLowerCase().includes(query) ||
        person.riskLevel.toLowerCase().includes(query) ||
        (person.notes ?? '').toLowerCase().includes(query) ||
        (person.tags ?? []).some((tag) => tag.toLowerCase().includes(query))
      );
    });
  }, [people, watchlistQuery, watchlistScope]);
  const visibleRecentMatches = React.useMemo(() => {
    const query = watchlistQuery.trim().toLowerCase();
    return recentMatches.filter((match) => {
      if (selectedPersonId && match.personId !== selectedPersonId) return false;
      if (!query) return true;
      const person = personById.get(match.personId);
      return (
        (person?.name ?? match.personId).toLowerCase().includes(query) ||
        match.cameraName.toLowerCase().includes(query) ||
        (match.site ?? '').toLowerCase().includes(query)
      );
    });
  }, [personById, recentMatches, selectedPersonId, watchlistQuery]);

  if (!accessLoading && !watchlistReadable) {
    return (
      <MenuRouteGate menuId="watchlist">
        <AccessDeniedState
          title={t('accessDenied.title')}
          message={t('accessDenied.message')}
          actionLabel={t('accessDenied.action')}
          actionHref={redirectRoute ?? '/'}
        />
      </MenuRouteGate>
    );
  }

  const openCreate = () => {
    personReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditorPerson(null);
    setEditorOpen(true);
  };

  const openEdit = (person: WatchlistPerson) => {
    personFocusTransferRef.current = true;
    setPersonContextId(null);
    setSelectedPersonId(person.id);
    // Keep the form's starting values stable while the Watchlist refreshes in the background.
    setEditorPerson(person);
    setEditorOpen(true);
  };

  const handleCreateOrUpdate = async (values: WatchlistEditorSubmitValues) => {
    try {
      setEditorSaving(true);
      if (!editorPerson) {
        const response = await requestJson<{ data: WatchlistPerson }>('/web-api/watchlist', {
          method: 'POST',
          body: JSON.stringify({
            name: values.name,
            riskLevel: values.riskLevel,
            enabled: values.enabled,
            similarityThreshold: values.similarityThreshold,
            notes: values.notes,
            tags: values.tags,
            alertPolicy: values.alertPolicy,
            faces: values.newFaces.map((face) => ({
              id: face.id,
              label: face.label,
              dataUrl: face.dataUrl,
            })),
          }),
        });
        setSelectedPersonId(response.data.id);
        setPersonContextId(response.data.id);
        toast({
          title: t('toasts.created.title'),
          description: t('toasts.created.description', { name: response.data.name }),
        });
      } else {
        const response = await requestJson<{ data: WatchlistPerson }>(
          `/web-api/watchlist/${encodeURIComponent(editorPerson.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              name: values.name,
              riskLevel: values.riskLevel,
              enabled: values.enabled,
              similarityThreshold: values.similarityThreshold,
              notes: values.notes,
              tags: values.tags,
              alertPolicy: values.alertPolicy,
              facesToAdd: values.newFaces.length
                ? values.newFaces.map((face) => ({
                    id: face.id,
                    label: face.label,
                    dataUrl: face.dataUrl,
                  }))
                : undefined,
              faceIdsToRemove: values.removedFaceIds.length ? values.removedFaceIds : undefined,
            }),
          },
        );
        setSelectedPersonId(response.data.id);
        setPersonContextId(response.data.id);
        toast({
          title: t('toasts.updated.title'),
          description: t('toasts.updated.description', { name: response.data.name }),
        });
      }
      await refetch();
      setEditorOpen(false);
    } catch (saveError) {
      toast({
        title:
          editorMode === 'create' ? t('toasts.createFailed.title') : t('toasts.updateFailed.title'),
        description: plainErrorText(saveError, t('errors.unknown')),
        variant: 'destructive',
      });
    } finally {
      setEditorSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      setEditorSaving(true);
      await requestJson<{ deleted: boolean }>(
        `/web-api/watchlist/${encodeURIComponent(deleteTarget.id)}`,
        { method: 'DELETE' },
      );
      toast({
        title: t('toasts.deleted.title'),
        description: t('toasts.deleted.description', { name: deleteTarget.name }),
      });
      if (selectedPersonId === deleteTarget.id) {
        setSelectedPersonId(null);
      }
      if (personContextId === deleteTarget.id) {
        setPersonContextId(null);
      }
      setDeleteTarget(null);
      await refetch();
    } catch (deleteError) {
      toast({
        title: t('toasts.deleteFailed.title'),
        description: plainErrorText(deleteError, t('errors.unknown')),
        variant: 'destructive',
      });
    } finally {
      setEditorSaving(false);
    }
  };

  const savePolicy = async () => {
    try {
      setPolicySaving(true);
      const alertTags = splitCommaList(policyTags);
      await requestJson('/web-api/watchlist/alert-policy', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: policyEnabled,
          defaultSeverity: policySeverity,
          severity: policySeverity,
          alertTypeKey: policyAlertTypeKey.trim() || 'watchlist_match',
          scope: policyScope,
          schedule: {
            timezone: policyTimezone.trim() || 'UTC',
            windows: [
              {
                days: normalizeWatchlistPolicyDays(policyDays),
                start: policyStart,
                end: policyEnd,
              },
            ],
          },
          alertTags: alertTags.length ? alertTags : undefined,
          notifications: {
            whatsapp: policyWhatsapp,
            email: policyEmail,
          },
          thresholds: {
            low: policyThresholdLow ? Number(policyThresholdLow) : undefined,
            medium: policyThresholdMedium ? Number(policyThresholdMedium) : undefined,
            high: policyThresholdHigh ? Number(policyThresholdHigh) : undefined,
          },
        }),
      });
      toast({
        title: t('toasts.policySaved.title'),
        description: t('toasts.policySaved.description'),
      });
      setPolicyOpen(false);
    } catch (saveError) {
      toast({
        title: t('toasts.policyFailed.title'),
        description: plainErrorText(saveError, t('errors.unknown')),
        variant: 'destructive',
      });
    } finally {
      setPolicySaving(false);
    }
  };

  const openForensicsForPerson = (personId: string) => {
    router.push(`/forensics?personId=${encodeURIComponent(personId)}`);
  };

  return (
    <MenuRouteGate menuId="watchlist">
      <div className="space-y-4 p-3 md:p-5">
        <div className="flex flex-col gap-3 border-b pb-3 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <h1 ref={workspaceHeadingRef} tabIndex={-1} className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
            <p className="text-muted-foreground text-sm">{t('description')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              {t('actions.refresh')}
            </Button>
            {canConfigureAlerting ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPolicyOpen(true)}
                data-testid="watchlist-alert-policy-entry"
              >
                {t('actions.alertPolicy')}
              </Button>
            ) : null}
            {canManageWatchlist ? (
              <Button size="sm" onClick={openCreate}>
                {t('actions.addPerson')}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="bg-card text-card-foreground grid overflow-hidden rounded-lg border shadow-sm sm:grid-cols-4">
          {[
            [t('stats.people'), totalPeople],
            [t('stats.active'), activePeople],
            [t('stats.liveMatches'), flaggedToday],
            [t('stats.highConfidence'), highConfidenceMatches],
          ].map(([label, value]) => (
            <div
              key={label}
              className="border-b p-3 text-center last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0"
            >
              <div className="text-xl font-semibold leading-none">{value}</div>
              <div className="text-muted-foreground mt-1 text-[11px] font-medium">{label}</div>
            </div>
          ))}
        </div>

        <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_190px]">
          <Input
            value={watchlistQuery}
            onChange={(event) => setWatchlistQuery(event.target.value)}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            className="h-9"
          />
          <Select value={watchlistScope} onValueChange={setWatchlistScope}>
            <SelectTrigger className="h-9">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('filters.all')}</SelectItem>
              <SelectItem value="active">{t('filters.active')}</SelectItem>
              <SelectItem value="high">{t('filters.highRisk')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {error ? (
          <div className="border-destructive/30 bg-destructive/5 text-destructive rounded-lg border p-3 text-sm">
            {plainErrorText(error, t('errors.loadFailed'))}
          </div>
        ) : null}

        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section
            data-testid="watchlist-people-section"
            className="bg-card text-card-foreground overflow-hidden rounded-lg border shadow-sm"
          >
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold">{t('people.title')}</h2>
                <Badge variant="outline">{visiblePeople.length}</Badge>
              </div>
            </div>
            <div className="bg-muted/25 text-muted-foreground hidden grid-cols-[minmax(180px,1.45fr)_minmax(120px,1fr)_80px_88px_100px_40px] gap-3 border-b px-4 py-2 text-[11px] font-semibold uppercase md:grid">
              <span>{t('people.columns.name')}</span>
              <span>{t('people.columns.watchlist')}</span>
              <span>{t('people.columns.risk')}</span>
              <span>{t('people.columns.status')}</span>
              <span>{t('people.columns.lastSeen')}</span>
              <span></span>
            </div>
            <div className="divide-y">
              {loading ? (
                <p className="text-muted-foreground p-4 text-sm">{t('people.loading')}</p>
              ) : null}
              {!loading && people.length === 0 ? (
                <div className="text-muted-foreground p-4 text-sm">
                  {t('people.empty')}
                  {canManageWatchlist ? (
                    <div className="mt-3">
                      <Button size="sm" onClick={openCreate}>
                        {t('actions.addFirstPerson')}
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {!loading && people.length > 0 && visiblePeople.length === 0 ? (
                <p className="text-muted-foreground p-4 text-sm">{t('people.noMatches')}</p>
              ) : null}
              {visiblePeople.map((person) => {
                const latestMatch = latestMatchByPerson.get(person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => {
                      setSelectedPersonId((current) => (current === person.id ? null : person.id));
                    }}
                    data-testid={`watchlist-person-row-${person.id}`}
                    className="hover:bg-muted/35 focus-visible:ring-ring grid w-full gap-2 px-4 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 md:grid-cols-[minmax(180px,1.45fr)_minmax(120px,1fr)_80px_88px_100px_40px] md:items-center"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <PersonAvatar person={person} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{person.name}</p>
                        <p className="text-muted-foreground truncate text-xs">
                          {latestMatch
                            ? `${formatTimestamp(latestMatch.ts, t('defaults.never'))} · ${latestMatch.cameraName}`
                            : t('people.noRecentLiveMatch')}
                        </p>
                      </div>
                    </div>
                    <p className="truncate text-sm">
                      {person.tags?.length
                        ? person.tags.join(', ')
                        : t('defaults.defaultWatchlist')}
                    </p>
                    <Badge className="w-fit" variant={severityTone(person.riskLevel)}>
                      {t(riskKey(person.riskLevel))}
                    </Badge>
                    <Badge className="w-fit" variant={person.enabled ? 'outline' : 'secondary'}>
                      {person.enabled ? t('status.enabled') : t('status.disabled')}
                    </Badge>
                    <div className="text-muted-foreground text-sm">
                      {formatTimestamp(person.lastSeenAt, t('defaults.never'))}
                      <span className="block text-xs">
                        {t('people.sightings', { count: person.matchCount ?? 0 })}
                      </span>
                    </div>
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label={t('people.detailsAria', { name: person.name })}
                      className="text-muted-foreground hover:text-foreground rounded px-2 py-1 md:justify-self-end"
                      onClick={(event) => {
                        event.stopPropagation();
                        personReturnFocusRef.current = event.currentTarget;
                        setPersonContextId(person.id);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          event.stopPropagation();
                          personReturnFocusRef.current = event.currentTarget;
                          setPersonContextId(person.id);
                        }
                      }}
                    >
                      ...
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section
            data-testid="watchlist-matches-section"
            className="bg-card text-card-foreground overflow-hidden rounded-lg border shadow-sm"
          >
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold">{t('matches.title')}</h2>
                <Badge variant="outline">{visibleRecentMatches.length}</Badge>
              </div>
            </div>
            <div className="bg-muted/25 text-muted-foreground hidden grid-cols-[74px_minmax(150px,1fr)_minmax(130px,1fr)_70px_86px_40px] gap-3 border-b px-4 py-2 text-[11px] font-semibold uppercase md:grid">
              <span>{t('matches.columns.time')}</span>
              <span>{t('matches.columns.person')}</span>
              <span>{t('fields.cameraSource')}</span>
              <span>{t('matches.columns.type')}</span>
              <span>{t('matches.columns.confidence')}</span>
              <span></span>
            </div>
            <div className="divide-y">
              {visibleRecentMatches.length === 0 ? (
                <div className="text-muted-foreground p-4 text-sm">{t('matches.empty')}</div>
              ) : null}
              {visibleRecentMatches.map((match) => {
                const person = personById.get(match.personId);
                return (
                  <button
                    key={match.id}
                    type="button"
                    onClick={() => setMatchContextId(match.id)}
                    data-testid={`watchlist-match-row-${match.id}`}
                    className="hover:bg-muted/35 focus-visible:ring-ring grid w-full gap-2 px-4 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 md:grid-cols-[74px_minmax(150px,1fr)_minmax(130px,1fr)_70px_86px_40px] md:items-center"
                  >
                    <div className="text-sm font-medium">{formatTimestamp(match.ts, t('defaults.never'))}</div>
                    <div className="flex min-w-0 items-center gap-2">
                      {person ? <PersonAvatar person={person} /> : null}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {person?.name ?? t('matches.unknownPerson')}
                        </p>
                        <p className="text-muted-foreground truncate text-xs">
                          {person?.tags?.length
                            ? person.tags.join(', ')
                            : t('defaults.defaultWatchlist')}
                        </p>
                      </div>
                    </div>
                    <p className="truncate text-sm">
                      {match.cameraName}
                      <span className="text-muted-foreground block text-xs">
                        {match.site || t('defaults.siteNotAvailable')}
                      </span>
                    </p>
                    <span className="text-muted-foreground text-sm">{t('matches.face')}</span>
                    <div className="flex items-center gap-2">
                      <Badge variant="outline">
                        {formatConfidence(match.matchScore ?? match.similarity) ??
                          t('defaults.notScored')}
                      </Badge>
                      {match.ackedAt ? (
                        <Badge variant="secondary">{t('status.acked')}</Badge>
                      ) : (
                        <Badge>{t('status.new')}</Badge>
                      )}
                    </div>
                    <span className="text-muted-foreground md:justify-self-end" aria-hidden>
                      ...
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {contextPerson && !compactContextSurface ? (
          <Dialog
            open={Boolean(contextPerson)}
            onOpenChange={(open) => !open && setPersonContextId(null)}
          >
            <DialogContent
              data-testid="watchlist-person-context"
              data-layout="desktop-dialog"
              onCloseAutoFocus={closePersonFocus}
              className="gap-0 p-0 sm:max-w-[380px]"
            >
              <DialogHeader className="border-b p-4">
                <DialogTitle>{t('personDetails.title')}</DialogTitle>
                <DialogDescription>{t('personDetails.description')}</DialogDescription>
              </DialogHeader>
              <PersonContextContent
                person={contextPerson}
                canManageWatchlist={canManageWatchlist}
                canDeleteWatchlist={canDeleteWatchlist}
                canConfigureAlerting={canConfigureAlerting}
                canRunForensics={canRunForensics}
                onEdit={() => openEdit(contextPerson)}
                onDelete={() => {
                  setDeleteTarget(contextPerson);
                  setPersonContextId(null);
                }}
                onAlertPolicy={() => setPolicyOpen(true)}
                onRunForensics={() => openForensicsForPerson(contextPerson.id)}
              />
            </DialogContent>
          </Dialog>
        ) : null}

        {contextPerson && compactContextSurface ? (
          <Drawer
            open={Boolean(contextPerson)}
            onOpenChange={(open) => !open && setPersonContextId(null)}
          >
            <DrawerContent
              side="bottom"
              data-testid="watchlist-person-context"
              data-layout="bottom-sheet"
              onCloseAutoFocus={closePersonFocus}
              className="max-h-[85vh] overflow-y-auto"
            >
              <DrawerHeader>
                <DrawerTitle>{t('personDetails.title')}</DrawerTitle>
                <DrawerDescription>{t('personDetails.description')}</DrawerDescription>
              </DrawerHeader>
              <PersonContextContent
                person={contextPerson}
                canManageWatchlist={canManageWatchlist}
                canDeleteWatchlist={canDeleteWatchlist}
                canConfigureAlerting={canConfigureAlerting}
                canRunForensics={canRunForensics}
                onEdit={() => openEdit(contextPerson)}
                onDelete={() => {
                  setDeleteTarget(contextPerson);
                  setPersonContextId(null);
                }}
                onAlertPolicy={() => setPolicyOpen(true)}
                onRunForensics={() => openForensicsForPerson(contextPerson.id)}
              />
            </DrawerContent>
          </Drawer>
        ) : null}

        {contextMatch ? (
          <Drawer
            open={Boolean(contextMatch)}
            onOpenChange={(open) => !open && setMatchContextId(null)}
          >
            <DrawerContent
              side={compactContextSurface ? 'bottom' : 'right'}
              data-testid="watchlist-match-context"
              data-layout={compactContextSurface ? 'bottom-sheet' : 'desktop-drawer'}
              className={
                compactContextSurface
                  ? 'max-h-[85vh] overflow-y-auto'
                  : 'overflow-y-auto sm:max-w-lg'
              }
            >
              <DrawerHeader>
                <DrawerTitle>{t('matchDetails.title')}</DrawerTitle>
                <DrawerDescription>{t('matchDetails.description')}</DrawerDescription>
              </DrawerHeader>
              <MatchContextContent
                match={contextMatch}
                person={contextMatchPerson}
                canRunForensics={canRunForensics}
                onOpenPerson={() => {
                  setMatchContextId(null);
                  setSelectedPersonId(contextMatch.personId);
                  setPersonContextId(contextMatch.personId);
                }}
                onRunForensics={() => openForensicsForPerson(contextMatch.personId)}
              />
            </DrawerContent>
          </Drawer>
        ) : null}

        <Dialog open={policyOpen} onOpenChange={setPolicyOpen}>
          <DialogContent className="max-h-[min(92vh,760px)] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{t('policy.title')}</DialogTitle>
              <DialogDescription>{t('policy.description')}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="watchlist-policy-enabled">{t('policy.enabled')}</Label>
                <Select
                  value={policyEnabled ? 'enabled' : 'disabled'}
                  onValueChange={(value) => setPolicyEnabled(value === 'enabled')}
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                >
                  <SelectTrigger id="watchlist-policy-enabled">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="enabled">{t('status.enabled')}</SelectItem>
                    <SelectItem value="disabled">{t('status.disabled')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="watchlist-policy-severity">{t('policy.defaultSeverity')}</Label>
                <Select
                  value={policySeverity}
                  onValueChange={(value) => setPolicySeverity(value as AlertSeverity)}
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                >
                  <SelectTrigger id="watchlist-policy-severity">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">{t('risk.low')}</SelectItem>
                    <SelectItem value="medium">{t('risk.medium')}</SelectItem>
                    <SelectItem value="high">{t('risk.high')}</SelectItem>
                    <SelectItem value="critical">{t('risk.critical')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="watchlist-policy-alert-type">{t('policy.alertTypeKey')}</Label>
                <Input
                  id="watchlist-policy-alert-type"
                  value={policyAlertTypeKey}
                  onChange={(event) => setPolicyAlertTypeKey(event.target.value)}
                  placeholder="watchlist_match"
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="watchlist-policy-tags">{t('policy.alertTags')}</Label>
                <Input
                  id="watchlist-policy-tags"
                  value={policyTags}
                  onChange={(event) => setPolicyTags(event.target.value)}
                  placeholder={t('policy.alertTagsPlaceholder')}
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>{t('policy.severityThresholds')}</Label>
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="watchlist-policy-threshold-low" className="text-xs">
                      {t('policy.severityLow')}
                    </Label>
                    <Input
                      id="watchlist-policy-threshold-low"
                      type="number"
                      step="0.01"
                      min="0.1"
                      max="0.99"
                      value={policyThresholdLow}
                      onChange={(event) => setPolicyThresholdLow(event.target.value)}
                      placeholder={t('policy.thresholdPlaceholderLow')}
                      disabled={!canConfigureAlerting || policyLoading || policySaving}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="watchlist-policy-threshold-medium" className="text-xs">
                      {t('policy.severityMedium')}
                    </Label>
                    <Input
                      id="watchlist-policy-threshold-medium"
                      type="number"
                      step="0.01"
                      min="0.1"
                      max="0.99"
                      value={policyThresholdMedium}
                      onChange={(event) => setPolicyThresholdMedium(event.target.value)}
                      placeholder={t('policy.thresholdPlaceholderMedium')}
                      disabled={!canConfigureAlerting || policyLoading || policySaving}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="watchlist-policy-threshold-high" className="text-xs">
                      {t('policy.severityHigh')}
                    </Label>
                    <Input
                      id="watchlist-policy-threshold-high"
                      type="number"
                      step="0.01"
                      min="0.1"
                      max="0.99"
                      value={policyThresholdHigh}
                      onChange={(event) => setPolicyThresholdHigh(event.target.value)}
                      placeholder={t('policy.thresholdPlaceholderHigh')}
                      disabled={!canConfigureAlerting || policyLoading || policySaving}
                    />
                  </div>
                </div>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <AlertScopePicker
                  scope={policyScope}
                  onChange={setPolicyScope}
                  sites={sites}
                  agents={agents}
                  cameras={inventoryCameras}
                  label={t('policy.cameraScope')}
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                  testId="watchlist-policy-scope"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="watchlist-policy-timezone">{t('policy.timezone')}</Label>
                <Input
                  id="watchlist-policy-timezone"
                  value={policyTimezone}
                  onChange={(event) => setPolicyTimezone(event.target.value)}
                  placeholder={t('policy.timezonePlaceholder')}
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <WeekdaySelector
                  label={t('policy.activeDays')}
                  selectedDays={policyDays}
                  onChange={setPolicyDays}
                  disabled={!canConfigureAlerting || policyLoading || policySaving}
                  testId="watchlist-policy-days"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="watchlist-policy-start">{t('policy.activeStart')}</Label>
                  <Input
                    id="watchlist-policy-start"
                    type="time"
                    value={policyStart}
                    onChange={(event) => setPolicyStart(event.target.value)}
                    disabled={!canConfigureAlerting || policyLoading || policySaving}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="watchlist-policy-end">{t('policy.activeEnd')}</Label>
                  <Input
                    id="watchlist-policy-end"
                    type="time"
                    value={policyEnd}
                    onChange={(event) => setPolicyEnd(event.target.value)}
                    disabled={!canConfigureAlerting || policyLoading || policySaving}
                  />
                </div>
              </div>
              {(['whatsapp', 'email'] as const).map((channel) => {
                const options = recipientOptions.filter((option) => option.channel === channel);
                const selected = channel === 'whatsapp' ? policyWhatsapp : policyEmail;
                const setSelected = channel === 'whatsapp' ? setPolicyWhatsapp : setPolicyEmail;
                const toggle = (contact: string) =>
                  setSelected((current) =>
                    current.some((entry) => sameRecipientContact(channel, entry, contact))
                      ? current.filter((entry) => !sameRecipientContact(channel, entry, contact))
                      : [...current, contact],
                  );
                const broken = recipientsUnavailable
                  ? []
                  : selected.filter(
                      (entry) =>
                        !options.some((option) =>
                          sameRecipientContact(channel, entry, option.contact),
                        ),
                    );
                return (
                  <fieldset
                    key={channel}
                    className="space-y-2 rounded-lg border p-3"
                    data-testid={`watchlist-policy-${channel}`}
                  >
                    <legend className="px-1 text-sm font-medium">
                      {channel === 'whatsapp'
                        ? t('policy.whatsappRecipients')
                        : t('policy.emailRecipients')}
                    </legend>
                    {options.length ? (
                      options.map((option) => (
                        <label key={option.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            checked={selected.some((entry) =>
                              sameRecipientContact(channel, entry, option.contact),
                            )}
                            onChange={() => toggle(option.contact)}
                            disabled={!canConfigureAlerting || policyLoading || policySaving}
                          />
                          <span>{option.label}</span>
                          <span className="text-muted-foreground text-xs">{option.contact}</span>
                        </label>
                      ))
                    ) : (
                      <p className="text-muted-foreground text-xs">
                        {recipientsUnavailable
                          ? t('policy.recipientsUnavailable')
                          : t('policy.noRecipients')}
                      </p>
                    )}
                    {broken.map((contact) => (
                      <div
                        key={contact}
                        className="flex items-center justify-between rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs"
                      >
                        <span>
                          {contact} — {t('policy.missingRecipient')}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setSelected((current) => current.filter((entry) => entry !== contact))
                          }
                          disabled={!canConfigureAlerting || policyLoading || policySaving}
                        >
                          {t('policy.removeRecipient')}
                        </Button>
                      </div>
                    ))}
                  </fieldset>
                );
              })}
              <Button
                className="sm:col-span-2 sm:w-fit"
                onClick={() => void savePolicy()}
                disabled={!canConfigureAlerting || policyLoading || policySaving}
              >
                {policySaving ? t('policy.saving') : t('policy.save')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <WatchlistPersonEditorSheet
          open={editorOpen}
          mode={editorMode}
          person={editorPerson}
          saving={editorSaving}
          canManage={canManageWatchlist}
          onOpenChange={(open) => {
            setEditorOpen(open);
            if (!open) {
              setEditorPerson(null);
            }
          }}
          onSubmit={handleCreateOrUpdate}
          onCloseAutoFocus={restorePersonFocus}
          scopeOptions={{ sites, agents, cameras: inventoryCameras }}
          recipientOptions={recipientOptions}
          recipientsUnavailable={recipientsUnavailable}
        />

        <Dialog
          open={deleteTarget !== null}
          onOpenChange={(open) => !open && setDeleteTarget(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('deleteDialog.title')}</DialogTitle>
              <DialogDescription>
                {t('deleteDialog.description', {
                  name: deleteTarget?.name ?? t('deleteDialog.selectedPerson'),
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setDeleteTarget(null)}
                disabled={editorSaving}
              >
                {t('actions.cancel')}
              </Button>
              <Button
                variant="destructive"
                onClick={() => void handleDelete()}
                disabled={editorSaving}
              >
                {editorSaving ? t('deleteDialog.deleting') : t('deleteDialog.deletePerson')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </MenuRouteGate>
  );
}
