'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocale } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { Link } from '@/i18n/navigation';
import { hasAccess } from '@/lib/access-control';
import {
  IncidentTaskStatusV3ResultSchema, TICKET_RESOLUTION_CODES, TicketTaskActionV3BodySchema, TicketTransitionV3Schema,
  type IncidentTaskStatusV3Result, type TicketTaskActionV3Body, type TicketTransitionV3,
} from '@veyviz/contracts/dist/incident-task-context-v3';
import {
  TicketCommandTowerDetailV3Schema, type TicketCommandTowerEscalationV3,
} from '@veyviz/contracts/dist/ticket-command-tower-read-authority-v3';

type TicketSelection = Pick<TicketTransitionV3, 'tenantId' | 'siteId' | 'registryId' | 'incidentId' | 'eventId' | 'cycleId'>;
type CurrentStatus = Extract<IncidentTaskStatusV3Result, { available: true }>;
type Action = 'claim' | 'release' | 'force_assign' | 'attend' | 'resolve' | 'verify';
type ForceReason = Extract<TicketTaskActionV3Body['reasonCode'], 'unattended_takeover' | 'shift_handover' | 'skill_match' | 'responder_unavailable'>;
type ResolutionCode = (typeof TICKET_RESOLUTION_CODES)[number];
type EligibleAssignee = { principalId: string; label: string };
type Detail = {
  status: IncidentTaskStatusV3Result;
  timeline: readonly TicketTransitionV3[] | null;
  escalationReasons?: readonly TicketCommandTowerEscalationV3[];
  /** Scoped choices supplied by the owner. Omit until eligibility can be checked. */
  eligibleAssignees?: readonly EligibleAssignee[];
};
type CurrentDetail = Omit<Detail, 'status'> & { status: CurrentStatus };

export type TicketCommandTowerProps = {
  /** Must change with the tenant, actor, or effective access revision. */
  authorityKey: string;
  canRead: boolean;
  selection: TicketSelection | null;
  read: (selection: TicketSelection, signal: AbortSignal) => Promise<Detail>;
  transition?: (selection: TicketSelection, command: TicketTaskActionV3Body, signal: AbortSignal) => Promise<TicketTransitionV3>;
  onReconciled?: () => void;
};

export class TicketDetailRequestError extends Error {
  constructor(readonly status: number) { super('Ticket request failed'); }
}

type Notice = 'load' | 'unconfirmed' | 'conflict' | 'saved' | 'invalid' | null;
const field = 'border-input bg-background rounded-md border px-3 py-2 text-sm';

function sameTicket(record: Omit<TicketSelection, 'cycleId'>, selection: TicketSelection) {
  return record.tenantId === selection.tenantId && record.siteId === selection.siteId &&
    record.registryId === selection.registryId && record.incidentId === selection.incidentId && record.eventId === selection.eventId;
}

function isAction(action: TicketTaskActionV3Body['action']): action is Action {
  return action === 'claim' || action === 'release' || action === 'force_assign' || action === 'attend' || action === 'resolve' || action === 'verify';
}

export function TicketCommandTower(props: TicketCommandTowerProps) {
  const locale = useLocale();
  const rtl = locale.startsWith('ar');
  if (!props.canRead) return <p role="alert" dir={rtl ? 'rtl' : 'ltr'}>{rtl ? 'هذه التذكرة غير متاحة.' : 'This ticket is unavailable.'}</p>;
  if (!props.selection) return <p role="status" dir={rtl ? 'rtl' : 'ltr'}>{rtl ? 'اختر تذكرة لعرض تفاصيلها.' : 'Select a ticket to view its details.'}</p>;
  const { selection, authorityKey, read, transition, onReconciled } = props;
  return <TicketDetail key={JSON.stringify([authorityKey, selection.tenantId, selection.siteId, selection.registryId,
    selection.incidentId, selection.eventId, selection.cycleId])} {...{ selection, read, transition, onReconciled, locale, rtl }} />;
}

