'use client';

import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';

import { FormEvent, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { reportArtifactHistoryResponseSchema, reportArtifactMetadataSchema,
  type ReportArtifactMetadata } from '@veyviz/contracts/dist/report-artifact-access';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useSites } from '@/hooks/use-mock-data';
import { Link } from '@/i18n/navigation';
import {
  customerDeliveryState,
  customerRecipientLabel,
  type CustomerDeliveryState,
  type DeliveryProof,
} from '@/lib/delivery-truth';
import {
  pollDashboardReportDelivery,
  resolveReportDeliveryVerdict,
  resolveReportInitialDelivery,
} from '@/lib/report-delivery-status';
import { useToast } from '@/hooks/use-toast';
import { buildReportPageRequest, buildReportScopeLink, normalizeReportTimezoneInput } from '@/lib/report-run';
import { recoverSavedReportRun } from '@/lib/report-run-recovery';
import { populateBrowserReport, supportsBrowserReportAi, type BrowserReportStatus } from '@/lib/report-browser-summary';
import { ReportBrowserControl } from '@/components/report-browser-control';
import { compareReportModels, reportPdfBytes, type ReportModelComparison, type ReportComparisonVariant } from '@/lib/report-model-comparison';
import { REPORT_MODELS } from '@/lib/report-model-assets';
import {
  REPORT_EXECUTE_ACCESS,
  REPORT_SUMMARY_ACCESS,
  REPORT_TEMPLATE_ACCESS,
  REPORTS_NAV_ACCESS,
  canFetchProtectedFrontendData,
  hasAccess,
} from '@/lib/access-control';

type ReportPayload = {
  timezone?: string;
  windowMs?: number;
  site?: string;
  email?: boolean;
  idempotencyKey?: string;
};

function ReportComparisonDocument({ variant, label }: { variant: ReportComparisonVariant; label: string }) {
  const [pdfUrl, setPdfUrl] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([reportPdfBytes(variant.pdfBase64)], { type: 'application/pdf' }));
    setPdfUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [variant]);
  return <div className="space-y-2 rounded-md border p-3" data-testid={`report-comparison-${variant.kind}`}>
    <h4 className="font-medium">{label}</h4>
    <div className="flex flex-wrap gap-4">
      <a className="underline" href={pdfUrl} download={variant.filename} aria-disabled={!pdfUrl}>{label} PDF ↓</a>
      <a className="underline" href={pdfUrl} target="_blank" rel="noopener noreferrer" aria-disabled={!pdfUrl}>{label} PDF ↗</a>
    </div>
    <details><summary className="cursor-pointer">{label} HTML</summary>
      <iframe title={`${label} HTML`} srcDoc={variant.html} sandbox="" className="h-[36rem] w-full bg-white" />
    </details>
    <p className="break-all font-mono text-xs text-muted-foreground" aria-label="PDF SHA-256">SHA-256: {variant.sha256}</p>
  </div>;
}

/**
 * Only sentences this screen wrote itself are ever shown to a customer. Anything else that reaches
 * a catch block — a network fault, an error page from further in that is not JSON — carries wording
 * nobody wrote for a reader, so it is replaced by the plain sentence for what the person was doing.
 */
const OWN_MESSAGE = 'reports.page';

function ownError(message: string) {
  return Object.assign(new Error(message), { cause: OWN_MESSAGE });
}

function readableError(reason: unknown) {
  return reason instanceof Error && reason.cause === OWN_MESSAGE ? reason.message : null;
}

/** Where the report itself has got to, in the words a customer reads. */
const PROGRESS_KEYS: Record<string, string> = {
  checking: 'stateCheckingRun',
  queued: 'stateWaitingToStart',
  generating: 'stateGenerating',
  generated: 'stateReady',
  submitting: 'stateSending',
  submitted: 'stateSentAwaitingConfirmation',
  delivered: 'stateArrived',
  test_only: 'stateTestOnly',
  test_mode: 'stateTestOnly',
  retrying: 'stateTryingAgain',
  failed: 'stateCouldNotSend',
};

/** The same words, for one recipient's copy of the report. */
const DELIVERY_KEYS: Record<CustomerDeliveryState, string> = {
  test_only: 'stateTestOnly',
  queued: 'stateWaitingToSend',
  sending: 'stateSending',
  submitted: 'stateSentAwaitingConfirmation',
  delivered: 'stateArrived',
  read: 'stateOpened',
  retrying: 'stateTryingAgain',
  failed: 'stateCouldNotSend',
  unknown: 'stateUnknown',
};

type ReportEmailRecipientsState = 'checking' | 'available' | 'missing' | 'unavailable';
const REPORT_EMAIL_RECIPIENT_STATUS_KEYS = {
  checking: 'emailRecipientsChecking',
  available: 'emailRecipientsAvailable',
  missing: 'emailRecipientsMissing',
  unavailable: 'emailRecipientsUnavailable',
} as const;

