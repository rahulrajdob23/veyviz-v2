'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocale } from 'next-intl';
import { z } from 'zod';
import { AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { displayResourceName } from '@veyviz/shared/dist/domain/operator-presentation';
import { IncidentTaskStatusV3ResultSchema, TicketCommandTowerFilterChoicesV3Schema, TicketDrilldownQuerySchema,
  type TicketDrilldownQuery } from '@veyviz/contracts/dist/incident-task-context-v3';
import { ref } from '@veyviz/contracts/dist/response-policy-v1';
import { TicketCommandTower, TicketDetailRequestError, type TicketCommandTowerProps } from './ticket-command-tower';

const count = z.number().int().min(0).max(500);
export const SiteRowSchema = z.object({ siteId: ref, label: ref, total: count, unattended: count, sla_breached: count,
  in_progress: count, pending_verify: count, resolved: count }).strict().refine(row =>
  [row.unattended, row.sla_breached, row.in_progress, row.pending_verify, row.resolved].every(amount => amount <= row.total));
const ScopeSchema = z.object({ tenantId: ref, query: TicketDrilldownQuerySchema });
const ReadResultSchema = z.discriminatedUnion('status', [
  ScopeSchema.extend({ status: z.literal('sites'), sites: z.array(SiteRowSchema).max(16),
    filterChoices: TicketCommandTowerFilterChoicesV3Schema.optional() }).strict(),
  ScopeSchema.extend({ status: z.literal('tickets'), tickets: z.array(IncidentTaskStatusV3ResultSchema.options[1]).max(50),
    nextCursor: z.string().min(1).max(1024).optional() }).strict(),
  ScopeSchema.extend({ status: z.literal('unavailable') }).strict(),
  ScopeSchema.extend({ status: z.literal('denied') }).strict(),
]);

type SiteRow = z.infer<typeof SiteRowSchema>;
type ReadResult = z.infer<typeof ReadResultSchema>;
type View = ReadResult | { status: 'loading' };
type Ticket = Extract<ReadResult, { status: 'tickets' }>['tickets'][number];
type Selection = NonNullable<TicketCommandTowerProps['selection']>;

export type TicketCommandTowerPortfolioProps = Pick<TicketCommandTowerProps, 'authorityKey' | 'canRead' | 'read' | 'transition'> & {
  enabled?: boolean;
  tenantId: string;
  from: number;
  to: number;
  /** Normalize each authorized owner read with its exact query and tenant. */
  readDrilldown: (query: TicketDrilldownQuery, signal: AbortSignal) => Promise<ReadResult>;
};

function ticketSelection(ticket: Ticket): Selection {
  const { tenantId, siteId, registryId, incidentId, eventId } = ticket;
  return { tenantId, siteId, registryId, incidentId, eventId, cycleId: ticket.task.cycleId };
}

function selectionKey(selection: Selection) { return JSON.stringify(selection); }

function rankSites(sites: SiteRow[]) {
  return [...sites].sort((a, b) => b.sla_breached - a.sla_breached || b.unattended - a.unattended || b.total - a.total || a.label.localeCompare(b.label));
}

function useDrilldown(tenantId: string, query: TicketDrilldownQuery | null, refresh: number, read: TicketCommandTowerPortfolioProps['readDrilldown']): View {
  const [settled, setSettled] = useState<{ query: TicketDrilldownQuery; refresh: number; value: ReadResult } | null>(null);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const fail = (status: 'denied' | 'unavailable') => ({ status, tenantId, query });
    const load = async () => {
      let value: ReadResult;
      try {
        const result = ReadResultSchema.parse(await read(query, controller.signal));
        if (result.tenantId !== tenantId || JSON.stringify(result.query) !== JSON.stringify(query)) value = fail('denied');
        else if (result.status === 'sites') {
          const ids = new Set(result.sites.map(site => site.siteId));
          value = query.level === 'tickets' || ids.size !== result.sites.length ||
            (result.filterChoices !== undefined && (query.level !== 'site' || query.includeFilterChoices !== '1')) ||
            (query.siteId && result.sites.some(site => site.siteId !== query.siteId)) ? fail('denied') : result;
        } else if (result.status === 'tickets') {
          const ids = new Set(result.tickets.map(ticket => selectionKey(ticketSelection(ticket))));
          value = query.level !== 'tickets' || ids.size !== result.tickets.length || result.tickets.length > query.limit ||
            (result.nextCursor !== undefined && result.nextCursor === query.cursor) ||
            result.tickets.some(ticket => ticket.tenantId !== tenantId || ticket.siteId !== query.siteId ||
              (query.staffGroupId !== undefined && ticket.task.assignedGroupId !== query.staffGroupId)) ? fail('denied') : result;
        } else value = result;
      } catch (error) {
        value = fail(error instanceof TicketDetailRequestError && [401, 403, 404].includes(error.status) ? 'denied' : 'unavailable');
      }
      if (!controller.signal.aborted) setSettled({ query, refresh, value });
    };
    void load();
    return () => controller.abort();
  }, [tenantId, query, refresh, read]);
  return settled?.query === query && settled.refresh === refresh ? settled.value : { status: 'loading' };
}