function TicketDetail({ selection, read, transition, onReconciled, locale, rtl }: Pick<TicketCommandTowerProps, 'read' | 'transition' | 'onReconciled'> & {
  selection: TicketSelection; locale: string; rtl: boolean;
}) {
  const t = (en: string, ar: string) => rtl ? ar : en;
  const { access, loading: accessLoading, error: accessError } = useEffectiveAccess();
  const [detail, setDetail] = useState<CurrentDetail | null>(null);
  const [pending, setPending] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [reasonCode, setReasonCode] = useState<ForceReason | ResolutionCode | ''>('');
  const request = useRef<AbortController | null>(null);
  const retry = useRef<{ signature: string; commandId: string } | null>(null);
  const alert = useRef<HTMLParagraphElement | null>(null);

  async function readCurrent(signal: AbortSignal): Promise<CurrentDetail | null> {
    const value = await read(selection, signal);
    if (signal.aborted) return null;
    const status = IncidentTaskStatusV3ResultSchema.parse(value.status);
    if (!status.available || !sameTicket(status, selection) || status.task.cycleId !== selection.cycleId) return null;
    const history = TicketTransitionV3Schema.array().safeParse(value.timeline);
    let timeline = history.success ? history.data : null;
    if (timeline && (timeline.some(item => !sameTicket(item, selection) || item.cycleId !== selection.cycleId ||
      item.eventVersion > status.task.eventVersion || !Number.isFinite(new Date(item.occurredAt).getTime())) ||
      new Set(timeline.map(item => item.eventVersion)).size !== timeline.length)) timeline = null;
    const eligibleAssignees = value.eligibleAssignees?.filter((item, index, all) => item.principalId && item.label.trim() &&
      all.findIndex(candidate => candidate.principalId === item.principalId) === index);
    const details = value.escalationReasons && TicketCommandTowerDetailV3Schema.safeParse({ status, timeline,
      escalationReasons: value.escalationReasons });
    return { status, timeline: timeline?.sort((a, b) => a.eventVersion - b.eventVersion) ?? null, eligibleAssignees,
      escalationReasons: details && details.success ? details.data.escalationReasons : undefined };
  }

  function applyDetail(next: CurrentDetail | null) {
    setDetail(next);
    setUnavailable(!next);
    if (!next) {
      setAction(null);
      retry.current = null;
    }
  }

  async function run(failure: 'load' | 'unconfirmed', operation: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setNotice(null);
    try {
      await operation(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof TicketDetailRequestError && [401, 403, 404].includes(error.status)) applyDetail(null);
      setNotice(failure);
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  function reload() {
    if (request.current) return;
    setDetail(null);
    setUnavailable(false);
    setAction(null);
    return run('load', async signal => {
      const next = await readCurrent(signal);
      if (!signal.aborted) applyDetail(next);
    });
  }

  useEffect(() => {
    void reload();
    return () => { request.current?.abort(); request.current = null; };
    // The keyed wrapper remounts for a different authority or ticket cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (unavailable || (notice && notice !== 'saved')) alert.current?.focus();
  }, [notice, unavailable]);

  async function readConflict(signal: AbortSignal) {
    retry.current = null;
    setAction(null);
    setDetail(null);
    const current = await readCurrent(signal);
    if (signal.aborted) return;
    applyDetail(current);
    if (current) {
      setNotice('conflict');
      onReconciled?.();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transition || pending || request.current || !action || !detail) return;
    const capability = detail.status.actions.find(item => item.action === action);
    if (!capability) return;
    const expectedVersion = detail.status.task.eventVersion;
    const fields = { eventId: selection.eventId, cycleId: selection.cycleId, expectedVersion, action,
      ...(note.trim() && { note: note.trim() }), ...(action === 'force_assign' && { assigneeId, reasonCode }),
      ...(action === 'resolve' && { reasonCode }),
      ...((action === 'attend' || action === 'resolve' || action === 'verify') &&
        Object.keys(capability.evidenceRefs).length > 0 && { evidenceRefs: capability.evidenceRefs }) };
    const signature = JSON.stringify(fields);
    if (retry.current?.signature !== signature) retry.current = { signature, commandId: crypto.randomUUID() };
    const parsed = TicketTaskActionV3BodySchema.safeParse({ ...fields, commandId: retry.current.commandId });
    if (!parsed.success) { setNotice('invalid'); return; }
    const body = parsed.data;
    void run('unconfirmed', async signal => {
      try {
        if (action === 'force_assign') {
          const fresh = await readCurrent(signal);
          if (signal.aborted) return;
          if (!fresh || fresh.status.task.eventVersion !== expectedVersion ||
              fresh.status.task.policyRevision !== detail.status.task.policyRevision ||
              fresh.status.task.staffGroupRevision !== detail.status.task.staffGroupRevision ||
              !fresh.status.actions.some(item => item.action === action) ||
              !fresh.eligibleAssignees?.some(item => item.principalId === body.assigneeId)) {
            retry.current = null;
            setAction(null);
            applyDetail(fresh);
            if (fresh) setNotice('conflict');
            return;
          }
        }
        const receipt = TicketTransitionV3Schema.parse(await transition(selection, body, signal));
        if (signal.aborted) return;
        const states = { claim: 'accepted', release: 'unclaimed', force_assign: 'assigned', attend: 'attended', resolve: 'resolved', verify: 'verified' };
        const expectedState = states[action];
        const expectedAssignee = action === 'claim' ? receipt.actorId : action === 'release' ? null :
          action === 'force_assign' ? body.assigneeId : detail.status.task.assigneeId;
        if (!sameTicket(receipt, selection) || receipt.cycleId !== selection.cycleId || receipt.commandId !== body.commandId ||
            receipt.action !== action || receipt.eventVersion !== expectedVersion + 1 || receipt.state !== expectedState ||
            receipt.assigneeId !== expectedAssignee || receipt.assignedGroupId !== detail.status.task.assignedGroupId ||
            receipt.staffGroupRevision !== detail.status.task.staffGroupRevision || receipt.policyRevision !== detail.status.task.policyRevision)
          throw new Error('Unexpected ticket receipt');
        const next = await readCurrent(signal);
        if (signal.aborted) return;
        if (!next) { applyDetail(null); return; }
        if (next.status.task.eventVersion < receipt.eventVersion || (next.status.task.eventVersion === receipt.eventVersion &&
          (next.status.task.state !== receipt.state || next.status.task.assigneeId !== receipt.assigneeId)))
          throw new Error('Ticket readback has not confirmed the transition');
        applyDetail(next);
        retry.current = null;
        setAction(null);
        setNotice('saved');
        onReconciled?.();
      } catch (error) {
        if (signal.aborted || !(error instanceof TicketDetailRequestError) || error.status !== 409) throw error;
        await readConflict(signal);
      }
    });
  }

  const actionLabel = {
    claim: t('Claim', 'استلام'), release: t('Release to group', 'إعادة إلى المجموعة'),
    force_assign: t('Force-assign', 'تعيين إجباري'), assign: t('Assign', 'تعيين'), accept: t('Accept', 'قبول'),
    attend: t('Attend', 'مباشرة'), resolve: t('Close ticket', 'إغلاق التذكرة'), verify: t('Verify closure', 'التحقق من الإغلاق'), reopen: t('Reopen', 'إعادة فتح'),
    open: t('Opened', 'فُتحت'), escalate: t('Escalated', 'صُعّدت'),
  };
  const stateLabel = { unclaimed: t('Unclaimed', 'غير مستلمة'), assigned: t('Assigned', 'معيّنة'),
    accepted: t('Accepted', 'مقبولة'), attended: t('Attended', 'قيد المعالجة'), resolved: t('Resolved', 'محلولة'), verified: t('Verified', 'تم التحقق') };
  const severityLabel = { low: t('Low', 'منخفضة'), medium: t('Medium', 'متوسطة'), high: t('High', 'مرتفعة'), critical: t('Critical', 'حرجة') };
  const reasons: Record<ForceReason, string> = { unattended_takeover: t('Unattended ticket', 'تذكرة دون استجابة'),
    shift_handover: t('Shift handover', 'تسليم المناوبة'), skill_match: t('Skill match', 'ملاءمة المهارات'),
    responder_unavailable: t('Responder unavailable', 'المستجيب غير متاح') };
  const escalationLabels: Record<TicketCommandTowerEscalationV3['reason'], string> = {
    no_eligible_members: t('No eligible staff members', 'لا يوجد موظفون مؤهلون'),
    group_policy: t('Staff group policy requires supervisor assignment', 'تتطلب سياسة المجموعة التعيين لمشرف'),
    automatic_limit: t('Automatic assignment limit reached', 'تم بلوغ حد التعيين التلقائي'),
    no_untried_member: t('All eligible staff have already been tried', 'تمت محاولة التعيين لكل الموظفين المؤهلين'),
  };
  const resolutions: Record<ResolutionCode, string> = { genuine_resolved: t('Incident resolved', 'تم حل الحادث'),
    false_alarm: t('False alarm', 'إنذار كاذب'), maintenance_needed: t('Maintenance needed', 'الصيانة مطلوبة'),
    escalated_external: t('Escalated externally', 'تم التصعيد إلى جهة خارجية'), authorized_activity: t('Authorized activity', 'نشاط مصرح به') };
  const notices = {
    load: t('Ticket details could not be loaded. Refresh to try again.', 'تعذر تحميل تفاصيل التذكرة. حدّث الصفحة لإعادة المحاولة.'),
    unconfirmed: t('The change could not be confirmed. Retry or refresh the ticket.', 'تعذر تأكيد التغيير. أعد المحاولة أو حدّث التذكرة.'),
    conflict: t('Ticket details or eligibility changed. Review the latest ticket before acting.', 'تغيّرت تفاصيل التذكرة أو الأهلية. راجع التذكرة الحالية قبل اتخاذ إجراء.'),
    saved: t('Ticket updated.', 'تم تحديث التذكرة.'),
    invalid: t('Complete the required fields.', 'أكمل الحقول المطلوبة.'),
  };
  const actions = transition ? detail?.status.actions.map(item => item.action).filter(isAction).filter(value =>
    value !== 'force_assign' || Boolean(detail?.eligibleAssignees?.length)) ?? [] : [];
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
  const formatTime = (time: number) => <time dir="ltr" dateTime={new Date(time).toISOString()}>{date.format(time)} UTC</time>;
  const number = new Intl.NumberFormat(locale);
  const openingAlertId = detail?.timeline?.[0]?.openingAlertId;
  const incidentHref = openingAlertId && detail?.timeline?.every(item => item.openingAlertId === openingAlertId) &&
    !accessLoading && !accessError && access?.principalType === 'user' && access.tenant?.realm === selection.tenantId &&
    hasAccess(access, { any: ['alerts.alerts.read'] })
    ? `/alerts?${new URLSearchParams({ alertId: openingAlertId, incidentId: selection.incidentId })}`
    : null;
  const selectAction = (value: Action) => {
    setAction(value);
    setReasonCode('');
    setAssigneeId('');
    setNote('');
    setNotice(null);
  };

  return <section dir={rtl ? 'rtl' : 'ltr'} aria-label={t('Ticket details', 'تفاصيل التذكرة')} aria-busy={pending} className="space-y-4 rounded-lg border p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="font-semibold">{t('Ticket details', 'تفاصيل التذكرة')}</h2>
      {!unavailable && <Button variant="outline" disabled={pending} onClick={() => void reload()}>{t('Refresh ticket', 'تحديث التذكرة')}</Button>}
    </div>
    {unavailable ? <p ref={alert} tabIndex={-1} role="alert">{t('This ticket is unavailable.', 'هذه التذكرة غير متاحة.')}</p> :
      notice && <p ref={alert} tabIndex={-1} role={notice === 'saved' ? 'status' : 'alert'}>{notices[notice]}</p>}
    {pending && <p role="status">{action ? t('Confirming ticket change…', 'جارٍ تأكيد تغيير التذكرة…') : t('Loading ticket…', 'جارٍ تحميل التذكرة…')}</p>}
    {detail && <>
      <p>{t('Ticket reference', 'مرجع التذكرة')}: <bdi dir="ltr" className="[overflow-wrap:anywhere]">{detail.status.eventId}</bdi></p>
      <div className="flex flex-wrap gap-2"><Badge variant="outline">{stateLabel[detail.status.task.state]}</Badge><Badge variant={detail.status.task.severity === 'critical' ? 'destructive' : 'secondary'}>{t('Effective priority', 'الأولوية الفعلية')}: {severityLabel[detail.status.task.severity]}</Badge></div>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <div><dt className="text-muted-foreground">{t('Assigned staff', 'الموظف المكلّف')}</dt><dd><bdi className="[overflow-wrap:anywhere]">{detail.status.task.assigneeId ?? t('Unassigned', 'دون مسؤول معيّن')}</bdi></dd></div>
        <div><dt className="text-muted-foreground">{t('Staff group reference', 'مرجع مجموعة الموظفين')}</dt><dd><bdi className="[overflow-wrap:anywhere]">{detail.status.task.assignedGroupId}</bdi></dd></div>
        <div><dt className="text-muted-foreground">{t('Closure requirement', 'متطلبات الإغلاق')}</dt><dd>{detail.status.task.verificationRequired
          ? t('Close and independent verification', 'الإغلاق والتحقق المستقل') : t('Close', 'الإغلاق')}</dd></div>
      </dl>
      {detail.status.task.state === 'resolved' && detail.status.task.verificationRequired &&
        <p role="status">{t('Waiting for independent verification.', 'بانتظار التحقق المستقل.')}</p>}
      {incidentHref && <p><Link className="underline underline-offset-2" href={incidentHref}>{t('Open linked alert and evidence', 'عرض التنبيه المرتبط والأدلة')}</Link></p>}
      {detail.status.task.acceptanceDueAt !== undefined && Number.isFinite(new Date(detail.status.task.acceptanceDueAt).getTime()) && <p>{t('Acceptance due', 'موعد القبول')}: {formatTime(detail.status.task.acceptanceDueAt)}</p>}
      {detail.status.task.attendanceDueAt !== undefined && Number.isFinite(new Date(detail.status.task.attendanceDueAt).getTime()) && <p>{t('Attendance due', 'موعد المباشرة')}: {formatTime(detail.status.task.attendanceDueAt)}</p>}
      <div className="flex flex-wrap gap-2">
        {actions.map(value => <Button key={value} variant="outline" disabled={pending || action !== null} onClick={() => selectAction(value)}>{actionLabel[value]}</Button>)}
        {transition && !actions.length && <p className="text-muted-foreground text-sm">{t('No actions are available for this ticket.', 'لا تتوفر إجراءات لهذه التذكرة.')}</p>}
      </div>
      {action && <form onSubmit={submit} className="rounded-lg border p-3" aria-label={actionLabel[action]}>
        <fieldset disabled={pending} className="grid gap-3">
          <legend className="font-medium">{actionLabel[action]}</legend>
          {action === 'force_assign' && <>
            <label className="grid gap-1">{t('Eligible assignee', 'المكلّف المؤهل')}
              <select className={field} value={assigneeId} required onChange={event => setAssigneeId(event.target.value)}>
                <option value="">{t('Select a responder', 'اختر مستجيباً')}</option>
                {detail.eligibleAssignees?.map(item => <option key={item.principalId} value={item.principalId}>{item.label}</option>)}
              </select>
            </label>
            <label className="grid gap-1">{t('Assignment reason', 'سبب التعيين')}
              <select className={field} value={reasonCode} required onChange={event => setReasonCode(event.target.value as ForceReason | '')}>
                <option value="">{t('Select a reason', 'اختر سبباً')}</option>
                {Object.entries(reasons).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </>}
          {action === 'resolve' && <label className="grid gap-1">{t('Closure reason', 'سبب الإغلاق')}
            <select className={field} value={reasonCode} required onChange={event => setReasonCode(event.target.value as ResolutionCode | '')}>
              <option value="">{t('Select a reason', 'اختر سبباً')}</option>
              {TICKET_RESOLUTION_CODES.map(value => <option key={value} value={value}>{resolutions[value]}</option>)}
            </select>
          </label>}
          {action !== 'claim' && <label className="grid gap-1">{action === 'release' ? t('Release note (optional)', 'ملاحظة الإعادة (اختيارية)') :
            action === 'resolve' ? t('Closure note', 'ملاحظة الإغلاق') : t('Note (optional)', 'ملاحظة (اختيارية)')}
            <Textarea value={note} required={action === 'resolve'} maxLength={2000} onChange={event => setNote(event.target.value)} />
          </label>}
          <div className="flex flex-wrap gap-2"><Button type="submit">{t('Confirm action', 'تأكيد الإجراء')}</Button>
            <Button type="button" variant="outline" onClick={() => { setAction(null); setNotice(null); }}>{t('Cancel', 'إلغاء')}</Button></div>
        </fieldset>
      </form>}
      <div>
        <h3 className="font-semibold">{t('Transition history', 'سجل انتقالات التذكرة')}</h3>
        {detail.timeline === null ? <p>{t('Transition history is unavailable.', 'سجل انتقالات التذكرة غير متاح.')}</p> :
          !detail.timeline.length ? <p>{t('No transitions recorded.', 'لم تُسجّل انتقالات.')}</p> :
            <ol className="mt-2 space-y-2">{detail.timeline.map(item => {
              const escalation = detail.escalationReasons?.find(reason => reason.eventVersion === item.eventVersion);
              return <li className="rounded-md border p-3" key={item.eventVersion}>
                <span className="font-medium">{actionLabel[item.action]}</span> · {stateLabel[item.state]}
                <p className="text-muted-foreground text-sm">{formatTime(item.occurredAt)}</p>
                <p className="text-sm">{t('Assigned staff', 'الموظف المكلّف')}: <bdi className="[overflow-wrap:anywhere]">{item.assigneeId ?? t('Unassigned', 'دون مسؤول معيّن')}</bdi>
                  {' · '}{t('Staff group reference', 'مرجع مجموعة الموظفين')}: <bdi className="[overflow-wrap:anywhere]">{item.assignedGroupId}</bdi></p>
                {item.action === 'escalate' && item.escalationLevel !== undefined && <>
                  <p className="text-sm">{t('Escalation level', 'مستوى التصعيد')}: {number.format(item.escalationLevel)}</p>
                  {escalation && <p className="text-sm">{t('Escalation reason', 'سبب التصعيد')}: {escalationLabels[escalation.reason]}</p>}
                </>}
              </li>;
            })}</ol>}
      </div>
    </>}
  </section>;
}
