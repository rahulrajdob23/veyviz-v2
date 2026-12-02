'use client';

import { displayResourceName, operatorTerm } from '@veyviz/shared/dist/domain/operator-presentation';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import type { ReportData, ReportOperatorFactValue } from '@veyviz/shared';
import { AccessDeniedState } from '@/components/access-denied-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { authenticatedFetch } from '@/lib/authenticated-fetch';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { useSites } from '@/hooks/use-mock-data';
import { Link } from '@/i18n/navigation';
import {
  REPORT_TEMPLATE_ACCESS,
  canFetchProtectedFrontendData,
  hasAccess,
} from '@/lib/access-control';
import { buildDashboardReportTemplateRequest, buildReportScopeLink } from '@/lib/report-run';
import { formatReportReviewNumber } from '@/lib/report-review-values';
import { populateBrowserReport, type BrowserReportStatus } from '@/lib/report-browser-summary';
import { ReportBrowserControl } from '@/components/report-browser-control';
import { downloadTextFile } from '@/lib/download-file';
import { buildReportPreviewCsv } from './report-preview-csv';

export const dynamic = 'force-dynamic';

type TemplateDataResponse =
  | {
      data?: ReportData;
      html?: string;
    }
  | ReportData;


type Filters = {
  windowMinutes: string;
  timezone: string;
};

/** Why a preview could not be shown. Held as a copy key so no raw error text ever reaches a reader. */
type LoadFailure = 'reportUnavailable' | 'previewUnavailable' | 'loadFailedGeneric' | 'invalidTimezone';

const CLAIM_STATUS_LABEL_KEYS = {
  supported: 'claimSupported',
  partial: 'claimPartial',
  unavailable: 'claimUnavailable',
} as const;

const formatNumber = formatReportReviewNumber;

