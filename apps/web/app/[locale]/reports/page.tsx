'use client';

import { FormEvent, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useTranslations } from 'next-intl';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { Link } from '@/i18n/navigation';
import { formatCustomerDeliveryTruth, type CustomerDeliveryTruth } from '@/lib/delivery-truth';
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

type DeliveryProof = CustomerDeliveryTruth & {
  id?: string;
  channel?: string;
  provider?: string;
  status?: string;
  recipientMasked?: string;
  providerMessageId?: string;
  acceptedAt?: string;
  failedAt?: string;
  failureReason?: string;
};

function toJson(value: unknown) {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export default function ReportsPage() {
  const t = useTranslations('reports.page');
  const { status } = useSession();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canAccessReports = hasAccess(access, REPORTS_NAV_ACCESS);
  const canRunReport = hasAccess(access, REPORT_EXECUTE_ACCESS);
  const canLoadSummary = hasAccess(access, REPORT_SUMMARY_ACCESS);
  const canOpenTemplate = hasAccess(access, REPORT_TEMPLATE_ACCESS);
  const [windowMinutes, setWindowMinutes] = useState('60');
  const [site, setSite] = useState('');
  const [sendEmail, setSendEmail] = useState(false);
  const [loading, setLoading] = useState<'run' | 'summary' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [responseText, setResponseText] = useState<string>('');
  const [deliveries, setDeliveries] = useState<DeliveryProof[] | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());

  const payload = useMemo<ReportPayload>(() => {
    const minutes = Number(windowMinutes);
    const windowMs =
      Number.isFinite(minutes) && minutes > 0 ? Math.trunc(minutes * 60_000) : undefined;
    return {
      windowMs,
      site: site.trim() || undefined,
      email: sendEmail || undefined,
      idempotencyKey,
    };
  }, [idempotencyKey, sendEmail, site, windowMinutes]);

  const loadDeliveries = async (currentReportId: string) => {
    const deliveryResponse = await fetch(
      '/web-api/reports/' + encodeURIComponent(currentReportId) + '/deliveries',
      { headers: { Accept: 'application/json' } },
    );
    if (!deliveryResponse.ok) {
      throw new Error('Unable to load report status (' + deliveryResponse.status + ')');
    }
    const deliveryPayload = (await deliveryResponse.json()) as { data?: DeliveryProof[] };
    setDeliveries(Array.isArray(deliveryPayload.data) ? deliveryPayload.data : []);
  };

  const post = async (
    path: '/web-api/reports/run' | '/web-api/reports/summary',
    mode: 'run' | 'summary',
  ) => {
    const matcher = mode === 'run' ? REPORT_EXECUTE_ACCESS : REPORT_SUMMARY_ACCESS;
    if (!canFetchProtectedFrontendData({ status, accessLoading, access, matcher })) {
      return;
    }
    setLoading(mode);
    setError(null);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      const parsed = text ? JSON.parse(text) : {};
      if (!res.ok) {
        throw new Error(`Status ${res.status}: ${toJson(parsed)}`);
      }
      setResponseText(toJson(parsed));
      const reportId =
        mode === 'run' && parsed && typeof parsed === 'object'
          ? (parsed as { reportId?: unknown }).reportId
          : undefined;
      if (typeof reportId === 'string' && reportId.trim()) {
        const normalizedReportId = reportId.trim();
        setReportId(normalizedReportId);
        await loadDeliveries(normalizedReportId);
      } else if (mode === 'run') {
        setReportId(null);
        setDeliveries([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('requestFailed'));
    } finally {
      setLoading(null);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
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
        title="Sign in required"
        message="Use your Hub session to view reports."
        actionLabel="Go to login"
        actionHref="/login"
      />
    );
  }

  if (!canAccessReports) {
    return (
      <AccessDeniedState
        title="Reports access denied"
        message="Your account does not have permission to open reports."
        actionLabel="Return to dashboard"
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
            onChange={(event) => setWindowMinutes(event.target.value)}
            placeholder={t('windowPlaceholder')}
          />
          <Input
            value={site}
            onChange={(event) => setSite(event.target.value)}
            placeholder={t('sitePlaceholder')}
          />
          <label className="border-border/60 bg-background flex items-center rounded-md border px-3 text-sm">
            <input
              className="me-2"
              type="checkbox"
              checked={sendEmail}
              onChange={(event) => setSendEmail(event.target.checked)}
            />
            {t('sendEmail')}
          </label>
        </div>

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
          {reportId ? (
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                void loadDeliveries(reportId).catch((reason) =>
                  setError(reason instanceof Error ? reason.message : t('requestFailed')),
                )
              }
            >
              {t('reloadStatus')}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setIdempotencyKey(crypto.randomUUID());
              setReportId(null);
              setDeliveries(null);
              setResponseText('');
            }}
          >
            {t('newRequest')}
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          {t('requestId')}: <span className="font-mono">{idempotencyKey}</span>
          {reportId ? (
            <>
              {' '}
              {t('reportReference')}: <span className="font-mono">{reportId}</span>
            </>
          ) : null}
        </p>
      </form>

      <div className="bg-card rounded-xl border p-4">
        <h2 className="mb-2 font-semibold">{t('lastResponse')}</h2>
        <pre className="bg-muted/30 max-h-96 overflow-auto rounded-md p-3 text-xs">
          {responseText || t('emptyResponse')}
        </pre>
      </div>

      <section className="bg-card rounded-xl border p-4">
        <h2 className="mb-2 font-semibold">{t('deliveryTitle')}</h2>
        {deliveries?.length ? (
          <dl className="grid gap-2 text-sm">
            {deliveries.map((delivery) => (
              <div
                className="grid grid-cols-[minmax(120px,auto)_1fr] gap-3"
                key={delivery.id ?? `${delivery.channel}-${delivery.recipientMasked}`}
              >
                <dt className="text-muted-foreground">{delivery.channel || 'Message'}</dt>
                <dd className="min-w-0 break-words">
                  {[formatCustomerDeliveryTruth(delivery), delivery.recipientMasked]
                    .filter(Boolean)
                    .join(' - ')}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-muted-foreground text-sm">{t('noDeliveryConfigured')}</p>
        )}
      </section>
    </section>
  );
}
