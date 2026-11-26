'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocale } from 'next-intl';
import { Plus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import {
  StaffGroupArchiveBodySchema, StaffGroupListBodySchema, StaffGroupListResultSchema, StaffGroupReadBodySchema,
  StaffGroupRecordSchema, StaffGroupResolveMembersBodySchema, StaffGroupResolveMembersResultSchema, StaffGroupUpsertBodySchema,
  type StaffGroupRecord, type StaffGroupUpsertBody,
} from '@veyviz/contracts/dist/staff-group-v1';
import type { z } from 'zod';

type Choice = { id: string; label: string };
type ScopeChoice = Choice & { siteId: string };
type Person = Choice & { enabled?: boolean; roleLabels?: readonly string[] };
type Camera = ScopeChoice & { areaId?: string };
type Readiness = {
  tenantId: string;
  authorityKey: string;
  scope: z.infer<typeof StaffGroupResolveMembersBodySchema>;
  result: z.infer<typeof StaffGroupResolveMembersResultSchema>;
};

export type StaffGroupsPanelProps = {
  tenantId: string;
  /** Must change with the authenticated actor, tenant or effective access revision. */
  authorityKey: string;
  /** Derived from effective iam.bindings.read, and tenant-wide iam.roles.write respectively. */
  canRead: boolean;
  canWrite: boolean;
  ticketingPane?: boolean;
  users: readonly Person[];
  sites: readonly Choice[];
  areas: readonly ScopeChoice[];
  cameras: readonly Camera[];
  /** Current owner check with its original request scope, supplied by an authorized adapter. */
  readiness?: readonly Readiness[];
  list: (input: z.input<typeof StaffGroupListBodySchema>, signal: AbortSignal) => Promise<z.infer<typeof StaffGroupListResultSchema>>;
  read: (input: z.infer<typeof StaffGroupReadBodySchema>, signal: AbortSignal) => Promise<StaffGroupRecord>;
  upsert: (input: StaffGroupUpsertBody, signal: AbortSignal) => Promise<StaffGroupRecord>;
  archive: (input: z.infer<typeof StaffGroupArchiveBodySchema>, signal: AbortSignal) => Promise<StaffGroupRecord>;
};

/** The adapter translates an owner HTTP failure to this error without exposing its response body. */
export class StaffGroupsRequestError extends Error {
  constructor(readonly status: number) { super('Staff groups request failed'); }
}

type Draft = Omit<StaffGroupUpsertBody, 'commandId'>;
type Notice = 'load' | 'write' | 'conflict' | 'invalid' | 'saved' | 'archived' | null;
const field = 'border-input bg-background rounded-md border px-3 py-2 text-sm';
const groupLabel = 'grid gap-1.5 text-sm font-medium';

function inSite(record: StaffGroupRecord, siteId: string) {
  return !siteId || !record.siteIds.length || record.siteIds.includes(siteId);
}

function checkedReadiness(
  checks: readonly Readiness[], group: StaffGroupRecord, siteId: string, authorityKey: string, cameras: readonly Camera[],
) {
  if (!siteId) return;
  const matches = checks.flatMap(check => {
    if (check.tenantId !== group.tenantId || check.authorityKey !== authorityKey) return [];
    const scope = StaffGroupResolveMembersBodySchema.safeParse(check.scope);
    const result = StaffGroupResolveMembersResultSchema.safeParse(check.result);
    if (!scope.success || !result.success || !result.data.available) return [];
    const value = result.data;
    if (scope.data.siteId !== siteId || scope.data.groupId !== group.groupId ||
        value.groupId !== group.groupId || value.rev !== group.rev || value.leadPrincipalId !== group.leadPrincipalId ||
        value.members.some(member => !group.memberPrincipalIds.includes(member.principalId))) return [];
    const camera = cameras.find(item => item.id === scope.data.registryId && item.siteId === siteId &&
      (!scope.data.areaId || item.areaId === scope.data.areaId));
    return camera ? [{ camera, members: value.members }] : [];
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function toDraft(record: StaffGroupRecord): Draft {
  const { tenantId: _tenant, rev, archived: _archived, ...values } = record;
  return { ...values, expectedRev: rev };
}

function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item];
}

export function StaffGroupsPanel(props: StaffGroupsPanelProps) {
  const locale = useLocale();
  const rtl = locale.startsWith('ar');
  if (!props.canRead) return <p role="status" dir={rtl ? 'rtl' : 'ltr'}>{rtl ? 'الوصول إلى مجموعات الموظفين غير متاح.' : 'Staff groups access is unavailable.'}</p>;
  return <StaffGroupsWorkspace key={JSON.stringify([props.tenantId, props.authorityKey, props.canWrite])} {...props} rtl={rtl} />;
}

function StaffGroupsWorkspace({ rtl, tenantId, authorityKey, canWrite, ticketingPane = false, users, sites, areas, cameras, readiness = [], list, read, upsert, archive }: StaffGroupsPanelProps & { rtl: boolean }) {
  const t = (en: string, ar: string) => rtl ? ar : en;
  const dir = rtl ? 'rtl' : 'ltr';
  const [groups, setGroups] = useState<StaffGroupRecord[]>([]);
  const [nextCursor, setNextCursor] = useState<string>();
  const [siteId, setSiteId] = useState('');
  const [search, setSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<StaffGroupRecord | null>(null);
  const [pending, setPending] = useState(false);
  const [denied, setDenied] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const request = useRef<AbortController | null>(null);
  const dialogTrigger = useRef<HTMLButtonElement | null>(null);
  const command = useRef<{ signature: string; id: string } | null>(null);

  function ownerRecord(value: StaffGroupRecord, groupId?: string) {
    const record = StaffGroupRecordSchema.parse(value);
    if (record.tenantId !== tenantId || (groupId && record.groupId !== groupId)) throw new Error('Staff group scope mismatch');
    return record;
  }

  function replaceRecord(record: StaffGroupRecord) {
    setGroups(previous => {
      const without = previous.filter(group => group.groupId !== record.groupId);
      return record.archived || !inSite(record, siteId) ? without : [...without, record];
    });
  }

  function deny() {
    setDenied(true);
    setGroups([]);
    setNextCursor(undefined);
    setDraft(null);
    setArchiveTarget(null);
    command.current = null;
  }

  async function run(failure: 'load' | 'write', action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setNotice(null);
    try {
      await action(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof StaffGroupsRequestError && (error.status === 401 || error.status === 403)) deny();
      else setNotice(failure);
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setPending(false);
      }
    }
  }

  function load(selectedSite: string, cursor?: string) {
    if (request.current) return;
    if (!cursor) {
      setSiteId(selectedSite);
      setGroups([]);
      setNextCursor(undefined);
    }
    return run('load', async signal => {
      const response = StaffGroupListResultSchema.parse(await list({ ...(selectedSite && { siteId: selectedSite }), ...(cursor && { cursor }), limit: 50 }, signal));
      if (signal.aborted) return;
      const rows = response.groups.map(group => ownerRecord(group)).filter(group => !group.archived);
      if (rows.some(group => !inSite(group, selectedSite))) throw new Error('Staff group site mismatch');
      setGroups(previous => [...new Map([...previous, ...rows].map(group => [group.groupId, group])).values()]);
      setNextCursor(response.nextCursor === cursor ? undefined : response.nextCursor);
      setDenied(false);
    });
  }

  useEffect(() => {
    void load('');
    return () => {
      request.current?.abort();
      request.current = null;
    };
    // This workspace remounts when the effective authority changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function commandId(action: string, body: object) {
    const signature = JSON.stringify([action, body]);
    if (command.current?.signature !== signature) command.current = { signature, id: crypto.randomUUID() };
    return command.current.id;
  }

  async function refreshConflict(groupId: string, signal: AbortSignal) {
    command.current = null;
    let current: StaffGroupRecord;
    try {
      current = ownerRecord(await read({ groupId }, signal), groupId);
    } catch (error) {
      if (signal.aborted) return;
      setGroups(previous => previous.filter(group => group.groupId !== groupId));
      setDraft(null);
      setArchiveTarget(null);
      if (error instanceof StaffGroupsRequestError && error.status === 404) { setNotice('conflict'); return; }
      throw error;
    }
    if (signal.aborted) return;
    replaceRecord(current);
    setDraft(previous => previous && !current.archived ? toDraft(current) : null);
    setArchiveTarget(null);
    setNotice('conflict');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canWrite || !draft || pending || denied) return;
    const fields = { ...draft, name: draft.name.trim() };
    const parsed = StaffGroupUpsertBodySchema.safeParse({ ...fields, commandId: commandId('upsert', fields) });
    if (!parsed.success) { setNotice('invalid'); return; }
    void run('write', async signal => {
      try {
        const stored = ownerRecord(await upsert(parsed.data, signal), draft.groupId);
        if (signal.aborted) return;
        if (stored.archived || stored.rev !== draft.expectedRev + 1) throw new Error('Unexpected staff group revision');
        command.current = null;
        replaceRecord(stored);
        setDraft(null);
        setNotice('saved');
      } catch (error) {
        if (signal.aborted || !(error instanceof StaffGroupsRequestError) || error.status !== 409) throw error;
        if (draft.groupId) await refreshConflict(draft.groupId, signal);
        else {
          command.current = null;
          const response = StaffGroupListResultSchema.parse(await list({ ...(siteId && { siteId }), limit: 50 }, signal));
          if (signal.aborted) return;
          const rows = response.groups.map(group => ownerRecord(group)).filter(group => !group.archived);
          if (rows.some(group => !inSite(group, siteId))) throw new Error('Staff group site mismatch');
          setGroups(rows);
          setNextCursor(response.nextCursor);
          setNotice('conflict');
        }
      }
    });
  }

  function confirmArchive() {
    if (!canWrite || !archiveTarget || pending || denied) return;
    const fields = { groupId: archiveTarget.groupId, expectedRev: archiveTarget.rev };
    const body = StaffGroupArchiveBodySchema.parse({ ...fields, commandId: commandId('archive', fields) });
    void run('write', async signal => {
      try {
        const stored = ownerRecord(await archive(body, signal), body.groupId);
        if (signal.aborted) return;
        if (!stored.archived || stored.rev !== body.expectedRev + 1) throw new Error('Unexpected archive revision');
        command.current = null;
        replaceRecord(stored);
        setArchiveTarget(null);
        setNotice('archived');
      } catch (error) {
        if (signal.aborted || !(error instanceof StaffGroupsRequestError) || error.status !== 409) throw error;
        await refreshConflict(body.groupId, signal);
      }
    });
  }

  function edit(trigger: HTMLButtonElement, record?: StaffGroupRecord) {
    dialogTrigger.current = trigger;
    command.current = null;
    setNotice(null);
    setMemberSearch('');
    setDraft(record ? toDraft(record) : { name: '', siteIds: siteId ? [siteId] : [], areaIds: [],
      memberPrincipalIds: [], leadPrincipalId: '', expectedRev: 0,
      escalationPolicy: { onUnattended: 'auto_assign_lead', maxAutoReassignAttempts: 2 } });
  }

  const labels = {
    load: t('Staff groups could not be loaded.', 'تعذر تحميل مجموعات الموظفين.'),
    write: t('The change could not be confirmed. Check the details and retry.', 'تعذر تأكيد التغيير. تحقق من التفاصيل وأعد المحاولة.'),
    conflict: t('The group changed. Review the latest details before trying again.', 'تغيّرت المجموعة. راجع أحدث التفاصيل قبل إعادة المحاولة.'),
    invalid: t('Check the name, membership, lead, escalation and duty hours.', 'تحقق من الاسم والأعضاء والقائد والتصعيد وساعات المناوبة.'),
    saved: t('Staff group saved.', 'تم حفظ مجموعة الموظفين.'),
    archived: t('Staff group archived.', 'تمت أرشفة مجموعة الموظفين.'),
  };
  const escalationLabel = {
    auto_assign_lead: t('Assign to the lead', 'التعيين للقائد'),
    auto_assign_round_robin: t('Rotate through members', 'التناوب بين الأعضاء'),
    notify_supervisor: t('Notify the supervisor', 'إشعار المشرف'),
  };
  const message = notice && <p role={notice === 'saved' || notice === 'archived' ? 'status' : 'alert'}>{labels[notice]}</p>;
  const visibleGroups = groups.filter(group => group.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const scopedAreas = areas.filter(area => !draft?.siteIds.length || draft.siteIds.includes(area.siteId));
  const visibleUsers = users.filter(user => user.enabled !== false && user.label.toLocaleLowerCase().includes(memberSearch.trim().toLocaleLowerCase()));
  const memberOptions = users.filter(user => draft?.memberPrincipalIds.includes(user.id));
  const cameraCount = cameras.filter(camera => (!draft?.siteIds.length || draft.siteIds.includes(camera.siteId)) &&
    (!draft?.areaIds.length || (camera.areaId && draft.areaIds.includes(camera.areaId)))).length;
  const days = t('Sun,Mon,Tue,Wed,Thu,Fri,Sat', 'الأحد,الاثنين,الثلاثاء,الأربعاء,الخميس,الجمعة,السبت').split(',');
  const update = (values: Partial<Draft>) => setDraft(previous => previous && { ...previous, ...values });
  const cancel = () => { setDraft(null); setArchiveTarget(null); setNotice(null); };
  const archiveGroup = (trigger: HTMLButtonElement, group: StaffGroupRecord) => {
    dialogTrigger.current = trigger;
    command.current = null;
    setNotice(null);
    setArchiveTarget(group);
  };
  const dismissOnEscape = (event: { preventDefault(): void }) => {
    event.preventDefault();
    if (!pending) cancel();
  };
  const nameOf = (id?: string) => users.find(user => user.id === id)?.label ?? t('Unavailable', 'غير متاح');

  if (denied) return <p role="alert" dir={dir}>{t('Staff groups access is unavailable.', 'الوصول إلى مجموعات الموظفين غير متاح.')}</p>;

  return <section dir={dir} aria-label={t('Staff groups', 'مجموعات الموظفين')} aria-busy={pending} className={ticketingPane ? 'space-y-5' : 'space-y-4'}>
    {ticketingPane && <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground">{t('Review staff eligibility, camera access and delivery channels.', 'راجع أهلية الموظفين والوصول إلى الكاميرات وقنوات التسليم.')}</p>
      {canWrite && <Button disabled={pending} onClick={event => edit(event.currentTarget)} className="rounded-lg bg-indigo-600 px-4 text-xs font-bold text-white hover:bg-indigo-700">
        <Plus aria-hidden="true" className="size-4" />{t('Create Group', 'إنشاء مجموعة')}
      </Button>}
    </div>}
    <div className="flex flex-wrap items-end gap-3">
      <label className={groupLabel}>{t('Search loaded groups', 'بحث في المجموعات المحمّلة')}
        <Input value={search} onChange={event => setSearch(event.target.value)} />
      </label>
      <label className={groupLabel}>{t('Filter by site', 'تصفية حسب الموقع')}
        <select className={field} value={siteId} disabled={pending} onChange={event => void load(event.target.value)}>
          <option value="">{t('All permitted sites', 'كل المواقع المسموح بها')}</option>
          {sites.map(site => <option key={site.id} value={site.id}>{site.label}</option>)}
        </select>
      </label>
      {!ticketingPane && canWrite && <Button disabled={pending} onClick={event => edit(event.currentTarget)}>{t('Create staff group', 'إنشاء مجموعة موظفين')}</Button>}
      <Button variant="outline" disabled={pending} onClick={() => void load(siteId)}>{t('Refresh groups', 'تحديث المجموعات')}</Button>
    </div>
    {!draft && !archiveTarget && message}
    {pending && !draft && !archiveTarget && <p role="status">{t('Loading staff groups…', 'جارٍ تحميل مجموعات الموظفين…')}</p>}
    {!pending && notice !== 'load' && !visibleGroups.length && <p>{t('No matching staff groups.', 'لا توجد مجموعات موظفين مطابقة.')}</p>}
    <ul className={ticketingPane ? 'grid grid-cols-1 gap-4 xl:grid-cols-2' : 'grid items-start gap-4 xl:grid-cols-2'}>
      {visibleGroups.map(group => {
        const checked = checkedReadiness(readiness, group, siteId, authorityKey, cameras);
        if (ticketingPane) {
          const sitesText = group.siteIds.length ? group.siteIds.map(id => sites.find(site => site.id === id)?.label ?? t('Site unavailable', 'الموقع غير متاح')).join(', ') : t('All sites', 'كل المواقع');
          const areasText = group.areaIds.length ? group.areaIds.map(id => areas.find(area => area.id === id)?.label ?? t('Area unavailable', 'المنطقة غير متاحة')).join(', ') : t('All areas', 'كل المناطق');
          const readinessUnknown = t('Readiness unavailable', 'الجاهزية غير متاحة');
          const reachabilityUnknown = t('Delivery reachability unavailable', 'إمكانية الوصول عبر قنوات التسليم غير متاحة');
          const pill = 'rounded-full border px-2.5 py-0.5 text-xs font-bold';
          return <li key={group.groupId} className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-card-foreground"><bdi>{group.name}</bdi></h3>
                  <span className="font-mono text-[10px] text-muted-foreground">{t('rev', 'المراجعة')} {group.rev}</span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground"><bdi>{sitesText}</bdi> · {t('Areas:', 'المناطق:')} <bdi>{areasText}</bdi></p>
                {group.description && <p className="mt-0.5 text-xs text-muted-foreground" dir="auto">{group.description}</p>}
              </div>
              <span className={`${pill} border-border bg-secondary text-foreground`}>{checked ? reachabilityUnknown : readinessUnknown}</span>
            </header>
            <dl className="grid grid-cols-2 gap-2.5 rounded-xl border border-border bg-muted/50 p-3 text-xs">
              <div><dt className="inline text-muted-foreground">{t('Duty Schedule:', 'جدول المناوبة:')} </dt><dd className="inline font-semibold text-foreground">{group.dutySchedule ? <>
                <bdi>{group.dutySchedule.timezone}</bdi>
                {group.dutySchedule.windows.map((window, index) => <div key={index}>
                  {window.days.map(day => days[day]).join(', ')} <bdi>{window.start}–{window.end}</bdi>
                </div>)}
              </> : t('All hours', 'كل الساعات')}</dd></div>
              <div><dt className="inline text-muted-foreground">{t('Supervisor:', 'المشرف:')} </dt><dd className="inline font-semibold text-foreground"><bdi>{group.supervisorPrincipalId ? nameOf(group.supervisorPrincipalId) : t('Unassigned', 'دون تعيين')}</bdi></dd></div>
              <div className="col-span-2"><dt className="inline text-muted-foreground">{t('If Unattended:', 'عند عدم الاستجابة:')} </dt><dd className="inline font-semibold text-indigo-700 dark:text-indigo-300">{escalationLabel[group.escalationPolicy.onUnattended]}</dd></div>
            </dl>
            <div className="space-y-2">
              <h4 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{t('Member Readiness Check', 'فحص جاهزية الأعضاء')} ({group.memberPrincipalIds.length})</h4>
              {checked && <p className="text-[11px] text-muted-foreground">{t('Checked camera', 'الكاميرا التي شملها الفحص')} <bdi>{checked.camera.label}</bdi></p>}
              <ol className="space-y-2">
                {group.memberPrincipalIds.map((id, index) => {
                  const user = users.find(candidate => candidate.id === id);
                  const member = checked?.members.find(candidate => candidate.principalId === id);
                  const status = member ? !member.enabled ? t('Account disabled', 'الحساب معطّل')
                    : !member.cameraAuthorized ? t('Camera access required', 'يلزم الوصول إلى الكاميرا')
                    : !member.hasRequiredTaskRoles ? t('Task role required', 'يلزم دور لتنفيذ المهمة')
                    : !member.onDuty ? t('Outside duty hours', 'خارج ساعات المناوبة')
                    : t('Eligible for checked scope', 'مؤهل للنطاق المفحوص') : readinessUnknown;
                  const quickFix = member?.enabled && member.cameraAuthorized && member.hasRequiredTaskRoles && !member.onDuty;
                  const tone = !member ? 'border-border bg-muted/50 text-foreground' : quickFix
                    ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200' : member.enabled && member.cameraAuthorized && member.hasRequiredTaskRoles
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-200';
                  return <li key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-bold text-background">{index + 1}</span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-card-foreground"><bdi>{user?.label || t('Staff name unavailable', 'اسم الموظف غير متاح')}</bdi>
                          {id === group.leadPrincipalId && <span className="ms-1 rounded bg-indigo-100 dark:bg-indigo-950 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">{t('Lead', 'القائد')}</span>}</div>
                        {user?.roleLabels?.length ? <div className="truncate text-[11px] text-muted-foreground">{user.roleLabels.join(', ')}</div> : null}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`${pill} ${tone}`}>{status}</span>
                      {canWrite && quickFix && <Button variant="ghost" size="sm" className="h-auto rounded bg-indigo-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-indigo-700 hover:text-white"
                        disabled={pending} aria-label={t('Quick Fix: review duty schedule', 'إصلاح سريع: مراجعة جدول المناوبة')} onClick={event => edit(event.currentTarget, group)}>{t('Quick Fix', 'إصلاح سريع')}</Button>}
                    </div>
                  </li>;
                })}
              </ol>
            </div>
            {canWrite && <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={pending} onClick={event => edit(event.currentTarget, group)}>{t('Edit', 'تعديل')} {group.name}</Button>
              <Button variant="outline" size="sm" disabled={pending} onClick={event => archiveGroup(event.currentTarget, group)}>{t('Archive', 'أرشفة')} {group.name}</Button>
            </div>}
          </li>;
        }
        return <li className="bg-card min-w-0 space-y-4 rounded-lg border p-4" key={group.groupId}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold"><bdi>{group.name}</bdi></h3>
                <Badge variant="outline">{t('Revision', 'المراجعة')} {group.rev}</Badge>
              </div>
              {group.description && <p className="text-muted-foreground mt-1 text-sm" dir="auto">{group.description}</p>}
            </div>
            <Badge variant="muted">{checked ? t('Scoped check', 'فحص محدد النطاق') : t('Readiness unavailable', 'الجاهزية غير متاحة')}</Badge>
          </div>
          <dl className="bg-muted/50 grid gap-3 rounded-md p-3 text-sm sm:grid-cols-2">
            <div><dt className="font-medium">{t('Sites', 'المواقع')}</dt><dd>{group.siteIds.length ? group.siteIds.map(id => sites.find(site => site.id === id)?.label ?? t('Unavailable', 'غير متاح')).join(', ') : t('All sites', 'كل المواقع')}</dd></div>
            <div><dt className="font-medium">{t('Areas', 'المناطق')}</dt><dd>{group.areaIds.length ? group.areaIds.map(id => areas.find(area => area.id === id)?.label ?? t('Unavailable', 'غير متاح')).join(', ') : t('All areas', 'كل المناطق')}</dd></div>
            <div><dt className="font-medium">{t('Duty hours', 'ساعات المناوبة')}</dt><dd>{group.dutySchedule ? <>
              <bdi>{group.dutySchedule.timezone}</bdi>
              {group.dutySchedule.windows.map((window, index) => <div key={index}>
                {window.days.map(day => days[day]).join(', ')} <bdi>{window.start}–{window.end}</bdi>
              </div>)}
            </> : t('All hours', 'كل الساعات')}</dd></div>
            <div><dt className="font-medium">{t('Escalation', 'التصعيد')}</dt><dd>{escalationLabel[group.escalationPolicy.onUnattended]}</dd>
              {group.supervisorPrincipalId && <><dt className="mt-2 font-medium">{t('Supervisor', 'المشرف')}</dt><dd><bdi>{nameOf(group.supervisorPrincipalId)}</bdi></dd></>}
            </div>
          </dl>
          <div>
            <h4 className="text-sm font-medium">{t('Members', 'الأعضاء')} ({group.memberPrincipalIds.length})</h4>
            {checked && <p className="text-muted-foreground mt-1 text-xs">{t('Checked camera', 'الكاميرا التي شملها الفحص')} <bdi>{checked.camera.label}</bdi></p>}
            <ul className="mt-2 divide-y rounded-md border">
              {group.memberPrincipalIds.map(id => {
                const member = checked?.members.find(result => result.principalId === id);
                const blocker = member && ([
                  [!member.enabled, t('Account disabled', 'الحساب معطّل'), t('Review membership', 'مراجعة العضوية')],
                  [!member.cameraAuthorized, t('Camera access required', 'يلزم الوصول إلى الكاميرا'), t('Review camera access', 'مراجعة الوصول إلى الكاميرا')],
                  [!member.hasRequiredTaskRoles, t('Task role required', 'يلزم دور لتنفيذ المهمة'), t('Review task roles', 'مراجعة أدوار المهام')],
                  [!member.onDuty, t('Outside duty hours', 'خارج ساعات المناوبة'), t('Review duty schedule', 'مراجعة جدول المناوبة')],
                ] as const).find(([blocked]) => blocked);
                return <li className="flex flex-wrap items-center gap-2 p-2 text-sm" key={id}>
                  <bdi>{nameOf(id)}</bdi>
                  {id === group.leadPrincipalId && <Badge variant="secondary">{t('Lead', 'القائد')}</Badge>}
                  {member && <Badge variant="outline">{blocker ? t('Ineligible for checked scope', 'غير مؤهل للنطاق المفحوص') : t('Eligible for checked scope', 'مؤهل للنطاق المفحوص')}</Badge>}
                  {checked && !member && <span className="text-muted-foreground text-xs">{t('Readiness unavailable', 'الجاهزية غير متاحة')}</span>}
                  {blocker && <span className="text-muted-foreground text-xs">{blocker[1]}</span>}
                  {blocker && canWrite && <Button variant="outline" size="sm" className="ms-auto" disabled={pending}
                    aria-label={`${blocker[2]} ${nameOf(id)} (${group.name})`} onClick={event => edit(event.currentTarget, group)}>{blocker[2]}</Button>}
                </li>;
              })}
            </ul>
          </div>
          {canWrite && <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={pending} onClick={event => edit(event.currentTarget, group)}>{t('Edit', 'تعديل')} {group.name}</Button>
            <Button variant="outline" disabled={pending} onClick={event => archiveGroup(event.currentTarget, group)}>{t('Archive', 'أرشفة')} {group.name}</Button>
          </div>}
        </li>;
      })}
    </ul>
    {nextCursor && <Button variant="outline" disabled={pending} onClick={() => void load(siteId, nextCursor)}>{t('Load more groups', 'تحميل المزيد من المجموعات')}</Button>}

    <Sheet open={draft !== null || archiveTarget !== null} onOpenChange={open => { if (!open && !pending) cancel(); }}>
      <SheetContent dir={dir} side={rtl ? 'left' : 'right'} className="sm:max-w-xl [&>button:last-child]:hidden"
        onEscapeKeyDown={dismissOnEscape}
        onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) dismissOnEscape(event); }}
        onCloseAutoFocus={event => {
          const trigger = dialogTrigger.current;
          dialogTrigger.current = null;
          if (trigger?.isConnected && !trigger.disabled) {
            event.preventDefault();
            trigger.focus();
          }
        }}>
        <SheetTitle>{archiveTarget ? t('Archive staff group', 'أرشفة مجموعة الموظفين') : draft?.groupId ? t('Edit staff group', 'تعديل مجموعة الموظفين') : t('Create staff group', 'إنشاء مجموعة موظفين')}</SheetTitle>
        <SheetDescription>{archiveTarget ? archiveTarget.name : t('Configure membership, scope and unattended escalation.', 'اضبط العضوية والنطاق والتصعيد عند عدم الاستجابة.')}</SheetDescription>
        {message}
        {archiveTarget && <div className="mt-4 flex gap-2">
          <Button variant="destructive" disabled={pending} onClick={confirmArchive}>{t('Confirm archive', 'تأكيد الأرشفة')}</Button>
          <Button variant="outline" disabled={pending} onClick={cancel}>{t('Cancel', 'إلغاء')}</Button>
        </div>}
        {draft && <form className="mt-4" onSubmit={save}>
          <fieldset disabled={pending} className="grid gap-4">
            <label className={groupLabel}>{t('Group name', 'اسم المجموعة')}<Input required maxLength={100} value={draft.name} onChange={event => update({ name: event.target.value })} /></label>
            <label className={groupLabel}>{t('Description', 'الوصف')}<textarea className={field} maxLength={500} value={draft.description ?? ''} onChange={event => update({ description: event.target.value })} /></label>
            <fieldset className="grid gap-2"><legend>{t('Sites', 'المواقع')}</legend>
              {sites.map(site => <label key={site.id}><input type="checkbox" checked={draft.siteIds.includes(site.id)} onChange={() => {
                const siteIds = toggle(draft.siteIds, site.id);
                update({ siteIds, areaIds: draft.areaIds.filter(id => {
                  const area = areas.find(choice => choice.id === id);
                  return !area || !siteIds.length || siteIds.includes(area.siteId);
                }) });
              }} /> {site.label}</label>)}
            </fieldset>
            <fieldset className="grid gap-2"><legend>{t('Areas', 'المناطق')}</legend>
              {scopedAreas.map(area => <label key={area.id}><input type="checkbox" checked={draft.areaIds.includes(area.id)} onChange={() => update({ areaIds: toggle(draft.areaIds, area.id) })} /> {area.label}</label>)}
            </fieldset>
            <p className="text-muted-foreground text-sm">{t('Inventory cameras in scope', 'كاميرات المخزون ضمن النطاق')}: {cameraCount}. {t('Staff routing readiness requires a current authorization check.', 'تتطلب جاهزية توجيه الموظفين فحص الصلاحيات الحالية.')}</p>
            <fieldset className="grid gap-2"><legend>{t('Members', 'الأعضاء')}</legend>
              <Input aria-label={t('Find staff', 'البحث عن الموظفين')} value={memberSearch} onChange={event => setMemberSearch(event.target.value)} />
              <div className="max-h-48 space-y-1 overflow-y-auto">
                {visibleUsers.map(user => <label className="block" key={user.id}><input type="checkbox" checked={draft.memberPrincipalIds.includes(user.id)} onChange={() => {
                  const memberPrincipalIds = toggle(draft.memberPrincipalIds, user.id);
                  update({ memberPrincipalIds, leadPrincipalId: memberPrincipalIds.includes(draft.leadPrincipalId) ? draft.leadPrincipalId : '' });
                }} /> {user.label}{user.roleLabels?.length ? <span className="text-muted-foreground"> · {user.roleLabels.join(', ')}</span> : null}</label>)}
              </div>
            </fieldset>
            <label className={groupLabel}>{t('Lead', 'القائد')}<select className={field} required value={draft.leadPrincipalId} onChange={event => update({ leadPrincipalId: event.target.value })}>
              <option value="">{t('Select a group member', 'اختر عضواً في المجموعة')}</option>
              {draft.leadPrincipalId && !memberOptions.some(user => user.id === draft.leadPrincipalId) && <option value={draft.leadPrincipalId}>{nameOf(draft.leadPrincipalId)}</option>}
              {memberOptions.map(user => <option key={user.id} value={user.id}>{user.label}</option>)}
            </select></label>
            <label className={groupLabel}>{t('Supervisor', 'المشرف')}<select className={field} value={draft.supervisorPrincipalId ?? ''} onChange={event => update({ supervisorPrincipalId: event.target.value || undefined })}>
              <option value="">{t('Select a supervisor', 'اختر مشرفاً')}</option>
              {draft.supervisorPrincipalId && !users.some(user => user.id === draft.supervisorPrincipalId && user.enabled !== false) && <option value={draft.supervisorPrincipalId}>{nameOf(draft.supervisorPrincipalId)}</option>}
              {users.filter(user => user.enabled !== false).map(user => <option key={user.id} value={user.id}>{user.label}</option>)}
            </select></label>
            <label className={groupLabel}>{t('When a ticket is unattended', 'عند عدم الاستجابة للتذكرة')}
              <select className={field} value={draft.escalationPolicy.onUnattended} onChange={event => update({ escalationPolicy: { ...draft.escalationPolicy, onUnattended: event.target.value as Draft['escalationPolicy']['onUnattended'] } })}>
                {Object.entries(escalationLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className={groupLabel}>{t('Fallback group', 'المجموعة الاحتياطية')}<select className={field} value={draft.escalationPolicy.fallbackGroupId ?? ''} onChange={event => update({ escalationPolicy: { ...draft.escalationPolicy, fallbackGroupId: event.target.value || undefined } })}>
              <option value="">{t('None', 'لا توجد')}</option>
              {draft.escalationPolicy.fallbackGroupId && !groups.some(group => group.groupId === draft.escalationPolicy.fallbackGroupId) && <option value={draft.escalationPolicy.fallbackGroupId}>{t('Current group outside this list', 'المجموعة الحالية خارج هذه القائمة')}</option>}
              {groups.filter(group => group.groupId !== draft.groupId).map(group => <option key={group.groupId} value={group.groupId}>{group.name}</option>)}
            </select></label>
            <label className={groupLabel}>{t('Maximum automatic reassignments', 'الحد الأقصى لإعادة التعيين التلقائي')}<Input type="number" min={1} max={5} required value={draft.escalationPolicy.maxAutoReassignAttempts} onChange={event => update({ escalationPolicy: { ...draft.escalationPolicy, maxAutoReassignAttempts: Number(event.target.value) } })} /></label>
            <label><input type="checkbox" checked={Boolean(draft.dutySchedule)} onChange={event => update({ dutySchedule: event.target.checked ? { timezone: 'UTC', windows: [{ days: [], start: '09:00', end: '17:00' }] } : undefined })} /> {t('Set duty hours', 'تحديد ساعات المناوبة')}</label>
            {draft.dutySchedule && <fieldset className="grid gap-2"><legend>{t('Duty hours', 'ساعات المناوبة')}</legend>
              <label className={groupLabel}>{t('Time zone', 'المنطقة الزمنية')}<Input dir="ltr" value={draft.dutySchedule.timezone} onChange={event => update({ dutySchedule: { ...draft.dutySchedule!, timezone: event.target.value } })} /></label>
              {draft.dutySchedule.windows.map((window, index) => {
                const schedule = draft.dutySchedule!;
                const changeWindow = (change: Partial<typeof window>) => update({ dutySchedule: { ...schedule, windows: schedule.windows.map((item, at) => at === index ? { ...item, ...change } : item) } });
                return <fieldset className="grid gap-2 rounded border p-2" key={index}>
                  <legend>{t('Shift', 'المناوبة')} {index + 1}</legend>
                  <div className="flex flex-wrap gap-2">{days.map((day, dayIndex) => <label key={day}><input type="checkbox" checked={window.days.includes(dayIndex)} onChange={() => changeWindow({ days: toggle(window.days, dayIndex) })} /> {day}</label>)}</div>
                  <label className={groupLabel}>{t('Start', 'البداية')}<Input dir="ltr" type="time" required value={window.start} onChange={event => changeWindow({ start: event.target.value })} /></label>
                  <label className={groupLabel}>{t('End', 'النهاية')}<Input dir="ltr" type="time" required value={window.end} onChange={event => changeWindow({ end: event.target.value })} /></label>
                  {schedule.windows.length > 1 && <Button type="button" variant="outline" onClick={() => update({ dutySchedule: { ...schedule, windows: schedule.windows.filter((_, at) => at !== index) } })}>{t('Remove shift', 'إزالة المناوبة')}</Button>}
                </fieldset>;
              })}
              <Button type="button" variant="outline" disabled={draft.dutySchedule.windows.length >= 14} onClick={() => update({ dutySchedule: { ...draft.dutySchedule!, windows: [...draft.dutySchedule!.windows, { days: [], start: '09:00', end: '17:00' }] } })}>{t('Add shift', 'إضافة مناوبة')}</Button>
            </fieldset>}
            <div className="flex gap-2"><Button type="submit">{pending ? t('Saving…', 'جارٍ الحفظ…') : t('Save group', 'حفظ المجموعة')}</Button><Button type="button" variant="outline" onClick={cancel}>{t('Cancel', 'إلغاء')}</Button></div>
          </fieldset>
        </form>}
      </SheetContent>
    </Sheet>
  </section>;
}