function formatDateTime(value?: string | null, locale = 'en') {
  if (!value) {
    return '-';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-US');
}

function availableFactValue(fact?: ReportOperatorFactValue) {
  return fact?.status === 'available' && fact.value !== null ? fact.value : null;
}

function testIdSegment(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildSummary(data: ReportData | null, locale: string) {
  if (!data) {
    return null;
  }

  const coverageChecks = [
    data.summary.text,
    data.analytics.hourlyFootfall.length,
    data.analytics.occupancyCurve.length,
    data.floorPerformance.length,
    data.alerts.byType.length,
    data.analytics.anomalies.length,
    data.analytics.offlineCameras?.length ?? 0,
  ];
  const computedCoveragePct = Math.round(
    (coverageChecks.filter((value) => Boolean(value)).length / coverageChecks.length) * 100,
  );
  const coveragePct =
    typeof data.dataQuality?.coveragePct === 'number'
      ? data.dataQuality.coveragePct
      : computedCoveragePct;
  const topAlert = [...data.alerts.byCategory].sort((left, right) => right.count - left.count)[0];
  const topEntry = [...data.analytics.footfall.entries].sort(
    (left, right) => right.totalIn - left.totalIn,
  )[0];

  return {
    coveragePct,
    topAlert: operatorTerm(topAlert?.category, locale),
    topEntry: displayResourceName(topEntry?.location, 'camera', locale),
    offline: data.kpis.cameraOffline ?? 0,
  };
}

function TemplateInner() {
  const locale = useLocale();
  const t = useTranslations('reports.template');
  const tFacts = useTranslations('reports.page');
  const tScope = useTranslations('analytics.page.incidentPeriod');
  const { status } = useSession();
  const authenticatedScope = useAuthenticatedScope();
  const { access, loading: accessLoading } = useEffectiveAccess();
  const canPreviewTemplate = hasAccess(access, REPORT_TEMPLATE_ACCESS);
  const canFetchTemplatePreview = canFetchProtectedFrontendData({
    status,
    accessLoading,
    access,
    matcher: REPORT_TEMPLATE_ACCESS,
  });
  const params = useSearchParams();
  const { siteId, requestSiteId, ready: siteReady } = useGlobalSiteScope();
  const { sites } = useSites({ enabled: canFetchTemplatePreview });
  const selectedSite = sites.find(row => row.id === requestSiteId);
  const scope = useMemo(() => ({ authenticatedScope, siteId, requestSiteId, siteReady }),
    [authenticatedScope, siteId, requestSiteId, siteReady]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [visibleScope, setVisibleScope] = useState(scope);
  const previewAbort = useRef<AbortController>();
  const browserAbort = useRef<AbortController>();
  const [browserEnabled, setBrowserEnabled] = useState(true);
  const [browserStatus, setBrowserStatus] = useState<BrowserReportStatus>('idle');
  const headless = useMemo(
    () => params?.get('headless') === '1' || params?.get('embed') === '1',
    [params],
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const initialKey = useRef(params?.get('idempotencyKey') ?? undefined);
  const pendingPreview = useRef<{ scope: string; key: string }>();

  const [filters, setFilters] = useState<Filters>(() => ({
    windowMinutes: Number(params?.get('windowMs')) > 0 ? String(Number(params?.get('windowMs')) / 60_000) : '60',
    timezone: params?.get('timezone') ?? '',
  }));
  const [data, setData] = useState<ReportData | null>(null);
  const [html, setHtml] = useState('');
  const [error, setError] = useState<LoadFailure | null>(null);
  const [loading, setLoading] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string>();
  const [documentTab, setDocumentTab] = useState('preview');
  const [loadedPreviewKey, setLoadedPreviewKey] = useState<string>();

  // Clear HTML/facts before commit, including when the next login has the same site.
  if (visibleScope !== scope) {
    setVisibleScope(scope);
    initialKey.current = undefined;
    pendingPreview.current = undefined;
    setPreviewKey(undefined);
    setLoadedPreviewKey(undefined);
    setData(null);
    setHtml('');
    setError(null);
    setLoading(false);
    setBrowserStatus('idle');
    setLastRefreshedAt(null);
  }

  const loadPreview = async (nextFilters = filters) => {
    if (!authenticatedScope || !siteReady || scopeRef.current !== scope || !canFetchTemplatePreview) {
      return;
    }
    setLoading(true);
    setLoadedPreviewKey(undefined);
    setError(null);
    previewAbort.current?.abort();
    const controller = new AbortController();
    previewAbort.current = controller;
    const isCurrent = () => !controller.signal.aborted && scopeRef.current === scope;
    try {
      const request = buildDashboardReportTemplateRequest({
        windowMinutes: nextFilters.windowMinutes,
        site: requestSiteId,
        timezone: nextFilters.timezone,
      });
      const dataUrl = new URL('/web-api/reports/template-data', window.location.origin);
      const scope = JSON.stringify(request);
      const idempotencyKey = pendingPreview.current?.scope === scope
        ? pendingPreview.current.key : initialKey.current ?? crypto.randomUUID();
      initialKey.current = undefined;
      pendingPreview.current = { scope, key: idempotencyKey };
      dataUrl.searchParams.set('idempotencyKey', idempotencyKey);
      if (request.timezone) dataUrl.searchParams.set('timezone', request.timezone);
      if (request.windowMs !== undefined) {
        dataUrl.searchParams.set('windowMs', String(request.windowMs));
      }
      if (request.site) {
        dataUrl.searchParams.set('site', request.site);
      }

      const deviceController = new AbortController();
      browserAbort.current = deviceController;
      const browserPreview = browserEnabled && !headless ? await populateBrowserReport({
        request: { ...request, idempotencyKey },
        fetcher: (url, init) => authenticatedFetch(authenticatedScope, url, init),
        signal: controller.signal, skipSignal: deviceController.signal,
        onStatus: next => { if (isCurrent()) setBrowserStatus(next); },
      }) : null;
      if (!isCurrent()) return;
      const dataRes = browserPreview ? null : await authenticatedFetch(authenticatedScope, dataUrl.toString(), {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
        });

      const dataText = dataRes ? await dataRes.text() : '';
      const dataJson = browserPreview ?? (dataText ? (JSON.parse(dataText) as TemplateDataResponse) : null);
      const payload =
        dataJson && (dataJson as ReportData).meta
          ? (dataJson as ReportData)
          : dataJson && 'data' in dataJson
            ? ((dataJson.data as ReportData) ?? null)
            : null;
      const nextHtml = dataJson && 'html' in dataJson && typeof dataJson.html === 'string' ? dataJson.html : '';
      if (!isCurrent()) return;

      if ((!browserPreview && !dataRes?.ok) || !payload) {
        throw new Error('reportUnavailable');
      }
      if (!nextHtml) {
        throw new Error('previewUnavailable');
      }

      setData(payload);
      setHtml(nextHtml);
      setPreviewKey(idempotencyKey);
      pendingPreview.current = undefined;
      setLastRefreshedAt(new Date().toLocaleString());
    } catch (err) {
      if (!isCurrent()) return;
      setData(null);
      setHtml('');
      setPreviewKey(undefined);
      setLastRefreshedAt(null);
      const reason = err instanceof RangeError ? 'invalidTimezone' : err instanceof Error ? err.message : '';
      setError(
        reason === 'reportUnavailable' || reason === 'previewUnavailable' || reason === 'invalidTimezone'
          ? reason
          : 'loadFailedGeneric',
      );
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  useEffect(() => {
    if (!authenticatedScope || !siteReady || !canFetchTemplatePreview) {
      return;
    }
    void loadPreview();
    return () => previewAbort.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticatedScope, siteReady, canFetchTemplatePreview, scope]);

  const summary = buildSummary(data, locale);
  const operatorFacts = data?.operatorFacts;

  const formatReportFact = (fact?: ReportOperatorFactValue) => {
    const value = availableFactValue(fact);
    return value === null ? tFacts('unavailable') : formatNumber(value);
  };

  const formatCrossings = (entries?: ReportOperatorFactValue, exits?: ReportOperatorFactValue) => {
    const entryValue = availableFactValue(entries);
    const exitValue = availableFactValue(exits);
    if (entryValue === null || exitValue === null) {
      return tFacts('unavailable');
    }
    return tFacts('crossingPair', {
      entries: tFacts('entryCount', {
        count: entryValue,
        formattedCount: formatNumber(entryValue),
      }),
      exits: tFacts('exitCount', { count: exitValue, formattedCount: formatNumber(exitValue) }),
    });
  };

  const canPrint = canFetchTemplatePreview && !loading && Boolean(previewKey) &&
    loadedPreviewKey === previewKey && documentTab === 'preview';
  const canExportCsv = canFetchTemplatePreview && !loading && Boolean(previewKey && data?.meta.reportId) &&
    Boolean(data?.reportBusinessAnalysis?.sections.some(section => section.metrics.length));
  const handleExportCsv = () => {
    if (!canExportCsv || !data || !siteReady || scopeRef.current !== scope || visibleScope !== scope) return;
    const csv = buildReportPreviewCsv(data);
    if (csv) downloadTextFile('report-' + data.meta.reportId.replace(/[^a-zA-Z0-9_-]/g, '_') + '.csv',
      csv, 'text/csv;charset=utf-8');
  };
  const handlePrint = () => {
    if (!canPrint || !siteReady || scopeRef.current !== scope || visibleScope !== scope) return;
    iframeRef.current?.contentWindow?.print();
  };

  if (status === 'loading' || accessLoading || (status === 'authenticated' && (!authenticatedScope || !siteReady))) {
    return <div className="text-muted-foreground p-8 text-sm">{t('loading')}</div>;
  }

  if (status !== 'authenticated') {
    return (
      <AccessDeniedState
        title={t('signInTitle')}
        message={t('signInMessage')}
        actionLabel={t('signInAction')}
        actionHref="/login"
      />
    );
  }

  if (!canPreviewTemplate) {
    return (
      <AccessDeniedState
        title={t('noAccessTitle')}
        message={t('noAccessMessage')}
        actionLabel={t('noAccessAction')}
        actionHref="/reports"
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-6 text-slate-950 md:px-6">
      {error ? <div role="alert" className="p-8 text-sm text-red-600">{t(error)}</div> : null}
      {!headless ? (
        <header className="mx-auto mb-4 flex max-w-[1680px] flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
              {t('eyebrow')}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
              {t('title')}
            </h1>
            <p className="mt-1 max-w-3xl text-sm text-slate-600">{t('description')}</p>
          </div>
          <div className="flex items-center gap-2">
            {lastRefreshedAt ? (
              <span className="hidden text-xs text-slate-500 md:inline">
                {t('lastRefreshedAt')}: {lastRefreshedAt}
              </span>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className="bg-slate-950 text-white hover:bg-slate-800 hover:text-white"
              asChild
            >
              <Link href={buildReportScopeLink('/reports', {
                windowMs: data?.meta.runContext?.from && data.meta.runContext.to
                  ? Date.parse(data.meta.runContext.to) - Date.parse(data.meta.runContext.from) : undefined,
                site: requestSiteId,
                idempotencyKey: previewKey,
                timezone: data?.meta.runContext?.timezone,
              })}>{t('backToReports')}</Link>
            </Button>
          </div>
        </header>
      ) : null}

      <div className="mx-auto grid max-w-[1680px] gap-4 xl:grid-cols-[280px_minmax(720px,1fr)_320px]">
        {!headless ? (
          <aside className="space-y-4">
            <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div>
                <h2 className="text-sm font-semibold text-slate-950">{t('controlsTitle')}</h2>
                <p className="mt-1 text-xs text-slate-500">{t('controlsDescription')}</p>
              </div>
              <div className="mt-4 space-y-3">
                <Input
                  value={filters.windowMinutes}
                  onChange={(event) =>
                    setFilters((current) => ({ ...current, windowMinutes: event.target.value }))
                  }
                  placeholder={t('windowPlaceholder')}
                  className="bg-white"
                />
                <div className="rounded-md border px-3 py-2 text-sm" data-testid="report-global-site">
                  {tFacts('siteLabel')}: {requestSiteId ? displayResourceName(selectedSite?.name, 'site', locale) : tScope('allSites')}
                </div>
                <Input
                  aria-label={t('timezoneLabel')}
                  value={filters.timezone}
                  onChange={event => setFilters(current => ({ ...current, timezone: event.target.value }))}
                  placeholder={t('timezonePlaceholder')}
                  className="text-foreground"
                />
                <div className="grid grid-cols-2 gap-2">
                  <Button type="button" onClick={() => void loadPreview()} disabled={loading}>
                    {loading ? t('loading') : t('refresh')}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="bg-slate-950 text-white hover:bg-slate-800 hover:text-white"
                    onClick={handlePrint}
                    disabled={!canPrint}
                  >
                    {t('print')}
                  </Button>
                </div>
                <ReportBrowserControl enabled={browserEnabled} onChange={setBrowserEnabled}
                  status={browserStatus} onSkip={() => browserAbort.current?.abort()} />
              </div>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-950">{t('periodTitle')}</h2>
              <dl className="mt-3 space-y-3 text-sm">
                <div>
                  <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                    {t('siteLabel')}
                  </dt>
                  <dd className="mt-1 font-medium text-slate-950">{data?.meta.siteName ?? '-'}</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                    {t('fromLabel')}
                  </dt>
                  <dd className="mt-1 text-slate-700">
                    {formatDateTime(data?.meta.dateFrom, data?.meta.locale)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                    {t('toLabel')}
                  </dt>
                  <dd className="mt-1 text-slate-700">
                    {formatDateTime(data?.meta.dateTo ?? data?.meta.generatedAt, data?.meta.locale)}
                  </dd>
                </div>
              </dl>
            </section>
          </aside>
        ) : null}

        <main className="min-w-0">
          <Tabs value={documentTab} onValueChange={value => {
            setLoadedPreviewKey(undefined);
            setDocumentTab(value);
          }} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <div>
                <h2 className="text-sm font-semibold text-slate-950">{t('documentTitle')}</h2>
                <p className="mt-1 text-xs text-slate-500">{t('documentDescription')}</p>
              </div>
              <div className="flex items-center gap-2">
                <TabsList>
                  <TabsTrigger value="preview">{t('previewTab')}</TabsTrigger>
                  <TabsTrigger value="review">{t('reviewTab')}</TabsTrigger>
                </TabsList>
                {canExportCsv ? (
                  <Button type="button" variant="outline" onClick={handleExportCsv}>
                    {locale === 'ar' ? 'تصدير مقاييس المعاينة بصيغة CSV' : 'Export preview metrics as CSV'}
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  className="bg-slate-950 text-white hover:bg-slate-800 hover:text-white"
                  onClick={handlePrint}
                  disabled={!canPrint}
                >
                  {t('print')}
                </Button>
              </div>
            </div>

            <TabsContent value="preview" className="border-0 bg-transparent p-0">
              <div className="mb-3 grid gap-3 md:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                    {t('reference')}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-950">
                    {data?.meta.reportId ?? '-'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                    {t('coverage')}
                  </div>
                  <div className="mt-1 text-base font-semibold text-slate-950">
                    {summary?.coveragePct ?? '-'}%
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                    {t('topAlert')}
                  </div>
                  <div className="mt-1 truncate text-base font-semibold text-slate-950">
                    {summary?.topAlert ?? '-'}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                    {t('offlineCameras')}
                  </div>
                  <div className="mt-1 text-base font-semibold text-slate-950">
                    {formatNumber(summary?.offline)}
                  </div>
                </div>
              </div>
              {html ? (
                <div className="overflow-hidden rounded-lg border border-slate-300 bg-slate-300 shadow-sm">
                  <iframe
                    key={previewKey}
                    ref={iframeRef}
                    title={t('documentFrameTitle')}
                    srcDoc={html}
                    onLoad={event => {
                      if (event.currentTarget === iframeRef.current) setLoadedPreviewKey(previewKey);
                    }}
                    sandbox="allow-same-origin allow-modals"
                    className="h-[calc(100vh-11rem)] min-h-[760px] w-full bg-white"
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
                  {t('loading')}
                </div>
              )}
            </TabsContent>

            <TabsContent value="review" className="border-0 bg-transparent p-0">
              <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                <div>
                  <h2 className="text-sm font-semibold text-slate-950">{t('reviewTab')}</h2>
                  <p className="mt-1 text-xs text-slate-500">{t('reviewDescription')}</p>
                </div>
                <div className="grid gap-3 md:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                      {t('coverage')}
                    </div>
                    <div className="mt-1 font-semibold text-slate-950">
                      {summary?.coveragePct ?? '-'}%
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                      {t('topAlert')}
                    </div>
                    <div className="mt-1 font-semibold text-slate-950">
                      {summary?.topAlert ?? '-'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                      {t('topEntry')}
                    </div>
                    <div className="mt-1 font-semibold text-slate-950">
                      {summary?.topEntry ?? '-'}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] uppercase tracking-[0.08em] text-slate-500">
                      {tFacts('mallPeopleEstimate')}
                    </div>
                    <div
                      className="mt-1 font-semibold text-slate-950"
                      data-testid="report-mall-people-estimate"
                      data-status={
                        data?.kpis.mallPeopleEstimate === undefined ||
                        data?.kpis.mallPeopleEstimate === null
                          ? 'unavailable'
                          : 'available'
                      }
                    >
                      {formatNumber(data?.kpis.mallPeopleEstimate, t('unavailable'))}
                    </div>
                  </div>
                </div>
              </section>
            </TabsContent>
          </Tabs>
        </main>

        {!headless ? (
          <aside className="space-y-4">
            <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-950">{t('factsTitle')}</h2>
                <Badge variant="secondary">
                  {t('coverageBadge', { pct: summary?.coveragePct ?? '-' })}
                </Badge>
              </div>
              {operatorFacts?.status === 'available' ? (
                <div className="mt-3 divide-y divide-slate-200 text-sm">
                  {operatorFacts.areas.map((area) => (
                    <div
                      key={area.id}
                      className="flex items-start justify-between gap-4 py-3 first:pt-0"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-950">{area.label}</div>
                        <div className="mt-0.5 text-xs text-slate-500">
                          {tFacts('peopleHereNow')}
                        </div>
                      </div>
                      <div
                        className="shrink-0 text-end font-semibold text-slate-950"
                        data-testid={`report-area-${testIdSegment(area.id)}-value`}
                        data-status={area.currentPeople.status}
                      >
                        {formatReportFact(area.currentPeople)}
                      </div>
                    </div>
                  ))}
                  {operatorFacts.boundaries.map((boundary) => (
                    <div key={boundary.id} className="divide-y divide-slate-200">
                      <div className="flex items-start justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-950">{boundary.label}</div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {tFacts('latestActivity')}
                          </div>
                        </div>
                        <div
                          className="shrink-0 text-end font-semibold text-slate-950"
                          data-testid={`report-boundary-${testIdSegment(boundary.id)}-latest`}
                        >
                          {formatCrossings(boundary.latestEntries, boundary.latestExits)}
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-950">{boundary.label}</div>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {tFacts('reportingDayTotals')}
                          </div>
                        </div>
                        <div
                          className="shrink-0 text-end font-semibold text-slate-950"
                          data-testid={`report-boundary-${testIdSegment(boundary.id)}-day-totals`}
                        >
                          {formatCrossings(boundary.dayEntries, boundary.dayExits)}
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-4 py-3">
                        <div className="font-medium text-slate-950">
                          {boundary.label} · {tFacts('mallPeopleEstimate')}
                        </div>
                        <div
                          className="shrink-0 text-end font-semibold text-slate-950"
                          data-testid={`report-boundary-${testIdSegment(boundary.id)}-estimate`}
                          data-status={boundary.mallEstimate.status}
                        >
                          {formatReportFact(boundary.mallEstimate)}
                        </div>
                      </div>
                    </div>
                  ))}
                  {operatorFacts.reportingTime ? (
                    <div className="flex items-start justify-between gap-4 pt-3">
                      <div className="font-medium text-slate-950">{tFacts('reportingTime')}</div>
                      <div
                        className="max-w-[11rem] text-end font-semibold text-slate-950"
                        data-testid="report-reporting-time"
                      >
                        {tFacts('reportingTimeValue', {
                          timezone: operatorFacts.reportingTime.ianaTimezone,
                          start: operatorFacts.reportingTime.businessDayStartsAt,
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : operatorFacts ? (
                <p className="mt-3 text-sm text-slate-500" data-status="unavailable">
                  {tFacts(operatorFacts.reason === 'aggregate_operator_facts_not_supported' ? 'reportFactsSingleSite' : 'reportFactsUnavailable')}
                </p>
              ) : (
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                      {t('entries')}
                    </dt>
                    <dd className="mt-1 font-semibold text-slate-950">
                      {formatNumber(data?.kpis.totalEntries)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                      {t('alerts')}
                    </dt>
                    <dd className="mt-1 font-semibold text-slate-950">
                      {formatNumber(data?.alerts.total)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                      {t('cameras')}
                    </dt>
                    <dd className="mt-1 font-semibold text-slate-950">
                      {formatNumber(data?.kpis.cameraTotal)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-[0.08em] text-slate-500">
                      {t('offline')}
                    </dt>
                    <dd className="mt-1 font-semibold text-slate-950">
                      {formatNumber(summary?.offline)}
                    </dd>
                  </div>
                </dl>
              )}
            </section>

            {operatorFacts?.status === 'available' ? null : (
              <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                <h2 className="text-sm font-semibold text-slate-950">{t('summaryTitle')}</h2>
                <p className="mt-3 text-sm leading-6 text-slate-700">
                  {data?.summary.text || t('noSummary')}
                </p>
              </section>
            )}

            <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-950">{t('evidenceTitle')}</h2>
                <Badge variant="outline" className="text-slate-700">
                  {t('supportedClaims', { count: data?.evidence?.coverage.supported ?? 0 })}
                </Badge>
              </div>
              <div className="mt-3 space-y-3">
                {(data?.evidence?.claims ?? []).map((claim) => (
                  <div key={claim.id} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-500">{claim.id}</span>
                      <Badge variant={claim.status === 'supported' ? 'default' : 'secondary'}>
                        {t(CLAIM_STATUS_LABEL_KEYS[claim.status])}
                      </Badge>
                    </div>
                    <p className="mt-2 text-xs leading-5 text-slate-700">{claim.text}</p>
                  </div>
                ))}
                {data?.evidence?.claims?.length ? null : (
                  <p className="text-sm text-slate-500">{t('noEvidence')}</p>
                )}
              </div>
            </section>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

export default function ReportTemplatePage() {
  const t = useTranslations('reports.template');

  return (
    <Suspense fallback={<div className="p-8 text-slate-500">{t('loading')}</div>}>
      <TemplateInner />
    </Suspense>
  );
}