async function checkReportEmailRecipients(
  site: string,
  scope: string | null,
  signal?: AbortSignal,
): Promise<Exclude<ReportEmailRecipientsState, 'checking'>> {
  try {
    const response = await authenticatedFetch(scope, '/web-api/reports/recipients', {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) return 'unavailable';

    const payload = (await response.json()) as { emails?: unknown; delivery?: { email?: {
      enabled?: boolean; recipientSites?: {email: string; siteIds: string[]}[];
    } } };
    const selected = site.trim();
    return selected !== '' && selected !== 'all' && payload.delivery?.email?.enabled === true &&
      Array.isArray(payload.emails) && Array.isArray(payload.delivery.email.recipientSites) &&
      payload.emails.some(email => typeof email === 'string' &&
        payload.delivery!.email!.recipientSites!.some(row => row.email === email.trim().toLowerCase() &&
          Array.isArray(row.siteIds) && row.siteIds.includes(selected)))
      ? 'available'
      : 'missing';
  } catch {
    return 'unavailable';
  }
}

function ReportsInner() {
  const t = useTranslations('reports.page');
  const tScope = useTranslations('analytics.page.incidentPeriod');
  const locale = useLocale();
  const { toast } = useToast();
  const { data: session, status } = useSession();
  const authenticatedScope = useAuthenticatedScope();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessReports = hasAccess(access, REPORTS_NAV_ACCESS);
  const { siteId, requestSiteId, ready: siteReady } = useGlobalSiteScope();
  const { sites, loading: sitesLoading, error: sitesError, stale: sitesStale } = useSites({ enabled: status === 'authenticated' && !accessLoading && canAccessReports });
  const selectedSite = sites.find(row => row.id === requestSiteId);
  const canRunReport = hasAccess(access, REPORT_EXECUTE_ACCESS) && selectedSite?.status !== 'archived';
  const canLoadSummary = hasAccess(access, REPORT_SUMMARY_ACCESS);
  const canOpenTemplate = hasAccess(access, REPORT_TEMPLATE_ACCESS);
  const canReadReportRecipients = canFetchProtectedFrontendData({
    status,
    accessLoading,
    access,
    matcher: { any: ['report.recipients.read'] },
  });
  const [windowMinutes, setWindowMinutes] = useState('60');
  const [timezone, setTimezone] = useState('');
  const site = requestSiteId ?? '';
  const scope = useMemo(() => ({ authenticatedScope, siteId, requestSiteId, siteReady, controller: new AbortController() }),
    [authenticatedScope, siteId, requestSiteId, siteReady]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [visibleScope, setVisibleScope] = useState(scope);
  const actionAbort = useRef<AbortController>();
  const browserAbort = useRef<AbortController>();
  const [browserEnabled, setBrowserEnabled] = useState(true);
  const [browserStatus, setBrowserStatus] = useState<BrowserReportStatus>('idle');
  const [sendEmail, setSendEmail] = useState(false);
  const [emailRecipientsState, setEmailRecipientsState] =
    useState<ReportEmailRecipientsState>('checking');
  const [loading, setLoading] = useState<'run' | 'summary' | null>(null);
  const actionFocus = useRef<HTMLButtonElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [jobState, setJobState] = useState<string | null>(null);
  const [lastRunMode, setLastRunMode] = useState<'run' | 'summary' | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryProof[] | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [trackDelivery, setTrackDelivery] = useState(false);
  const [hasDeliveryJobs, setHasDeliveryJobs] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const comparisonKey = useRef(idempotencyKey);
  comparisonKey.current = idempotencyKey;
  const comparisonAbort = useRef<AbortController>();
  const [comparison, setComparison] = useState<{ key: string; running: boolean; results: ReportModelComparison[]; failed?: boolean }>();
  const comparing = comparison?.key === idempotencyKey && comparison.running;
  const [history, setHistory] = useState<ReportArtifactMetadata[] | null>(null);
  const [historyUnavailable, setHistoryUnavailable] = useState(false);
  const [refreshingArtifact, setRefreshingArtifact] = useState<string | null>(null);
  const artifactAction = useRef<{ trigger: HTMLButtonElement; focusMoved: boolean } | null>(null);
  const [artifactStatuses, setArtifactStatuses] = useState<Record<string, 'checking' | 'available' | 'unavailable'>>({});
  const canReadHistory = canFetchProtectedFrontendData({status, accessLoading, access, matcher: REPORT_SUMMARY_ACCESS});

  // Reset during render so a new login/site never commits the previous report or PDF link.
  if (visibleScope !== scope) {
    setVisibleScope(scope);
    setIdempotencyKey(crypto.randomUUID());
    setSendEmail(false);
    setLoading(null);
    setBrowserStatus('idle');
    setError(null);
    setSummaryText(null);
    setReportId(null);
    setDeliveries(null);
    setJobState(null);
    setLastRunMode(null);
    setTrackDelivery(false);
    setHasDeliveryJobs(false);
    setHistory(null);
    setHistoryUnavailable(false);
    setArtifactStatuses({});
    setEmailRecipientsState('checking');
    actionFocus.current = null;
    artifactAction.current = null;
    setRefreshingArtifact(null);
  }
  useEffect(() => {
    if (scope.controller.signal.aborted) scope.controller = new AbortController();
    return () => {
      scope.controller.abort();
      actionAbort.current?.abort();
    };
  }, [scope]);
  useEffect(() => () => comparisonAbort.current?.abort(), [scope, idempotencyKey, canRunReport, canOpenTemplate]);
  useEffect(() => {
    if (loading) return;
    const trigger = actionFocus.current;
    actionFocus.current = null;
    if (document.activeElement === document.body) trigger?.focus();
  }, [loading]);

  useEffect(() => {
    const action = artifactAction.current;
    if (!action) return;
    if (refreshingArtifact) {
      const rememberFocusMove = (event: Event) => {
        if (event.target instanceof Node && !action.trigger.contains(event.target) &&
          (event.type === 'pointerdown' || event.target !== document.body)) action.focusMoved = true;
      };
      document.addEventListener('focusin', rememberFocusMove);
      document.addEventListener('pointerdown', rememberFocusMove);
      return () => {
        document.removeEventListener('focusin', rememberFocusMove);
        document.removeEventListener('pointerdown', rememberFocusMove);
      };
    }
    artifactAction.current = null;
    if (!action.focusMoved && document.activeElement === document.body &&
      action.trigger.isConnected && !action.trigger.disabled) action.trigger.focus();
  }, [refreshingArtifact]);

  useEffect(() => {
    setHistory(null);
    setHistoryUnavailable(false);
    setArtifactStatuses({});
    if (!authenticatedScope || !siteReady || !canReadHistory) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const historyUrl = `/web-api/reports/history?${new URLSearchParams({site: siteId})}`;
        const response = await authenticatedFetch(authenticatedScope, historyUrl, {signal: controller.signal, cache: 'no-store'});
        if (!response.ok) throw new Error();
        const result = reportArtifactHistoryResponseSchema.parse(await response.json());
        if (!controller.signal.aborted && scopeRef.current === scope) setHistory(result.data);
      } catch { if (!controller.signal.aborted && scopeRef.current === scope) setHistoryUnavailable(true); }
    })();
    return () => controller.abort();
  }, [authenticatedScope, siteReady, canReadHistory, reportId, scope, siteId, requestSiteId]);

  async function refreshArtifact(artifact: ReportArtifactMetadata, trigger: HTMLButtonElement) {
    if (!authenticatedScope || !siteReady || scopeRef.current !== scope || scope.controller.signal.aborted || !canReadHistory || refreshingArtifact || artifactAction.current) return;
    const action = { trigger, focusMoved: false };
    artifactAction.current = action;
    setRefreshingArtifact(artifact.reportId);
    setArtifactStatuses(previous => ({...previous, [artifact.reportId]: 'checking'}));
    const requestedScope = scopeRef.current;
    try {
      const response = await authenticatedFetch(authenticatedScope, `/web-api/reports/${encodeURIComponent(artifact.reportId)}/artifact/refresh`, {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}', cache: 'no-store', signal: scope.controller.signal,
      });
      if (!response.ok) throw new Error();
      const raw = await response.json();
      const {href, ...metadata} = raw;
      const checked = reportArtifactMetadataSchema.parse(metadata);
      if (scopeRef.current !== requestedScope || requestedScope.controller.signal.aborted || artifactAction.current !== action) return;
      if (checked.reportId !== artifact.reportId || checked.version !== artifact.version ||
        href !== `/web-api/reports/${encodeURIComponent(artifact.reportId)}/artifact`) throw new Error();
      setArtifactStatuses(previous => ({...previous, [artifact.reportId]: 'available'}));
    } catch { if (scopeRef.current === requestedScope && !requestedScope.controller.signal.aborted && artifactAction.current === action) setArtifactStatuses(previous => ({...previous, [artifact.reportId]: 'unavailable'})); }
    finally { if (scopeRef.current === requestedScope && !requestedScope.controller.signal.aborted && artifactAction.current === action) setRefreshingArtifact(null); }
  }

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const windowMs = Number(query.get('windowMs'));
    if (Number.isFinite(windowMs) && windowMs > 0) setWindowMinutes(String(windowMs / 60_000));
    if (query.has('timezone')) setTimezone(query.get('timezone') ?? '');
    const key = query.get('idempotencyKey')?.trim();
    if (key && key.length >= 8 && key.length <= 200) setIdempotencyKey(key);
  }, []);

  useEffect(() => {
    if (!authenticatedScope || !siteReady || status === 'loading' || accessLoading) return;
    if (!canReadReportRecipients) {
      setEmailRecipientsState('unavailable');
      return;
    }

    const controller = new AbortController();
    setEmailRecipientsState('checking');
    setSendEmail(false);
    void checkReportEmailRecipients(site, authenticatedScope, controller.signal).then((state) => {
      if (!controller.signal.aborted && scopeRef.current === scope) setEmailRecipientsState(state);
    });
    return () => controller.abort();
  }, [authenticatedScope, siteReady, accessLoading, canReadReportRecipients, status, site, scope]);

  const payload = useMemo<ReportPayload>(() => {
    const minutes = Number(windowMinutes);
    const windowMs =
      Number.isFinite(minutes) && minutes > 0 ? Math.trunc(minutes * 60_000) : undefined;
    return {
      windowMs,
      ...(timezone.trim() ? { timezone: timezone.trim() } : {}),
      site: site.trim() || undefined,
      email: sendEmail,
      idempotencyKey,
    };
  }, [idempotencyKey, sendEmail, site, windowMinutes, timezone]);

  const loadDeliveries = async (currentReportId: string, requestedScope = scope, signal = scope.controller.signal) => {
    if (!authenticatedScope || !siteReady || scopeRef.current !== requestedScope || signal.aborted) return [];
    const deliveryResponse = await authenticatedFetch(authenticatedScope,
      '/web-api/reports/' + encodeURIComponent(currentReportId) + '/deliveries',
      { headers: { Accept: 'application/json' }, signal },
    );
    if (!deliveryResponse.ok) {
      throw ownError(t('progressCheckFailed'));
    }
    const deliveryPayload = (await deliveryResponse.json()) as { data?: DeliveryProof[] };
    if (signal.aborted || requestedScope !== scopeRef.current) return [];
    const rows = Array.isArray(deliveryPayload.data) ? deliveryPayload.data : [];
    setDeliveries(rows);
    const verdict = resolveReportDeliveryVerdict(rows);
    setJobState(verdict === 'pending' ? (sendEmail ? (rows.length ? 'queued' : 'unknown') : 'generated') : verdict);
    return rows;
  };

  const refreshDeliveryStatus = async (currentReportId: string, signal = scope.controller.signal) => {
    const requestedScope = scope;
    if (!authenticatedScope || !siteReady || scopeRef.current !== requestedScope || signal.aborted) return;
    if (!canLoadSummary) {
      setDeliveries(null);
      setJobState('unknown');
      return;
    }

    try {
      await loadDeliveries(currentReportId, requestedScope, signal);
    } catch (reason) {
      if (signal.aborted || scopeRef.current !== requestedScope) return;
      setDeliveries(null);
      setJobState('unknown');
      setError(readableError(reason) ?? t('progressCheckFailed'));
    }
  };

  const post = async (
    path: '/web-api/reports/run' | '/web-api/reports/summary',
    mode: 'run' | 'summary',
    overrideIdempotencyKey?: string,
  ) => {
    if (comparing) return;
    const matcher = mode === 'run' ? REPORT_EXECUTE_ACCESS : REPORT_SUMMARY_ACCESS;
    if (!authenticatedScope || !siteReady || scopeRef.current !== scope || !canFetchProtectedFrontendData({ status, accessLoading, access, matcher })) {
      return;
    }
    if (mode === 'run' && !canRunReport) return;
    actionAbort.current?.abort();
    const controller = new AbortController();
    actionAbort.current = controller;
    const requestedScope = scope;
    const isCurrent = () => !controller.signal.aborted && scopeRef.current === requestedScope;
    actionFocus.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setLoading(mode);
    setError(null);
    setLastRunMode(mode);
    try {
      if (mode === 'run') {
        try { normalizeReportTimezoneInput(timezone); }
        catch { throw ownError(t('invalidTimezone')); }
      }
      if (mode === 'run' && sendEmail) {
        const recipientState = await checkReportEmailRecipients(site, authenticatedScope, controller.signal);
        if (!isCurrent()) return;
        setEmailRecipientsState(recipientState);
        if (recipientState !== 'available') {
          setSendEmail(false);
          setError(t('emailRecipientsRequired'));
          return;
        }
      }
      if (mode === 'run') { setTrackDelivery(false); setHasDeliveryJobs(false); setJobState('generating'); }

      if (browserEnabled && canOpenTemplate) {
        const deviceController = new AbortController();
        browserAbort.current = deviceController;
        const preview = await populateBrowserReport({
          request: { windowMs: payload.windowMs, site: payload.site,
            timezone: normalizeReportTimezoneInput(timezone),
            idempotencyKey: overrideIdempotencyKey ?? idempotencyKey },
          fetcher: (url, init) => authenticatedFetch(authenticatedScope, url, init),
          signal: controller.signal, skipSignal: deviceController.signal,
          onStatus: next => { if (isCurrent()) setBrowserStatus(next); },
        });
        if (!isCurrent()) return;
        if (mode === 'summary' && preview) {
          setSummaryText(preview.data.summary.text);
          return;
        }
        if (mode === 'summary' && supportsBrowserReportAi()) {
          // A device attempt may already have frozen this key; keep fallback and PDF on that run.
          const query = new URLSearchParams({ idempotencyKey: overrideIdempotencyKey ?? idempotencyKey });
          if (payload.windowMs !== undefined) query.set('windowMs', String(payload.windowMs));
          if (payload.site) query.set('site', payload.site);
          const reportTimezone = normalizeReportTimezoneInput(timezone);
          if (reportTimezone) query.set('timezone', reportTimezone);
          const response = await authenticatedFetch(authenticatedScope, `/web-api/reports/template-data?${query}`, {
            signal: controller.signal, cache: 'no-store',
          });
          if (!isCurrent()) return;
          if (!response.ok) throw ownError(t('summaryFailed'));
          const fallback = await response.json() as { data?: { summary?: { text?: unknown } } };
          if (!isCurrent()) return;
          if (typeof fallback.data?.summary?.text !== 'string' || !fallback.data.summary.text.trim()) {
            throw ownError(t('summaryFailed'));
          }
          setSummaryText(fallback.data.summary.text);
          return;
        }
      } else setBrowserStatus('fallback');

      let res: Response | undefined;
      try { res = await authenticatedFetch(authenticatedScope, path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify(
          buildReportPageRequest(mode, {
            ...payload,
            idempotencyKey: overrideIdempotencyKey ?? idempotencyKey,
          }),
        ),
      }); } catch (reason) {
        if (!(reason instanceof TypeError) || mode !== 'run') throw reason;
      }
      if (!isCurrent()) return;
      if (mode === 'run' && (!res || [408, 502, 503, 504].includes(res.status))) {
        setJobState('checking');
        let saved: ReportArtifactMetadata | null = null;
        try {
          if (canReadHistory) saved = await recoverSavedReportRun(
            session?.tenant ?? undefined, overrideIdempotencyKey ?? idempotencyKey, siteId,
            (url, recoverySignal) => isCurrent() ? authenticatedFetch(authenticatedScope, url, {
              signal: recoverySignal, cache: 'no-store',
            }) : Promise.reject(new DOMException('Aborted', 'AbortError')),
            controller.signal,
          );
        } catch { /* A failed read cannot establish that generation failed. */ }
        if (!isCurrent()) return;
        if (!saved) {
          setJobState('unknown');
          setError(t('runUnconfirmed'));
          return;
        }
        setReportId(saved.reportId);
        setJobState(sendEmail ? 'unknown' : 'generated');
        setTrackDelivery(sendEmail);
        if (sendEmail) await refreshDeliveryStatus(saved.reportId, controller.signal);
        return;
      }
      if (!res) throw ownError(t('runFailed'));
      if (!res.ok) {
        throw ownError(mode === 'run' ? t('runFailed') : t('summaryFailed'));
      }
      const text = await res.text();
      const parsed = text ? JSON.parse(text) : {};
      if (!isCurrent()) return;
      if (mode === 'summary') {
        const display =
          parsed && typeof parsed === 'object'
            ? (parsed as { display?: { text?: unknown } }).display
            : undefined;
        setSummaryText(
          typeof display?.text === 'string' && display.text.trim()
            ? display.text.trim()
            : t('summaryUnavailable'),
        );
      } else {
        setSummaryText(null);
      }
      const reportId =
        mode === 'run' && parsed && typeof parsed === 'object'
          ? (parsed as { reportId?: unknown }).reportId
          : undefined;
      if (typeof reportId === 'string' && reportId.trim()) {
        const normalizedReportId = reportId.trim();
        setReportId(normalizedReportId);
        setDeliveries(null);
        const outcome = resolveReportInitialDelivery(parsed);
        setHasDeliveryJobs(Array.isArray(parsed.delivery?.email?.jobs) && parsed.delivery.email.jobs.length > 0);
        setTrackDelivery(outcome.poll);
        setJobState(outcome.state);
        if (outcome.poll) await refreshDeliveryStatus(normalizedReportId, controller.signal);
        if (!isCurrent()) return;
        toast({
          title: t('reportCreatedTitle'),
          description: outcome.state === 'failed' ? t('generatedDeliveryFailed')
            : outcome.state === 'unknown' ? t('generatedDeliveryUnknown')
              : outcome.state === 'generated' ? t('reportReady') : t('waitingToSend'),
        });
      } else if (mode === 'run') {
        setReportId(null);
        throw ownError(t('reportReferenceMissing'));
      }
    } catch (err) {
      if (!isCurrent()) return;
      setError(readableError(err) ?? (mode === 'run' ? t('runFailed') : t('summaryFailed')));
      if (mode === 'run') {
        setJobState('failed');
        toast({
          title: t('reportFailedTitle'),
          description: t('reportCreateFailed'),
        });
      }
    } finally {
      if (isCurrent()) setLoading(null);
    }
  };

  const compareModels = async () => {
    if (!authenticatedScope || !siteReady || !canRunReport || !canOpenTemplate || loading || comparing || scopeRef.current !== scope) return;
    const requestedScope = scope;
    const key = idempotencyKey;
    comparisonAbort.current?.abort();
    const controller = new AbortController();
    comparisonAbort.current = controller;
    browserAbort.current = controller;
    const ownsResult = () => scopeRef.current === requestedScope && comparisonKey.current === key;
    const current = () => ownsResult() && !controller.signal.aborted;
    setComparison({ key, running: true, results: [] });
    setError(null);
    try {
      await compareReportModels({
        request: { windowMs: payload.windowMs, site: payload.site, timezone: normalizeReportTimezoneInput(timezone), idempotencyKey: key },
        fetcher: (url, init) => authenticatedFetch(authenticatedScope, url, init), signal: controller.signal,
        onStatus: next => { if (current()) setBrowserStatus(next); },
        onResult: result => { if (current()) setComparison(previous => previous?.key === key
          ? { ...previous, results: [...previous.results, result] } : previous); },
      });
    } catch {
      if (current()) setComparison(previous => previous?.key === key ? { ...previous, failed: true } : previous);
    } finally {
      if (ownsResult()) {
        setComparison(previous => previous?.key === key ? { ...previous, running: false } : previous);
        setBrowserStatus('idle');
      }
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
  };

  useEffect(() => {
    if (!authenticatedScope || !siteReady || !canLoadSummary || !reportId || !trackDelivery || lastRunMode !== 'run') return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && scopeRef.current === scope;
    void pollDashboardReportDelivery(reportId, {
      signal: controller.signal,
      fetcher: (input, init) => isCurrent() ? authenticatedFetch(authenticatedScope, input, init) : Promise.reject(new DOMException('Aborted', 'AbortError')),
      onRetrying: () => { if (isCurrent()) setJobState('retrying'); },
      onUnknown: () => { if (isCurrent()) setJobState('unknown'); },
      onTestMode: () => {
        if (!isCurrent()) return;
        setJobState('test_only');
        toast({
          title: t('reportTestCompleted'),
          description: t('testModeNoMessageSent'),
        });
      },
      onSubmitted: () => {
        if (!isCurrent()) return;
        setJobState('submitted');
        toast({
          title: t('reportSubmitted'),
          description: t('submittedToMessagingService'),
        });
      },
      onDelivered: () => {
        if (!isCurrent()) return;
        setJobState('delivered');
        toast({
          title: t('reportDelivered'),
          description: t('deliveryConfirmed'),
        });
      },
      onFailed: () => {
        if (!isCurrent()) return;
        setJobState('failed');
        toast({
          title: t('reportSendFailed'),
          description: t('retryReportDescription'),
        });
      },
    }).catch(() => {
      if (isCurrent()) setJobState('unknown');
    });
    return () => controller.abort();
  }, [authenticatedScope, siteReady, canLoadSummary, lastRunMode, reportId, trackDelivery, t, toast, scope]);

  const retryReport = async () => {
    if (!authenticatedScope || !siteReady || scopeRef.current !== scope || scope.controller.signal.aborted || !reportId) return;
    const requestedScope = scope;
    setError(null);
    setJobState('retrying');
    try {
      const response = await authenticatedFetch(authenticatedScope,
        '/web-api/reports/' + encodeURIComponent(reportId) + '/deliveries/retry',
        { method: 'POST', headers: { Accept: 'application/json' }, signal: scope.controller.signal },
      );
      const text = await response.text();
      if (scopeRef.current !== requestedScope || requestedScope.controller.signal.aborted) return;
      if (text) JSON.parse(text);
      if (!response.ok) {
        throw ownError(t('retrySendFailed'));
      }
      toast({
        title: t('reportRetryingTitle'),
        description: t('reportRetryingDescription'),
      });
      await refreshDeliveryStatus(reportId);
    } catch (reason) {
      if (scopeRef.current !== requestedScope || requestedScope.controller.signal.aborted) return;
      setJobState('failed');
      setError(readableError(reason) ?? t('retrySendFailed'));
    }
  };

  if (status === 'loading' || accessLoading || (status === 'authenticated' && (!authenticatedScope || !siteReady))) {
    return (
      <div className="text-muted-foreground min-h-[40vh] px-6 py-16 text-sm">
        {t('loadingSummary')}
      </div>
    );
  }

  if (status !== 'authenticated') {
    return (
      <AccessDeniedState
        title={t('signInRequiredTitle')}
        message={t('signInRequiredMessage')}
        actionLabel={t('signInAction')}
        actionHref="/login"
      />
    );
  }

  if (!canAccessReports) {
    return (
      <AccessDeniedState
        title={t('noAccessTitle')}
        message={t('noAccessMessage')}
        actionLabel={t('noAccessAction')}
        actionHref="/"
      />
    );
  }

  return (
    <section className="mx-auto max-w-5xl space-y-6 px-6 py-16">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </header>

      {error ? (
        <div role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="bg-card space-y-4 rounded-xl border p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Input
            value={windowMinutes}
            aria-label={t('reportWindow')}
            onChange={(event) => {
              setWindowMinutes(event.target.value);
              setIdempotencyKey(crypto.randomUUID());
            }}
            placeholder={t('windowPlaceholder')}
          />
          <div className="rounded-md border px-3 py-2 text-sm" data-testid="report-global-site">
            {t('siteLabel')}: {requestSiteId ? displayResourceName(selectedSite?.name, 'site', locale) : tScope('allSites')}
          </div>
          <Input
            value={timezone}
            aria-label={t('timezoneLabel')}
            onChange={event => { setTimezone(event.target.value); setIdempotencyKey(crypto.randomUUID()); }}
            placeholder={t('timezonePlaceholder')}
          />
          <label className="border-border/60 bg-background flex items-center rounded-md border px-3 text-sm">
            <input
              className="me-2"
              type="checkbox"
              checked={sendEmail}
              disabled={emailRecipientsState !== 'available'}
              aria-describedby="report-email-recipient-status"
              onChange={(event) => {
                setSendEmail(event.target.checked);
              }}
            />
            {t('sendEmail')}
          </label>
        </div>
        <p
          id="report-email-recipient-status"
          className="text-muted-foreground text-sm"
          aria-live="polite"
        >
          {t(REPORT_EMAIL_RECIPIENT_STATUS_KEYS[emailRecipientsState])}
        </p>

        {canOpenTemplate ? <ReportBrowserControl enabled={browserEnabled} onChange={setBrowserEnabled}
          status={browserStatus} onSkip={() => browserAbort.current?.abort()} /> : null}

        <div className="flex flex-wrap gap-2">
          {canRunReport ? (
            <Button
              type="button"
              disabled={loading === 'run' || comparing}
              onClick={() => void post('/web-api/reports/run', 'run')}
            >
              {loading === 'run' ? t('running') : t('run')}
            </Button>
          ) : null}
          {canLoadSummary ? (
            <Button
              type="button"
              variant="outline"
              disabled={loading === 'summary' || comparing}
              onClick={() => void post('/web-api/reports/summary', 'summary')}
            >
              {loading === 'summary' ? t('loadingSummary') : t('loadSummary')}
            </Button>
          ) : null}
          {canOpenTemplate ? (
            <Button type="button" variant="ghost" asChild>
              <Link href={buildReportScopeLink('/reports/template', payload)}>{t('openTemplate')}</Link>
            </Button>
          ) : null}
          {canRunReport && canOpenTemplate ? <Button type="button" variant="outline" disabled={Boolean(loading) || comparing}
            onClick={() => void compareModels()} data-testid="report-compare-models">
            {locale === 'ar' ? (comparing ? 'جارٍ مقارنة النماذج…' : 'مقارنة نماذج التقرير') : (comparing ? 'Comparing report models…' : 'Compare report models')}
          </Button> : null}
          {reportId && hasDeliveryJobs && canLoadSummary ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void refreshDeliveryStatus(reportId)}
            >
              {t('reloadStatus')}
            </Button>
          ) : null}
          {jobState === 'failed' && hasDeliveryJobs && canRunReport ? (
            <Button type="button" variant="outline" onClick={retryReport}>
              {t('retryReport')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setIdempotencyKey(crypto.randomUUID());
              setReportId(null);
              setDeliveries(null);
              setSummaryText(null);
              setJobState(null);
            }}
          >
            {t('newRequest')}
          </Button>
        </div>
      </form>

      {canRunReport && canOpenTemplate && comparison?.key === idempotencyKey ? <section className="space-y-4 rounded-xl border bg-card p-4" data-testid="report-model-comparison" aria-busy={comparison.running}>
        <h2 className="font-semibold">{locale === 'ar' ? 'التقارير من نفس البيانات' : 'Reports from the same frozen data'}</h2>
        <p className="text-sm text-muted-foreground">{locale === 'ar'
          ? 'تقرأ النماذج نفس الحقائق. تُنشأ ملفات PDF الفعلية بنفس النطاق والفترة. لا تُرسل التقارير إلى مزود النموذج.'
          : 'Both models read the same facts. Actual PDFs use the same site and time window. Report data stays on this device and your report service.'}</p>
        {comparison.running ? <p role="status">{locale === 'ar' ? 'قد يستغرق تنزيل النموذج أول مرة عدة دقائق. يمكنك تخطيه أعلاه.' : 'The first model download can take several minutes. You can skip it above.'}</p> : null}
        {comparison.failed ? <p role="status">{locale === 'ar' ? 'تعذرت المقارنة. استخدم معاينة التقرير لإنشاء التقرير المعتاد.' : 'Comparison is unavailable. Use Open preview to generate the standard report.'}</p> : null}
        {comparison.results.map(result => <article key={result.modelId} className="space-y-3 rounded-lg border p-3" data-model={result.modelId}>
          <h3 className="font-semibold">{REPORT_MODELS[result.modelId].label}</h3>
          {result.outcome === 'unavailable' ? <p role="status">{locale === 'ar' ? 'لم يكتمل الاستدلال والتحقق من البيانات. لم يُنشأ تقرير بمساعدة هذا النموذج.' : 'Inference and evidence checks did not complete. No model-assisted report was created for this model.'}</p> : null}
          {result.receipt ? <>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div><dt>{locale === 'ar' ? 'الحقائق المقروءة' : 'Facts read'}</dt><dd>{result.receipt.processedFactIds.length} / {result.receipt.processedFactIds.length}</dd></div>
              <div><dt>{locale === 'ar' ? 'الدفعات في كل تمريرة' : 'Batches in the warm pass'}</dt><dd>{result.receipt.batchCount}</dd></div>
              <div><dt>{locale === 'ar' ? 'تحميل النموذج' : 'Model load'}</dt><dd>{(result.receipt.loadMs / 1000).toFixed(2)} s</dd></div>
              <div><dt>{locale === 'ar' ? 'الاستدلال الأول' : 'First inference'}</dt><dd>{(result.receipt.inferenceMs / 1000).toFixed(2)} s</dd></div>
              <div><dt>{locale === 'ar' ? 'الاستدلال بعد التحميل' : 'Warm inference'}</dt><dd>{((result.receipt.warmInferenceMs ?? 0) / 1000).toFixed(2)} s</dd></div>
              <div><dt>{locale === 'ar' ? 'الحد الأقصى لسياق الإدخال' : 'Input context limit'}</dt><dd>{result.receipt.maxContextTokens} tokens</dd></div>
            </dl>
            <p className="text-xs text-muted-foreground">{locale === 'ar' ? 'اكتملت قراءة جميع الحقائق في كلتا التمريرتين. لا يقيس المتصفح ذروة ذاكرة GPU بدقة.' : 'Both inference passes accounted for every supplied fact. Peak GPU memory is not measured by this browser.'}</p>
          </> : null}
          <p className="break-all font-mono text-xs text-muted-foreground">{locale === 'ar' ? 'بصمة البيانات' : 'Snapshot'}: {result.snapshotHash}</p>
          {result.variants?.map(variant => <ReportComparisonDocument key={variant.kind} variant={variant}
            label={variant.kind === 'model' ? REPORT_MODELS[result.modelId].label : locale === 'ar' ? 'التقرير المعتاد' : 'Standard fallback'} />)}
        </article>)}
      </section> : null}

      {jobState ? (
        <section className="bg-card rounded-xl border p-4" aria-live="polite">
          <h2 className="mb-1 font-semibold">{t('reportStatus')}</h2>
          <p className="text-muted-foreground text-sm">
            {t(PROGRESS_KEYS[jobState] ?? 'stateUnknown')}
          </p>
        </section>
      ) : null}

      {reportId && !canLoadSummary ? (
        <p className="text-muted-foreground text-sm" aria-live="polite">
          {t('deliveryStatusPermissionRequired')}
        </p>
      ) : null}

      {summaryText ? (
        <section
          className="bg-card rounded-xl border p-4"
          aria-live="polite"
          data-testid="report-summary-result"
        >
          <h2 className="mb-1 font-semibold">{t('summaryTitle')}</h2>
          <p className="text-muted-foreground text-sm">{summaryText}</p>
        </section>
      ) : null}

      {canReadHistory ? (
        <section className="bg-card rounded-xl border p-4" data-testid="report-artifact-history">
          <h2 className="mb-2 font-semibold">{t('historyTitle')}</h2>
          {historyUnavailable ? <p role="status">{t('historyUnavailable')}</p> : null}
          {history?.length === 0 ? <p>{t('historyEmpty')}</p> : null}
          {history?.map(artifact => (
            <div key={artifact.reportId} className="mb-3 flex flex-wrap items-center gap-3" data-report-id={artifact.reportId}>
              {artifact.siteId === 'all' ? <span>{tScope('allSites')}</span> : <span className="whitespace-pre-wrap">{displayResourceName(artifact.siteId && !sitesLoading && !sitesError && !sitesStale ? sites.find(site => site.id === artifact.siteId)?.name : undefined, 'site', locale)}</span>}
              <time dateTime={artifact.generatedAt}>{new Date(artifact.generatedAt).toLocaleString(locale)}</time>
              <a className="underline" target="_blank" rel="noopener noreferrer"
                href={`/web-api/reports/${encodeURIComponent(artifact.reportId)}/artifact`}>{t('openArtifact')}</a>
              <Button type="button" variant="outline" disabled={refreshingArtifact !== null}
                aria-busy={refreshingArtifact === artifact.reportId}
                aria-describedby={`report-artifact-status-${artifact.reportId}`}
                onClick={event => void refreshArtifact(artifact, event.currentTarget)}>
                {t(refreshingArtifact === artifact.reportId ? 'artifactChecking' : 'refreshArtifact')}
              </Button>
              <p id={`report-artifact-status-${artifact.reportId}`} role="status" aria-live="polite" aria-atomic="true">
                {artifactStatuses[artifact.reportId] ? t(artifactStatuses[artifact.reportId] === 'checking'
                  ? 'artifactChecking' : artifactStatuses[artifact.reportId] === 'available'
                    ? 'artifactAvailable' : 'artifactUnavailable') : ''}
              </p>
            </div>
          ))}
        </section>
      ) : null}

      <details className="bg-card rounded-xl border p-4">
        <summary className="cursor-pointer font-semibold">{t('supportDetails')}</summary>
        <p className="text-muted-foreground mt-2 text-xs">{t('supportDetailsDescription')}</p>
        <dl className="bg-muted/30 mt-3 grid gap-2 rounded-md p-3 text-xs">
          <div className="grid gap-1 sm:grid-cols-[9rem_1fr]">
            <dt className="text-muted-foreground">{t('requestId')}</dt>
            <dd className="break-all font-mono">{idempotencyKey}</dd>
          </div>
          {reportId ? (
            <div className="grid gap-1 sm:grid-cols-[9rem_1fr]">
              <dt className="text-muted-foreground">{t('reportReference')}</dt>
              <dd className="break-all font-mono">{reportId}</dd>
            </div>
          ) : null}
        </dl>
      </details>

      {canLoadSummary && reportId && deliveries !== null ? (
        <section className="bg-card rounded-xl border p-4">
          <h2 className="mb-2 font-semibold">{t('deliveryTitle')}</h2>
          {deliveries.length ? (
            <dl className="grid gap-2 text-sm">
              {deliveries.map((delivery) => (
                <div
                  className="grid grid-cols-[minmax(120px,auto)_1fr] gap-3"
                  key={delivery.id ?? `${delivery.channel}-${delivery.recipientMasked}`}
                >
                  <dt className="text-muted-foreground">{customerRecipientLabel(delivery)}</dt>
                  <dd className="min-w-0 break-words">
                    {t(DELIVERY_KEYS[customerDeliveryState(delivery)])}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-muted-foreground text-sm">{t('noDeliveryConfigured')}</p>
          )}
        </section>
      ) : null}
    </section>
  );
}

export default function ReportsPage() {
  return <Suspense><ReportsInner /></Suspense>;
}