export function TicketCommandTowerPortfolio(props: TicketCommandTowerPortfolioProps) {
  if (props.enabled !== true) return null;
  return <Portfolio key={JSON.stringify([props.authorityKey, props.tenantId, props.from, props.to, props.canRead])} {...props} />;
}

function Portfolio(props: TicketCommandTowerPortfolioProps) {
  const { readDrilldown, tenantId, canRead, from, to } = props;
  const locale = useLocale();
  const rtl = locale.startsWith('ar');
  const t = (en: string, ar: string) => rtl ? ar : en;
  const [siteId, setSiteId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const sitesHeadingId = useId();
  const sitesHeading = useRef<HTMLHeadingElement | null>(null);
  const returning = useRef(false);
  useEffect(() => {
    if (!siteId && returning.current) { sitesHeading.current?.focus(); returning.current = false; }
  }, [siteId]);
  const query = useMemo(() => {
    const parsed = TicketDrilldownQuerySchema.safeParse({ level: 'portfolio', from, to });
    return canRead && parsed.success ? parsed.data : null;
  }, [from, to, canRead]);
  const view = useDrilldown(tenantId, query, refresh, readDrilldown);
  const selected = view.status === 'sites' ? view.sites.find(site => site.siteId === siteId) : undefined;
  const ranked = view.status === 'sites' ? rankSites(view.sites) : [];
  const sitesWithBreaches = ranked.filter(site => site.sla_breached > 0).length;
  const number = new Intl.NumberFormat(locale);
  const denied = !canRead || view.status === 'denied';
  if (denied) return <p role="alert" dir={rtl ? 'rtl' : 'ltr'}>{t('Ticket portfolio is unavailable for your access.', 'محفظة التذاكر غير متاحة لصلاحياتك.')}</p>;

  return <section dir={rtl ? 'rtl' : 'ltr'} aria-label={t('Ticket portfolio', 'محفظة التذاكر')} className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{t('Ticket portfolio', 'محفظة التذاكر')}</h2>
      <Button variant="outline" disabled={!query || view.status === 'loading'} onClick={() => { setSiteId(null); setRefresh(value => value + 1); }}>{t('Refresh portfolio', 'تحديث المحفظة')}</Button>
    </div>
    {!query || view.status === 'unavailable' ? <p role="alert">{t('Ticket portfolio could not be read.', 'تعذرت قراءة محفظة التذاكر.')}</p> :
      view.status === 'loading' ? <p role="status">{t('Loading sites…', 'جارٍ تحميل المواقع…')}</p> : null}
    {view.status === 'sites' && !view.sites.length && <p>{t('No sites in this portfolio.', 'لا توجد مواقع في هذه المحفظة.')}</p>}
    {view.status === 'sites' && !selected && ranked.length > 0 && <>
      {sitesWithBreaches > 0 && <BreachWarning label={t('SLA breaches reported in this portfolio', 'تم الإبلاغ عن تجاوز مدة الاستجابة في هذه المحفظة')}
        detail={`${t('Sites with reported breaches', 'المواقع التي أبلغت عن تجاوزات')}: ${number.format(sitesWithBreaches)}`} />}
      <Metrics locale={locale} metrics={[[t('Sites in scope', 'المواقع ضمن النطاق'), ranked.length],
        [t('Sites with unattended tickets', 'المواقع التي بها تذاكر دون استجابة'), ranked.filter(site => site.unattended > 0).length],
        [t('Sites with SLA breaches', 'المواقع التي تجاوزت مدة الاستجابة'), sitesWithBreaches, 'critical']]} />
      <div className="border-border bg-card overflow-hidden rounded-xl border">
        <div className="border-border border-b px-4 py-3">
          <h3 ref={sitesHeading} tabIndex={-1} id={sitesHeadingId} className="font-semibold">{t('Portfolio by site', 'المحفظة حسب الموقع')}</h3>
          <p className="text-muted-foreground text-sm">{t('Sites with the most breaches appear first.', 'تظهر المواقع التي لديها أكبر عدد من التجاوزات أولاً.')}</p>
        </div>
        <div className="overflow-x-auto">
          <table aria-labelledby={sitesHeadingId} className="w-full text-start text-sm">
            <thead className="bg-muted/40 text-muted-foreground"><tr>
              <th scope="col" className="px-4 py-2 text-start">{t('Site', 'الموقع')}</th>
              <th scope="col" className="px-4 py-2 text-end">{t('Unattended', 'دون استجابة')}</th>
              <th scope="col" className="px-4 py-2 text-end">{t('SLA breaches', 'تجاوزات مدة الاستجابة')}</th>
              <th scope="col" className="px-4 py-2 text-end">{t('Total tickets', 'إجمالي التذاكر')}</th>
              <th scope="col" className="px-4 py-2 text-end">{t('Drill down', 'التفاصيل')}</th>
            </tr></thead>
            <tbody className="divide-border divide-y">{ranked.map(site => <tr key={site.siteId} className="hover:bg-muted/25">
              <th scope="row" className="px-4 py-3 text-start font-medium">{displayResourceName(site.label, 'site', locale)}</th>
              <td className="px-4 py-3 text-end tabular-nums"><Badge variant={site.unattended ? 'outline' : 'muted'}>{number.format(site.unattended)}</Badge></td>
              <td className="px-4 py-3 text-end tabular-nums"><Badge variant={site.sla_breached ? 'destructive' : 'muted'}>{number.format(site.sla_breached)}</Badge></td>
              <td className="px-4 py-3 text-end tabular-nums">{number.format(site.total)}</td>
              <td className="px-4 py-3 text-end"><Button size="sm" variant="ghost" onClick={() => setSiteId(site.siteId)}
                aria-label={`${t('Open site', 'فتح الموقع')} · ${displayResourceName(site.label, 'site', locale)}`}>
                {t('Open site', 'فتح الموقع')}{rtl ? <ChevronLeft aria-hidden="true" className="ms-1 size-4" /> : <ChevronRight aria-hidden="true" className="ms-1 size-4" />}
              </Button></td>
            </tr>)}</tbody>
          </table>
        </div>
      </div>
    </>}
    {selected && <TicketCommandTowerSite key={selected.siteId} {...props} siteId={selected.siteId} locale={locale} onBack={() => { returning.current = true; setSiteId(null); }} />}
  </section>;
}

export function TicketCommandTowerSite({ siteId, locale, onBack, siteLabel, onRefreshWindow, from, to, tenantId,
  readDrilldown, authorityKey, read, transition, canRead, liveLayout }: TicketCommandTowerPortfolioProps & {
  siteId: string; locale: string; onBack?: () => void; siteLabel?: string; onRefreshWindow?: () => void; liveLayout?: boolean;
}) {
  const t = (en: string, ar: string) => locale.startsWith('ar') ? ar : en;
  const [refresh, setRefresh] = useState(0);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState<TicketDrilldownQuery['state']>('all');
  const [areaId, setAreaId] = useState<string>();
  const [staffGroupId, setStaffGroupId] = useState<string>();
  const [selection, setSelection] = useState<Selection | null>(null);
  const refreshAfterClose = useRef(false);
  const ticketHeadingId = useId();
  const back = useRef<HTMLButtonElement | null>(null);
  const hasPortfolio = Boolean(onBack);
  const showSummary = hasPortfolio || liveLayout === true;
  useEffect(() => { back.current?.focus(); }, []);
  const siteQuery = useMemo(() => canRead && showSummary
    ? TicketDrilldownQuerySchema.parse({ level: 'site', siteId, from, to,
      ...(liveLayout && { includeFilterChoices: '1' }) }) : null, [canRead, showSummary, siteId, from, to, liveLayout]);
  const site = useDrilldown(tenantId, siteQuery, refresh, readDrilldown);
  const summary = site.status === 'sites' ? site.sites.find(item => item.siteId === siteId) : undefined;
  const choices = summary && site.status === 'sites' ? site.filterChoices : undefined;
  const activeAreaId = choices?.areas.some(area => area.areaId === areaId) ? areaId : undefined;
  const activeGroupId = staffGroupId && choices?.staffGroupIds.includes(staffGroupId) ? staffGroupId : undefined;
  const exactFilters = areaId === activeAreaId && staffGroupId === activeGroupId;
  const canList = canRead && exactFilters && (!hasPortfolio || Boolean(summary));
  const ticketQuery = useMemo(() => canList ? TicketDrilldownQuerySchema.parse({ level: 'tickets', siteId, from, to, state,
    ...(areaId && { areaId }), ...(staffGroupId && { staffGroupId }), ...(cursor && { cursor }) }) : null,
    [canList, siteId, from, to, state, areaId, staffGroupId, cursor]);
  const tickets = useDrilldown(tenantId, ticketQuery, refresh, readDrilldown);
  const visibleSelection = selection && tickets.status === 'tickets' && tickets.tickets.some(item =>
    selectionKey(ticketSelection(item)) === selectionKey(selection)) ? selection : null;
  function closeInvestigation() {
    setSelection(null);
    if (refreshAfterClose.current) {
      refreshAfterClose.current = false;
      setRefresh(value => value + 1);
    }
  }
  const denied = !canRead || site.status === 'denied' || (tickets.status === 'denied' && !areaId && !staffGroupId);
  const rtl = locale.startsWith('ar');
  const number = new Intl.NumberFormat(locale);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' });
  const urgent = liveLayout && tickets.status === 'tickets'
    ? tickets.tickets.filter(({ task }) => (task.state === 'unclaimed' || task.state === 'assigned') &&
      task.acceptanceDueAt !== undefined && task.acceptanceDueAt < to)
      .sort((a, b) => (a.task.acceptanceDueAt ?? 0) - (b.task.acceptanceDueAt ?? 0))[0]
    : undefined;
  const urgentDue = urgent?.task.acceptanceDueAt;
  const filters: [TicketDrilldownQuery['state'], string][] = [
    ['all', t('All tickets', 'كل التذاكر')], ['unattended', t('Unattended', 'دون استجابة')],
    ['sla_breached', t('SLA breached', 'تجاوزت مدة الاستجابة')], ['in_progress', t('In progress', 'قيد المعالجة')],
    ['pending_verify', t('Pending verification', 'بانتظار التحقق')], ['resolved', t('Resolved', 'محلولة')],
  ];
  const taskState = { unclaimed: t('Unclaimed', 'غير مستلمة'), assigned: t('Assigned', 'معيّنة'), accepted: t('Accepted', 'مقبولة'),
    attended: t('Attended', 'تمت مباشرتها'), resolved: t('Resolved', 'محلولة'), verified: t('Verified', 'تم التحقق منها') };
  const severity = { critical: t('Critical', 'حرجة'), high: t('High', 'مرتفعة'), medium: t('Medium', 'متوسطة'), low: t('Low', 'منخفضة') };

  return <section aria-label={t('Site drill-down', 'تفاصيل الموقع')} className="space-y-4">
    <div className="flex flex-wrap items-center gap-2">
      {onBack && <Button ref={back} variant="outline" onClick={onBack}>{t('Back to sites', 'الرجوع إلى المواقع')}</Button>}
      {!denied && (summary?.label || siteLabel) && <h2 className="font-semibold" aria-current="location">{displayResourceName(summary?.label || siteLabel || '', 'site', locale)}</h2>}
      {onRefreshWindow && !denied && <span className="text-sm text-muted-foreground">{t('Last 24 hours', 'آخر 24 ساعة')}</span>}
      {!denied && <Button className="ms-auto" variant="outline"
        disabled={onBack || !exactFilters ? site.status === 'loading' : tickets.status === 'loading'}
        onClick={() => { setSelection(null); setCursor(undefined); onRefreshWindow?.(); setRefresh(value => value + 1); }}>{t('Refresh site', 'تحديث الموقع')}</Button>}
    </div>
    {denied ? <p role="alert">{t('This site is unavailable for your access.', 'هذا الموقع غير متاح لصلاحياتك.')}</p> :
      onBack && site.status === 'loading' ? <p role="status">{t('Loading site…', 'جارٍ تحميل الموقع…')}</p> :
        onBack && !summary ? <p role="alert">{t('Site totals could not be read.', 'تعذرت قراءة إجماليات الموقع.')}</p> : <>
          {urgent && urgentDue !== undefined && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gradient-to-r from-red-700 to-rose-700 p-3.5 text-white shadow-sm">
              <div className="flex items-center gap-3">
                <AlertTriangle aria-hidden="true" className="size-5 shrink-0" />
                <div><p className="text-xs font-bold uppercase tracking-wider">{t('Unattended ticket past acceptance due', 'تذكرة دون استجابة تجاوزت موعد القبول')}</p>
                  <p className="text-sm font-semibold"><bdi>{urgent.eventId}</bdi></p></div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                <span>{t('Owner', 'المسؤول')} · <bdi>{urgent.task.assigneeId ?? t('Unassigned', 'دون مسؤول معيّن')}</bdi></span>
                <span>{t('Acceptance due', 'موعد القبول')} · {date.format(urgentDue)}</span>
                <button type="button" aria-haspopup="dialog" className="rounded-lg border border-white/40 bg-white/15 px-3 py-1.5 hover:bg-white/25"
                  onClick={() => setSelection(ticketSelection(urgent))}>{t('Inspect ticket', 'عرض التذكرة')}</button>
              </div>
            </div>}
          {liveLayout && !summary && (site.status === 'loading'
            ? <p role="status">{t('Loading site totals…', 'جارٍ تحميل إجماليات الموقع…')}</p>
            : <p role="status">{t('Site totals could not be read.', 'تعذرت قراءة إجماليات الموقع.')}</p>)}
          {summary && summary.sla_breached > 0 && <BreachWarning label={t('SLA breaches reported at this site', 'تم الإبلاغ عن تجاوز مدة الاستجابة في هذا الموقع')}
            detail={`${t('Reported breaches', 'التجاوزات المبلغ عنها')}: ${number.format(summary.sla_breached)}`} />}
          {summary && <Metrics locale={locale} metrics={[[t('Unattended', 'دون استجابة'), summary.unattended],
            [t('SLA breaches', 'تجاوزات مدة الاستجابة'), summary.sla_breached, 'critical'],
            [t('Pending verification', 'بانتظار التحقق'), summary.pending_verify], [t('Total tickets', 'إجمالي التذاكر'), summary.total]]} />}
          <div className={liveLayout ? 'space-y-3 overflow-hidden rounded-2xl border bg-card p-4 shadow-sm' : 'border-border bg-card space-y-3 rounded-xl border p-4'}>
          <h3 id={ticketHeadingId} className="font-semibold">{t('Site tickets', 'تذاكر الموقع')}</h3>
          {choices && exactFilters && <div className="flex flex-wrap gap-2">
            {choices.areas.length > 0 && <label className="grid gap-1 text-sm">
              {t('Area', 'المنطقة')}
              <select className="border-input bg-background rounded-md border px-3 py-2" value={activeAreaId ?? ''}
                onChange={event => { setAreaId(event.currentTarget.value || undefined); setSelection(null); setCursor(undefined); }}>
                <option value="">{t('All areas', 'جميع المناطق')}</option>
                {choices.areas.map(area => <option key={area.areaId} value={area.areaId}>{area.label ?? area.areaId}</option>)}
              </select>
            </label>}
            {choices.staffGroupIds.length > 0 && <label className="grid gap-1 text-sm">
              {t('Staff group reference', 'مرجع مجموعة الموظفين')}
              <select className="border-input bg-background rounded-md border px-3 py-2" value={activeGroupId ?? ''}
                onChange={event => { setStaffGroupId(event.currentTarget.value || undefined); setSelection(null); setCursor(undefined); }}>
                <option value="">{t('All staff groups', 'جميع مجموعات الموظفين')}</option>
                {choices.staffGroupIds.map(id => <option key={id} value={id}>{id}</option>)}
              </select>
            </label>}
          </div>}
          <div role="group" aria-label={t('Ticket status filters', 'تصفية حسب حالة التذكرة')} className="flex flex-wrap gap-2">
            {filters.map(([value, label]) => <Button key={value} size="sm" variant={state === value ? 'default' : 'outline'} aria-pressed={state === value}
              onClick={() => { setSelection(null); setCursor(undefined); setState(value); }}>{label}</Button>)}
          </div>
          {!exactFilters && site.status !== 'loading' && <div className="flex flex-wrap items-center gap-2">
            <p role="status">{t('The selected filters are unavailable.', 'عوامل التصفية المختارة غير متاحة.')}</p>
            <Button size="sm" variant="outline" onClick={() => {
              setAreaId(undefined); setStaffGroupId(undefined); setSelection(null); setCursor(undefined);
            }}>{t('Clear area and group filters', 'مسح عوامل تصفية المنطقة والمجموعة')}</Button>
          </div>}
          {tickets.status === 'loading' && (exactFilters || site.status === 'loading') &&
            <p role="status">{t('Loading tickets…', 'جارٍ تحميل التذاكر…')}</p>}
          {tickets.status === 'unavailable' && <p role="alert">{t('Site tickets could not be read.', 'تعذرت قراءة تذاكر الموقع.')}</p>}
          {tickets.status === 'denied' && <p role="alert">{t('This ticket selection is unavailable.', 'اختيار التذاكر هذا غير متاح.')}</p>}
          {tickets.status === 'tickets' && <>
            {!tickets.tickets.length && <p>{t('No tickets in this selection.', 'لا توجد تذاكر في هذا الاختيار.')}</p>}
            {!!tickets.tickets.length && <div className="overflow-x-auto"><table aria-labelledby={ticketHeadingId} className="w-full text-start text-sm">
              <thead className="bg-muted/40 text-muted-foreground"><tr>
                <th scope="col" className="px-3 py-2 text-start">{t('Ticket', 'التذكرة')}</th>
                <th scope="col" className="px-3 py-2 text-start">{t('Severity', 'الخطورة')}</th>
                <th scope="col" className="px-3 py-2 text-start">{t('Status', 'الحالة')}</th>
                {liveLayout && <th scope="col" className="px-3 py-2 text-start">{t('Direct owner', 'المسؤول المباشر')}</th>}
                <th scope="col" className="px-3 py-2 text-end">{t('Investigation', 'التحقيق')}</th>
              </tr></thead>
              <tbody className="divide-border divide-y">{tickets.tickets.map(ticket => {
                const identity = ticketSelection(ticket);
                return <tr key={selectionKey(identity)}>
                  <th scope="row" className="px-3 py-2 text-start font-medium"><bdi dir="ltr">{identity.eventId}</bdi></th>
                  <td className="px-3 py-2"><Badge variant={ticket.task.severity === 'critical' ? 'destructive' : 'secondary'}>{severity[ticket.task.severity]}</Badge></td>
                  <td className="px-3 py-2"><Badge variant="outline">{taskState[ticket.task.state]}</Badge></td>
                  {liveLayout && <td className="px-3 py-2"><bdi>{ticket.task.assigneeId ?? t('Unassigned', 'دون مسؤول معيّن')}</bdi></td>}
                  <td className="px-3 py-2 text-end"><Button variant="outline" size="sm" aria-haspopup="dialog"
                    aria-label={`${t('Open ticket', 'فتح التذكرة')} ${identity.eventId}`} onClick={() => setSelection(identity)}>{t('Open ticket', 'فتح التذكرة')}</Button></td>
                </tr>;
              })}</tbody>
            </table></div>}
            {cursor && <Button variant="outline" onClick={() => { setSelection(null); setCursor(undefined); }}>{t('First tickets', 'التذاكر الأولى')}</Button>}
            {tickets.nextCursor && <Button variant="outline" onClick={() => { setSelection(null); setCursor(tickets.nextCursor); }}>{t('More tickets', 'المزيد من التذاكر')}</Button>}
          </>}
          </div>
          <Sheet open={Boolean(visibleSelection)} onOpenChange={open => { if (!open) closeInvestigation(); }}>
            <SheetContent side={rtl ? 'left' : 'right'} dir={rtl ? 'rtl' : 'ltr'} className="gap-4 sm:max-w-2xl [&>button:last-child]:hidden">
              <SheetHeader className="mb-0 flex-row items-start justify-between gap-3">
                <div className="min-w-0"><SheetTitle>{t('Ticket investigation', 'التحقيق في التذكرة')}</SheetTitle>
                  <SheetDescription>{t('Ticket', 'التذكرة')} <bdi dir="ltr" className="[overflow-wrap:anywhere]">{visibleSelection?.eventId}</bdi></SheetDescription></div>
                <Button size="sm" variant="outline" className="shrink-0" onClick={closeInvestigation}>{t('Close investigation', 'إغلاق التحقيق')}</Button>
              </SheetHeader>
              {visibleSelection && <TicketCommandTower authorityKey={authorityKey} canRead selection={visibleSelection} read={read} transition={transition}
                onReconciled={() => { refreshAfterClose.current = true; }} />}
            </SheetContent>
          </Sheet>
        </>}
  </section>;
}

function BreachWarning({ label, detail }: { label: string; detail: string }) {
  return <div role="status" className="bg-destructive/10 text-destructive border-destructive/30 flex items-start gap-3 rounded-xl border p-3">
    <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" /><div><p className="font-semibold">{label}</p><p className="text-sm">{detail}</p></div>
  </div>;
}

function Metrics({ locale, metrics }: { locale: string; metrics: [string, number, 'critical'?][] }) {
  const format = new Intl.NumberFormat(locale);
  return <dl className="grid grid-cols-2 gap-3 lg:flex">{metrics.map(([label, value, tone]) => <div className="border-border bg-card flex-1 rounded-xl border p-3" key={label}>
    <dt className="text-muted-foreground text-sm">{label}</dt><dd className={`mt-1 text-2xl font-semibold tabular-nums${tone === 'critical' && value > 0 ? ' text-destructive' : ''}`}>{format.format(value)}</dd>
  </div>)}</dl>;
}
