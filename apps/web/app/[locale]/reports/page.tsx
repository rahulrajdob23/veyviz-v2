'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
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
} from '@/lib/report-delivery-status';
import { useToast } from '@/hooks/use-toast';
import { buildReportPageRequest } from '@/lib/report-run';
import {
  REPORT_EXECUTE_ACCESS,
  REPORT_SUMMARY_ACCESS,
  REPORT_TEMPLATE_ACCESS,
  REPORTS_NAV_ACCESS,
  canFetchProtectedFrontendData,
  hasAccess,
} from '@/lib/access-control';

type ReportPayload = {
  windowMs?: number;
  site?: string;
  email?: boolean;
  idempotencyKey?: string;
};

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
  signal?: AbortSignal,
): Promise<Exclude<ReportEmailRecipientsState, 'checking'>> {
  try {
    const response = await fetch('/web-api/reports/recipients', {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) return 'unavailable';

    const payload = (await response.json()) as { emails?: unknown };
    return Array.isArray(payload.emails) &&
      payload.emails.some((email) => typeof email === 'string' && email.trim().length > 0)
      ? 'available'
      : 'missing';
  } catch {
    return 'unavailable';
  }
}

export default function ReportsPage() {
  const t = useTranslations('reports.page');
  const { toast } = useToast();
  const { status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessReports = hasAccess(access, REPORTS_NAV_ACCESS);
  const canRunReport = hasAccess(access, REPORT_EXECUTE_ACCESS);
  const canLoadSummary = hasAccess(access, REPORT_SUMMARY_ACCESS);
  const canOpenTemplate = hasAccess(access, REPORT_TEMPLATE_ACCESS);
  const canReadReportRecipients = canFetchProtectedFrontendData({
    status,
    accessLoading,
    access,
    matcher: { any: ['report.recipients.read'] },
  });
  const [windowMinutes, setWindowMinutes] = useState('60');
  const [site, setSite] = useState('');
  const [sendEmail, setSendEmail] = useState(false);
  const [emailRecipientsState, setEmailRecipientsState] =
    useState<ReportEmailRecipientsState>('checking');
  const [loading, setLoading] = useState<'run' | 'summary' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [jobState, setJobState] = useState<string | null>(null);
  const [lastRunMode, setLastRunMode] = useState<'run' | 'summary' | null>(null);
  const [deliveries, setDeliveries] = useState<DeliveryProof[] | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  useEffect(() => {
    if (status === 'loading' || accessLoading) return;
    if (!canReadReportRecipients) {
      setEmailRecipientsState('unavailable');
      return;
    }

    const controller = new AbortController();
    setEmailRecipientsState('checking');
    void checkReportEmailRecipients(controller.signal).then((state) => {
      if (!controller.signal.aborted) setEmailRecipientsState(state);
    });
    return () => controller.abort();
  }, [accessLoading, canReadReportRecipients, status]);

  const payload = useMemo<ReportPayload>(() => {
    const minutes = Number(windowMinutes);
    const windowMs =
      Number.isFinite(minutes) && minutes > 0 ? Math.trunc(minutes * 60_000) : undefined;
    return {
      windowMs,
      site: site.trim() || undefined,
      email: sendEmail,
      idempotencyKey,
    };
  }, [idempotencyKey, sendEmail, site, windowMinutes]);

  const loadDeliveries = async (currentReportId: string) => {
    const deliveryResponse = await fetch(
      '/web-api/reports/' + encodeURIComponent(currentReportId) + '/deliveries',
      { headers: { Accept: 'application/json' } },
    );
    if (!deliveryResponse.ok) {
      throw ownError(t('progressCheckFailed'));
    }
    const deliveryPayload = (await deliveryResponse.json()) as { data?: DeliveryProof[] };
    const rows = Array.isArray(deliveryPayload.data) ? deliveryPayload.data : [];
    setDeliveries(rows);
    const verdict = resolveReportDeliveryVerdict(rows);
    setJobState(verdict === 'pending' ? (sendEmail ? 'queued' : 'generated') : verdict);
    return rows;
  };

  const refreshDeliveryStatus = async (currentReportId: string) => {
    if (!canLoadSummary) {
      setDeliveries(null);
      setJobState('unknown');
      return;
    }

    try {
      await loadDeliveries(currentReportId);
    } catch (reason) {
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
    const matcher = mode === 'run' ? REPORT_EXECUTE_ACCESS : REPORT_SUMMARY_ACCESS;
    if (!canFetchProtectedFrontendData({ status, accessLoading, access, matcher })) {
      return;
    }
    setLoading(mode);
    setError(null);
    setLastRunMode(mode);
    try {
      if (mode === 'run' && sendEmail) {
        const recipientState = await checkReportEmailRecipients();
        setEmailRecipientsState(recipientState);
        if (recipientState !== 'available') {
          setSendEmail(false);
          setError(t('emailRecipientsRequired'));
          return;
        }
      }
      if (mode === 'run') setJobState('generating');

      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          buildReportPageRequest(mode, {
            ...payload,
            idempotencyKey: overrideIdempotencyKey ?? idempotencyKey,
          }),
        ),
      });
      const text = await res.text();
      const parsed = text ? JSON.parse(text) : {};
      if (!res.ok) {
        throw ownError(mode === 'run' ? t('runFailed') : t('summaryFailed'));
      }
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
        await refreshDeliveryStatus(normalizedReportId);
        toast({
          title: t('reportCreatedTitle'),
          description: sendEmail ? t('waitingToSend') : t('reportReady'),
        });
      } else if (mode === 'run') {
        setReportId(null);
        throw ownError(t('reportReferenceMissing'));
      }
    } catch (err) {
      setError(readableError(err) ?? (mode === 'run' ? t('runFailed') : t('summaryFailed')));
      if (mode === 'run') {
        setJobState('failed');
        toast({
          title: t('reportFailedTitle'),
          description: t('reportCreateFailed'),
        });
      }
    } finally {
      setLoading(null);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
  };

  useEffect(() => {
    if (!canLoadSummary || !reportId || !sendEmail || lastRunMode !== 'run') return;
    const controller = new AbortController();
    void pollDashboardReportDelivery(reportId, {
      signal: controller.signal,
      fetcher: (input, init) => fetch(input, init),
      onRetrying: () => setJobState('retrying'),
      onTestMode: () => {
        setJobState('test_only');
        toast({
          title: t('reportTestCompleted'),
          description: t('testModeNoMessageSent'),
        });
      },
      onSubmitted: () => {
        setJobState('submitted');
        toast({
          title: t('reportSubmitted'),
          description: t('submittedToMessagingService'),
        });
      },
      onDelivered: () => {
        setJobState('delivered');
        toast({
          title: t('reportDelivered'),
          description: t('deliveryConfirmed'),
        });
      },
      onFailed: () => {
        setJobState('failed');
        toast({
          title: t('reportSendFailed'),
          description: t('retryReportDescription'),
        });
      },
    }).catch(() => {
      if (!controller.signal.aborted) setJobState('unknown');
    });
    return () => controller.abort();
  }, [canLoadSummary, lastRunMode, reportId, sendEmail, t, toast]);

  const retryReport = async () => {
    if (!reportId) return;
    setError(null);
    setJobState('retrying');
    try {
      const response = await fetch(
        '/web-api/reports/' + encodeURIComponent(reportId) + '/deliveries/retry',
        { method: 'POST', headers: { Accept: 'application/json' } },
      );
      const text = await response.text();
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
      setJobState('failed');
      setError(readableError(reason) ?? t('retrySendFailed'));
    }
  };

  if (status === 'loading' || accessLoading) {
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
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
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
          <Input
            value={site}
            aria-label={t('siteLabel')}
            onChange={(event) => {
              setSite(event.target.value);
              setIdempotencyKey(crypto.randomUUID());
            }}
            placeholder={t('sitePlaceholder')}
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
                setIdempotencyKey(crypto.randomUUID());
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

        <div className="flex flex-wrap gap-2">
          {canRunReport ? (
            <Button
              type="button"
              disabled={loading === 'run'}
              onClick={() => void post('/web-api/reports/run', 'run')}
            >
              {loading === 'run' ? t('running') : t('run')}
            </Button>
          ) : null}
          {canLoadSummary ? (
            <Button
              type="button"
              variant="outline"
              disabled={loading === 'summary'}
              onClick={() => void post('/web-api/reports/summary', 'summary')}
            >
              {loading === 'summary' ? t('loadingSummary') : t('loadSummary')}
            </Button>
          ) : null}
          {canOpenTemplate ? (
            <Button type="button" variant="ghost" asChild>
              <Link href="/reports/template">{t('openTemplate')}</Link>
            </Button>
          ) : null}
          {reportId && canLoadSummary ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void refreshDeliveryStatus(reportId)}
            >
              {t('reloadStatus')}
            </Button>
          ) : null}
          {jobState === 'failed' && canRunReport ? (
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
