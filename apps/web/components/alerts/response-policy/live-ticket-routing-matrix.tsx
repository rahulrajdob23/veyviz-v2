'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuthenticatedScope } from '@/hooks/use-authenticated-scope';
import { useEffectiveAccess } from '@/hooks/use-effective-access';
import { useGlobalSiteScope } from '@/hooks/use-global-site-scope';
import { hasAccess, hasDirectAccess } from '@/lib/access-control';
import { TICKETING_ROUTING_ADMIN_ACCESS } from '@/lib/ticketing-navigation';
import { TicketingGroupRoutingDraftSaveV3RequestSchema, type TicketingGroupRoutingRuleV3 } from '@veyviz/contracts/dist/ticketing-group-routing-v3';
import {
  advanceRoutingGroup, captureRoutingGroupUpdate, readRoutingGroupUpdate, advanceRoutingSetup, createRoutingArea, loadPublishedRoutingRows, loadRoutingCameras, loadRoutingChoices, readRoutingSetup, RoutingSetupError,
  sameCameraCohort, type PublishedRoutingRow, type RoutingGroupUpdate, type RoutingCamera, type RoutingChoices, type RoutingSetup,
} from './routing-matrix-live-api';

type Props = { tenantId: string; principalId: string; locale: string; dedicatedRoute?: boolean };

export function LiveTicketRoutingMatrix({ tenantId, principalId, locale, dedicatedRoute = false }: Props) {
  const scope = useAuthenticatedScope();
  const { access, loading, error } = useEffectiveAccess();
  const site = useGlobalSiteScope();
  const hasRouteAccess = dedicatedRoute
    ? hasAccess(access, { all: ['alerts.response_policies.read', 'alerts.response_policies.configure'] })
    : hasDirectAccess(access, TICKETING_ROUTING_ADMIN_ACCESS);
  if (!scope || loading || error || access?.tenant?.realm !== tenantId || access.principalType !== 'user' ||
      !access.principalIds?.includes(principalId) || !hasRouteAccess) return null;
  if (!site.ready) return <p role="status">{locale === 'ar' ? 'خيارات المواقع غير متاحة.' : 'Site choices are unavailable.'}</p>;
  return <Matrix key={JSON.stringify([scope, tenantId, principalId, site.siteId])} scope={scope} tenantId={tenantId} principalId={principalId} locale={locale}
    activeSiteId={site.siteId} siteOptions={site.sites} dedicatedRoute={dedicatedRoute}
    canCreateArea={dedicatedRoute && hasAccess(access, { rolesAll: ['admin'] })}
    canConfigure={hasAccess(access, { all: ['alerts.response_policies.configure'] })} />;
}

function Matrix({ scope, tenantId, principalId, locale, canConfigure, canCreateArea, activeSiteId, siteOptions, dedicatedRoute }: Pick<Props, 'tenantId' | 'principalId' | 'locale' | 'dedicatedRoute'> & {
  scope: string; canConfigure: boolean; canCreateArea: boolean; activeSiteId: string; siteOptions: ReadonlyArray<{ id: string; name: string }>;
}) {
  const ar = locale === 'ar';
  const t = (en: string, arabic: string) => ar ? arabic : en;
  const [cameras, setCameras] = useState<RoutingCamera[]>([]);
  const [siteId, setSiteId] = useState(activeSiteId === 'all' ? '' : activeSiteId);
  const [cameraId, setCameraId] = useState('');
  const [choices, setChoices] = useState<RoutingChoices | null>(null);
  const [cameraDirectory, setCameraDirectory] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const loadingCameras = cameraDirectory === 'loading';
  const [publishedListing, setPublishedListing] = useState<
    { status: 'loading' | 'unavailable' } | { status: 'ready'; rows: PublishedRoutingRow[] }
  >({ status: 'loading' });
  const [loadingChoices, setLoadingChoices] = useState(false);
  const [lookupError, setLookupError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [areaId, setAreaId] = useState('');
  const [alertTypeKey, setAlertTypeKey] = useState('');
  const [groupId, setGroupId] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [priority, setPriority] = useState<TicketingGroupRoutingRuleV3['defaultPriority']>('high');
  const [showEditor, setShowEditor] = useState(false);
  const [confirmedRule, setConfirmedRule] = useState<{ area: string; type: string; group: string; workflow: string; site: string } | null>(null);
  const [setup, setSetup] = useState<RoutingSetup | null>(null);
  const [restored, setRestored] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [groupUpdate, setGroupUpdate] = useState<RoutingGroupUpdate | null>(null);
  const [groupMessage, setGroupMessage] = useState(false);
  const [failure, setFailure] = useState<RoutingSetupError['reason'] | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const baseCacheKey = 'veyviz:ticket-routing-configuration:' + scope;
  const cacheKey = activeSiteId === 'all' ? baseCacheKey : `${baseCacheKey}:site:${encodeURIComponent(activeSiteId)}`;
  const groupKey = `veyviz:routing-group-update:${scope}:${encodeURIComponent(tenantId)}:${encodeURIComponent(principalId)}:${encodeURIComponent(activeSiteId)}`;
  const camera = cameras.find(value => value.registryId === cameraId && value.siteId === siteId);
  const areas = choices?.areas ?? [];
  const area = areas.find(value => value.id === areaId);
  const type = choices?.types.find(value => value.alertTypeKey === alertTypeKey);
  const groups = area ? choices?.groups.filter(group => group.areaIds.length === 0 || group.areaIds.includes(area.id)) ?? [] : [];
  const group = groups.find(value => value.groupId === groupId);
  const workflows = area ? choices?.workflows.filter(workflow => sameCameraCohort(workflow.cameraIds, area.registryIds)) ?? [] : [];
  const workflow = workflows.find(value => value.workflowId === workflowId);

  useEffect(() => {
    try {
      const retained = readRoutingSetup(sessionStorage.getItem(cacheKey), tenantId)
        ?? readRoutingSetup(sessionStorage.getItem(baseCacheKey), tenantId);
      if (retained && (activeSiteId === 'all' || retained.draftRequest.policy.siteId === activeSiteId)) {
        setSetup({ ...retained, bindingDigest: undefined });
        setShowEditor(true);
      }
    } catch { /* Browser storage is optional. */ }
    try { setGroupUpdate(readRoutingGroupUpdate(sessionStorage.getItem(groupKey), tenantId, principalId, activeSiteId)); } catch { setGroupUpdate(null); }
    setRestored(true);
    return () => mutation.current?.abort();
  }, [cacheKey, baseCacheKey, groupKey, tenantId, principalId, activeSiteId]);

  useEffect(() => {
    if (!canConfigure) {
      mutation.current?.abort();
      setWaiting(false);
      return;
    }
    const controller = new AbortController();
    setCameraDirectory('loading');
    setLookupError(false);
    void loadRoutingCameras(scope, controller.signal, siteId || undefined).then(value => {
      if (!controller.signal.aborted) {
        setCameras(value);
        setCameraDirectory('ready');
      }
    }, () => {
      if (!controller.signal.aborted) {
        setCameras([]);
        setCameraDirectory('unavailable');
        setLookupError(true);
      }
    });
    return () => controller.abort();
  }, [scope, canConfigure, refresh, siteId]);

  const bindingDigest = setup?.bindingDigest;
  useEffect(() => {
    if (!dedicatedRoute || !canConfigure || activeSiteId === 'all' || cameraDirectory !== 'ready') return;
    const controller = new AbortController();
    setPublishedListing({ status: 'loading' });
    void loadPublishedRoutingRows(scope, tenantId, activeSiteId, cameras, controller.signal, canCreateArea).then(rows => {
      if (!controller.signal.aborted) setPublishedListing({ status: 'ready', rows });
    }, () => {
      if (!controller.signal.aborted) setPublishedListing({ status: 'unavailable' });
    });
    return () => controller.abort();
  }, [activeSiteId, bindingDigest, cameraDirectory, cameras, canConfigure, canCreateArea, dedicatedRoute, scope, tenantId]);

  useEffect(() => {
    setChoices(null);
    setAreaId(''); setAlertTypeKey(''); setGroupId(''); setWorkflowId('');
    if (!camera || !canConfigure || setup) { setLoadingChoices(false); return; }
    const controller = new AbortController();
    setLoadingChoices(true);
    setLookupError(false);
    void loadRoutingChoices(scope, tenantId, camera, controller.signal, canCreateArea).then(value => {
      if (!controller.signal.aborted) setChoices(value);
    }, () => {
      if (!controller.signal.aborted) setLookupError(true);
    }).finally(() => { if (!controller.signal.aborted) setLoadingChoices(false); });
    return () => controller.abort();
  }, [canCreateArea, scope, tenantId, camera, canConfigure, setup, refresh]);

  async function save() {
    if (!canConfigure || !restored || mutation.current || setup?.bindingDigest) return;
    let current = setup;
    if (!current) {
      if (!camera || !area || !type || !group || !workflow || loadingChoices || lookupError) return;
      const request = TicketingGroupRoutingDraftSaveV3RequestSchema.safeParse({
        expectedRevision: 0, commandId: crypto.randomUUID(),
        policy: {
          schemaVersion: 'ticketingGroupRoutingV3', tenantId, siteId: camera.siteId, policyId: crypto.randomUUID(), revision: 1,
          state: 'draft', rules: [{ ruleId: crypto.randomUUID(), areaId: area.id, areaRevision: area.revision,
            alertTypeKey: type.alertTypeKey, alertTypeRevision: type.alertTypeRevision, staffGroupId: group.groupId,
            staffGroupRevision: group.rev, workflowId: workflow.workflowId, workflowRevision: workflow.revision, defaultPriority: priority }],
        },
      });
      if (!request.success) { setFailure('unavailable'); return; }
      setConfirmedRule({ area: area.name, type: type.label, group: group.name, workflow: workflow.name, site: siteLabels.get(camera.siteId) ?? '' });
      current = { draftRequest: request.data, registryId: camera.registryId, publishCommandId: crypto.randomUUID() };
    }
    const controller = new AbortController();
    mutation.current = controller;
    setWaiting(true);
    setFailure(null);
    const retain = (value: RoutingSetup) => {
      setSetup(value);
      try { sessionStorage.setItem(cacheKey, JSON.stringify(value)); } catch { /* Keep the exact retry in this view. */ }
    };
    retain(current);
    try {
      await advanceRoutingSetup(scope, current, controller.signal, retain);
    } catch (error) {
      if (!controller.signal.aborted) setFailure(error instanceof RoutingSetupError ? error.reason : 'unavailable');
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setWaiting(false);
    }
  }

  function captureGroup(row: PublishedRoutingRow) {
    if (!canConfigure || !row.binding || groupUpdate || mutation.current) return;
    try {
      const captured = captureRoutingGroupUpdate(row.binding, principalId);
      sessionStorage.setItem(groupKey, JSON.stringify(captured));
      setGroupUpdate(captured); setGroupMessage(false);
    } catch { setGroupMessage(true); }
  }

  async function updateGroup() {
    if (!groupUpdate || mutation.current || !canConfigure) return;
    const controller = new AbortController(); mutation.current = controller; setWaiting(true); setGroupMessage(false);
    try {
      await advanceRoutingGroup(scope, groupUpdate, controller.signal, value => {
        sessionStorage.setItem(groupKey, JSON.stringify(value));
        setGroupUpdate(value);
      });
      sessionStorage.removeItem(groupKey); setGroupUpdate(null); setRefresh(value => value + 1);
    } catch { if (!controller.signal.aborted) setGroupMessage(true); }
    finally { mutation.current = null; if (!controller.signal.aborted) setWaiting(false); }
  }

  const siteLabels = new Map(siteOptions.map(site => [site.id, site.name]));
  const sites = activeSiteId === 'all' ? [...new Set([...siteLabels.keys(), ...cameras.map(value => value.siteId)])].sort() : [activeSiteId];
  const siteCameras = cameras.filter(value => value.siteId === siteId);
  const selectClass = 'mt-1 block w-full rounded-md border bg-background px-3 py-2 text-sm';
  const available = Boolean(camera && area && type && group && workflow && !loadingChoices && !lookupError);
  const selectedRule = setup?.draftRequest.policy.rules[0];
  const detailsUnavailable = t('Details unavailable', 'التفاصيل غير متاحة');
  const listUnavailable = t('Published rule list is unavailable. Use Add Routing Rule to configure a camera.', 'قائمة القواعد المنشورة غير متاحة. استخدم إضافة قاعدة توجيه لإعداد كاميرا.');
  const listStatus = activeSiteId === 'all'
    ? t('Select a site to view its published rules.', 'اختر موقعًا لعرض قواعده المنشورة.')
    : cameraDirectory === 'unavailable' || publishedListing.status === 'unavailable' ? listUnavailable
    : cameraDirectory === 'loading' || publishedListing.status === 'loading'
      ? t('Loading published rules…', 'جارٍ تحميل القواعد المنشورة…')
      : t('No published rules for the authorized cameras at this site.', 'لا توجد قواعد منشورة للكاميرات المصرح بها في هذا الموقع.');
  const publishedRows = dedicatedRoute && activeSiteId !== 'all' && cameraDirectory === 'ready' && publishedListing.status === 'ready'
    ? publishedListing.rows : [];
  return <section dir={ar ? 'rtl' : 'ltr'} className="w-full space-y-5 p-4 sm:p-8">
    <h1 className="text-2xl font-semibold">{t('Quick Ticket Routing Matrix', 'مصفوفة التوجيه السريع للتذاكر')}</h1>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/70 p-4 dark:border-indigo-900 dark:bg-indigo-950/30">
      <p className="text-sm font-bold text-indigo-950 dark:text-indigo-200">{t('Area + Alert Type → Staff Group Routing', 'توجيه المنطقة ونوع التنبيه إلى مجموعة الموظفين')}</p>
      <Button type="button" disabled={!canConfigure} onClick={() => setShowEditor(true)}>{t('+ Add Routing Rule', '+ إضافة قاعدة توجيه')}</Button>
    </div>
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-start">
          <thead><tr className="border-b bg-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            <th scope="col" className="px-5 py-3 text-start">{t('Rule & place scope', 'القاعدة ونطاق المكان')}</th>
            <th scope="col" className="px-4 py-3 text-start">{t('Alert types & min sev', 'أنواع التنبيه وأدنى خطورة')}</th>
            <th scope="col" className="px-4 py-3 text-start">{t('Assigned staff group', 'مجموعة الموظفين المكلفة')}</th>
            <th scope="col" className="px-4 py-3 text-start">{t('SLAs (accept / resolve)', 'المهل (القبول / الحل)')}</th>
            <th scope="col" className="px-4 py-3 text-start">{t('Closure mode', 'طريقة الإغلاق')}</th>
            <th scope="col" className="px-5 py-3 text-end">{t('Actions', 'الإجراءات')}</th>
          </tr></thead>
          <tbody className="divide-y text-sm">
            {dedicatedRoute ? (publishedRows.length ? publishedRows.map(row => <tr key={row.id} className="hover:bg-muted/40">
              <td className="px-5 py-3.5"><div className="font-semibold">{row.area ?? row.camera}</div><div className="text-xs text-muted-foreground">{row.area ? row.camera : siteLabels.get(activeSiteId)}</div></td>
              <td className="px-4 py-3.5"><span className="rounded bg-muted px-2 py-0.5 text-[11px]">{row.type ?? detailsUnavailable}</span></td>
              <td className="px-4 py-3.5 text-xs font-bold">{row.group ?? detailsUnavailable}</td>
              <td className="px-4 py-3.5 text-xs">{row.workflow ?? detailsUnavailable}</td>
              <td className="px-4 py-3.5 text-xs text-muted-foreground">{t('See workflow', 'راجع سير العمل')}</td>
              <td className="px-5 py-3.5 text-end text-xs">{row.binding?.bindingDigest ? <Button type="button" variant="outline" disabled={Boolean(groupUpdate) || waiting} onClick={() => captureGroup(row)}>{t('Prepare group update', 'تحضير تحديث المجموعة')}</Button> : t('Published', 'منشورة')}</td>
            </tr>) : <tr><td colSpan={6} className="px-5 py-8 text-sm text-muted-foreground" role="status">{listStatus}</td></tr>)
            : setup?.bindingDigest && confirmedRule ? <tr className="hover:bg-muted/40">
              <td className="px-5 py-3.5"><div className="font-semibold">{confirmedRule.area}</div><div className="text-xs text-muted-foreground">{confirmedRule.site}</div></td>
              <td className="px-4 py-3.5"><span className="rounded bg-muted px-2 py-0.5 text-[11px]">{confirmedRule.type}</span></td>
              <td className="px-4 py-3.5 text-xs font-bold">{confirmedRule.group}</td>
              <td className="px-4 py-3.5 text-xs">{confirmedRule.workflow}</td>
              <td className="px-4 py-3.5 text-xs text-muted-foreground">{t('See workflow', 'راجع سير العمل')}</td>
              <td className="px-5 py-3.5 text-end text-xs">{t('Published', 'منشورة')}</td>
            </tr> : <tr><td colSpan={6} className="px-5 py-8 text-sm text-muted-foreground" role="status">
              {listUnavailable}
            </td></tr>}
          </tbody>
        </table>
      </div>
    </div>
    {canConfigure && groupUpdate && <div className="space-y-2 rounded-md border p-4" role="status">
      <p>{groupUpdate.staffGroupRevision === undefined
        ? t('Update this staff group in Staff Groups, then return here to apply its new revision.', 'حدّث مجموعة الموظفين ثم عد لتطبيق الإصدار الجديد.')
        : t('Retry the same routing update to confirm its result.', 'أعد محاولة تحديث التوجيه نفسه لتأكيد النتيجة.')}</p>
      <Button type="button" disabled={waiting} onClick={() => void updateGroup()}>{t('Apply group revision', 'تطبيق إصدار المجموعة')}</Button>
      {groupUpdate.staffGroupRevision === undefined && <Button type="button" variant="outline" disabled={waiting} onClick={() => {
        sessionStorage.removeItem(groupKey); setGroupUpdate(null); setGroupMessage(false);
      }}>{t('Cancel', 'إلغاء')}</Button>}
    </div>}
    {groupMessage && <p role="alert">{t('The group update could not be confirmed. Retry the retained update.', 'تعذر تأكيد تحديث المجموعة. أعد محاولة التحديث المحفوظ.')}</p>}
    {!canConfigure ? <p role="alert">{t('Your account cannot configure response policies.', 'لا يمكن لحسابك إعداد سياسات الاستجابة.')}</p>
      : <Dialog open={showEditor} onOpenChange={setShowEditor}>
        <DialogContent dir={ar ? 'rtl' : 'ltr'} className="max-h-[90dvh] max-w-2xl space-y-3 overflow-y-auto rounded-2xl">
          <DialogHeader>
            <DialogTitle>{t('Add Routing Rule', 'إضافة قاعدة توجيه')}</DialogTitle>
            <DialogDescription>{t('Choose the place, alert type, and staff group for this rule.', 'اختر المكان ونوع التنبيه ومجموعة الموظفين لهذه القاعدة.')}</DialogDescription>
          </DialogHeader>
      {!setup ? <div className="grid gap-4 sm:grid-cols-2" aria-busy={loadingCameras || loadingChoices}>
        <label>{t('Site', 'الموقع')}<select className={selectClass} value={siteId} disabled={activeSiteId !== 'all'}
          onChange={event => { setCameras([]); setSiteId(event.target.value); setCameraId(''); }}>
          <option value="">{t('Choose a site', 'اختر موقعًا')}</option>{sites.map(site => <option key={site} value={site}>{siteLabels.get(site) || site}</option>)}
        </select></label>
        <label>{t('Camera', 'الكاميرا')}<select className={selectClass} value={cameraId} disabled={!siteId}
          onChange={event => { setChoices(null); setCameraId(event.target.value); }}>
          <option value="">{t('Choose a camera', 'اختر كاميرا')}</option>
          {siteCameras.map(value => <option key={value.registryId} value={value.registryId}>{value.name}</option>)}
        </select></label>
        <label>{t('Operations area', 'منطقة العمليات')}<select className={selectClass} value={areaId} disabled={!areas.length}
          onChange={event => { setAreaId(event.target.value); setGroupId(''); setWorkflowId(''); }}>
          <option value="">{t('Choose an area', 'اختر منطقة')}</option>{areas.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
        </select></label>
        <label>{t('Alert type', 'نوع التنبيه')}<select className={selectClass} value={alertTypeKey} disabled={!choices?.types.length}
          onChange={event => setAlertTypeKey(event.target.value)}>
          <option value="">{t('Choose an alert type', 'اختر نوع التنبيه')}</option>
          {choices?.types.map(value => <option key={value.alertTypeKey} value={value.alertTypeKey}>{value.label}</option>)}
        </select></label>
        <label>{t('Staff group', 'مجموعة الموظفين')}<select className={selectClass} value={groupId} disabled={!groups.length}
          onChange={event => setGroupId(event.target.value)}>
          <option value="">{t('Choose a staff group', 'اختر مجموعة موظفين')}</option>
          {groups.map(value => <option key={value.groupId} value={value.groupId}>{value.name}</option>)}
        </select></label>
        <label>{t('Named workflow', 'سير العمل المسمى')}<select className={selectClass} value={workflowId} disabled={!workflows.length}
          onChange={event => setWorkflowId(event.target.value)}>
          <option value="">{t('Choose a workflow', 'اختر سير عمل')}</option>
          {workflows.map(value => <option key={value.workflowId} value={value.workflowId}>{value.name}</option>)}
        </select></label>
        <label>{t('Default priority', 'الأولوية الافتراضية')}<select className={selectClass} value={priority}
          onChange={event => setPriority(event.target.value as typeof priority)}>
          <option value="low">{t('Low', 'منخفضة')}</option><option value="medium">{t('Medium', 'متوسطة')}</option>
          <option value="high">{t('High', 'عالية')}</option><option value="critical">{t('Critical', 'حرجة')}</option>
        </select></label>
      </div> : selectedRule && <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-md border p-4 text-sm">
        <dt>{t('Camera', 'الكاميرا')}</dt><dd>{cameras.find(value => value.registryId === setup.registryId)?.name ?? setup.registryId}</dd>
        <dt>{t('Operations area', 'منطقة العمليات')}</dt><dd>{selectedRule.areaId}</dd>
        <dt>{t('Alert type', 'نوع التنبيه')}</dt><dd>{selectedRule.alertTypeKey}</dd>
      </dl>}
      {!setup && !loadingCameras && !cameras.length && !lookupError && <p role="status">{t('No authorized cameras are available.', 'لا تتوفر كاميرات مصرح بها.')}</p>}
      {!setup && choices && !areas.length && <p role="status">{choices.canCreateArea
        ? t('Operations Ledger has no current routing area for this camera.', 'لا توجد منطقة توجيه حالية لهذه الكاميرا في سجل العمليات.')
        : t('Routing area details are unavailable for this camera.', 'تفاصيل منطقة التوجيه غير متاحة لهذه الكاميرا.')}</p>}
      {!setup && choices && !areas.length && camera && canCreateArea && choices.canCreateArea && <RoutingAreaForm
        key={JSON.stringify([scope, camera.siteId, camera.registryId])} scope={scope} camera={camera} locale={locale}
        onCreated={() => setRefresh(value => value + 1)} />}
      {!setup && choices && !choices.types.length && <p role="status">{t('No current alert types are available for this camera.', 'لا تتوفر أنواع تنبيه حالية لهذه الكاميرا.')}</p>}
      {!setup && area && !groups.length && <p role="status">{t('No active staff group covers this area.', 'لا توجد مجموعة موظفين نشطة تغطي هذه المنطقة.')}</p>}
      {!setup && area && !workflows.length && <p role="status">{t('No named workflow covers the area’s current camera set.', 'لا يوجد سير عمل مسمى يغطي مجموعة الكاميرات الحالية لهذه المنطقة.')}</p>}
      {lookupError && !setup && <div className="space-y-2" role="alert">
        <p>{t('A routing choice could not be verified.', 'تعذر التحقق من أحد خيارات التوجيه.')}</p>
        <Button variant="outline" onClick={() => setRefresh(value => value + 1)}>{t('Reload choices', 'إعادة تحميل الخيارات')}</Button>
      </div>}
      {setup?.bindingDigest ? <div className="space-y-2">
        <p role="status">{t('Policy published and camera binding confirmed.', 'تم نشر السياسة وتأكيد ربط الكاميرا.')}</p>
        <Button variant="outline" onClick={() => {
          try {
            sessionStorage.removeItem(cacheKey);
            const legacy = cacheKey !== baseCacheKey && readRoutingSetup(sessionStorage.getItem(baseCacheKey), tenantId);
            if (legacy && legacy.publishCommandId === setup.publishCommandId) sessionStorage.removeItem(baseCacheKey);
          } catch { /* The completed action is already confirmed. */ }
          setSetup(null);
          setFailure(null);
        }}>{t('Set up another camera', 'إعداد كاميرا أخرى')}</Button>
      </div> : <div className="space-y-2" aria-busy={waiting}>
          {setup?.published && <p role="status">{t('Policy published. Camera binding is pending.', 'تم نشر السياسة. ربط الكاميرا قيد الانتظار.')}</p>}
          {failure && <p role="alert">{failure === 'denied' ? t('Access changed or this action was denied.', 'تغير الوصول أو تم رفض الإجراء.') :
            failure === 'blocked' ? t('The routing owner rejected this selection. Confirm the current settings before retrying.', 'رفض مالك التوجيه هذا الاختيار. تحقق من الإعدادات الحالية قبل إعادة المحاولة.') :
              t('The action could not be confirmed. Retry the same action.', 'تعذر تأكيد الإجراء. أعد محاولة الإجراء نفسه.')}</p>}
          <Button disabled={!restored || waiting || !setup && !available} onClick={() => void save()}>
            {waiting ? t('Checking routing…', 'جارٍ التحقق من التوجيه…') :
              setup?.published ? t('Confirm camera binding', 'تأكيد ربط الكاميرا') :
                setup ? t('Retry publish and bind', 'إعادة محاولة النشر والربط') : t('Publish and bind camera', 'نشر السياسة وربط الكاميرا')}
          </Button>
        </div>}
        </DialogContent>
      </Dialog>}
  </section>;
}

function RoutingAreaForm({ scope, camera, locale, onCreated }: {
  scope: string; camera: RoutingCamera; locale: string; onCreated: () => void;
}) {
  const t = (en: string, ar: string) => locale === 'ar' ? ar : en;
  const [name, setName] = useState('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'unconfirmed'>('idle');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function save() {
    const areaName = name.trim();
    if (!areaName || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setStatus('saving');
    try {
      await createRoutingArea(scope, {
        id: crypto.randomUUID(), name: areaName, registryId: camera.registryId, siteId: camera.siteId,
      }, controller.signal);
      if (!controller.signal.aborted) onCreated();
    } catch {
      if (!controller.signal.aborted) setStatus('unconfirmed');
    } finally {
      request.current = null;
    }
  }

  return <div className="space-y-2 rounded-md border p-4" aria-busy={status === 'saving'}>
    <label className="block">
      {t('New routing area name', 'اسم منطقة التوجيه الجديدة')}
      <input className="mt-1 block w-full rounded-md border bg-background px-3 py-2" maxLength={120}
        value={name} disabled={status === 'saving'} onChange={event => setName(event.target.value)} />
    </label>
    {status === 'unconfirmed' && <p role="alert">{t(
      'Area creation could not be confirmed. Reload choices before retrying.',
      'تعذر تأكيد إنشاء المنطقة. أعد تحميل الخيارات قبل المحاولة مرة أخرى.',
    )}</p>}
    <Button type="button" disabled={!name.trim() || status !== 'idle'} onClick={() => void save()}>
      {t('Create area for this camera', 'إنشاء منطقة لهذه الكاميرا')}
    </Button>
    {status === 'unconfirmed' && <Button type="button" variant="outline" onClick={onCreated}>
      {t('Reload choices', 'إعادة تحميل الخيارات')}
    </Button>}
  </div>;
}
